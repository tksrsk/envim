const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');
const { JSDOM } = require('jsdom');
const React = require('react');
const { Accordion, MantineProvider } = require('@mantine/core');
const { createRoot } = require('react-dom/client');

const theme = { components: { Accordion: Accordion.extend({ defaultProps: { transitionDuration: 0 } }) } };

async function setup(t) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { pretendToBeVisual: true });
  global.window = dom.window;
  global.document = dom.window.document;
  Object.defineProperty(document, 'fonts', { value: new dom.window.EventTarget() });
  const elementTypes = ['Element', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'HTMLButtonElement'];
  for (const type of elementTypes) global[type] = dom.window[type];
  const browserMethods = ['requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle'];
  for (const method of browserMethods) global[method] = dom.window[method].bind(dom.window);
  global.CSS = { highlights: new Map() };
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const originalEvent = global.Event;
  global.Event = dom.window.Event;
  global.ResizeObserver = class { observe() {} disconnect() {} };
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  const handlers = new Map();
  const sent = [];
  const emit = {
    workspaceId: 'workspace',
    on: (event, handler) => handlers.set(event, handler),
    off: event => handlers.delete(event),
    send: (...args) => sent.push(args), share() {}
  };
  const cache = new Map();
  const globalHandlers = new Map();
  const app = {
    setting: { acp: { customs: [], mcpServers: [] }, bookmarks: [] }, acp: { visible: false, sessions: {}, registry: [] }, notifications: [], notificationOpen: false, workspaceId: 'workspace', workspaces: { workspace: '/workspace', other: '/other' },
    updateApp: update => Object.assign(app, update(app)), connect() {},
  };
  function load(name) {
    if (name === 'renderer/context/workspace') return { useWorkspace: () => ({ emit, active: true }) };
    if (name === 'renderer/context/app') return { useApp: () => app };
    if (name === 'renderer/utils/emit') return {
      Emit: { on: (event, handler) => globalHandlers.set(event, handler), off: event => globalHandlers.delete(event), share() {}, send() {} },
      WorkspaceEmit: class { constructor(workspaceId) { this.workspaceId = workspaceId; } send(...args) { sent.push([this.workspaceId, ...args]); } },
    };
    if (name === 'renderer/components/acp/app') return { McpAppsComponent: () => null, useMcpApps: () => ({ apps: [], activeId: null, setActiveId() {} }) };
    if (!/^(renderer|common)\//.test(name)) return require(name);
    if (cache.has(name)) return cache.get(name).exports;
    const base = path.resolve(__dirname, '..', name);
    const filename = ['.tsx', '.ts'].map(ext => base + ext).find(file => fs.existsSync(file));
    const loaded = new Module(filename);
    cache.set(name, loaded);
    loaded.require = load;
    loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true }
    }).outputText, filename);
    return loaded.exports;
  }
  const { AcpComponent } = load('renderer/components/acp/index');
  const container = document.getElementById('root');
  const root = createRoot(container);
  t.after(async () => {
    await React.act(async () => root.unmount());
    dom.window.close();
    global.Event = originalEvent;
    for (const key of ['window', 'document', ...elementTypes, ...browserMethods, 'CSS', 'IS_REACT_ACT_ENVIRONMENT', 'ResizeObserver']) delete global[key];
  });
  await React.act(async () => root.render(React.createElement(MantineProvider, { env: 'test', theme }, React.createElement(AcpComponent))));
  async function receive(event, ...args) {
    await React.act(async () => handlers.get(event)(...args));
  }
  await receive('acp:status:changed', { status: 'connected', sessionId: 'active' });
  return {
    app,
    load,
    root,
    globalHandlers,
    container,
    receive,
    sent,
    notice: notice => receive('acp:notice:changed', notice),
    message: (update, sessionId = 'active') => receive('acp:message:added', { sessionId, update }),
    get compactions() { return [...container.querySelectorAll('.envim-collapse')].filter(element => /context/i.test(element.querySelector('button')?.textContent ?? '')); },
    async expandCompaction() {
      const control = this.compactions[0].querySelector('button');
      if (control.getAttribute('aria-expanded') === 'false') await React.act(async () => control.click());
    }
  };
}
const progress = (fields = {}) => ({ sessionUpdate: 'compaction_update', compactionId: 'a', status: 'in_progress', ...fields });
const chunk = text => ({ sessionUpdate: 'compaction_summary_chunk', compactionId: 'a', content: { type: 'text', text } });

test('notices render severity and plain text without interpreting HTML', async t => {
  const ui = await setup(t);
  for (const [severity, color] of [['info', 'blue'], ['warning', 'yellow'], ['error', 'red'], ['future', 'blue']]) {
    await ui.notice({ severity, title: severity, description: '<script>example</script>' });
    const title = [...ui.container.querySelectorAll('.mantine-Alert-title')].find(node => node.textContent === severity);
    assert.ok(title.closest('[role]').style.getPropertyValue('--alert-color').includes(`-${color}-`));
    assert.ok(title.closest('[role]').textContent.includes('<script>example</script>'));
  }
  assert.equal(ui.container.querySelector('script'), null);
});

test('compaction updates the original row independently of the notice area', async t => {
  const ui = await setup(t);
  await ui.message(progress({ summary: [{ type: 'text', text: 'Summary' }] }));
  const row = ui.compactions[0];
  assert.match(row.textContent, /Compacting context/);
  assert.ok(row.querySelector('.mantine-Loader-root'));
  await ui.notice({ severity: 'info', title: 'Working' });
  await ui.message(progress({ status: 'completed' }));
  assert.equal(ui.compactions.length, 1);
  assert.equal(ui.compactions[0], row);
  assert.match(row.textContent, /Context compacted/);
  await ui.expandCompaction();
  assert.match(row.textContent, /Summary/);
  assert.equal(row.querySelector('.mantine-Loader-root'), null);
  const notice = ui.container.querySelector('.mantine-Alert-title');
  assert.ok(row.compareDocumentPosition(notice) & window.Node.DOCUMENT_POSITION_FOLLOWING);
});

test('summary chunks create a row, append, and preserve completion', async t => {
  const ui = await setup(t);
  await ui.message(chunk('First'));
  assert.match(ui.compactions[0].textContent, /Compacting context/);
  await ui.message(progress({ status: 'completed' }));
  await ui.message(chunk('Second'));
  assert.equal(ui.compactions.length, 1);
  await ui.expandCompaction();
  assert.match(ui.compactions[0].textContent, /Context compacted.*First.*Second/s);
});

test('replacement and cleared summaries and errors are reflected in the display', async t => {
  const ui = await setup(t);
  await ui.message(progress({ status: 'failed', summary: [{ type: 'text', text: 'Old summary' }], error: 'Failure details' }));
  await ui.expandCompaction();
  assert.match(ui.compactions[0].textContent, /Context compaction failed.*Failure details.*Old summary/s);
  const alerts = [...ui.container.querySelectorAll('[role="alert"]')];
  assert.ok(alerts.every(alert => ui.compactions[0].contains(alert)));
  await ui.message(progress({ summary: [{ type: 'text', text: 'New summary' }], error: null }));
  assert.doesNotMatch(ui.compactions[0].textContent, /Failure details|Old summary/);
  assert.match(ui.compactions[0].textContent, /New summary/);
  await ui.message(progress({ summary: [] }));
  assert.doesNotMatch(ui.compactions[0].textContent, /New summary/);
  await ui.message(chunk('Temporary'));
  await ui.message(progress({ status: 'cancelled', summary: null }));
  assert.doesNotMatch(ui.compactions[0].textContent, /Temporary/);
  assert.match(ui.compactions[0].textContent, /Context compaction cancelled/);
});

test('matching compaction IDs in another session do not overwrite the active display', async t => {
  const ui = await setup(t);
  await ui.message(progress());
  await ui.message(progress({ status: 'cancelled' }), 'other');
  await ui.message(progress({ compactionId: 'b', status: 'completed' }));
  assert.equal(ui.compactions.length, 2);
  assert.match(ui.compactions[0].textContent, /Compacting context/);
  await ui.receive('acp:status:changed', { status: 'connected', sessionId: 'other' });
  assert.equal(ui.compactions.length, 1);
  assert.match(ui.compactions[0].textContent, /Context compaction cancelled/);
});


test('the notice area replaces the previous notice and clears independently of status', async t => {
  const ui = await setup(t);
  await ui.notice({ severity: 'error', title: 'Previous error', description: 'Old detail' });
  await ui.notice({ severity: 'warning', title: 'Latest warning' });
  assert.doesNotMatch(ui.container.textContent, /Previous error|Old detail/);
  assert.equal(ui.container.querySelectorAll('.mantine-Alert-title').length, 1);
  assert.equal(ui.container.querySelector('.mantine-Alert-title').textContent, 'Latest warning');
  await ui.receive('acp:status:changed', { status: 'connected', sessionId: 'active' });
  assert.equal(ui.container.querySelector('.mantine-Alert-title').textContent, 'Latest warning');
  await ui.notice();
  assert.equal(ui.container.querySelector('.mantine-Alert-title'), null);
});

test('notice area is available without a session during startup and authentication', async t => {
  const ui = await setup(t);
  for (const status of ['connecting', 'authenticating', 'disconnected']) {
    await ui.receive('acp:status:changed', { status });
    await ui.notice({ severity: 'error', title: 'Startup failed' });
    assert.match(ui.container.querySelector('[role="alert"]').textContent, /Startup failed/);
  }
});

test('compaction errors remain in the compaction UI when notices change or clear', async t => {
  const ui = await setup(t);
  await ui.message(progress({ status: 'failed', error: 'Compaction failure' }));
  await ui.notice({ severity: 'warning', title: 'Independent notice' });
  await ui.expandCompaction();
  assert.match(ui.compactions[0].textContent, /Compaction failure/);
  assert.doesNotMatch(ui.compactions[0].textContent, /Independent notice/);
  await ui.notice();
  assert.match(ui.compactions[0].textContent, /Compaction failure/);
  assert.doesNotMatch(ui.container.textContent, /Independent notice/);
});

test('renders both plan formats and streams messages in the child transcript', async t => {
  const ui = await setup(t);
  const session = { id: 'active', name: 'Parent', commands: [], configOptions: [],
    plan: [{ content: 'Old checklist', priority: 'high', status: 'pending' }],
    plans: [{ type: 'markdown', planId: 'new', content: '**New plan**' }] };
  const child = { id: 'child', name: 'Worker', commands: [], configOptions: [], plan: [],
    plans: [{ type: 'markdown', planId: 'new', content: 'Child tasks' }],
    subagent: { sessionId: 'child', parentId: 'active', state: { state: 'running' } } };
  const reviewer = { ...child, id: 'reviewer', name: 'Reviewer', plans: [],
    subagent: { sessionId: 'reviewer', parentId: 'active', state: { state: 'idle', stopReason: 'end_turn' } } };
  await ui.receive('acp:session:update', 'active', [session, child, reviewer]);
  await ui.message({ sessionUpdate: 'tool_call_update', toolCallId: 'lookup', status: 'completed', title: 'Lookup' });
  await ui.message({ sessionUpdate: 'subagent_update', sessionId: 'child' });
  await ui.message({ sessionUpdate: 'subagent_update', sessionId: 'reviewer' });
  const plans = ui.container.querySelector('button[title="Plans"]');
  assert.match(plans.textContent, /0\/1/);
  assert.doesNotMatch(ui.container.textContent, /Old checklist/);
  await React.act(async () => plans.click());
  assert.match(ui.container.textContent, /Old checklist/);
  const worker = [...ui.container.querySelectorAll('.envim-collapse')].find(row => row.querySelector('button')?.textContent.includes('Worker'));
  assert.ok(worker.querySelector('button .mantine-Loader-root'));
  assert.match(worker.textContent, /Child tasks/);
  assert.equal(ui.container.querySelector('strong').textContent, 'New plan');
  await ui.message({ sessionUpdate: 'session_message_chunk', messageId: 'same', content: { type: 'text', text: '**Hello' } }, 'child');
  await ui.message({ sessionUpdate: 'session_message', messageId: 'same', senderSessionId: 'active', recipientSessionId: 'child' }, 'child');
  await ui.message({ sessionUpdate: 'session_message_chunk', messageId: 'same', content: { type: 'text', text: ' world**' } }, 'child');
  await ui.message({ sessionUpdate: 'session_message', messageId: 'same', content: [{ type: 'text', text: 'Parent transcript' }] });
  const messages = [...ui.container.querySelectorAll('[data-kind="session_message"]')];
  assert.equal(messages.length, 2);
  const childMessage = messages.find(message => message.textContent.includes('Parent → Worker'));
  assert.equal(childMessage.querySelector('strong').textContent, 'Hello world');
  assert.match(messages.find(message => message !== childMessage).textContent, /Parent transcript/);
  assert.ok(worker.querySelector('.envim-collapse').compareDocumentPosition(childMessage) & window.Node.DOCUMENT_POSITION_FOLLOWING);
  await ui.receive('acp:session:update', 'active', [session, {
    ...child, subagent: { ...child.subagent, state: { state: 'idle', stopReason: 'cancelled' } }
  }, reviewer]);
  const history = [...ui.container.querySelectorAll('button')].find(button => button.textContent.includes('1 tool call, 2 subagents'));
  assert.equal(history.getAttribute('aria-expanded'), 'false');
  assert.doesNotMatch(ui.container.textContent, /Hello world/);
  await React.act(async () => history.click());
  const finishedWorker = [...ui.container.querySelectorAll('button')].find(button => button.textContent.includes('Worker'));
  assert.match(finishedWorker.textContent, /Cancelled/);
  assert.match(ui.container.textContent, /Lookup/);
  assert.match(ui.container.textContent, /Reviewer/);
  const parentMessage = messages.find(message => message !== childMessage);
  assert.ok(history.compareDocumentPosition(parentMessage) & window.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.equal(finishedWorker.querySelector('.mantine-Loader-root'), null);
  assert.equal(finishedWorker.getAttribute('aria-expanded'), 'false');
  assert.doesNotMatch(ui.container.textContent, /Hello world/);
  await React.act(async () => finishedWorker.click());
  assert.match(ui.container.textContent, /Hello world/);
});

test('an unreported subagent status does not split a group of completed tool runs', async t => {
  const ui = await setup(t);
  const root = { id: 'active', name: 'Parent', commands: [], configOptions: [], plan: [] };
  const child = { ...root, id: 'child', name: 'Worker', subagent: { parentId: 'active', sessionId: 'child' } };
  await ui.receive('acp:session:update', 'active', [root, child]);
  await ui.message({ sessionUpdate: 'tool_call', toolCallId: 'start', title: 'Start worker', status: 'completed',
    content: [{ type: 'session', sessionId: 'child' }] });
  await ui.message({ sessionUpdate: 'subagent_update', sessionId: 'child' });
  await ui.message({ sessionUpdate: 'tool_call', toolCallId: 'wait', title: 'Wait', status: 'completed' });
  const group = [...ui.container.querySelectorAll('button')].find(button => button.textContent.includes('2 tool calls, 1 subagent'));
  assert.ok(group);
  assert.doesNotMatch(group.textContent, /Finished|Completed/);
  await React.act(async () => group.click());
  assert.doesNotMatch(ui.container.textContent, /Status unknown/);
  const start = [...ui.container.querySelectorAll('button')].find(button => button.textContent.includes('Start worker'));
  await React.act(async () => start.click());
  assert.match(ui.container.textContent, /Session Worker/);
});

test('v2 shows user-action waits and sends individual background cancellation', async t => {
  const ui = await setup(t);
  const session = { id: 'active', name: 'Demo', commands: [], configOptions: [], plan: [], activity: 'requires_action' };
  await ui.receive('acp:status:changed', { protocolVersion: 2, status: 'processing', sessionId: session.id });
  await ui.receive('acp:session:update', session.id, [session]);
  assert.equal(ui.container.querySelector('[aria-label="Running"]'), null);
  await ui.receive('acp:status:changed', { protocolVersion: 2, status: 'connected', sessionId: session.id });
  await ui.receive('acp:session:update', session.id, [{ ...session, activity: 'idle', background: [
    { id: 'demo-test', type: 'tool_call', label: 'Demo test', cancel: true },
    { id: 'observer', type: 'subagent', label: 'Observer' },
  ] }]);
  const chip = ui.container.querySelector('button[title="Background work"]');
  assert.match(chip.textContent, /2/);
  await React.act(async () => chip.click());
  assert.match(ui.container.textContent, /Background work/);
  assert.equal(ui.container.querySelector('[aria-label="Stop Observer"]'), null);
  const stop = ui.container.querySelector('[aria-label="Stop Demo test"]');
  assert.ok(stop);
  await React.act(async () => stop.click());
  assert.ok(ui.sent.some(event => JSON.stringify(event) === JSON.stringify(['acp:background:cancel', 'active', 'tool_call', 'demo-test'])));
  await ui.receive('acp:session:update', session.id, [{ ...session, activity: 'idle', background: [] }]);
  assert.doesNotMatch(ui.container.textContent, /Background work/);
  assert.equal(ui.container.querySelector('button[title="Background work"]'), null);
});

test('the existing Stop agent menu item works during ACP authentication', async t => {
  const ui = await setup(t);
  await ui.receive('acp:status:changed', { status: 'authenticating', protocolVersion: 2 });
  const settings = ui.container.querySelector('[aria-label="Settings"]');
  await React.act(async () => settings.dispatchEvent(new window.MouseEvent("mouseover", { bubbles: true })));
  await React.act(async () => new Promise(resolve => setTimeout(resolve, 200)));
  const stop = [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent.includes('Stop agent'));
  assert.ok(stop);
  await React.act(async () => stop.click());
  assert.ok(ui.sent.some(([event]) => event === 'acp:agent:stop'));
});

test('the session list distinguishes input wait from idle and counts background work as running', async t => {
  const ui = await setup(t);
  const active = { id: 'active', name: 'Active session', loaded: true, commands: [], configOptions: [], plan: [], activity: 'idle' };
  const other = { ...active, id: 'other', name: 'Other session', activity: 'running' };
  await ui.receive('acp:status:changed', { status: 'connected', protocolVersion: 2, sessionId: active.id });
  await ui.receive('acp:session:update', active.id, [active, other]);
  const selector = ui.container.querySelector('button[title="Active session"]');
  await React.act(async () => selector.dispatchEvent(new window.MouseEvent("mouseover", { bubbles: true })));
  await React.act(async () => new Promise(resolve => setTimeout(resolve, 200)));

  const row = () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent.includes(other.name));
  const icon = label => row().querySelector(`[aria-label="${label}"]`);
  assert.ok(icon('Running').querySelector('.mantine-Loader-root'));
  const name = row().querySelector('[title="Other session"]');
  assert.ok(icon('Running').compareDocumentPosition(name) & window.Node.DOCUMENT_POSITION_FOLLOWING);
  await ui.receive('acp:session:update', active.id, [active, { ...other, activity: 'requires_action' }]);
  assert.ok(icon('Waiting for input'));
  await ui.receive('acp:session:update', active.id, [active, { ...other, activity: 'idle' }]);
  assert.equal(icon('Idle').textContent, '');
  await ui.receive('acp:session:update', active.id, [active, { ...other, activity: 'unknown' }]);
  assert.equal(row().querySelector('[role="img"]'), null);

  const background = [{ id: 'demo-test', type: 'tool_call', label: 'Demo test' }];
  await ui.receive('acp:session:update', active.id, [active, { ...other, activity: 'idle', background }]);
  assert.ok(icon('Running'));
  assert.equal(icon('Idle'), null);
  assert.ok(row().querySelector('[title="Background work"]'));
  await ui.receive('acp:session:update', active.id, [active, { ...other, activity: 'requires_action', background }]);
  assert.ok(icon('Waiting for input'));
  assert.equal(icon('Running'), null);
  assert.equal(ui.container.querySelector('button[title="Active session"] .mantine-Badge-root'), null);
});

test('notifications are queued unless that session is on screen, and Open switches only when needed', async t => {
  const ui = await setup(t);
  const { NotificationComponent } = ui.load('renderer/components/notification');
  const attention = document.createElement('div');
  document.body.append(attention);
  const root = createRoot(attention);
  const render = () => React.act(async () => root.render(React.createElement(MantineProvider, { env: 'test', theme }, React.createElement(NotificationComponent))));
  const receive = async (workspaceId, sessionId, kind, source = 'agent') => {
    await React.act(async () => ui.globalHandlers.get('app:notification')(workspaceId, { source, sessionId, name: sessionId ?? 'Neovim', kind, detail: '' }));
    await render();
  };
  const queued = () => ui.app.notifications.map(item => `${item.workspaceId}:${item.sessionId ?? item.source}:${item.kind}`);
  assert.deepEqual(ui.app.acp.sessions, { workspace: 'active' });
  await render();

  await receive('workspace', 'active', 'done');
  assert.deepEqual(queued(), ['workspace:active:done']);
  ui.app.acp = { ...ui.app.acp, visible: true };
  await render();
  assert.deepEqual(queued(), []);

  await receive('workspace', 'active', 'waiting');
  await receive('workspace', 'other', 'waiting');
  await receive('workspace', 'other', 'done');
  assert.deepEqual(queued(), ['workspace:other:done']);

  const row = [...document.querySelectorAll('.mantine-NavLink-root')].find(link => link.textContent.includes('other'));
  await React.act(async () => row.click());
  assert.deepEqual(ui.sent.at(-1), ['workspace', 'acp:session:switch', 'other']);

  await receive('workspace', undefined, 'waiting', 'neovim');
  await receive('other', undefined, 'waiting', 'neovim');
  assert.deepEqual(queued(), ['workspace:other:done', 'other:neovim:waiting']);
  const sentCount = ui.sent.length;
  const neovim = [...document.querySelectorAll('.mantine-NavLink-root')].find(link => link.textContent.includes('Neovim'));
  await React.act(async () => neovim.click());
  assert.equal(ui.sent.length, sentCount);
  await React.act(async () => root.unmount());
});

test('app errors are listed without a workspace and Open only dismisses them', async t => {
  const ui = await setup(t);
  const { NotificationComponent } = ui.load('renderer/components/notification');
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const render = () => React.act(async () => root.render(React.createElement(MantineProvider, { env: 'test', theme }, React.createElement(NotificationComponent))));
  const error = async detail => {
    await React.act(async () => ui.globalHandlers.get('app:notification')('', { source: 'app', name: 'Settings', kind: 'error', detail }));
    await render();
  };
  ui.app.workspaceId = '';
  ui.app.workspaces = {};
  await render();

  await error('Error: first\n    at stack');
  await error('Error: second');
  await error('Error: first\n    at stack');
  assert.deepEqual(ui.app.notifications.map(item => item.detail), ['Error: second', 'Error: first\n    at stack']);
  assert.ok(ui.app.notificationOpen);

  const rows = [...document.querySelectorAll('.mantine-NavLink-root')];
  assert.equal(rows.length, 2);
  assert.equal(rows[1].getAttribute('title'), 'Error: first\n    at stack');
  const sentCount = ui.sent.length;
  await React.act(async () => rows[1].click());
  assert.deepEqual(ui.app.notifications.map(item => item.detail), ['Error: second']);
  assert.equal(ui.sent.length, sentCount);
  await React.act(async () => root.unmount());
});
