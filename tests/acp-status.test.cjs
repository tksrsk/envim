const assert = require('node:assert/strict');
const { test } = require('node:test');
const v1 = require('@agentclientprotocol/sdk/unstable');
const v2 = require('@agentclientprotocol/sdk/experimental/v2/unstable');
const { project } = require('./fixtures/load.cjs');
const { screen } = require('./fixtures/screen.cjs');

const agent = { name: 'fixture', package: { command: ['fixture'] } };
const methods = { 1: v1.methods.agent, 2: v2.methods.agent };
const login = [{ id: 'login', methodId: 'login', name: 'Login', type: 'agent' }];
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };

const scope = { id: 'scope', bind() {}, sessionDirectory: async () => '/downloads' };
const load = project({ mocks: {
  'shared/main/emit': { Emit: { share() {}, send: (...args) => load.notified.push(args) } },
  'shared/main/setting': { Setting: { get: () => ({ acp: { protocol: load.protocol } }) } },
  'shared/main/state': { appState: { updateWorkspace() {} } },
  'mcp/main/servers': { McpServers: { servers: async () => [] } },
  'browser/main/tools/scopes': { browserScopes: { scope: () => scope, release() {} } },
}, real: ['@agentclientprotocol/sdk', 'crypto', 'os'] });
const { Acp } = load('acp/main/agent');

// Everything the renderer is told, in order. Each entry is the status, the session and the authentication in use.
function setup(version, { auth = [], capabilities = {}, reply = {} } = {}) {
  load.protocol = version === 2 ? 'v2-preview' : 'v1';
  load.notified = [];
  const handlers = {}, trace = [];
  let lua = async name => name === 'envim_acp_start' ? 'executed' : 0;
  const emit = {
    on: (name, handler) => { handlers[name] = handler; }, send() {},
    share: async (name, ...args) => name === 'neovim:lua:call' ? lua(...args) : undefined,
    update: (name, _async, state) => { if (name === 'acp:status:changed') trace.push([state.status, state.sessionId, state.agent?.auth?.id].join(' ').trim()); },
  };
  const m = methods[version];
  const replies = {
    [m.initialize]: async () => version === 1
      ? { protocolVersion: 1, authMethods: auth, agentCapabilities: { sessionCapabilities: { list: {}, fork: {}, ...capabilities }, loadSession: true } }
      : { protocolVersion: 2, authMethods: auth, capabilities: { auth: { status: {} }, session: { fork: {}, ...capabilities } } },
    [m.session.list]: async () => ({ sessions: [{ sessionId: 'saved' }] }),
    [m.session.new]: async () => ({ sessionId: 'new' }),
    [m.session.fork]: async () => ({ sessionId: 'fork' }),
    ...reply,
  };
  const acp = new Acp({ id: 'workspace', cwd: '/workspace', emit });
  const connection = { close() {}, agent: {
    request: async (method, params) => (replies[method] ?? (async () => ({})))(params),
    notify: async (method, params) => replies[method]?.(params),
  } };
  const { createAdapter } = Acp.prototype;
  acp.createAdapter = version => Object.assign(createAdapter.call(acp, version), { buildApp: () => ({ connect: () => connection }) });
  return { acp, handlers, replies, m, methods, trace,
    setLua: handler => { lua = handler; },
    errors: () => load.notified.filter(([, , item]) => item.kind === 'error').map(([, , item]) => item.detail),
    async run(name, ...args) { trace.length = 0; const result = handlers[name](...args); await flush(); await result; return [...trace]; },
    async act(callback) { trace.length = 0; await callback(); await flush(); return [...trace]; },
  };
}

for (const version of [1, 2]) {
  const listing = version === 1 ? ['processing', 'connected'] : [];

  test(`v${version}: start, authentication, logout and stop`, async () => {
    const h = setup(version, { auth: login, reply: { [methods[2].auth.status]: async () => ({ state: 'unauthenticated' }) } });
    assert.deepEqual(await h.run('acp:agent:start', agent), version === 1 ? ['connecting', 'connected', ...listing] : ['connecting', 'authenticating']);

    const authenticate = version === 1 ? h.m.authenticate : h.m.auth.login;
    h.replies[authenticate] = async () => { throw new Error('refused'); };
    // v1 reports every failure; v2 leaves the status as it is.
    assert.deepEqual(await h.run('acp:auth:authenticate', 'login'), [
      `${version === 1 ? 'connected' : 'authenticating'}  login`, ...(version === 1 ? ['authenticating  login'] : []), 'authenticating'].map(text => text.trim()));
    assert.deepEqual(h.errors(), ['refused']);

    h.replies[authenticate] = async () => ({});
    assert.deepEqual(await h.run('acp:auth:authenticate', 'login'), ['authenticating  login', 'connected', ...listing]);
    assert.deepEqual(await h.run('acp:auth:logout'), ['authenticating']);
    assert.deepEqual(await h.run('acp:agent:stop'), ['disconnected']);
    assert.deepEqual(await h.run('acp:agent:start', { ...agent, auth: login[0] }), ['authenticating  login']);
    assert.deepEqual(await h.run('acp:agent:exited', 1), ['disconnected']);
  });

  test(`v${version}: failures without an adapter are notified but do not change the status`, async () => {
    const h = setup(version);
    h.setLua(async () => { throw new Error('no RPC'); });
    assert.deepEqual(await h.run('acp:agent:start', agent), ['connecting', 'disconnected']);
    assert.deepEqual(h.errors(), ['no RPC']);

    h.setLua(async name => { if (name === 'envim_acp_stop') throw new Error('cannot stop'); return 'executed'; });
    await h.run('acp:agent:start', agent);
    assert.deepEqual(await h.run('acp:agent:stop'), ['disconnected']);
    assert.deepEqual(h.errors(), ['no RPC', 'cannot stop']);
    h.setLua(async () => null);
    assert.deepEqual(await h.run('acp:agent:start', agent), ['connecting', 'disconnected']);
    assert.equal(h.errors().length, 2);
  });

  test(`v${version}: sessions are created, used, forked, detached and deleted`, async () => {
    const h = setup(version, { capabilities: { close: {}, delete: {} } });
    await h.run('acp:agent:start', agent);
    const working = version === 1 ? ['processing'] : [];
    assert.deepEqual(await h.run('acp:session:create'), [...working, 'connected new']);

    if (version === 1) {
      h.replies[h.m.session.prompt] = async () => ({ stopReason: 'end_turn' });
      assert.deepEqual(await h.run('acp:prompt:send', 'new', 'hello'), ['processing new', 'connected new']);
    } else {
      assert.deepEqual(await h.run('acp:prompt:send', 'new', 'hello'), ['processing new']);
      const update = (state, sessionId = 'new') => h.act(() => h.acp.adapter.onUpdate({ sessionId, update: { sessionUpdate: 'state_update', state } }));
      assert.deepEqual(await update('running'), ['processing new']);
      assert.deepEqual(await update('requires_action'), ['processing new']);
      assert.deepEqual(await update('idle'), ['connected new']);
      assert.deepEqual(await update('running', 'saved'), []);
    }

    // Loading the copy follows the copying itself.
    h.replies[methods[2].session.resume] = async () => {
      h.acp.adapter.onUpdate({ sessionId: 'fork', update: { sessionUpdate: 'replay_complete' } });
      return {};
    };
    assert.deepEqual(await h.run('acp:session:reply', 'new', 'save', { fork: true }), version === 1
      ? ['processing new', 'connected new', 'processing fork', 'connected fork'] : ['connected new', 'connected fork']);
    assert.deepEqual(await h.run('acp:session:reply', 'fork', 'close'), ['connected']);
    assert.deepEqual(await h.run('acp:session:reply', 'saved', 'delete'), version === 1 ? ['connected'] : []);
    await h.run('acp:session:create');
    assert.deepEqual(await h.run('acp:session:reply', 'new', 'delete'), ['connected']);
  });

  test(`v${version}: a failed request ends the work, or asks for authentication`, async () => {
    const h = setup(version, { auth: login });
    await h.run('acp:agent:start', agent);
    await h.run('acp:session:create');
    const fail = (code, name, ...args) => {
      h.replies[h.m.session.setConfigOption] = async () => { throw new v1.RequestError(code, 'failed'); };
      return h.run(name, ...args);
    };
    assert.deepEqual(await fail(-32603, 'acp:config:set', 'model', 'x'), version === 1 ? ['connected new'] : []);
    assert.deepEqual(await fail(-32000, 'acp:config:set', 'model', 'x'), ['authenticating new']);
    assert.deepEqual(h.errors(), ['failed', 'failed']);
  });

  test(`v${version}: what an exited agent still sends is ignored`, async () => {
    const h = setup(version);
    await h.run('acp:agent:start', agent);
    const { host } = h.acp.adapter;
    await h.run('acp:agent:exited', 1);
    assert.deepEqual(await h.act(() => { host.reportError(new Error('late')); host.onAuthStatus({ state: 'unauthenticated' }); host.setState?.({ status: 'connected' }); }), []);
    assert.deepEqual(h.errors(), []);
    assert.equal(h.acp.state.status, 'disconnected');
  });
}

test('v1: loading a session, selecting one without loading, and a cancel that fails', async () => {
  const h = setup(1);
  await h.run('acp:agent:start', agent);
  assert.deepEqual(await h.run('acp:session:switch', 'saved'), ['processing saved', 'connected saved']);
  h.replies[h.m.session.load] = h.replies[h.m.session.resume] = async () => { throw new Error('gone'); };
  h.acp.sessions.saved.loaded = false;
  assert.deepEqual(await h.run('acp:session:switch', 'saved'), ['processing saved', 'connected saved']);
  h.acp.state.initialize.agentCapabilities.loadSession = false;
  assert.deepEqual(await h.run('acp:session:switch', 'saved'), ['connected saved']);

  h.replies[h.m.session.cancel] = async () => { throw new Error('not sent'); };
  h.acp.state.status = 'processing';
  assert.deepEqual(await h.run('acp:prompt:cancel', 'saved'), ['connected saved']);
});

test('v2: a session is selected with the status of its activity', async () => {
  const h = setup(2);
  await h.run('acp:agent:start', agent);
  Object.assign(h.acp.sessions.saved, { loaded: true, activity: 'running' });
  assert.deepEqual(await h.run('acp:session:switch', 'saved'), ['processing saved']);
  h.acp.sessions.saved.activity = 'unknown';
  assert.deepEqual(await h.run('acp:session:switch', 'saved'), ['connected saved']);
});

// What the user is told, and the texts the agent got.
function setupPrompt(version, options) {
  const prompts = [];
  const h = setup(version, options);
  h.replies[h.m.session.prompt] = async ({ sessionId, prompt }) => {
    prompts.push([sessionId, prompt.map(({ text }) => text).join('')]);
    return version === 1 ? { stopReason: 'end_turn' } : {};
  };
  const refusal = reason => ['app:notification:added', 'workspace', { source: 'agent', sessionId: undefined, name: 'fixture', kind: 'error', detail: `Message was not sent: ${reason}` }];
  return { ...h, prompts, refusal };
}

for (const version of [1, 2]) {
  test(`v${version}: a prompt without a running agent is announced`, async () => {
    const h = setupPrompt(version);
    const [event, workspace, notification] = h.refusal('the agent is not running');
    const expected = [event, workspace, { ...notification, name: 'Agent' }];
    assert.deepEqual(await h.run('acp:prompt:send', 'new', 'hello'), []);
    assert.deepEqual(load.notified, [expected]);
    await h.run('acp:prompt:send', undefined, 'hello');
    assert.deepEqual(load.notified, [expected, expected]);
    assert.deepEqual(h.prompts, []);
  });

  test(`v${version}: a prompt to a session that is gone is announced`, async () => {
    const h = setupPrompt(version, { capabilities: { delete: {} } });
    await h.run('acp:agent:start', agent);
    await h.run('acp:session:create');
    await h.run('acp:session:reply', 'new', 'delete');
    assert.deepEqual(await h.run('acp:prompt:send', 'new', 'hello'), []);
    assert.deepEqual(load.notified, [h.refusal('the session is no longer available')]);
    assert.deepEqual(h.prompts, []);
  });

  test(`v${version}: a prompt to the session of a subagent is announced`, async () => {
    const h = setupPrompt(version);
    await h.run('acp:agent:start', agent);
    await h.run('acp:session:create');
    h.acp.sessions.child = { id: 'child', name: 'Child', plan: [], subagent: { sessionId: 'child', parentId: 'new' } };
    await h.run('acp:prompt:send', 'child', 'hello');
    assert.deepEqual(load.notified, [h.refusal('the session is no longer available')]);
    assert.deepEqual(h.prompts, []);
  });

  test(`v${version}: a prompt while the agent connects or signs in is announced`, async () => {
    const h = setupPrompt(version, { auth: login });
    await h.run('acp:agent:start', agent);
    await h.run('acp:session:create');
    await h.run('acp:auth:logout');
    await h.run('acp:prompt:send', 'new', 'hello');
    assert.deepEqual(load.notified, [h.refusal('the agent is busy')]);

    await h.run('acp:agent:stop');
    load.notified.length = 0;
    h.setLua(name => name === 'envim_acp_start' ? new Promise(() => {}) : Promise.resolve(0));
    h.handlers['acp:agent:start'](agent);
    await flush();
    await h.run('acp:prompt:send', 'new', 'hello');
    assert.deepEqual(load.notified, [h.refusal('the agent is busy')]);
    assert.deepEqual(h.prompts, []);
  });

  test(`v${version}: a prompt without a session creates one and is sent to it`, async () => {
    const h = setupPrompt(version);
    await h.run('acp:agent:start', agent);
    await h.run('acp:prompt:send', undefined, 'hello');
    assert.deepEqual(h.prompts, [['new', 'hello']]);
    assert.deepEqual(h.errors(), []);
  });
}

for (const version of [1, 2]) {
  const ask = async (h, sessionId = 'new') => {
    const signal = new AbortController().signal;
    const answer = h.acp.interactions.onRequestPermission({ sessionId, toolCall: { toolCallId: 't1', title: 'Run ls' },
      options: [{ optionId: 'once', kind: 'allow_once', name: 'Allow' }] }, signal);
    await flush();
    return { answer, requestId: Object.keys(h.acp.permission).at(-1) };
  };

  test(`v${version}: E1 a permission reply says whether a pending request was answered`, async () => {
    const h = setupPrompt(version);
    await h.run('acp:agent:start', agent);
    await h.run('acp:session:create');
    const { answer, requestId } = await ask(h);
    assert.equal(h.handlers['acp:permission:reply']('perm_unknown', 'once'), false);
    assert.equal(h.handlers['acp:permission:reply'](requestId, 'once'), true);
    assert.deepEqual(await answer, { outcome: { outcome: 'selected', optionId: 'once' } });
    assert.equal(h.handlers['acp:permission:reply'](requestId, 'once'), false);
  });

  test(`v${version}: E1 an empty option answers a pending permission as cancelled, and still gives true`, async () => {
    const h = setupPrompt(version);
    await h.run('acp:agent:start', agent);
    await h.run('acp:session:create');
    const { answer, requestId } = await ask(h);
    assert.equal(h.handlers['acp:permission:reply'](requestId, ''), true);
    assert.deepEqual(await answer, { outcome: { outcome: 'cancelled' } });
  });

  test(`v${version}: E1 an elicitation reply says whether a pending question was answered, and not without an action`, async () => {
    const h = setupPrompt(version);
    await h.run('acp:agent:start', agent);
    await h.run('acp:session:create');
    const answer = h.acp.interactions.onCreateElicitation({ mode: 'form', sessionId: 'new', message: 'Which?', requestedSchema: { type: 'object', properties: {} } }, new AbortController().signal);
    await flush();
    const [requestId] = Object.keys(h.acp.interactions.elicitation);
    assert.equal(h.handlers['acp:elicitation:reply']('elicit_unknown', 'accept'), false);
    assert.equal(h.handlers['acp:elicitation:reply'](requestId), false);
    assert.equal(Object.keys(h.acp.interactions.elicitation).length, 1);
    assert.equal(h.handlers['acp:elicitation:reply'](requestId, 'decline'), true);
    assert.deepEqual(await answer, { action: 'decline' });
    assert.equal(h.handlers['acp:elicitation:reply'](requestId, 'decline'), false);
  });

  test(`v${version}: E1 a prompt cancel says whether a cancel was requested`, async () => {
    const h = setupPrompt(version);
    const cancel = id => h.handlers['acp:prompt:cancel'](id);
    assert.equal(cancel('new'), false, 'no adapter');
    await h.run('acp:agent:start', agent);
    await h.run('acp:session:create');
    assert.equal(cancel('new'), true, 'the current session');
    assert.equal(cancel('other'), false, 'not the current session and not a child');

    h.acp.sessions.child = { id: 'child', name: 'Child', plan: [], subagent: { sessionId: 'child', parentId: 'new', capabilities: { cancel: {} } } };
    h.acp.sessions.mute = { id: 'mute', name: 'Mute', plan: [], subagent: { sessionId: 'mute', parentId: 'new' } };
    assert.equal(cancel('child'), true, 'a child that can be cancelled');
    assert.equal(cancel('mute'), false, 'a child without the capability');
    h.acp.adapter.attachmentMode = () => 'load';
    assert.equal(cancel('child'), false, 'while the session is attached');
  });
}

test('E1 a reply that nobody reads still works: cancelPendingRequests answers every pending request', async () => {
  const h = setupPrompt(1);
  await h.run('acp:agent:start', agent);
  await h.run('acp:session:create');
  const signal = new AbortController().signal;
  const answer = h.acp.interactions.onRequestPermission({ sessionId: 'new', toolCall: { toolCallId: 't1' }, options: [] }, signal);
  await flush();
  h.acp.interactions.cancelPendingRequests();
  assert.deepEqual(await answer, { outcome: { outcome: 'cancelled' } });
});

test('the sender of a prompt is told whether the agent got it', async () => {
  const h = setupPrompt(1);
  const prompt = async sessionId => {
    const accepted = await h.handlers['acp:prompt:send'](sessionId, 'hello');
    await flush();
    return accepted;
  };
  assert.equal(await prompt('new'), false);
  await h.run('acp:agent:start', agent);
  assert.equal(await prompt('gone'), false);
  assert.equal(await prompt(undefined), true);
  assert.equal(await prompt('new'), true);
  h.acp.state.status = 'processing';
  assert.equal(await prompt('new'), false);
  assert.equal(h.prompts.length, 2);
});

test('v1: a prompt while the agent answers is announced and does not divide the answer', async () => {
  const h = setupPrompt(1);
  await h.run('acp:agent:start', agent);
  await h.run('acp:session:create');
  let finish;
  const answer = h.replies[h.m.session.prompt];
  h.replies[h.m.session.prompt] = params => { void answer(params); return new Promise(resolve => { finish = resolve; }); };
  await h.run('acp:prompt:send', 'new', 'first');

  const added = [];
  h.acp.workspace.emit.send = (_name, { update }) => added.push(update);
  const chunk = text => h.acp.adapter.host.onSessionUpdate({ sessionId: 'new', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } });
  chunk('one ');
  assert.deepEqual(await h.run('acp:prompt:send', 'new', 'second'), []);
  chunk('answer');
  assert.deepEqual(load.notified, [h.refusal('the agent is busy')]);
  assert.deepEqual(h.prompts, [['new', 'first']]);
  assert.deepEqual(added.map(({ content }) => content.text), ['one ', 'answer']);
  assert.equal(added[0].messageId, added[1].messageId);

  await h.act(() => finish({ stopReason: 'end_turn' }));
  await h.run('acp:prompt:send', 'new', 'third');
  assert.deepEqual(h.prompts, [['new', 'first'], ['new', 'third']]);
});

test('v2: a prompt while the agent answers is passed on', async () => {
  const h = setupPrompt(2);
  await h.run('acp:agent:start', agent);
  await h.run('acp:session:create');
  await h.run('acp:prompt:send', 'new', 'first');
  await h.act(() => h.acp.adapter.onUpdate({ sessionId: 'new', update: { sessionUpdate: 'state_update', state: 'running' } }));
  await h.run('acp:prompt:send', 'new', 'second');
  assert.deepEqual(h.prompts, [['new', 'first'], ['new', 'second']]);
  assert.deepEqual(load.notified, []);
});

test('v1: only the current session takes a prompt, loaded or not', async () => {
  const h = setupPrompt(1);
  await h.run('acp:agent:start', agent);
  await h.run('acp:session:create');
  assert.equal(await h.handlers['acp:prompt:send']('saved', 'hello'), false);
  await h.run('acp:session:switch', 'saved');
  assert.equal(h.acp.sessions.new.loaded, true);
  assert.equal(await h.handlers['acp:prompt:send']('new', 'hello'), false);
  assert.deepEqual(load.notified, Array(2).fill(h.refusal('the session is no longer available')));

  h.acp.sessions.saved.loaded = false;
  assert.equal(await h.handlers['acp:prompt:send']('saved', 'hello'), true);
  assert.deepEqual(h.prompts, [['saved', 'hello']]);
});

test('v2: every loaded session takes a prompt, and no other', async () => {
  const h = setupPrompt(2);
  await h.run('acp:agent:start', agent);
  await h.run('acp:session:create');
  assert.equal(await h.handlers['acp:prompt:send']('saved', 'hello'), false);
  assert.deepEqual(load.notified, [h.refusal('the session is no longer available')]);
  h.acp.sessions.saved.loaded = true;
  assert.equal(await h.handlers['acp:prompt:send']('saved', 'hello'), true);
  assert.equal(h.acp.state.sessionId, 'new');
  assert.deepEqual(h.prompts, [['saved', 'hello']]);
});

test('v2: a notified authentication changes the status only when it was waited for', async () => {
  const h = setup(2, { auth: login });
  await h.run('acp:agent:start', agent);
  const status = state => h.act(() => h.acp.adapter.host.onAuthStatus({ state }));
  assert.deepEqual(await status('authenticated'), ['connected']);
  assert.deepEqual(await status('unauthenticated'), ['authenticating']);

  // While a login runs its answer decides, not the notification that arrives first.
  let finish;
  h.replies[h.m.auth.login] = () => new Promise(resolve => { finish = resolve; });
  assert.deepEqual(await h.run('acp:auth:authenticate', 'login'), ['authenticating  login']);
  assert.deepEqual(await status('authenticated'), ['authenticating  login']);
  assert.deepEqual(await h.act(() => finish({})), ['connected']);
  assert.deepEqual(await h.run('acp:auth:logout'), ['authenticating']);
  assert.deepEqual(await status('not_required'), ['connected']);
  delete h.acp.state.initialize;
  assert.deepEqual(await status('unauthenticated'), []);
});

test('the panel reads every status the same way', async t => {
  const none = () => null;
  const Menu = ({ label, children }) => [typeof label === 'function' ? label() : label, typeof children === 'function' ? children('') : children];
  const app = { setting: { acp: { customs: [], mcpServers: [] } }, acp: { visible: true, registry: [] }, updateApp() {} };
  let emit;
  const ui = screen(t, { mocks: {
    'shared/renderer/appcontext': { useApp: () => app },
    'shared/renderer/workspace': { useWorkspace: () => ({ active: true, emit }) },
    'navigation/renderer/focus': { useFocus: () => ({ active: document.activeElement }), FocusProvider: ({ children }) => children },
    'navigation/renderer/panemode': { usePaneMode: none },
    'shared/renderer/menu': { MenuComponent: Menu, SubMenuComponent: Menu, TreeMenuItemsComponent: none,
      MenuItemComponent: ({ children, leftSection }) => ui.React.createElement('div', { 'data-item': true }, leftSection, children) },
    'acp/renderer/message': { AgentIconComponent: none, MessageComponent: none, SessionPlanEntriesComponent: none, planProgress: () => ({ entries: [], completed: 0 }) },
    'acp/renderer/elicitation': { ElicitationComponent: none },
    'acp/renderer/usage': { UsageButtonComponent: none, UsageDrawerComponent: none, hasUsage: () => false },
    '@agentclientprotocol/sdk/unstable': {},
  } });
  emit = new (ui.load('shared/renderer/emit').WorkspaceEmit)('w1');
  const { Menu: Root } = require('@mantine/core');
  global.CSS = { highlights: new Map() };
  t.after(() => { delete global.CSS; });
  const { AcpComponent } = ui.load('acp/renderer/panel');
  await ui.render(ui.React.createElement(Root, { opened: true, withinPortal: false }, ui.React.createElement(AcpComponent)));
  const { container } = ui;
  const shown = selector => !!container.querySelector(selector);

  for (const status of ['disconnected', 'connecting', 'connected', 'processing', 'authenticating']) {
    for (const protocolVersion of [1, 2]) {
      for (const activity of [undefined, 'running', 'requires_action', 'idle', 'unknown']) {
        for (const background of [undefined, [{ type: 'terminal', id: '1', label: 'job' }]]) {
          const name = JSON.stringify({ status, protocolVersion, activity, background: !!background });
          const session = { id: 's1', name: 'Session', loaded: true, plan: [], configOptions: [], commands: [{ name: 'compact' }], activity, background };
          await ui.receive('w1:acp:session:updated', 's1', [session]);
          await ui.receive('w1:acp:status:changed', { status, protocolVersion, sessionId: 's1', agent: { name: 'Agent' } });

          const connected = ['connected', 'processing'].includes(status);
          const busy = ['connecting', 'processing', 'authenticating'].includes(status);
          const queueable = protocolVersion === 2 && status === 'processing';
          assert.equal(shown('.acp-composer'), connected, name);
          assert.equal(shown('[title=Follow]'), connected, name);
          assert.equal(shown('[title="Start agent"]'), status === 'disconnected', name);
          assert.equal(container.textContent.includes('Authentication in progress'), status === 'authenticating', name);
          assert.equal(shown('.acp-status-strip [aria-label=Running]'), status === 'processing' && activity !== 'requires_action', name);
          if (!connected) continue;

          const marks = [...container.querySelectorAll('[data-item] [role=img]')].map(mark => mark.getAttribute('aria-label'));
          assert.deepEqual(marks, activity === 'requires_action' ? ['Waiting for input']
            : activity === 'running' || background ? ['Running'] : activity === 'idle' ? ['Idle'] : [], name);

          const input = container.querySelector('.acp-composer textarea');
          input.focus();
          await ui.type(input, '/');
          assert.equal(input.hasAttribute('aria-controls'), status !== 'processing' || queueable, name);
          await ui.type(input, 'hello');
          assert.equal(shown('.acp-composer [title=Send]'), !busy || queueable, name);
          assert.equal(shown('.acp-composer [title=Cancel]'), busy && !queueable, name);
          const before = ui.named('w1:acp:prompt:send').length;
          await ui.key(input, 'keydown', { key: 'Enter', ctrlKey: true });
          assert.equal(ui.named('w1:acp:prompt:send').length - before, !busy || queueable ? 1 : 0, name);
          await ui.type(input, '');
          assert.equal(shown('.acp-composer [title=Cancel]'), busy, name);
        }
      }
    }
  }
  await ui.receive('w1:acp:status:changed', { status: 'connecting', agent: { name: 'Agent' } });
  assert.match(container.textContent, /Connecting to Agent/);
});
