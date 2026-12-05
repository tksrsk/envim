const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');
const sdk = require('@agentclientprotocol/sdk/unstable');
const filename = path.resolve(__dirname, '../main/acp/index.ts');
let mcpServers = [];
let defaultProtocol = 'v1';
const globalSent = [];
const modules = new Map();
function loadAcpModule(file) {
  if (modules.has(file)) return modules.get(file).exports;
  const loaded = new Module(file);
  modules.set(file, loaded);
  loaded.require = name => {
    if (['./adapter', './v1', './v2'].includes(name)) return loadAcpModule(path.resolve(path.dirname(file), name + '.ts'));
    if (name === 'main/emit') return { Emit: { share() {}, send: (...args) => globalSent.push(args) } };
    if (name === 'main/setting') return { Setting: { get: () => ({ acp: { protocol: defaultProtocol } }) } };
    if (name === 'main/mcp') return { Mcp: { servers: async () => mcpServers } };
    return require(name);
  };
  loaded._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText, file);
  return loaded.exports;
}
const { Acp } = loadAcpModule(filename);
const appFilename = path.resolve(__dirname, '../main/envim/app.ts');
const appModule = new Module(appFilename);
appModule.require = name => name === 'main/emit' ? {} : require(name);
appModule._compile(ts.transpileModule(fs.readFileSync(appFilename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText, appFilename);
const { App } = appModule.exports;
const agent = { name: 'fixture', package: { command: ['fixture', '--base'] } };
const terminal = { id: 'terminal', name: 'Terminal', type: 'terminal', args: ['--login'], env: { TEST: 'value' } };
const initialize = { authMethods: [terminal, { id: 'agent', name: 'Agent' }], agentCapabilities: {} };
const flush = () => new Promise(resolve => setImmediate(resolve));
function setup() {
  const handlers = {}, calls = [], sent = [], requests = [];
  const defaults = async (name, args) => name === 'EnvimAcpStart' ? 'executed' : name === 'jobwait' ? [0] : 0;
  let rpc = defaults;
  const invoke = async (name, args) => { calls.push([name, args]); return rpc(name, args); };
  const emit = {
    on: (name, fn) => { handlers[name] = fn; },
    share: async (name, fn, args) => name === 'neovim:function' ? invoke(fn, args) : handlers[name]?.(fn, args),
    send: (...args) => sent.push(args), update: (...args) => sent.push(args)
  };
  const workspace = { id: 'workspace', emit, nvim: { call: invoke }, cwd: '/workspace' };
  const acp = new Acp(workspace);
  const notifications = {};
  new App({ ...workspace, nvim: { call: async () => [], on: (event, handler) => { notifications[event] = handler; } } });
  let request = async method => method === sdk.methods.agent.initialize ? structuredClone(initialize) : {};
  let closes = 0, connects = 0;
  const makeConnection = () => ({ close: () => { closes++; }, agent: {
    request: (method, params) => { requests.push([method, params]); return request(method, params); }
  } });
  const dispatch = { ...handlers };
  handlers['acp:agent:start'] = acp.onAcpAgentStart;
  handlers['acp:auth:authenticate'] = acp.onAcpAuthAuthenticate;
  const createAdapter = Acp.prototype.createAdapter.bind(acp);
  acp.adapter = createAdapter(1);
  acp.adapter.connection = makeConnection();
  acp.state = { status: 'authenticating', agent, initialize: structuredClone(initialize) };
  acp.createAdapter = version => {
    const adapter = createAdapter(version);
    if (version === 1) adapter.buildApp = () => ({ connect: () => { connects++; return makeConnection(); } });
    return adapter;
  };
  acp.createStream = () => ({});
  return { acp, calls, sent, requests, handlers, dispatch, defaults, notify: notifications.notification, setRpc: fn => { rpc = fn; }, setRequest: fn => { request = fn; },
    get notice() { return sent.findLast(([event]) => event === 'acp:notice:changed')?.[2]; },
    get closes() { return closes; }, get connects() { return connects; } };
}

test('terminal authentication stops the old process and uses the shared launch', async () => {
  const h = setup();
  const connection = h.acp.adapter?.connection;
  await h.handlers['acp:auth:authenticate']('terminal');
  await flush();
  assert.equal(h.acp.state.status, 'authenticating');
  assert.notEqual(h.acp.adapter?.connection, connection);
  assert.equal(h.acp.stdoutPush, undefined);
  assert.deepEqual(h.calls[0], ['EnvimAcpStop', []]);
  assert.deepEqual(h.calls[1], ['EnvimAcpStart', [{ ...agent, auth: terminal }]]);
  assert.equal(h.requests.length, 0);
  assert.equal(agent.auth, undefined);
  assert.equal(h.acp.state.agent, h.calls[1][1][0]);
  assert.deepEqual(h.acp.state.agent.auth, terminal);
});

test('successful authentication reconnects and initializes', async () => {
  const h = setup();
  await h.handlers['acp:auth:authenticate']('terminal');
  await flush();
  h.handlers['acp:exited'](0);
  await flush();
  assert.equal(h.acp.state.status, 'connected');
  assert.equal(h.connects, 1);
  assert.equal("auth" in h.calls.at(-1)[1][0], false);
  assert.equal("auth" in h.acp.state.agent, false);
  assert.equal(h.requests[0][0], sdk.methods.agent.initialize);
});

test('failed or interrupted authentication disconnects without restarting either process', async () => {
  for (const code of [7, 130]) {
    const h = setup();
    h.handlers['acp:auth:authenticate']('terminal');
    await flush();
    let cancelled = 0;
    h.acp.permission.pending = { sessionId: "active", resolve: () => { cancelled++; } };
    h.acp.tool = { old: { sessionId: "active", update: {} } };
    h.acp.sessions = { old: {} };
    h.handlers['acp:exited'](code);
    await flush();
    assert.equal(h.acp.state.status, 'disconnected');
    assert.equal(h.acp.state.agent, undefined);
    assert.equal(h.notice, undefined);
    assert.equal(h.calls.filter(([name]) => name === 'EnvimAcpStart').length, 1);
    assert.equal(h.requests.length, 0);
    assert.equal(cancelled, 1);
    assert.deepEqual(h.acp.tool, {});
    assert.deepEqual(Object.keys(h.acp.sessions), []);
  }
});

test('terminal startup failure disconnects without reinitializing', async () => {
  const h = setup();
  h.setRpc(async (name, args) => name === 'EnvimAcpStart' && args[0].auth ? null : h.defaults(name));
  h.handlers['acp:auth:authenticate']('terminal');
  await flush();
  assert.equal(h.acp.state.status, 'disconnected');
  assert.equal(h.notice, undefined);
  assert.equal(h.acp.state.agent, undefined);
  assert.equal(h.calls.filter(([name]) => name === 'EnvimAcpStart').length, 1);
  assert.equal(h.requests.length, 0);
});

test('old process exit performs the existing reset before terminal authentication', async () => {
  const h = setup();
  let cancelled = 0;
  h.acp.permission.pending = { sessionId: "active", resolve: () => { cancelled++; } };
  h.acp.tool = { old: { sessionId: "active", update: {} } };
  h.acp.sessions = { old: {} };
  h.setRpc(async name => {
    if (name === 'EnvimAcpStop') await h.handlers['acp:exited'](143);
    return h.defaults(name);
  });
  await h.handlers['acp:auth:authenticate']('terminal');
  await flush();
  assert.equal(h.acp.state.status, 'authenticating');
  assert.equal(h.connects, 0);
  assert.equal(cancelled, 1);
  assert.deepEqual(h.acp.tool, {});
  assert.deepEqual(Object.keys(h.acp.sessions), []);
});

test('Neovim + real SDK: failure, cancellation, retry and authenticated session', { timeout: 15000 }, async () => {
  const { spawn } = require('node:child_process');
  const { attach } = require('neovim');
  const os = require('node:os');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'envim-acp-auth-'));
  const child = spawn('nvim', ['--embed', '--headless', '-u', 'NONE', '-n'], { stdio: ['pipe', 'pipe', 'pipe'] });
  const nvim = attach({ proc: child });
  const h = setup();
  const wait = async predicate => {
    const deadline = Date.now() + 5000;
    while (!await predicate()) {
      if (Date.now() > deadline) throw new Error(`Timed out; state: ${JSON.stringify(h.acp.state)}`);
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  };
  try {
    const channel = await nvim.channelId;
    await nvim.executeLua(`_G.envim_connect = function(_, event) vim.rpcnotify(${channel}, 'envim_test', event) end`, []);
    await nvim.command(`luafile ${path.resolve(__dirname, '../lua/acp.lua')}`);
    nvim.on('notification', (method, args) => {
      if (method !== 'envim_test') return;
      const [event, ...params] = args[0];
      h.notify(event, params);
    });
    h.setRpc(async (name, args) => {
      if (name === 'EnvimAcpStart' && args?.[0]?.auth) assert.equal(await nvim.executeLua('return _G.envim_acp == nil', []), true);
      return nvim.call(name, args);
    });
    h.acp.createAdapter = Acp.prototype.createAdapter;
    h.acp.createStream = Acp.prototype.createStream;
    h.acp.adapter = undefined;
    const fixture = { name: 'Interactive fixture', package: { command: [process.execPath,
      path.resolve(__dirname, 'fixtures/acp-auth-agent.cjs'), '--auth-file', path.join(directory, 'credentials')] } };
    await h.handlers['acp:agent:start'](fixture);
    await wait(() => h.acp.state.status === 'authenticating' && h.acp.state.initialize);
    const connection = h.acp.adapter?.connection;
    const stdoutPush = h.acp.stdoutPush;
    h.handlers['acp:auth:authenticate']('fixture-login');
    await wait(async () => h.acp.state.status === 'authenticating'
      && await nvim.executeLua('return _G.envim_acp ~= nil and vim.b.terminal_job_id == _G.envim_acp', []));
    const failedBuffer = await nvim.eval('bufnr()');
    await nvim.call('chansend', [await nvim.eval('b:terminal_job_id'), 'FAIL\n']);
    await wait(() => h.acp.state.status === 'disconnected');
    assert.equal(await nvim.executeLua('return _G.envim_acp == nil', []), true);
    assert.equal(h.calls.filter(([name]) => name === 'EnvimAcpStart').length, 2);
    assert.equal(await nvim.call('bufexists', [failedBuffer]), 1);
    assert.equal(h.notice, undefined);
    // A new attempt begins only after an explicit user start.
    await h.handlers['acp:agent:start'](fixture);
    await wait(() => h.acp.state.status === 'authenticating' && h.acp.state.initialize);
    h.handlers['acp:auth:authenticate']('fixture-login');
    await wait(async () => h.acp.state.status === 'authenticating'
      && await nvim.executeLua('return _G.envim_acp ~= nil and vim.b.terminal_job_id == _G.envim_acp', []));
    await nvim.call('chansend', [await nvim.eval('b:terminal_job_id'), '\x03']);
    await wait(() => h.acp.state.status === 'disconnected');
    assert.equal(await nvim.executeLua('return _G.envim_acp == nil', []), true);
    assert.equal(h.calls.filter(([name]) => name === 'EnvimAcpStart').length, 4);
    assert.equal(h.notice, undefined);
    await h.handlers['acp:agent:start'](fixture);
    await wait(() => h.acp.state.status === 'authenticating' && h.acp.state.initialize);
    h.handlers['acp:auth:authenticate']('fixture-login');
    await wait(async () => h.acp.state.status === 'authenticating'
      && await nvim.executeLua('return _G.envim_acp ~= nil and vim.b.terminal_job_id == _G.envim_acp', []));
    assert.equal(h.acp.state.status, 'authenticating');
    await nvim.call('chansend', [await nvim.eval('b:terminal_job_id'), 'GO\n']);
    await wait(() => h.acp.state.status === 'connected');
    await h.handlers['acp:session:create']();
    assert.equal(h.acp.state.sessionId, 'authenticated-session');
    assert.equal(h.calls.filter(([name, args]) => name === 'EnvimAcpStart' && !args?.[0]?.auth).length, 4);
    assert.notEqual(h.acp.adapter?.connection, connection);
    assert.notEqual(h.acp.stdoutPush, stdoutPush);
    // A process restart creates a fresh SDK connection.
    const job = await nvim.executeLua('return _G.envim_acp', []);
    h.handlers['acp:agent:stop']();
    await nvim.call('jobwait', [[job], 1000]);
    await wait(() => h.acp.state.status === 'disconnected');
    assert.equal(await nvim.executeLua('return _G.envim_acp == nil', []), true);
    await h.handlers['acp:agent:start'](fixture);
    await wait(() => h.acp.state.status === 'connected');
    assert.notEqual(h.acp.adapter?.connection, connection);
    assert.notEqual(h.acp.stdoutPush, stdoutPush);
    await h.handlers['acp:session:create']();
    assert.equal(h.acp.state.sessionId, 'authenticated-session');
    h.handlers['acp:agent:stop']();
  } finally {
    h.handlers['acp:agent:stop']();
    const exited = new Promise(resolve => child.once('exit', resolve));
    void nvim.command('qa!').catch(() => {});
    const kill = setTimeout(() => child.kill(), 1000);
    await exited;
    clearTimeout(kill);
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('UI authentication dispatch does not await stopping the old process', async () => {
  const h = setup();
  let done;
  h.setRpc(() => new Promise(resolve => { done = resolve; }));
  assert.equal(h.dispatch['acp:auth:authenticate'], h.acp.onAcpAuthAuthenticate);
  assert.equal(h.dispatch['acp:auth:authenticate']('terminal'), undefined);
  h.setRpc(h.defaults);
  done(0);
  await flush();
});

test('UI start resolves after process launch while initialization is still pending', async () => {
  const h = setup();
  let initialized;
  h.setRequest(() => new Promise(resolve => { initialized = resolve; }));
  await h.dispatch['acp:agent:start'](agent);
  assert.equal(h.acp.state.status, 'connecting');
  h.notify('envim_acp_notice', [{ severity: 'warning', title: 'existing startup warning' }]);
  initialized(structuredClone(initialize));
  await flush();
  assert.equal(h.acp.state.status, 'connected');
  assert.deepEqual(h.notice, { severity: 'warning', title: 'existing startup warning' });
});

test('process failure disconnects without publishing an exit-code notice', async () => {
  const h = setup();
  h.acp.adapter = undefined;
  h.acp.state = { status: 'connecting', agent };
  await h.handlers['acp:exited'](1);
  assert.equal(h.acp.state.status, 'disconnected');
  assert.equal(h.notice, undefined);
});


test('agent authentication keeps the existing SDK authenticate path', async () => {
  const h = setup();
  assert.equal(h.handlers['acp:auth:authenticate']('agent'), undefined);
  await flush();
  assert.equal(h.acp.state.status, 'connected');
  assert.deepEqual(h.requests[0], [sdk.methods.agent.authenticate, { methodId: 'agent' }]);
  assert.equal(h.calls.length, 0);
});

test('normal process successful exit disconnects without an error', () => {
  const h = setup();
  h.acp.state.status = 'connected';
  h.handlers['acp:exited'](0);
  assert.equal(h.acp.state.status, 'disconnected');
  assert.equal(h.notice, undefined);
});

test('agent authentication records selection while pending and clears it after success', async () => {
  const h = setup();
  let finish;
  h.setRequest(() => new Promise(resolve => { finish = resolve; }));
  h.handlers['acp:auth:authenticate']('agent');
  assert.equal(h.acp.state.status, 'authenticating');
  assert.equal(h.acp.state.agent.auth.id, 'agent');
  finish({});
  await flush();
  assert.equal(h.acp.state.status, 'connected');
  assert.equal(h.acp.state.agent.auth, undefined);
  assert.equal(h.acp.state.agent, agent);
});

test('failed agent authentication clears selection and stays at authentication choice', async () => {
  for (const error of [new Error('denied'), new sdk.RequestError(-32000, 'login required')]) {
    const h = setup();
    h.setRequest(async () => { throw error; });
    h.handlers['acp:auth:authenticate']('agent');
    await flush();
    assert.equal(h.acp.state.status, 'authenticating');
    assert.equal(h.acp.state.agent.auth, undefined);
    assert.equal(h.acp.state.agent, agent);
    assert.equal(h.notice.title, error.message);
    assert.equal(h.calls.length, 0);
    assert.equal(h.requests.length, 1);
    h.setRequest(async () => ({}));
    h.handlers['acp:auth:authenticate']('agent');
    await flush();
    assert.equal(h.acp.state.status, 'connected');
    assert.equal(h.acp.state.agent.auth, undefined);
  }
});

test('an unavailable process does not look connected', async () => {
  for (const result of [null, 'initialized']) {
    const h = setup();
    h.setRpc(async () => result);
    await h.handlers['acp:agent:start'](agent);
    assert.equal(h.acp.state.status, 'disconnected');
    assert.equal(h.acp.state.agent, undefined);
  }
});

test('initialization advertises notices, compaction, plans, and subagents', async () => {
  const h = setup();
  await h.handlers['acp:agent:start'](agent);
  await flush();
  const initialize = h.requests.find(([method]) => method === sdk.methods.agent.initialize);
  assert.deepEqual(initialize[1].clientCapabilities.session, { notices: {}, compaction: {} });
  assert.deepEqual(initialize[1].clientCapabilities.plan, {});
  assert.deepEqual(initialize[1].clientCapabilities.subagents, {});
});

test('legacy and identified plans update independently by session and plan ID', () => {
  const { acp } = setup();
  acp.state.sessionId = 'active';
  acp.sessions.active = { id: 'active', plan: [] };
  const update = (fields, sessionId = 'active') => acp.onSessionUpdate({ sessionId, update: fields });
  const entry = { content: 'Legacy task', priority: 'high', status: 'pending' };
  const items = { type: 'items', planId: 'first', entries: [entry] };
  const other = { type: 'markdown', planId: 'second', content: 'Keep this' };
  const replacement = { type: 'markdown', planId: 'first', content: '# Updated' };

  update({ sessionUpdate: 'plan', entries: [entry] });
  update({ sessionUpdate: 'plan_update', plan: items });
  update({ sessionUpdate: 'plan_update', plan: other });
  update({ sessionUpdate: 'subagent_update', sessionId: 'child' });
  update({ sessionUpdate: 'plan_update', plan: items }, 'child');
  update({ sessionUpdate: 'plan_update', plan: replacement });
  assert.deepEqual(acp.sessions.active.plans, [replacement, other]);
  update({ sessionUpdate: 'plan_removed', planId: 'first' });
  assert.deepEqual(acp.sessions.active.plans, [other]);
  assert.deepEqual(acp.sessions.active.plan, [entry]);
  assert.deepEqual(acp.sessions.child.plans, [items]);
});

test('child updates stay scoped and cancellation resolves only that child’s pending requests', async () => {
  const { acp, sent, requests, handlers } = setup();
  acp.state.sessionId = 'root';
  acp.sessions.root = { id: 'root', plan: [] };
  const notifications = [];
  acp.adapter.connection.agent.notify = async (...args) => { notifications.push(args); };
  const update = (sessionId, fields) => acp.onSessionUpdate({ sessionId, update: fields });
  update('root', { sessionUpdate: 'subagent_update', sessionId: 'child', title: 'Worker', capabilities: { cancel: {} }, state: { state: 'running' } });
  update('child', { sessionUpdate: 'subagent_update', sessionId: 'grandchild' });
  update('root', { sessionUpdate: 'subagent_update', sessionId: 'child', description: 'Handles a task' });
  assert.equal(acp.sessions.child.name, 'Worker');
  assert.equal(acp.sessions.grandchild.subagent.parentId, 'child');

  for (const sessionId of ['root', 'child']) {
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'same', title: sessionId, status: 'pending' });
  }
  const permission = sessionId => acp.onRequestPermission({
    sessionId, toolCall: { toolCallId: 'same' }, options: []
  }, new AbortController().signal);
  const parentPermission = permission('root');
  const childPermission = permission('child');
  await handlers['acp:session:switch']('child');
  await handlers['acp:session:action']('child', 'fork');
  handlers['acp:session:action']('child', 'delete');
  handlers['acp:prompt:cancel']('grandchild');
  assert.deepEqual(requests, []);
  assert.deepEqual(notifications, []);
  handlers['acp:prompt:cancel']('child');
  assert.deepEqual(await childPermission, { outcome: { outcome: 'cancelled' } });
  assert.deepEqual(notifications, [[sdk.methods.agent.session.cancel, { sessionId: 'child' }]]);
  const pending = Object.entries(acp.permission);
  assert.equal(pending.length, 1);
  assert.equal(pending[0][1].sessionId, 'root');
  handlers['acp:permission:response'](pending[0][0], 'allow');
  assert.deepEqual(await parentPermission, { outcome: { outcome: 'selected', optionId: 'allow' } });
  const messages = sent.filter(([event]) => event === 'acp:message:added').map(([, message]) => message);
  const announcements = messages.filter(message => message.update.sessionUpdate === 'subagent_update');
  assert.deepEqual(announcements.map(message => [message.sessionId, message.update.sessionId]), [
    ['root', 'child'], ['child', 'grandchild']
  ]);
  const toolMessages = messages.filter(message => message.update.sessionUpdate === 'tool_call_update');
  assert.ok(toolMessages.every(message => message.sessionId === message.update.title));

  update('root', { sessionUpdate: 'subagent_update', sessionId: 'child', capabilities: null, state: null });
  handlers['acp:prompt:cancel']('child');
  assert.equal(notifications.length, 1);
  assert.equal(acp.sessions.child.subagent.state, null);
});

test('a loaded child only gains cancel capability from live updates after replay', async () => {
  const { acp, handlers, setRequest } = setup();
  acp.state.initialize.agentCapabilities.loadSession = true;
  acp.sessions.root = { id: 'root', plan: [], loaded: false };
  const announced = {
    sessionId: 'root',
    update: { sessionUpdate: 'subagent_update', sessionId: 'child', title: 'Worker',
      state: { state: 'running' }, capabilities: { cancel: {} } }
  };
  let completeLoad;
  setRequest(() => new Promise(resolve => { completeLoad = resolve; }));
  const notifications = [];
  acp.adapter.connection.agent.notify = async (...args) => { notifications.push(args); };

  await handlers['acp:session:switch']('root');
  acp.onSessionUpdate(announced);
  assert.equal(acp.sessions.child.name, 'Worker');
  assert.equal(acp.sessions.child.subagent.state, undefined);
  completeLoad({});
  await flush();

  handlers['acp:prompt:cancel']('child');
  assert.equal(notifications.length, 0);
  acp.onSessionUpdate(announced);
  handlers['acp:prompt:cancel']('child');
  assert.deepEqual(notifications, [[sdk.methods.agent.session.cancel, { sessionId: 'child' }]]);
});

test('session notices use their own event while compaction updates reach message history', () => {
  const h = setup();
  h.acp.state.sessionId = 'active';
  const updates = [
    { sessionUpdate: 'notice', severity: 'warning', title: 'Configuration warning' },
    { sessionUpdate: 'compaction_update', compactionId: 'a', status: 'in_progress' },
    { sessionUpdate: 'compaction_summary_chunk', compactionId: 'a', content: { type: 'text', text: 'Summary' } },
    { sessionUpdate: 'compaction_update', compactionId: 'a', status: 'completed' }
  ];
  for (const update of updates) h.acp.onSessionUpdate({ sessionId: 'active', update });
  h.acp.onSessionUpdate({ sessionId: 'other', update: updates[0] });
  assert.deepEqual(h.sent.filter(([event]) => event === 'acp:message:added').map(([, value]) => value.update), updates.slice(1));
  assert.deepEqual(h.notice, updates[0]);
});

test('application errors and agent notices replace the same notice without entering history', async () => {
  const h = setup();
  h.acp.state.sessionId = 'active';
  h.setRequest(async () => { throw new Error('Prompt failed'); });
  h.acp.sessions.active = { id: 'active' };
  h.handlers['acp:prompt:send']('active', '');
  await flush();
  assert.deepEqual(h.notice, { severity: 'error', title: 'Prompt failed' });
  const notice = { sessionUpdate: 'notice', severity: 'warning', title: 'Warning', description: 'Details' };
  h.acp.onSessionUpdate({ sessionId: 'active', update: notice });
  assert.deepEqual(h.notice, notice);
  h.notify('envim_acp_notice', [{ severity: 'error', title: 'Latest error' }]);
  assert.deepEqual(h.notice, { severity: 'error', title: 'Latest error' });
  assert.equal(h.sent.filter(([event]) => event === 'acp:message:added').length, 0);
});

test('abnormal exit preserves the startup notice without a session', () => {
  const h = setup();
  const notice = { severity: 'error', title: 'Startup failed', description: 'Startup details' };
  h.notify('envim_acp_notice', [notice]);
  assert.deepEqual(h.notice, notice);
  h.handlers['acp:exited'](1);
  assert.deepEqual(h.notice, notice);
  assert.equal(h.sent.filter(([event]) => event === 'acp:message:added').length, 0);
});

test('automatic session listing keeps the current notice', async () => {
  const h = setup();
  h.acp.state.initialize.agentCapabilities.sessionCapabilities = { list: {} };
  h.setRequest(async () => ({ sessions: [] }));
  const notice = { severity: 'warning', title: 'Startup warning' };
  h.notify('envim_acp_notice', [notice]);

  h.acp.listSession();
  await flush();

  assert.equal(h.requests[0][0], sdk.methods.agent.session.list);
  assert.deepEqual(h.notice, notice);
});

test('failed launch keeps the notice received during startup', async () => {
  const h = setup();
  const notice = { severity: 'error', title: 'Installation failed' };
  h.setRpc(async () => {
    h.notify('envim_acp_notice', [notice]);
    return null;
  });
  await h.handlers['acp:agent:start'](agent);
  assert.equal(h.acp.state.status, 'disconnected');
  assert.deepEqual(h.notice, notice);
});

test('a new prompt clears the notice after validating the session', async () => {
  const h = setup();
  const notice = { severity: 'error', title: 'Previous error' };
  h.notify('envim_acp_notice', [notice]);
  h.handlers['acp:prompt:send']('missing', 'Hello');
  assert.deepEqual(h.notice, notice);

  h.acp.sessions.active = { id: 'active' };
  h.handlers['acp:prompt:send']('active', 'Hello');
  await flush();

  assert.equal(h.requests[0][0], sdk.methods.agent.session.prompt);
  assert.equal(h.notice, undefined);
});

test('switching sessions locally clears the notice only when the active session changes', async () => {
  const h = setup();
  h.acp.state.sessionId = 'active';
  h.acp.sessions.active = { id: 'active' };
  h.acp.sessions.other = { id: 'other' };
  const notice = { severity: 'warning', title: 'Previous session warning' };
  h.notify('envim_acp_notice', [notice]);

  await h.handlers['acp:session:switch']('active');
  assert.deepEqual(h.notice, notice);
  await h.handlers['acp:session:switch']('other');
  assert.equal(h.acp.state.sessionId, 'other');
  assert.equal(h.notice, undefined);
  assert.equal(h.requests.length, 0);
});

function v2Wire(t, respond, nvim = () => undefined) {
  const h = setup();
  const frames = [];
  h.acp.adapter = undefined;
  h.acp.createStream = Acp.prototype.createStream;
  h.acp.createAdapter = Acp.prototype.createAdapter;
  const send = frame => {
    h.handlers['acp:stdout'](JSON.stringify({ jsonrpc: '2.0', ...frame }));
  };
  h.setRpc(async (name, args) => {
    if (name !== 'EnvimAcpSend') return nvim(name, args) ?? h.defaults(name, args);
    const frame = JSON.parse(args[0]);
    frames.push(frame);
    if (!frame.method) return;
    const reply = result => send({ id: frame.id, result });
    const update = (sessionId, payload) => send({ method: 'session/update', params: { sessionId, update: payload } });
    respond(frame, { reply, update, send });
  });
  const wait = async predicate => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.fail(`ACP operation timed out; status: ${h.acp.state.status}; notice: ${h.notice?.title}`);
  };
  t.after(() => h.handlers['acp:agent:stop']());
  return { ...h, frames, send, wait, start: () => h.acp.startAgent(agent, 2) };
}

test('ACP v2 negotiation restarts v1-only agents with the v1 client capabilities', async t => {
  const h = v2Wire(t, (frame, { reply }) => {
    assert.equal(frame.method, 'initialize');
    reply({ protocolVersion: 1, agentCapabilities: {} });
  }, (method, args) => {
    if (method === 'EnvimAcpReadTextFile') {
      assert.deepEqual(args, ['/workspace/file', 1, -1]);
      return ['line one', 'line two'];
    }
    if (method === 'EnvimAcpWriteTextFile') {
      assert.deepEqual(args, ['/workspace/file', 'replacement']);
      return 0;
    }
    if (method === 'EnvimAcpTerminalStart') return 42;
  });
  await h.start();
  await h.wait(() => h.acp.state.protocolVersion === 1);
  assert.deepEqual(h.frames.map(frame => frame.params.protocolVersion), [2, 1]);
  assert.equal(h.frames[1].params.clientCapabilities.terminal, true);
  assert.deepEqual(h.frames[1].params.clientCapabilities.fs, { readTextFile: true, writeTextFile: true });
  assert.equal(h.acp.state.protocolVersion, 1);
  async function rpc(id, method, params) {
    h.send({ id, method, params: { sessionId: 'active', ...params } });
    await h.wait(() => h.frames.some(frame => frame.id === id));
    return h.frames.find(frame => frame.id === id).result;
  }
  assert.deepEqual(await rpc('read', 'fs/read_text_file', { path: '/workspace/file' }), { content: 'line one\nline two' });
  assert.deepEqual(await rpc('write', 'fs/write_text_file', { path: '/workspace/file', content: 'replacement' }), {});
  const { terminalId } = await rpc('create', 'terminal/create', { command: 'fixture' });
  h.handlers['acp:terminal:output']({ terminalId, output: 'hello' });
  h.handlers['acp:terminal:exit']({ terminalId, exitCode: 0 });
  const result = await rpc('output', 'terminal/output', { terminalId });
  assert.equal(result.output, 'hello');
  assert.equal(result.exitStatus.exitCode, 0);
  assert.deepEqual(await rpc('release', 'terminal/release', { terminalId }), {});
});

test('ACP v2 auth status gates startup and live status updates resume or require sign-in', async t => {
  const h = v2Wire(t, (frame, { reply }) => {
    if (frame.method === 'initialize') reply({ protocolVersion: 2, info: { name: 'fixture', version: '1' },
      capabilities: { auth: { status: {} }, session: {} }, authMethods: [{ type: 'agent', methodId: 'agent', name: 'Agent' }] });
    if (frame.method === 'auth/status') reply({ state: 'unauthenticated' });
    if (frame.method === 'session/list') reply({ sessions: [] });
  });
  await h.start();
  await h.wait(() => h.acp.state.status === 'authenticating' && h.acp.state.authStatus);
  assert.ok(!h.frames.some(frame => frame.method === 'session/list'));

  const accounts = [{ label: 'Plan', name: 'User', active: true }];
  h.send({ method: 'auth/status_update', params: { state: 'authenticated', accounts } });
  await h.wait(() => h.acp.state.status === 'connected');
  assert.deepEqual(h.acp.state.authStatus.accounts, accounts);
  await h.wait(() => h.frames.some(frame => frame.method === 'session/list'));

  h.send({ method: 'auth/status_update', params: { state: 'unauthenticated' } });
  await h.wait(() => h.acp.state.status === 'authenticating');
});

test('ACP v2 applies new-session options and forks named by the title before archiving', async t => {
  const options = [{ configId: 'format', name: 'Format', type: 'select', currentValue: 'compact',
    options: [{ value: 'compact', name: 'Compact' }, { value: 'detailed', name: 'Detailed' }] }];
  const h = v2Wire(t, (frame, { reply, update }) => {
    switch (frame.method) {
      case 'initialize':
        reply({ protocolVersion: 2, info: { name: 'fixture', version: '1' }, capabilities: { session: { archive: {}, fork: {}, options: {}, title: {} } } });
        break;
      case 'session/list':
        reply({ sessions: [{ sessionId: 'old', cwd: '/workspace', title: 'Old', archived: true }] });
        break;
      case 'session/options':
        reply({ configOptions: options });
        break;
      case 'session/new':
        reply({ sessionId: 'new', configOptions: [{ ...options[0], currentValue: frame.params.configOptions[0].value }] });
        break;
      case 'session/set_title':
        reply({ title: frame.params.title.toUpperCase() });
        break;
      case 'session/fork':
        reply({ sessionId: 'forked' });
        break;
      case 'session/resume':
        update(frame.params.sessionId, { sessionUpdate: 'replay_complete' });
        reply({});
        break;
      default:
        reply({});
    }
  });
  const methods = () => h.frames.map(frame => frame.method).filter(method => method && method !== 'session/update');
  await h.start();
  await h.wait(() => h.acp.state.sessionOptions && h.acp.sessions.old);
  assert.equal(h.frames.find(frame => frame.method === 'session/list').params.archived, 'include');
  assert.equal(h.acp.sessions.old.archived, true);

  h.handlers['acp:session:config']('format', 'detailed');
  assert.equal(h.acp.state.sessionOptions[0].currentValue, 'detailed');
  await h.acp.onAcpSessionCreate();
  assert.deepEqual(h.frames.find(frame => frame.method === 'session/new').params.configOptions, [{ configId: 'format', type: 'id', value: 'detailed' }]);
  assert.equal(h.acp.sessions.new.configOptions[0].currentValue, 'detailed');

  const before = methods().length;
  await h.acp.updateSession('new', { title: ' renamed ', fork: true, archived: true });
  assert.deepEqual(methods().slice(before), ['session/fork', 'session/resume', 'session/set_title', 'session/archive']);
  assert.deepEqual(h.frames.find(frame => frame.method === 'session/set_title').params, { sessionId: 'forked', title: 'renamed' });
  assert.equal(h.acp.sessions.forked.name, 'RENAMED');
  assert.notEqual(h.acp.sessions.new.name, 'RENAMED');

  await h.acp.updateSession('forked', { title: 'again' });
  assert.equal(h.acp.sessions.forked.name, 'AGAIN');
  assert.equal(h.acp.state.sessionId, 'forked');
  assert.equal(h.acp.sessions.new.archived, true);
  assert.equal(h.acp.sessions.new.loaded, false);

  await h.acp.onAcpSessionSwitch('new');
  assert.deepEqual(methods().slice(-2), ['session/unarchive', 'session/resume']);
  assert.equal(h.acp.sessions.new.archived, false);
  assert.equal(h.acp.state.sessionId, 'new');

  h.handlers['acp:session:action']('new', 'save', { archived: true });
  await h.wait(() => h.acp.sessions.new.archived);
  assert.equal(h.acp.state.sessionId, undefined);
  assert.equal(h.acp.state.status, 'connected');
});

test('ACP v2 reads listed session status and sends skills as the first prompt block', async t => {
  const h = v2Wire(t, (frame, { reply }) => {
    switch (frame.method) {
      case 'initialize':
        reply({ protocolVersion: 2, info: { name: 'fixture', version: '1' }, capabilities: { session: { status: {}, prompt: { skill: {} } } } });
        break;
      case 'session/list':
        reply({ sessions: [{ sessionId: 'busy', cwd: '/workspace' }, { sessionId: 'saved', cwd: '/workspace' }] });
        break;
      case 'session/status':
        reply(frame.params.sessionId === 'busy' ? { status: 'open', state: { state: 'running' } } : { status: 'saved' });
        break;
      case 'session/new':
        reply({ sessionId: 'new' });
        break;
      default:
        reply({});
    }
  });
  await h.start();
  await h.wait(() => h.acp.sessions.busy?.activity === 'running');
  assert.equal(h.acp.sessions.saved.activity, undefined);
  assert.ok(h.frames.find(frame => frame.method === 'initialize').params.capabilities.session.commands.skill);

  h.handlers['acp:prompt:send'](undefined, 'hello', [], [], 'review');
  await h.wait(() => h.frames.some(frame => frame.method === 'session/prompt'));
  assert.deepEqual(h.frames.find(frame => frame.method === 'session/prompt').params.prompt, [{ type: 'skill', name: 'review' }, { type: 'text', text: 'hello' }]);
});

test('ACP v2 shows prompts as queued until inserted and drops cancelled ones silently', async t => {
  const prompts = [];
  const h = v2Wire(t, (frame, { reply }) => {
    switch (frame.method) {
      case 'initialize':
        reply({ protocolVersion: 2, info: { name: 'fixture', version: '1' }, capabilities: { session: {} } });
        break;
      case 'session/list':
        reply({ sessions: [] });
        break;
      case 'session/new':
        reply({ sessionId: 'active' });
        break;
      case 'session/prompt':
        prompts.push(frame);
        break;
      default:
        reply({});
    }
  });
  await h.start();
  await h.wait(() => h.acp.state.status === 'connected');
  h.handlers['acp:prompt:send'](undefined, 'first');
  await h.wait(() => prompts.length === 1);
  h.handlers['acp:prompt:send']('active', 'second');
  await h.wait(() => prompts.length === 2);
  assert.deepEqual(h.acp.sessions.active.queued.map(entry => entry.text), ['first', 'second']);
  assert.deepEqual(prompts.map(frame => frame.params.idempotencyKey), h.acp.sessions.active.queued.map(entry => entry.id));

  h.send({ id: prompts[0].id, result: { messageId: 'm1' } });
  await h.wait(() => h.acp.sessions.active.queued.length === 1);
  h.send({ id: prompts[1].id, error: { code: -32800, message: 'Request cancelled' } });
  await h.wait(() => h.acp.sessions.active.queued.length === 0);
  assert.equal(h.notice, undefined);
});

test('ACP v2 falls back on -32022 only when the agent lists version 1 as supported', async t => {
  for (const [supported, expected] of [[[1], [2, 1]], [[3], [2]]]) {
    const h = v2Wire(t, (frame, { send }) => {
      if (frame.params.protocolVersion === 2) {
        send({ id: frame.id, error: { code: -32022, message: 'Unsupported protocol version', data: { requested: 2, supported } } });
      } else {
        send({ id: frame.id, result: { protocolVersion: 1, agentCapabilities: {} } });
      }
    });
    await h.start();
    await h.wait(() => expected.length === 2 ? h.acp.state.protocolVersion === 1 : h.acp.state.status === 'disconnected');
    assert.deepEqual(h.frames.filter(frame => frame.method === 'initialize').map(frame => frame.params.protocolVersion), expected);
  }
});

test('ACP v2 stops a session with session/close and detaches it, treating an unknown session as closed', async t => {
  const h = v2Wire(t, (frame, { reply, send }) => {
    switch (frame.method) {
      case 'initialize':
        reply({ protocolVersion: 2, info: { name: 'fixture', version: '1' }, capabilities: { session: {} } });
        break;
      case 'session/list':
        reply({ sessions: [] });
        break;
      case 'session/new':
        reply({ sessionId: `s${h.frames.filter(item => item.method === 'session/new').length}` });
        break;
      case 'session/close':
        if (frame.params.sessionId === 's2') send({ id: frame.id, error: { code: -32002, message: 'Session not found' } });
        else reply({});
        break;
      default:
        reply({});
    }
  });
  await h.start();
  await h.wait(() => h.acp.state.status === 'connected');
  await h.acp.onAcpSessionCreate();
  await h.acp.onAcpSessionCreate();
  assert.equal(h.acp.state.sessionId, 's2');
  h.acp.sessions.s1.background = [{ id: 'job', type: 'terminal', label: 'job' }];

  h.handlers['acp:session:action']('s1', 'close');
  await h.wait(() => !h.acp.sessions.s1.loaded);
  assert.deepEqual(h.acp.sessions.s1.background, []);
  assert.equal(h.acp.state.sessionId, 's2');

  h.handlers['acp:session:action']('s2', 'close');
  await h.wait(() => !h.acp.sessions.s2.loaded);
  assert.equal(h.acp.state.sessionId, undefined);
  assert.equal(h.notice, undefined);
  assert.deepEqual(h.frames.filter(frame => frame.method === 'session/close').map(frame => frame.params.sessionId), ['s1', 's2']);
});

test('ACP v2 awaits state updates, tracks background work across switches, and commits complete replays', async t => {
  mcpServers = [
    { name: 'local', command: 'node', args: [], env: [] },
    { type: 'http', name: 'http', url: 'http://localhost:3000/mcp', headers: [] },
  ];
  t.after(() => { mcpServers = []; });
  const sessionUpdate = (send, sessionId, update) => send({ method: 'session/update', params: { sessionId, update } });
  const h = v2Wire(t, (frame, { reply, update }) => {
    switch (frame.method) {
      case 'initialize':
        reply({ protocolVersion: 2, info: { name: 'fixture', version: '1' }, capabilities: { session: { mcp: { stdio: {} } } } });
        break;
      case 'session/list':
        reply(frame.params.cursor ? { sessions: [{ sessionId: 'incomplete', cwd: '/workspace' }] }
          : { sessions: [{ sessionId: 'old', cwd: '/workspace' }], nextCursor: 'next' });
        break;
      case 'session/new':
        assert.deepEqual(frame.params.mcpServers, [{ type: 'stdio', ...mcpServers[0] }]);
        reply({ sessionId: 'active' });
        break;
      case 'session/set_config_option': {
        const { configId, value, type } = frame.params;
        assert.equal(type, configId === 'model' ? 'id' : 'boolean');
        reply({ configOptions: configId === 'model'
          ? [{ configId, name: 'Model', type: 'select', currentValue: value, options: [{ value, name: 'Fast' }] }]
          : [{ configId, name: 'Toggle', type: 'boolean', currentValue: value }] });
        break;
      }
      case 'session/prompt':
        update('active', { sessionUpdate: 'state_update', state: 'running' });
        reply({ messageId: 'prompt' });
        break;
      case 'session/resume': {
        const { sessionId } = frame.params;
        update(sessionId, { sessionUpdate: 'agent_message', messageId: 'old-message', content: [{ type: 'text', text: 'History' }] });
        if (sessionId !== 'incomplete') update(sessionId, { sessionUpdate: 'replay_complete' });
        update(sessionId, { sessionUpdate: 'state_update', state: 'idle' });
        reply({});
        break;
      }
      case 'tool_call/cancel':
      case 'terminal/cancel':
        reply({});
        break;
      default:
        assert.fail(`Unexpected method: ${frame.method}`);
    }
  });
  await h.start();
  await h.wait(() => h.acp.sessions.incomplete);
  await h.handlers['acp:session:create']();
  h.handlers['acp:session:config']('model', 'fast');
  await h.wait(() => h.acp.sessions.active.configOptions[0]?.currentValue === 'fast');
  assert.equal(h.acp.sessions.active.configOptions[0].id, 'model');
  h.handlers['acp:session:config']('toggle', false);
  await h.wait(() => h.acp.sessions.active.configOptions[0]?.currentValue === false);
  h.handlers['acp:prompt:send']('active', 'run a test');
  await h.wait(() => h.acp.sessions.active.activity === 'running');
  assert.equal(h.acp.state.status, 'processing');
  sessionUpdate(h.send, 'active', { sessionUpdate: 'state_update', state: 'requires_action' });
  await h.wait(() => h.acp.sessions.active.activity === 'requires_action');

  await h.handlers['acp:session:switch']('incomplete');
  assert.equal(h.acp.state.sessionId, 'active');
  assert.equal(h.sent.some(([event]) => event === 'acp:messages:reset'), false);
  await h.handlers['acp:session:switch']('old');
  assert.equal(h.acp.state.sessionId, 'old');
  assert.ok(h.sent.some(([event, ids]) => event === 'acp:messages:reset' && ids.includes('old')));
  assert.ok(h.sent.some(([event, id]) => event === 'acp:message:replace' && id === 'old'));

  sessionUpdate(h.send, 'active', { sessionUpdate: 'tool_call_update', toolCallId: 'test', title: 'Test runner', status: 'in_progress', capabilities: { cancel: {} } });
  sessionUpdate(h.send, 'active', { sessionUpdate: 'terminal_update', terminalId: 'term', command: 'Test output', capabilities: { cancel: {} } });
  const output = Buffer.from('成功');
  for (const bytes of [output.subarray(0, 1), output.subarray(1)]) {
    sessionUpdate(h.send, 'active', { sessionUpdate: 'terminal_output_chunk', terminalId: 'term', data: bytes.toString('base64') });
  }
  sessionUpdate(h.send, 'active', { sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn',
    background: [{ type: 'tool_call', toolCallId: 'test' }, { type: 'terminal', terminalId: 'term' }] });
  await h.wait(() => h.acp.sessions.active.background?.length);
  assert.equal(h.acp.state.sessionId, 'old');
  await h.handlers['acp:session:switch']('active');
  assert.equal(h.acp.state.status, 'connected');
  assert.equal(h.acp.sessions.active.background[0].label, 'Test runner');
  h.handlers['acp:background:cancel']('active', 'tool_call', 'test');
  h.handlers['acp:background:cancel']('active', 'terminal', 'term');
  await h.wait(() => h.frames.some(frame => frame.method === 'tool_call/cancel') && h.frames.some(frame => frame.method === 'terminal/cancel'));
  assert.ok(h.sent.some(([event, notification]) => event === 'acp:message:added'
    && notification.update._meta?.terminals?.term?.output === '成功'));
  assert.equal(h.frames.filter(frame => frame.method === 'session/resume').length, 2);
});

test('ACP v2 maps login and logout to the existing authentication controls', async t => {
  const h = v2Wire(t, (frame, { reply, send }) => {
    switch (frame.method) {
      case 'initialize':
        reply({ protocolVersion: 2, info: { name: 'fixture', version: '1' },
          capabilities: { session: {} }, authMethods: [{ type: 'agent', methodId: 'login', name: 'Log in' }] });
        break;
      case 'session/list':
        if (h.frames.some(request => request.method === 'auth/login')) reply({ sessions: [] });
        else send({ id: frame.id, error: { code: -32000, message: 'Authentication required' } });
        break;
      case 'auth/login':
        assert.equal(frame.params.methodId, 'login');
        reply({});
        break;
      case 'auth/logout':
        reply({});
        break;
      default:
        assert.fail(`Unexpected method: ${frame.method}`);
    }
  });
  await h.start();
  await h.wait(() => h.acp.state.status === 'authenticating');
  assert.equal(h.acp.state.initialize.authMethods[0].id, 'login');
  h.handlers['acp:auth:authenticate']('login');
  await h.wait(() => h.acp.state.status === 'connected');
  h.handlers['acp:auth:logout']();
  await h.wait(() => h.acp.state.status === 'authenticating');
});

test('all agents use the shared ACP protocol setting', async t => {
  const h = setup();
  const versions = [];
  h.acp.startAgent = async (_, version) => { versions.push(version); };
  t.after(() => { defaultProtocol = 'v1'; });
  defaultProtocol = 'v2-preview';
  await h.handlers['acp:agent:start'](agent);
  await h.handlers['acp:agent:start']({ ...agent, protocol: 'v1' });
  defaultProtocol = 'v1';
  await h.handlers['acp:agent:start']({ ...agent, protocol: 'v2-preview' });
  assert.deepEqual(versions, [2, 2, 1]);
});

test('v1 settings retain their wire format and a disposed adapter cannot publish notifications', async () => {
  const h = setup();
  h.acp.state.sessionId = 'active';
  h.acp.sessions.active = { id: 'active', loaded: true };
  h.setRequest(async () => ({ configOptions: [] }));
  h.handlers['acp:session:config']('model', 'fast');
  h.handlers['acp:session:config']('toggle', false);
  await flush();
  assert.deepEqual(h.requests, [
    [sdk.methods.agent.session.setConfigOption, { sessionId: 'active', configId: 'model', value: 'fast' }],
    [sdk.methods.agent.session.setConfigOption, { sessionId: 'active', configId: 'toggle', type: 'boolean', value: false }],
  ]);
  const oldAdapter = h.acp.adapter;
  await h.handlers['acp:agent:stop']();
  await h.handlers['acp:agent:start'](agent);
  await flush();
  h.acp.state.sessionId = 'active';
  h.acp.sessions.active = { id: 'active', loaded: true };
  const emitted = h.sent.length;
  oldAdapter.host.onSessionUpdate({ sessionId: 'active', update: { sessionUpdate: 'notice', severity: 'warning', title: 'Old notice' } });
  assert.equal(h.sent.length, emitted);
});

test('Claude-style ACP v2 auth errors after prompt acceptance open terminal login', async t => {
  const h = v2Wire(t, (frame, { reply, update }) => {
    switch (frame.method) {
      case 'initialize':
        reply({ protocolVersion: 2, info: { name: 'fixture', version: '1' }, capabilities: { session: {} },
          authMethods: [{ type: 'terminal', methodId: 'claude-login', name: 'Log in with Claude',
            args: ['--cli', 'auth', 'login'], env: [{ name: 'TEST_LOGIN', value: 'enabled' }] }] });
        break;
      case 'session/list':
        reply({ sessions: [] });
        break;
      case 'session/new':
        reply({ sessionId: 'active' });
        break;
      case 'session/prompt':
        reply({ messageId: 'prompt' });
        update('active', { sessionUpdate: 'state_update', state: 'running' });
        update('active', { sessionUpdate: 'state_update', state: 'idle', stopReason: 'error',
          error: { code: -32000, message: 'Authentication required' } });
        break;
      default:
        assert.fail(`Unexpected method: ${frame.method}`);
    }
  });
  await h.start();
  await h.wait(() => h.acp.state.status === 'connected');
  await h.handlers['acp:session:create']();
  h.handlers['acp:prompt:send']('active', 'hello');
  await h.wait(() => h.acp.state.status === 'authenticating');
  assert.equal(h.sent.findLast(([event]) => event === 'acp:notice:changed')[2].title, 'Authentication required');
  h.handlers['acp:auth:authenticate']('claude-login');
  await h.wait(() => h.calls.some(([method, args]) => method === 'EnvimAcpStart' && args[0]?.auth));
  const [, [agent]] = h.calls.find(([method, args]) => method === 'EnvimAcpStart' && args[0]?.auth);
  assert.deepEqual(agent.auth.args, ['--cli', 'auth', 'login']);
  assert.deepEqual(agent.auth.env, { TEST_LOGIN: 'enabled' });
  assert.ok(!h.frames.some(frame => frame.method === 'auth/login'));
});

test('permission requests and finished turns announce attention on the root session', async () => {
  const h = setup();
  h.acp.state = { ...h.acp.state, status: 'connected', sessionId: 'root' };
  h.acp.sessions.root = { id: 'root', name: 'Root', plan: [] };
  h.acp.sessions.child = { id: 'child', name: 'Child', plan: [], subagent: { sessionId: 'child', parentId: 'root' } };
  globalSent.length = 0;
  const attention = () => globalSent.filter(([event, workspaceId]) => event === 'app:notification' && workspaceId === 'workspace').map(([, , item]) => item);

  void h.acp.onRequestPermission({ sessionId: 'child', toolCall: { toolCallId: 'edit', title: 'Edit file' }, options: [] }, new AbortController().signal);
  h.setRequest(async () => ({ stopReason: 'max_tokens' }));
  h.handlers['acp:prompt:send']('root', 'Hello');
  await flush();
  assert.deepEqual(attention(), [
    { source: 'agent', sessionId: 'root', name: 'Root', kind: 'waiting', detail: 'Edit file' },
    { source: 'agent', sessionId: 'root', name: 'Root', kind: 'done', detail: 'max_tokens' },
  ]);

  h.acp.adapter = h.acp.createAdapter(2);
  h.acp.sessions.other = { id: 'other', name: 'Other', plan: [], loaded: true, activity: 'running' };
  h.acp.sessions.child.loaded = true;
  h.acp.sessions.child.activity = 'running';
  h.acp.adapter.applyUpdate({ sessionId: 'child', update: { sessionUpdate: 'state_update', state: 'idle' } });
  h.acp.adapter.applyUpdate({ sessionId: 'other', update: { sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' } }, true);
  h.acp.sessions.other.activity = 'running';
  h.acp.adapter.applyUpdate({ sessionId: 'other', update: { sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' } });
  h.acp.adapter.applyUpdate({ sessionId: 'other', update: { sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' } });
  assert.deepEqual(attention().slice(2), [{ source: 'agent', sessionId: 'other', name: 'Other', kind: 'done', detail: '' }]);
});
