const assert = require('node:assert/strict');
const { test } = require('node:test');
const { screen } = require('./fixtures/screen.cjs');
const { EventEmitter } = require('node:events');
const { load, normalKeys, harness } = require('./fixtures/normal-harness.cjs');

function pageKeys() {
  const contents = Object.assign(new EventEmitter(), { id: 1, setWindowOpenHandler() {} });
  const calls = [];
  const { BrowserPage } = load('browser/main/page.ts', {
    'envim/navigation/common/normalkeys': normalKeys, electron: {}, dns: {}, 'envim/shared/common/schema': {},
    'envim/shared/main/window': { AppWindow: { win: { webContents: { focus: () => calls.push('focus') } } } },
    'envim/shared/main/emit': { Emit: { on() {} } }, 'envim/browser/main/tools/dialogs': { Dialogs: { track() {} } },
  });
  new BrowserPage(contents, () => {}, () => {}, () => calls.push('normal'));
  return options => {
    calls.length = 0;
    contents.emit('before-input-event', { preventDefault: () => calls.push('consume') },
      { type: 'keyDown', key: ';', code: 'Semicolon', control: true, ...options });
    return calls;
  };
}

test('web Escape and Ctrl+[ are local to the page', () => {
  const press = pageKeys();
  assert.deepEqual(press({ key: 'Escape', control: false }), []);
  assert.deepEqual(press({ key: '[', code: 'BracketLeft' }), []);
});
test('web return focuses the app once even without a composition flag', () => {
  const press = pageKeys();
  assert.deepEqual(press(), ['consume', 'focus', 'normal']);
  assert.deepEqual(press({ type: 'keyUp' }), ['consume']);
});
test('web IME and subsequent repeat never move focus', () => {
  const press = pageKeys();
  assert.deepEqual(press({ isComposing: true }), []);
  assert.deepEqual(press({ key: 'Process' }), []);
  assert.deepEqual(press({ isAutoRepeat: true }), ['consume']);
});
test('web layout fallback leaves Ctrl+M alone', () => {
  const press = pageKeys();
  assert.deepEqual(press({ key: 'm' }), []);
  assert.deepEqual(press({ key: 'Unidentified' }), ['consume', 'focus', 'normal']);
});
test('shared page only starts a pick with lowercase v', t => {
  const h = harness(t);
  h.render(true);
  h.press('l');
  h.press('V');
  assert.equal(h.mode.picking, false);
  assert.equal(window.overlayState.selection.width, window.innerWidth);
  h.press('v');
  assert.equal(h.mode.picking, true);
  assert.equal(window.overlayState.selection, null);
});
test('owned page cannot be closed through normal q', t => {
  const h = harness(t);
  h.render(false, undefined, true);
  h.press('l');
  h.press('q');
  assert.equal(h.sent.length, 0);
});

const engines = [{ name: 'Search', uri: 'https://find.test/?q=${query}', selected: true }, { name: 'Wiki', uri: 'https://wiki.test/', selected: false }];

function setup(t, answer) {
  const app = { workspaceId: 'w1', sessionId: 's1', setting: { searchengines: engines }, updateApp: update => { Object.assign(app, update(app)); return true; } };
  const actions = { calls: [], visual: false, ready: { current: null }, freeze: false, setAnchor: () => { actions.freeze = false; }, cursorPoint: () => ({ x: 1, y: 2 }), onTextKey() {} };
  for (const name of ['focusNormal', 'move']) actions[name] = (...args) => actions.calls.push([name, ...args]);
  // Menus open on hover; the tests look at their content directly.
  const Menu = ({ label, children }) => [typeof label === 'function' ? label() : label, typeof children === 'function' ? children('') : children];
  const ui = screen(t, { answer: name => answer?.(name) ?? (name === 'browser:device:list' ? [] : undefined), mocks: {
    'shared/renderer/appcontext': { useApp: () => app },
    'navigation/renderer/focus': { FocusProvider: ({ children }) => children },
    'navigation/renderer/panemode': { usePaneMode: () => 'green' },
    'browser/renderer/actions': { useBrowserActions: () => actions },
    'shared/renderer/menu': {
      menuOverlaps: () => setup.overlaps, MenuComponent: Menu, SubMenuComponent: Menu,
      MenuItemComponent: ({ children, onClick, rightSection, leftSection, disabled }) => ui.React.createElement('div', { 'data-item': true, onClick, 'data-disabled': disabled || undefined }, leftSection, ui.React.createElement('span', null, children), rightSection),
      TreeMenuItemsComponent: ({ items, render }) => items.map(item => render(item, item.name)),
    },
  } });
  setup.overlaps = false;
  // Menu parts of Mantine need a menu around them.
  const render = element => ui.render(element && ui.React.createElement(require('@mantine/core').Menu, { opened: true, withinPortal: false }, element));
  return { ui, render, app, actions, item: text => [...ui.container.querySelectorAll('[data-item]')].find(item => item.querySelector('span').textContent === text) };
}
const tab = (id, fields) => ({ id, url: `https://${id}.test/`, title: `Page ${id}`, zoom: 1, loading: false, ...fields });
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

async function pane(t, group, current, answer) {
  const h = setup(t, answer);
  const { BrowserPaneComponent } = h.ui.load('browser/renderer/pane');
  await h.render(h.ui.React.createElement(BrowserPaneComponent, { group, tab: current }));
  return { ...h, commands: () => h.ui.named('browser:tab:control').map(([, ...args]) => args) };
}

test('the pane sends the commands of its toolbar for its own tab', async t => {
  const { ui, commands, actions, item } = await pane(t, { id: 'g1', tabs: [tab(1)] }, tab(1));
  const [back, forward, reload] = ui.container.querySelectorAll('button');
  for (const button of [back, forward, reload]) await ui.click(button);
  const [address, search] = ui.container.querySelectorAll('input');
  assert.equal(address.value, 'https://1.test/');
  address.value = 'example';
  await ui.act(() => address.form.requestSubmit());
  search.value = 'word';
  await ui.act(() => search.form.requestSubmit());
  await ui.click(item('DevTools'));
  assert.deepEqual(commands(), [['back'], ['forward'], ['reload'], ['navigate', 'example'], ['find', 'word', true, { x: 1, y: 2 }], ['devtools']]);
  assert.equal(ui.named('browser:tab:control')[0][0], 1);
  assert.deepEqual(actions.calls, [['focusNormal'], ['focusNormal']]);
});

test('the pane reports its area, gives it up, and shares its tab', async t => {
  const { ui, render } = await pane(t, { id: 'g1', tabs: [tab(1)] }, tab(1));
  assert.deepEqual(ui.named('browser:bounds:update'), [[{ x: 0, y: 0, width: 0, height: 0 }, 1]]);
  await ui.click(ui.container.querySelector('[title="Share with the agent"]'));
  assert.deepEqual(ui.named('browser:share:toggle'), [[1, true]]);
  await render(null);
  assert.deepEqual(ui.named('browser:bounds:update').at(-1), [null]);
});

test('events of a tab reach only its pane, and a picked element asks for the form with the session it was picked for', async t => {
  const { ui, actions } = await pane(t, { id: 'g1', sessionId: 's1', active: 2, tabs: [tab(1), tab(2)] }, tab(1));
  assert.ok(ui.container.querySelector('[data-shared=current]'));
  assert.ok(ui.container.querySelector('[inert]'));
  await ui.receive('browser:search:matched:1', { x: 3, y: 4 });
  await ui.receive('browser:search:matched:2', { x: 5, y: 6 });
  await ui.receive('browser:focus:released:1');
  assert.deepEqual(actions.calls, [['move', 3, 4], ['focusNormal']]);
  const requests = [], contexts = [];
  const { WorkspaceEmit } = ui.load('shared/renderer/emit');
  new WorkspaceEmit('w1').on('acp:prompt-form:requested', (...args) => requests.push(args));
  new WorkspaceEmit('w1').on('acp:prompt-context:changed', context => contexts.push(context));
  await ui.receive('browser:element:picked:1', 'token', 's2');
  await ui.receive('browser:element:picked:2', 'token', 's2');
  assert.deepEqual(requests, [['s2', 'User-selected browser element (page data):\n{"selector":"[data-envim-picked~=\\"token\\"]","tab":1}\n\n']]);
  assert.deepEqual(contexts, []);
});

test('a page under a menu is replaced by its picture', async t => {
  const { ui } = await pane(t, { id: 'g1', tabs: [tab(1)] }, tab(1), name => name === 'browser:snapshot:take' ? 'data:image/png;base64,AA' : undefined);
  setup.overlaps = true;
  await ui.act(async () => { document.dispatchEvent(new window.Event('app:menu:changed')); await flush(); });
  assert.equal(ui.container.querySelector('img').src, 'data:image/png;base64,AA');
  await ui.act(async () => { ui.container.querySelector('img').dispatchEvent(new window.Event('load')); await new Promise(resolve => setTimeout(resolve, 60)); });
  assert.deepEqual(ui.named('browser:bounds:update').at(-1), [null, 1]);
  setup.overlaps = false;
  await ui.act(async () => { document.dispatchEvent(new window.Event('app:menu:changed')); await flush(); });
  assert.equal(ui.container.querySelector('img'), null);
});

test('a group shows its tabs, their pictures and which one the agent uses', async t => {
  const h = setup(t, () => undefined);
  const { GroupTabsComponent, selectedTab, draggingTab } = h.ui.load('browser/renderer/grouptabs');
  const group = { id: 'g1', sessionId: 's1', active: 2, tabs: [tab(1), tab(2)] };
  assert.deepEqual(selectedTab({ groups: [group], selected: 2 }), { group, tab: group.tabs[1] });
  assert.equal(selectedTab({ groups: [group], selected: 3 }), undefined);
  await h.render(h.ui.React.createElement(GroupTabsComponent, { group, tab: group.tabs[0] }));
  const items = [...h.ui.container.querySelectorAll('[role=tab]')];
  assert.deepEqual(items.map(item => [item.getAttribute('aria-label'), item.getAttribute('aria-selected'), item.draggable]), [['Page 1', 'true', true], ['Page 2', 'false', false]]);
  await h.ui.click(items[1]);
  assert.deepEqual(h.ui.named('browser:tab:select'), [['tab', 2]]);
  await h.ui.click(items[0].querySelector('button'));
  assert.deepEqual(h.ui.named('browser:share:toggle'), [[1, false]]);
  await h.ui.act(() => items[0].dispatchEvent(new window.Event('dragstart', { bubbles: true })));
  assert.deepEqual(draggingTab.current, { tabId: 1, groupId: 'g1' });
});

test('search engines are chosen, opened, edited and removed', async t => {
  const { ui, app, item } = setup(t);
  const { SearchEngineMenuComponent, useSearchEngines } = ui.load('browser/renderer/engines');
  const navigated = [];
  const Host = () => ui.React.createElement(SearchEngineMenuComponent, { ...useSearchEngines(), url: 'https://wiki.test/', onNavigate: uri => navigated.push(uri), onFocusAddress: () => navigated.push('address') });
  await ui.render(ui.React.createElement(Host));
  await ui.click(item('Wiki'));
  await ui.click(item('Search'));
  assert.deepEqual(navigated, ['https://wiki.test/', 'address']);

  const { Emit } = ui.load('shared/renderer/emit');
  const forms = [];
  Emit.on('app:form:requested', form => forms.push(form));
  await ui.click(item('Wiki').querySelector('button'));
  assert.deepEqual(forms[0].reply, { event: 'browser:engine:reply', via: 'share', args: ['Wiki'] });
  await ui.act(() => Emit.share('browser:engine:reply', 'Wiki', 'save', { name: 'Docs', uri: 'https://docs.test/?${query}' }));
  assert.deepEqual(app.setting.searchengines.map(({ name, selected }) => [name, selected]), [['Docs', true], ['Search', false]]);
  await ui.act(() => Emit.share('browser:engine:reply', 'Docs', 'delete'));
  assert.deepEqual(app.setting.searchengines.map(({ name }) => name), ['Search']);
});

test('devices are listed once per window and grouped by vendor', async t => {
  const { ui, render, item } = setup(t, () => ['Phone 1', 'Phone 1 landscape', 'Phone 2', 'Tablet']);
  const { ViewportMenuComponent } = ui.load('browser/renderer/viewport');
  const selected = [];
  const props = { viewport: { device: 'Phone 1' }, onSelect: device => selected.push(device) };
  await render([ui.React.createElement(ViewportMenuComponent, { key: 1, ...props }), ui.React.createElement(ViewportMenuComponent, { key: 2, ...props })]);
  assert.equal(ui.named('browser:device:list').length, 1);
  for (const name of ['Phone/Phone 2', 'Tablet', 'Rotate', 'Reset']) await ui.click(item(name));
  assert.deepEqual(selected, ['Phone 2', 'Tablet', 'Phone 1 landscape', null]);
});

test('passwords of the page come first and are filled or edited', async t => {
  const { ui, render, item } = setup(t, name => name === 'browser:password:list' ? [{ host: 'a.test', user: 'me' }, { host: 'b.test', user: 'you' }] : undefined);
  const { PasswordMenuComponent, PasswordFieldMenuComponent, usePasswords } = ui.load('browser/renderer/passwords');
  const Host = () => {
    const passwords = usePasswords(1, 'https://a.test/login');
    return [ui.React.createElement(PasswordMenuComponent, { key: 1, ...passwords }), ui.React.createElement(PasswordFieldMenuComponent, { key: 2, ...passwords })];
  };
  await render(ui.React.createElement(Host));
  await ui.click(item('me'));
  await ui.click(item('b.test/you').querySelector('button'));
  await ui.click(item('Add'));
  assert.deepEqual(ui.named('browser:password:fill'), [[1, 'a.test', 'me', true]]);
  assert.deepEqual(ui.named('browser:password:edit'), [['b.test', 'you'], ['a.test', undefined]]);
  await ui.receive('browser:password-menu:requested:1', { x: 1, y: 2, width: 3, height: 4 });
  assert.equal([...ui.container.querySelectorAll('[data-item]')].filter(item => item.textContent.includes('me')).length, 2);
  await ui.receive('browser:password:changed', []);
  assert.equal(item('me'), undefined);
});

function selectionPane(t, answer) {
  const h = setup(t, answer);
  const { ui } = h;
  const Component = ui.load('browser/renderer/pane').BrowserPaneComponent;
  const current = tab(1);
  return { ...h, redraw: () => h.render(ui.React.createElement(Component, { group: { id: 'g', tabs: [current] }, tab: current })) };
}

test('menu and selection share one picture until both release it', async t => {
  const { ui, actions, redraw } = selectionPane(t, name => name === 'browser:snapshot:take' ? 'data:image/png;base64,AA' : undefined);
  await redraw();
  actions.freeze = true;
  await redraw();
  await ui.act(async () => { ui.container.querySelector('img').dispatchEvent(new window.Event('load')); });
  assert.equal(await actions.ready.current, true);
  setup.overlaps = true;
  actions.freeze = false;
  await redraw();
  assert.equal(ui.named('browser:snapshot:take').length, 1);
  assert.ok(ui.container.querySelector('img'));
  setup.overlaps = false;
  await ui.act(async () => { document.dispatchEvent(new window.Event('app:menu:changed')); });
  assert.equal(ui.container.querySelector('img'), null);
  assert.equal(actions.ready.current, null);
});

test('snapshot failure cancels selection and the next attempt can start', async t => {
  const { ui, actions, redraw } = selectionPane(t);
  await redraw();
  for (let i = 1; i <= 2; i++) {
    actions.freeze = true;
    await redraw();
    assert.equal(await actions.ready.current, false);
    assert.equal(actions.freeze, false);
    await redraw();
    assert.equal(ui.container.querySelector('img'), null);
    assert.equal(ui.named('browser:snapshot:take').length, i);
    assert.ok(ui.named('browser:bounds:update').at(-1)[0]);
  }
});

test('host copy holds the browser snapshot until its response even after selection ends', async t => {
  const React = require('react');
  const previous = global.ResizeObserver;
  global.ResizeObserver = class { observe() {} disconnect() {} };
  t.after(() => { if (previous) global.ResizeObserver = previous; else delete global.ResizeObserver; });
  let menu = false;
  const bounds = [];
  const { useBrowserBounds } = load('browser/renderer/bounds.ts', {
    'envim/shared/renderer/menu': { menuOverlaps: () => menu },
    'envim/shared/renderer/emit': { Emit: { send: async (name, rect) => {
      if (name === 'browser:bounds:update') bounds.push(rect);
      if (name === 'browser:snapshot:take') return 'data:image/png;base64,AA';
    } } },
  });
  function Snapshot({ mode, area }) {
    const slot = React.useRef(area);
    const snapshot = useBrowserBounds(slot, 1, undefined, 1, mode.freeze, mode.ready, mode.setAnchor);
    return snapshot && React.createElement('img', { src: snapshot.src, onLoad: snapshot.onLoad });
  }
  const ui = harness(t, 8, Snapshot);
  const errors = t.mock.method(console, 'error', () => {});
  ui.render(false);
  const image = () => document.querySelector('main img');
  let requests = 0;
  for (const exit of ['Escape', 'v', 'blur']) for (const ok of [true, false]) {
    const response = Promise.withResolvers();
    ui.replies.copy = response.promise;
    ui.press('v');
    await ui.settle();
    const png = image();
    assert.ok(png);
    png.dispatchEvent(new window.Event('load'));
    assert.equal(await ui.mode.ready.current, true);
    ui.press('y');
    await ui.settle();
    ui.press('y');
    assert.equal(ui.sent.filter(([name]) => name === 'app:selection:copy').length, ++requests);
    if (exit === 'blur') ui.flushSync(() => ui.input.current.blur());
    else ui.press(exit);
    assert.equal(window.overlayState.selection, null);
    assert.equal(image(), png);
    assert.equal(bounds.at(-1), null);
    if (exit === 'blur') ui.flushSync(() => ui.input.current.focus());
    menu = exit === 'Escape' && ok;
    if (menu) document.dispatchEvent(new window.Event('app:menu:changed'));
    const reselect = exit === 'v' && ok;
    if (reselect) ui.press('V');
    response.resolve(ok);
    await ui.settle();
    if (menu || reselect) {
      assert.equal(image(), png);
      assert.equal(bounds.at(-1), null);
      if (reselect) ui.press('Escape');
      menu = false;
      document.dispatchEvent(new window.Event('app:menu:changed'));
      await ui.settle();
    }
    assert.equal(image(), null);
    assert.ok(bounds.at(-1));
  }
  assert.equal(errors.mock.callCount(), 3);
});
