const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { project, root } = require('./fixtures/load.cjs');

const logic = project()('acp/renderer/viewinglogic');
const { subagentsOf, isViewable, reconcile, announceChanges } = logic;

const running = { state: 'running' };
const waiting = { state: 'requires_action' };
const idle = (stopReason, error) => ({ state: 'idle', stopReason, ...(error !== undefined && { error }) });

// A session. Without a parent it is a plain session, like the one of the conversation.
const plain = id => ({ id, name: `Name ${id}`, plan: [] });
const child = (id, parentId, state = running, extra = {}) => ({
  id, name: `Name ${id}`, plan: [], subagent: { sessionId: id, parentId, ...(state === undefined ? {} : { state }), ...extra },
});
const ids = sessions => sessions.map(session => session.id);

// ---- subagentsOf, isViewable ----

test('NFR1.2 subagentsOf: children, grandchildren and deeper ones of the root, in the order of the sessions', () => {
  const sessions = [plain('root'), child('a', 'root'), child('b', 'a'), child('c', 'b'), child('d', 'root')];
  assert.deepEqual(ids(subagentsOf('root', sessions)), ['a', 'b', 'c', 'd']);
  assert.deepEqual(ids(subagentsOf('a', sessions)), ['b', 'c']);
});

test('NFR2.5 subagentsOf: a child of another parent, a missing parent and a session without subagent are not included', () => {
  const sessions = [plain('root'), plain('other'), child('a', 'root'), child('x', 'other'), child('y', 'nowhere'), plain('plain-child')];
  assert.deepEqual(ids(subagentsOf('root', sessions)), ['a']);
  assert.deepEqual(ids(subagentsOf('other', sessions)), ['x']);
});

test('NFR1.2 subagentsOf: no root, no sessions and values that are not sessions give an empty list and never throw', () => {
  assert.deepEqual(subagentsOf(undefined, [child('a', 'root')]), []);
  assert.deepEqual(subagentsOf('', [child('a', '')]), []);
  assert.deepEqual(subagentsOf('root', []), []);
  assert.deepEqual(subagentsOf('root', undefined), []);
  assert.deepEqual(subagentsOf('root', [null, 1, 'x', {}, { id: 'z', subagent: null }]), []);
});

test('NFR1.2 NFR2.5 subagentsOf and isViewable: a loop stops and is not a descendant', () => {
  const sessions = [plain('root'), child('a', 'b'), child('b', 'a'), child('self', 'self'), child('ok', 'root')];
  assert.deepEqual(ids(subagentsOf('root', sessions)), ['ok']);
  assert.equal(isViewable('a', 'root', sessions), false);
  assert.equal(isViewable('self', 'root', sessions), false);
});

// A chain: root <- c1 <- c2 ... <- c{n}. c{n} is n steps below the root.
const chain = n => [plain('root'), ...Array.from({ length: n }, (_, i) => child(`c${i + 1}`, i === 0 ? 'root' : `c${i}`))];

test('NFR1.2 NFR2.5 depth 16 is a descendant, depth 17 is not', () => {
  assert.equal(isViewable('c16', 'root', chain(16)), true);
  assert.equal(isViewable('c17', 'root', chain(17)), false);
  assert.equal(isViewable('c16', 'root', chain(17)), true);
  assert.equal(subagentsOf('root', chain(17)).length, 16);
  assert.equal(subagentsOf('root', chain(16)).length, 16);
});

test('AC4.1.2 isViewable: a child and a grandchild are viewable', () => {
  const sessions = [plain('root'), child('a', 'root'), child('b', 'a')];
  assert.equal(isViewable('a', 'root', sessions), true);
  assert.equal(isViewable('b', 'root', sessions), true);
});

test('NFR2.5 isViewable: unknown ids, other parents, no root, no id and the root itself are not viewable', () => {
  const sessions = [plain('root'), plain('other'), child('a', 'root'), child('x', 'other')];
  assert.equal(isViewable('nope', 'root', sessions), false);
  assert.equal(isViewable('x', 'root', sessions), false);
  assert.equal(isViewable('a', undefined, sessions), false);
  assert.equal(isViewable('a', '', sessions), false);
  assert.equal(isViewable(undefined, 'root', sessions), false);
  assert.equal(isViewable('root', 'root', sessions), false);
  assert.equal(isViewable('a', 'root', undefined), false);
  assert.equal(isViewable('a', 'root', [null, 3]), false);
});

// ---- reconcile ----

const tree = [plain('root'), plain('p2'), child('a', 'root'), child('g', 'a'), child('b', 'p2')];
const base = { workspaceActive: true, rootId: 'root', sessions: tree, viewingId: undefined, pending: undefined, now: 1000 };
const open = (childId, parentId, from = 'root', at = 1000) => ({ childId, parentId, from, at });

test('AC9.2.1 reconcile: a pending Open of a child of the current parent is applied and the pending is dropped', () => {
  const result = reconcile({ ...base, pending: open('a', 'root') });
  assert.deepEqual(result, { viewingId: 'a', pending: undefined, changed: true });
});

test('AC9.2.1 reconcile: a grandchild is applied too', () => {
  assert.equal(reconcile({ ...base, pending: open('g', 'root') }).viewingId, 'g');
});

test('NFR2.5 reconcile: the pending is dropped after ten seconds, and kept until then', () => {
  const pending = open('a', 'p2', 'root', 1000);
  assert.equal(reconcile({ ...base, pending, now: 10999 }).pending, pending);
  assert.equal(reconcile({ ...base, pending, now: 11000 }).pending, undefined);
  assert.equal(reconcile({ ...base, pending: open('a', 'root', 'root', 1000), now: 11000 }).viewingId, undefined, 'an expired one is not applied');
});

test('NFR2.5 reconcile: a person who switched to another parent drops the pending', () => {
  const pending = open('a', 'root', 'root');
  const result = reconcile({ ...base, rootId: 'p2', pending });
  assert.equal(result.pending, undefined);
  assert.equal(result.viewingId, undefined);
});

test('AC9.2.1 reconcile: the switch from "from" to the parent keeps the pending until the parent is current', () => {
  const pending = open('a', 'root', 'p2');
  const waiting = reconcile({ ...base, rootId: 'p2', pending });
  assert.equal(waiting.pending, pending);
  assert.equal(waiting.changed, false);
  const done = reconcile({ ...base, rootId: 'root', pending });
  assert.equal(done.viewingId, 'a');
  assert.equal(done.pending, undefined);
});

test('C4 reconcile: a child that is not in the sessions while the parent is, is dropped without a change', () => {
  const result = reconcile({ ...base, pending: open('gone', 'root') });
  assert.deepEqual(result, { viewingId: undefined, pending: undefined, changed: false });
});

test('C4 reconcile: a child that is not in the sessions while the parent is not either, is kept', () => {
  const pending = open('a', 'late', 'late');
  const result = reconcile({ ...base, rootId: 'late', sessions: [child('x', 'root')], pending });
  assert.equal(result.pending, pending);
  assert.equal(result.changed, false);
});

test('NFR2.5 reconcile: a child of another parent is never applied, even when the parent is current', () => {
  const result = reconcile({ ...base, pending: open('b', 'root') });
  assert.equal(result.viewingId, undefined);
  assert.equal(result.pending, undefined);
  assert.equal(result.changed, false);
});

test('NFR2.5 reconcile: a loop and a depth of 17 are never applied', () => {
  const loop = [plain('root'), child('a', 'b'), child('b', 'a')];
  assert.equal(reconcile({ ...base, sessions: loop, pending: open('a', 'root') }).viewingId, undefined);
  assert.equal(reconcile({ ...base, sessions: chain(17), pending: open('c17', 'root') }).viewingId, undefined);
  assert.equal(reconcile({ ...base, sessions: chain(16), pending: open('c16', 'root') }).viewingId, 'c16');
});

test('C3 reconcile: a viewed child that is gone from the sessions is cleared', () => {
  const result = reconcile({ ...base, viewingId: 'a', sessions: [plain('root')] });
  assert.deepEqual(result, { viewingId: undefined, pending: undefined, changed: true });
});

test('C3 reconcile: when the parent was switched, the viewed child of the old parent is cleared', () => {
  const result = reconcile({ ...base, rootId: 'p2', viewingId: 'a' });
  assert.equal(result.viewingId, undefined);
  assert.equal(result.changed, true);
});

test('NFR1.1 reconcile: a viewed child that is still a descendant is kept, and nothing changes', () => {
  assert.deepEqual(reconcile({ ...base, viewingId: 'g' }), { viewingId: 'g', pending: undefined, changed: false });
});

test('NFR1.1 reconcile: applying the child that is already viewed is no change, and the pending is dropped', () => {
  assert.deepEqual(reconcile({ ...base, viewingId: 'a', pending: open('a', 'root') }), { viewingId: 'a', pending: undefined, changed: false });
});

test('C4 reconcile: a pending to a new parent and the clear of the old child happen in one step', () => {
  const result = reconcile({ ...base, rootId: 'p2', viewingId: 'a', pending: open('b', 'p2', 'root') });
  assert.deepEqual(result, { viewingId: 'b', pending: undefined, changed: true });
});

test('NFR5.2 reconcile: with no root the pending is kept and a viewing id is cleared', () => {
  const pending = open('a', 'root', undefined);
  for (const rootId of [undefined, '']) {
    assert.deepEqual(reconcile({ ...base, rootId, pending }), { viewingId: undefined, pending, changed: false });
    assert.deepEqual(reconcile({ ...base, rootId, viewingId: 'a', pending }), { viewingId: undefined, pending, changed: true });
  }
});

test('NFR4.5 reconcile: an inactive workspace changes nothing and keeps the pending', () => {
  const pending = open('a', 'root');
  assert.deepEqual(reconcile({ ...base, workspaceActive: false, viewingId: 'zzz', pending }), { viewingId: 'zzz', pending, changed: false });
  assert.deepEqual(reconcile({ ...base, workspaceActive: false, rootId: undefined, viewingId: 'a', pending }), { viewingId: 'a', pending, changed: false });
});

test('C3 reconcile: a stale viewing id of another workspace is cleared when this workspace becomes active', () => {
  assert.equal(reconcile({ ...base, workspaceActive: true, viewingId: 'from-other-workspace' }).viewingId, undefined);
});

test('NFR2.5 reconcile: the second pending replaces the first one, and it is the one that is applied', () => {
  // The state holds one pending, and a new one is written over it. The function judges the one it is given.
  const second = open('g', 'root', 'root', 1200);
  assert.equal(reconcile({ ...base, pending: second }).viewingId, 'g');
});

test('NFR5.2 reconcile: the same input twice gives the same output, and the input is not changed', () => {
  const input = { ...base, viewingId: 'a', pending: open('g', 'root') };
  const copy = JSON.parse(JSON.stringify(input));
  assert.deepEqual(reconcile(input), reconcile(input));
  assert.deepEqual(JSON.parse(JSON.stringify(input)), copy);
});

// ---- announceChanges ----

const mapOf = (...pairs) => new Map(pairs);

test('NFR1.4 announceChanges: the first update says nothing and gives the states', () => {
  const { next, text } = announceChanges(new Map(), [child('a', 'root', waiting), child('b', 'root', idle('error'))]);
  assert.equal(text, '');
  assert.deepEqual([...next], [['a', 'WAIT'], ['b', 'FAIL']]);
});

test('AC1.2.4 announceChanges: RUN to WAIT is told with the name', () => {
  const { text } = announceChanges(mapOf(['a', 'RUN']), [child('a', 'root', waiting)]);
  assert.equal(text, '1 subagent changed: Name a waiting');
});

test('AC1.2.4 announceChanges: RUN to FAIL is told with the name', () => {
  const { text } = announceChanges(mapOf(['a', 'RUN']), [child('a', 'root', idle('error'))]);
  assert.equal(text, '1 subagent changed: Name a failed');
});

test('NFR2.2 announceChanges: several are counted, the waiting ones come first, then the failed ones, each in the order of the sessions', () => {
  const sessions = [child('f1', 'root', idle('error')), child('w1', 'root', waiting), child('f2', 'root', idle('error')), child('w2', 'root', waiting), child('r', 'root', running)];
  const previous = mapOf(['f1', 'RUN'], ['w1', 'RUN'], ['f2', 'RUN'], ['w2', 'RUN'], ['r', 'RUN']);
  assert.equal(announceChanges(previous, sessions).text, '4 subagents changed: Name w1 waiting, Name w2 waiting, Name f1 failed, Name f2 failed');
});

test('NFR2.2 announceChanges: one is "subagent", two or more are "subagents"', () => {
  const two = announceChanges(mapOf(['a', 'RUN'], ['b', 'RUN']), [child('a', 'root', waiting), child('b', 'root', waiting)]).text;
  assert.match(two, /^2 subagents changed: /);
  const one = announceChanges(mapOf(['a', 'RUN'], ['b', 'RUN']), [child('a', 'root', waiting), child('b', 'root', running)]).text;
  assert.match(one, /^1 subagent changed: /);
});

test('NFR1.4 announceChanges: no change gives an empty text, and so does a change to RUN or DONE', () => {
  assert.equal(announceChanges(mapOf(['a', 'WAIT']), [child('a', 'root', waiting)]).text, '');
  assert.equal(announceChanges(mapOf(['a', 'WAIT']), [child('a', 'root', running)]).text, '');
  assert.equal(announceChanges(mapOf(['a', 'RUN']), [child('a', 'root', idle('end_turn'))]).text, '');
  assert.equal(announceChanges(mapOf(['a', 'RUN']), [child('a', 'root', idle('cancelled'))]).text, '');
});

test('NFR1.4 announceChanges: a new subagent is not told, even when it is already waiting', () => {
  const { text, next } = announceChanges(mapOf(['a', 'RUN']), [child('a', 'root', running), child('new', 'root', waiting)]);
  assert.equal(text, '');
  assert.equal(next.get('new'), 'WAIT');
});

test('NFR1.4 announceChanges: a subagent that is gone is not kept in the next states', () => {
  const { next } = announceChanges(mapOf(['a', 'RUN'], ['gone', 'WAIT']), [child('a', 'root', running)]);
  assert.deepEqual([...next], [['a', 'RUN']]);
});

test('NFR2.2 announceChanges: the name is put in as text, whatever it holds', () => {
  const evil = { ...child('a', 'root', waiting), name: '<img src=x onerror=1> & "q"' };
  assert.equal(announceChanges(mapOf(['a', 'RUN']), [evil]).text, '1 subagent changed: <img src=x onerror=1> & "q" waiting');
});

test('NFR5.2 announceChanges: bad input never throws', () => {
  assert.equal(announceChanges(new Map(), undefined).text, '');
  assert.equal(announceChanges(new Map(), [null, 3, {}]).text, '');
});

// ---- structure ----

test('NFR4.2 NFR4.3 the new files have no React, no state strings, at most 500 lines, and lowercase names', () => {
  for (const file of ['acp/renderer/viewinglogic.ts', 'acp/renderer/viewing.ts', 'acp/renderer/panel.tsx']) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    assert.ok(text.trimEnd().split('\n').length <= 500, file);
    assert.doesNotMatch(text, /["'`](idle|running|requires_action|cancelled|error|end_turn)["'`]/, file);
  }
  const text = fs.readFileSync(path.join(root, 'acp/renderer/viewinglogic.ts'), 'utf8');
  assert.doesNotMatch(text, /from ["']react["']/);
  for (const [, name] of text.matchAll(/from "([^"]+)"/g)) assert.match(name, /^envim\/(shared|acp\/renderer\/status)/, name);
  assert.doesNotMatch(text, /from "\.\.?\//);
});

// ---- panel (rendered with the real React, Mantine, Emit and the rows of U2) ----

const React = require('react');
const { screen } = require('./fixtures/screen.cjs');

const event = 'w1:acp:subagent:view';

// The real panel, the real list of subagents and the real form host, in a workspace "w1". The shared state of the app is
// a small store, so that what the panel writes comes back to it, and the calls of updateApp can be counted.
async function setup(t, { visible = true, active = true, viewingId, registry = [] } = {}) {
  const none = () => null;
  const Menu = ({ label, children }) => [typeof label === 'function' ? label() : label, typeof children === 'function' ? children('') : children];
  const store = { app: { setting: { acp: { customs: [], mcpServers: [] } }, acp: { visible, registry, viewingId }, notifications: [] }, active, calls: 0, listeners: new Set() };
  const notify = () => store.listeners.forEach(listener => listener());
  const subscribe = listener => { store.listeners.add(listener); return () => store.listeners.delete(listener); };
  const updateApp = update => {
    store.calls++;
    const next = update(store.app);
    if (next === store.app) return false;
    store.app = next;
    notify();
    return true;
  };
  const renders = [];
  const lists = [];
  const layers = { normal: { current: null } };
  let emit;
  const mocks = {
    'shared/renderer/appcontext': { useApp: () => ({ ...React.useSyncExternalStore(subscribe, () => store.app), updateApp }) },
    'shared/renderer/workspace': { useWorkspace: () => ({ active: React.useSyncExternalStore(subscribe, () => store.active), emit }) },
    'navigation/renderer/focus': { useFocus: () => ({ active: document.activeElement, layers }), FocusProvider: ({ children }) => children },
    'navigation/renderer/panemode': { usePaneMode: none },
    'shared/renderer/menu': { trackMenu: () => () => {}, MenuComponent: Menu, SubMenuComponent: Menu, TreeMenuItemsComponent: none, MenuItemComponent: none },
    'acp/renderer/message': {
      AgentIconComponent: none, SessionPlanEntriesComponent: none, SessionPlansComponent: none, planProgress: () => ({ entries: [], completed: 0 }),
      MessageComponent: React.memo(props => { renders.push(props); return React.createElement('div', { 'data-conversation': props.sessionId }, `conversation ${props.sessionId}`); }),
    },
    'acp/renderer/elicitation': { ElicitationComponent: none, requestElicitation() {} },
    'acp/renderer/usage': { UsageButtonComponent: none, UsageDrawerComponent: none, hasUsage: () => false },
    '@agentclientprotocol/sdk/unstable': {},
  };
  const ui = screen(t, { mocks });
  emit = new (ui.load('shared/renderer/emit').WorkspaceEmit)('w1');
  const events = ui.load('shared/common/events');
  // Records what the panel gives to the list, and gives it to the real one.
  const real = ui.load('acp/renderer/subagent');
  mocks['acp/renderer/subagent'] = { ...real, SubagentList: props => { lists.push(props.sessions); return React.createElement(real.SubagentList, props); } };

  let scrolls = 0;
  ui.window.HTMLElement.prototype.scrollIntoView = () => { scrolls++; };
  global.CSS = { highlights: new Map() };
  t.after(() => { delete global.CSS; });
  const { AcpComponent } = ui.load('acp/renderer/panel');
  const { FormHostComponent } = ui.load('shared/renderer/form');
  const h = React.createElement;
  await ui.render(h(require('@mantine/core').Menu, { opened: true, withinPortal: false }, h(AcpComponent), h(FormHostComponent, { active: true, emit })));

  const $ = selector => ui.container.querySelector(selector);
  const $$ = selector => [...ui.container.querySelectorAll(selector)];
  const api = {
    ui, store, renders, lists, layers, emit, events, $, $$,
    get scrolls() { return scrolls; },
    sessions: (list, sessionId = 'root') => ui.receive('w1:acp:session:updated', sessionId, list),
    status: sessionId => ui.receive('w1:acp:status:changed', { status: 'connected', protocolVersion: 1, sessionId, agent: { name: 'Agent' } }),
    open: (childId, parentId) => ui.act(() => emit.share(events.acpEvents.local.subagentView, childId, parentId)),
    setActive: value => ui.act(() => { store.active = value; notify(); }),
    strip: () => $('.subagent-strip'),
    row: id => $(`[data-subagent-id="${id}"]`),
    main: id => $(`[data-subagent-id="${id}"] [data-subagent-open]`),
    crumb: () => $('.subagent-breadcrumb'),
    live: () => $('[aria-atomic="true"]'),
    conversation: () => $('[data-conversation]')?.getAttribute('data-conversation'),
    box: () => $('[data-conversation]').parentElement,
    viewing: () => store.app.acp.viewingId,
    // The panel is shown with a current session and the given sessions.
    start: async (list, sessionId = 'root') => { await api.status(sessionId); await api.sessions(list, sessionId); },
    escape: () => ui.act(() => layers.acp.clearSearch()),
  };
  return api;
}

const top = plain('root');
const list = (...children) => [top, ...children];

test('AC2.5.1 no subagent: no button of the strip, no list, and no strip for it', async t => {
  const ui = await setup(t);
  await ui.start(list());
  assert.equal(ui.strip(), null);
  assert.equal(ui.$('.acp-status-strip'), null);
  assert.equal(ui.$('.subagent-list'), null);
});

test('AC2.3.1 AC6.1.4 with subagents the strip has the Subagents button, and it opens and closes the list with the keyboard keys of a button', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root'), child('b', 'root', waiting)));
  assert.ok(ui.$('.acp-status-strip'));
  assert.equal(ui.strip().getAttribute('title'), 'Subagents');
  assert.match(ui.strip().getAttribute('aria-label'), /^Subagents, \d of 2 finished$/);
  assert.doesNotMatch(ui.strip().textContent, /Subagents/);
  assert.equal(ui.strip().tagName, 'BUTTON');
  assert.equal(ui.strip().getAttribute('aria-expanded'), 'false');
  assert.equal(ui.$('.subagent-list'), null);
  await ui.ui.click(ui.strip());
  assert.equal(ui.strip().getAttribute('aria-expanded'), 'true');
  assert.deepEqual(ui.$$('[data-subagent-id]').map(item => item.getAttribute('data-subagent-id')), ['a', 'b']);
  await ui.ui.click(ui.strip());
  assert.equal(ui.$('.subagent-list'), null);
});

test('AC2.3.1 only one drawer is open: the list closes when Plans or Background work opens', async t => {
  const ui = await setup(t);
  const withPlan = { ...top, plan: [{ content: 'x', status: 'pending', priority: 'medium' }], background: [{ id: 'x', type: 'terminal', label: 'make' }] };
  await ui.start([withPlan, child('a', 'root')]);
  await ui.ui.click(ui.strip());
  assert.ok(ui.$('.subagent-list'));
  await ui.ui.click(ui.$('button[title="Background work"]'));
  assert.equal(ui.$('.subagent-list'), null);
  assert.equal(ui.strip().getAttribute('aria-expanded'), 'false');
});

test('AC7.1.2 the strip has no button for background work or for the number of running children that nothing reports', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root'), child('b', 'root')));
  assert.equal(ui.$('button[title="Background work"]'), null);
  assert.deepEqual(ui.$$('.acp-status-strip button').map(button => button.className.includes('subagent-strip')), [true]);
});

test('AC2.5.1 when the last subagent is gone, the strip, the button and the open list are gone', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root')));
  await ui.ui.click(ui.strip());
  assert.ok(ui.$('.subagent-list'));
  await ui.sessions(list());
  assert.equal(ui.strip(), null);
  assert.equal(ui.$('.subagent-list'), null);
  // The next subagent does not find the list open.
  await ui.sessions(list(child('b', 'root')));
  assert.equal(ui.strip().getAttribute('aria-expanded'), 'false');
});

test('AC4.1.2 AC4.3.1 choosing a row shows the conversation of the subagent, with the breadcrumb, and the list stays open', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root', running, {}), child('b', 'root')));
  assert.equal(ui.conversation(), 'root');
  assert.equal(ui.crumb(), null);
  await ui.ui.click(ui.strip());
  await ui.ui.click(ui.main('a'));
  assert.equal(ui.viewing(), 'a');
  assert.equal(ui.conversation(), 'a');
  assert.ok(ui.crumb());
  assert.equal(ui.crumb().querySelector('button').textContent, '<');
  assert.equal(ui.crumb().querySelector('button').getAttribute('aria-label'), 'Back to parent conversation');
  assert.equal(ui.crumb().querySelector('[aria-current=page]').textContent, 'Name a');
  assert.ok(ui.$('.subagent-list'), 'the list stays open');
  assert.equal(ui.main('a').getAttribute('aria-current'), 'true');
  assert.equal(ui.main('b').hasAttribute('aria-current'), false);
  // Another row: the conversation moves from child to child.
  await ui.ui.click(ui.main('b'));
  assert.equal(ui.viewing(), 'b');
  assert.equal(ui.conversation(), 'b');
});

test('AC4.1.2 NFR1.1 choosing the row that is already viewed changes nothing and writes nothing', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root')));
  await ui.ui.click(ui.strip());
  await ui.ui.click(ui.main('a'));
  const calls = ui.store.calls;
  await ui.ui.click(ui.main('a'));
  assert.equal(ui.store.calls, calls);
  assert.equal(ui.viewing(), 'a');
});

test('AC6.1.1 the breadcrumb of a failed subagent shows its reason, or No reason given', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root', idle('error', { message: 'Out of tokens' })), child('b', 'root', idle('error'))));
  await ui.ui.click(ui.strip());
  await ui.ui.click(ui.main('a'));
  assert.match(ui.crumb().textContent, /Out of tokens/);
  await ui.ui.click(ui.main('b'));
  assert.match(ui.crumb().textContent, /No reason given/);
});

test('AC4.2.1 AC6.1.4 the breadcrumb goes back to the parent conversation, and the scroll position of the parent is restored', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root'), child('b', 'root')));
  ui.box().scrollTop = 120;
  await ui.ui.click(ui.strip());
  await ui.ui.click(ui.main('a'));
  assert.equal(ui.box().scrollTop, 0, 'the child starts at the top');
  ui.box().scrollTop = 40;
  await ui.ui.click(ui.main('b'));
  await ui.ui.click(ui.crumb().querySelector('button'));
  assert.equal(ui.viewing(), undefined);
  assert.equal(ui.conversation(), 'root');
  assert.equal(ui.crumb(), null);
  assert.equal(ui.box().scrollTop, 120, 'from a child to a child, the parent position is not forgotten');
});

test('AC4.2.1 a grandchild has the same breadcrumb and goes back to the current parent, not to the child in between', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root'), child('g', 'a')));
  await ui.ui.click(ui.strip());
  assert.equal(ui.$$('[data-subagent-id]').length, 2);
  await ui.ui.click(ui.main('g'));
  assert.equal(ui.conversation(), 'g');
  assert.equal(ui.crumb().querySelector('button').textContent, '<');
  assert.equal(ui.crumb().querySelector('[aria-current=page]').textContent, 'Name g');
  await ui.ui.click(ui.crumb().querySelector('button'));
  assert.equal(ui.conversation(), 'root');
});

test('NFR2.4 AC9.2.2 on entering a subagent, the focus goes to its name in the breadcrumb, which is not in the Tab order', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root')));
  await ui.ui.click(ui.strip());
  await ui.ui.click(ui.main('a'));
  const name = ui.crumb().querySelector('[aria-current=page]');
  assert.equal(name.getAttribute('tabindex'), '-1');
  assert.equal(ui.ui.window.document.activeElement, name);
});

test('NFR2.4 AC6.2.1 on going back, the focus returns to the row when the list is open, and to the strip button when it is closed', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root'), child('b', 'root', running, {})));
  await ui.ui.click(ui.strip());
  await ui.ui.click(ui.main('a'));
  await ui.ui.click(ui.crumb().querySelector('button'));
  assert.equal(ui.ui.window.document.activeElement, ui.main('a'));
  // With the list closed: open the child through an Open from outside, then go back.
  await ui.ui.click(ui.strip());
  await ui.open('b', 'root');
  assert.equal(ui.viewing(), 'b');
  await ui.ui.click(ui.crumb().querySelector('button'));
  assert.equal(ui.ui.window.document.activeElement, ui.strip());
});

test('NFR5.2 when the row to go back to is gone and no button is there, the focus is not moved', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root')));
  await ui.open('a', 'root');
  assert.equal(ui.viewing(), 'a');
  const outside = ui.ui.window.document.createElement('button');
  ui.ui.window.document.body.append(outside);
  outside.focus();
  await ui.sessions(list());
  assert.equal(ui.viewing(), undefined);
  assert.equal(ui.ui.window.document.activeElement, outside);
});

test('C3 AC9.2.1 NFR1.1 Open for a child of the current session switches at once and writes the shared state once', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root')));
  const calls = ui.store.calls;
  await ui.open('a', 'root');
  assert.equal(ui.viewing(), 'a');
  assert.equal(ui.conversation(), 'a');
  assert.equal(ui.store.calls - calls, 1);
  assert.equal(ui.ui.listening(event), true);
});

test('C4 AC9.2.1 Open waits for the switch to the parent, and the switch of the person to the parent has the same effect', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'p2'), plain('p2')));
  await ui.open('a', 'p2');
  assert.equal(ui.viewing(), undefined, 'the parent is not the current session yet');
  await ui.status('p2');
  assert.equal(ui.viewing(), 'a');
  assert.equal(ui.conversation(), 'a');
});

test('C4 NFR1.7 the Open handler reads the current session when it is sent, not the one of the first draw', async t => {
  const ui = await setup(t);
  await ui.start(list(plain('p2'), child('a', 'root'), child('b', 'p2')));
  await ui.status('p2');
  // From p2 to root: the pending waits, because the person is where the request came from.
  await ui.open('a', 'root');
  assert.equal(ui.viewing(), undefined);
  await ui.status('root');
  assert.equal(ui.viewing(), 'a');
});

test('C4 NFR2.5 Open for a child that is not in the sessions while the parent is, does nothing and the pending is gone', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root')));
  const calls = ui.store.calls;
  await ui.open('gone', 'root');
  assert.equal(ui.viewing(), undefined);
  assert.equal(ui.store.calls, calls);
  // The child comes later: the old request is not applied.
  await ui.sessions(list(child('gone', 'root')));
  assert.equal(ui.viewing(), undefined);
});

test('C4 NFR2.5 Open for a child of another parent is never applied', async t => {
  const ui = await setup(t);
  await ui.start(list(plain('other'), child('x', 'other')));
  await ui.open('x', 'root');
  assert.equal(ui.viewing(), undefined);
  await ui.status('other');
  assert.equal(ui.viewing(), undefined);
});

test('C4 NFR1.6 a pending Open is dropped after ten seconds, with one timer that is cleared', async t => {
  const ui = await setup(t);
  await ui.start(list(plain('p2'), child('a', 'p2')));
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    await ui.open('a', 'p2');
    await ui.ui.act(() => t.mock.timers.tick(9999));
    await ui.status('p2');
    assert.equal(ui.viewing(), 'a', 'before the end of the time the switch of the parent applies it');
    await ui.ui.click(ui.crumb().querySelector('button'));
    await ui.status('root');
    await ui.open('a', 'p2');
    await ui.ui.act(() => t.mock.timers.tick(10000));
    await ui.status('p2');
    assert.equal(ui.viewing(), undefined, 'ten seconds later the pending was dropped');
  } finally { t.mock.timers.reset(); }
});

test('C4 NFR1.6 the second Open replaces the first one', async t => {
  const ui = await setup(t);
  await ui.start(list(plain('p2'), child('a', 'p2'), child('b', 'p2')));
  await ui.open('a', 'p2');
  await ui.open('b', 'p2');
  await ui.status('p2');
  assert.equal(ui.viewing(), 'b');
});

test('C4 the same Open twice has the same result', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root')));
  await ui.open('a', 'root');
  const calls = ui.store.calls;
  await ui.open('a', 'root');
  assert.equal(ui.viewing(), 'a');
  assert.equal(ui.store.calls, calls);
});

test('AC4.1.2 a row or the back button of the person drops a pending Open', async t => {
  const ui = await setup(t);
  await ui.start(list(plain('p2'), child('a', 'root'), child('b', 'p2')));
  await ui.open('b', 'p2');
  await ui.ui.click(ui.strip());
  await ui.ui.click(ui.main('a'));
  await ui.status('p2');
  assert.equal(ui.viewing(), undefined, 'the person chose a, so b of the old request is not applied; a is not under p2');
});

test('NFR4.5 C3 a panel of a workspace that is not shown writes nothing, and keeps the pending Open', async t => {
  const ui = await setup(t, { active: false });
  await ui.start(list(child('a', 'root')));
  const calls = ui.store.calls;
  await ui.open('a', 'root');
  assert.equal(ui.store.calls, calls);
  assert.equal(ui.viewing(), undefined);
  await ui.setActive(true);
  assert.equal(ui.viewing(), 'a', 'applied when the workspace is shown');
});

test('C3 a stale id of another workspace is cleared by the panel that becomes active, and not by the one that stops being active', async t => {
  const ui = await setup(t, { active: false, viewingId: 'stale' });
  await ui.start(list(child('a', 'root')));
  assert.equal(ui.viewing(), 'stale');
  await ui.setActive(true);
  assert.equal(ui.viewing(), undefined);
  await ui.open('a', 'root');
  await ui.setActive(false);
  assert.equal(ui.viewing(), 'a', 'going away from the workspace writes nothing');
});

test('C3 a viewed subagent that is gone from the sessions is cleared, and the parent conversation is shown', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root'), child('b', 'root')));
  await ui.open('a', 'root');
  await ui.sessions(list(child('b', 'root')));
  assert.equal(ui.viewing(), undefined);
  assert.equal(ui.conversation(), 'root');
  assert.equal(ui.crumb(), null);
});

test('C3 when the person switches the parent session, the viewed subagent is cleared and the new parent is shown', async t => {
  const ui = await setup(t);
  await ui.start(list(plain('p2'), child('a', 'root')));
  await ui.open('a', 'root');
  await ui.status('p2');
  assert.equal(ui.viewing(), undefined);
  assert.equal(ui.conversation(), 'p2');
});

test('C3 when the messages of the viewed subagent are cleared, the id is cleared', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root'), child('b', 'root')));
  await ui.open('a', 'root');
  await ui.ui.receive('w1:acp:message:cleared', ['b']);
  assert.equal(ui.viewing(), 'a');
  await ui.ui.receive('w1:acp:message:cleared', ['x', 'a']);
  assert.equal(ui.viewing(), undefined);
  assert.equal(ui.conversation(), 'root');
});

test('NFR2.3 AC6.1.4 Esc of the normal keys goes back when a subagent is viewed and no search is shown, and only then', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root')));
  const calls = ui.store.calls;
  await ui.escape();
  assert.equal(ui.store.calls, calls, 'with the parent conversation, Esc does nothing');
  await ui.open('a', 'root');
  await ui.escape();
  assert.equal(ui.viewing(), undefined);
  assert.equal(ui.conversation(), 'root');
});

test('NFR2.3 Esc of the normal keys clears a shown search first, and does not go back', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root')));
  await ui.open('a', 'root');
  const input = ui.$('.acp-search input');
  await ui.ui.type(input, 'zzz');
  await ui.ui.key(input, 'keydown', { key: 'Enter' });
  assert.equal(ui.$('.acp-search').hasAttribute('data-visible'), true);
  await ui.escape();
  assert.equal(ui.$('.acp-search').hasAttribute('data-visible'), false);
  assert.equal(ui.viewing(), 'a', 'one Esc does one of the two');
  await ui.escape();
  assert.equal(ui.viewing(), undefined);
});

test('NFR2.3 Esc on a button of the frame goes back once, and does not travel on', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root')));
  await ui.open('a', 'root');
  const calls = ui.store.calls;
  let reached = 0;
  ui.ui.window.document.addEventListener('keydown', () => reached++);
  const button = ui.crumb().querySelector('button');
  await ui.ui.key(button, 'keydown', { key: 'Escape' });
  assert.equal(ui.viewing(), undefined);
  assert.equal(ui.store.calls - calls, 1);
  assert.equal(reached, 0, 'stopPropagation');
});

test('NFR2.3 Esc on the frame and on the normal keys together go back only once', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root')));
  await ui.open('a', 'root');
  const calls = ui.store.calls;
  const button = ui.crumb().querySelector('button');
  await ui.ui.act(async () => {
    button.dispatchEvent(new ui.ui.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    ui.layers.acp?.clearSearch();
  });
  assert.equal(ui.viewing(), undefined);
  assert.equal(ui.store.calls - calls, 1);
});

test('NFR2.3 Esc on the frame does nothing for other keys, for the parent conversation, and in the search field', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root')));
  await ui.ui.click(ui.strip());
  const calls = ui.store.calls;
  await ui.ui.key(ui.main('a'), 'keydown', { key: 'Escape' });
  assert.equal(ui.store.calls, calls, 'the parent conversation: nothing to go back from');
  await ui.open('a', 'root');
  const input = ui.$('.acp-search input');
  await ui.ui.key(ui.crumb().querySelector('button'), 'keydown', { key: 'Enter' });
  assert.equal(ui.viewing(), 'a');
  await ui.ui.key(input, 'keydown', { key: 'Escape' });
  assert.equal(ui.viewing(), 'a', 'the search field keeps its own Esc');
});

test('NFR2.3 the normal keys do not reach the panel when it is not shown', async t => {
  const ui = await setup(t, { visible: false });
  await ui.start(list(child('a', 'root')));
  assert.equal(ui.layers.acp, undefined);
});

test('AC2.3.1 the list closes by itself when all subagents are done, but not when one failed or stopped', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root'), child('b', 'root')));
  await ui.ui.click(ui.strip());
  await ui.sessions(list(child('a', 'root', idle('end_turn')), child('b', 'root')));
  assert.ok(ui.$('.subagent-list'), 'one is still running');
  await ui.sessions(list(child('a', 'root', idle('end_turn')), child('b', 'root', idle('end_turn'))));
  assert.equal(ui.$('.subagent-list'), null);
  for (const failure of [idle('error'), idle('cancelled')]) {
    await ui.sessions(list(child('a', 'root'), child('b', 'root')));
    if (!ui.$('.subagent-list')) await ui.ui.click(ui.strip());
    await ui.sessions(list(child('a', 'root', idle('end_turn')), child('b', 'root', failure)));
    assert.ok(ui.$('.subagent-list'), 'the rows of a failed or a stopped one stay');
  }
});

test('AC2.3.2 the list that the person opens while all are done stays open, and no row is folded', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root', idle('end_turn')), child('b', 'root', idle('end_turn'))));
  await ui.ui.click(ui.strip());
  assert.equal(ui.$$('[data-subagent-id]').length, 2);
  await ui.sessions(list(child('a', 'root', idle('end_turn')), child('b', 'root', idle('end_turn'))));
  assert.equal(ui.$$('[data-subagent-id]').length, 2);
});

test('AC2.3.1 while a subagent is viewed the list does not close, and it closes on going back if all are done', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root'), child('b', 'root')));
  await ui.ui.click(ui.strip());
  await ui.ui.click(ui.main('a'));
  await ui.sessions(list(child('a', 'root', idle('end_turn')), child('b', 'root', idle('end_turn'))));
  assert.ok(ui.$('.subagent-list'), 'still open while viewed');
  await ui.ui.click(ui.crumb().querySelector('button'));
  assert.equal(ui.$('.subagent-list'), null);
  assert.equal(ui.ui.window.document.activeElement, ui.strip(), 'the row is gone, so the focus goes to the strip button');
});

test('AC2.3.1 going back with a failed subagent leaves the list open', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root'), child('b', 'root')));
  await ui.ui.click(ui.strip());
  await ui.ui.click(ui.main('a'));
  await ui.sessions(list(child('a', 'root', idle('end_turn')), child('b', 'root', idle('error'))));
  await ui.ui.click(ui.crumb().querySelector('button'));
  assert.ok(ui.$('.subagent-list'));
});

test('FR4 while a subagent is viewed, Queued of the parent is not shown, and it is back for the parent', async t => {
  const ui = await setup(t);
  await ui.start([{ ...top, queued: [{ id: 'q1', text: 'next prompt' }] }, child('a', 'root')]);
  assert.match(ui.$('.acp-panel').textContent, /Queued/);
  await ui.open('a', 'root');
  assert.doesNotMatch(ui.$('.acp-panel').textContent, /Queued|next prompt/);
  await ui.escape();
  assert.match(ui.$('.acp-panel').textContent, /Queued/);
});

test('FR4 while a subagent is viewed, a new message does not scroll the conversation down; the parent does', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root')));
  const update = { sessionUpdate: 'agent_message_chunk', messageId: 'm', content: { type: 'text', text: 'hi' } };
  await ui.ui.receive('w1:acp:message:added', { sessionId: 'root', update });
  const parent = ui.scrolls;
  assert.ok(parent > 0, 'the parent scrolls down');
  await ui.open('a', 'root');
  const before = ui.scrolls;
  await ui.ui.receive('w1:acp:message:added', { sessionId: 'a', update: { ...update, messageId: 'n' } });
  assert.equal(ui.scrolls, before);
});

test('AC1.2.4 NFR2.1 the status region is one, hidden, polite and atomic, and it is not an alert', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root')));
  assert.equal(ui.$$('[aria-atomic="true"]').length, 1);
  const region = ui.live();
  assert.equal(region.getAttribute('role'), 'status');
  assert.equal(region.getAttribute('aria-live'), 'polite');
  assert.equal(ui.$('[role=alert]'), null);
  assert.equal(region.textContent, '');
  assert.equal(ui.$$('.subagent-strip [role=status]').length, 0);
});

test('AC1.2.4 AC9.3.3 a change to waiting or failed is announced once, and the next update without a change empties the region', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root'), child('b', 'root')));
  assert.equal(ui.live().textContent, '', 'the first update says nothing');
  await ui.sessions(list(child('a', 'root', waiting), child('b', 'root')));
  assert.equal(ui.live().textContent, '1 subagent changed: Name a waiting');
  await ui.sessions(list(child('a', 'root', waiting), child('b', 'root')));
  assert.equal(ui.live().textContent, '');
  await ui.sessions(list(child('a', 'root', waiting), child('b', 'root', idle('error'))));
  assert.equal(ui.live().textContent, '1 subagent changed: Name b failed');
  await ui.sessions(list(child('a', 'root', running), child('b', 'root', idle('error'))));
  assert.equal(ui.live().textContent, '');
});

test('AC9.3.3 the announcement is made even when that subagent is the one that is viewed', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root')));
  await ui.open('a', 'root');
  await ui.sessions(list(child('a', 'root', waiting)));
  assert.equal(ui.live().textContent, '1 subagent changed: Name a waiting');
});

test('NFR2.2 the name in the announcement is text, not HTML', async t => {
  const ui = await setup(t);
  await ui.start(list({ ...child('a', 'root'), name: '<b id="x">bold</b>' }));
  await ui.sessions(list({ ...child('a', 'root', waiting), name: '<b id="x">bold</b>' }));
  assert.equal(ui.live().textContent, '1 subagent changed: <b id="x">bold</b> waiting');
  assert.equal(ui.live().querySelector('b'), null);
});

test('NFR1.1 updates of the sessions without a change of the viewed subagent write nothing', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root'), child('b', 'root')));
  await ui.open('a', 'root');
  const calls = ui.store.calls;
  for (let i = 0; i < 3; i++) await ui.sessions(list(child('a', 'root'), child('b', 'root')));
  await ui.ui.click(ui.strip());
  await ui.ui.click(ui.strip());
  assert.equal(ui.store.calls, calls);
});

test('NFR1.3 the subagents given to the list are the same array while the sessions are the same', async t => {
  const ui = await setup(t);
  const sessions = list(child('a', 'root'));
  await ui.start(sessions);
  await ui.ui.click(ui.strip());
  await ui.status('root');
  await ui.status('root');
  const given = ui.lists.at(-1);
  assert.ok(ui.lists.length >= 3);
  assert.equal(ui.lists.at(-2), given, 'a render that changes no session gives the same array');
  assert.equal(ui.lists.at(-3), given);
  await ui.sessions(list(child('a', 'root')));
  assert.notEqual(ui.lists.at(-1), given, 'a new update of the sessions makes a new one');
});

test('NFR1.5 the drawer and the announcement do not draw the conversation again, and the props stay the same', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root'), child('b', 'root')));
  await ui.ui.click(ui.strip());
  const count = ui.renders.length;
  await ui.ui.click(ui.strip());
  await ui.ui.click(ui.strip());
  assert.equal(ui.renders.length, count, 'the drawer does not draw it again');
  const before = ui.renders.at(-1);
  await ui.sessions(list(child('a', 'root', waiting), child('b', 'root')));
  assert.equal(ui.live().textContent, '1 subagent changed: Name a waiting');
  const after = ui.renders.at(-1);
  assert.equal(after.sessionId, before.sessionId);
  assert.equal(after.messages, before.messages);
});

test('NFR3.1 every text that the panel adds is English and from the list of words', async t => {
  const ui = await setup(t);
  await ui.start(list(child('a', 'root', idle('error', { message: 'Out of tokens' })), child('b', 'root', waiting)));
  await ui.ui.click(ui.strip());
  await ui.ui.click(ui.main('a'));
  await ui.sessions(list(child('a', 'root', idle('error', { message: 'Out of tokens' })), child('b', 'root', waiting)));
  const allowed = [/^\d+\/\d+$/, /^Name [a-z]$/, /^plan /,
    /^Out of tokens$/, /^Waiting for a response$/, /^Cancel$/, /^<$/, /^\d+ subagents? changed: /];
  const texts = [];
  for (const element of ui.$$('.subagent-strip, .subagent-list, .subagent-breadcrumb, [aria-atomic="true"]')) {
    const walker = ui.ui.window.document.createTreeWalker(element, 4);
    // The icons are glyphs of the icon font of the app: they are not words.
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.data.replace(/[\uE000-\uF8FF\u{F0000}-\u{FFFFD}]/gu, '').trim();
      if (text) texts.push(text);
    }
  }
  assert.ok(texts.length > 4);
  for (const text of texts) assert.ok(allowed.some(pattern => pattern.test(text)), `unexpected text: ${text}`);
  assert.ok(texts.every(text => /^[\x20-\x7E…]*$/.test(text)), 'English only');
});
