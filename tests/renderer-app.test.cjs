const assert = require('node:assert/strict');
const { test } = require('node:test');
const { screen } = require('./fixtures/screen.cjs');

const none = () => null;

test('q closes an inactive browser heading once without selecting it or closing a group', async t => {
  const input = { current: null };
  let target;
  const { ui } = await provided(t, ui => {
    const h = ui.React.createElement;
    return h(ui.React.Fragment, null,
      h(ui.load('app/renderer/tabline').TablineComponent, { height: 34, theme: 'dark' }),
      h(ui.load('navigation/renderer/normalmode').NormalModeComponent, { input }));
  }, { mocks: {
    'app/renderer/notification': { NotificationComponent: none },
    'navigation/renderer/focus': { useFocus: () => ({}) },
    'navigation/renderer/cursor': { useCursor: () => ({ page: {}, cell: {}, hit: () => ({ target }) }) },
  } });
  await ui.receive('app:setting:changed', setting(ui));
  await ui.receive('app:state:changed', { ...connected, browser: { selected: 1, groups: [
    { id: 'a', tabs: [tab(1)] }, { id: 'b', tabs: [tab(9)] }, { id: 'c', tabs: [tab(3), tab(4)] },
  ] } });
  await ui.click(ui.container.querySelector('[aria-label=Browser]'));
  await ui.act(() => input.current.focus());
  const tabs = ui.container.querySelectorAll('.workspace-tab');
  target = tabs[1].querySelector('span');
  await ui.key(input.current, 'keydown', { key: 'q' });
  await ui.key(input.current, 'keydown', { key: 'q', repeat: true });
  target = tabs[2];
  await ui.key(input.current, 'keydown', { key: 'q' });
  assert.deepEqual(ui.named('browser:tab:close'), [[9]]);
  assert.deepEqual(ui.named('browser:tab:select'), []);
  assert.ok(document.activeElement === input.current);
});
const setting = (ui, fields = {}) => ui.load('shared/common/setting').settingSchema.parse({ path: 'nvim', bookmarks: [
  { name: 'work/One', path: '/one' }, { name: 'Two', path: '/two' },
], ...fields });
const tab = (id, fields) => ({ id, url: `https://${id}.test/`, title: `Page ${id}`, zoom: 1, loading: false, ...fields });
const connected = { workspaceId: 'w1', workspaces: [{ id: 'w1', path: '/one', acp: { sessionId: 's1', sessions: [{ id: 's1', name: 'Session' }] } }, { id: 'w2', path: '/two' }], browser: { groups: [] } };

async function provided(t, child, options) {
  const ui = screen(t, options);
  const { AppProvider, useApp } = ui.load('shared/renderer/appcontext');
  const view = {};
  function Probe() { Object.assign(view, { app: useApp() }); return child ? child(ui) : null; }
  await ui.render(ui.React.createElement(AppProvider, null, ui.React.createElement(Probe)));
  return { ui, view };
}

test('the application state starts from defaults and follows main', async t => {
  const { ui, view } = await provided(t);
  assert.deepEqual(ui.sent, [['app:window:init']]);
  assert.equal(view.app.setting.path, '');
  assert.equal(view.app.mode, 'editor');
  await ui.receive('app:state:changed', connected);
  await ui.receive('app:setting:changed', setting(ui));
  assert.equal(view.app.sessionId, 's1');
  assert.equal(view.app.setting.path, 'nvim');
  assert.equal(view.app.grid.x2Col(17), 2);
  assert.equal(view.app.grid.row2Y(2), 34);
  view.app.connect(view.app.setting, '/two');
  assert.deepEqual(ui.sent.at(-1).slice(0, 1).concat(ui.sent.at(-1)[2]), ['neovim:connection:open', '/two']);
});

test('a change of the settings is shown and saved, and an invalid one is refused', async t => {
  const { ui, view } = await provided(t);
  await ui.receive('app:setting:changed', setting(ui));
  const change = async fields => {
    let result;
    await ui.act(() => { result = view.app.updateApp(app => ({ ...app, setting: { ...app.setting, ...fields } })); });
    return result;
  };
  assert.equal(await change({ opacity: 10 }), true);
  assert.equal(view.app.setting.opacity, 10);
  assert.equal(ui.named('app:setting:save').length, 1);
  assert.equal(ui.named('app:setting:save')[0][0].opacity, 10);
  assert.equal(await change({ opacity: 101 }), false);
  assert.equal(view.app.setting.opacity, 10);
  assert.equal(ui.named('app:setting:save').length, 1);

  // State of the screen alone is not saved.
  await ui.act(() => { assert.equal(view.app.updateApp(app => app), false); });
  await ui.act(() => { assert.equal(view.app.updateApp(app => ({ ...app, history: true })), true); });
  assert.equal(view.app.history, true);
  assert.equal(ui.named('app:setting:save').length, 1);
});

test('only the result of the last change settles the settings, and never the presets', async t => {
  const answers = [];
  const { ui, view } = await provided(t, undefined, { answer: name => name === 'app:setting:save' ? new Promise(resolve => answers.push(resolve)) : undefined });
  const presets = { '[docker]:box': { type: 'docker', path: 'box' } };
  await ui.receive('app:setting:changed', setting(ui, { presets }));
  const change = opacity => ui.act(() => { view.app.updateApp(app => ({ ...app, setting: { ...app.setting, opacity } })); });
  const saved = opacity => { const { presets: _, ...rest } = setting(ui, { opacity }); return rest; };

  await change(10);
  await change(20);
  await ui.act(() => answers[0](saved(10)));
  assert.equal(view.app.setting.opacity, 20, 'the result of an earlier change is ignored');
  const shown = view.app.setting;
  await ui.act(() => answers[1](saved(20)));
  assert.equal(view.app.setting, shown, 'an equal result draws nothing again');

  await change(30);
  await ui.act(() => answers[2](saved(31)));
  assert.equal(view.app.setting.opacity, 31);
  assert.deepEqual(Object.keys(view.app.setting.presets), ['[docker]:box']);

  await change(40);
  await ui.act(() => answers[3](undefined));
  assert.equal(view.app.setting.opacity, 40, 'a failed save keeps what is shown');
});

test('the workspace and editor contexts belong to one workspace and keep the options Neovim uses', async t => {
  let editor, workspace;
  const { ui } = await provided(t, ui => {
    const { WorkspaceProvider } = ui.load('shared/renderer/workspace');
    const { NeovimWorkspaceProvider, useNeovimWorkspace } = ui.load('neovim/renderer/workspace');
    const { EditorProvider, useEditor } = ui.load('neovim/renderer/editorcontext');
    function Inner() { editor = useEditor(); workspace = useNeovimWorkspace(); return null; }
    return ui.React.createElement(WorkspaceProvider, { active: true, workspaceId: 'w1' },
      ui.React.createElement(NeovimWorkspaceProvider, null, ui.React.createElement(EditorProvider, null, ui.React.createElement(Inner))));
  });
  assert.equal(workspace.active, true);
  assert.equal(workspace.emit.workspaceId, 'w1');
  assert.ok(workspace.canvas && workspace.highlights);
  assert.equal(editor.options.ext_cmdline, true);
  await ui.receive('w1:neovim:option:changed', { ext_cmdline: false });
  await ui.receive('w2:neovim:busy:changed', true);
  await ui.receive('w1:neovim:mode:changed', { short_name: 'i' });
  await ui.receive('w1:neovim:tabline:updated', [{ name: 'a', active: true }], [{ name: 'a', buffer: 1 }]);
  assert.equal(editor.options.ext_cmdline, false);
  assert.equal(editor.options.ext_tabline, true);
  assert.equal(editor.busy, false);
  assert.equal(editor.mode.short_name, 'i');
  assert.equal(editor.tabs.length, 1);
  await ui.act(() => workspace.emit.share('neovim:drag:changed', 3));
  assert.equal(editor.drag, 3);
  assert.equal(ui.named('w1:neovim:drag:changed').length, 0);
});

test('contexts used outside their provider fail loudly', async t => {
  const ui = screen(t);
  const { useApp } = ui.load('shared/renderer/appcontext');
  const { WorkspaceProvider, useWorkspace } = ui.load('shared/renderer/workspace');
  const { useNeovimWorkspace } = ui.load('neovim/renderer/workspace');
  const errors = [];
  class Boundary extends ui.React.Component {
    state = {};
    static getDerivedStateFromError() { return { failed: true }; }
    componentDidCatch(error) { errors.push(error.message); }
    render() { return this.state.failed ? null : this.props.children; }
  }
  t.mock.method(console, 'error', () => {});
  const probe = (hook, key) => ui.React.createElement(Boundary, { key }, ui.React.createElement(() => { hook(); return null; }));
  await ui.render([probe(useApp, 1), probe(useWorkspace, 2),
    ui.React.createElement(WorkspaceProvider, { key: 3, active: true, workspaceId: 'w1' }, probe(useNeovimWorkspace))]);
  assert.deepEqual(errors, ['useApp must be used inside AppProvider', 'useWorkspace must be used inside WorkspaceProvider',
    'useNeovimWorkspace must be used inside NeovimWorkspaceProvider']);
});

test('the setting screen starts Neovim with the edited values and the selected bookmark', async t => {
  const { ui } = await provided(t, ui => ui.React.createElement(ui.load('app/renderer/setting').SettingComponent, { width: 800, height: 600 }));
  await ui.receive('app:setting:changed', setting(ui, { bookmarks: [{ name: 'Two', path: '/two', selected: true }],
    presets: { '[docker]:box': { type: 'docker', path: 'box', opacity: 30 } } }));
  const { container } = ui;
  assert.equal(container.querySelector('input[spellcheck=false]').value, 'nvim');
  assert.match(container.textContent, /\[docker\]:box/);
  await ui.type(container.querySelector('input[spellcheck=false]'), 'other');
  await ui.act(() => container.querySelector('form').requestSubmit());
  const [sent, bookmark] = ui.named('neovim:connection:open')[0];
  assert.deepEqual([sent.type, sent.path, bookmark], ['command', 'other', '/two']);
  assert.deepEqual(sent.font, { size: 16, width: 9, height: 18, lspace: 2, scale: 1 });

  await ui.click(container.querySelector('input[value="[docker]:box"]'));
  await ui.act(() => container.querySelector('form').requestSubmit());
  const [preset] = ui.named('neovim:connection:open')[1];
  assert.deepEqual([preset.type, preset.path, preset.opacity], ['docker', 'box', 30]);
});

test('the title bar switches surfaces and lists browser groups, also those of an agent', async t => {
  const { ui, view } = await provided(t, ui => ui.React.createElement(ui.load('app/renderer/tabline').TablineComponent,
    { height: 34, paddingLeft: 0, paddingRight: 0, theme: 'dark' }), { mocks: { 'app/renderer/notification': { NotificationComponent: none } } });
  await ui.receive('app:setting:changed', setting(ui));
  const { container } = ui;
  await ui.click(container.querySelector('[aria-label=Browser]'));
  assert.deepEqual(ui.named('browser:tab:open'), [['']]);

  await ui.receive('app:state:changed', { ...connected, browser: { selected: 1, groups: [
    { id: 'g1', active: 1, tabs: [tab(1)] }, { id: 'g2', active: 2, sessionId: 's1', tabs: [tab(2), tab(3)] },
  ] } });
  await ui.click(container.querySelector('[aria-label=Browser]'));
  assert.equal(view.app.mode, 'browser');
  const tabs = [...container.querySelectorAll('.workspace-tab')];
  assert.deepEqual(tabs.map(item => [item.textContent.replace(/[^\w ]/g, ''), item.dataset.shared, item.dataset.active]), [['Page 1', undefined, 'true'], ['Session', 'current', undefined]]);
  assert.match(tabs[1].title, /shared with the agent/);
  assert.equal(tabs[0].dataset.tabId, '1');
  assert.equal(tabs[1].dataset.tabId, undefined);
  await ui.click(tabs[1]);
  await ui.click(tabs[0].querySelector('.workspace-tab-close'));
  assert.deepEqual(ui.named('browser:tab:select'), [['group', 'g2']]);
  assert.deepEqual(ui.named('browser:tab:close'), [[1]]);
  assert.match(container.textContent, /One/);
});

test('q over an inactive editor tab child targets its stable tab ID', async t => {
  const ui = require('./fixtures/normal-harness.cjs').harness(t);
  const tab = document.body.appendChild(document.createElement('div'));
  tab.className = 'workspace-tab';
  tab.dataset.tabId = '74';
  const icon = tab.appendChild(document.createElement('i'));
  document.elementFromPoint = () => icon;
  ui.render(false);
  ui.press('q');
  await ui.settle();
  assert.deepEqual(ui.sent, [['neovim:input:send', 'q', 0, 74]]);
  assert.ok(document.activeElement === ui.input.current);
});

test('a bookmark form saves under a clean name and replaces the edited one', async t => {
  const { ui, view } = await provided(t, ui => ui.React.createElement(ui.load('app/renderer/tabline').TablineComponent,
    { height: 34, paddingLeft: 0, paddingRight: 0, theme: 'dark' }), { mocks: { 'app/renderer/notification': { NotificationComponent: none } } });
  await ui.receive('app:setting:changed', setting(ui));
  const { Emit } = ui.load('shared/renderer/emit');
  const reply = (...args) => ui.act(() => Emit.share('app:bookmark:reply', ...args));
  await reply('/one', 'save', { name: '/work//Three/', path: '/three' });
  assert.deepEqual(view.app.setting.bookmarks, [{ name: 'Two', path: '/two', selected: false }, { name: 'work/Three', path: '/three', selected: false }]);
  await reply('/two', 'delete');
  await reply('/three', undefined);
  assert.deepEqual(view.app.setting.bookmarks.map(({ path }) => path), ['/three']);
  assert.equal(ui.named('app:setting:save').length, 2);
});

test('the application shows the setting screen until a workspace exists, and follows theme and surface', async t => {
  const mocks = Object.fromEntries([
    ['navigation/renderer/cursor', { CursorProvider: ({ children }) => children }],
    ['navigation/renderer/focus', { FocusProvider: ({ children }) => children }],
    ['navigation/renderer/normalmode', { NormalModeComponent: none }],
    ['navigation/renderer/uihints', { installUiHints: () => ({ dispose() {} }) }],
    ['navigation/renderer/click', { appClick() {} }],
    ['app/renderer/tabline', { TablineComponent: none }],
    ['shared/renderer/form', { FormHostComponent: none }],
    ['app/renderer/setting', { SettingComponent: () => 'setting screen' }],
    ['neovim/renderer', { NeovimComponent: () => 'neovim screen' }],
    ['browser/renderer/pane', { BrowserPaneComponent: () => 'browser screen' }],
    ['browser/renderer/grouptabs', { GroupTabsComponent: none, selectedTab: ({ groups }) => groups[0] && { group: groups[0], tab: groups[0].tabs[0] } }],
  ]);
  const ui = screen(t, { mocks });
  const { AppProvider } = ui.load('shared/renderer/appcontext');
  const { AppComponent } = ui.load('app/renderer/app');
  await ui.render(ui.React.createElement(AppProvider, null, ui.React.createElement(AppComponent)), false);
  const { container } = ui;
  assert.match(container.textContent, /setting screen/);
  await ui.receive('app:theme:changed', 'light');
  assert.ok(container.querySelector('.theme-light'));
  await ui.receive('app:state:changed', { ...connected, browser: { selected: 1, groups: [{ id: 'g1', tabs: [tab(1)] }] } });
  assert.equal(container.textContent.match(/neovim screen/g).length, 2);
  assert.ok(!container.textContent.includes('browser screen'));
  await ui.receive('browser:surface:revealed');
  assert.match(container.textContent, /browser screen/);
  await ui.receive('app:state:changed', connected);
  assert.ok(!container.textContent.includes('browser screen'));
});

test('the theme keeps the hue of quiet buttons and the focus of the editor', t => {
  const ui = screen(t);
  const { theme } = ui.load('app/renderer/theme');
  const { DEFAULT_THEME, mergeMantineTheme } = require('@mantine/core');
  const merged = mergeMantineTheme(DEFAULT_THEME, theme);
  const color = (variant, color) => merged.variantColorResolver({ variant, color, theme: merged }).color;
  assert.equal(color('subtle', 'violet'), 'var(--mantine-color-violet-text)');
  assert.equal(color('subtle', 'gray'), 'var(--mantine-color-dimmed)');
  let prevented = false;
  merged.components.ActionIcon.defaultProps.onMouseDown({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
});
