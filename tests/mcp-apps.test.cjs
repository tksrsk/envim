const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { project } = require('./fixtures/load.cjs');

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };
const done = text => ({ content: [{ type: 'text', text }] });

// A workspace whose session `s1` is on screen and calls through the scope `one`. `log` is what the pages are told.
function setup() {
  const pages = [], bridges = [], opened = [], log = [], notified = [], prompts = [], selected = [];
  const nativeTheme = Object.assign(new EventEmitter(), { shouldUseDarkColors: true });
  const h = { pages, bridges, opened, log, notified, prompts, selected, nativeTheme, answer: true, current: { workspaceId: 'w1', sessionId: 's1' },
    scopes: { one: { sessionId: 's1' }, two: { sessionId: 's2' }, new: {} } };

  function createPage(url) {
    const page = Object.assign(new EventEmitter(), {
      id: pages.length + 1, ipc: new EventEmitter(), mainFrame: { url }, closed: false, loading: false, reloads: 0,
      isDestroyed: () => page.closed, isLoadingMainFrame: () => page.loading,
      close() { page.closed = true; page.emit('destroyed'); },
      reload() { page.reloads++; page.visit(url); },
      visit(to) { page.mainFrame = { url: to }; page.emit('did-navigate'); page.emit('did-finish-load'); },
      receive(message, senderFrame = page.mainFrame) { page.ipc.emit('browser:app:messaged', { senderFrame }, message); },
    });
    pages.push(page);
    return page;
  }
  h.open = async url => createPage(url);
  h.call = async () => {};

  class AppBridge {
    received = [];
    closed = false;
    constructor(client, info, capabilities, { hostContext }) { Object.assign(this, { client, info, capabilities, hostContext }); bridges.push(this); }
    async connect(transport) { this.transport = transport; transport.onmessage = message => this.received.push(message); }
    async close() { this.closed = true; this.transport = undefined; }
    send(...message) { return this.transport.send(message); }
    setHostContext(context) { this.hostContext = context; void this.send('context', context.theme); }
    sendToolInput(params) { return this.send('input', params.arguments); }
    sendToolResult(result) { return this.send('result', result.content[0].text); }
    sendToolListChanged() { return this.send('tools'); }
    sendResourceListChanged() { return this.send('resources'); }
  }
  const load = project({ mocks: {
    electron: { nativeTheme },
    '@modelcontextprotocol/ext-apps/app-bridge': { AppBridge },
    'browser/main/tabs': { browserTabs: { open: (url, reveal) => { opened.push([url, reveal]); return h.open(url); } } },
    'browser/main/pageclient': { callPage: (page, method, ...args) => {
      log.push([page.id, method === 'showApp' ? 'show' : 'post', ...method === 'showApp' ? args : args[0]]);
      return h.call(page, method, ...args);
    } },
    'browser/main/tools/scopes': { browserScopes: { tools: id => h.scopes[id] } },
    'shared/main/state': { appState: { current: () => h.current } },
    'shared/main/emit': { Emit: { send: (...args) => notified.push(args), share: async (...args) => { selected.push(args); } } },
  }, real: ['crypto', '@modelcontextprotocol/core'] });

  const clients = {};
  const upstream = id => ({ id, name: `Server ${id}`, client: clients[id] ??= {
    listTools: async () => ({ tools: [{ name: 'draw', _meta: { ui: { resourceUri: 'ui://draw' } } }, { name: 'paint', _meta: { ui: { resourceUri: 'ui://draw' } } },
      { name: 'chart', _meta: { ui: { resourceUri: 'ui://chart' } } }, { name: 'plain' }] }),
    readResource: async ({ uri }) => ({ contents: [{ uri, mimeType: 'text/html;profile=mcp-app', text: `<p>${uri}` }] }),
    callTool: async params => ['called', params],
    listResources: async params => ['resources', params],
    listResourceTemplates: async params => ['templates', params],
  } });
  const share = async (...args) => { prompts.push(args); return h.answer; };
  const app = new (load('mcp/main/appservice').McpAppService)({ id: 'w1', emit: { share } }, id => {
    if (!clients[id]) throw new Error('Unknown MCP upstream');
    return clients[id];
  });
  return Object.assign(h, {
    app, clients, upstream,
    async show(text, { name = 'draw', scope = 'one', server = 'up', args = { text }, result = done(text) } = {}) {
      await app.show(upstream(server), scope, { name, ...args && { arguments: args } }, result);
      await flush();
    },
    // The app has started and says so.
    async initialize() { bridges.at(-1).oninitialized(); await flush(); },
    told: () => log.splice(0),
    failures: () => notified.map(([event, workspace, { name, kind, detail }]) => [event, workspace, name, kind, detail]),
  });
}
const failure = detail => ['app:notification:added', 'w1', 'MCP App', 'error', detail];

test('an app opens in a tab when its tool has a result, also a failed one, and other tools open nothing', async () => {
  const h = setup();
  await h.show('one', { name: 'plain' });
  assert.deepEqual(h.opened, []);
  await h.show('one', { result: { ...done('one'), isError: true } });
  await h.show('two', { name: 'chart' });
  assert.deepEqual(h.opened.map(([, reveal]) => reveal), [true, true]);
  for (const [url] of h.opened) assert.match(url, /^about:blank#[0-9a-f-]{36}$/);
  assert.notEqual(h.opened[0][0], h.opened[1][0]);
  assert.deepEqual(h.told(), [[1, 'show', 'Server up / draw', '<p>ui://draw'], [2, 'show', 'Server up / chart', '<p>ui://chart']]);
  assert.deepEqual(h.notified, []);
});

test('only an app of the session on screen comes to the front', async () => {
  const h = setup();
  await h.show('one', { scope: 'two' });
  await h.show('one', { scope: 'unknown' });
  await h.show('one', { scope: 'new' });
  h.current = { workspaceId: 'w2', sessionId: 's1' };
  await h.show('one');
  assert.deepEqual(h.opened.map(([, reveal]) => reveal), [false, false, false, false]);
  await h.show('two');
  assert.deepEqual(h.selected, []);
  h.current = { workspaceId: 'w1', sessionId: 's1' };
  await h.show('three');
  assert.deepEqual(h.selected, [['browser:tab:select', 'tab', 4, true]]);
});

test('the same app keeps its tab, but not for another caller, another server or after the tab went elsewhere', async () => {
  const h = setup();
  await Promise.all([h.show('one'), h.show('two', { name: 'paint' })]);
  assert.equal(h.pages.length, 1);
  await h.initialize();
  assert.deepEqual(h.told(), [[1, 'show', 'Server up / draw', '<p>ui://draw'], [1, 'show', 'Server up / paint', '<p>ui://draw'],
    [1, 'post', 'input', { text: 'two' }], [1, 'post', 'result', 'two']]);

  await h.show('three', { scope: 'two' });
  await h.show('four', { server: 'other' });
  await h.show('five', { scope: 'new' });
  await h.show('six', { scope: 'unknown' });
  assert.equal(h.pages.length, 5);
  h.pages[0].visit('https://example.com/');
  await h.show('seven');
  assert.equal(h.pages.length, 6);

  // Both tabs show the app now. The one that was used last is used again.
  h.pages[0].visit(h.opened[0][0]);
  h.told();
  await h.show('eight');
  assert.deepEqual(h.told().map(([id]) => id), [6]);
  assert.equal(h.pages.length, 6);
});

test('an older call that is ready late does not replace a newer one', async () => {
  const h = setup();
  const { client } = h.upstream('up');
  const { readResource } = client;
  let release;
  client.readResource = async params => { client.readResource = readResource; await new Promise(resolve => { release = resolve; }); return readResource(params); };
  const old = h.show('old');
  await flush();
  await h.show('new');
  await h.initialize();
  h.told();
  release();
  await old;
  assert.equal(h.pages.length, 1);
  assert.deepEqual(h.told(), []);
  assert.deepEqual(h.notified, []);
});

test('an app gets its input and then its result once it has started, and the latest ones after a reload', async () => {
  const h = setup();
  await h.show('one');
  await h.show('two', { args: null });
  h.told();
  await h.initialize();
  assert.deepEqual(h.told(), [[1, 'post', 'input', {}], [1, 'post', 'result', 'two']]);
  await h.show('three');
  assert.deepEqual(h.told(), [[1, 'show', 'Server up / draw', '<p>ui://draw'], [1, 'post', 'input', { text: 'three' }], [1, 'post', 'result', 'three']]);

  const back = () => { h.pages[0].visit('https://example.com/'); h.pages[0].visit(h.opened[0][0]); };
  for (const load of [() => h.pages[0].reload(), back]) {
    const previous = h.bridges.at(-1);
    load();
    assert.equal(previous.closed, true);
    assert.deepEqual(h.told(), [[1, 'show', 'Server up / draw', '<p>ui://draw']]);
    await h.initialize();
    assert.deepEqual(h.told(), [[1, 'post', 'input', { text: 'three' }], [1, 'post', 'result', 'three']]);
  }
  assert.deepEqual(h.bridges.map(({ closed }) => closed), [true, true, false]);
});

test('an app asks its own server, over the connection of that moment', async () => {
  const h = setup();
  await h.show('one', { server: 'other' });
  await h.show('one');
  const bridge = h.bridges.at(-1);
  assert.equal(bridge.client, null);
  assert.deepEqual(await bridge.oncalltool({ name: 'draw' }), ['called', { name: 'draw' }]);
  assert.deepEqual(await bridge.onlistresources({}), ['resources', {}]);
  assert.deepEqual(await bridge.onlistresourcetemplates({}), ['templates', {}]);
  assert.equal((await bridge.onreadresource({ uri: 'ui://draw' })).contents[0].text, '<p>ui://draw');
  h.clients.up = { callTool: async () => 'replaced' };
  assert.equal(await bridge.oncalltool({ name: 'draw' }), 'replaced');
  delete h.clients.up;
  await assert.rejects(async () => bridge.oncalltool({ name: 'draw' }), /Unknown MCP upstream/);
});

test('changes of a server reach only its started apps, and a change of the theme reaches every app', async () => {
  const h = setup();
  await h.show('one', { server: 'other' });
  await h.initialize();
  await h.show('one', { name: 'chart' });
  await h.show('one');
  await h.initialize();
  assert.deepEqual(h.bridges[0].hostContext, { theme: 'dark', displayMode: 'fullscreen', platform: 'desktop' });
  h.told();
  h.app.onToolsChanged('up');
  h.app.onResourcesChanged('up');
  assert.deepEqual(h.told(), [[3, 'post', 'tools'], [3, 'post', 'resources']]);

  h.nativeTheme.shouldUseDarkColors = false;
  h.nativeTheme.emit('updated');
  assert.deepEqual(h.bridges.map(({ hostContext }) => hostContext.theme), ['light', 'light', 'light']);
  assert.deepEqual(h.told(), [1, 2, 3].map(id => [id, 'post', 'context', 'light']));
});

test('a message goes to the session that called the tool, and the app is told when it was not sent', async () => {
  const h = setup();
  const message = (...content) => h.bridges.at(-1).onmessage({ role: 'user', content });
  const text = text => ({ type: 'text', text });
  await h.show('one', { scope: 'two' });
  assert.deepEqual(await message(text('one'), { type: 'image' }, text('two')), {});
  assert.deepEqual(h.prompts.map(args => args.slice(0, 3)), [['acp:prompt:send', 's2', 'one\ntwo']]);
  assert.deepEqual(await message({ type: 'image' }), {});
  assert.deepEqual(await message(text('')), {});
  assert.equal(h.prompts.length, 1);

  for (const answer of [false, undefined]) {
    h.answer = answer;
    assert.deepEqual(await message(text('one')), { isError: true });
  }
  assert.equal(h.prompts.length, 3);
  assert.equal(h.pages[0].closed, false);

  h.answer = true;
  await h.show('one', { scope: 'unknown' });
  assert.deepEqual(await message(text('one')), { isError: true });
  assert.equal(h.prompts.length, 3);
});

test('only what the main frame sends while it shows the app is heard', async () => {
  const h = setup();
  await h.show('one');
  const [page] = h.pages, [bridge] = h.bridges;
  const request = id => ({ jsonrpc: '2.0', id, method: 'ping' });
  page.receive(request(1));
  page.receive(request(2), { url: page.mainFrame.url });
  page.receive({ id: 3 });
  assert.deepEqual(bridge.received, [request(1)]);

  // The error page of a failed navigation has the address that failed.
  page.mainFrame = { url: 'https://example.com/' };
  page.receive(request(4));
  assert.deepEqual(bridge.received, [request(1)]);
  assert.equal(bridge.closed, false);
  page.emit('did-fail-load');
  assert.equal(bridge.closed, true);
  page.visit('about:blank');
  page.receive(request(5));
  assert.equal(h.bridges.length, 1);
  assert.equal(page.closed, false);
});

test('the frame of the app cannot go to another page, and every other navigation is left alone', async () => {
  const h = setup();
  await h.show('one');
  const [page] = h.pages;
  const child = parent => ({ parent });
  const stopped = (url, frame, isMainFrame = false) => {
    let prevented = false;
    page.emit('will-frame-navigate', { url, frame, isMainFrame, preventDefault: () => { prevented = true; } });
    return prevented;
  };
  const app = child(page.mainFrame);
  assert.equal(stopped('https://example.com/', app), true);
  assert.equal(stopped('https://example.com/', null), true);

  assert.equal(stopped('about:srcdoc', app), false);
  assert.equal(stopped('https://example.com/', child(app)), false);
  assert.equal(stopped('https://example.com/', page.mainFrame, true), false);
  page.visit('https://example.com/');
  assert.equal(stopped('https://example.org/', child(page.mainFrame)), false);
  assert.deepEqual(h.notified, []);
});

test('a navigation that does not replace the page leaves the app connected', async () => {
  const h = setup();
  await h.show('one');
  h.pages[0].emit('did-fail-load');
  h.pages[0].loading = true;
  h.call = async () => { throw new Error('The page changed before it responded.'); };
  await h.initialize();
  h.pages[0].loading = false;
  assert.equal(h.bridges[0].closed, false);
  assert.deepEqual(h.told().slice(1), [[1, 'post', 'input', { text: 'one' }], [1, 'post', 'result', 'one']]);
  assert.deepEqual(h.notified, []);
});

test('nothing is left of a closed tab, and a closed workspace closes its tabs', async () => {
  const h = setup();
  await h.show('one');
  await h.initialize();
  h.pages[0].close();
  assert.equal(h.bridges[0].closed, true);
  assert.equal(h.nativeTheme.listenerCount('updated'), 0);
  h.told();
  h.app.onToolsChanged('up');
  assert.deepEqual(h.told(), []);

  await h.show('two');
  await h.show('two', { name: 'chart' });
  h.pages[1].visit('https://example.com/');
  h.app.dispose();
  assert.deepEqual(h.pages.map(({ closed }) => closed), [true, true, true]);
  assert.equal(h.nativeTheme.listenerCount('updated'), 0);
  await h.show('three');
  assert.equal(h.pages.length, 3);
});

test('a failure is announced once, and the next use shows the app again', async () => {
  const h = setup();
  const { client } = h.upstream('up');
  const { readResource } = client;
  client.readResource = async () => { throw new Error('unreadable'); };
  await h.show('one');
  client.readResource = readResource;
  const { open } = h;
  h.open = async () => { throw new Error('no window'); };
  await h.show('one');
  assert.deepEqual(h.failures(), [failure('unreadable'), failure('no window')]);
  assert.equal(h.pages.length, 0);

  h.open = open;
  h.notified.length = 0;
  await h.show('one');
  h.call = async () => { throw new Error('The page did not respond.'); };
  await h.initialize();
  assert.deepEqual(h.failures(), [failure('The page did not respond.')]);
  h.call = async () => {};
  h.told();
  await h.show('two');
  assert.equal(h.pages.length, 1);
  assert.equal(h.pages[0].reloads, 1);
  await h.initialize();
  assert.deepEqual(h.told(), [[1, 'show', 'Server up / draw', '<p>ui://draw'], [1, 'post', 'input', { text: 'two' }], [1, 'post', 'result', 'two']]);
  assert.equal(h.notified.length, 1);
});

test('closing the tab or the workspace while the app gets ready is no failure', async () => {
  const h = setup();
  const { open } = h;
  h.open = async () => { throw new DOMException('The tab was closed.', 'AbortError'); };
  await h.show('one');

  h.open = open;
  let fail;
  h.call = () => new Promise((_, reject) => { fail = reject; });
  await h.show('one');
  h.pages[0].close();
  fail(new Error('The page is closed.'));
  await flush();

  h.open = async url => { const page = await open(url); h.app.dispose(); return page; };
  await h.show('one');
  assert.equal(h.pages[1].closed, true);
  assert.equal(h.bridges.length, 1);
  assert.deepEqual(h.notified, []);
});
