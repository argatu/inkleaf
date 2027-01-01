export const THEMES = {
  paper: {
    id: 'paper',
    name: 'Pocket Paper',
    bg: '#f4f1ea',
    surface: '#ebe6dc',
    ink: '#262420',
    muted: '#6e685f',
    accent: '#4a7060',
    accentInk: '#f9f7f2',
    border: '#ddd6c8',
    codeBg: '#eae4d8',
    codeInk: '#25231f',
    link: '#355c7d',
    isDark: false,
    syntax: { comment: '#7a756c', keyword: '#2c5282', string: '#2f6b4f', number: '#9c4a2d', title: '#6b4270', attr: '#7c5c26', meta: '#4a6b7c' },
  },
  sepia: {
    id: 'sepia',
    name: 'Warm Sepia',
    bg: '#f2e7d3',
    surface: '#e8d9be',
    ink: '#3a2e21',
    muted: '#665543',
    accent: '#8a5a36',
    accentInk: '#f9f7f2',
    border: '#d9c6a5',
    codeBg: '#e7d7bc',
    codeInk: '#35291d',
    link: '#6d4c3d',
    isDark: false,
    syntax: { comment: '#85735e', keyword: '#3b5170', string: '#3d6647', number: '#9e472a', title: '#73415a', attr: '#855a24', meta: '#526873' },
  },
  sage: {
    id: 'sage',
    name: 'Kaleido Sage',
    bg: '#e9efe9',
    surface: '#dce5dc',
    ink: '#202922',
    muted: '#5c6b5f',
    accent: '#3b6b56',
    accentInk: '#f9f7f2',
    border: '#cad6cb',
    codeBg: '#dde7de',
    codeInk: '#1e2720',
    link: '#2e5e6e',
    isDark: false,
    syntax: { comment: '#637366', keyword: '#2b5470', string: '#2b6644', number: '#944d2e', title: '#66456e', attr: '#785d26', meta: '#3f6966' },
  },
  slate: {
    id: 'slate',
    name: 'Dusk Slate',
    bg: '#202428',
    surface: '#282d33',
    ink: '#d7dade',
    muted: '#9aa3ad',
    accent: '#7aa6be',
    accentInk: '#14181c',
    border: '#363c44',
    codeBg: '#191d21',
    codeInk: '#d2dae2',
    link: '#8ab4d0',
    isDark: true,
    syntax: { comment: '#7d8894', keyword: '#8ab4d8', string: '#8fc29b', number: '#d99f73', title: '#bfa0d6', attr: '#d4be7a', meta: '#82b8b8' },
  },
  night: {
    id: 'night',
    name: 'Night Ink',
    bg: '#141413',
    surface: '#1d1d1b',
    ink: '#c9c4ba',
    muted: '#928c81',
    accent: '#c29b61',
    accentInk: '#141413',
    border: '#2c2b28',
    codeBg: '#1c1c1a',
    codeInk: '#cfc9be',
    link: '#c9ab7a',
    isDark: true,
    syntax: { comment: '#7c776d', keyword: '#8eaec7', string: '#8fb896', number: '#d49a6a', title: '#baa0c7', attr: '#cfb578', meta: '#83b0a8' },
  },
};

export const HIGHLIGHT_COLORS = {
  yellow: { fill: 'rgba(235, 200, 95, 0.38)', swatch: '#e5c158' },
  green: { fill: 'rgba(130, 185, 145, 0.36)', swatch: '#7eb58c' },
  blue: { fill: 'rgba(120, 170, 210, 0.36)', swatch: '#76a5cc' },
  pink: { fill: 'rgba(215, 145, 160, 0.36)', swatch: '#d18e9d' },
};

export const FONT_FAMILIES = {
  serif: 'Georgia, "Palatino Linotype", Palatino, "Book Antiqua", serif',
  humanist: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  charter: 'Charter, "Iowan Old Style", "Bitstream Charter", Georgia, serif',
  mono: '"JetBrains Mono", "SF Mono", Menlo, Consolas, monospace',
  publisher: 'inherit',
};

export const CODE_FONTS = {
  jetbrains: '"JetBrains Mono", "SF Mono", Menlo, Monaco, Consolas, monospace',
  fira: '"Fira Code", "Cascadia Code", Consolas, "Liberation Mono", monospace',
  system: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
};

export const DEFAULT_SETTINGS = {
  theme: 'paper',
  kaleido: true,
  grain: true,
  einkFlash: true,
  warmth: 10,
  layout: 'single', // 'single' | 'spread' | 'scrolled'
  fontFamily: 'serif',
  codeFont: 'jetbrains',
  fontSize: 105,
  lineHeight: 1.6,
  contentWidth: 780,
  margin: 40,
  align: 'left',
  codeWrap: true,
  syntaxHighlight: true,
};

function clamp(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/**
 * Generates CSS rules injected into the EPUB iframe so books (especially technical
 * ones with code blocks, tables, and diagrams) match the PocketBook e-ink aesthetic.
 */
export function buildRenditionCss(settings) {
  const theme = THEMES[settings.theme] || THEMES.paper;
  const bodyFont = FONT_FAMILIES[settings.fontFamily] || FONT_FAMILIES.serif;
  const codeFont = CODE_FONTS[settings.codeFont] || CODE_FONTS.jetbrains;
  const fontSize = clamp(settings.fontSize, 70, 180, DEFAULT_SETTINGS.fontSize);
  const lineHeight = clamp(settings.lineHeight, 1.1, 2.4, DEFAULT_SETTINGS.lineHeight);
  const align = settings.align === 'justify' ? 'justify' : 'left';
  const fontFamilyRule = settings.fontFamily === 'publisher' ? '' : `font-family: ${bodyFont} !important;`;
  const hyphenRule = align === 'justify' ? 'hyphens: auto; -webkit-hyphens: auto;' : '';

  // Kaleido 3 color e-ink softens bright RGB diagrams; dark themes add a matte paper
  // backing behind transparent PNGs/SVGs so black-ink line art stays legible.
  const imgFilter = settings.kaleido
    ? theme.isDark
      ? 'filter: saturate(0.75) brightness(0.88) contrast(0.95);'
      : 'filter: saturate(0.72) sepia(0.08) contrast(0.96);'
    : theme.isDark
      ? 'filter: brightness(0.9);'
      : '';

  const imgThemeBlend = theme.isDark
    ? 'background-color: #e6e2d8; padding: 4px; border-radius: 6px;'
    : 'mix-blend-mode: multiply;';

  const preWrap = settings.codeWrap
    ? 'white-space: pre-wrap !important; overflow-wrap: anywhere !important; word-break: break-word !important;'
    : 'white-space: pre !important; overflow-wrap: normal !important; word-break: normal !important; overflow-x: auto !important;';

  const syn = theme.syntax || THEMES.paper.syntax;
  const syntaxCss = settings.syntaxHighlight === false
    ? ''
    : `
    .hljs-comment, .hljs-quote { color: ${syn.comment} !important; font-style: italic !important; }
    .hljs-keyword, .hljs-selector-tag, .hljs-subst { color: ${syn.keyword} !important; font-weight: 600; }
    .hljs-string, .hljs-doctag, .hljs-regexp { color: ${syn.string} !important; }
    .hljs-number, .hljs-literal, .hljs-symbol, .hljs-bullet { color: ${syn.number} !important; }
    .hljs-title, .hljs-section, .hljs-function, .hljs-name { color: ${syn.title} !important; }
    .hljs-type, .hljs-built_in, .hljs-attr, .hljs-attribute, .hljs-property { color: ${syn.attr} !important; }
    .hljs-meta, .hljs-tag, .hljs-variable, .hljs-template-variable { color: ${syn.meta} !important; }
    .hljs-addition { color: ${syn.string} !important; }
    .hljs-deletion { color: ${syn.number} !important; }
  `;

  return `
    *, *::before, *::after {
      box-sizing: border-box !important;
    }

    html, body {
      background-color: ${theme.bg} !important;
      color: ${theme.ink} !important;
      ${fontFamilyRule}
      font-size: ${fontSize}% !important;
      line-height: ${lineHeight} !important;
      text-align: ${align} !important;
      ${hyphenRule}
      overflow-wrap: break-word !important;
      -webkit-font-smoothing: antialiased;
      text-rendering: optimizeLegibility;
    }

    p, li, dd, dt, blockquote, figcaption, div {
      color: inherit !important;
      line-height: ${lineHeight} !important;
      max-width: 100% !important;
      overflow-wrap: break-word !important;
    }

    h1, h2, h3, h4, h5, h6 {
      color: ${theme.ink} !important;
      line-height: 1.3 !important;
      break-after: avoid;
      page-break-after: avoid;
    }

    a, a:link, a:visited {
      color: ${theme.link} !important;
      text-decoration-thickness: 1px;
      text-underline-offset: 2px;
    }

    pre, code, kbd, samp, tt,
    .inkleaf-code-block, .inkleaf-code-block code {
      font-family: ${codeFont} !important;
      color: ${theme.codeInk} !important;
      max-width: 100% !important;
      overflow-wrap: anywhere !important;
      word-break: break-word !important;
    }

    pre, .inkleaf-code-block {
      position: relative !important;
      max-width: 100% !important;
      background-color: ${theme.codeBg} !important;
      border: 1px solid ${theme.border} !important;
      border-radius: 6px !important;
      padding: 0.85em 1em !important;
      margin: 1em 0 !important;
      font-size: 0.84em !important;
      line-height: 1.48 !important;
      text-align: left !important;
      hyphens: none !important;
      ${preWrap}
    }

    pre code, .inkleaf-code-block code {
      background: transparent !important;
      padding: 0 !important;
      font-size: 1em !important;
      display: block !important;
    }

    code, kbd, samp {
      background-color: ${theme.codeBg} !important;
      padding: 0.12em 0.32em !important;
      border-radius: 3px !important;
      font-size: 0.88em !important;
    }
    ${syntaxCss}

    .inkleaf-copy-btn {
      position: absolute;
      top: 6px;
      right: 6px;
      padding: 3px 8px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif !important;
      font-size: 11px !important;
      line-height: 1.4 !important;
      border-radius: 5px;
      border: 1px solid ${theme.border};
      background: ${theme.bg};
      color: ${theme.muted};
      cursor: pointer;
      opacity: 0.72;
      transition: opacity 120ms ease, color 120ms ease, border-color 120ms ease;
    }
    pre:hover .inkleaf-copy-btn, .inkleaf-copy-btn:hover, .inkleaf-copy-btn:focus { opacity: 1; }
    .inkleaf-copy-btn:hover { color: ${theme.ink}; border-color: ${theme.accent}; }
    .inkleaf-copy-btn.copied { opacity: 1; color: ${theme.accent}; border-color: ${theme.accent}; }

    blockquote {
      border-left: 3px solid ${theme.accent} !important;
      background-color: ${theme.surface} !important;
      margin: 1em 0 !important;
      padding: 0.6em 1em !important;
      border-radius: 0 4px 4px 0;
    }

    table {
      border-collapse: collapse !important;
      max-width: 100% !important;
      font-size: 0.9em !important;
      margin: 1em 0 !important;
    }

    th, td {
      border: 1px solid ${theme.border} !important;
      padding: 0.4em 0.6em !important;
      background-color: transparent !important;
      color: ${theme.ink} !important;
    }

    th {
      background-color: ${theme.surface} !important;
    }

    img, svg {
      max-width: 100% !important;
      height: auto !important;
      border-radius: 3px;
      ${imgThemeBlend}
      ${imgFilter}
    }

    img.inkleaf-zoomable, svg.inkleaf-zoomable {
      cursor: zoom-in !important;
    }

    hr {
      border: none !important;
      border-top: 1px solid ${theme.border} !important;
    }

    ::selection {
      background: ${theme.accent}44;
    }
  `;
}

export function exportHighlightsMarkdown(book, highlights) {
  const title = book?.title || 'Untitled Book';
  const author = book?.author ? ` — ${book.author}` : '';
  const lines = [`# ${title}${author}`, ''];

  if (!highlights || highlights.length === 0) {
    lines.push('_No highlights yet._');
    return lines.join('\n');
  }

  for (const h of highlights) {
    const chapter = h.chapter ? ` (${h.chapter})` : '';
    lines.push(`> ${h.text.trim().replace(/\n+/g, '\n> ')}`);
    lines.push(`> — *${h.color}*${chapter}`);
    if (h.note) {
      lines.push('', h.note.trim());
    }
    lines.push('');
  }

  return lines.join('\n').trimEnd() + '\n';
}
