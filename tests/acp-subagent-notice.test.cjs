const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { project, root } = require('./fixtures/load.cjs');

const logic = project()('app/renderer/notificationlogic');
const { itemKey, childText, visibleItems, suppressed, resolve } = logic;

// A notification of a request of a subagent. The session and the name are those of the parent, as main sends them.
const child = (id, request = 'permission', extra = {}) => ({
  workspaceId: 'w', source: 'agent', sessionId: 'root', name: 'Root', kind: 'waiting', detail: `Detail ${id}`,
  childSessionId: id, childName: `Worker ${id}`, childRequest: request, ...extra,
});
const plainItem = (kind = 'waiting', extra = {}) => ({ workspaceId: 'w', source: 'agent', sessionId: 'root', name: 'Root', kind, detail: '', ...extra });
const keys = items => items.map(item => item.childSessionId ?? `${item.kind}:${item.detail}`);

// ---- itemKey ----

test('AC9.3.1 itemKey: two subagents of the same parent do not share a key, one subagent does', () => {
  assert.notEqual(itemKey(child('a')), itemKey(child('b')));
  assert.equal(itemKey(child('a')), itemKey(child('a', 'input', { detail: 'other' })));
});

test('NFR5.3 itemKey: a notification that is not of a subagent keeps its old key rules', () => {
  assert.equal(itemKey(plainItem('waiting', { detail: 'x' })), itemKey(plainItem('waiting', { detail: 'y' })));
  assert.equal(itemKey(plainItem('done')), itemKey(plainItem('waiting')));
  assert.notEqual(itemKey(plainItem('error', { detail: 'x' })), itemKey(plainItem('error', { detail: 'y' })));
  assert.notEqual(itemKey(plainItem('waiting')), itemKey(plainItem('waiting', { workspaceId: 'v' })));
  assert.notEqual(itemKey(plainItem('waiting')), itemKey(plainItem('waiting', { sessionId: 'other' })));
  assert.notEqual(itemKey(plainItem('waiting')), itemKey(plainItem('waiting', { source: 'neovim' })));
});

test('AC9.3.1 itemKey: a subagent of another workspace is another key', () => {
  assert.notEqual(itemKey(child('a')), itemKey(child('a', 'permission', { workspaceId: 'v' })));
});

// ---- childText ----

test('AC9.1.1 childText: a permission request reads "<name> is asking for permission: <detail>"', () => {
  assert.equal(childText(child('a', 'permission', { childName: 'Reviewer', detail: 'Run ls' })), 'Reviewer is asking for permission: Run ls');
});

test('AC9.1.2 childText: an input request reads "<name> needs input: <detail>"', () => {
  assert.equal(childText(child('a', 'input', { childName: 'Reviewer', detail: 'Which file?' })), 'Reviewer needs input: Which file?');
});

test('AC9.1.1 AC9.1.2 childText: an empty detail gives the fixed words', () => {
  assert.equal(childText(child('a', 'permission', { childName: 'R', detail: '' })), 'R is asking for permission: Asking for permission');
  assert.equal(childText(child('a', 'input', { childName: 'R', detail: '' })), 'R needs input: Asking for input');
});

test('AC9.1.1 childText: an empty or missing name gives Agent', () => {
  assert.equal(childText(child('a', 'permission', { childName: '' })), 'Agent is asking for permission: Detail a');
  assert.equal(childText(child('a', 'input', { childName: undefined })), 'Agent needs input: Detail a');
});

test('NFR2.2 childText: markup in the name and the detail stays text', () => {
  assert.equal(childText(child('a', 'permission', { childName: '<b>x</b>', detail: '<img src=x>' })), '<b>x</b> is asking for permission: <img src=x>');
});

// ---- visibleItems ----

test('AC9.3.1 visibleItems: three subagent notifications are all shown', () => {
  const items = [child('a'), child('b'), child('c')];
  const { shown, hidden } = visibleItems(items);
  assert.deepEqual(keys(shown), ['a', 'b', 'c']);
  assert.equal(hidden, 0);
});

test('AC9.3.1 visibleItems: four subagent notifications show the newest three and count one hidden', () => {
  const { shown, hidden } = visibleItems([child('a'), child('b'), child('c'), child('d')]);
  assert.deepEqual(keys(shown), ['b', 'c', 'd']);
  assert.equal(hidden, 1);
});

test('AC9.3.1 visibleItems: when a shown one goes, the newest hidden one comes back and the order is kept', () => {
  const items = [child('a'), child('b'), child('c'), child('d'), child('e')];
  assert.equal(visibleItems(items).hidden, 2);
  const afterD = items.filter(item => item.childSessionId !== 'd');
  assert.deepEqual(keys(visibleItems(afterD).shown), ['b', 'c', 'e']);
  assert.equal(visibleItems(afterD).hidden, 1);
  const afterAll = items.filter(item => !['c', 'd', 'e'].includes(item.childSessionId));
  assert.deepEqual(keys(visibleItems(afterAll).shown), ['a', 'b']);
  assert.equal(visibleItems(afterAll).hidden, 0);
});

test('AC9.3.1 visibleItems: notifications that are not of a subagent are not counted and keep their place', () => {
  const info = plainItem('info', { detail: 'i' });
  const done = plainItem('done');
  const items = [info, child('a'), done, child('b'), child('c'), child('d'), plainItem('error', { detail: 'e' })];
  const { shown, hidden } = visibleItems(items);
  assert.equal(hidden, 1);
  assert.deepEqual(keys(shown), ['info:i', 'done:', 'b', 'c', 'd', 'error:e']);
  assert.equal(shown[0], info);
});

test('NFR1.5 visibleItems: with no subagent notification the same array is shown', () => {
  const items = [plainItem('done'), plainItem('error', { detail: 'e' })];
  const result = visibleItems(items);
  assert.equal(result.shown, items);
  assert.equal(result.hidden, 0);
  const empty = [];
  assert.equal(visibleItems(empty).shown, empty);
});

test('NFR1.1 visibleItems: the input is not changed and each element is read at most twice', () => {
  const items = Array.from({ length: 10 }, (_, index) => child(`c${index}`));
  const copy = items.map(item => ({ ...item }));
  const reads = new Map();
  const proxy = new Proxy(items, { get: (target, key, receiver) => {
    if (typeof key === 'string' && /^\d+$/.test(key)) reads.set(key, (reads.get(key) ?? 0) + 1);
    return Reflect.get(target, key, receiver);
  } });
  const { shown, hidden } = visibleItems(proxy);
  assert.deepEqual(keys(shown), ['c7', 'c8', 'c9']);
  assert.equal(hidden, 7);
  assert.deepEqual(items, copy);
  assert.equal(items.length, 10);
  assert.ok([...reads.values()].every(count => count <= 2), JSON.stringify([...reads]));
});

test('NFR1.1 visibleItems: 100 subagent notifications show the newest three', () => {
  const items = Array.from({ length: 100 }, (_, index) => child(`c${index}`));
  const { shown, hidden } = visibleItems(items);
  assert.deepEqual(keys(shown), ['c97', 'c98', 'c99']);
  assert.equal(hidden, 97);
});

// ---- suppressed ----

const context = (extra = {}) => ({ current: 'w', visible: true, sessionId: 'root', viewingId: undefined, ...extra });

test('AC9.3.3 suppressed: a subagent notification is suppressed while its conversation is shown', () => {
  assert.equal(suppressed(child('a'), context({ viewingId: 'a' })), true);
});

test('AC9.3.3 suppressed: viewing only the conversation of the parent does not suppress a subagent notification', () => {
  assert.equal(suppressed(child('a'), context()), false);
  assert.equal(suppressed(child('a'), context({ viewingId: undefined, sessionId: 'root' })), false);
});

test('AC9.3.3 suppressed: another subagent is not suppressed', () => {
  assert.equal(suppressed(child('a'), context({ viewingId: 'b' })), false);
});

test('AC9.3.3 suppressed: another workspace, a hidden panel and no workspace do not suppress', () => {
  assert.equal(suppressed(child('a'), context({ viewingId: 'a', current: 'v' })), false);
  assert.equal(suppressed(child('a'), context({ viewingId: 'a', visible: false })), false);
  assert.equal(suppressed(child('a', 'permission', { workspaceId: '' }), context({ viewingId: 'a', current: '' })), false);
});

test('NFR5.3 suppressed: a notification that is not of a subagent keeps the old rule', () => {
  assert.equal(suppressed(plainItem('waiting'), context()), true);
  assert.equal(suppressed(plainItem('done'), context()), true);
  assert.equal(suppressed(plainItem('done', { detail: 'max_tokens' }), context()), false);
  assert.equal(suppressed(plainItem('error', { detail: 'x' }), context()), false);
  assert.equal(suppressed(plainItem('info'), context()), false);
  assert.equal(suppressed(plainItem('waiting', { sessionId: 'other' }), context()), false);
  assert.equal(suppressed(plainItem('waiting', { workspaceId: 'v' }), context()), false);
  assert.equal(suppressed(plainItem('waiting', { source: 'neovim', sessionId: undefined }), context({ visible: false })), true);
  assert.equal(suppressed(plainItem('waiting', { source: 'neovim', sessionId: undefined, workspaceId: 'v' }), context()), false);
  assert.equal(suppressed(plainItem('waiting', { source: 'neovim', sessionId: undefined, workspaceId: '' }), context({ current: '' })), false);
});

test('NFR5.3 suppressed: a viewed subagent does not suppress a notification that is not of a subagent', () => {
  assert.equal(suppressed(plainItem('waiting', { sessionId: 'a' }), context({ viewingId: 'a' })), false);
});

// ---- resolve ----

test('AC9.3.2 resolve: the notification of the workspace and the subagent is removed', () => {
  const items = [child('a'), child('b'), plainItem('done')];
  const next = resolve(items, 'w', 'a');
  assert.deepEqual(keys(next), ['b', 'done:']);
  assert.equal(items.length, 3);
});

test('AC9.3.2 resolve: only the workspace and the subagent are compared, not the parent session', () => {
  const items = [child('a', 'permission', { sessionId: 'someone-else' })];
  assert.deepEqual(resolve(items, 'w', 'a'), []);
});

test('AC9.3.2 resolve: another workspace is not removed', () => {
  const items = [child('a'), child('a', 'permission', { workspaceId: 'v' })];
  assert.deepEqual(items.length, 2);
  const next = resolve(items, 'v', 'a');
  assert.equal(next.length, 1);
  assert.equal(next[0].workspaceId, 'w');
});

test('NFR1.1 NFR1.2 resolve: without a match the same array comes back', () => {
  const items = [child('a'), plainItem('done')];
  assert.equal(resolve(items, 'w', 'zzz'), items);
  assert.equal(resolve(items, 'v', 'a'), items);
  const empty = [];
  assert.equal(resolve(empty, 'w', 'a'), empty);
});

test('AC9.3.2 resolve: a notification that is not of a subagent is never removed by an id', () => {
  const items = [plainItem('waiting', { sessionId: 'a' })];
  assert.equal(resolve(items, 'w', 'a'), items);
  assert.equal(resolve(items, 'w', undefined), items);
});

test('NFR1.1 resolve: each element is read once and the input is not changed', () => {
  const items = Array.from({ length: 10 }, (_, index) => child(`c${index}`));
  const copy = items.map(item => ({ ...item }));
  const reads = new Map();
  const proxy = new Proxy(items, { get: (target, key, receiver) => {
    if (typeof key === 'string' && /^\d+$/.test(key)) reads.set(key, (reads.get(key) ?? 0) + 1);
    return Reflect.get(target, key, receiver);
  } });
  assert.equal(resolve(proxy, 'w', 'c3').length, 9);
  assert.deepEqual(items, copy);
  assert.ok([...reads.values()].every(count => count === 1), JSON.stringify([...reads]));
});

// ---- main side: notify, notifyResolved, unresolved ----

const sent = [];
const loadMain = project({ mocks: {
  'shared/main/emit': { Emit: { share() {}, send: (...args) => sent.push(args) } },
  'shared/main/setting': { Setting: { get: () => ({ acp: { protocol: 'v1' } }) } },
  'shared/main/state': { appState: { updateWorkspace() {} } },
  'mcp/main/servers': { McpServers: { servers: async () => [] } },
  'browser/main/tools/scopes': { browserScopes: { scope: () => ({}), release() {} } },
}, real: ['@agentclientprotocol/sdk', 'crypto', 'os'] });
const { Acp } = loadMain('acp/main/agent');
const { AcpInteractions } = loadMain('acp/main/interactions');
const { appEvents } = loadMain('shared/common/events');

const session = (id, name, parentId) => ({ id, name, plan: [], ...(parentId !== undefined && { subagent: { sessionId: id, parentId } }) });

function agent(sessions) {
  const emit = { on() {}, send() {}, share() {}, update() {} };
  const acp = new Acp({ id: 'workspace', cwd: '/workspace', emit });
  acp.sessions = Object.fromEntries(sessions.map(item => [item.id, item]));
  sent.length = 0;
  return acp;
}
const added = () => sent.filter(([event]) => event === appEvents.notice.notificationAdded).map(([, workspaceId, item]) => [workspaceId, item]);
const resolved = () => sent.filter(([event]) => event === appEvents.notice.notificationResolved).map(([, ...args]) => args);

test('AC9.1.1 notify: a request of a subagent carries the id, the name and the kind of the request, and the parent stays', () => {
  const acp = agent([session('root', 'Root'), session('c1', 'Reviewer', 'root')]);
  acp.notify('waiting', 'Run ls', 'c1', 'permission');
  assert.deepEqual(added(), [['workspace', { source: 'agent', sessionId: 'root', name: 'Root', kind: 'waiting', detail: 'Run ls', childSessionId: 'c1', childName: 'Reviewer', childRequest: 'permission' }]]);
});

test('AC9.1.2 notify: a question of a subagent carries the kind input', () => {
  const acp = agent([session('root', 'Root'), session('c1', 'Reviewer', 'root')]);
  acp.notify('waiting', 'Which file?', 'c1', 'input');
  assert.equal(added()[0][1].childRequest, 'input');
});

test('AC9.1.1 notify: a grandchild names the top session as the parent and itself as the child', () => {
  const acp = agent([session('root', 'Root'), session('c1', 'Reviewer', 'root'), session('g1', 'Helper', 'c1')]);
  acp.notify('waiting', 'x', 'g1', 'permission');
  const [, item] = added()[0];
  assert.equal(item.sessionId, 'root');
  assert.equal(item.childSessionId, 'g1');
  assert.equal(item.childName, 'Helper');
});

test('NFR4.5 notify: a request of the session itself has no child fields', () => {
  const acp = agent([session('root', 'Root'), session('c1', 'Reviewer', 'root')]);
  acp.notify('waiting', 'Run ls', 'root', 'permission');
  assert.deepEqual(added(), [['workspace', { source: 'agent', sessionId: 'root', name: 'Root', kind: 'waiting', detail: 'Run ls' }]]);
});

test('NFR4.5 notify: a subagent without the fourth argument keeps the old notification, like a call without a session', () => {
  const acp = agent([session('root', 'Root'), session('c1', 'Reviewer', 'root')]);
  acp.notify('done', '', 'c1');
  acp.notify('error', 'Failed');
  const [[, first], [, second]] = added();
  assert.deepEqual(first, { source: 'agent', sessionId: 'root', name: 'Root', kind: 'done', detail: '' });
  assert.equal(second.sessionId, undefined);
  assert.ok(!('childSessionId' in second));
});

test('AC9.1.1 notify: an empty name of the subagent is Agent', () => {
  const acp = agent([session('root', 'Root'), session('c1', '', 'root')]);
  acp.notify('waiting', 'x', 'c1', 'permission');
  assert.equal(added()[0][1].childName, 'Agent');
});

test('NFR5.2 notify: a session that is not known gives no notification', () => {
  const acp = agent([session('root', 'Root')]);
  acp.notify('waiting', 'x', 'gone', 'permission');
  assert.deepEqual(added(), []);
});

test('AC9.3.2 notifyResolved: a subagent sends the workspace, the root and the subagent', () => {
  const acp = agent([session('root', 'Root'), session('c1', 'Reviewer', 'root')]);
  acp.notifyResolved('c1');
  assert.deepEqual(resolved(), [['workspace', 'root', 'c1']]);
});

test('AC9.3.2 notifyResolved: it is sent also when the parent is gone', () => {
  const acp = agent([session('c1', 'Reviewer', 'gone')]);
  acp.notifyResolved('c1');
  assert.equal(resolved().length, 1);
  assert.equal(resolved()[0][0], 'workspace');
  assert.equal(resolved()[0][2], 'c1');
  assert.ok(resolved()[0][1]);
});

test('AC9.3.2 notifyResolved: a session that is not a subagent or not known sends nothing', () => {
  const acp = agent([session('root', 'Root')]);
  acp.notifyResolved('root');
  acp.notifyResolved('gone');
  assert.deepEqual(resolved(), []);
});

// The pending requests of the owner `interactions`: calls of the owner are collected in order.
function interactions() {
  const calls = [];
  const owner = {
    state: {}, tool: {}, setState() {}, processToolUpdate() {},
    notify: (...args) => calls.push(['notify', ...args]),
    notifyResolved: id => calls.push(['resolved', id]),
  };
  const pending = new AcpInteractions(owner);
  const signal = new AbortController().signal;
  return {
    calls, pending,
    permission: (sessionId, title = 'Run ls') => { void pending.onRequestPermission({ sessionId, toolCall: { toolCallId: 't', title }, options: [] }, signal); return Object.keys(pending.permission).at(-1); },
    question: (sessionId, message = 'Which file?') => {
      void pending.onCreateElicitation({ mode: 'form', ...(sessionId && { sessionId }), message, requestedSchema: { type: 'object', properties: {} } }, signal);
      return Object.keys(pending.elicitation).at(-1);
    },
    resolved: () => calls.filter(([name]) => name === 'resolved').map(([, id]) => id),
  };
}

test('AC9.1.1 AC9.1.2 onRequestPermission and onCreateElicitation pass the kind of the request to notify', () => {
  const h = interactions();
  h.permission('c1', 'Run ls');
  h.question('c1', 'Which file?');
  assert.deepEqual(h.calls.filter(([name]) => name === 'notify'), [['notify', 'waiting', 'Run ls', 'c1', 'permission'], ['notify', 'waiting', 'Which file?', 'c1', 'input']]);
});

test('NFR5.2 a question without a session in the panel gives no notification and no resolved notice', () => {
  const h = interactions();
  const id = h.question(undefined);
  assert.deepEqual(h.calls, []);
  assert.equal(h.pending.onAcpElicitationReply(id, 'accept', {}), true);
  assert.deepEqual(h.resolved(), []);
});

test('AC9.3.2 a permission that is answered and was the last request of the subagent sends resolved', () => {
  const h = interactions();
  const id = h.permission('c1');
  assert.equal(h.pending.onAcpPermissionReply(id, 'allow'), true);
  assert.deepEqual(h.resolved(), ['c1']);
});

test('AC9.3.2 NFR1.4 a second permission of the same subagent keeps the notice until it is answered too', () => {
  const h = interactions();
  const first = h.permission('c1');
  const second = h.permission('c1');
  h.pending.onAcpPermissionReply(first, 'allow');
  assert.deepEqual(h.resolved(), []);
  h.pending.onAcpPermissionReply(second, 'allow');
  assert.deepEqual(h.resolved(), ['c1']);
});

test('AC9.3.2 NFR1.4 a permission and a question of one subagent: the notice goes when both are answered, in any order', () => {
  const h = interactions();
  const permission = h.permission('c1');
  const question = h.question('c1');
  h.pending.onAcpPermissionReply(permission, 'allow');
  assert.deepEqual(h.resolved(), []);
  h.pending.onAcpElicitationReply(question, 'accept', {});
  assert.deepEqual(h.resolved(), ['c1']);

  const other = interactions();
  const q = other.question('c1');
  const p = other.permission('c1');
  other.pending.onAcpElicitationReply(q, 'decline');
  assert.deepEqual(other.resolved(), []);
  other.pending.onAcpPermissionReply(p, 'allow');
  assert.deepEqual(other.resolved(), ['c1']);
});

test('AC9.3.2 a question that is answered and was the last request sends resolved', () => {
  const h = interactions();
  const id = h.question('c1');
  assert.equal(h.pending.onAcpElicitationReply(id, 'cancel'), true);
  assert.deepEqual(h.resolved(), ['c1']);
});

test('AC9.3.2 a request of another subagent does not keep the notice of this one', () => {
  const h = interactions();
  const mine = h.permission('c1');
  h.permission('c2');
  h.pending.onAcpPermissionReply(mine, 'allow');
  assert.deepEqual(h.resolved(), ['c1']);
});

test('NFR5.2 a reply that finds no request, or has no action, sends nothing', () => {
  const h = interactions();
  const question = h.question('c1');
  assert.equal(h.pending.onAcpPermissionReply('perm_unknown', 'allow'), false);
  assert.equal(h.pending.onAcpElicitationReply('elicit_unknown', 'accept'), false);
  assert.equal(h.pending.onAcpElicitationReply(question, undefined), false);
  assert.deepEqual(h.resolved(), []);
});

test('AC9.3.2 a cancel of the pending requests of a subagent sends resolved once all of them are gone', () => {
  const h = interactions();
  h.permission('c1');
  h.question('c1');
  h.permission('c2');
  h.pending.cancelPendingRequests('c1');
  assert.deepEqual(h.resolved(), ['c1']);
  h.pending.cancelPendingRequests();
  assert.deepEqual(h.resolved(), ['c1', 'c2']);
});

test('NFR1.4 unresolved looks at the permissions and at the questions of the subagent', () => {
  const h = interactions();
  assert.equal(h.pending.unresolved('c1'), false);
  const permission = h.permission('c1');
  assert.equal(h.pending.unresolved('c1'), true);
  assert.equal(h.pending.unresolved('c2'), false);
  const question = h.question('c2');
  assert.equal(h.pending.unresolved('c2'), true);
  h.question(undefined);
  assert.equal(h.pending.unresolved(''), false);
  h.pending.onAcpPermissionReply(permission, 'allow');
  h.pending.onAcpElicitationReply(question, 'cancel');
  assert.equal(h.pending.unresolved('c1'), false);
  assert.equal(h.pending.unresolved('c2'), false);
});

// ---- the list on screen ----

const React = require('react');
const { screen } = require('./fixtures/screen.cjs');

const Context = React.createContext(null);

// The notification list with a small stand-in of the shared state, which writes down what it was asked to change.
function mount(t, { notifications = [], acp = { visible: false }, current = 'w', sessionId = 'root', workspaces, open = true } = {}) {
  const log = [];
  const store = { renders: 0, unchanged: 0, force: undefined };
  const ui = screen(t, {
    mocks: { 'shared/renderer/appcontext': { useApp: () => { store.renders++; return React.useContext(Context); } } },
    answer: (name, ...args) => { log.push(['send', name, ...args]); },
  });
  const updateApp = update => {
    const previous = store.app;
    const next = update(previous);
    if (next === previous) { store.unchanged++; return false; }
    store.app = next;
    if (previous.notificationOpen && !next.notificationOpen) log.push(['closed']);
    if (next.notifications.length < previous.notifications.length) log.push(['removed']);
    if (!previous.acp.visible && next.acp.visible) log.push(['visible']);
    store.force?.();
    return true;
  };
  store.app = {
    setting: { bookmarks: [] }, acp, notifications, notificationOpen: open, history: false, cwd: '', workspaceId: current, sessionId, updateApp,
    connect: (_setting, bookmark) => log.push(['connect', bookmark]),
    workspaces: workspaces ?? [{ id: 'w', path: '/w', acp: { sessionId: 'root', sessions: [] } }, { id: 'v', path: '/v', acp: { sessionId: 'vroot', sessions: [] } }],
  };
  const { NotificationComponent } = ui.load('app/renderer/notification');
  const { WorkspaceEmit } = ui.load('shared/renderer/emit');
  const { acpEvents } = ui.load('shared/common/events');
  new WorkspaceEmit('w').on(acpEvents.local.subagentView, (...args) => log.push(['view', ...args]));
  new WorkspaceEmit('v').on(acpEvents.local.subagentView, (...args) => log.push(['view-v', ...args]));
  function Host() {
    const [, force] = React.useReducer(count => count + 1, 0);
    store.force = force;
    return React.createElement(Context.Provider, { value: { ...store.app } }, React.createElement(NotificationComponent));
  }
  const dropdown = () => ui.window.document.querySelector('.mantine-Popover-dropdown');
  const rows = () => [...dropdown()?.querySelectorAll('[data-child-notice]') ?? []];
  return Object.assign(ui, {
    store, log, rows, dropdown,
    start: () => ui.render(React.createElement(Host)),
    bell: () => ui.container.querySelector('[aria-label="Notifications"]'),
    open: row => [...row.querySelectorAll('button')].find(button => button.textContent === 'Open'),
    dismiss: row => row.querySelector('[aria-label="Dismiss notification"]'),
    add: (workspaceId, item) => ui.receive('app:notification:added', workspaceId, item),
    ids: () => store.app.notifications.map(item => item.childSessionId ?? item.kind),
    uiIcons: ui.load('shared/renderer/icons').uiIcons,
  });
}
// The notification as main sends it.
const sentChild = (id, request = 'permission', extra = {}) => {
  const { workspaceId, ...rest } = child(id, request, extra);
  return rest;
};

test('AC9.1.1 AC9.1.3 a request of a subagent is one row with the sentence, Open and Dismiss notification', async t => {
  const ui = mount(t);
  await ui.start();
  await ui.add('w', sentChild('a', 'permission', { childName: 'Reviewer', detail: 'Run ls' }));
  const [row] = ui.rows();
  assert.ok(row);
  assert.ok(row.textContent.includes('Root'));
  assert.ok(row.textContent.includes('Reviewer is asking for permission: Run ls'));
  assert.equal(ui.open(row).tagName, 'BUTTON');
  assert.equal(ui.dismiss(row).tagName, 'BUTTON');
  assert.equal(ui.dismiss(row).textContent, ui.uiIcons.close);
  assert.equal(row.getAttribute('title'), null);
  assert.equal(row.querySelector('[title]'), null);
});

test('AC9.1.2 a question of a subagent reads "needs input"', async t => {
  const ui = mount(t);
  await ui.start();
  await ui.add('w', sentChild('a', 'input', { childName: 'Reviewer', detail: '' }));
  assert.ok(ui.rows()[0].textContent.includes('Reviewer needs input: Asking for input'));
});

test('NFR2.1 a click on the row does not open it and does not remove it', async t => {
  const ui = mount(t);
  await ui.start();
  await ui.add('w', sentChild('a'));
  const before = ui.log.length;
  await ui.click(ui.rows()[0]);
  await ui.click(ui.rows()[0].querySelector('p, div, span'));
  assert.equal(ui.log.length, before);
  assert.deepEqual(ui.ids(), ['a']);
});

test('AC9.3.1 NFR2.5 four requests show three rows and "+1 more"; removing a shown one brings the hidden one back', async t => {
  const ui = mount(t);
  await ui.start();
  for (const id of ['a', 'b', 'c', 'd']) await ui.add('w', sentChild(id));
  assert.equal(ui.rows().length, 3);
  assert.deepEqual(ui.rows().map(row => row.textContent.includes('Worker a')), [false, false, false]);
  assert.ok(ui.dropdown().textContent.includes('+1 more'));
  assert.deepEqual(ui.ids(), ['a', 'b', 'c', 'd']);

  await ui.click(ui.dismiss(ui.rows()[0]));
  assert.deepEqual(ui.ids(), ['a', 'c', 'd']);
  assert.equal(ui.rows().length, 3);
  assert.ok(ui.rows()[0].textContent.includes('Worker a'));
  assert.ok(!ui.dropdown().textContent.includes('more'));
});

test('AC9.3.1 five requests say "+2 more", and "+N more" is plain text that cannot be pressed', async t => {
  const ui = mount(t);
  await ui.start();
  for (const id of ['a', 'b', 'c', 'd', 'e']) await ui.add('w', sentChild(id));
  const more = [...ui.dropdown().querySelectorAll('*')].find(element => element.children.length === 0 && element.textContent === '+2 more');
  assert.ok(more);
  assert.equal(more.closest('button'), null);
  assert.equal(more.closest('[aria-hidden="true"]'), null);
  assert.equal(ui.dropdown().querySelectorAll('button').length, 6);
});

test('AC9.3.1 requests that are not of a subagent are not limited and keep their place', async t => {
  const ui = mount(t);
  await ui.start();
  await ui.add('w', { source: 'agent', sessionId: 'other', name: 'Other', kind: 'waiting', detail: '' });
  for (const id of ['a', 'b', 'c', 'd']) await ui.add('w', sentChild(id));
  await ui.add('w', { source: 'agent', sessionId: 'x', name: 'X', kind: 'error', detail: 'Failed' });
  assert.equal(ui.rows().length, 3);
  assert.equal(ui.dropdown().querySelectorAll('.mantine-NavLink-root').length, 2);
  assert.ok(ui.dropdown().textContent.includes('+1 more'));
});

test('AC9.3.2 NFR1.2 the resolved notice removes the notification of the workspace and the subagent', async t => {
  const ui = mount(t);
  await ui.start();
  await ui.add('w', sentChild('a'));
  await ui.add('w', sentChild('b'));
  await ui.receive('app:notification:resolved', 'w', 'root', 'a');
  assert.deepEqual(ui.ids(), ['b']);
  await ui.receive('app:notification:resolved', 'w', 'gone-parent', 'b');
  assert.deepEqual(ui.ids(), []);
});

test('NFR1.2 a resolved notice without a match does not change the shared state', async t => {
  const ui = mount(t);
  await ui.start();
  await ui.add('w', sentChild('a'));
  const before = ui.store.app;
  const unchanged = ui.store.unchanged;
  await ui.receive('app:notification:resolved', 'w', 'root', 'zzz');
  await ui.receive('app:notification:resolved', 'v', 'root', 'a');
  assert.equal(ui.store.app, before);
  assert.equal(ui.store.unchanged, unchanged + 2);
  assert.deepEqual(ui.ids(), ['a']);
});

test('AC9.3.2 a resolved notice that comes before the notification adds nothing', async t => {
  const ui = mount(t);
  await ui.start();
  await ui.receive('app:notification:resolved', 'w', 'root', 'a');
  assert.deepEqual(ui.ids(), []);
});

test('AC9.3.4 a notification stays until it is opened, dismissed, resolved or viewed', async t => {
  const ui = mount(t);
  await ui.start();
  await ui.add('w', sentChild('a'));
  await new Promise(resolve => setTimeout(resolve, 300));
  await ui.receive('acp:status:changed', { status: 'connected' });
  assert.deepEqual(ui.ids(), ['a']);
});

test('AC9.3.3 a request of the subagent whose conversation is shown is not listed', async t => {
  const ui = mount(t, { acp: { visible: true, viewingId: 'a' } });
  await ui.start();
  await ui.add('w', sentChild('a'));
  await ui.add('w', sentChild('b'));
  assert.deepEqual(ui.ids(), ['b']);
});

test('AC9.3.3 the parent conversation alone does not suppress a request of a subagent', async t => {
  const ui = mount(t, { acp: { visible: true }, sessionId: 'root' });
  await ui.start();
  await ui.add('w', sentChild('a'));
  assert.deepEqual(ui.ids(), ['a']);
});

test('AC9.3.3 a request of a subagent in another workspace is listed', async t => {
  const ui = mount(t, { acp: { visible: true, viewingId: 'a' } });
  await ui.start();
  await ui.add('v', { ...sentChild('a'), sessionId: 'vroot' });
  assert.deepEqual(ui.ids(), ['a']);
});

test('AC9.3.3 a request of a subagent is listed while the panel is hidden', async t => {
  const hidden = mount(t, { acp: { visible: false, viewingId: 'a' } });
  await hidden.start();
  await hidden.add('w', sentChild('a'));
  assert.deepEqual(hidden.ids(), ['a']);
});

test('AC9.3.3 a listed request goes when its subagent is viewed afterwards, and the state stays when nothing is viewed', async t => {
  const ui = mount(t);
  await ui.start();
  await ui.add('w', sentChild('a'));
  await ui.add('w', sentChild('b'));
  await ui.act(() => ui.store.app.updateApp(app => ({ ...app, acp: { ...app.acp, visible: true } })));
  assert.deepEqual(ui.ids(), ['a', 'b']);
  await ui.act(() => ui.store.app.updateApp(app => ({ ...app, acp: { ...app.acp, viewingId: 'b' } })));
  assert.deepEqual(ui.ids(), ['a']);
  const before = ui.store.app;
  const unchanged = ui.store.unchanged;
  await ui.act(() => ui.store.app.updateApp(app => ({ ...app, workspaceId: 'v' })));
  await ui.act(() => ui.store.app.updateApp(app => ({ ...app, workspaceId: 'w' })));
  assert.ok(ui.store.unchanged >= unchanged);
  assert.deepEqual(ui.ids(), ['a']);
  assert.notEqual(ui.store.app, before);
});

test('NFR5.3 the old rule stays for a notification that is not of a subagent', async t => {
  const ui = mount(t, { acp: { visible: true, viewingId: 'a' }, sessionId: 'root' });
  await ui.start();
  await ui.add('w', { source: 'agent', sessionId: 'root', name: 'Root', kind: 'waiting', detail: '' });
  await ui.add('w', { source: 'agent', sessionId: 'root', name: 'Root', kind: 'done', detail: '' });
  await ui.add('w', { source: 'agent', sessionId: 'a', name: 'Root', kind: 'waiting', detail: '' });
  assert.deepEqual(ui.ids(), ['waiting']);
  assert.equal(ui.store.app.notifications[0].sessionId, 'a');
});

test('NFR1.3 a change of the viewed subagent with nothing to remove leaves the shared state as it is', async t => {
  const ui = mount(t, { acp: { visible: true } });
  await ui.start();
  await ui.add('w', sentChild('a'));
  const before = ui.store.app.notifications;
  await ui.act(() => ui.store.app.updateApp(app => ({ ...app, acp: { ...app.acp, viewingId: 'zzz' } })));
  assert.equal(ui.store.app.notifications, before);
});

test('AC9.2.1 Open: closes the list, removes the notification, shows the panel, switches the parent, then views the subagent', async t => {
  const ui = mount(t, { workspaces: [{ id: 'w', path: '/w', acp: { sessionId: 'other', sessions: [] } }, { id: 'v', path: '/v', acp: { sessionId: 'vroot' } }] });
  await ui.start();
  await ui.add('w', sentChild('a'));
  ui.log.length = 0;
  await ui.click(ui.open(ui.rows()[0]));
  assert.deepEqual(ui.log, [['closed'], ['removed'], ['visible'], ['send', 'w:acp:session:switch', 'root'], ['view', 'a', 'root']]);
  assert.deepEqual(ui.ids(), []);
});

test('AC9.2.1 Open: no switch when the workspace is on the parent already, and no visible change when it is shown', async t => {
  const ui = mount(t, { acp: { visible: true } });
  await ui.start();
  await ui.add('w', sentChild('a'));
  ui.log.length = 0;
  await ui.click(ui.open(ui.rows()[0]));
  assert.deepEqual(ui.log, [['closed'], ['removed'], ['view', 'a', 'root']]);
});

test('AC9.2.1 Open: a subagent of another workspace connects to it first and sends the events to it', async t => {
  const ui = mount(t);
  await ui.start();
  await ui.add('v', { ...sentChild('a'), sessionId: 'p2' });
  assert.ok(ui.rows()[0].textContent.includes('/v'));
  ui.log.length = 0;
  await ui.click(ui.open(ui.rows()[0]));
  assert.deepEqual(ui.log, [['closed'], ['removed'], ['connect', '/v'], ['visible'], ['send', 'v:acp:session:switch', 'p2'], ['view-v', 'a', 'p2']]);
});

test('AC9.1.3 Dismiss notification removes only the notification and sends nothing', async t => {
  const ui = mount(t);
  await ui.start();
  await ui.add('w', sentChild('a'));
  await ui.add('w', sentChild('b'));
  ui.log.length = 0;
  await ui.click(ui.dismiss(ui.rows()[0]));
  assert.deepEqual(ui.ids(), ['b']);
  assert.deepEqual(ui.log, [['removed']]);
});

test('NFR2.4 Dismiss notification of the last row puts the focus on the bell', async t => {
  const ui = mount(t);
  await ui.start();
  await ui.add('w', sentChild('a'));
  ui.dismiss(ui.rows()[0]).focus();
  await ui.click(ui.dismiss(ui.rows()[0]));
  assert.deepEqual(ui.ids(), []);
  assert.equal(ui.window.document.activeElement, ui.bell());
  assert.equal(ui.store.app.notificationOpen, false);
});

test('NFR2.4 Dismiss notification with other rows left puts the focus on the next row', async t => {
  const ui = mount(t);
  await ui.start();
  for (const id of ['a', 'b', 'c']) await ui.add('w', sentChild(id));
  ui.dismiss(ui.rows()[0]).focus();
  await ui.click(ui.dismiss(ui.rows()[0]));
  assert.deepEqual(ui.ids(), ['b', 'c']);
  assert.equal(ui.window.document.activeElement, ui.open(ui.rows()[0]));
  ui.dismiss(ui.rows()[1]).focus();
  await ui.click(ui.dismiss(ui.rows()[1]));
  assert.equal(ui.window.document.activeElement, ui.open(ui.rows()[0]));
});

test('NFR2.2 markup in the names is shown as text', async t => {
  const ui = mount(t);
  await ui.start();
  await ui.add('w', sentChild('a', 'permission', { name: '<b id="r">Root</b>', childName: '<img id="c" src=x>', detail: '<script>1</script>' }));
  const row = ui.rows()[0];
  assert.equal(row.querySelector('b, img, script'), null);
  assert.ok(row.textContent.includes('<b id="r">Root</b>'));
  assert.ok(row.textContent.includes('<img id="c" src=x> is asking for permission: <script>1</script>'));
});

test('NFR2.4 the list follows the bell in the DOM, with Open before Dismiss notification, and its text wraps', async t => {
  const ui = mount(t);
  await ui.start();
  await ui.add('w', sentChild('a'));
  const [row] = ui.rows();
  assert.ok(ui.container.contains(ui.dropdown()));
  const follows = (from, to) => !!(from.compareDocumentPosition(to) & ui.window.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.ok(follows(ui.bell(), ui.open(row)));
  assert.ok(follows(ui.open(row), ui.dismiss(row)));
  assert.equal(ui.dropdown().style.whiteSpace, 'normal');
});

test('NFR3.1 the words on screen are the fixed English ones', async t => {
  const ui = mount(t);
  await ui.start();
  await ui.add('w', sentChild('a', 'permission', { childName: 'Reviewer', detail: 'Run ls' }));
  await ui.add('w', sentChild('b', 'input', { childName: 'Planner', detail: 'Which file?' }));
  const icon = ui.uiIcons.pending;
  const texts = ui.rows().map(row => row.textContent.split(icon).join('').split(ui.uiIcons.close).join(''));
  assert.deepEqual(texts, ['RootReviewer is asking for permission: Run lsOpen', 'RootPlanner needs input: Which file?Open']);
  assert.equal(ui.dismiss(ui.rows()[0]).getAttribute('aria-label'), 'Dismiss notification');
});

test('NFR1.5 NFR5.3 a notification that is not of a subagent is a row to press, without the two buttons, and opens as before', async t => {
  const ui = mount(t, { workspaces: [{ id: 'w', path: '/w', acp: { sessionId: 'other' } }] });
  await ui.start();
  await ui.add('w', { source: 'agent', sessionId: 'p', name: 'Plain', kind: 'waiting', detail: 'Run ls' });
  assert.equal(ui.rows().length, 0);
  assert.equal(ui.dropdown().querySelectorAll('button').length, 0);
  ui.log.length = 0;
  await ui.click(ui.dropdown().querySelector('.mantine-NavLink-root'));
  assert.deepEqual(ui.log, [['closed'], ['removed'], ['visible'], ['send', 'w:acp:session:switch', 'p']]);
});

test('NFR1.5 a notification that is not of a subagent draws the list no more often than before', async t => {
  const ui = mount(t);
  await ui.start();
  const before = ui.store.renders;
  await ui.add('w', { source: 'agent', sessionId: 'p', name: 'Plain', kind: 'done', detail: 'max_tokens' });
  assert.deepEqual(ui.ids(), ['done']);
  assert.equal(ui.store.renders - before, 1);
});

test('NFR4.3 the new files write no state of a session', () => {
  const states = /["'`](idle|running|requires_action|cancelled|end_turn)["'`]/;
  for (const file of ['app/renderer/notificationlogic.ts', 'app/renderer/notification.tsx']) assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), states, file);
});

test('NFR4.1 NFR4.2 the new code stays small and the logic does not import React', () => {
  for (const file of ['app/renderer/notificationlogic.ts', 'app/renderer/notification.tsx', 'acp/main/agent.ts', 'acp/main/interactions.ts']) {
    assert.ok(fs.readFileSync(path.join(root, file), 'utf8').split('\n').length <= 500, file);
  }
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'app/renderer/notificationlogic.ts'), 'utf8'), /from "react"|@mantine/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'app/renderer/notification.tsx'), 'utf8'), /envim\/acp\//);
});

// (end)
