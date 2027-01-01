import { describe, expect, it, beforeEach } from 'vitest';
import {
  DEFAULT_SETTINGS,
  THEMES,
  buildRenditionCss,
  exportHighlightsMarkdown,
} from '../src/themes.js';
import {
  getBookState,
  loadSettings,
  saveBookState,
  saveSettings,
} from '../src/storage.js';
import {
  findChapterTitle,
  flattenToc,
  highlightCodeBlocks,
  resolveBookTitle,
  serializeSvgToDataUrl,
} from '../src/reader.js';

describe('themes & rendition CSS', () => {
  it('injects theme colors, typography, and Kaleido filter for technical books', () => {
    const css = buildRenditionCss({
      ...DEFAULT_SETTINGS,
      theme: 'sepia',
      kaleido: true,
      codeWrap: true,
      fontSize: 115,
    });
    expect(css).toContain(THEMES.sepia.bg);
    expect(css).toContain(THEMES.sepia.codeBg);
    expect(css).toContain('font-size: 115%');
    expect(css).toContain('saturate(0.72)');
    expect(css).toContain('overflow-wrap: anywhere');
    expect(css).toContain('mix-blend-mode: multiply');
  });

  it('adds matte paper backing to diagrams in dark themes', () => {
    const css = buildRenditionCss({ ...DEFAULT_SETTINGS, theme: 'night', kaleido: true });
    expect(css).toContain('background-color: #e6e2d8');
    expect(css).toContain('brightness(0.88)');
  });

  it('enables hyphenation when justified and clamps out-of-range values', () => {
    const css = buildRenditionCss({
      ...DEFAULT_SETTINGS,
      align: 'justify',
      fontSize: 999,
      lineHeight: 0.2,
      fontFamily: 'publisher',
    });
    expect(css).toContain('hyphens: auto');
    expect(css).toContain('font-size: 180%');
    expect(css).toContain('line-height: 1.1');
    expect(css).not.toContain('Georgia');
  });

  it('respects horizontal code scroll when codeWrap is disabled', () => {
    const css = buildRenditionCss({ ...DEFAULT_SETTINGS, codeWrap: false });
    expect(css).toContain('overflow-x: auto');
  });

  it('emits muted e-ink syntax highlighting rules and allows toggling them off', () => {
    const onCss = buildRenditionCss({ ...DEFAULT_SETTINGS, theme: 'paper', syntaxHighlight: true });
    expect(onCss).toContain('.hljs-keyword');
    expect(onCss).toContain(THEMES.paper.syntax.keyword);

    const offCss = buildRenditionCss({ ...DEFAULT_SETTINGS, syntaxHighlight: false });
    expect(offCss).not.toContain('.hljs-keyword');
  });

  it('exports highlights and notes to clean Markdown', () => {
    const md = exportHighlightsMarkdown(
      { title: 'Designing Data-Intensive Applications', author: 'Martin Kleppmann' },
      [
        {
          text: 'Reliability means continuing to work correctly even when things go wrong.',
          color: 'green',
          chapter: 'Chapter 1',
          note: 'Core definition',
        },
      ]
    );
    expect(md).toContain('# Designing Data-Intensive Applications — Martin Kleppmann');
    expect(md).toContain('> Reliability means continuing to work correctly');
    expect(md).toContain('— *green* (Chapter 1)');
    expect(md).toContain('Core definition');
  });

  it('handles empty highlights list gracefully', () => {
    const md = exportHighlightsMarkdown({ title: 'Test Book' }, []);
    expect(md).toContain('_No highlights yet._');
  });
});

describe('reader helpers', () => {
  it('flattens nested TOC and avoids partial-suffix false positives', () => {
    const flat = flattenToc([
      {
        label: '  Part I ',
        href: 'part1.xhtml#top',
        subitems: [
          { label: 'Ch 1', href: 'ch1.xhtml' },
          { label: 'Empty', href: '' },
        ],
      },
    ]);
    expect(findChapterTitle(flat, 'OEBPS/ch1.xhtml')).toBe('Ch 1');
    expect(findChapterTitle(flat, 'OEBPS/other_ch1.xhtml')).toBe('');
    expect(findChapterTitle(flat, 'part1.xhtml#sec2')).toBe('Part I');
  });

  it('falls back to cleaned filename when EPUB metadata has a placeholder title', () => {
    expect(resolveBookTitle('book title', 'stockflow_kubernetes-guide.epub')).toBe(
      'stockflow kubernetes guide'
    );
    expect(resolveBookTitle('  Untitled  ', 'DDIA.epub')).toBe('DDIA');
    expect(resolveBookTitle('Designing Data-Intensive Applications', 'ddia.epub')).toBe(
      'Designing Data-Intensive Applications'
    );
  });

  it('detects and syntax-highlights Calibre/KittenPub shaded div code blocks without touching prose callouts', () => {
    const doc = document.implementation.createHTMLDocument('chapter');
    doc.body.innerHTML = `
      <div class="calibre8" style="background-color: rgb(245, 242, 234);">
        <p>// Package dbfiles embeds SQL migrations.</p>
        <p>package main</p>
        <p>import "fmt"</p>
        <p>func main() { fmt.Println("hi") }</p>
      </div>
      <div class="calibre8" style="background-color: rgb(245, 242, 234);">
        <p>Remember to keep your cluster backed up before running migrations in production.</p>
      </div>
    `;

    highlightCodeBlocks(doc);
    const [codeDiv, proseDiv] = doc.querySelectorAll('.calibre8');
    expect(codeDiv.classList.contains('inkleaf-code-block')).toBe(true);
    expect(codeDiv.querySelector('.hljs-keyword')).not.toBeNull();
    expect(codeDiv.querySelector('.inkleaf-copy-btn')).not.toBeNull();

    expect(proseDiv.classList.contains('inkleaf-code-block')).toBe(false);
    expect(proseDiv.querySelector('.inkleaf-copy-btn')).toBeNull();
  });

  it('merges consecutive shaded sibling line divs (including <div><p>line</p></div>) into one highlighted code block', () => {
    const doc = document.implementation.createHTMLDocument('chapter');
    doc.body.innerHTML = `
      <div style="background-color: rgb(245, 242, 234);"><p>type Store struct {</p></div>
      <div style="background-color: rgb(245, 242, 234); margin-left: 28px;"><p>pool *pgxpool.Pool</p></div>
      <div style="background-color: rgb(245, 242, 234);"><p>}</p></div>
      <div style="background-color: rgb(245, 242, 234);"><p>func New(pool *pgxpool.Pool) *Store {</p></div>
      <div style="background-color: rgb(245, 242, 234); margin-left: 28px;"><p>    return &amp;Store{pool: pool}</p></div>
      <div style="background-color: rgb(245, 242, 234);"><p>}</p></div>
    `;

    let copied = '';
    highlightCodeBlocks(doc, (txt) => { copied = txt; });
    const blocks = doc.querySelectorAll('.inkleaf-code-block');
    expect(blocks).toHaveLength(1);
    expect(blocks[0].querySelectorAll('.hljs-keyword').length).toBeGreaterThanOrEqual(3);
    blocks[0].querySelector('.inkleaf-copy-btn').click();
    expect(copied).toContain('    pool *pgxpool.Pool');
    expect(copied).toContain('        return &Store{pool: pool}');
  });

  it('highlights bordered bash/shell command boxes starting with $ prompts', () => {
    const doc = document.implementation.createHTMLDocument('chapter');
    doc.body.innerHTML = `
      <div style="border: 1px solid #333;">
        <p>$ docker exec stockflow-db psql -U stockflow -c 'select * from inventory.stock;'</p>
        <p>SKU-1001 | 25</p>
      </div>
    `;

    highlightCodeBlocks(doc);
    const block = doc.querySelector('.inkleaf-code-block');
    expect(block).not.toBeNull();
    expect(block.querySelector('code.language-shell')).not.toBeNull();
    expect(block.querySelector('.hljs-meta')).not.toBeNull();
    expect(block.querySelector('.inkleaf-copy-btn')).not.toBeNull();
  });

  it('detects Go (not Python) and restores nested brace/switch indentation when flat', () => {
    const doc = document.implementation.createHTMLDocument('chapter');
    doc.body.innerHTML = `
      <div style="background-color: rgb(245, 242, 234);">package main</div>
      <div style="background-color: rgb(245, 242, 234);">import (</div>
      <div style="background-color: rgb(245, 242, 234);">"log"</div>
      <div style="background-color: rgb(245, 242, 234);">)</div>
      <div style="background-color: rgb(245, 242, 234);">func main() {</div>
      <div style="background-color: rgb(245, 242, 234);">mux.HandleFunc("GET /x", func(w int) {</div>
      <div style="background-color: rgb(245, 242, 234);">if err != nil {</div>
      <div style="background-color: rgb(245, 242, 234);">return</div>
      <div style="background-color: rgb(245, 242, 234);">\u200b}</div>
      <div style="background-color: rgb(245, 242, 234);">switch {</div>
      <div style="background-color: rgb(245, 242, 234);">case err != nil:</div>
      <div style="background-color: rgb(245, 242, 234);">log.Fatal(err)</div>
      <div style="background-color: rgb(245, 242, 234);">default:</div>
      <div style="background-color: rgb(245, 242, 234);">log.Println("ok")</div>
      <div style="background-color: rgb(245, 242, 234);">}</div>
      <div style="background-color: rgb(245, 242, 234);">})</div>
      <div style="background-color: rgb(245, 242, 234);">}</div>
    `;

    let copied = '';
    highlightCodeBlocks(doc, (txt) => { copied = txt; });
    const block = doc.querySelector('.inkleaf-code-block');
    expect(block.querySelector('code.language-go')).not.toBeNull();
    block.querySelector('.inkleaf-copy-btn').click();
    expect(copied).toContain('    "log"');
    expect(copied).toContain('    mux.HandleFunc("GET /x", func(w int) {\n        if err != nil {\n            return\n        }');
    expect(copied).toContain('        switch {\n        case err != nil:\n            log.Fatal(err)\n        default:\n            log.Println("ok")\n        }\n    })');
  });

  it('adds xmlns and viewBox dimensions when serializing inline SVGs', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 360 90');
    const url = serializeSvgToDataUrl(svg);
    const decoded = decodeURIComponent(url.replace('data:image/svg+xml;charset=utf-8,', ''));
    expect(decoded).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(decoded).toContain('width="360"');
    expect(decoded).toContain('height="90"');
  });
});

describe('local state & settings persistence', () => {
  const store = new Map();
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: mockStorage,
      configurable: true,
      writable: true,
    });
    store.clear();
  });

  it('returns defaults when no settings exist and merges saved updates', () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    saveSettings({ theme: 'night', fontSize: 125 });
    const loaded = loadSettings();
    expect(loaded.theme).toBe('night');
    expect(loaded.fontSize).toBe(125);
    expect(loaded.kaleido).toBe(DEFAULT_SETTINGS.kaleido);
  });

  it('persists per-book progress, bookmarks, and highlights', () => {
    const bookId = 'book-123';
    expect(getBookState(bookId)).toEqual({
      cfi: null,
      percent: 0,
      bookmarks: [],
      highlights: [],
    });

    saveBookState(bookId, {
      cfi: 'epubcfi(/6/4!/4/2/1:0)',
      percent: 42,
      bookmarks: [{ id: '1', cfi: 'epubcfi(/6/4!/4/2/1:0)', percent: 42 }],
    });

    const st = getBookState(bookId);
    expect(st.percent).toBe(42);
    expect(st.bookmarks).toHaveLength(1);
    expect(st.highlights).toEqual([]);
  });

  it('survives localStorage quota errors without throwing', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: () => null,
        setItem: () => { throw new Error('QuotaExceededError'); },
        removeItem: () => {},
      },
      configurable: true,
      writable: true,
    });
    expect(() => saveSettings({ theme: 'sage' })).not.toThrow();
    expect(() => saveBookState('b1', { percent: 50 })).not.toThrow();
  });
});
