const assert = require('node:assert/strict');
const { test } = require('node:test');
const { project } = require('./fixtures/load.cjs');

const mime = 'text/html;profile=mcp-app';

function setup() {
  const clients = [];
  let fail = false;
  class Client {
    handlers = {};
    closed = 0;
    alive = true;
    constructor() { clients.push(this); }
    setNotificationHandler(name, handler) { this.handlers[name] = handler; }
    async connect(transport) { if (fail) throw new Error('refused'); this.transport = transport; }
    async close() { this.closed++; }
    async ping() { if (!this.alive) throw new Error('gone'); }
    async listTools() {
      this.listed = (this.listed ?? 0) + 1;
      return { tools: [{ name: 'draw', _meta: { ui: { resourceUri: 'ui://draw' } } }, { name: 'plain' }, { name: 'web', _meta: { ui: { resourceUri: 'https://draw' } } }] };
    }
    async readResource({ uri }) { return { contents: [{ uri, mimeType: 'text/html', text: 'wrong' }, { uri, mimeType: mime, blob: Buffer.from('<p>').toString('base64') }] }; }
    async callTool(params) { return ['called', params]; }
  }
  const load = project({ mocks: { '@modelcontextprotocol/client': { Client, StreamableHTTPClientTransport: class {
    constructor(url, options) { Object.assign(this, { url: url.href, options }); }
  } }, 'mcp/main/apptab': {}, 'browser/main/tabs': {}, 'browser/main/tools/scopes': {}, 'shared/main/state': {}, 'shared/main/emit': {} }, real: ['crypto'] });
  const changed = [];
  const app = new (load('mcp/main/appservice').McpAppService)({});
  for (const name of ['onToolsChanged', 'onResourcesChanged']) {
    const handler = app[name];
    app[name] = id => { changed.push([name, id]); handler.call(app, id); };
  }
  const registry = new (load('mcp/main/upstream').McpUpstreamRegistry)(app);
  return { registry, app, clients, changed, refuse: value => { fail = value; } };
}
const server = (name, headers = []) => ({ type: 'http', name, url: `http://${name}.test/`, headers });

test('servers are connected once, reused, and closed when they are removed', async () => {
  const { registry, clients } = setup();
  const one = server('one', [{ name: 'B', value: '2' }, { name: 'A', value: '1' }]);
  const first = await registry.sync([one, { name: 'stdio', command: 'tool' }]);
  assert.equal(first.size, 1);
  const { id } = first.get(one);
  assert.equal(registry.get(id), first.get(one));
  assert.deepEqual({ ...clients[0].transport }, { url: 'http://one.test/', options: { requestInit: { headers: { A: '1', B: '2' } } } });

  // The same definition with its headers in another order is the same server.
  const again = server('one', [{ name: 'A', value: '1' }, { name: 'B', value: '2' }]);
  assert.equal((await registry.sync([again])).get(again).id, id);
  assert.equal(clients.length, 1);
  assert.deepEqual(await registry.get(id).client.callTool({ name: 'draw' }), ['called', { name: 'draw' }]);

  await registry.sync([]);
  assert.equal(clients[0].closed, 1);
  assert.throws(() => registry.get(id), /Unknown MCP upstream/);
});

test('a server that refuses is left out, and one that stopped answering is connected again', async () => {
  const { registry, clients, changed, refuse } = setup();
  const one = server('one');
  refuse(true);
  assert.equal((await registry.sync([one])).size, 0);
  refuse(false);
  const { id } = (await registry.sync([one])).get(one);
  clients.at(-1).alive = false;
  assert.equal((await registry.sync([one])).get(one).id, id);
  assert.equal(clients.length, 3);
  assert.deepEqual(changed, [['onToolsChanged', id]]);
});

test('only tools with an app resource have one, and the tool list is read again after a change', async () => {
  const { registry, app, clients, changed } = setup();
  const one = server('one');
  const upstream = (await registry.sync([one])).get(one);
  assert.deepEqual(await app.getToolResource(upstream, 'draw'), { uri: 'ui://draw', mimeType: mime, text: '<p>' });
  assert.equal(await app.getToolResource(upstream, 'plain'), null);
  assert.equal(await app.getToolResource(upstream, 'web'), null);
  assert.equal(clients[0].listed, 1);

  clients[0].handlers['notifications/tools/list_changed']();
  clients[0].handlers['notifications/resources/list_changed']();
  assert.deepEqual(changed, [['onToolsChanged', upstream.id], ['onResourcesChanged', upstream.id]]);
  await app.getToolResource(upstream, 'draw');
  assert.equal(clients[0].listed, 2);
  app.onUpstreamsChanged([]);
  await app.getToolResource(upstream, 'draw');
  assert.equal(clients[0].listed, 3);
});
