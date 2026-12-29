const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const Module = require('node:module');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const ts = require('typescript');
const { events, sourceFile } = require('./fixtures/load.cjs');

function loadModule(file, overrides = {}, cache = new Map()) {
  const filename = path.resolve(__dirname, '..', file);
  if (cache.has(filename)) return cache.get(filename).exports;
  const loaded = new Module(filename);
  cache.set(filename, loaded);
  loaded.require = name => {
    if (name in overrides) return overrides[name];
    if (sourceFile(name)) return loadModule(sourceFile(name), overrides, cache);
    return require(name);
  };
  loaded._compile(ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText, filename);
  return loaded.exports;
}

test('file tools pass decoded files with their original names and clean up afterwards', async () => {
  const { callFileTool, connectPlaywrightTools } = loadModule('browser/main/tools/playwrighttools.ts');
  const client = await connectPlaywrightTools(async () => { throw new Error('Unexpected browser connection'); });
  const signal = new AbortController().signal;
  let paths;
  try {
    client.callTool = async ({ name, arguments: args }) => {
      assert.equal(name, 'browser_drop');
      assert.deepEqual(args.data, { 'text/plain': 'label' });
      paths = args.paths;
      assert.deepEqual(paths.map(file => path.basename(file)), ['example.csv', 'example.csv']);
      assert.deepEqual(await Promise.all(paths.map(file => readFile(file, 'utf8'))), ['a,b', 'c,d']);
      return { content: [] };
    };
    await callFileTool(client, 'browser_drop', { target: 'input', data: { 'text/plain': 'label' }, files: [
      { name: 'example.csv', base64: 'YSxi' }, { name: 'example.csv', base64: 'Yyxk' },
    ] }, signal);
    for (const file of paths) await assert.rejects(readFile(file), { code: 'ENOENT' });
    await assert.rejects(callFileTool(client, 'browser_file_upload', { paths: ['/tmp/local.txt'] }, signal), /Send file contents/);
    await assert.rejects(callFileTool(client, 'browser_file_upload', { files: [{ name: '../a', base64: 'YQ==' }] }, signal), /valid filename/);
    await assert.rejects(callFileTool(client, 'browser_file_upload', { files: [{ name: 'a', base64: '====' }] }, signal), /valid Base64/);
  } finally {
    await client.close();
  }
});

test('recordings are handed over as provided files', async () => {
  const { Downloads } = loadModule('browser/main/tools/downloads.ts');
  const provided = [];
  const downloads = new Downloads(() => {}, () => false, async (file, filename) => { provided.push([file, filename]); return `/nvim/0/${filename}`; });
  const [recording] = await downloads.registerVideos([__filename], new AbortController().signal);
  assert.deepEqual(provided, [[__filename, path.basename(__filename)]]);
  assert.equal(recording.path, `/nvim/0/${path.basename(__filename)}`);
  assert.deepEqual(downloads.list(), [recording]);
});

function createTab(url) {
  return Object.assign(new (require('node:events').EventEmitter)(), {
    url,
    reloads: 0,
    session: new (require('node:events').EventEmitter)(),
    getType: () => 'webview',
    isDestroyed: () => false,
    isLoadingMainFrame: () => false,
    setBackgroundThrottling() {},
    beginFrameSubscription() {},
    endFrameSubscription() {},
    getURL() { return this.url; },
    getTitle: () => 'Mock',
    async loadURL(url) { this.url = url; this.reloads++; },
    close() { this.emit('destroyed'); }
  });
}

class FakePlaywrightWorkspace {
  guests = [];
  selected;
  constructor(available, open) { this.open = () => open(new AbortController().signal); FakePlaywrightWorkspace.last = this; }
  async sync(guests) {
    this.guests = guests;
    if (!guests.includes(this.selected)) this.selected = guests[0];
  }
  remove(guest) {
    const index = this.guests.indexOf(guest);
    if (index < 0) return;
    this.guests.splice(index, 1);
    if (this.selected === guest) this.selected = this.guests[Math.min(index, this.guests.length - 1)];
  }
  close() {}
  videos = [];
  async takeVideoFiles() { return this.videos.splice(0); }
  async callTool(name, args = {}) {
    const { action, index, url, maxResults } = args;
    if (name === 'browser_start_video' || name === 'browser_stop_video') return { content: [] };
    if (name === 'browser_find') return { content: [{ type: 'text', text: String(maxResults) }] };
    if (name !== 'browser_tabs') return { content: [{ type: 'text', text: this.selected.getURL() }] };
    if (action === 'new' || (action === 'list' && !this.guests.length)) {
      const guest = await this.open();
      if (url) await guest.loadURL(url);
      this.guests.push(guest);
      this.selected = guest;
    }
    if (action === 'select') {
      if (!this.guests[index]) return { isError: true, content: [{ type: 'text', text: 'Tab not found' }] };
      this.selected = this.guests[index];
    }
    return { content: [{ type: 'text', text: this.guests.map((guest, index) =>
      `- ${index}: ${guest === this.selected ? '(current) ' : ''}(${guest.getURL()})`).join('\n') }] };
  }
}

function fakeBrowserTabs(has, open) {
  const owners = new Map();
  const statuses = [];
  const browserTabs = {
    has, open,
    owner: id => owners.get(id),
    setActive(owner, id) { if (id === undefined || owners.get(id) === owner) owner.activeTab = id; },
    publish() {},
    assign(id, owner) {
      statuses.push([id, !!owner]);
      owner ? owners.set(id, owner) : owners.delete(id);
    },
  };
  return { owners, statuses, browserTabs };
}

function setup({ openLater = false } = {}) {
  const tabs = [];
  const cache = new Map();
  const { owners, browserTabs } = fakeBrowserTabs(id => !!tabs[id], async url => {
    const id = tabs.length;
    tabs.push(Object.assign(createTab(url), { id }));
    if (openLater) await new Promise(resolve => setTimeout(resolve, 20));
    return tabs[id];
  });
  const overrides = {
    electron: { webContents: { fromId: id => tabs[id], getAllWebContents: () => tabs } },
    'envim/browser/main/tabs': { browserTabs },
    'envim/shared/main/emit': { Emit: { send() {} }, WorkspaceEmit: class {
      update() {}
      async share(_event, name, args) { return neovim[name](...args); }
    } },
  };
  overrides['envim/browser/main/tools/playwright'] = { PlaywrightWorkspace: FakePlaywrightWorkspace };
  const { BrowserTools } = loadModule('browser/main/tools/index.ts', overrides, cache);
  const files = {};
  const neovim = {
    envim_tempdir: async () => '/remote/downloads',
    writefile: (lines, file, flags) => { files[file] = [...(flags === 'a' && files[file] || []), ...lines]; },
    envim_write_blob: (file, data, append) => {
      files[file] = Buffer.concat([append ? files[file] : Buffer.alloc(0), Buffer.from(data, 'base64')]);
    },
    filereadable: file => files[file] ? 1 : 0,
  };
  const create = id => new BrowserTools(id, id, undefined);
  const service = create('workspace');
  const listeners = { 'browser:share:toggle': (id, share) => service.toggle(id, share) };

  function connect() {
    const handlers = {};
    service.registerTools({ setRequestHandler: (name, handler) => { handlers[name] = handler; } });
    const call = (name, args) => handlers['tools/call']({ params: { name, arguments: args } });
    return Object.assign(html => call('show_mock', { html }), { call });
  }

  return { service, tabs, connect, listeners, owners, files, create, neovim };
}

function loadSharedBrowser(guests, open) {
  const fake = fakeBrowserTabs(id => guests.has(id), open);
  const { SharedBrowser } = loadModule('browser/main/tools/sharedbrowser.ts', {
    electron: { webContents: { fromId: id => guests.get(id) } },
    'envim/browser/main/tabs': { browserTabs: fake.browserTabs },
  });
  return { SharedBrowser, ...fake };
}

test('show_mock writes the mock file on the Neovim side, opens it in a shared tab and reloads it in place without dropping its fragment', async () => {
  const { service, tabs, connect, listeners, files } = setup();
  const show = connect();
  const source = '/remote/downloads/mock.html';
  assert.equal((await show.call('show_mock', { html: 1 })).isError, true);
  assert.equal((await show.call('show_mock', {})).isError, true);
  assert.equal(tabs.length, 0);

  const opened = await show('<button>Settings</button>');
  assert.equal(opened.isError, undefined);
  const result = text => { const { hint, ...rest } = JSON.parse(text); assert.match(hint, /Edit source directly/); return rest; };
  assert.deepEqual(result(opened.content[0].text), { tab: 0, opened: true, source });
  assert.equal(files[source].toString(), '<button>Settings</button>');
  const [tab] = tabs;
  assert.equal(tab.url, 'file:///remote/downloads/mock.html');
  assert.match((await show.call('browser_tabs', { action: 'list' })).content[0].text, /current.*file:\/\/\/remote\/downloads\/mock\.html/);

  // Replacing the document reloads the tab at a new revision and keeps the page's state in the fragment.
  tab.url += '#settings=open';
  assert.deepEqual(result((await show('<button>Preferences</button>')).content[0].text), { tab: 0, opened: false, source });
  assert.equal(files[source].toString(), '<button>Preferences</button>');
  assert.equal(tabs.length, 1);
  assert.equal(tab.reloads, 1);
  assert.match(tab.url, /^file:\/\/\/remote\/downloads\/mock\.html\?revision=[^#]+#settings=open$/);

  // Without html the file edited by the agent is reloaded, and an unshared tab is shared again instead of duplicated.
  files[source] = Buffer.from('<button>Profile</button>');
  listeners['browser:share:toggle'](tab.id, false);
  assert.deepEqual(result((await show.call('show_mock', {})).content[0].text), { tab: 0, opened: false, source });
  assert.equal(files[source].toString(), '<button>Profile</button>');
  assert.equal(tabs.length, 1);
  assert.equal(tab.reloads, 2);
  assert.equal((await show.call('browser_tabs', { action: 'list' })).content[1].text, 'Envim tab IDs by index: 0: 0');

  const next = connect();
  assert.match((await next.call('browser_tabs', { action: 'list' })).content[0].text, /current.*file:\/\/\/remote\/downloads\/mock\.html/);

  service.dispose();
  assert.equal((await next.call('browser_tabs', { action: 'list' })).isError, true);
});

test('shared picking resolves and marks the element at the current pointer position', () => {
  const { JSDOM } = require('jsdom');
  const { window } = new JSDOM('<button id="first"><svg><path></path></svg></button><button id="second"></button><svg id="standalone"><path></path></svg>', { runScripts: 'outside-only' });
  const { outputText } = ts.transpileModule(readFileSync(path.resolve(__dirname, '../browser/preload/pick.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function('exports', 'document', 'Element', 'HTMLElement', 'require', 'requestAnimationFrame', outputText)(
    exports, window.document, window.Element, window.HTMLElement, name => events(name) ?? { ipcRenderer: { send() {} } }, () => 0);

  try {
    const first = window.document.querySelector('#first');
    const second = window.document.querySelector('#second');
    const standalone = window.document.querySelector('#standalone path');
    const point = { x: 10, y: 10 };
    let hit = first.querySelector('path');
    window.document.elementFromPoint = () => hit;
    const pick = (point, token) => exports.pick(point, token);

    assert.equal(pick(point), false);
    assert.equal(first.hasAttribute('data-envim-picking'), false);

    hit = second;
    assert.equal(pick(point, 'first-pick'), true);
    assert.equal(first.hasAttribute('data-envim-picking'), false);
    assert.equal(first.hasAttribute('data-envim-picked'), false);
    assert.equal(pick(point, 'second-pick'), true);
    assert.equal(second.getAttribute('data-envim-picked'), 'first-pick second-pick');

    hit = window.document.body;
    assert.equal(pick(point, 'background'), false);
    hit = standalone;
    assert.equal(pick(point, 'svg-pick'), true);
    assert.equal(window.document.querySelector('[data-envim-picked~="svg-pick"]'), standalone);
    pick(null);
    assert.equal(window.document.querySelectorAll('[data-envim-picking]').length, 0);
    assert.equal(second.getAttribute('data-envim-picked'), 'first-pick second-pick');
    assert.doesNotMatch(window.getComputedStyle(standalone).outline, /\bsolid\b/);
    assert.doesNotMatch(window.getComputedStyle(second).outline, /\bsolid\b/);
    assert.equal(window.document.querySelector('style'), null);
    assert.equal(standalone.hasAttribute('data-envim-pick-current'), false);
  } finally {
    window.close();
  }
});

// A shared tab on screen while the user picks an element, with the real code of its page.
async function pickingTab(t) {
  const { JSDOM } = require('jsdom');
  const { EventEmitter } = require('node:events');
  const { window } = new JSDOM('<button>Pick</button>');
  t.after(() => window.close());
  const button = window.document.querySelector('button');
  button.getBoundingClientRect = () => new window.DOMRect(10, 20, 80, 40);
  window.document.elementFromPoint = () => hit;
  const guest = Object.assign(createTab('about:blank'), {
    id: 7, ipc: new EventEmitter(), mainFrame: {}, isFocused: () => false, getZoomFactor: () => 1,
  });
  const page = {};
  const { outputText } = ts.transpileModule(readFileSync(path.resolve(__dirname, '../browser/preload/pick.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const ipcRenderer = { send: (name, ...args) => guest.ipc.emit(name, { senderFrame: guest.mainFrame }, ...args) };
  new Function('exports', 'document', 'Element', 'HTMLElement', 'require', 'requestAnimationFrame', 'cancelAnimationFrame', outputText)(
    page, window.document, window.Element, window.HTMLElement, name => events(name) ?? { ipcRenderer }, () => 1, () => {});

  let hit = button, answer = Promise.resolve();
  const handlers = new Map(), sent = [], outlines = [];
  const screen = { workspaceId: 'workspace', sessionId: 'session' };
  const { browserTabs: tabs } = loadModule('browser/main/tabs.ts', {
    electron: { nativeImage: {}, WebContentsView: class {
      webContents = guest;
      setBounds(bounds) { this.bounds = bounds; }
      getBounds() { return this.bounds; }
      setVisible() {}
      setBackgroundColor() {}
    } },
    'envim/shared/main/window': { AppWindow: { win: {
      isDestroyed: () => false, contentView: { children: [], addChildView() {} }, webContents: { getZoomFactor: () => 1, focus() {} },
    } } },
    'envim/shared/main/setting': { Setting: { get: () => undefined } },
    'envim/browser/main/page': { BrowserPage: class {} },
    'envim/browser/main/passwords': { watchPasswords() {} },
    'envim/browser/main/pageclient': { callPage: async (_, method, ...args) => {
      if (method !== 'pick') return;
      const picked = page.pick(...args);
      await answer;
      return picked;
    } },
    'envim/navigation/main/overlay': { CursorOverlay: { current: { pick: (_area, rects) => outlines.push(rects), hints() {} } } },
    'envim/browser/main/emulation': { emulatedViewport: () => null, onViewportChange() {} },
    'envim/shared/main/emit': { Emit: { on: (event, handler) => handlers.set(event, handler), send: (...args) => sent.push(args) } },
    'envim/shared/main/state': { appState: { current: () => screen, update() {} } },
  });
  const control = (...args) => handlers.get('browser:tab:control')(7, ...args);
  const point = { x: 20, y: 30 };
  await tabs.open('https://example.test/', false);
  tabs.assign(7, { workspaceId: 'workspace', sessionId: 'session', toggle() {} });
  const show = visible => handlers.get('browser:bounds:update')(visible ? { x: 0, y: 0, width: 800, height: 600 } : null, 7);
  show(true);
  control('cursor', point);
  control('picking', true);
  assert.deepEqual(outlines.at(-1).hover, { x: 10, y: 20, width: 80, height: 40 });
  return {
    show,
    tabs, button, outlines, screen,
    hit: element => { hit = element; }, body: window.document.body,
    hold: () => { let release; answer = new Promise(resolve => { release = resolve; }); return release; },
    confirm: () => control('cursor-click', point),
    picked: async () => { await new Promise(resolve => setImmediate(resolve)); return sent.filter(([name]) => name === 'browser:element:picked:7').map(([, ...args]) => args); },
  };
}

test('picking an element marks it and removes the outline, and no outline of a picked element is drawn', async t => {
  const h = await pickingTab(t);
  h.confirm();
  await h.picked();
  assert.ok(h.button.dataset.envimPicked);
  assert.equal(h.outlines.at(-1)?.hover ?? null, null);
  h.confirm();
  await h.picked();
  assert.ok(h.outlines.every(rects => !rects || Object.keys(rects).join() === 'hover'));
  assert.equal(h.outlines.filter(rects => rects?.hover).length, 1);
});

test('picking where no element is removes the outline and announces nothing', async t => {
  const h = await pickingTab(t);
  h.hit(h.body);
  h.confirm();
  assert.deepEqual(await h.picked(), []);
  assert.equal(h.outlines.at(-1)?.hover ?? null, null);
  assert.equal(h.button.dataset.envimPicked, undefined);
});

test('the outline does not come back with the tab, whether an element was picked or not', async t => {
  for (const confirmed of [true, false]) {
    const h = await pickingTab(t);
    if (confirmed) h.confirm();
    await h.picked();
    h.outlines.length = 0;
    h.show(false);
    h.show(true);
    await h.picked();
    assert.equal(h.outlines.some(rects => rects?.hover), false);
  }
});

test('a picked element is announced once, with its mark and the session that shares the tab', async t => {
  const h = await pickingTab(t);
  h.confirm();
  h.confirm();
  assert.deepEqual(await h.picked(), [[h.button.dataset.envimPicked, 'session']]);
});

test('nothing is announced when the tab changes hands before the page answers', async t => {
  const changes = {
    'another session shares the tab': h => h.tabs.assign(7, { workspaceId: 'workspace', sessionId: 'other', toggle() {} }),
    'the tab is no longer shared': h => h.tabs.assign(7, undefined),
    'another session is on screen': h => { h.screen.sessionId = 'other'; },
  };
  for (const [name, change] of Object.entries(changes)) {
    const h = await pickingTab(t);
    const release = h.hold();
    h.confirm();
    change(h);
    release();
    assert.deepEqual(await h.picked(), [], name);
    assert.ok(h.button.dataset.envimPicked, 'the page had marked the element');
  }
});

test('every browser tab belongs to a group and shared tabs move into the agent group', async () => {
  const handlers = new Map();
  let state = { workspaceId: 'workspace', workspaces: [], browser: { groups: [] } };
  const picks = [];
  const calls = [];
  let result = true;
  const events = [];
  const guests = [];
  const views = [];
  const nativeImage = { createFromDataURL: () => ({
    getSize: () => ({ width: 800, height: 600 }),
    resize(options) {
      assert.deepEqual(options, { width: 320 });
      return { toJPEG: () => Buffer.from('thumbnail') };
    },
  }) };
  const { browserTabs: tabs } = loadModule('browser/main/tabs.ts', {
    electron: { nativeImage, WebContentsView: class {
      constructor() {
        this.webContents = Object.assign(createTab('about:blank'), {
          id: guests.length + 7,
          ipc: new (require("node:events").EventEmitter)(),
          isFocused: () => false,
          getZoomLevel: () => 0,
          getZoomFactor: () => 1,
          executeJavaScriptInIsolatedWorld: async () => {},
          throttling: true,
          subscribed: false,
          setBackgroundThrottling(enabled) { this.throttling = enabled; },
          beginFrameSubscription() { this.subscribed = true; },
          endFrameSubscription() { this.subscribed = false; },
          loadURL(url) { return url.endsWith('/late') ? new Promise((_, reject) => { this.failLoad = reject; }) : Promise.resolve(void (this.url = url)); },
          close() { this.emit('destroyed'); },
        });
        guests.push(this.webContents);
        views.push(this);
      }
      setBounds(bounds) { this.bounds = bounds; }
      getBounds() { return this.bounds; }
      setVisible() {}
      setBackgroundColor() {}
    } },
    'envim/shared/main/window': { AppWindow: { win: {
      isDestroyed: () => false,
      contentView: { children: [], addChildView() {}, removeChildView() {} },
      webContents: { getZoomFactor: () => 1, focus() {} },
    } } },
    'envim/shared/main/setting': { Setting: { get: () => undefined } },
    'envim/browser/main/page': { BrowserPage: class {} },
    'envim/browser/main/passwords': { watchPasswords() {} },
    'envim/browser/main/pageclient': { callPage: async (_, method, point, token) => {
      calls.push(method);
      if (method === 'clickResult') {
        if (result instanceof Error) throw result;
        return result;
      }
      if (method === 'scrollSize') return 300;
      if (method === 'pick') picks.push({ point, token });
      return !!token;
    } },
    'envim/navigation/main/overlay': { CursorOverlay: { current: { pick() {}, hints() {} } } },
    'envim/browser/main/emulation': { emulatedViewport: () => null, onViewportChange() {} },
    'envim/shared/main/emit': { Emit: { on: (event, handler) => handlers.set(event, handler), send(event) { events.push(event); } } },
    'envim/shared/main/state': { appState: { get: () => state, current: () => ({ workspaceId: 'workspace', sessionId: 'session' }), update: recipe => { state = recipe(state); } } },
  });
  const groups = () => JSON.parse(JSON.stringify(state.browser.groups.map(({ tabs, sessionId, focus, active }) => ({ tabs: tabs.map(tab => tab.id), sessionId, focus, active }))));
  const owner = { workspaceId: 'workspace', sessionId: 'session', toggle() {} };

  // Each new tab gets its own group.
  await tabs.open('https://example.test/one', false);
  await tabs.open('https://example.test/two', false);
  assert.deepEqual(groups(), [{ tabs: [7], focus: 7 }, { tabs: [8] }]);

  // Sharing moves tabs into one agent group, which is created on demand.
  tabs.assign(7, owner);
  tabs.assign(8, owner);
  tabs.setActive(owner, 8);
  assert.deepEqual(groups(), [{ tabs: [7, 8], sessionId: 'session', focus: 7, active: 8 }]);
  assert.equal(guests[1].throttling, false);
  assert.equal(guests[1].subscribed, true);
  guests[1].debugger = {
    isAttached() { return this.attached; },
    attach() { this.attached = true; },
    detach() { this.attached = false; },
    async sendCommand() { throw new Error('No compositor frame'); },
  };
  guests[1].capturePage = async () => ({ isEmpty: () => false, toPNG: () => Buffer.from('fallback'), toJPEG: () => Buffer.from('fallback') });
  const bounds = { x: 0, y: 0, width: 800, height: 600 };
  const snapshot = handlers.get('browser:snapshot:take');
  const fallback = `data:image/jpeg;base64,${Buffer.from('fallback').toString('base64')}`;
  const png = fallback.replace('jpeg', 'png');
  assert.equal(await snapshot(8, bounds), png);
  assert.equal(await snapshot(8, bounds, 'thumbnail'), fallback);
  const cdpImage = Buffer.from('cdp-image').toString('base64');
  const captures = [];
  guests[1].debugger.sendCommand = async (method, options) => {
    captures.push([method, options]);
    return { data: cdpImage };
  };
  assert.equal(await snapshot(8, bounds), `data:image/png;base64,${cdpImage}`);
  assert.equal(await snapshot(8, bounds, 'thumbnail'), `data:image/jpeg;base64,${Buffer.from('thumbnail').toString('base64')}`);
  assert.deepEqual(captures, [
    ['Page.captureScreenshot', { format: 'png' }],
    ['Page.captureScreenshot', { format: 'jpeg', quality: 90 }],
  ]);

  const select = handlers.get('browser:tab:select');
  const updateBounds = handlers.get('browser:bounds:update');
  select('tab', 8);
  updateBounds(bounds, 8);

  // macOS can keep reporting a shared page as focused, which must not block normal mode.
  const reported = id => state.browser.groups.flatMap(group => group.tabs).find(tab => tab.id === id).focused;
  guests[1].isFocused = () => true;
  tabs.publish();
  assert.equal(reported(8), false);
  guests[1].isFocused = () => false;
  tabs.publish();

  // The shield always intercepts clicks, but picking requires picking to be on.
  const mouse = type => guests[2].emit('before-mouse-event', { preventDefault() {} }, { type, button: 'left', x: 23, y: 10 });
  const picking = enabled => handlers.get('browser:tab:control')(8, 'picking', enabled);
  mouse('mouseMove');
  mouse('mouseDown');
  assert.equal(events.at(-1), 'browser:focus:released:8');
  assert.equal(picks.length, 0);
  picking(true);
  mouse('mouseMove');
  assert.equal(picks.at(-1).point.x, 23);
  picking(false);
  assert.equal(picks.at(-1).point, null);
  mouse('mouseDown');
  assert.equal(picks.filter(pick => pick.token).length, 0);
  picking(true);
  mouse('mouseDown');
  mouse('mouseDown');
  await Promise.resolve();
  assert.equal(picks.filter(pick => pick.token).length, 1);
  assert.equal(events.filter(name => name === 'browser:element:picked:8').length, 1);
  picking(true);
  mouse('mouseDown');
  const group = tabs.tabs.get(8).group;
  group.owner = { ...owner, sessionId: 'other' };
  await Promise.resolve();
  picking(true);
  mouse('mouseDown');
  assert.equal(picks.filter(pick => pick.token).length, 2);
  assert.equal(events.filter(name => name === 'browser:element:picked:8').length, 1);
  group.owner = owner;

  const command = handlers.get('browser:tab:control');
  const point = { x: 48, y: 32, width: 8, height: 16 };
  const before = picks.length;
  guests[1].getZoomFactor = () => 2;
  command(8, 'cursor', point);
  command(8, 'cursor-click', point);
  assert.equal(picks.length, before);
  picking(true);
  assert.deepEqual(picks.at(-1).point, { x: 24, y: 16 });
  point.x += 8;
  command(8, 'cursor', point);
  assert.deepEqual(picks.at(-1).point, { x: 28, y: 16 });
  command(8, 'cursor-click', point);
  assert.ok(picks.at(-1).token);
  assert.deepEqual(picks.at(-1).point, { x: 28, y: 16 });
  command(8, 'cursor-click', point);
  await Promise.resolve();
  assert.equal(picks.length, before + 3);
  assert.equal(events.filter(name => name === 'browser:element:picked:8').length, 2);
  guests[1].getZoomFactor = () => 1;

  // Agent tabs get no input from the keyboard; an unshared tab does.
  select('tab', 8);
  const sent = [];
  guests[1].sendInputEvent = event => sent.push(event);
  guests[1].focus = () => sent.push('focus');
  picking(false);
  for (const args of [['cursor', point], ['cursor-click', point], ['scroll', { direction: 'j', point }],
    ['scroll-edge', { edge: 'top', point }], ['send-escape']]) await command(8, ...args);
  assert.deepEqual(sent, []);
  group.owner = undefined;
  calls.length = 0;
  assert.equal(await command(8, 'cursor-click', { x: 20, y: 10 }), true);
  assert.deepEqual(calls, ['armClick', 'clickResult']);
  assert.deepEqual(sent.map(event => event.type ?? event), ['mouseMove', 'mouseDown', 'mouseUp', 'focus']);
  assert.ok(sent.slice(0, 3).every(event => event.x === 20 && event.y === 10));
  for (const failure of [false, new Error('The page did not respond.')]) {
    result = failure;
    sent.length = 0;
    assert.equal(await command(8, 'cursor-click', { x: 20, y: 10 }), false);
    assert.equal(sent.includes('focus'), false);
  }
  // Enter leaves the keyboard in the page whatever it clicks, without asking the page.
  sent.length = 0;
  calls.length = 0;
  assert.equal(await command(8, 'cursor-click', { x: 20, y: 10, enter: true }), true);
  assert.deepEqual(calls, []);
  assert.deepEqual(sent.map(event => event.type ?? event), ['mouseMove', 'mouseDown', 'mouseUp', 'focus']);
  sent.length = 0;
  assert.equal(await command(8, 'cursor-click', { x: 900, y: 10, enter: true }), false);
  assert.deepEqual(sent, []);
  sent.length = 0;
  await command(8, 'scroll', { direction: 'd', point });
  assert.deepEqual([sent[0].type, sent[0].deltaY], ['mouseWheel', -150]);
  group.owner = owner;

  assert.equal(guests[1].subscribed, true);
  assert.equal(await snapshot(8, bounds), png);
  updateBounds(null);
  assert.equal(guests[1].subscribed, true);
  assert.equal(guests[1].throttling, false);
  tabs.setActive(owner);
  assert.equal(guests[1].subscribed, false);
  assert.equal(guests[1].throttling, true);
  tabs.setActive(owner, 8);
  select('tab', 7);

  const navigate = () => handlers.get('browser:tab:control')(7, 'navigate', 'https://example.test/manual');
  navigate();
  assert.equal(guests[0].getURL(), 'https://example.test/one');
  handlers.get('browser:tab:close')(7);
  assert.equal(state.browser.groups[0].tabs.length, 2);

  // Unsharing moves the tab into a new group of its own right after the agent group.
  tabs.assign(7, undefined);
  assert.deepEqual(groups(), [{ tabs: [8], sessionId: 'session', active: 8 }, { tabs: [7], focus: 7 }]);
  navigate();
  assert.equal(guests[0].getURL(), 'https://example.test/manual');

  // Groups reorder as a whole, and an emptied group disappears.
  handlers.get('browser:group:move')(state.browser.groups[1].id, state.browser.groups[0].id);
  assert.deepEqual(groups().map(group => group.tabs), [[7], [8]]);
  guests[1].close();
  assert.deepEqual(groups(), [{ tabs: [7], focus: 7 }]);

  // Closing a tab before it has loaded is told apart from a page that cannot be loaded.
  const failLoading = close => {
    const opening = tabs.open('https://example.test/late', false);
    const guest = guests.at(-1);
    if (close) { guest.isDestroyed = () => true; guest.close(); }
    guest.failLoad(new Error('ERR_FAILED'));
    return opening;
  };
  await assert.rejects(failLoading(true), { name: 'AbortError' });
  await assert.rejects(failLoading(false), { name: 'Error', message: 'ERR_FAILED' });
  assert.deepEqual(groups(), [{ tabs: [7], focus: 7 }]);
  views[0].webContents = undefined;
  guests[0].emit('blur');
  assert.deepEqual(state.browser.groups, []);
});

test('opens and shares tabs independently and aborts a pending open', async () => {
  const { EventEmitter } = require('node:events');
  const urls = new Map([[1, 'https://example.test/already-open'], [2, 'https://example.test/new'], [3, 'https://example.test/other']]);
  const guests = new Map(Array.from(urls.keys(), id => [id, Object.assign(new EventEmitter(), {
    id,
    getType: () => 'webview',
    getURL: () => urls.get(id),
    getTitle: () => 'Tab ' + id,
    isLoadingMainFrame: () => false,
    isDestroyed: () => false,
    async loadURL(url) { urls.set(id, url); }
  })]));
  const requests = [], revoked = [];
  const { SharedBrowser, statuses } = loadSharedBrowser(guests, url => new Promise(resolve => requests.push({ url, resolve })));
  const shared = new SharedBrowser('workspace', guest => revoked.push(guest.id));
  const list = () => shared.guests().map(guest => guest.id);
  const open = (url, signal = new AbortController().signal) => shared.open(url, signal);

  const first = open('https://example.test/new');
  const second = open('https://example.test/other');
  assert.deepEqual(list(), []);
  requests[0].resolve(guests.get(2));
  assert.equal(await first, guests.get(2));
  requests[1].resolve(guests.get(3));
  assert.equal(await second, guests.get(3));
  assert.deepEqual(list(), [2, 3]);

  for (const url of ['/relative', 'data:text/html,', 'https://']) {
    await assert.rejects(open(url), /absolute HTTP, HTTPS, file, or about URL/);
  }

  // A manually shared tab is added without unsharing the others.
  shared.share(1);
  assert.deepEqual(list(), [2, 3, 1]);
  assert.equal(shared.has(1), true);

  // Revoking one tab keeps the rest.
  shared.revoke(2);
  assert.deepEqual(list(), [3, 1]);
  const pending = open('https://example.test/pending');
  shared.revoke(3);
  shared.revoke(1);
  assert.deepEqual(list(), []);
  assert.deepEqual(revoked, [2, 3, 1]);
  assert.deepEqual(statuses, [[2, true], [3, true], [1, true], [2, false], [3, false], [1, false]]);

  requests[2].resolve(guests.get(2));
  assert.equal(await pending, guests.get(2));
  shared.revoke(2);

  const controller = new AbortController();
  const canceled = open('https://example.test/canceled', controller.signal);
  controller.abort();
  await assert.rejects(canceled, { name: 'AbortError' });
  requests[3].resolve(guests.get(2));
  await Promise.resolve();
  assert.deepEqual(list(), []);
});

test('show_mock waits for a newly opened tab before sharing', async () => {
  const { tabs, connect } = setup({ openLater: true });
  const show = connect();
  const result = await show('<p>Ready</p>');
  assert.equal(result.isError, undefined);
  assert.equal(tabs.length, 1);
});

test('a shared tab is unavailable outside HTTP(S), file and about pages and becomes available again on return', () => {
  const { EventEmitter } = require('node:events');
  const guest = Object.assign(new EventEmitter(), {
    id: 5, getType: () => 'webview', url: 'data:text/html,', getURL() { return this.url; }, isDestroyed: () => false,
  });
  const { SharedBrowser, statuses } = loadSharedBrowser(new Map([[guest.id, guest]]));
  const shared = new SharedBrowser('workspace');

  shared.share(guest.id);
  shared.share(guest.id);
  assert.deepEqual(shared.guests(), []);
  assert.equal(shared.has(guest.id), false);
  assert.deepEqual(statuses, [[5, true]]);

  // Opening an HTTP(S) page makes the shared tab available.
  guest.emit('did-start-navigation', { isMainFrame: true, url: 'https://other.test/' });
  guest.url = 'https://other.test/';
  guest.emit('did-navigate');
  assert.deepEqual(shared.guests(), [guest]);

  for (const url of ['file:///tmp/mock.html', 'about:blank']) {
    guest.url = url;
    guest.emit('did-navigate');
    assert.deepEqual(shared.guests(), [guest]);
  }

  guest.url = 'data:text/html,';
  guest.emit('did-navigate');
  assert.deepEqual(shared.guests(), []);
  assert.equal(shared.has(guest.id), false);

  guest.url = 'https://other.test/';
  guest.emit('did-navigate');
  assert.deepEqual(shared.guests(), [guest]);
  assert.equal(shared.has(guest.id), true);

  guest.url = 'data:text/html,';
  shared.revoke(guest.id);
  guest.url = 'https://other.test/';
  assert.deepEqual(shared.guests(), []);
  assert.deepEqual(statuses, [[5, true], [5, false]]);

  // Closing the scope closes its tabs instead of handing them back.
  shared.share(guest.id);
  guest.close = () => guest.emit('destroyed');
  shared.close();
  assert.deepEqual(shared.guests(), []);
  assert.deepEqual(statuses, [[5, true], [5, false], [5, true], [5, false]]);
});

test('a scope cannot revoke a tab shared with another scope', () => {
  const { EventEmitter } = require('node:events');
  const guest = Object.assign(new EventEmitter(), { id: 4, getURL: () => 'https://example.test/', isDestroyed: () => false });
  const { SharedBrowser, owners } = loadSharedBrowser(new Map([[guest.id, guest]]));
  const first = new SharedBrowser('first');
  const second = new SharedBrowser('second');

  first.share(guest.id);
  second.revoke(guest.id);
  assert.equal(owners.get(guest.id), 'first');
  assert.deepEqual(second.guests(), []);

  first.revoke(guest.id);
  second.share(guest.id);
  assert.equal(owners.get(guest.id), 'second');
  assert.deepEqual(first.guests(), []);
});

test('each session gets its own browser scope and the gateway serves its tools', async () => {
  const { Client, InMemoryTransport } = require('@modelcontextprotocol/client');
  const handlers = new Map();
  const overrides = {
    electron: { webContents: { fromId: () => undefined } },
    'envim/browser/main/tabs': { browserTabs: { owner: () => undefined } },
    'envim/shared/main/emit': { Emit: { on: (event, handler) => handlers.set(event, handler) }, WorkspaceEmit: class { on() {} share() {} } },
  };
  const cache = new Map();
  const { browserScopes: scopes } = loadModule('browser/main/tools/scopes.ts', overrides, cache);
  const { McpGateway } = loadModule('mcp/main/gateway.ts', {
    ...overrides,
    'envim/mcp/main/upstream': { McpUpstreamRegistry: class { get() { throw new Error('Unknown'); } } },
    'envim/mcp/main/appservice': { McpAppService: class {} },
  }, cache);

  const fresh = scopes.scope('workspace');
  assert.equal(fresh.sessionId, undefined);
  fresh.bind('one');
  assert.equal(scopes.scope('workspace', 'one'), fresh);
  const two = scopes.scope('workspace', 'two');
  assert.notEqual(two.id, fresh.id);
  assert.equal(two.sessionId, 'two');
  assert.notEqual(scopes.scope('other', 'one'), fresh);

  const gateway = new McpGateway({ id: 'workspace', emit: { share() {} } });
  assert.equal(gateway.serverFor(`browser/${fresh.id}`, 'https://example.com'), undefined);
  assert.equal(gateway.serverFor(`browser/${scopes.scope('other', 'one').id}`), undefined);
  assert.equal(gateway.serverFor('mcp/unknown'), undefined);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await gateway.serverFor(`browser/${fresh.id}`)().connect(serverTransport);
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(clientTransport);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name).sort(), [
    'browser_click', 'browser_console_messages', 'browser_drag', 'browser_drop', 'browser_emulate_media', 'browser_evaluate',
    'browser_file_upload', 'browser_fill_form',
    'browser_find', 'browser_generate_locator', 'browser_handle_dialog', 'browser_hide_highlight', 'browser_highlight',
    'browser_hover', 'browser_mouse_click_xy', 'browser_mouse_down',
    'browser_mouse_drag_xy', 'browser_mouse_move_xy', 'browser_mouse_up', 'browser_mouse_wheel', 'browser_navigate',
    'browser_navigate_back', 'browser_network_request', 'browser_network_requests', 'browser_network_state_set', 'browser_press_key', 'browser_route',
    'browser_route_list', 'browser_select_option', 'browser_snapshot', 'browser_start_recording', 'browser_start_tracing',
    'browser_start_video', 'browser_stop_recording', 'browser_stop_tracing', 'browser_stop_video',
    'browser_tabs', 'browser_take_screenshot', 'browser_type', 'browser_unroute',
    'browser_verify_element_visible', 'browser_verify_list_visible', 'browser_verify_text_visible', 'browser_verify_value',
    'browser_viewport', 'browser_wait_for', 'downloads', 'show_mock',
  ]);
  for (const tool of tools.filter(tool => tool.name.startsWith('browser_') && tool.name !== 'browser_viewport')) {
    assert.equal(Object.hasOwn(tool.inputSchema.properties, 'tab'), false);
  }
  assert.deepEqual(tools.find(tool => tool.name === 'browser_tabs').inputSchema.properties.action.enum, ['list', 'new', 'close', 'select']);
  await client.close();

  // Releasing a session drops only its scope; releasing the workspace drops the rest.
  scopes.release('workspace', 'one');
  assert.equal(scopes.tools(fresh.id), undefined);
  assert.equal(scopes.tools(two.id), two);
  scopes.release('workspace');
  assert.equal(scopes.tools(two.id), undefined);
  assert.equal(gateway.serverFor(`browser/${two.id}`), undefined);
  scopes.release('other');
});

test('the gateway answers a tool call and hands the result over with the scope of its caller', async () => {
  const { Client, InMemoryTransport } = require('@modelcontextprotocol/client');
  const shown = [];
  const results = { draw: { content: [], isError: true }, odd: { content: 'none' } };
  const upstream = { id: 'up', name: 'Server', client: {
    getServerCapabilities: () => ({ tools: {} }),
    callTool: async ({ name }) => { if (!results[name]) throw new Error('no such tool'); return results[name]; },
  } };
  const { McpGateway } = loadModule('mcp/main/gateway.ts', {
    'envim/browser/main/tools': {}, 'envim/browser/main/tools/scopes': {},
    'envim/mcp/main/upstream': { McpUpstreamRegistry: class { get(id) { if (id !== 'up') throw new Error('Unknown'); return upstream; } } },
    'envim/mcp/main/appservice': { McpAppService: class { constructor(_, client) { this.client = client; } async show(...args) { shown.push(args); } } },
  });
  const gateway = new McpGateway({ id: 'workspace', emit: { share() {} } });
  assert.equal(gateway.app.client('up'), upstream.client);

  const status = async url => {
    let answer;
    await gateway.onHttpRequest({ url, method: 'GET', headers: {} }, { writeHead: code => { answer = code; }, end() {} });
    return answer;
  };
  assert.equal(await status('/mcp/up/scope-1'), 400);
  assert.equal(await status('/mcp/unknown/scope-1'), 404);
  assert.equal(await status('/other/up'), 404);

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await gateway.serverFor('mcp/up/scope-1')().connect(serverTransport);
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(clientTransport);
  assert.equal((await client.callTool({ name: 'draw', arguments: { x: 1 } })).isError, true);
  await assert.rejects(client.callTool({ name: 'missing' }));
  await client.callTool({ name: 'odd' }).catch(() => {});
  assert.equal(shown.length, 1);
  const [from, scope, params, result] = shown[0];
  assert.equal(from, upstream);
  assert.equal(scope, 'scope-1');
  assert.deepEqual([params.name, params.arguments, result.isError], ['draw', { x: 1 }, true]);
  await client.close();
});

test('MCP servers get an address of the calling session', async () => {
  const servers = ['one', 'two', 'gone'].map(name => ({ type: 'http', name, url: `http://${name}.test/`, headers: [] }));
  const { McpServers } = loadModule('mcp/main/servers.ts', {
    'envim/shared/main/setting': { Setting: { get: () => ({ acp: { mcpServers: servers.map(server => ({ enabled: true, server })) } }) } },
    'envim/browser/main/tools': { BROWSER_TOOLS_SERVER_NAME: 'envim-browser' },
  });
  const workspace = { id: 'workspace', mcpGateway: {
    upstreams: { sync: async servers => new Map(servers.slice(0, 2).map((server, i) => [server, { id: `up${i}` }])) },
    app: { onUpstreamsChanged() {} }, start: async () => 'http://127.0.0.1:2',
  } };
  for (const scope of ['s1', 's2']) assert.deepEqual((await McpServers.servers(workspace, undefined, scope)).map(({ url }) => url),
    [`http://127.0.0.1:2/mcp/up0/${scope}`, `http://127.0.0.1:2/mcp/up1/${scope}`, 'http://gone.test/']);
});

test('MCP servers pass the browser tools through the gateway only when asked for', async () => {
  const { McpServers } = loadModule('mcp/main/servers.ts', {
    'envim/shared/main/setting': { Setting: { get: () => ({ acp: { mcpServers: [{ enabled: true, server: { name: 'stdio', command: 'tool', args: [], env: [] } }] } }) } },
    'envim/browser/main/tools': { BROWSER_TOOLS_SERVER_NAME: 'envim-browser' },
  });
  const synced = [];
  let started = 0;
  const workspace = {
    id: 'workspace',
    mcpGateway: {
      upstreams: { sync: async servers => { synced.push(servers); return new Map(servers.map((server, i) => [server, { id: `up${i}` }])); } },
      app: { onUpstreamsChanged() {} },
      start: async () => { started++; return 'http://127.0.0.1:2'; },
    },
  };
  const http = { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true } } };
  const stdio = [{ name: 'stdio', command: 'tool', args: [], env: [] }];

  assert.deepEqual(await McpServers.servers(workspace, http, 'one'), [
    ...stdio, { type: 'http', name: 'envim-browser', url: 'http://127.0.0.1:2/browser/one', headers: [] },
  ]);
  assert.deepEqual(await McpServers.servers(workspace, http, 'two'), [
    ...stdio, { type: 'http', name: 'envim-browser', url: 'http://127.0.0.1:2/browser/two', headers: [] },
  ]);
  assert.deepEqual(synced, [[], []]);

  assert.deepEqual(await McpServers.servers(workspace, { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: false } } }, 'one'), stdio);
  assert.deepEqual(await McpServers.servers(workspace, undefined, 'one'), stdio);
  assert.equal(started, 2);
});

test('each workspace hands over only its own recordings as Neovim files', async () => {
  const { service, create, files } = setup();
  const other = create('other');
  const agent = tools => {
    const handlers = {};
    tools.registerTools({ setRequestHandler: (name, handler) => { handlers[name] = handler; } });
    return name => handlers['tools/call']({ params: { name, arguments: {} } });
  };
  const directory = await mkdtemp(path.join(tmpdir(), 'envim-video-test-'));
  try {
    const bytes = Buffer.concat([Buffer.alloc(1024 * 1024, 42), Buffer.from('final bytes')]);
    const file = path.join(directory, 'recording.webm');
    await writeFile(file, bytes);
    const call = agent(service);
    await call('browser_start_video');
    FakePlaywrightWorkspace.last.videos.push(file);
    const otherCall = agent(other);
    await otherCall('browser_start_video');

    assert.equal((await otherCall('browser_stop_video')).content[0].text, 'No videos were recorded.');
    const { recordings: [recording] } = JSON.parse((await call('browser_stop_video')).content[0].text);
    assert.match(recording.path, /^\/remote\/downloads\/[\da-f-]+\/recording\.webm$/);
    assert.deepEqual(files[recording.path], bytes);
    await assert.rejects(readFile(file), { code: 'ENOENT' });
    assert.deepEqual(JSON.parse((await call('downloads')).content[0].text), [recording]);
  } finally {
    service.dispose();
    other.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

test('viewport reads, sets and resets the shared tab size', async () => {
  const { service, tabs, connect, listeners } = setup();
  const tab = Object.assign(createTab('http://localhost:3000'), {
    id: 0,
    size: { width: 900, height: 600 },
    enableDeviceEmulation({ viewSize }) { this.size = viewSize; },
    disableDeviceEmulation() { this.size = { width: 900, height: 600 }; },
    async executeJavaScriptInIsolatedWorld() { return { ok: true, value: this.size }; }
  });
  tabs.push(tab);
  const agent = connect();
  listeners['browser:share:toggle'](0, true);
  const viewport = args => agent.call('browser_viewport', args);
  const size = async args => {
    const result = await viewport(args);
    assert.equal(result.isError, undefined);
    const { width, height } = JSON.parse(result.content[0].text);
    return { width, height };
  };

  assert.deepEqual(await size(), { width: 900, height: 600 });
  assert.deepEqual(await size({ width: 390, height: 844 }), { width: 390, height: 844 });
  assert.equal((await viewport({ width: 400 })).isError, true);
  assert.deepEqual(await size(), { width: 390, height: 844 });
  assert.deepEqual(await size({ reset: true }), { width: 900, height: 600 });

  await size({ width: 390, height: 844 });
  listeners['browser:share:toggle'](0, false);
  assert.deepEqual(tab.size, { width: 390, height: 844 });
  assert.equal((await viewport({ width: 390, height: 844 })).isError, true);

  listeners['browser:share:toggle'](0, true);
  await size({ width: 390, height: 844 });
  const next = connect();
  assert.equal((await next.call('browser_viewport', {})).isError, undefined);
  assert.deepEqual(tab.size, { width: 390, height: 844 });
});

test('device presets apply metrics, touch and UA through a CDP session that survives navigation', async () => {
  const { tabs, connect, listeners } = setup();
  const device = {};
  const debuggerClient = Object.assign(new (require('node:events').EventEmitter)(), {
    attached: false,
    isAttached() { return this.attached; },
    attach() { this.attached = true; },
    detach() {
      this.attached = false;
      for (const key of Object.keys(device)) delete device[key];
      this.emit('detach');
    },
    async sendCommand(method, params) {
      assert.notEqual(method, 'Emulation.setEmitTouchEventsForMouse');
      if (method === 'Emulation.setDeviceMetricsOverride') device.metrics = params;
      if (method === 'Emulation.clearDeviceMetricsOverride') delete device.metrics;
      if (method === 'Emulation.setTouchEmulationEnabled') device.touch = params;
      if (method === 'Emulation.setUserAgentOverride') device.userAgent = params.userAgent;
    }
  });
  const tab = Object.assign(createTab('http://localhost:3000'), {
    id: 0,
    debugger: debuggerClient,
    async executeJavaScriptInIsolatedWorld() {
      const { width = 900, height = 600, deviceScaleFactor = 1 } = device.metrics ?? {};
      return { ok: true, value: { width, height, devicePixelRatio: deviceScaleFactor } };
    }
  });
  tabs.push(tab);
  const agent = connect();
  listeners['browser:share:toggle'](0, true);
  const viewport = async args => {
    const result = await agent.call('browser_viewport', args);
    assert.equal(result.isError, undefined);
    return JSON.parse(result.content[0].text);
  };

  const android = await viewport({ device: 'Pixel 8' });
  assert.deepEqual(android.emulation, { width: 412, height: 839, device: 'Pixel 8' });
  assert.equal(device.metrics.mobile, true);
  assert.equal(android.devicePixelRatio, 2.625);
  assert.deepEqual(device.touch, { enabled: true, maxTouchPoints: 5 });
  assert.equal(device.metrics.screenHeight, 915);
  assert.equal(device.userAgent, require("playwright-core").devices["Pixel 8"].userAgent);

  await tab.loadURL('http://localhost:3000/next');
  assert.equal((await viewport()).devicePixelRatio, 2.625);
  assert.equal(debuggerClient.isAttached(), true);

  const iphone = await viewport({ device: 'iPhone 14' });
  assert.equal(iphone.devicePixelRatio, 3);
  assert.match(device.userAgent, /iPhone/);

  const ipad = await viewport({ device: 'iPad Mini', width: 1024, height: 768 });
  assert.deepEqual(ipad.emulation, { width: 1024, height: 768, device: 'iPad Mini' });
  assert.match(device.userAgent, /iPad/);

  const laptop = await viewport({ device: 'Desktop Chrome HiDPI' });
  assert.equal(laptop.devicePixelRatio, 2);
  assert.equal(device.metrics.mobile, false);
  assert.equal(device.touch.enabled, false);
  assert.equal(device.userAgent, require("playwright-core").devices["Desktop Chrome HiDPI"].userAgent);

  assert.equal((await viewport({ reset: true })).emulation, null);
  assert.equal(device.metrics, undefined);
  assert.equal(debuggerClient.isAttached(), false);

  await viewport({ device: 'Pixel 8' });
  debuggerClient.detach();
  assert.equal((await viewport()).emulation, null);
});

test('Playwright transport exposes only its shared guest and closes on release', async () => {
  const { EventEmitter } = require('node:events');
  const sent = [];
  const debuggerClient = Object.assign(new EventEmitter(), {
    attached: false,
    attach() { this.attached = true; },
    detach() { this.attached = false; this.emit('detach'); },
    isAttached() { return this.attached; },
    async sendCommand(method, params, sessionId) {
      sent.push({ method, params, sessionId });
      if (method === 'Target.getTargetInfo') return { targetInfo: { targetId: 'shared', type: 'webview' } };
      return {};
    }
  });
  const page = { isClosed: () => true };
  const messages = [];
  let transport;
  const { PlaywrightWorkspace } = loadModule('browser/main/tools/playwright.ts', {
    'playwright-core': { chromium: {
      async connectOverCDP(connection, options) {
        transport = connection;
        assert.equal(options.noDefaults, true);
        const context = new EventEmitter();
        context.waitForEvent = event => require('node:events').once(context, event).then(([value]) => value);
        transport.onmessage = message => {
          messages.push(message);
          if (message.method === 'Target.attachedToTarget') context.emit('page', page);
        };
        return { contexts: () => [context] };
      }
    } }
  });
  let available = true;
  const guest = Object.assign(createTab('https://example.test/'), { id: 1, debugger: debuggerClient });
  const privateGuest = Object.assign(createTab('https://private.test/'), { id: 2 });
  const tab = new PlaywrightWorkspace(item => item === guest && available, async () => { throw Error('unexpected open'); });
  await tab.sync([guest, privateGuest]);
  assert.deepEqual(tab.guests, [guest]);
  const target = messages.find(message => message.method === 'Target.attachedToTarget').params;
  assert.equal(target.targetInfo.targetId, 'shared');
  assert.equal(target.targetInfo.type, 'page');

  debuggerClient.emit('message', {}, 'Page.javascriptDialogOpening', {});
  transport.send({ id: 2, method: 'Target.getTargets' });
  transport.send({ id: 3, method: 'Runtime.enable', sessionId: target.sessionId });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(messages.some(message => message.method === 'Page.javascriptDialogOpening'), false);
  assert.ok(messages.find(message => message.id === 2).error);
  assert.equal(sent.some(command => command.method === 'Target.getTargets'), false);
  assert.equal(sent.find(command => command.method === 'Runtime.enable').sessionId, undefined);

  let closed = 0;
  guest.close = () => { closed++; };
  transport.send({ id: 5, method: 'Target.closeTarget', params: { targetId: 'other' } });
  transport.send({ id: 6, method: 'Target.closeTarget', params: { targetId: 'shared' } });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(messages.find(message => message.id === 5).error);
  assert.deepEqual(messages.find(message => message.id === 6).result, { success: true });
  assert.equal(closed, 1);

  available = false;
  transport.send({ id: 4, method: 'Runtime.disable', sessionId: target.sessionId });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(messages.find(message => message.id === 4).error);
  assert.equal(sent.some(command => command.method === 'Runtime.disable'), false);
  tab.close();
  assert.equal(debuggerClient.isAttached(), false);
});

test('browser_tabs selects the shared tab for official operations', async () => {
  const { tabs, listeners, connect, owners } = setup();
  for (const path of ['one', 'two', 'private', 'four']) {
    const guest = Object.assign(createTab(`https://example.test/${path}`), { id: tabs.length });
    tabs.push(guest);
    if (path === 'private') owners.set(guest.id, 'other-workspace');
  }
  const { call } = connect();
  const share = (tab, value) => listeners['browser:share:toggle'](tab, value);
  for (const tab of [0, 1, 3]) share(tab, true);
  const list = async () => (await call('browser_tabs', { action: 'list' })).content;
  const snapshot = async () => (await call('browser_snapshot')).content[0].text;
  assert.equal((await list())[1].text, 'Envim tab IDs by index: 0: 0, 1: 1, 2: 3');
  assert.doesNotMatch((await list())[0].text, /private/);
  assert.equal(await snapshot(), 'https://example.test/one');

  assert.equal((await call('browser_tabs', { action: 'select', index: 2 })).isError, undefined);
  assert.equal(await snapshot(), 'https://example.test/four');
  assert.equal((await call('browser_snapshot', { tab: 2 })).isError, true);
  assert.equal((await call('browser_tabs', { action: 'select', index: 3 })).isError, true);

  share(0, false);
  assert.match((await list())[0].text, /1: \(current\).*four/);
  assert.equal(await snapshot(), 'https://example.test/four');
  const next = connect();
  assert.equal((await next.call('browser_snapshot')).content[0].text, 'https://example.test/four');
  share(3, false);
  assert.equal(await snapshot(), 'https://example.test/two');
});

test('browser_snapshot saves the tree to a file on the Neovim side', async () => {
  const { service, connect, files } = setup();
  const { call } = connect();
  await call('browser_tabs', { action: 'new', url: 'https://example.test/' });
  const workspace = await service.playwright(new AbortController().signal);
  workspace.callTool = async (name, args) => {
    assert.equal(name, 'browser_snapshot');
    assert.deepEqual(args, { depth: 4 });
    const text = ['### Page', '- Page Title: Catalog', '### Snapshot', '```yaml', '- list "Products" [ref=e1]:', '  - link "$&" [ref=e2]', '```', '### Events', '- New console entries: console.log'].join('\n');
    return { content: [{ type: 'text', text }, { type: 'image', data: '', mimeType: 'image/png' }] };
  };
  const result = await call('browser_snapshot', { depth: 4 });
  const [snapshot] = Object.keys(files);
  assert.match(snapshot, /^\/remote\/downloads\/[\da-f-]+\.yml$/);
  assert.equal(result.content[0].text, ['### Page', '- Page Title: Catalog', '### Snapshot',
    `- Saved 2 lines to ${snapshot}. Read or search the file for refs.`, '### Events', '- New console entries: console.log'].join('\n'));
  assert.equal(result.content[1].type, 'image');
  assert.deepEqual(files, { [snapshot]: ['- list "Products" [ref=e1]:', '  - link "$&" [ref=e2]'] });
  await call('browser_snapshot', { depth: 4 });
  assert.equal(Object.keys(files).length, 2);
});

test('console entries are copied to a log file on the Neovim side', async () => {
  const { service, connect, files } = setup();
  const { call } = connect();
  await call('browser_tabs', { action: 'new', url: 'https://example.test/' });
  const directory = await mkdtemp(path.join(tmpdir(), 'envim-console-'));
  let source = path.join(directory, 'console.log');
  const workspace = await service.playwright(new AbortController().signal);
  let range;
  workspace.callTool = async () => ({ content: [{ type: 'text', text: `### Result\nDone\n### Events\n- New console entries: ${source}${range}` }] });
  try {
    await writeFile(source, 'one\ntwo\n');
    range = '#L1-L2';
    const first = await call('browser_wait_for', { time: 1 });
    const [log] = Object.keys(files);
    assert.match(log, /^\/remote\/downloads\/[\da-f-]+\.log$/);
    assert.equal(first.content[0].text, `### Result\nDone\n### Events\n- New console entries: ${log}#L1-L2`);
    await writeFile(source, 'one\ntwo\nthree\nfour $&\n');
    range = '#L4';
    assert.ok((await call('browser_snapshot')).content[0].text.endsWith(`${log}#L4`));
    assert.deepEqual(files, { [log]: ['one', 'two', 'three', 'four $&'] });
    source = path.join(directory, 'other.log');
    await writeFile(source, 'other\n');
    range = '#L1';
    await call('browser_snapshot');
    assert.deepEqual(Object.values(files), [['one', 'two', 'three', 'four $&'], ['other']]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('browser calls clear active after settling when the operation fails', async t => {
  const { service, connect, listeners, tabs } = setup();
  tabs.push(Object.assign(createTab('https://example.test'), { id: 0 }));
  listeners['browser:share:toggle'](0, true);
  const { call } = connect();
  await call('browser_tabs', { action: 'list' });
  FakePlaywrightWorkspace.last.callTool = async () => {
    assert.equal(service.activeTab, 0);
    throw new Error('operation failed');
  };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const result = await call('browser_find', {});
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /operation failed/);
  assert.equal(service.activeTab, 0);
  t.mock.timers.tick(3000);
  assert.equal(service.activeTab, undefined);
});

test('browser_find limits omitted match counts and preserves explicit counts', async () => {
  const { call } = setup().connect();
  await call('browser_tabs', { action: 'new', url: 'https://example.test/' });
  assert.equal((await call('browser_find', { text: 'match' })).content[0].text, '3');
  assert.equal((await call('browser_find', { text: 'match', maxResults: 20 })).content[0].text, '20');
});

test('browser_tabs new opens and selects a shared HTTP tab', async () => {
  const { connect } = setup();
  const { call } = connect();
  const open = url => call('browser_tabs', { action: 'new', url });
  assert.equal((await open('file:///tmp/example')).isError, true);
  for (const url of ['https://example.test/first', 'https://example.test/second']) {
    const result = await open(url);
    assert.equal(result.isError, undefined, result.content[0].text);
    assert.ok(result.content[0].text.split('\n').some(line => line.includes('(current)') && line.includes(url)));
  }
});

test('download directories are scoped and preserve filenames without collisions', async t => {
  const { service, create, files, neovim } = setup();
  const dir = await mkdtemp(path.join(tmpdir(), 'envim-download-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let count = 0;
  neovim.envim_tempdir = () => `/root/${++count}`;
  assert.deepEqual(await Promise.all([service.sessionDirectory(), service.sessionDirectory()]), ['/root/1', '/root/1']);
  assert.equal(await create('other').sessionDirectory(), '/root/2');
  const paths = new Set();
  const source = path.join(dir, 'source');
  for (const name of ['a\\b', 'a:b?. ', '...', 'file', 'file']) {
    await writeFile(source, 'data');
    const saved = await service.neovimFile(source, name);
    assert.match(saved, /^\/root\/1\/[\da-f-]+\//);
    assert.equal(path.posix.basename(saved), name);
    assert.equal(path.posix.normalize(saved), saved);
    assert.equal(saved.includes('\x00'), false);
    assert.equal(paths.has(saved), false);
    paths.add(saved);
    assert.equal(files[saved].toString(), 'data');
  }
  neovim.envim_tempdir = () => { throw new Error('unavailable'); };
  const retry = create('retry');
  await writeFile(source, 'test');
  await assert.rejects(retry.neovimFile(source, 'file'), /unavailable/);
  neovim.envim_tempdir = () => '';
  await assert.rejects(retry.neovimFile(source, 'file'), /temporary directory/);
  neovim.envim_tempdir = () => '/remote/retry';
  const saved = await retry.neovimFile(source, 'file');
  assert.match(saved, /^\/remote\/retry\/[\da-f-]+\/file$/);
  assert.equal(files[saved].toString(), 'test');
});

test('shared downloads above 10 MiB wait for transfer regardless of advertised size', async t => {
  const { EventEmitter } = require('node:events');
  const { Downloads } = loadModule('browser/main/tools/downloads.ts');
  const session = new EventEmitter();
  const guest = { id: 1, isDestroyed: () => false };
  const size = 10 * 1024 * 1024 + 1;
  for (const total of [size, 0]) {
    const transfer = Promise.withResolvers();
    const downloads = new Downloads(() => {}, id => id === guest.id, () => transfer.promise);
    t.after(() => downloads.dispose());
    downloads.watch(session);
    const item = Object.assign(new EventEmitter(), {
      getTotalBytes: () => total, getReceivedBytes: () => size,
      getFilename: () => total ? '../large.zip' : '', getMimeType: () => 'application/zip', getURL: () => '',
      setSavePath() {}, cancel: () => assert.fail('unexpected cancellation'),
    });
    const result = await downloads.capture(guest, async () => {
      session.emit('will-download', {}, item, guest);
      item.emit('updated');
      item.emit('done', {}, 'completed');
      assert.equal(downloads.list()[0].state, 'downloading');
      transfer.resolve('/nvim/large.zip');
    });
    assert.ifError(result.error);
    assert.equal(result.downloads[0].state, 'completed');
    assert.equal(result.downloads[0].size, size);
    assert.equal(result.downloads[0].filename, total ? 'large.zip' : 'download');
    assert.equal(result.downloads[0].path, '/nvim/large.zip');
    downloads.dispose();
  }
});

test('failed browser transfers are interrupted without exposing a path', async t => {
  const { EventEmitter } = require('node:events');
  const { Downloads } = loadModule('browser/main/tools/downloads.ts');
  const session = new EventEmitter();
  const guest = { id: 1, isDestroyed: () => false };
  const downloads = new Downloads(() => {}, () => true, async () => { throw new Error('No space left'); });
  t.after(() => downloads.dispose());
  downloads.watch(session);
  const item = Object.assign(new EventEmitter(), {
    getTotalBytes: () => 123, getReceivedBytes: () => 123, getFilename: () => 'file.txt',
    getMimeType: () => 'text/plain', getURL: () => '', setSavePath() {},
  });
  const result = await downloads.capture(guest, async () => {
    session.emit('will-download', {}, item, guest);
    item.emit('done', {}, 'completed');
  });
  assert.ifError(result.error);
  assert.equal(result.downloads[0].state, 'interrupted');
  assert.equal(result.downloads[0].error, 'No space left');
  assert.equal(result.downloads[0].path, undefined);
  assert.deepEqual(downloads.list(), result.downloads);
});

test('mock uses the directory passed to ACP', async () => {
  const { sessionDirectories } = loadModule('acp/main/adapter.ts');
  const { service, connect } = setup();
  const agentCapabilities = { mcpCapabilities: { http: true }, sessionCapabilities: { additionalDirectories: {} } };
  const host = { getState: () => ({ initialize: { agentCapabilities } }) };
  const { additionalDirectories: [root] } = await sessionDirectories(host, service);
  const result = await connect()('<p>mock</p>');
  assert.equal(JSON.parse(result.content[0].text).source, root + '/mock.html');
});
