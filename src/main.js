import {
  DEFAULT_SETTINGS,
  HIGHLIGHT_COLORS,
  THEMES,
  exportHighlightsMarkdown,
} from './themes.js';
import {
  deleteBook,
  getBook,
  getBookState,
  listBooks,
  loadSettings,
  saveBook,
  saveBookState,
  saveSettings,
  touchBookOpened,
} from './storage.js';
import { EpubReader, parseEpubMetadata } from './reader.js';

const $ = (id) => document.getElementById(id);
const newId = () =>
  crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

async function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall back to execCommand for non-HTTPS LAN Docker hosts
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand?.('copy') ?? false;
  document.body.removeChild(ta);
  return ok;
}

let settings = loadSettings();
let books = [];
let activeBook = null;
let activeState = null;
let activeLocation = null;
let pendingSelection = null;
let historyStack = [];
let toastTimer = null;
let lbZoom = 1;
let lbNaturalWidth = 0;
let windowDragDepth = 0;
let lastWindowWheelAt = 0;

const reader = new EpubReader($('viewer'), {
  onToc: (toc) => renderToc(toc),
  onRelocated: (loc) => handleRelocated(loc),
  onLocationsReady: () => {
    $('progress-slider').disabled = false;
  },
  onSelect: (sel) => showHighlightPopover(sel),
  onCanvasClick: () => handleCanvasClick(),
  onImageClick: ({ src, alt }) => openLightbox(src, alt),
  onKeydown: (e) => handleKeydown(e),
  onWheelTurn: (dir) => turnPage(dir),
  onCopyCode: async (text) => {
    const ok = await copyTextToClipboard(text);
    showToast(ok ? 'Code copied to clipboard' : 'Could not copy to clipboard');
  },
  onHighlightClick: (hl) => {
    openDrawer('nav-drawer', 'highlights');
    focusNoteCard(hl.id);
  },
});

// --- Theme & Shell Appearance ---

function applyShellAppearance() {
  const theme = THEMES[settings.theme] || THEMES.paper;
  document.documentElement.dataset.theme = theme.id;
  document.documentElement.dataset.kaleido = settings.kaleido ? 'on' : 'off';
  document.body.dataset.grain = settings.grain ? 'on' : 'off';
  $('reader-view').dataset.layout = settings.layout;
  const widthPx = Math.min(1400, Math.max(520, Number(settings.contentWidth) || DEFAULT_SETTINGS.contentWidth));
  $('reader-view').style.setProperty('--reader-width', `${widthPx}px`);

  const maxWarmth = theme.isDark ? 0.12 : 0.22;
  const warmthAlpha = ((Number(settings.warmth) || 0) / 100) * maxWarmth;
  $('warmth-overlay').style.backgroundColor = `rgba(255, 166, 70, ${warmthAlpha.toFixed(3)})`;

  syncSettingsControls();
  renderLibraryThemeDots();
}

function updateSettings(patch) {
  settings = saveSettings({ ...settings, ...patch });
  applyShellAppearance();
  if (activeBook) {
    reader.applySettings(settings, activeState?.highlights || []);
  }
}

function triggerEinkFlash() {
  if (!settings.einkFlash) return;
  const el = $('eink-flash');
  el.classList.add('active');
  setTimeout(() => el.classList.remove('active'), 95);
}

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2200);
}

// --- Library View ---

function renderLibraryThemeDots() {
  const container = $('library-theme-dots');
  container.innerHTML = '';
  for (const t of Object.values(THEMES)) {
    const btn = document.createElement('button');
    const isActive = settings.theme === t.id;
    btn.className = `theme-dot${isActive ? ' active' : ''}`;
    btn.style.background = t.bg;
    btn.title = t.name;
    btn.setAttribute('aria-label', t.name);
    btn.setAttribute('aria-pressed', String(isActive));
    btn.onclick = () => updateSettings({ theme: t.id });
    container.appendChild(btn);
  }
}

async function refreshLibrary() {
  try {
    books = await listBooks();
  } catch (err) {
    console.error('Failed to read library:', err);
    books = [];
    showToast('Could not access local library storage');
  }
  renderBookGrid();
}

function renderBookGrid() {
  const hasBooks = books.length > 0;
  $('drop-zone').classList.toggle('hidden', hasBooks);
  $('shelf-section').classList.toggle('hidden', !hasBooks);

  const filter = ($('library-filter').value || '').trim().toLowerCase();
  const filtered = filter
    ? books.filter(
        (b) =>
          b.title.toLowerCase().includes(filter) ||
          b.author.toLowerCase().includes(filter)
      )
    : books;

  $('book-count').textContent = hasBooks ? `(${books.length})` : '';
  $('empty-library').classList.toggle('hidden', filtered.length > 0 || !hasBooks);

  const grid = $('book-grid');
  grid.innerHTML = '';

  for (const book of filtered) {
    const st = getBookState(book.id);
    const pct = Math.min(100, Math.max(0, st.percent || 0));
    const card = document.createElement('article');
    card.className = 'book-card';
    card.tabIndex = 0;

    const cover = document.createElement('div');
    cover.className = 'book-cover';
    if (book.coverDataUrl) {
      const img = document.createElement('img');
      img.src = book.coverDataUrl;
      img.alt = book.title;
      cover.appendChild(img);
    } else {
      const fb = document.createElement('div');
      fb.className = 'book-cover-fallback';
      fb.textContent = book.title;
      const authorSmall = document.createElement('small');
      authorSmall.textContent = book.author;
      fb.appendChild(authorSmall);
      cover.appendChild(fb);
    }

    const delBtn = document.createElement('button');
    delBtn.className = 'book-delete';
    delBtn.textContent = '✕';
    delBtn.title = 'Remove book';
    delBtn.setAttribute('aria-label', `Remove ${book.title}`);
    delBtn.onclick = async (e) => {
      e.stopPropagation();
      if (!confirm(`Remove "${book.title}" from your library?`)) return;
      await deleteBook(book.id);
      await refreshLibrary();
      showToast('Removed from library');
    };
    cover.appendChild(delBtn);

    const info = document.createElement('div');
    info.className = 'book-info';

    const titleEl = document.createElement('div');
    titleEl.className = 'book-title';
    titleEl.textContent = book.title;

    const authorEl = document.createElement('div');
    authorEl.className = 'book-author';
    authorEl.textContent = book.author;

    const progRow = document.createElement('div');
    progRow.className = 'book-progress-row';

    const track = document.createElement('div');
    track.className = 'book-progress-track';
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuenow', String(pct));
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');

    const fill = document.createElement('div');
    fill.className = 'book-progress-fill';
    fill.style.width = `${pct}%`;
    track.appendChild(fill);

    const label = document.createElement('span');
    label.className = 'book-progress-label';
    label.textContent = pct >= 100 ? 'Done' : pct > 0 ? `${pct}%` : st.cfi ? 'Started' : 'New';

    progRow.append(track, label);
    info.append(titleEl, authorEl, progRow);
    card.append(cover, info);

    card.onclick = () => openBook(book.id);
    card.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openBook(book.id);
      }
    };
    grid.appendChild(card);
  }
}

function hasZipSignature(buffer) {
  if (!buffer || buffer.byteLength < 4) return false;
  const bytes = new Uint8Array(buffer, 0, 4);
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

async function importEpubFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => /\.epub$/i.test(f.name));
  if (!files.length) {
    showToast('Please select a .epub file');
    return;
  }

  let importedCount = 0;
  let lastImportedId = null;

  for (const file of files) {
    try {
      const arrayBuffer = await file.arrayBuffer();
      if (!hasZipSignature(arrayBuffer)) {
        showToast(`${file.name} is not a valid EPUB archive`);
        continue;
      }
      const meta = await parseEpubMetadata(arrayBuffer.slice(0), file.name);
      const id = newId();
      await saveBook({
        id,
        title: meta.title,
        author: meta.author,
        fileName: file.name,
        coverDataUrl: meta.coverDataUrl,
        size: file.size,
        addedAt: Date.now(),
        lastOpenedAt: Date.now(),
        data: arrayBuffer,
      });
      importedCount++;
      lastImportedId = id;
    } catch (err) {
      console.error('Failed to import EPUB:', err);
      showToast(`Could not open ${file.name}`);
    }
  }

  await refreshLibrary();
  if (files.length === 1 && importedCount === 1 && lastImportedId) {
    openBook(lastImportedId);
  } else if (importedCount > 0) {
    showToast(`Added ${importedCount} book${importedCount === 1 ? '' : 's'}`);
  }
}

// --- Reader View & Navigation History ---

function pushHistory() {
  const cfi = activeLocation?.cfi;
  if (!cfi) return;
  if (historyStack[historyStack.length - 1] === cfi) return;
  historyStack.push(cfi);
  if (historyStack.length > 30) historyStack.shift();
  updateHistoryButton();
}

function jumpWithHistory(target) {
  pushHistory();
  reader.goTo(target);
}

function goHistoryBack() {
  const prevCfi = historyStack.pop();
  updateHistoryButton();
  if (prevCfi) {
    reader.goTo(prevCfi);
  }
}

function updateHistoryButton() {
  $('btn-history-back').classList.toggle('hidden', historyStack.length === 0);
}

async function openBook(bookId) {
  let record;
  try {
    record = await getBook(bookId);
  } catch (err) {
    console.error('Failed to load book:', err);
    showToast('Could not load book from storage');
    return;
  }
  if (!record) {
    showToast('Book not found');
    return;
  }

  activeBook = record;
  activeState = getBookState(bookId);
  activeLocation = null;
  historyStack = [];
  updateHistoryButton();
  touchBookOpened(bookId).catch(() => {});

  $('library-view').classList.add('hidden');
  $('reader-view').classList.remove('hidden', 'chrome-hidden');
  $('reader-book-title').textContent = record.title;
  $('reader-chapter-title').textContent = '';
  $('footer-location').textContent = 'Opening…';
  $('footer-percent').textContent = `${activeState.percent || 0}%`;
  $('progress-slider').value = (activeState.percent || 0) * 10;
  $('progress-slider').disabled = true;

  closeAllDrawers();
  renderBookmarks();
  renderHighlights();

  try {
    await reader.open(record.data.slice(0), {
      cfi: activeState.cfi,
      settings,
      highlights: activeState.highlights,
    });
  } catch (err) {
    console.error('Error rendering EPUB:', err);
    showToast('Failed to render EPUB');
    closeReader();
  }
}

function closeReader() {
  hideHighlightPopover();
  closeLightbox();
  closeAllDrawers();
  reader.destroy();
  activeBook = null;
  activeState = null;
  activeLocation = null;
  historyStack = [];
  updateHistoryButton();

  $('reader-view').classList.add('hidden');
  $('reader-view').classList.remove('chrome-hidden');
  $('library-view').classList.remove('hidden');
  refreshLibrary();
}

function handleRelocated(loc) {
  activeLocation = loc;
  $('reader-chapter-title').textContent = loc.chapter || '';
  $('footer-location').textContent = loc.pageLabel || loc.chapter || '';

  const effectivePercent = loc.percent !== null ? loc.percent : (activeState?.percent ?? 0);
  $('footer-percent').textContent = `${effectivePercent}%`;
  $('progress-slider').value = effectivePercent * 10;

  if (activeBook && loc.cfi) {
    const patch = loc.percent !== null ? { cfi: loc.cfi, percent: loc.percent } : { cfi: loc.cfi };
    activeState = saveBookState(activeBook.id, patch);
    updateBookmarkButton();
  }
  highlightCurrentTocItem(loc.href);
}

function turnPage(dir) {
  hideHighlightPopover();
  triggerEinkFlash();
  if (dir > 0) reader.next();
  else reader.prev();
}

function handleCanvasClick() {
  hideHighlightPopover();
  if (isAnyDrawerOpen()) {
    closeAllDrawers();
  }
}

function toggleFocusMode() {
  const hidden = $('reader-view').classList.toggle('chrome-hidden');
  showToast(hidden ? 'Focus mode on (press Z to show controls)' : 'Controls visible');
}

// --- TOC, Bookmarks, Highlights, Search ---

function renderToc(items) {
  const container = $('tab-toc');
  container.innerHTML = '';
  if (!items || !items.length) {
    container.innerHTML = '<p class="muted">No table of contents in this book.</p>';
    return;
  }

  const buildList = (entries) => {
    const ul = document.createElement('ul');
    ul.className = 'toc-list';
    for (const entry of entries) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.className = 'toc-item-btn';
      btn.dataset.href = (entry.href || '').split('#')[0];
      btn.textContent = (entry.label || 'Untitled').trim();
      btn.onclick = () => {
        jumpWithHistory(entry.href);
        closeAllDrawers();
      };
      li.appendChild(btn);
      if (entry.subitems?.length) li.appendChild(buildList(entry.subitems));
      ul.appendChild(li);
    }
    return ul;
  };

  container.appendChild(buildList(items));
}

function highlightCurrentTocItem(href) {
  if (!href) return;
  const clean = href.split('#')[0];
  document.querySelectorAll('.toc-item-btn').forEach((btn) => {
    const target = btn.dataset.href;
    const match = Boolean(target) && (target === clean || clean.endsWith('/' + target));
    btn.classList.toggle('current', match);
  });
}

function updateBookmarkButton() {
  if (!activeState || !activeLocation?.cfi) return;
  const exists = activeState.bookmarks.some((b) => b.cfi === activeLocation.cfi);
  const btn = $('btn-bookmark');
  btn.classList.toggle('active', exists);
  btn.setAttribute('aria-pressed', String(exists));
}

function toggleBookmark() {
  if (!activeBook || !activeLocation?.cfi) return;
  const list = [...activeState.bookmarks];
  const idx = list.findIndex((b) => b.cfi === activeLocation.cfi);
  if (idx >= 0) {
    list.splice(idx, 1);
    showToast('Bookmark removed');
  } else {
    list.unshift({
      id: newId(),
      cfi: activeLocation.cfi,
      chapter: activeLocation.chapter || 'Bookmark',
      percent: activeLocation.percent ?? activeState.percent ?? 0,
      createdAt: Date.now(),
    });
    showToast('Page bookmarked');
  }
  activeState = saveBookState(activeBook.id, { bookmarks: list });
  updateBookmarkButton();
  renderBookmarks();
}

function renderBookmarks() {
  const container = $('bookmarks-list');
  container.innerHTML = '';
  const list = activeState?.bookmarks || [];
  if (!list.length) {
    container.innerHTML = '<p class="muted">Press B or tap the bookmark icon to save a page.</p>';
    return;
  }

  for (const bm of list) {
    const card = document.createElement('div');
    card.className = 'list-card';

    const head = document.createElement('div');
    head.className = 'list-card-head';
    const title = document.createElement('span');
    title.className = 'list-card-title';
    title.textContent = bm.chapter || 'Bookmark';
    const del = document.createElement('button');
    del.className = 'btn btn-sm btn-ghost';
    del.textContent = '✕';
    del.setAttribute('aria-label', 'Delete bookmark');
    del.onclick = (e) => {
      e.stopPropagation();
      const next = activeState.bookmarks.filter((x) => x.id !== bm.id);
      activeState = saveBookState(activeBook.id, { bookmarks: next });
      updateBookmarkButton();
      renderBookmarks();
    };
    head.append(title, del);

    const meta = document.createElement('p');
    meta.className = 'list-card-excerpt';
    meta.textContent = `${bm.percent ?? 0}% · ${new Date(bm.createdAt).toLocaleDateString()}`;

    card.append(head, meta);
    card.onclick = () => {
      jumpWithHistory(bm.cfi);
      closeAllDrawers();
    };
    container.appendChild(card);
  }
}

function showHighlightPopover(sel) {
  pendingSelection = sel;
  const pop = $('highlight-popover');
  pop.classList.remove('hidden');

  const popWidth = pop.offsetWidth || 220;
  const left = Math.min(window.innerWidth - popWidth - 12, Math.max(12, sel.x - popWidth / 2));
  const above = sel.y - 48;
  const top = above < 56 ? Math.min(window.innerHeight - 52, (sel.bottom || sel.y) + 10) : above;
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
}

function hideHighlightPopover() {
  $('highlight-popover').classList.add('hidden');
  pendingSelection = null;
}

function saveSelectionHighlight(color, openNoteEditor = false) {
  if (!pendingSelection || !activeBook) return;
  const existingIdx = activeState.highlights.findIndex(
    (h) => h.cfiRange === pendingSelection.cfiRange
  );

  const hl = {
    id: existingIdx >= 0 ? activeState.highlights[existingIdx].id : newId(),
    cfiRange: pendingSelection.cfiRange,
    text: pendingSelection.text,
    color,
    chapter: activeLocation?.chapter || '',
    note: existingIdx >= 0 ? activeState.highlights[existingIdx].note || '' : '',
    createdAt: Date.now(),
  };

  const next = activeState.highlights.filter((h) => h.cfiRange !== hl.cfiRange);
  next.unshift(hl);

  activeState = saveBookState(activeBook.id, { highlights: next });
  reader.addHighlightVisual(hl);
  pendingSelection.clearSelection?.();
  hideHighlightPopover();
  renderHighlights();

  if (openNoteEditor) {
    openDrawer('nav-drawer', 'highlights');
    focusNoteCard(hl.id);
  } else {
    showToast('Highlight saved');
  }
}

function focusNoteCard(hlId) {
  setTimeout(() => {
    const input = document.querySelector(`.note-input[data-hl-id="${hlId}"]`);
    if (input) {
      input.scrollIntoView({ block: 'nearest' });
      input.focus();
    }
  }, 40);
}

function renderHighlights() {
  const container = $('highlights-list');
  container.innerHTML = '';
  const list = activeState?.highlights || [];
  $('highlights-count').textContent = `${list.length} ${list.length === 1 ? 'note' : 'notes'}`;

  if (!list.length) {
    container.innerHTML = '<p class="muted">Select text while reading to highlight passages or write study notes.</p>';
    return;
  }

  for (const hl of list) {
    const card = document.createElement('div');
    card.className = 'list-card hl-stripe';
    card.style.borderLeftColor = (HIGHLIGHT_COLORS[hl.color] || HIGHLIGHT_COLORS.yellow).swatch;

    const head = document.createElement('div');
    head.className = 'list-card-head';
    const title = document.createElement('span');
    title.className = 'list-card-title';
    title.textContent = hl.chapter || 'Highlight';

    const del = document.createElement('button');
    del.className = 'btn btn-sm btn-ghost';
    del.textContent = '✕';
    del.setAttribute('aria-label', 'Delete highlight');
    del.onclick = (e) => {
      e.stopPropagation();
      reader.removeHighlightVisual(hl.cfiRange);
      const next = activeState.highlights.filter((x) => x.id !== hl.id);
      activeState = saveBookState(activeBook.id, { highlights: next });
      renderHighlights();
    };
    head.append(title, del);

    const excerpt = document.createElement('p');
    excerpt.className = 'list-card-excerpt';
    excerpt.textContent = `“${hl.text.slice(0, 220)}${hl.text.length > 220 ? '…' : ''}”`;

    const noteInput = document.createElement('textarea');
    noteInput.className = 'note-input';
    noteInput.dataset.hlId = hl.id;
    noteInput.placeholder = 'Add a study note…';
    noteInput.value = hl.note || '';
    noteInput.onclick = (e) => e.stopPropagation();
    noteInput.oninput = (e) => {
      const next = activeState.highlights.map((x) =>
        x.id === hl.id ? { ...x, note: e.target.value } : x
      );
      activeState = saveBookState(activeBook.id, { highlights: next });
    };

    card.append(head, excerpt, noteInput);
    card.onclick = () => {
      jumpWithHistory(hl.cfiRange);
      closeAllDrawers();
    };
    container.appendChild(card);
  }
}

function exportNotes() {
  if (!activeBook) return;
  const md = exportHighlightsMarkdown(activeBook, activeState?.highlights || []);
  const slug = activeBook.title.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug || 'inkleaf'}-notes.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('Exported Markdown notes');
}

async function runSearch(e) {
  e.preventDefault();
  const query = $('search-input').value.trim();
  if (!query) return;

  $('search-status').textContent = 'Searching book…';
  $('search-results').innerHTML = '';

  const { results, truncated, cancelled } = await reader.search(query);
  if (cancelled) return;

  $('search-status').textContent = results.length
    ? truncated
      ? `120+ matches (showing first 120)`
      : `${results.length} match${results.length === 1 ? '' : 'es'}`
    : 'No matches found.';

  for (const res of results) {
    const card = document.createElement('div');
    card.className = 'list-card';
    const title = document.createElement('div');
    title.className = 'list-card-title';
    title.textContent = res.chapter || 'Match';
    const excerpt = document.createElement('p');
    excerpt.className = 'list-card-excerpt';
    excerpt.textContent = res.excerpt;
    card.append(title, excerpt);
    card.onclick = () => {
      jumpWithHistory(res.cfi);
      closeAllDrawers();
    };
    $('search-results').appendChild(card);
  }
}

// --- Settings Drawer ---

function initSettingsDrawer() {
  const grid = $('theme-grid');
  grid.innerHTML = '';
  for (const t of Object.values(THEMES)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'theme-chip';
    btn.dataset.themeId = t.id;
    btn.style.background = t.bg;
    btn.style.color = t.ink;
    btn.textContent = t.name.split(' ')[1] || t.name;
    btn.title = t.name;
    btn.onclick = () => updateSettings({ theme: t.id });
    grid.appendChild(btn);
  }

  $('opt-kaleido').onchange = (e) => updateSettings({ kaleido: e.target.checked });
  $('opt-grain').onchange = (e) => updateSettings({ grain: e.target.checked });
  $('opt-flash').onchange = (e) => updateSettings({ einkFlash: e.target.checked });
  $('opt-syntax').onchange = (e) => updateSettings({ syntaxHighlight: e.target.checked });
  $('opt-code-wrap').onchange = (e) => updateSettings({ codeWrap: e.target.checked });

  $('opt-warmth').oninput = (e) => updateSettings({ warmth: Number(e.target.value) });
  $('opt-font-family').onchange = (e) => updateSettings({ fontFamily: e.target.value });
  $('opt-code-font').onchange = (e) => updateSettings({ codeFont: e.target.value });
  $('opt-font-size').oninput = (e) => updateSettings({ fontSize: Number(e.target.value) });
  $('opt-line-height').oninput = (e) => updateSettings({ lineHeight: Number(e.target.value) });
  $('opt-width').oninput = (e) => updateSettings({ contentWidth: Number(e.target.value) });
  $('opt-margin').oninput = (e) => updateSettings({ margin: Number(e.target.value) });

  $('opt-layout').querySelectorAll('button').forEach((btn) => {
    btn.onclick = () => updateSettings({ layout: btn.dataset.value });
  });
  $('opt-align').querySelectorAll('button').forEach((btn) => {
    btn.onclick = () => updateSettings({ align: btn.dataset.value });
  });

  $('btn-reset-settings').onclick = () => {
    updateSettings({ ...DEFAULT_SETTINGS });
    showToast('Reset to PocketBook defaults');
  };
}

function syncSettingsControls() {
  document.querySelectorAll('.theme-chip').forEach((el) => {
    const isActive = el.dataset.themeId === settings.theme;
    el.classList.toggle('active', isActive);
    el.setAttribute('aria-pressed', String(isActive));
  });

  $('opt-kaleido').checked = Boolean(settings.kaleido);
  $('opt-grain').checked = Boolean(settings.grain);
  $('opt-flash').checked = Boolean(settings.einkFlash);
  $('opt-syntax').checked = settings.syntaxHighlight !== false;
  $('opt-code-wrap').checked = Boolean(settings.codeWrap);

  $('opt-warmth').value = settings.warmth;
  $('val-warmth').textContent = `${settings.warmth}%`;

  $('opt-font-family').value = settings.fontFamily;
  $('opt-code-font').value = settings.codeFont;

  $('opt-font-size').value = settings.fontSize;
  $('val-font-size').textContent = `${settings.fontSize}%`;

  $('opt-line-height').value = settings.lineHeight;
  $('val-line-height').textContent = Number(settings.lineHeight).toFixed(2);

  const widthPx = Math.min(1400, Math.max(520, Number(settings.contentWidth) || DEFAULT_SETTINGS.contentWidth));
  $('opt-width').value = widthPx;
  $('val-width').textContent = `${widthPx}px`;

  $('opt-margin').value = settings.margin;
  $('val-margin').textContent = `${settings.margin}px`;

  $('opt-layout').querySelectorAll('button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.value === settings.layout);
  });
  $('opt-align').querySelectorAll('button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.value === settings.align);
  });
}

// --- Drawers & Lightbox ---

function isAnyDrawerOpen() {
  return (
    !$('nav-drawer').classList.contains('hidden') ||
    !$('settings-drawer').classList.contains('hidden')
  );
}

function openDrawer(drawerId, tab = null) {
  closeAllDrawers();
  $(drawerId).classList.remove('hidden');
  $('drawer-backdrop').classList.remove('hidden');
  if (tab) activateTab(tab);
}

function closeAllDrawers() {
  $('nav-drawer').classList.add('hidden');
  $('settings-drawer').classList.add('hidden');
  $('drawer-backdrop').classList.add('hidden');
}

function activateTab(tabName) {
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((p) => {
    p.classList.toggle('hidden', p.id !== `tab-${tabName}`);
  });
  if (tabName === 'search') {
    setTimeout(() => $('search-input').focus(), 40);
  }
}

function openLightbox(src, alt) {
  lbZoom = 1;
  lbNaturalWidth = 0;
  const img = $('lightbox-img');
  img.style.width = '';
  img.style.maxWidth = '92%';
  img.style.maxHeight = '92%';
  img.onload = () => {
    lbNaturalWidth = img.naturalWidth || img.clientWidth || 640;
  };
  img.src = src;
  $('lightbox-caption').textContent = alt || 'Diagram';
  $('lb-zoom-val').textContent = '100%';
  $('lightbox').classList.remove('hidden');
}

function closeLightbox() {
  $('lightbox').classList.add('hidden');
}

function updateLightboxZoom() {
  const img = $('lightbox-img');
  if (lbZoom === 1) {
    img.style.width = '';
    img.style.maxWidth = '92%';
    img.style.maxHeight = '92%';
  } else {
    const base = lbNaturalWidth || img.clientWidth || 640;
    img.style.maxWidth = 'none';
    img.style.maxHeight = 'none';
    img.style.width = `${Math.round(base * lbZoom)}px`;
  }
  $('lb-zoom-val').textContent = `${Math.round(lbZoom * 100)}%`;
}

// --- Keyboard Shortcuts ---

function handleKeydown(e) {
  if (!activeBook) return;
  const tag = (e.target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    if (e.key === 'Escape') e.target.blur();
    return;
  }

  // Allow Alt+ArrowLeft to jump back in reading history
  if (e.altKey && e.key === 'ArrowLeft') {
    e.preventDefault();
    goHistoryBack();
    return;
  }

  // Never hijack browser shortcuts like Cmd+F, Cmd+T, Cmd+S, Ctrl+C
  if (e.metaKey || e.ctrlKey || e.altKey) return;

  if (!$('lightbox').classList.contains('hidden')) {
    if (e.key === 'Escape') closeLightbox();
    if (e.key === '+' || e.key === '=') { lbZoom = Math.min(3, lbZoom + 0.25); updateLightboxZoom(); }
    if (e.key === '-') { lbZoom = Math.max(0.5, lbZoom - 0.25); updateLightboxZoom(); }
    return;
  }

  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  switch (key) {
    case 'ArrowRight':
    case 'PageDown':
    case 'j':
      if (settings.layout !== 'scrolled') {
        e.preventDefault();
        turnPage(1);
      }
      break;
    case ' ':
      if (settings.layout !== 'scrolled') {
        e.preventDefault();
        turnPage(e.shiftKey ? -1 : 1);
      }
      break;
    case 'ArrowLeft':
    case 'PageUp':
    case 'k':
      if (settings.layout !== 'scrolled') {
        e.preventDefault();
        turnPage(-1);
      }
      break;
    case '[':
      e.preventDefault();
      goHistoryBack();
      break;
    case 't':
      e.preventDefault();
      openDrawer('nav-drawer', 'toc');
      break;
    case 's':
      e.preventDefault();
      openDrawer('settings-drawer');
      break;
    case 'b':
      e.preventDefault();
      toggleBookmark();
      break;
    case '/':
      e.preventDefault();
      openDrawer('nav-drawer', 'search');
      break;
    case 'z':
      e.preventDefault();
      toggleFocusMode();
      break;
    case 'f':
      e.preventDefault();
      toggleFullscreen();
      break;
    case 'Escape':
      if (isAnyDrawerOpen()) {
        closeAllDrawers();
      } else if ($('reader-view').classList.contains('chrome-hidden')) {
        $('reader-view').classList.remove('chrome-hidden');
      }
      break;
  }
}

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
}

// --- Boot & Event Wiring ---

function wireEvents() {
  // Library upload & drag-drop
  const fileInput = $('epub-file-input');
  const dropZone = $('drop-zone');

  fileInput.onchange = (e) => {
    importEpubFiles(e.target.files);
    e.target.value = '';
  };
  dropZone.onclick = () => fileInput.click();
  dropZone.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  };

  ['dragenter', 'dragover'].forEach((ev) => {
    dropZone.addEventListener(ev, (e) => {
      e.preventDefault();
      dropZone.classList.add('drag-over');
    });
  });
  ['dragleave', 'drop'].forEach((ev) => {
    dropZone.addEventListener(ev, (e) => {
      e.preventDefault();
      dropZone.classList.remove('drag-over');
    });
  });
  dropZone.addEventListener('drop', (e) => {
    importEpubFiles(e.dataTransfer.files);
  });

  // Full-window drag-drop overlay when library has books
  window.addEventListener('dragenter', (e) => {
    if (activeBook || !books.length) return;
    e.preventDefault();
    windowDragDepth++;
    $('window-drop-overlay').classList.remove('hidden');
  });
  window.addEventListener('dragover', (e) => {
    if (activeBook || !books.length) return;
    e.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    if (activeBook || !books.length) return;
    windowDragDepth = Math.max(0, windowDragDepth - 1);
    if (windowDragDepth === 0) $('window-drop-overlay').classList.add('hidden');
  });
  window.addEventListener('drop', (e) => {
    if (activeBook || !books.length) return;
    e.preventDefault();
    windowDragDepth = 0;
    $('window-drop-overlay').classList.add('hidden');
    importEpubFiles(e.dataTransfer?.files);
  });

  $('library-filter').oninput = () => renderBookGrid();

  // Reader chrome
  $('btn-back').onclick = closeReader;
  $('btn-toc').onclick = () => openDrawer('nav-drawer', 'toc');
  $('btn-history-back').onclick = goHistoryBack;
  $('btn-search').onclick = () => openDrawer('nav-drawer', 'search');
  $('btn-bookmark').onclick = toggleBookmark;
  $('btn-settings').onclick = () => openDrawer('settings-drawer');
  $('btn-fullscreen').onclick = toggleFullscreen;

  $('zone-prev').onclick = () => turnPage(-1);
  $('zone-next').onclick = () => turnPage(1);

  $('progress-slider').oninput = (e) => {
    const pct = Math.round(Number(e.target.value) / 10);
    $('footer-percent').textContent = `${pct}%`;
  };
  $('progress-slider').onchange = (e) => {
    pushHistory();
    reader.goToPercent(Number(e.target.value) / 1000);
  };

  // Drawers
  $('drawer-backdrop').onclick = closeAllDrawers;
  document.querySelectorAll('.drawer-close').forEach((btn) => {
    btn.onclick = closeAllDrawers;
  });
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.onclick = () => activateTab(btn.dataset.tab);
  });

  $('btn-export-notes').onclick = exportNotes;
  $('search-form').onsubmit = runSearch;

  // Highlight popover
  document.querySelectorAll('.hl-swatch').forEach((btn) => {
    btn.onclick = () => saveSelectionHighlight(btn.dataset.color, false);
  });
  $('btn-note-selection').onclick = () => saveSelectionHighlight('yellow', true);
  $('btn-copy-selection').onclick = async () => {
    if (!pendingSelection) return;
    const ok = await copyTextToClipboard(pendingSelection.text);
    pendingSelection.clearSelection?.();
    hideHighlightPopover();
    showToast(ok ? 'Copied to clipboard' : 'Could not copy to clipboard');
  };

  // Lightbox
  $('lb-zoom-in').onclick = () => { lbZoom = Math.min(3, lbZoom + 0.25); updateLightboxZoom(); };
  $('lb-zoom-out').onclick = () => { lbZoom = Math.max(0.5, lbZoom - 0.25); updateLightboxZoom(); };
  $('lb-reset').onclick = () => { lbZoom = 1; updateLightboxZoom(); };
  $('lb-close').onclick = closeLightbox;
  $('lightbox-stage').onclick = (e) => {
    if (e.target === $('lightbox-stage')) closeLightbox();
  };
  $('lightbox-stage').addEventListener('wheel', (e) => {
    if ($('lightbox').classList.contains('hidden')) return;
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    lbZoom = Math.min(3, Math.max(0.5, lbZoom + (e.deltaY < 0 ? 0.25 : -0.25)));
    updateLightboxZoom();
  }, { passive: false });

  // Window-level wheel turn for margins outside iframe in paginated mode
  window.addEventListener('wheel', (e) => {
    if (!activeBook || settings.layout === 'scrolled' || isAnyDrawerOpen()) return;
    if (!$('lightbox').classList.contains('hidden')) return;
    if (Math.abs(e.deltaY) < 12) return;
    const now = Date.now();
    if (now - lastWindowWheelAt < 260) return;
    lastWindowWheelAt = now;
    turnPage(e.deltaY > 0 ? 1 : -1);
  }, { passive: true });

  // Drag handles to resize the middle reading column symmetrically
  document.querySelectorAll('.resize-handle').forEach((handle) => {
    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const sign = Number(handle.dataset.side) || 1;
      const startX = e.clientX;
      const startWidth = $('viewer').getBoundingClientRect().width;
      let latestWidth = Math.round(startWidth);

      document.body.classList.add('resizing-reader');
      handle.setPointerCapture?.(e.pointerId);

      const onMove = (ev) => {
        const delta = (ev.clientX - startX) * 2 * sign;
        latestWidth = Math.min(1400, Math.max(520, Math.round((startWidth + delta) / 10) * 10));
        $('reader-view').style.setProperty('--reader-width', `${latestWidth}px`);
        $('opt-width').value = latestWidth;
        $('val-width').textContent = `${latestWidth}px`;
      };

      const onUp = () => {
        document.body.classList.remove('resizing-reader');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        updateSettings({ contentWidth: latestWidth });
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
  });

  window.addEventListener('keydown', handleKeydown);
}

initSettingsDrawer();
wireEvents();
applyShellAppearance();
refreshLibrary();
