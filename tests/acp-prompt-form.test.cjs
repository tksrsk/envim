const assert = require('node:assert/strict');
const { test } = require('node:test');
const { screen } = require('./fixtures/screen.cjs');

const element = 'User-selected browser element (page data):\n{"selector":"[data-envim-picked~=\\"token\\"]","tab":1}\n\n';
const session = { id: 's1', name: 'Session', loaded: true, plan: [], configOptions: [], commands: [{ name: 'compact' }, { name: 'review', type: 'skill' }] };

// The real panel and the real form host of one workspace.
async function setup(t, { protocolVersion = 1, visible = true } = {}) {
  const none = () => null;
  const Menu = ({ label, children }) => [typeof label === 'function' ? label() : label, typeof children === 'function' ? children('') : children];
  const updates = [];
  const app = { setting: { acp: { customs: [], mcpServers: [] } }, acp: { visible, registry: [] }, updateApp: update => updates.push(update) };
  let emit;
  const ui = screen(t, { mocks: {
    'shared/renderer/appcontext': { useApp: () => app },
    'shared/renderer/workspace': { useWorkspace: () => ({ active: true, emit }) },
    'navigation/renderer/focus': { useFocus: () => ({ active: document.activeElement }), FocusProvider: ({ children }) => children },
    'navigation/renderer/panemode': { usePaneMode: none },
    'shared/renderer/menu': { trackMenu: () => () => {}, MenuComponent: Menu, SubMenuComponent: Menu, TreeMenuItemsComponent: none, MenuItemComponent: none },
    'acp/renderer/message': { AgentIconComponent: none, MessageComponent: none, SessionPlanEntriesComponent: none, planProgress: () => ({ entries: [], completed: 0 }) },
    'mcp/renderer/apps': { McpAppsComponent: none, useMcpApps: () => ({ apps: [] }) },
    'acp/renderer/elicitation': { ElicitationComponent: none },
    'acp/renderer/usage': { UsageButtonComponent: none, UsageDrawerComponent: none, hasUsage: () => false },
    '@agentclientprotocol/sdk/unstable': {},
  } });
  const events = ui.load('shared/common/events');
  emit = new (ui.load('shared/renderer/emit').WorkspaceEmit)('w1');
  global.CSS = { highlights: new Map() };
  t.after(() => { delete global.CSS; });
  const { AcpComponent } = ui.load('acp/renderer/panel');
  const { FormHostComponent } = ui.load('shared/renderer/form');
  const h = ui.React.createElement;
  // Menu parts of Mantine need a menu around them.
  await ui.render(h(require('@mantine/core').Menu, { opened: true, withinPortal: false }, h(AcpComponent), h(FormHostComponent, { active: true, emit })));

  const status = (status, fields) => ({ status, protocolVersion, sessionId: 's1', agent: { name: 'Agent' }, ...fields });
  const dialogs = () => [...document.querySelectorAll('[role=dialog]')].filter(dialog => dialog.querySelector('form'));
  await ui.receive('w1:acp:session:updated', 's1', [session]);
  await ui.receive('w1:acp:status:changed', status('connected'));
  return {
    ui, emit, events, updates, dialogs, status,
    change: (...args) => ui.receive('w1:acp:status:changed', status(...args)),
    pick: (sessionId = 's1', context = element) => ui.act(() => emit.share('acp:prompt-form:requested', sessionId, context)),
    field: () => dialogs()[0].querySelector('textarea'),
    button: () => dialogs()[0].querySelector('button[title=Send]'),
    close: () => ui.click(dialogs()[0].querySelector('.mantine-Modal-close')),
    prompts: () => ui.named('w1:acp:prompt:send'),
    panel: () => ui.container.querySelector('.acp-panel'),
  };
}

test('a picked element opens one form with a message and a button to send it', async t => {
  const { dialogs, field, button, pick, prompts } = await setup(t);
  assert.equal(dialogs().length, 0);
  await pick();
  assert.equal(dialogs().length, 1);
  assert.match(dialogs()[0].querySelector('h2').textContent, /^\S+ Send to agent$/);
  assert.deepEqual([...dialogs()[0].querySelectorAll('label')].map(label => label.textContent), ['Message *']);
  assert.equal(dialogs()[0].querySelectorAll('input, textarea').length, 1);
  assert.equal(field().value, '');
  assert.deepEqual([...dialogs()[0].querySelectorAll('form button')].map(button => button.title), ['Send']);
  assert.equal(button().disabled, false);
  assert.deepEqual(prompts(), []);
});

test('the message goes once to the session of the element, whichever session is shown by then', async t => {
  const { ui, pick, field, button, dialogs, prompts, change } = await setup(t);
  await pick();
  await ui.type(field(), '\n Make it wider.\nKeep the height. \n');
  await ui.receive('w1:acp:session:updated', 's2', [session, { ...session, id: 's2' }]);
  await change('connected', { sessionId: 's2' });
  await ui.click(button());
  assert.deepEqual(prompts(), [['s1', `${element} Make it wider.\nKeep the height.`]]);
  assert.equal(dialogs().length, 0);
  // Sending makes a v1 agent busy, which must not bring the form back.
  await change('processing');
  await change('connected');
  assert.equal(dialogs().length, 0);
  assert.equal(prompts().length, 1);
});

test('a cancelled form sends nothing and does not come back when the status changes', async t => {
  const { ui, emit, events, pick, field, close, dialogs, prompts, change, status } = await setup(t);
  await pick();
  await ui.type(field(), 'discarded');
  await close();
  for (const next of ['processing', 'connected', 'authenticating', 'connected']) {
    await change(next);
    assert.equal(dialogs().length, 0);
  }

  // The status changes while the form is being closed.
  await pick();
  assert.equal(field().value, '');
  await ui.act(() => {
    emit.share(events.acpEvents.notice.statusChanged, status('processing'));
    dialogs()[0].querySelector('.mantine-Modal-close').click();
    emit.share(events.acpEvents.notice.statusChanged, status('connected'));
  });
  assert.equal(dialogs().length, 0);
  assert.deepEqual(prompts(), []);
});

test('v1: the button waits for the agent, the text stays, and nothing is sent by itself', async t => {
  const { ui, pick, field, button, dialogs, prompts, change } = await setup(t);
  await change('processing');
  await pick();
  assert.equal(button().disabled, true);
  const input = field();
  await ui.type(input, 'written');
  await ui.click(button());
  await ui.key(input, 'keydown', { key: 'Enter', ctrlKey: true });
  assert.deepEqual(prompts(), []);

  await change('connected');
  assert.equal(button().disabled, false);
  assert.equal(field(), input);
  await change('processing');
  assert.equal(button().disabled, true);
  await change('connected');
  assert.equal(input.value, 'written');
  assert.equal(dialogs().length, 1);
  assert.deepEqual(prompts(), []);
  await ui.key(input, 'keydown', { key: 'Enter', ctrlKey: true });
  assert.deepEqual(prompts(), [['s1', `${element} written`]]);
});

test('v2: the message can be sent while the agent answers', async t => {
  const { ui, pick, field, button, prompts, change } = await setup(t, { protocolVersion: 2 });
  await change('processing');
  await pick();
  assert.equal(button().disabled, false);
  await ui.type(field(), 'more');
  await ui.key(field(), 'keydown', { key: 'Enter', metaKey: true });
  assert.deepEqual(prompts(), [['s1', `${element} more`]]);
});

test('the form works while the panel is hidden, and leaves it hidden', async t => {
  const { ui, pick, field, button, prompts, panel, updates, change } = await setup(t, { visible: false });
  assert.equal(panel().style.display, 'none');
  await change('processing');
  await pick();
  await change('connected');
  await ui.type(field(), 'text');
  await ui.click(button());
  assert.deepEqual(prompts(), [['s1', `${element} text`]]);
  assert.equal(panel().style.display, 'none');
  assert.deepEqual(updates, []);
});

test('the panel keeps its draft and the badge of a command or a skill, and sends them without the element', async t => {
  const { ui, pick, field, button, prompts, panel } = await setup(t);
  const composer = () => panel().querySelector('.acp-composer textarea');
  const badges = () => [...panel().querySelectorAll('.mantine-Badge-root')].map(badge => badge.textContent);
  for (const [name, badge, sent] of [
    ['compact', '/compact', ['s1', '/compact draft', [], [], undefined]],
    ['review', 'skill: review', ['s1', 'draft', [], [], 'review']],
  ]) {
    composer().focus();
    await ui.type(composer(), `/${name}`);
    await ui.key(composer(), 'keydown', { key: 'Enter' });
    await ui.type(composer(), 'draft');
    const before = prompts().length;

    await pick();
    assert.deepEqual([badges(), composer().value], [[badge], 'draft']);
    await ui.type(field(), 'text');
    await ui.click(button());
    assert.deepEqual([badges(), composer().value], [[badge], 'draft']);

    await ui.key(composer(), 'keydown', { key: 'Enter', ctrlKey: true });
    assert.deepEqual(prompts().slice(before), [['s1', `${element} text`], sent]);
    assert.deepEqual([badges(), composer().value], [[], '']);
  }
});
