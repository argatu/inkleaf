# Inkleaf

An offline EPUB web reader modeled on PocketBook color e-ink devices, built for reading technical books on PC.

## Features

- **E-ink display**: Five matte themes (*Pocket Paper*, *Warm Sepia*, *Kaleido Sage*, *Dusk Slate*, *Night Ink*), a Kaleido color filter, a SMARTlight frontlight warmth slider, optional paper grain, and an optional page-turn refresh pulse.
- **Technical books**:
  - Syntax highlighting (`highlight.js`) with muted e-ink palettes for `<pre><code>`, `<div>` code blocks, Calibre/KittenPub line-by-line shaded listings, and bordered `$` shell command blocks. Brace-structured code is re-indented when EPUB markup flattens leading whitespace.
  - Copy button on every code block (works on `localhost`, HTTPS, and LAN HTTP Docker hosts).
  - Separate monospace font picker, code line-wrap toggle, theme-aware tables and blockquotes, and a click-to-zoom lightbox for diagrams and inline SVGs (with a matte paper backing in dark themes).
- **Reading layout**:
  - Resizable reading column (`520px`–`1400px`) via left/right drag handles or the Reading Width slider.
  - Single-page, 2-page spread, and continuous scroll modes, plus body font, font size, line height, margins, justified hyphenation, mouse-wheel page turning, and Focus Mode (`Z`) to hide the toolbars.
- **Library and study tools**:
  - Drag-and-drop `.epub` library stored in browser IndexedDB (extracts cover, title with filename fallback, author, and reading progress).
  - Table of contents (`T`), navigation history (`Alt+←` or `[`), bookmarks (`B`), pastel highlights with inline notes and Markdown export, and full-book search (`/`).

## Tech stack

- Runtime: Vanilla ES modules, `epubjs`, `jszip`, `highlight.js`
- Build and test: Node 26 LTS, Vite 8, Vitest 5, jsdom 31
- Container: Multi-stage `node:26-alpine` to `nginxinc/nginx-unprivileged:stable-alpine` on port `8080`

## Run locally

```bash
npm install
npm run dev
```

Open `http://localhost:5173` and drop any `.epub` file onto the library.

## Run with Docker

```bash
docker compose up -d --build
```

Open `http://localhost:8080`. Books, reading positions, bookmarks, and notes stay in your browser (IndexedDB and `localStorage`).

## Tests and build

```bash
npm test
npm run build
```

## Keyboard shortcuts

| Key | Action |
|---|---|
| `←` / `→`, `j` / `k`, `Space` / `Shift+Space` | Previous / Next page |
| `Alt+←` or `[` | Jump back to previous location |
| `T` | Table of Contents |
| `S` | Display & Reading Settings |
| `B` | Toggle Bookmark |
| `/` | Search in book |
| `Z` | Toggle Focus Mode (hide/show chrome) |
| `F` | Toggle Fullscreen |
| `Esc` | Close lightbox / drawers / exit Focus Mode |
