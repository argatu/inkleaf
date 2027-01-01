import ePub from 'epubjs';
import hljs from 'highlight.js/lib/common';
import { HIGHLIGHT_COLORS, buildRenditionCss } from './themes.js';

const MAX_SEARCH_RESULTS = 120;
const PLACEHOLDER_TITLE_RE = /^(book\s*title|untitled(\s*book)?|title|unknown(\s*title)?|none|n\/a|new\s*book)$/i;

export function resolveBookTitle(metaTitle, fallbackName = 'Untitled Book') {
  const cleanMeta = (metaTitle || '').trim();
  if (cleanMeta && !PLACEHOLDER_TITLE_RE.test(cleanMeta)) {
    return cleanMeta;
  }
  const cleanFile = (fallbackName || '')
    .replace(/\.epub$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleanFile || 'Untitled Book';
}

/**
 * Wraps epub.js Book + Rendition with PocketBook-like controls:
 * themes, layouts, highlights, full-book search, code copy buttons, and diagram zoom.
 */
export class EpubReader {
  constructor(viewerEl, callbacks = {}) {
    this.viewerEl = viewerEl;
    this.cb = callbacks;
    this.book = null;
    this.rendition = null;
    this.settings = null;
    this.currentLocation = null;
    this.locationsReady = false;
    this.tocFlat = [];
    this.appliedHighlights = new Set();
    this._openToken = 0;
    this._searchToken = 0;
    this._settingsQueue = Promise.resolve();
    this._lastWheelAt = 0;
  }

  async open(arrayBuffer, { cfi = null, settings, highlights = [] }) {
    const token = ++this._openToken;
    this.destroy();
    this.settings = { ...settings };

    const book = ePub(arrayBuffer);
    this.book = book;
    await book.ready;
    if (token !== this._openToken) {
      book.destroy();
      return;
    }

    const nav = await book.loaded.navigation;
    if (token !== this._openToken) return;

    const toc = nav?.toc || [];
    this.tocFlat = flattenToc(toc);
    this.cb.onToc?.(toc);

    await this._mountRendition(cfi, highlights, token);
    if (token !== this._openToken) return;

    // Generate pagination locations in the background so opening is instant.
    // shortcut: locations.generate(1600) is approximate page count; cache in IndexedDB if books > 50MB feel slow.
    book.locations.generate(1600).then(() => {
      if (token !== this._openToken || this.book !== book) return;
      this.locationsReady = true;
      this.cb.onLocationsReady?.();
      if (this.currentLocation) {
        this._emitLocation(this.currentLocation);
      }
    }).catch(() => {});
  }

  async _mountRendition(startCfi, highlights = [], token = this._openToken) {
    if (this.rendition) {
      this.rendition.destroy();
      this.rendition = null;
    }
    this.viewerEl.innerHTML = '';
    this.appliedHighlights.clear();

    const isScrolled = this.settings.layout === 'scrolled';
    const spread = this.settings.layout === 'spread' ? 'auto' : 'none';

    this.rendition = this.book.renderTo(this.viewerEl, {
      width: '100%',
      height: '100%',
      flow: isScrolled ? 'scrolled-doc' : 'paginated',
      spread,
      allowScriptedContent: false,
    });

    this.rendition.hooks.content.register((contents) => {
      this._injectStyles(contents);
      this._bindIframeInteractions(contents);
    });

    this.rendition.on('relocated', (location) => {
      if (token !== this._openToken) return;
      this.currentLocation = location;
      this._emitLocation(location);
    });

    this.rendition.on('selected', (cfiRange, contents) => {
      const sel = contents.window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const text = sel.toString().trim();
      if (!text) return;
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      const frame = contents.window.frameElement || this.viewerEl.querySelector('iframe');
      const iframeRect = frame?.getBoundingClientRect();
      const x = (iframeRect?.left || 0) + rect.left + rect.width / 2;
      const y = (iframeRect?.top || 0) + rect.top;
      const bottom = (iframeRect?.top || 0) + rect.bottom;
      this.cb.onSelect?.({ cfiRange, text, x, y, bottom, clearSelection: () => sel.removeAllRanges() });
    });

    this.rendition.on('click', (e) => {
      const target = e?.target;
      if (target?.closest?.('a, button, img.inkleaf-zoomable, svg.inkleaf-zoomable')) return;
      this.cb.onCanvasClick?.();
    });

    this._applyMargins();

    try {
      await this.rendition.display(startCfi || undefined);
    } catch {
      // Fall back to book start if a saved CFI is stale or corrupt
      if (token !== this._openToken) return;
      await this.rendition.display();
    }

    if (token !== this._openToken) return;
    for (const h of highlights) {
      this.addHighlightVisual(h);
    }
  }

  _injectStyles(contents) {
    const doc = contents.document;
    let styleEl = doc.getElementById('inkleaf-theme-style');
    if (!styleEl) {
      styleEl = doc.createElement('style');
      styleEl.id = 'inkleaf-theme-style';
      doc.head.appendChild(styleEl);
    }
    styleEl.textContent = buildRenditionCss(this.settings);
  }

  _bindIframeInteractions(contents) {
    const doc = contents.document;

    // Keyboard shortcuts work even when focus is inside the EPUB iframe
    doc.addEventListener('keydown', (e) => {
      this.cb.onKeydown?.(e);
    });

    // Debounced wheel page turning in paginated modes
    doc.addEventListener('wheel', (e) => {
      if (this.settings?.layout === 'scrolled') return;
      if (Math.abs(e.deltaY) < 12 && Math.abs(e.deltaX) < 12) return;
      const now = Date.now();
      if (now - this._lastWheelAt < 260) return;
      this._lastWheelAt = now;
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      e.preventDefault();
      this.cb.onWheelTurn?.(delta > 0 ? 1 : -1);
    }, { passive: false });

    // Syntax-highlight <pre> and publisher-styled code blocks (including Calibre/KittenPub divs)
    highlightCodeBlocks(doc, (rawText) => this.cb.onCopyCode?.(rawText));

    // Mark meaningful images/SVGs (skip tiny icons & linked images) as zoomable
    const markZoomable = (el) => {
      if (el.closest('a')) return;
      const rect = el.getBoundingClientRect();
      if ((rect.width && rect.width < 64) && (rect.height && rect.height < 64)) return;
      el.classList.add('inkleaf-zoomable');
    };
    doc.querySelectorAll('img, svg').forEach(markZoomable);

    // Click any zoomable image or SVG diagram to open full-screen lightbox
    doc.addEventListener('click', (e) => {
      const img = e.target.closest?.('img');
      if (img && img.src && !img.closest('a')) {
        const rect = img.getBoundingClientRect();
        if (rect.width >= 64 || rect.height >= 64) {
          e.preventDefault();
          e.stopPropagation();
          this.cb.onImageClick?.({ src: img.src, alt: img.alt || img.title || 'Diagram' });
          return;
        }
      }
      const svg = e.target.closest?.('svg');
      if (svg && !svg.closest('a')) {
        const rect = svg.getBoundingClientRect();
        if (rect.width >= 64 || rect.height >= 64) {
          const url = serializeSvgToDataUrl(svg);
          e.preventDefault();
          e.stopPropagation();
          this.cb.onImageClick?.({ src: url, alt: 'Vector Diagram' });
        }
      }
    });
  }

  _applyMargins() {
    const requested = Math.max(0, Number(this.settings?.margin) || 0);
    const parentWidth = this.viewerEl.parentElement?.clientWidth || window.innerWidth;
    const clamped = Math.min(requested, Math.floor(parentWidth * 0.18));
    this.viewerEl.style.paddingLeft = `${clamped}px`;
    this.viewerEl.style.paddingRight = `${clamped}px`;
  }

  applySettings(nextSettings, highlights = []) {
    this._settingsQueue = this._settingsQueue.then(async () => {
      const prevLayout = this.settings?.layout;
      this.settings = { ...nextSettings };

      if (!this.rendition) return;

      if (prevLayout !== nextSettings.layout) {
        const cfi = this.currentLocation?.start?.cfi;
        await this._mountRendition(cfi, highlights, this._openToken);
        return;
      }

      this._applyMargins();
      for (const contents of this.rendition.getContents()) {
        this._injectStyles(contents);
      }
      this.rendition.resize();
    });
    return this._settingsQueue;
  }

  _emitLocation(location) {
    const cfi = location?.start?.cfi || null;
    const href = location?.start?.href || '';
    const chapter = findChapterTitle(this.tocFlat, href);

    let percent = null;
    if (this.locationsReady && cfi && this.book?.locations) {
      percent = Math.round((this.book.locations.percentageFromCfi(cfi) || 0) * 100);
    } else if (typeof location?.start?.percentage === 'number' && location.start.percentage > 0) {
      percent = Math.round(location.start.percentage * 100);
    }

    const displayed = location?.start?.displayed;
    const pageLabel = displayed?.total
      ? `Ch. page ${displayed.page} of ${displayed.total}`
      : '';

    this.cb.onRelocated?.({ cfi, href, chapter, percent, pageLabel });
  }

  next() {
    return this.rendition?.next();
  }

  prev() {
    return this.rendition?.prev();
  }

  goTo(target) {
    return this.rendition?.display(target);
  }

  goToPercent(fraction) {
    if (!this.book?.locations || !this.locationsReady) return;
    const cfi = this.book.locations.cfiFromPercentage(Math.min(0.999, Math.max(0, fraction)));
    if (cfi) this.goTo(cfi);
  }

  addHighlightVisual(highlight) {
    if (!this.rendition) return;
    if (this.appliedHighlights.has(highlight.cfiRange)) {
      this.removeHighlightVisual(highlight.cfiRange);
    }
    const palette = HIGHLIGHT_COLORS[highlight.color] || HIGHLIGHT_COLORS.yellow;
    try {
      this.rendition.annotations.highlight(
        highlight.cfiRange,
        {},
        () => this.cb.onHighlightClick?.(highlight),
        'inkleaf-hl',
        { fill: palette.fill, 'fill-opacity': '1' }
      );
      this.appliedHighlights.add(highlight.cfiRange);
    } catch {
      // Ignore invalid or detached CFI ranges
    }
  }

  removeHighlightVisual(cfiRange) {
    if (!this.rendition) return;
    try {
      this.rendition.annotations.remove(cfiRange, 'highlight');
    } catch {
      // Ignore
    }
    this.appliedHighlights.delete(cfiRange);
  }

  async search(query) {
    const token = ++this._searchToken;
    if (!this.book || !query.trim()) return { results: [], truncated: false, cancelled: false };
    const q = query.trim();
    const results = [];
    let truncated = false;
    const activeHref = (this.currentLocation?.start?.href || '').split('#')[0];

    for (const item of this.book.spine.spineItems) {
      if (token !== this._searchToken) return { results: [], truncated: false, cancelled: true };
      const isCurrent = activeHref && item.href === activeHref;
      const wasLoaded = Boolean(item.document);
      try {
        if (!wasLoaded) {
          await item.load(this.book.load.bind(this.book));
        }
        if (token !== this._searchToken) return { results: [], truncated: false, cancelled: true };
        const matches = item.find(q) || [];
        const chapter = findChapterTitle(this.tocFlat, item.href);
        for (const m of matches) {
          results.push({ cfi: m.cfi, excerpt: m.excerpt.trim(), chapter });
          if (results.length >= MAX_SEARCH_RESULTS) {
            truncated = true;
            break;
          }
        }
      } catch {
        // Skip unreadable spine items
      } finally {
        if (!isCurrent && !wasLoaded) {
          item.unload();
        }
      }
      if (truncated) break;
    }
    return { results, truncated, cancelled: false };
  }

  destroy() {
    this._searchToken++;
    if (this.rendition) {
      this.rendition.destroy();
      this.rendition = null;
    }
    if (this.book) {
      this.book.destroy();
      this.book = null;
    }
    this.currentLocation = null;
    this.locationsReady = false;
    this.appliedHighlights.clear();
  }
}

export function extractCodeText(el) {
  if (el.tagName === 'PRE') {
    const codeEl = el.querySelector('code') || el;
    return (codeEl.textContent || '').replace(/\u00a0/g, ' ');
  }
  // Calibre/Leanpub EPUBs often represent each code line as a <p> or <div> child
  const blockChildren = Array.from(el.children).filter((c) =>
    /^(P|DIV|LI)$/.test(c.tagName)
  );
  if (blockChildren.length > 0) {
    return blockChildren
      .map((c) => (c.textContent || '').replace(/\u00a0/g, ' '))
      .join('\n');
  }
  const clone = el.cloneNode(true);
  clone.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  return (clone.textContent || '').replace(/\u00a0/g, ' ');
}

const CODE_CLASS_RE = /(code|listing|source|verbatim|snippet|mono|terminal|console)/i;
const MONO_FONT_RE = /(mono|courier|consolas|menlo|fira|jetbrains|inconsolata)/i;
const SHELL_PROMPT_RE = /^\s*\$\s+\S/m;

function hasDistinctBackground(style, bodyBg) {
  const bg = style?.backgroundColor || '';
  if (!bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') return false;
  return bg !== bodyBg;
}

function hasDistinctBorder(style) {
  if (!style) return false;
  const sides = [
    [style.borderLeftWidth, style.borderLeftStyle],
    [style.borderTopWidth, style.borderTopStyle],
  ];
  return sides.some(
    ([w, s]) => (parseFloat(w) || 0) >= 0.5 && s && s !== 'none' && s !== 'hidden'
  );
}

function isBoxStyled(style, bodyBg) {
  return hasDistinctBackground(style, bodyBg) || hasDistinctBorder(style);
}

const BRACE_LANGS = new Set([
  'go', 'javascript', 'typescript', 'java', 'c', 'cpp', 'csharp',
  'rust', 'kotlin', 'swift', 'php', 'json', 'css', 'scss',
]);

function detectLanguageHint(rawText) {
  if (SHELL_PROMPT_RE.test(rawText) && hljs.getLanguage('shell')) return 'shell';
  if (
    (/^\s*package\s+[a-z_]\w*\s*$/m.test(rawText) || /^\s*func\s+(\([^)]+\)\s+)?[A-Za-z_]\w*\s*\(/m.test(rawText)) &&
    hljs.getLanguage('go')
  ) {
    return 'go';
  }
  return null;
}

/**
 * Re-indents brace/paren-structured code (Go, JS/TS, Rust, Java, C, JSON, etc.)
 * when an EPUB's line-by-line markup has lost its leading whitespace.
 */
export function autoIndentBraceCode(rawText) {
  const lines = rawText.split('\n');
  const nonEmpty = lines.filter((l) => l.replace(/[\u200B-\u200D\uFEFF]/g, '').trim().length > 0);
  if (nonEmpty.length < 2) return rawText;

  // If the block already has meaningful indentation, leave it untouched.
  const indentedCount = nonEmpty.filter((l) => /^[ \t]+/.test(l)).length;
  if (indentedCount / nonEmpty.length >= 0.2) return rawText;

  let depth = 0;
  const switchDepths = [];
  const out = [];

  for (const rawLine of lines) {
    const line = rawLine.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    if (!line) {
      out.push('');
      continue;
    }

    // Strip line comments & quoted strings before counting structural braces/parens
    const stripped = line
      .replace(/\/\/.*$/, '')
      .replace(/`[^`]*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '')
      .trim();

    const startsWithClose = /^[\]})]/.test(stripped);
    if (startsWithClose) {
      depth = Math.max(0, depth - 1);
      while (switchDepths.length && depth < switchDepths[switchDepths.length - 1]) {
        switchDepths.pop();
      }
    }

    const inSwitch = switchDepths.length > 0 && depth === switchDepths[switchDepths.length - 1];
    const isCaseLabel = inSwitch && /^(case\b.*:|default\s*:)/.test(stripped);
    const lineDepth = Math.max(0, depth - (isCaseLabel ? 1 : 0));
    out.push('    '.repeat(lineDepth) + line);

    const opens = (stripped.match(/[{([]/g) || []).length;
    const closes = (stripped.match(/[})\]]/g) || []).length;
    const net = opens - closes;

    // A single line like `mux.HandleFunc(..., func(...) {` opens both `(` and `{`
    // and closes with `})`, so step by at most 1 indent level per line.
    if (net > 0 || (startsWithClose && /[{([]\s*$/.test(stripped))) {
      depth += 1;
      if (/\b(switch|select)\b/.test(stripped) && stripped.endsWith('{')) {
        switchDepths.push(depth);
      }
    }
  }

  return out.join('\n');
}

function highlightCodeText(rawText, langClass) {
  const hint = langClass && hljs.getLanguage(langClass) ? langClass : detectLanguageHint(rawText);
  let result = hint ? hljs.highlight(rawText, { language: hint }) : hljs.highlightAuto(rawText);
  let text = rawText;

  if (result?.language && BRACE_LANGS.has(result.language)) {
    const formatted = autoIndentBraceCode(rawText);
    if (formatted !== rawText) {
      text = formatted;
      result = hljs.highlight(text, { language: result.language });
    }
  }
  return { result, text };
}

function getCssIndentPx(el, win) {
  const style = win?.getComputedStyle?.(el) || el.style;
  let indent = 0;
  if (style) {
    indent += (parseFloat(style.marginLeft) || 0)
      + (parseFloat(style.paddingLeft) || 0)
      + Math.max(0, parseFloat(style.textIndent) || 0);
  }
  if (el.children.length === 1 && /^(P|DIV|SPAN)$/.test(el.firstElementChild.tagName)) {
    indent += getCssIndentPx(el.firstElementChild, win);
  }
  return indent;
}

function attachCopyButton(doc, block, rawText, onCopyCode) {
  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.className = 'inkleaf-copy-btn';
  btn.setAttribute('aria-label', 'Copy code to clipboard');
  btn.textContent = 'Copy';
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    onCopyCode?.(rawText);
    btn.textContent = 'Copied ✓';
    btn.classList.add('copied');
    setTimeout(() => {
      btn.textContent = 'Copy';
      btn.classList.remove('copied');
    }, 1500);
  });
  block.appendChild(btn);
}

function isSingleLineShaded(el) {
  if (!/^(P|DIV)$/.test(el.tagName)) return false;
  if (el.querySelector('pre, h1, h2, h3, h4, img, svg, table')) return false;
  // Allow 0 or 1 nested <p>/<div> (e.g. <div><p>code line</p></div>),
  // while keeping multi-paragraph containers (2+ blocks) separate.
  return el.querySelectorAll('p, div').length <= 1;
}

/**
 * Merges consecutive shaded sibling <p>/<div> elements (Calibre/KittenPub line-by-line
 * code listings) into a single syntax-highlighted .inkleaf-code-block with one Copy button.
 */
function mergeShadedSiblingCodeRuns(doc, win, bodyBg, onCopyCode) {
  const parents = [doc.body, ...doc.querySelectorAll('main, section, article, div')];
  const visited = new Set();

  for (const parent of parents) {
    if (!parent || visited.has(parent) || parent.closest('.inkleaf-code-block')) continue;
    visited.add(parent);

    const children = Array.from(parent.children);
    let i = 0;
    while (i < children.length) {
      const startEl = children[i];
      if (!isSingleLineShaded(startEl)) {
        i++;
        continue;
      }
      const startStyle = win?.getComputedStyle?.(startEl) || startEl.style;
      const startBoxKey = hasDistinctBackground(startStyle, bodyBg)
        ? `bg:${startStyle.backgroundColor}`
        : hasDistinctBorder(startStyle)
          ? `bd:${startStyle.borderLeftStyle}:${startStyle.borderLeftWidth}`
          : null;
      if (!startBoxKey) {
        i++;
        continue;
      }

      const run = [startEl];
      let j = i + 1;
      while (j < children.length) {
        const nextEl = children[j];
        if (!isSingleLineShaded(nextEl)) {
          break;
        }
        const nextStyle = win?.getComputedStyle?.(nextEl) || nextEl.style;
        const nextBoxKey = hasDistinctBackground(nextStyle, bodyBg)
          ? `bg:${nextStyle.backgroundColor}`
          : hasDistinctBorder(nextStyle)
            ? `bd:${nextStyle.borderLeftStyle}:${nextStyle.borderLeftWidth}`
            : null;
        if (nextBoxKey !== startBoxKey) break;
        run.push(nextEl);
        j++;
      }

      if (run.length >= 2) {
        const cssIndents = run.map((el) => getCssIndentPx(el, win));
        const nonEmptyIndents = cssIndents.filter(
          (_, idx) => extractCodeText(run[idx]).trim().length > 0
        );
        const baseCssIndent = nonEmptyIndents.length ? Math.min(...nonEmptyIndents) : 0;

        const rawText = run
          .map((el, idx) => {
            const line = extractCodeText(el).replace(/\t/g, '    ');
            if (!line.trim()) return '';
            const extraCss = Math.max(0, cssIndents[idx] - baseCssIndent);
            const cssSpaces = extraCss >= 5 ? Math.round(extraCss / 7) : 0;
            return ' '.repeat(cssSpaces) + line;
          })
          .join('\n');

        const isShell = SHELL_PROMPT_RE.test(rawText);
        let result = null;
        let finalText = rawText;
        try {
          if (rawText.trim().length >= 8 && rawText.length <= 40000) {
            const hl = highlightCodeText(rawText, null);
            result = hl.result;
            finalText = hl.text;
          }
        } catch {
          result = null;
        }

        if (result && (isShell || result.relevance >= 4)) {
          const wrapper = doc.createElement('div');
          wrapper.className = 'inkleaf-code-block';
          const code = doc.createElement('code');
          code.className = `hljs${result.language ? ` language-${result.language}` : ''}`;
          code.innerHTML = result.value;
          wrapper.appendChild(code);
          attachCopyButton(doc, wrapper, finalText, onCopyCode);

          parent.insertBefore(wrapper, run[0]);
          for (const el of run) el.remove();
        }
      }

      i = j;
    }
  }
}

/**
 * Finds <pre> blocks as well as div-based EPUB code blocks (e.g. Calibre/KittenPub
 * shaded boxes or consecutive shaded line siblings), applies highlight.js, and attaches Copy.
 */
export function highlightCodeBlocks(doc, onCopyCode) {
  const win = doc.defaultView;
  const bodyBg = win?.getComputedStyle?.(doc.body)?.backgroundColor || '';

  // First merge line-by-line shaded sibling code runs into unified blocks
  mergeShadedSiblingCodeRuns(doc, win, bodyBg, onCopyCode);

  const candidates = new Set();

  doc.querySelectorAll('pre').forEach((el) => candidates.add(el));

  doc.querySelectorAll('div, section, blockquote').forEach((el) => {
    if (el.classList.contains('inkleaf-code-block') || el.closest('.inkleaf-code-block')) return;
    if (el.querySelector('pre, h1, h2, h3, h4, img, svg, table, .inkleaf-code-block')) return;
    const text = extractCodeText(el).trim();
    if (text.length < 12 || text.length > 25000) return;

    const cls = typeof el.className === 'string' ? el.className : '';
    const style = win?.getComputedStyle?.(el) || el.style;
    const isPreSpace = (style?.whiteSpace || '').startsWith('pre');
    const isMono = MONO_FONT_RE.test(style?.fontFamily || '');
    const isBoxed = isBoxStyled(style, bodyBg);

    if (CODE_CLASS_RE.test(cls) || isPreSpace || isMono || isBoxed) {
      candidates.add(el);
    }
  });

  // Process outer-most valid candidates without nesting
  const ordered = Array.from(candidates).filter(
    (el) => !Array.from(candidates).some((other) => other !== el && other.contains(el))
  );

  for (const block of ordered) {
    if (block.querySelector('.inkleaf-copy-btn')) continue;
    const rawText = extractCodeText(block);
    if (!rawText.trim()) continue;

    const isShell = SHELL_PROMPT_RE.test(rawText);
    const isExplicitCode =
      block.tagName === 'PRE' ||
      isShell ||
      CODE_CLASS_RE.test(typeof block.className === 'string' ? block.className : '');

    let result = null;
    let finalText = rawText;
    try {
      const codeEl = block.querySelector('code');
      const langClass =
        [block.className, codeEl?.className]
          .filter((c) => typeof c === 'string')
          .join(' ')
          .match(/language-([a-z0-9_+-]+)/i)?.[1] || null;

      const hl = highlightCodeText(rawText, langClass);
      result = hl.result;
      finalText = hl.text;
    } catch {
      result = null;
    }

    // For heuristic shaded divs (no <pre> and no code class), require strong code relevance
    // so normal prose callout boxes are never turned into code blocks.
    if (!isExplicitCode && (!result || result.relevance < 5)) {
      continue;
    }

    block.classList.add('inkleaf-code-block');
    if (result?.value) {
      const code = doc.createElement('code');
      code.className = `hljs${result.language ? ` language-${result.language}` : ''}`;
      code.innerHTML = result.value;
      block.replaceChildren(code);
    }

    attachCopyButton(doc, block, finalText, onCopyCode);
  }
}

/**
 * Ensures an inline HTML5 <svg> has an explicit xmlns and dimensions before
 * serializing to a data URL so <img> renders it reliably in the lightbox.
 */
export function serializeSvgToDataUrl(svg) {
  const clone = svg.cloneNode(true);
  if (!clone.getAttribute('xmlns')) {
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }
  if (!clone.getAttribute('width') || !clone.getAttribute('height')) {
    const vb = (clone.getAttribute('viewBox') || '').trim().split(/[\s,]+/);
    if (vb.length === 4) {
      if (!clone.getAttribute('width')) clone.setAttribute('width', vb[2]);
      if (!clone.getAttribute('height')) clone.setAttribute('height', vb[3]);
    }
  }
  const serialized = new XMLSerializer().serializeToString(clone);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;
}

/**
 * Extracts title, author, and cover DataURL from an EPUB ArrayBuffer for the library shelf.
 */
export async function parseEpubMetadata(arrayBuffer, fallbackName = 'Untitled Book') {
  const book = ePub(arrayBuffer);
  try {
    await book.ready;
    const meta = await book.loaded.metadata;

    let coverDataUrl = null;
    try {
      const coverUrl = await book.coverUrl();
      if (coverUrl) {
        const resp = await fetch(coverUrl);
        const blob = await resp.blob();
        coverDataUrl = await blobToDataUrl(blob);
        URL.revokeObjectURL(coverUrl);
      }
    } catch {
      // Cover is optional
    }

    return {
      title: resolveBookTitle(meta?.title, fallbackName),
      author: meta?.creator?.trim() || 'Unknown Author',
      coverDataUrl,
    };
  } finally {
    book.destroy();
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function flattenToc(items, out = []) {
  for (const item of items || []) {
    out.push({ label: (item.label || '').trim(), href: (item.href || '').split('#')[0] });
    if (item.subitems?.length) flattenToc(item.subitems, out);
  }
  return out;
}

export function findChapterTitle(tocFlat, href) {
  if (!href) return '';
  const clean = href.split('#')[0];
  const exact = tocFlat.find(
    (t) => Boolean(t.href) && (t.href === clean || clean.endsWith('/' + t.href))
  );
  return exact?.label || '';
}
