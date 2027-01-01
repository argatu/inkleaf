# AGENTS.md

Notes for coding agents working on Inkleaf.

## Overview

Inkleaf is a client-side, offline EPUB web reader modeled on PocketBook color e-ink devices for technical books (code blocks, terminal transcripts, diagrams, study notes). It uses vanilla ES modules and CSS custom properties with no UI framework.

## Commands

- `npm run dev`: Vite dev server on `http://localhost:5173`
- `npm test`: Vitest unit tests (`tests/inkleaf.test.js`)
- `npm run build`: Production static build into `dist/`
- `docker compose up -d --build`: Multi-stage Docker build (`node:26-alpine` to `nginxinc/nginx-unprivileged:stable-alpine`) serving on `http://localhost:8080`

Run `npm test && npm run build` after code changes.

## Architecture

- `index.html`: Library view, reader shell, left navigation drawer (TOC, bookmarks, notes, search), right display settings drawer, and diagram lightbox.
- `src/main.js`: App state, library import and rendering, reader lifecycle, navigation history stack, keyboard shortcuts, resize handles, clipboard helper, and drawer/lightbox wiring.
- `src/reader.js`: `EpubReader` wrapper around `epubjs` (rendition mounting/remounting, iframe interaction hooks, diagram click-to-zoom via `serializeSvgToDataUrl`, full-book search, `resolveBookTitle`, and `highlightCodeBlocks` including `mergeShadedSiblingCodeRuns` and `autoIndentBraceCode`).
- `src/themes.js`: Five PocketBook e-ink themes (`THEMES`), muted syntax palettes, `DEFAULT_SETTINGS`, `buildRenditionCss()` (injected into the EPUB iframe), and `exportHighlightsMarkdown()`.
- `src/storage.js`: IndexedDB v2 split storage (`books_meta` and `books_data`, with v1 migration) and guarded `localStorage` helpers for settings and per-book reading state.
- `src/styles/main.css`: Theme CSS variables (`--accent-ink`, `--muted`), e-ink grain and warmth overlays, layout width rules (`--reader-width`), resize handles, drawers, and lightbox.
- `nginx.conf`, `Dockerfile`, `docker-compose.yml`: Static hosting with security headers, CSP, and unprivileged Nginx.

## Invariants and gotchas

1. **Keep dependencies minimal**: Don't add UI frameworks or heavy wrappers; keep styling in `src/styles/main.css` and `buildRenditionCss()`.
2. **Nginx `add_header` inheritance**: Don't put `add_header` inside `location` blocks in `nginx.conf`, because Nginx drops parent `server`-level security headers whenever a `location` defines its own `add_header`. Use `expires -1;` and `expires 1y;` instead.
3. **CSP and `epubjs`**: `epubjs` loads chapters and assets via `blob:` and `data:` URLs and injects `<style>` into the chapter iframe. Keep `nginx.conf`'s CSP compatible (`blob:`, `data:`, and `'unsafe-inline'` for styles; `script-src 'self'`).
4. **IndexedDB split stores**: `listBooks()` and `touchBookOpened()` must read and write only `books_meta`, never `books_data`, so listing books doesn't load EPUB binaries into memory. Settle `runTx()` on `transaction.oncomplete` / `onerror` / `onabort` and always close the DB handle.
5. **EPUB code blocks**: Technical EPUBs often emit code as shaded or bordered sibling `<div>`/`<p>` lines instead of `<pre><code>`. Keep `mergeShadedSiblingCodeRuns()`, `SHELL_PROMPT_RE`, `detectLanguageHint()`, and `autoIndentBraceCode()` working and covered in `tests/inkleaf.test.js`.
6. **Reading progress preservation**: Never overwrite saved `percent` with `0` before `book.locations.generate()` finishes (`percent` is emitted as `null` until `locationsReady`).
7. **Accessibility and contrast**: Keep WCAG AA contrast across all 5 themes (`--accent-ink` for primary buttons, matte backing plates behind dark-mode diagrams, `aria-pressed` on toggles, and `e.metaKey || e.ctrlKey` guards in `handleKeydown()`).
8. **XSS safety**: Never interpolate untrusted EPUB metadata (`title`, `author`, chapter labels, search excerpts) into `innerHTML`; use `textContent`.
