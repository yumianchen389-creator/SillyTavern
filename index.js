/**
 * Worldbook Visual - SillyTavern 世界书可视化书架
 * 适配 SillyTavern 1.19.1，移动端优先。
 *
 * 安装：把本文件夹放到
 *   SillyTavern/public/scripts/extensions/third-party/worldbook-visual/
 * 然后在扩展面板启用「世界书书架」。
 */

const PALETTE = [
    { label: '浅粉', base: '#fbdce7', deep: '#eab4c9', ink: '#8f6274' },
    { label: '浅黄', base: '#fdf1c7', deep: '#ecd58f', ink: '#8f7d45' },
    { label: '浅蓝', base: '#d9ecfd', deep: '#a7cdec', ink: '#54758c' },
    { label: '浅绿', base: '#ddf3e3', deep: '#aedbbd', ink: '#547a63' },
    { label: '浅紫', base: '#e9e0fb', deep: '#c6b4e8', ink: '#6c5b8a' },
    { label: '浅桃', base: '#ffe3d5', deep: '#f5bea5', ink: '#956552' },
    { label: '薄荷', base: '#d9f2ef', deep: '#a9dcd5', ink: '#4e7a75' },
    { label: '奶咖', base: '#f1e6d8', deep: '#dcc4a9', ink: '#7d6750' },
];

const BOOK_SVG = `<svg class="wbv-book-model" viewBox="0 0 150 210" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
<rect width="150" height="210" rx="4" fill="#ffffff"/>
<rect width="16" height="210" fill="#000000" opacity="0.13"/>
<rect x="15" y="0" width="3" height="210" fill="#000000" opacity="0.28"/>
<rect x="130" y="0" width="20" height="210" fill="#000000" opacity="0.09"/>
<rect x="0.5" y="0.5" width="149" height="209" rx="4" fill="none" stroke="#000000" stroke-opacity="0.35"/>
</svg>`;

const KEYS = {
    colors: 'wbv1:colors',
    spines: 'wbv1:spines',
    covers: 'wbv1:covers',
    groups: 'wbv1:groups',
    entryGroups: 'wbv1:entry-groups',
    settings: 'wbv1:settings',
};

const state = {
    books: [],
    selected: null,
    selectedData: null,
    selectedLoading: false,
    mode: 'shelf',
    page: 0,
    query: '',
    colors: {},
    spines: {},
    covers: {},
    groups: {},
    entryGroups: {},
    activeGroup: null,
    showGroups: false,
    originalSettings: false,
    pendingSelectNew: false,
    pendingSelectAt: 0,
    pendingRenameFrom: null,
    pendingRenameAt: 0,
    reader: {
        open: false,
        name: null,
        data: null,
        query: '',
        group: null,
        loading: false,
        entryFiltered: false,
    },
};

let adapter = null;
let root = null;
let scope = null;
let ui = null;

/* ------------------------------------------------------------------ */
/* 工具                                                                */
/* ------------------------------------------------------------------ */

function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    }[char]));
}

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function debounce(fn, wait = 120) {
    let timer = null;
    return (...args) => {
        clearTimeout(timer);
        timer = setTimeout(() => fn(...args), wait);
    };
}

function hashString(str) {
    let hash = 2166136261;
    for (let i = 0; i < str.length; i++) {
        hash ^= str.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return Math.abs(hash);
}

function readJson(key, fallback) {
    try {
        const raw = globalThis.localStorage.getItem(key);
        if (!raw) return fallback;
        const data = JSON.parse(raw);
        return data && typeof data === 'object' ? data : fallback;
    } catch {
        return fallback;
    }
}

function writeJson(key, value) {
    try {
        globalThis.localStorage.setItem(key, JSON.stringify(value));
        return true;
    } catch (error) {
        console.warn('[WBV] 本地存储写入失败', error);
        return false;
    }
}

function readSetting(key, fallback) {
    const data = readJson(KEYS.settings, {});
    return Object.hasOwn(data, key) ? data[key] : fallback;
}

function writeSetting(key, value) {
    const data = readJson(KEYS.settings, {});
    data[key] = value;
    writeJson(KEYS.settings, data);
}

function parseHex(hex) {
    const text = String(hex || '').replace('#', '');
    if (text.length === 3) {
        return [
            parseInt(text[0] + text[0], 16),
            parseInt(text[1] + text[1], 16),
            parseInt(text[2] + text[2], 16),
        ];
    }
    if (text.length !== 6) return [220, 220, 220];
    return [
        parseInt(text.slice(0, 2), 16),
        parseInt(text.slice(2, 4), 16),
        parseInt(text.slice(4, 6), 16),
    ];
}

function toHex([r, g, b]) {
    const value = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
    return `#${value(r)}${value(g)}${value(b)}`;
}

function shade(hex, amount) {
    const [r, g, b] = parseHex(hex);
    const target = amount < 0 ? 0 : 255;
    const ratio = Math.abs(amount) / 100;
    return toHex([
        r + (target - r) * ratio,
        g + (target - g) * ratio,
        b + (target - b) * ratio,
    ]);
}

function pastelize(rgb) {
    const [r, g, b] = rgb;
    const mix = (channel) => channel * 0.34 + 255 * 0.66;
    return toHex([mix(r), mix(g), mix(b)]);
}

/* ------------------------------------------------------------------ */
/* 入口                                                                */
/* ------------------------------------------------------------------ */

export async function init() {
    if (root) return;

    if (globalThis.__WBV_PREVIEW__) {
        const preview = globalThis.__WBV_PREVIEW__;
        await mount({
            host: preview.host,
            scope: preview.scope || preview.host,
            insertBefore: preview.insertBefore || null,
            adapter: preview.adapter,
            preview: true,
        });
        return;
    }

    try {
        const script = await import('../../../../script.js');
        const worldInfo = await import('../../../../scripts/world-info.js');
        const stAdapter = createSillyTavernAdapter({ script, worldInfo });

        const host = document.getElementById('wi-holder');
        const worldInfoScope = document.getElementById('WorldInfo');
        if (!host || !worldInfoScope) {
            console.warn('[WBV] 未找到世界书面板，扩展不会启动');
            return;
        }

        await stAdapter.init();
        await mount({
            host,
            scope: worldInfoScope,
            insertBefore: document.getElementById('wiTopBlock'),
            adapter: stAdapter,
            preview: false,
            script,
            worldInfo,
        });
    } catch (error) {
        console.error('[WBV] 初始化失败', error);
        document.getElementById('wiTopBlock')?.classList.remove('wbv-original-hidden');
        scope?.classList.remove('wbv-active');
        scope?.classList.remove('wbv-reading');
        root?.remove();
        root = null;
        scope = null;
        ui = null;
    }
}

export function onDisable() {
    try {
        root?.remove();
        scope?.classList.remove('wbv-reading');
        scope?.classList.remove('wbv-active');
        document.getElementById('wiTopBlock')?.classList.remove('wbv-original-hidden');
        document.querySelector('.wbv-toast')?.remove();
        document.querySelectorAll('.wbv-modal-backdrop').forEach((node) => node.remove());
    } catch (error) {
        console.warn('[WBV] 清理失败', error);
    }
    root = null;
    scope = null;
    ui = null;
}

async function mount({ host, scope: scopeElement, insertBefore, adapter: nextAdapter, preview, script, worldInfo }) {
    adapter = nextAdapter;
    scope = scopeElement;
    ui = { preview, script, worldInfo };
    scope?.classList.add('wbv-active');

    state.mode = readSetting('mode', 'shelf') === 'grid' ? 'grid' : 'shelf';
    state.colors = readJson(KEYS.colors, {});
    state.spines = readJson(KEYS.spines, {});
    state.covers = readJson(KEYS.covers, {});
    state.groups = readJson(KEYS.groups, {});
    state.entryGroups = readJson(KEYS.entryGroups, {});

    root = document.createElement('div');
    root.id = 'wbv-root';
    root.innerHTML = shellHtml();

    if (insertBefore && insertBefore.parentElement === host) {
        host.insertBefore(root, insertBefore);
    } else {
        host.appendChild(root);
    }

    cacheRefs();
    wireEvents();

    adapter.onBooksChanged?.(debounce(() => refreshBooks(), 160));
    adapter.onBookUpdated?.((name, data) => {
        if (!name) {
            refreshBooks();
            return;
        }
        if (state.selected === name) {
            state.selectedData = data || state.selectedData;
        }
        if (state.reader.open && state.reader.name === name) {
            state.reader.data = data || state.reader.data;
            renderTocList();
            renderReaderHead();
        }
        renderShelf();
    });
    adapter.onDrawerOpen?.(() => refreshBooks());

    await refreshBooks({ loadSelected: true });
    renderGroups();
    renderToolbar();
    renderReader();
}

function shellHtml() {
    return `
<div class="wbv-hero">
    <div class="wbv-nav">
        <button class="wbv-round" type="button" data-act="prev" aria-label="上一本">‹</button>
        <div class="wbv-title-block">
            <div class="wbv-bookname" data-role="bookname">还没有世界书</div>
            <button class="wbv-status off" type="button" data-act="toggle-global" data-role="status">
                <span class="wbv-dot"></span><span data-role="status-text">未启用</span>
            </button>
        </div>
        <button class="wbv-round" type="button" data-act="next" aria-label="下一本">›</button>
    </div>

    <div class="wbv-search">
        <svg class="wbv-search-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="11" cy="11" r="6.5" stroke="currentColor" stroke-width="1.6"/>
            <path d="M16 16l4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
        </svg>
        <input type="search" data-role="shelf-search" placeholder="搜索世界书，快速跳转" autocomplete="off">
        <button class="wbv-search-clear" type="button" data-act="clear-search" aria-label="清空搜索">×</button>
    </div>

    <div class="wbv-toolbar">
        <button class="wbv-chip" type="button" data-act="create">＋ 创建</button>
        <button class="wbv-chip" type="button" data-act="import">导入</button>
        <button class="wbv-chip" type="button" data-act="export">导出</button>
        <button class="wbv-chip" type="button" data-act="add-group">＋ 添加分组</button>
        <button class="wbv-chip" type="button" data-act="view-groups">查看分组</button>
        <button class="wbv-chip" type="button" data-act="mode" data-role="mode-btn">网格模式</button>
        <button class="wbv-chip" type="button" data-act="original" data-role="original-btn">原版设置</button>
    </div>

    <div class="wbv-group-strip" data-role="group-strip"></div>

    <div class="wbv-shelf-head">
        <span class="wbv-shelf-label" data-role="shelf-label">书架</span>
        <span class="wbv-pager">
            <button type="button" data-act="page-prev" aria-label="上一页">‹</button>
            <button type="button" data-act="page-next" aria-label="下一页">›</button>
        </span>
    </div>

    <div data-role="shelf-zone"></div>
</div>

<div class="wbv-reader">
    <div class="wbv-reader-head">
        <button class="wbv-reader-back" type="button" data-act="back">‹ 书架</button>
        <div class="wbv-reader-book">
            <span class="wbv-reader-mini" data-role="reader-mini">${BOOK_SVG}</span>
            <div class="wbv-reader-name" data-role="reader-name"><span data-role="reader-title">目录</span><small data-role="reader-meta"></small></div>
        </div>
        <button class="wbv-reader-refresh" type="button" data-act="reader-refresh" title="刷新目录">↻</button>
    </div>
    <div class="wbv-openbook">
        <div class="wbv-toc-head">
            <span class="wbv-toc-title">目录</span>
            <span class="wbv-toc-count" data-role="toc-count"></span>
        </div>
        <input class="wbv-toc-search" type="search" data-role="toc-search" placeholder="搜索主条目，快速跳转" autocomplete="off">
        <div class="wbv-toc-groups" data-role="toc-groups"></div>
        <div data-role="toc-list"></div>
        <div class="wbv-page-hint">
            <span data-role="page-hint">下方是原版书页，点击条目即可修改</span>
            <span style="display:flex;gap:5px;flex:0 0 auto;">
                <button class="wbv-page-jump" type="button" data-act="clear-entry-filter" data-role="clear-filter" style="display:none;">全部条目</button>
                <button class="wbv-page-jump" type="button" data-act="new-entry">＋ 新条目</button>
                <button class="wbv-page-jump" type="button" data-act="scroll-entries">跳到书页</button>
            </span>
        </div>
    </div>
</div>

<input type="file" accept="image/*" data-role="cover-file" hidden>
`;
}

const refs = {};

function cacheRefs() {
    const get = (role) => root.querySelector(`[data-role="${role}"]`);
    refs.bookname = get('bookname');
    refs.status = get('status');
    refs.statusText = get('status-text');
    refs.shelfSearch = get('shelf-search');
    refs.shelfLabel = get('shelf-label');
    refs.shelfZone = get('shelf-zone');
    refs.groupStrip = get('group-strip');
    refs.modeBtn = get('mode-btn');
    refs.originalBtn = get('original-btn');
    refs.readerMini = get('reader-mini');
    refs.readerName = get('reader-name');
    refs.readerTitle = get('reader-title');
    refs.readerMeta = get('reader-meta');
    refs.clearFilter = get('clear-filter');
    refs.tocCount = get('toc-count');
    refs.tocSearch = get('toc-search');
    refs.tocGroups = get('toc-groups');
    refs.tocList = get('toc-list');
    refs.pageHint = get('page-hint');
    refs.coverFile = get('cover-file');
}

function wireEvents() {
    root.addEventListener('click', onRootClick);
    root.addEventListener('input', onRootInput);
    root.addEventListener('change', onRootChange);
    root.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && event.target === refs.shelfSearch) {
            event.preventDefault();
            const first = currentList()[0];
            if (first) selectBook(first.name);
        }
    });
}

/* ------------------------------------------------------------------ */
/* 数据与配色                                                          */
/* ------------------------------------------------------------------ */

function ensureColors() {
    let changed = false;
    for (const book of state.books) {
        if (!state.colors[book.name]) {
            state.colors[book.name] = {
                i: Math.floor(Math.random() * PALETTE.length),
                locked: false,
            };
            changed = true;
        }
    }
    if (changed && !writeJson(KEYS.colors, state.colors)) {
        toast('配色保存失败，可能是浏览器存储已满');
    }
}

function paletteOf(name) {
    const entry = state.colors[name];
    if (!entry) {
        state.colors[name] = { i: Math.floor(Math.random() * PALETTE.length), locked: false };
        writeJson(KEYS.colors, state.colors);
    }
    const index = Number(state.colors[name]?.i ?? 0);
    return PALETTE[((index % PALETTE.length) + PALETTE.length) % PALETTE.length];
}

function spineColor(name) {
    if (state.spines[name]) return state.spines[name];
    return paletteOf(name).base;
}

function spineDeep(name) {
    if (state.spines[name]) return shade(state.spines[name], -12);
    return paletteOf(name).deep;
}

function pruneGroups() {
    const names = new Set(state.books.map((book) => book.name));
    let changed = false;
    for (const group of Object.keys(state.groups)) {
        const list = (state.groups[group] || []).filter((name) => names.has(name));
        if (list.length !== (state.groups[group] || []).length) {
            changed = true;
        }
        if (list.length) state.groups[group] = list;
        else {
            delete state.groups[group];
            changed = true;
        }
    }
    if (changed) writeJson(KEYS.groups, state.groups);
}

function renameVisuals(oldName, newName) {
    if (!oldName || !newName || oldName === newName) return;
    const move = (map) => {
        if (map && Object.hasOwn(map, oldName)) {
            map[newName] = map[oldName];
            delete map[oldName];
        }
    };
    move(state.colors);
    move(state.spines);
    move(state.covers);
    move(state.entryGroups);
    for (const group of Object.keys(state.groups)) {
        const list = state.groups[group] || [];
        state.groups[group] = list.map((name) => (name === oldName ? newName : name));
    }
    writeJson(KEYS.colors, state.colors);
    writeJson(KEYS.spines, state.spines);
    writeJson(KEYS.covers, state.covers);
    writeJson(KEYS.entryGroups, state.entryGroups);
    writeJson(KEYS.groups, state.groups);
}

function isEnabled(name) {
    return Boolean(state.books.find((book) => book.name === name)?.enabled);
}

function coverOf(name) {
    return state.covers[name] || '';
}

function groupsOfBook(name) {
    return Object.keys(state.groups).filter((group) => (state.groups[group] || []).includes(name));
}

function currentList() {
    const query = state.query.trim().toLowerCase();
    if (query) {
        return state.books.filter((book) => book.name.toLowerCase().includes(query));
    }
    if (state.activeGroup) {
        return state.books.filter((book) => (state.groups[state.activeGroup] || []).includes(book.name));
    }
    return state.books;
}

function pageSize() {
    return state.mode === 'grid' ? 6 : 8;
}

function pageOfBook(name) {
    const list = currentList();
    const index = list.findIndex((book) => book.name === name);
    if (index < 0) return 0;
    return Math.floor(index / pageSize());
}

function countEntries(data) {
    return data && data.entries ? Object.keys(data.entries).length : null;
}

async function refreshBooks({ loadSelected = false } = {}) {
    let books = [];
    try {
        books = (await adapter.getBooks()) || [];
    } catch (error) {
        console.error('[WBV] 读取世界书列表失败', error);
    }

    const previous = state.selected;
    const previousNames = new Set(state.books.map((book) => book.name));
    const previousIndex = state.books.findIndex((book) => book.name === previous);
    state.books = books;
    ensureColors();

    const addedNames = books.filter((book) => !previousNames.has(book.name)).map((book) => book.name);

    if (state.pendingRenameFrom) {
        const oldName = state.pendingRenameFrom;
        if (!books.some((book) => book.name === oldName)) {
            if (addedNames.length === 1) {
                renameVisuals(oldName, addedNames[0]);
                state.selected = addedNames[0];
            }
            state.pendingRenameFrom = null;
        } else if (Date.now() - state.pendingRenameAt > 20000) {
            state.pendingRenameFrom = null;
        }
    }

    if (state.pendingSelectNew) {
        const added = addedNames.filter((name) => name !== state.selected);
        if (added.length) {
            state.selected = added[added.length - 1];
            state.pendingSelectNew = false;
        } else if (Date.now() - state.pendingSelectAt > 15000) {
            state.pendingSelectNew = false;
        }
    }

    pruneGroups();

    if (!state.selected || !books.some((book) => book.name === state.selected)) {
        state.selected = books[clamp(previousIndex, 0, books.length - 1)]?.name || books[0]?.name || null;
    }

    if (state.activeGroup && !state.groups[state.activeGroup]) {
        state.activeGroup = null;
    }

    const shouldLoad = state.selected && (loadSelected || previous !== state.selected || !state.selectedData);
    if (shouldLoad) {
        await loadSelectedData();
    }

    state.page = clamp(state.page, 0, Math.max(0, Math.ceil(currentList().length / pageSize()) - 1));
    renderTop();
    renderShelf();
    renderGroups();
    renderToolbar();
    if (state.reader.open) {
        renderReader();
    }
}

async function loadSelectedData() {
    if (!state.selected) {
        state.selectedData = null;
        return;
    }
    state.selectedLoading = true;
    renderShelf();
    try {
        state.selectedData = await adapter.openBook(state.selected);
    } catch (error) {
        console.error('[WBV] 读取世界书内容失败', error);
        state.selectedData = null;
    }
    state.selectedLoading = false;
}

async function selectBook(name, { keepReader = false } = {}) {
    if (!name) return;
    const changed = state.selected !== name;
    state.selected = name;
    state.page = pageOfBook(name);
    if (state.reader.open && !keepReader) {
        state.reader.open = false;
        scope?.classList.remove('wbv-reading');
    }
    renderTop();
    renderShelf();
    if (changed || !state.selectedData) {
        await loadSelectedData();
        renderShelf();
    }
}

/* ------------------------------------------------------------------ */
/* 渲染：顶部 / 工具栏 / 分组                                           */
/* ------------------------------------------------------------------ */

function renderTop() {
    if (!refs.bookname) return;
    const name = state.selected;
    refs.bookname.textContent = name || '还没有世界书';
    const enabled = name ? isEnabled(name) : false;
    refs.status.classList.toggle('on', Boolean(name) && enabled);
    refs.status.classList.toggle('off', !name || !enabled);
    refs.status.disabled = !name;
    refs.statusText.textContent = !name ? '未选择' : enabled ? '已启用' : '未启用';
}

function renderToolbar() {
    if (refs.modeBtn) {
        refs.modeBtn.textContent = state.mode === 'grid' ? '书架模式' : '网格模式';
    }
    if (refs.originalBtn) {
        refs.originalBtn.classList.toggle('active', state.originalSettings);
    }
}

function renderGroups() {
    if (!refs.groupStrip) return;
    const names = Object.keys(state.groups).filter((group) => (state.groups[group] || []).length > 0);
    const visible = state.showGroups || Boolean(state.activeGroup);
    refs.groupStrip.classList.toggle('show', visible);
    if (!visible) {
        refs.groupStrip.innerHTML = '';
        return;
    }

    const chips = [
        `<button class="wbv-group-chip ${state.activeGroup ? '' : 'active'}" type="button" data-act="filter-group" data-group="">全部 <small>${state.books.length}</small></button>`,
        ...names.map((group) => {
            const count = (state.groups[group] || []).length;
            return `<button class="wbv-group-chip ${state.activeGroup === group ? 'active' : ''}" type="button" data-act="filter-group" data-group="${esc(group)}">${esc(group)} <small>${count}</small></button>`;
        }),
    ];

    if (!names.length) {
        chips.push('<span class="wbv-group-chip" style="opacity:.6;cursor:default">还没有分组，先选中一本书再点「添加分组」</span>');
    }

    refs.groupStrip.innerHTML = chips.join('');
}

/* ------------------------------------------------------------------ */
/* 渲染：书架                                                          */
/* ------------------------------------------------------------------ */

function renderShelf() {
    if (!refs.shelfZone) return;
    const list = currentList();
    const per = pageSize();
    const pages = Math.max(1, Math.ceil(list.length / per));
    state.page = clamp(state.page, 0, pages - 1);
    const slice = list.slice(state.page * per, state.page * per + per);

    if (refs.shelfLabel) {
        if (state.query.trim()) {
            refs.shelfLabel.textContent = `搜索结果 · ${list.length} 本`;
        } else if (state.activeGroup) {
            refs.shelfLabel.textContent = `分组 · ${state.activeGroup} · ${list.length} 本`;
        } else {
            refs.shelfLabel.textContent = state.mode === 'grid'
                ? `封面书架 · 第 ${state.page + 1} / ${pages} 层`
                : `木头书架 · 第 ${state.page + 1} / ${pages} 层`;
        }
    }

    const prev = root.querySelector('[data-act="page-prev"]');
    const next = root.querySelector('[data-act="page-next"]');
    if (prev) prev.disabled = state.page <= 0;
    if (next) next.disabled = state.page >= pages - 1;

    let content = '';
    if (!state.books.length) {
        content = '<div class="wbv-empty">还没有世界书。点「创建」新建一本，或点「导入」放进第一本书。</div>';
    } else if (!list.length) {
        content = '<div class="wbv-empty">这一层没有书。换个关键词，或点「全部」分组看看。</div>';
    } else if (state.mode === 'grid') {
        content = `<div class="wbv-grid">${slice.map(gridBookHtml).join('')}</div>`;
    } else {
        content = `<div class="wbv-shelf-board">
            <div class="wbv-shelf-row">${slice.map(spineBookHtml).join('')}</div>
            <div class="wbv-shelf-plank"></div>
        </div>`;
    }

    refs.shelfZone.innerHTML = content + detailHtml();
}

function spineBookHtml(book) {
    const seed = hashString(book.name);
    const height = 108 + (seed % 42);
    const width = 25 + ((seed >> 3) % 10);
    const palette = paletteOf(book.name);
    const active = state.selected === book.name ? 'is-active' : '';
    const dot = book.enabled ? 'on' : 'off';
    return `<button class="wbv-spine ${active}" type="button" data-book="${esc(book.name)}"
        style="--w:${width}px;--h:${height}px;--wbv-c:${spineColor(book.name)};--wbv-c2:${spineDeep(book.name)};--wbv-ink:${palette.ink}"
        title="${esc(book.name)}">
        <span class="wbv-spine-dot ${dot}"></span>
        <span class="wbv-spine-title">${esc(book.name)}</span>
    </button>`;
}

function gridBookHtml(book) {
    const palette = paletteOf(book.name);
    const cover = coverOf(book.name);
    const active = state.selected === book.name ? 'is-active' : '';
    const dot = book.enabled ? 'on' : 'off';
    const style = `--wbv-c:${palette.base};${cover ? `--wbv-cover:url('${cover}');` : ''}`;
    return `<button class="wbv-bookcard ${active}" type="button" data-book="${esc(book.name)}" style="${style}" title="${esc(book.name)}">
        <span class="wbv-face">
            <span class="wbv-face-dot ${dot}"></span>
            ${BOOK_SVG}
        </span>
        <span class="wbv-book-label">${esc(book.name)}<small>${cover ? '封面' : `无封面 · ${palette.label}`}</small></span>
    </button>`;
}

function detailHtml() {
    const name = state.selected;
    if (!name) return '';

    const palette = paletteOf(name);
    const cover = coverOf(name);
    const enabled = isEnabled(name);
    const count = countEntries(state.selectedData);
    const tags = groupsOfBook(name);
    const locked = Boolean(state.colors[name]?.locked);
    const style = `--wbv-c:${palette.base};${cover ? `--wbv-cover:url('${cover}');` : ''}`;

    return `<div class="wbv-detail">
        <span class="wbv-mini" style="${style}">${BOOK_SVG}</span>
        <div class="wbv-detail-body">
            <div class="wbv-detail-name">${esc(name)}</div>
            <div class="wbv-detail-meta">
                <span class="wbv-dot ${enabled ? 'on' : 'off'}"></span>
                <span>${enabled ? '已启用' : '未启用'}</span>
                <span>·</span>
                <span>${state.selectedLoading ? '读取中...' : count === null ? '暂无内容' : `${count} 条目`}</span>
                <span>·</span>
                <span>${cover ? '有封面' : `无封面 · ${palette.label}`}</span>
            </div>
            ${tags.length ? `<div class="wbv-detail-tags">${tags.map((group) => `<span class="wbv-tag">${esc(group)}<button type="button" data-act="untag" data-group="${esc(group)}" title="从分组移除">×</button></span>`).join('')}</div>` : ''}
            <div class="wbv-detail-actions">
                <button class="wbv-btn" type="button" data-act="cover">设置封面</button>
                <label class="wbv-colorbtn ${locked ? 'locked' : ''}">
                    侧封颜色
                    <input type="color" data-role="spine-color" value="${spineColor(name)}" ${locked ? 'disabled' : ''}>
                </label>
                ${locked ? '<button class="wbv-btn" type="button" data-act="unlock">解锁</button>' : ''}
                ${cover ? '<button class="wbv-btn" type="button" data-act="remove-cover">移除封面</button>' : ''}
                <button class="wbv-btn primary" type="button" data-act="read">进入阅读</button>
            </div>
            <div class="wbv-detail-actions">
                <button class="wbv-btn" type="button" data-act="rename">重命名</button>
                <button class="wbv-btn" type="button" data-act="duplicate">复制</button>
                <button class="wbv-btn" type="button" data-act="delete">删除</button>
            </div>
        </div>
    </div>`;
}

/* ------------------------------------------------------------------ */
/* 渲染：阅读目录                                                      */
/* ------------------------------------------------------------------ */

function renderReader() {
    if (!root) return;
    if (scope) {
        scope.classList.toggle('wbv-reading', state.reader.open);
    }
    if (!state.reader.open) {
        return;
    }
    renderReaderHead();
    renderTocGroups();
    renderTocList();
}

function renderReaderHead() {
    const name = state.reader.name || state.selected;
    if (!name) return;
    const palette = paletteOf(name);
    const cover = coverOf(name);
    const enabled = isEnabled(name);
    const data = state.reader.data;
    const count = countEntries(data);

    if (refs.readerMini) {
        refs.readerMini.style.setProperty('--wbv-c', palette.base);
        if (cover) {
            refs.readerMini.style.setProperty('--wbv-cover', `url('${cover}')`);
        } else {
            refs.readerMini.style.removeProperty('--wbv-cover');
        }
    }
    if (refs.readerTitle) {
        refs.readerTitle.textContent = name;
    }
    if (refs.readerName) {
        refs.readerName.title = name;
    }
    if (refs.readerMeta) {
        const parts = [enabled ? '已启用' : '未启用'];
        if (state.reader.loading) parts.push('读取中...');
        else if (count !== null) parts.push(`${count} 条目`);
        if (cover) parts.push('有封面');
        else parts.push(palette.label);
        refs.readerMeta.textContent = parts.join(' · ');
    }
}

function entryTitle(entry) {
    return String(entry.comment || '').trim()
        || (Array.isArray(entry.key) && entry.key.length ? entry.key.join(' / ') : '')
        || `条目 ${entry.uid}`;
}

function renderTocGroups() {
    if (!refs.tocGroups) return;
    const name = state.reader.name;
    const map = state.entryGroups[name] || {};
    const groups = [...new Set(Object.values(map).filter(Boolean))];
    const chips = [
        `<button class="wbv-toc-group ${state.reader.group ? '' : 'active'}" type="button" data-act="toc-group" data-group="">全部</button>`,
        ...groups.map((group) => `<button class="wbv-toc-group ${state.reader.group === group ? 'active' : ''}" type="button" data-act="toc-group" data-group="${esc(group)}">${esc(group)}</button>`),
    ];
    refs.tocGroups.innerHTML = chips.join('');
}

function renderTocList() {
    if (!refs.tocList) return;
    const name = state.reader.name;
    const data = state.reader.data;
    if (!name) {
        refs.tocList.innerHTML = '<div class="wbv-reader-empty">还没有选择书籍</div>';
        return;
    }
    if (state.reader.loading) {
        refs.tocList.innerHTML = '<div class="wbv-reader-empty">正在翻页...</div>';
        return;
    }
    if (!data || !data.entries) {
        refs.tocList.innerHTML = '<div class="wbv-reader-empty">这本书还没有条目。点下方「新条目」开始写第一页。</div>';
        if (refs.tocCount) refs.tocCount.textContent = '';
        return;
    }

    const query = state.reader.query.trim().toLowerCase();
    const groupFilter = state.reader.group;
    const groupMap = state.entryGroups[name] || {};

    const entries = Object.values(data.entries)
        .filter((entry) => entry && typeof entry === 'object')
        .map((entry) => ({
            uid: entry.uid,
            comment: entry.comment || '',
            key: Array.isArray(entry.key) ? entry.key : [],
            keysecondary: Array.isArray(entry.keysecondary) ? entry.keysecondary : [],
            content: entry.content || '',
            constant: Boolean(entry.constant),
            disable: Boolean(entry.disable),
            order: Number(entry.order || 0),
            displayIndex: Number(entry.displayIndex ?? entry.uid ?? 0),
        }))
        .filter((entry) => {
            if (groupFilter && (groupMap[entry.uid] || '') !== groupFilter) return false;
            if (!query) return true;
            const haystack = [entry.comment, entry.key.join(' '), entry.keysecondary.join(' '), entry.content].join(' ').toLowerCase();
            return haystack.includes(query);
        })
        .sort((a, b) => (b.order - a.order) || (a.displayIndex - b.displayIndex));

    const enabled = entries.filter((entry) => !entry.disable);
    const disabled = entries.filter((entry) => entry.disable);

    if (refs.tocCount) {
        refs.tocCount.textContent = `${enabled.length} 已开启 / ${disabled.length} 未开启`;
    }

    if (!entries.length) {
        refs.tocList.innerHTML = `<div class="wbv-reader-empty">${query ? '没有找到匹配的条目' : '这个分组还没有条目'}</div>`;
        return;
    }

    const section = (title, list, hint, open) => {
        if (!list.length) return '';
        return `<details class="wbv-toc-section" ${open ? 'open' : ''}>
            <summary>${title} <b>${list.length}</b><span class="wbv-toc-hint">${hint}</span></summary>
            ${list.map((entry) => tocRowHtml(entry, groupMap)).join('')}
        </details>`;
    };

    refs.tocList.innerHTML = [
        section('已开启', enabled, '点击条目跳转到书页', true),
        section('未开启', disabled, '点右侧开关可启用', true),
    ].join('');

    if (refs.pageHint) {
        refs.pageHint.textContent = state.reader.entryFiltered
            ? '已定位条目，书页只显示匹配项'
            : '下方是原版书页，点击条目即可修改';
    }
    if (refs.clearFilter) {
        refs.clearFilter.style.display = state.reader.entryFiltered ? '' : 'none';
    }
}

function tocRowHtml(entry, groupMap) {
    const off = entry.disable ? 'is-off' : '';
    const title = entryTitle(entry);
    const keys = entry.key.slice(0, 4).map((key) => `#${key}`).join('  ');
    const group = groupMap[entry.uid] || '';
    const badge = entry.constant ? '<span class="wbv-toc-badge constant">常驻</span>' : '<span class="wbv-toc-badge">关键词</span>';
    return `<div class="wbv-toc-row ${off}" data-act="jump" data-uid="${esc(entry.uid)}" role="button" tabindex="0" title="${esc(title)}">
        <span class="wbv-toc-main">
            <span class="wbv-toc-dot"></span>
            <span class="wbv-toc-text">
                <span class="wbv-toc-name">${esc(title)}</span>
                <span class="wbv-toc-keys">${esc(keys || '未设置关键词')}</span>
            </span>
        </span>
        ${badge}
        <button class="wbv-toc-tag ${group ? 'has-tag' : ''}" type="button" data-act="entry-group" data-uid="${esc(entry.uid)}" title="设置条目分组">${esc(group || '分组')}</button>
        <button class="wbv-toc-switch" type="button" data-act="toggle-entry" data-uid="${esc(entry.uid)}" title="${entry.disable ? '启用条目' : '关闭条目'}" aria-label="切换条目"></button>
    </div>`;
}

/* ------------------------------------------------------------------ */
/* 交互                                                                */
/* ------------------------------------------------------------------ */

async function onRootClick(event) {
    const actionEl = event.target.closest('[data-act]');
    if (actionEl) {
        const action = actionEl.dataset.act;
        event.preventDefault();
        event.stopPropagation();
        try {
            await handleAction(action, actionEl);
        } catch (error) {
            console.error('[WBV] 操作失败', action, error);
            toast('操作失败，请重试');
        }
        return;
    }

    const bookEl = event.target.closest('[data-book]');
    if (bookEl) {
        await selectBook(bookEl.dataset.book);
    }
}

function onRootInput(event) {
    const role = event.target.dataset.role;
    if (role === 'shelf-search') {
        state.query = event.target.value;
        state.page = 0;
        renderShelf();
        renderGroups();
    } else if (role === 'toc-search') {
        state.reader.query = event.target.value;
        renderTocList();
    }
}

function onRootChange(event) {
    const role = event.target.dataset.role;
    if (role === 'spine-color') {
        const name = state.selected;
        if (!name) return;
        state.spines[name] = event.target.value;
        writeJson(KEYS.spines, state.spines);
        renderShelf();
        if (state.reader.open) renderReaderHead();
        toast('侧封颜色已保存');
    } else if (role === 'cover-file') {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) handleCoverFile(file);
    }
}

async function handleAction(action, el) {
    const uid = el.dataset.uid;
    const group = el.dataset.group ?? '';

    switch (action) {
        case 'toggle-global':
            await toggleGlobal();
            return;
        case 'prev': {
            const list = currentList();
            if (!list.length) return;
            const index = list.findIndex((book) => book.name === state.selected);
            const target = list[(index - 1 + list.length) % list.length];
            await selectBook(target.name);
            return;
        }
        case 'next': {
            const list = currentList();
            if (!list.length) return;
            const index = list.findIndex((book) => book.name === state.selected);
            const target = list[(index + 1) % list.length];
            await selectBook(target.name);
            return;
        }
        case 'page-prev':
            state.page = Math.max(0, state.page - 1);
            renderShelf();
            return;
        case 'page-next':
            state.page += 1;
            renderShelf();
            return;
        case 'clear-search':
            state.query = '';
            if (refs.shelfSearch) refs.shelfSearch.value = '';
            state.page = state.selected ? pageOfBook(state.selected) : 0;
            renderShelf();
            return;
        case 'mode':
            state.mode = state.mode === 'grid' ? 'shelf' : 'grid';
            writeSetting('mode', state.mode);
            state.page = 0;
            renderToolbar();
            renderShelf();
            return;
        case 'original':
            state.originalSettings = !state.originalSettings;
            adapter.showOriginalSettings?.(state.originalSettings);
            renderToolbar();
            toast(state.originalSettings ? '已显示原版全局设置' : '已收起原版全局设置');
            return;
        case 'create':
            state.pendingSelectNew = true;
            state.pendingSelectAt = Date.now();
            await adapter.createBook?.();
            toast('请在弹出的窗口中输入新书名称');
            setTimeout(() => refreshBooks(), 900);
            return;
        case 'import':
            state.pendingSelectNew = true;
            state.pendingSelectAt = Date.now();
            await adapter.importBook?.();
            toast('请选择要导入的世界书文件');
            setTimeout(() => refreshBooks(), 1200);
            return;
        case 'export':
            if (!state.selected) return toast('先选一本书');
            await adapter.exportBook?.(state.selected);
            return;
        case 'add-group': {
            if (!state.selected) return toast('先选一本书');
            const name = await promptDialog({
                title: '添加到分组',
                text: `把「${state.selected}」放进哪个分组？输入新名字也可以。`,
                placeholder: '例如：主世界 / 跑团 / 设定集',
                confirm: '保存',
            });
            if (!name) return;
            const trimmed = name.trim();
            if (!trimmed) return;
            if (!Array.isArray(state.groups[trimmed])) state.groups[trimmed] = [];
            if (!state.groups[trimmed].includes(state.selected)) {
                state.groups[trimmed].push(state.selected);
            }
            if (!writeJson(KEYS.groups, state.groups)) {
                toast('分组保存失败，浏览器存储可能已满');
            }
            state.showGroups = true;
            renderGroups();
            renderShelf();
            toast(`已加入分组「${trimmed}」`);
            return;
        }
        case 'view-groups':
            state.showGroups = !state.showGroups;
            if (!state.showGroups) state.activeGroup = null;
            renderGroups();
            renderShelf();
            return;
        case 'filter-group':
            state.activeGroup = group || null;
            state.page = 0;
            renderGroups();
            renderShelf();
            return;
        case 'untag': {
            if (!state.selected || !group) return;
            state.groups[group] = (state.groups[group] || []).filter((name) => name !== state.selected);
            if (!state.groups[group].length) delete state.groups[group];
            writeJson(KEYS.groups, state.groups);
            if (state.activeGroup && !state.groups[state.activeGroup]) state.activeGroup = null;
            renderGroups();
            renderShelf();
            return;
        }
        case 'read':
            if (!state.selected) return;
            await enterReader(state.selected);
            return;
        case 'back':
            exitReader();
            return;
        case 'reader-refresh':
            await refreshReader();
            return;
        case 'jump':
            await jumpToEntry(uid);
            return;
        case 'toggle-entry':
            await toggleEntry(uid);
            return;
        case 'entry-group': {
            const name = state.reader.name;
            if (!name) return;
            const current = state.entryGroups[name]?.[uid] || '';
            const value = await promptDialog({
                title: '条目分组',
                text: '给这个条目加一个分组标签，留空则移出分组。',
                placeholder: '例如：主线 / 人物 / 事件',
                value: current,
                confirm: '保存',
            });
            if (value === null) return;
            if (!state.entryGroups[name]) state.entryGroups[name] = {};
            const trimmed = value.trim();
            if (trimmed) state.entryGroups[name][uid] = trimmed;
            else delete state.entryGroups[name][uid];
            writeJson(KEYS.entryGroups, state.entryGroups);
            renderTocGroups();
            renderTocList();
            return;
        }
        case 'toc-group':
            state.reader.group = group || null;
            renderTocGroups();
            renderTocList();
            return;
        case 'scroll-entries': {
            const list = document.getElementById('world_popup_entries_list');
            list?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            return;
        }
        case 'clear-entry-filter':
            state.reader.entryFiltered = false;
            await adapter.setOriginalEntrySearch?.('');
            renderTocList();
            toast('已显示全部书页');
            return;
        case 'new-entry':
            if (!state.reader.name) return;
            await adapter.newEntry?.(state.reader.name);
            await refreshReader({ silent: true });
            return;
        case 'cover':
            if (!state.selected) return;
            refs.coverFile?.click();
            return;
        case 'remove-cover':
            if (!state.selected) return;
            delete state.covers[state.selected];
            if (state.colors[state.selected]) state.colors[state.selected].locked = false;
            writeJson(KEYS.covers, state.covers);
            writeJson(KEYS.colors, state.colors);
            renderShelf();
            if (state.reader.open) renderReaderHead();
            toast('封面已移除');
            return;
        case 'unlock':
            if (!state.selected) return;
            if (state.colors[state.selected]) state.colors[state.selected].locked = false;
            writeJson(KEYS.colors, state.colors);
            renderShelf();
            toast('侧封颜色已解锁');
            return;
        case 'rename':
            if (!state.selected) return;
            state.pendingRenameFrom = state.selected;
            state.pendingRenameAt = Date.now();
            await adapter.renameBook?.(state.selected);
            setTimeout(() => refreshBooks(), 900);
            return;
        case 'duplicate':
            if (!state.selected) return;
            state.pendingSelectNew = true;
            state.pendingSelectAt = Date.now();
            await adapter.duplicateBook?.(state.selected);
            setTimeout(() => refreshBooks(), 900);
            return;
        case 'delete':
            if (!state.selected) return;
            await adapter.deleteBook?.(state.selected);
            setTimeout(() => refreshBooks(), 900);
            return;
        default:
            return;
    }
}

async function toggleGlobal() {
    const name = state.selected;
    if (!name) return;
    const book = state.books.find((item) => item.name === name);
    const next = !book?.enabled;
    let result = next;
    try {
        result = await adapter.setEnabled(name, next) ?? next;
    } catch (error) {
        console.error('[WBV] 切换全局启用失败', error);
        toast('切换失败，请重试');
        return;
    }
    if (book) book.enabled = Boolean(result);
    renderTop();
    renderShelf();
    if (state.reader.open) renderReaderHead();
    toast(result ? `已启用「${name}」` : `已关闭「${name}」`);
}

/* ------------------------------------------------------------------ */
/* 阅读                                                                */
/* ------------------------------------------------------------------ */

async function enterReader(name) {
    if (!name) return;
    state.selected = name;
    state.reader.open = true;
    state.reader.name = name;
    state.reader.query = '';
    state.reader.group = null;
    state.reader.entryFiltered = false;
    state.reader.loading = true;
    state.reader.data = null;
    if (refs.tocSearch) refs.tocSearch.value = '';
    scope?.classList.add('wbv-reading');
    renderReader();

    try {
        state.reader.data = await adapter.openBook(name);
        state.selectedData = state.reader.data;
        adapter.setOriginalEntrySearch?.('');
    } catch (error) {
        console.error('[WBV] 打开书页失败', error);
    }

    state.reader.loading = false;
    renderReader();
    renderTop();
    root.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function exitReader() {
    state.reader.open = false;
    state.reader.name = null;
    state.reader.data = null;
    state.reader.entryFiltered = false;
    scope?.classList.remove('wbv-reading');
    adapter.setOriginalEntrySearch?.('');
    renderTop();
    renderShelf();
    toast('回到书架');
}

async function refreshReader({ silent = false } = {}) {
    const name = state.reader.name;
    if (!name) return;
    state.reader.loading = true;
    renderReader();
    try {
        let data = await adapter.refreshBook?.(name);
        if (!data) data = await adapter.openBook(name);
        state.reader.data = data || state.reader.data;
        state.selectedData = state.reader.data;
        state.reader.entryFiltered = false;
        await adapter.setOriginalEntrySearch?.('');
        if (!silent) toast('目录已刷新');
    } catch (error) {
        console.error('[WBV] 刷新目录失败', error);
        if (!silent) toast('刷新失败');
    }
    state.reader.loading = false;
    renderReader();
}

async function jumpToEntry(uid) {
    const name = state.reader.name;
    if (!name || uid === undefined) return;
    const ok = await adapter.jumpToEntry?.(name, uid);
    if (ok) {
        state.reader.entryFiltered = true;
        renderTocList();
        toast('已翻到该条目');
    } else {
        toast('没找到这个条目，试试刷新目录');
    }
}

async function toggleEntry(uid) {
    const name = state.reader.name;
    if (!name || uid === undefined) return;
    try {
        const data = await adapter.toggleEntry?.(name, uid);
        if (data) {
            state.reader.data = data;
            state.selectedData = data;
        }
        renderTocList();
        renderReaderHead();
        renderShelf();
        renderTop();
    } catch (error) {
        console.error('[WBV] 切换条目失败', error);
        toast('切换失败，请重试');
    }
}

/* ------------------------------------------------------------------ */
/* 封面裁切                                                            */
/* ------------------------------------------------------------------ */

function handleCoverFile(file) {
    if (!file.type.startsWith('image/')) {
        toast('请选择图片文件');
        return;
    }
    if (file.size > 16 * 1024 * 1024) {
        toast('图片太大，请选 16MB 以内的图片');
        return;
    }

    const reader = new FileReader();
    reader.onload = () => {
        const url = String(reader.result || '');
        if (!url) return;
        openCropper(url).then((result) => {
            if (!result) return;
            const name = state.selected;
            if (!name) return;
            state.covers[name] = result.dataUrl;
            if (!state.spines[name]) {
                state.spines[name] = result.color;
                writeJson(KEYS.spines, state.spines);
            }
            if (!state.colors[name]) state.colors[name] = { i: 0, locked: false };
            state.colors[name].locked = true;
            writeJson(KEYS.covers, state.covers);
            writeJson(KEYS.colors, state.colors);
            renderShelf();
            if (state.reader.open) renderReaderHead();
            toast('封面已保存，侧封颜色已锁定');
        });
    };
    reader.readAsDataURL(file);
}

async function openCropper(dataUrl) {
    const { close, body, backdrop } = openModal(`
        <h3>裁切书籍封面</h3>
        <p>拖动图片调整位置，双指或滑杆缩放。书模比例固定为 5 : 7。</p>
        <div class="wbv-crop-stage">
            <canvas></canvas>
            <div class="wbv-crop-frame"></div>
            <div class="wbv-crop-empty" data-role="crop-empty">载入图片中...</div>
        </div>
        <div class="wbv-crop-tools">
            <span style="font-size:10px;color:#a1959c;">缩放</span>
            <input type="range" min="1" max="4" step="0.01" value="1" data-role="crop-zoom">
            <button class="wbv-btn" type="button" data-role="crop-reset">重置</button>
        </div>
        <p class="wbv-file-note">封面会压缩保存在这台设备的浏览器里</p>
        <div class="wbv-modal-actions">
            <button type="button" data-role="crop-cancel">取消</button>
            <button type="button" class="primary" data-role="crop-ok">使用这张封面</button>
        </div>
    `, 'wbv-modal-crop');

    const stage = body.querySelector('.wbv-crop-stage');
    const canvas = body.querySelector('canvas');
    const empty = body.querySelector('[data-role="crop-empty"]');
    const zoomInput = body.querySelector('[data-role="crop-zoom"]');
    const resetBtn = body.querySelector('[data-role="crop-reset"]');
    const cancelBtn = body.querySelector('[data-role="crop-cancel"]');
    const okBtn = body.querySelector('[data-role="crop-ok"]');

    return new Promise((resolve) => {
        let settled = false;
        let keyHandler = null;
        const finish = (value) => {
            if (settled) return;
            settled = true;
            if (keyHandler) document.removeEventListener('keydown', keyHandler);
            close();
            resolve(value);
        };

        const image = new Image();
        let ready = false;
        let stageW = 0;
        let stageH = 0;
        let baseScale = 1;
        let zoom = 1;
        let offsetX = 0;
        let offsetY = 0;
        let dpr = 1;

        const ctx = canvas.getContext('2d');
        const pointers = new Map();
        let gesture = null;

        function clampOffsets() {
            const scale = baseScale * zoom;
            const maxX = Math.max(0, (image.width * scale - stageW) / 2);
            const maxY = Math.max(0, (image.height * scale - stageH) / 2);
            offsetX = clamp(offsetX, -maxX, maxX);
            offsetY = clamp(offsetY, -maxY, maxY);
        }

        function draw() {
            if (!ready) return;
            const scale = baseScale * zoom;
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.save();
            ctx.translate(stageW / 2 + offsetX, stageH / 2 + offsetY);
            ctx.scale(scale, scale);
            ctx.drawImage(image, -image.width / 2, -image.height / 2);
            ctx.restore();
        }

        function measure() {
            const rect = stage.getBoundingClientRect();
            stageW = rect.width;
            stageH = rect.height;
            dpr = Math.min(2, globalThis.devicePixelRatio || 1);
            canvas.width = Math.round(stageW * dpr);
            canvas.height = Math.round(stageH * dpr);
            baseScale = Math.max(stageW / image.width, stageH / image.height);
            clampOffsets();
            draw();
        }

        function setZoom(nextZoom, anchorX, anchorY) {
            if (!ready) return;
            const previous = baseScale * zoom;
            const next = baseScale * clamp(nextZoom, 1, 4);
            if (anchorX !== undefined && anchorY !== undefined) {
                offsetX = anchorX - (anchorX - offsetX) * (next / previous);
                offsetY = anchorY - (anchorY - offsetY) * (next / previous);
            }
            zoom = clamp(nextZoom, 1, 4);
            zoomInput.value = String(zoom);
            clampOffsets();
            draw();
        }

        image.onload = () => {
            ready = true;
            empty.style.display = 'none';
            measure();
        };
        image.onerror = () => {
            empty.textContent = '图片读取失败';
        };
        image.src = dataUrl;

        const onPointerDown = (event) => {
            if (!ready) return;
            stage.setPointerCapture?.(event.pointerId);
            pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
            if (pointers.size === 1) {
                gesture = {
                    type: 'drag',
                    startX: event.clientX,
                    startY: event.clientY,
                    offsetX,
                    offsetY,
                };
            } else if (pointers.size === 2) {
                const [a, b] = [...pointers.values()];
                gesture = {
                    type: 'pinch',
                    distance: Math.hypot(a.x - b.x, a.y - b.y),
                    zoom,
                };
            }
        };

        const onPointerMove = (event) => {
            if (!pointers.has(event.pointerId) || !gesture) return;
            pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
            if (gesture.type === 'drag' && pointers.size === 1) {
                offsetX = gesture.offsetX + (event.clientX - gesture.startX);
                offsetY = gesture.offsetY + (event.clientY - gesture.startY);
                clampOffsets();
                draw();
            } else if (gesture.type === 'pinch' && pointers.size === 2) {
                const [a, b] = [...pointers.values()];
                const distance = Math.hypot(a.x - b.x, a.y - b.y);
                if (gesture.distance > 0) {
                    setZoom(gesture.zoom * (distance / gesture.distance));
                }
            }
        };

        const onPointerUp = (event) => {
            pointers.delete(event.pointerId);
            if (!pointers.size) {
                gesture = null;
            } else if (pointers.size === 1) {
                const [p] = [...pointers.values()];
                gesture = {
                    type: 'drag',
                    startX: p.x,
                    startY: p.y,
                    offsetX,
                    offsetY,
                };
            }
        };

        stage.addEventListener('pointerdown', onPointerDown);
        stage.addEventListener('pointermove', onPointerMove);
        stage.addEventListener('pointerup', onPointerUp);
        stage.addEventListener('pointercancel', onPointerUp);

        stage.addEventListener('wheel', (event) => {
            if (!ready) return;
            event.preventDefault();
            setZoom(zoom - event.deltaY * 0.0015);
        }, { passive: false });

        zoomInput.addEventListener('input', () => {
            setZoom(Number(zoomInput.value));
        });

        resetBtn.addEventListener('click', () => {
            zoom = 1;
            offsetX = 0;
            offsetY = 0;
            zoomInput.value = '1';
            clampOffsets();
            draw();
        });

        cancelBtn.addEventListener('click', () => finish(null));

        okBtn.addEventListener('click', () => {
            if (!ready) return;
            try {
                const outW = 560;
                const outH = 784;
                const out = document.createElement('canvas');
                out.width = outW;
                out.height = outH;
                const outCtx = out.getContext('2d');
                const factor = outW / stageW;
                outCtx.fillStyle = '#ffffff';
                outCtx.fillRect(0, 0, outW, outH);
                outCtx.save();
                outCtx.translate(outW / 2 + offsetX * factor, outH / 2 + offsetY * factor);
                const scale = baseScale * zoom * factor;
                outCtx.scale(scale, scale);
                outCtx.drawImage(image, -image.width / 2, -image.height / 2);
                outCtx.restore();

                const sample = document.createElement('canvas');
                sample.width = 24;
                sample.height = 24;
                const sampleCtx = sample.getContext('2d');
                sampleCtx.drawImage(out, 0, 0, 24, 24);
                const pixels = sampleCtx.getImageData(0, 0, 24, 24).data;
                let r = 0;
                let g = 0;
                let b = 0;
                let count = 0;
                for (let i = 0; i < pixels.length; i += 4) {
                    r += pixels[i];
                    g += pixels[i + 1];
                    b += pixels[i + 2];
                    count += 1;
                }
                const color = pastelize([r / count, g / count, b / count]);

                finish({
                    dataUrl: out.toDataURL('image/jpeg', 0.86),
                    color,
                });
            } catch (error) {
                console.error('[WBV] 裁切失败', error);
                toast('裁切失败，请换一张图片试试');
            }
        });

        backdrop.addEventListener('click', (event) => {
            if (event.target === backdrop) finish(null);
        });

        const onKey = (event) => {
            if (event.key === 'Escape') finish(null);
        };
        keyHandler = onKey;
        document.addEventListener('keydown', onKey);
    });
}

/* ------------------------------------------------------------------ */
/* 弹窗与提示                                                          */
/* ------------------------------------------------------------------ */

function openModal(innerHtml, extraClass = '') {
    const backdrop = document.createElement('div');
    backdrop.className = 'wbv-modal-backdrop';
    const modal = document.createElement('div');
    modal.className = `wbv-modal ${extraClass}`.trim();
    modal.innerHTML = innerHtml;
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);

    let closed = false;
    const close = () => {
        if (closed) return;
        closed = true;
        backdrop.remove();
    };
    backdrop.addEventListener('click', (event) => {
        if (event.target === backdrop) close();
    });

    return { backdrop, modal, body: modal, close };
}

function promptDialog({ title, text, placeholder = '', value = '', confirm = '确定' }) {
    const { backdrop, body, close } = openModal(`
        <h3>${esc(title)}</h3>
        <p>${esc(text)}</p>
        <input type="text" data-role="prompt-input" placeholder="${esc(placeholder)}" value="${esc(value)}">
        <div class="wbv-modal-actions">
            <button type="button" data-role="prompt-cancel">取消</button>
            <button type="button" class="primary" data-role="prompt-ok">${esc(confirm)}</button>
        </div>
    `);

    const input = body.querySelector('[data-role="prompt-input"]');
    const ok = body.querySelector('[data-role="prompt-ok"]');
    const cancel = body.querySelector('[data-role="prompt-cancel"]');

    return new Promise((resolve) => {
        let settled = false;
        const finish = (result) => {
            if (settled) return;
            settled = true;
            close();
            resolve(result);
        };
        ok.addEventListener('click', () => finish(input.value));
        cancel.addEventListener('click', () => finish(null));
        backdrop.addEventListener('click', (event) => {
            if (event.target === backdrop) finish(null);
        });
        input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                finish(input.value);
            }
            if (event.key === 'Escape') finish(null);
        });
        setTimeout(() => {
            input.focus();
            input.select();
        }, 30);
    });
}

let toastTimer = null;
function toast(message) {
    let node = document.querySelector('.wbv-toast');
    if (!node) {
        node = document.createElement('div');
        node.className = 'wbv-toast';
        document.body.appendChild(node);
    }
    node.textContent = message;
    requestAnimationFrame(() => node.classList.add('show'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove('show'), 2100);
}

/* ------------------------------------------------------------------ */
/* SillyTavern 适配器                                                  */
/* ------------------------------------------------------------------ */

function createSillyTavernAdapter({ script, worldInfo }) {
    let booksChangedCallback = null;
    let bookUpdatedCallback = null;
    let drawerCallback = null;
    let observer = null;
    let drawerObserver = null;

    const worldNames = () => {
        if (Array.isArray(worldInfo.world_names)) return [...worldInfo.world_names];
        return [...document.querySelectorAll('#world_info option')]
            .filter((option) => option.value !== '')
            .map((option) => option.textContent || '');
    };

    const selectedNames = () => {
        if (Array.isArray(worldInfo.selected_world_info)) return [...worldInfo.selected_world_info];
        return [...document.querySelectorAll('#world_info option:checked')].map((option) => option.textContent || '');
    };

    const editorSelect = () => document.getElementById('world_editor_select');
    const originalSearch = () => document.getElementById('world_info_search');

    async function openBook(name) {
        const index = worldNames().indexOf(name);
        const select = editorSelect();
        if (index >= 0 && select && select.value !== String(index)) {
            select.value = String(index);
            select.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return await worldInfo.loadWorldInfo(name);
    }

    async function waitForEditor(name) {
        await openBook(name);
        await sleep(180);
    }

    const adapter = {
        async init() {
            try {
                await worldInfo.updateWorldInfoList();
            } catch (error) {
                console.warn('[WBV] 世界书列表初始化失败', error);
            }
            const top = document.getElementById('wiTopBlock');
            top?.classList.add('wbv-original-hidden');
        },

        async getBooks() {
            const names = worldNames();
            const enabled = new Set(selectedNames());
            return names.map((name) => ({ name, enabled: enabled.has(name) }));
        },

        async setEnabled(name, enabled) {
            const select = document.getElementById('world_info');
            if (!select) return enabled;
            const option = [...select.options].find((item) => item.value !== '' && item.textContent === name);
            if (!option) return enabled;
            option.selected = Boolean(enabled);
            select.dispatchEvent(new Event('change', { bubbles: true }));
            await sleep(80);
            return selectedNames().includes(name);
        },

        async openBook(name) {
            return await openBook(name);
        },

        async refreshBook(name) {
            if (worldInfo.worldInfoCache?.has(name)) {
                worldInfo.worldInfoCache.delete(name);
            }
            return await openBook(name);
        },

        async toggleEntry(name, uid) {
            const row = document.querySelector(`#world_popup_entries_list .world_entry[uid="${uid}"]`);
            const killSwitch = row?.querySelector('.killSwitch');
            if (killSwitch) {
                killSwitch.click();
                await sleep(160);
                return await worldInfo.loadWorldInfo(name);
            }

            const data = await worldInfo.loadWorldInfo(name);
            if (!data?.entries?.[uid]) return data;
            data.entries[uid].disable = !data.entries[uid].disable;
            await worldInfo.saveWorldInfo(name, data, true);
            try {
                await worldInfo.showWorldEditor(name);
            } catch (error) {
                console.warn('[WBV] 条目列表刷新失败', error);
            }
            return await worldInfo.loadWorldInfo(name);
        },

        async jumpToEntry(name, uid) {
            const data = await worldInfo.loadWorldInfo(name);
            const entry = data?.entries?.[uid];
            const search = originalSearch();
            if (!entry || !search) return false;

            const needle = String(entry.comment || '').trim()
                || (Array.isArray(entry.key) && entry.key.length ? entry.key[0] : '')
                || String(entry.content || '').trim().slice(0, 24);

            if (!needle) return false;
            search.value = needle;
            search.dispatchEvent(new Event('input', { bubbles: true }));
            await sleep(460);

            const row = document.querySelector(`#world_popup_entries_list .world_entry[uid="${uid}"]`);
            if (!row) return false;

            const icon = row.querySelector('.inline-drawer-icon');
            if (icon?.classList.contains('down')) {
                row.querySelector('.inline-drawer-toggle')?.click();
            }
            row.scrollIntoView({ behavior: 'smooth', block: 'center' });
            row.classList.add('wbv-flash');
            setTimeout(() => row.classList.remove('wbv-flash'), 1500);
            return true;
        },

        async setOriginalEntrySearch(query) {
            const search = originalSearch();
            if (!search) return;
            search.value = query;
            search.dispatchEvent(new Event('input', { bubbles: true }));
        },

        async createBook() {
            document.getElementById('world_create_button')?.click();
        },

        async importBook() {
            document.getElementById('world_import_button')?.click();
        },

        async exportBook(name) {
            await waitForEditor(name);
            document.getElementById('world_popup_export')?.click();
        },

        async renameBook(name) {
            await waitForEditor(name);
            document.getElementById('world_popup_name_button')?.click();
        },

        async duplicateBook(name) {
            await waitForEditor(name);
            document.getElementById('world_duplicate')?.click();
        },

        async deleteBook(name) {
            await waitForEditor(name);
            document.getElementById('world_popup_delete')?.click();
        },

        async newEntry(name) {
            await waitForEditor(name);
            document.getElementById('world_popup_new')?.click();
            await sleep(260);
            return await worldInfo.loadWorldInfo(name);
        },

        showOriginalSettings(show) {
            const top = document.getElementById('wiTopBlock');
            top?.classList.toggle('wbv-original-hidden', !show);
        },

        onBooksChanged(callback) {
            booksChangedCallback = callback;
            const target = document.getElementById('world_info');
            if (target && !observer) {
                observer = new MutationObserver(debounce(() => booksChangedCallback?.(), 120));
                observer.observe(target, { childList: true, subtree: true });
            }
            script.eventSource.on(script.event_types.WORLDINFO_SETTINGS_UPDATED, debounce(() => booksChangedCallback?.(), 120));
        },

        onBookUpdated(callback) {
            bookUpdatedCallback = callback;
            script.eventSource.on(script.event_types.WORLDINFO_UPDATED, (name, data) => {
                bookUpdatedCallback?.(name, data);
            });
        },

        onDrawerOpen(callback) {
            drawerCallback = callback;
            const drawer = document.getElementById('WorldInfo');
            if (drawer && !drawerObserver) {
                drawerObserver = new MutationObserver(() => {
                    if (drawer.classList.contains('openDrawer')) {
                        drawerCallback?.();
                    }
                });
                drawerObserver.observe(drawer, { attributes: true, attributeFilter: ['class'] });
            }
        },
    };

    return adapter;
}
