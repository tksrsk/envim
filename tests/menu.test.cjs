const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { load, normalKeys, scroll } = require('./fixtures/normal-harness.cjs');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function page(t) {
  const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true });
  const win = dom.window;
  for (const key of ['window', 'document', 'HTMLElement', 'Element', 'Node', 'Event', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'AbortController']) global[key] = win[key];
  win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  global.ResizeObserver = win.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  const { createRoot } = require('react-dom/client');
  const root = createRoot(document.getElementById('root'));
  t.after(async () => { root.unmount(); await delay(20); win.close(); });
  const dropdowns = () => document.querySelectorAll('[data-menu-dropdown]').length;
  const find = text => [...document.querySelectorAll('button, [data-menu-item]')].find(el => el.textContent.trim() === text);
  let over = document.body;
  const move = element => {
    const fire = (target, type, related) => target.dispatchEvent(new win.MouseEvent(type, { bubbles: true, relatedTarget: related }));
    for (const next of [document.body, element]) {
      if (over !== next) {
        fire(over, 'mouseout', next);
        fire(next, 'mouseover', over);
        // Submenus listen for the native enter events.
        for (const type of ['pointerenter', 'mouseenter', 'mousemove']) next.dispatchEvent(new win.MouseEvent(type));
      }
      over = next;
    }
  };
  const click = element => {
    move(element);
    for (const type of ['mousedown', 'mouseup', 'click']) element.dispatchEvent(new win.MouseEvent(type, { bubbles: true }));
  };
  const open = async label => {
    click(find(label));
    await delay(300);
    assert.equal(dropdowns(), 1, label);
  };

  return { root, dropdowns, find, move, click, open };
}

// An injected click enters the menu and presses at once, then leaves the pointer where it is.
test('selecting an item closes the whole menu chain although the pointer stays over it', async t => {
  const { root, dropdowns, find, click, open } = page(t);
  const { createElement: h } = require('react');
  const { MantineProvider } = require('@mantine/core');
  const { MenuComponent, SubMenuComponent, MenuItemComponent } = load('shared/renderer/menu.tsx', {
    'envim/shared/renderer/fuzzy': load('shared/renderer/fuzzy.ts'),
  });
  root.render(h(MantineProvider, { env: 'test' },
    h(MenuComponent, { label: 'Menu' },
      h(MenuItemComponent, { closeMenuOnClick: false }, 'Zoom'),
      h(MenuItemComponent, null, 'Save'),
      h(SubMenuComponent, { label: 'Buffers' }, h(MenuItemComponent, null, 'README.md'))),
    h(MenuComponent, { label: 'Search' }, () => h(MenuItemComponent, null, 'Model'))));

  await delay(50);
  await open('Menu');
  click(find('Zoom'));
  await delay(300);
  assert.equal(dropdowns(), 1, 'kept open on request');
  click(find('Save'));
  await delay(300);
  assert.equal(dropdowns(), 0, 'item');

  await open('Menu');
  click(find('Buffers'));
  await delay(300);
  assert.equal(dropdowns(), 2, 'submenu opens');
  click(find('README.md'));
  await delay(300);
  assert.equal(dropdowns(), 0, 'submenu item');

  await open('Search');
  document.querySelector('[data-menu-dropdown] input').focus();
  click(find('Model'));
  await delay(300);
  assert.equal(dropdowns(), 0, 'searchable menu');
});

test('the session menu of the agent panel closes on selection and stays pinned by a click', async t => {
  const { root, dropdowns, find, move, click, open } = page(t);
  global.CSS = { highlights: { delete() {}, set() {} } };
  document.fonts = { addEventListener() {}, removeEventListener() {} };
  const { createElement: h } = require('react');
  const { MantineProvider } = require('@mantine/core');
  const menu = load('shared/renderer/menu.tsx', { 'envim/shared/renderer/fuzzy': load('shared/renderer/fuzzy.ts') });
  const handlers = {};
  const sent = [];
  const emit = { on: (name, handler) => { handlers[name] = handler; }, off() {}, share() {}, send: async name => { sent.push(name); } };
  const none = () => null;
  const imports = {
    'envim/shared/common/schema': load('shared/common/schema.ts'),
    'envim/shared/renderer/workspace': { useWorkspace: () => ({ active: true, emit }) },
    'envim/navigation/renderer/focus': { useFocus: () => ({ active: null }), FocusProvider: ({ children }) => children },
    'envim/navigation/renderer/panemode': { usePaneMode: () => undefined },
    'envim/shared/renderer/appcontext': { useApp: () => ({ setting: { acp: { customs: [], mcpServers: [] } }, acp: { visible: true, registry: [] }, updateApp() {} }) },
    'envim/shared/renderer/icons': { uiIcons: {} }, 'envim/shared/renderer/fuzzy': load('shared/renderer/fuzzy.ts'), 'envim/shared/renderer/menu': menu,
    'envim/acp/renderer/message': { AgentIconComponent: none, MessageComponent: none, SessionPlanEntriesComponent: none, planProgress: () => ({ entries: [], completed: 0 }) },
    'envim/acp/renderer/elicitation': { ElicitationComponent: none },
    'envim/acp/renderer/subagent': { SubagentBreadcrumb: none, SubagentList: none, SubagentStripButton: none },
    'envim/acp/renderer/usage': { UsageButtonComponent: none, UsageDrawerComponent: none, hasUsage: () => false },
  };
  // The parts of the panel use the same replacements, and each other.
  for (const name of ['status.ts', 'conversation.ts', 'search.ts', 'promptform.ts', 'settingform.ts', 'sessionmenu.tsx', 'header.tsx', 'composer.tsx', 'subagentrow.ts', 'viewinglogic.ts', 'viewing.ts']) {
    imports[`envim/acp/renderer/${name.replace(/\.tsx?$/, '')}`] = load(`acp/renderer/${name}`, imports);
  }
  const { AcpComponent } = load('acp/renderer/panel.tsx', imports);
  root.render(h(MantineProvider, { env: 'test' }, h(AcpComponent)));
  await delay(50);
  handlers['acp:status:changed']({ status: 'connected', sessionId: 'one', agent: { name: 'Agent' },
    initialize: { agentCapabilities: { sessionCapabilities: { archive: true } } } });
  const session = (id, name, archived) => ({ id, name, archived, loaded: true, commands: [], configOptions: [], plan: [] });
  handlers['acp:session:updated']('one', [session('one', 'First'), session('two', 'Second'), session('old', 'Old', true)]);
  await delay(50);
  const label = () => document.querySelector('[data-hint-key="j"]').textContent.replace('▾', '');
  const item = name => [...document.querySelectorAll('[data-menu-item]')].find(el => el.textContent.includes(name));
  const select = async name => {
    click(item(name));
    await delay(300);
    assert.equal(dropdowns(), 0, name);
  };
  const target = () => find(label() + '▾');

  await open(label() + '▾');
  move(document.body);
  await delay(400);
  assert.equal(dropdowns(), 1, 'pinned by the click');
  await select('Second');
  assert.equal(sent.at(-1), 'acp:session:switch');
  click(target());
  await delay(300);
  click(item('Archived'));
  await delay(300);
  assert.equal(dropdowns(), 2);
  await select('Old');
  click(target());
  await delay(300);
  await select('Add');
  assert.equal(sent.at(-1), 'acp:session:create');
});

// Hint keys drive the real app click and main's app:pointer:click; main's input events become the DOM events Chromium
// would send, one task apart. jsdom has no layout, so menus are laid out in 200px columns of 20px rows.
test('hints walk into nested submenus without closing them, and reopen a menu closed by Ctrl+;', async t => {
  const { root } = page(t);
  const win = window;
  Object.assign(global, { innerWidth: win.innerWidth, innerHeight: win.innerHeight, KeyboardEvent: win.KeyboardEvent, CustomEvent: win.CustomEvent });
  const depth = element => {
    let count = 0;
    for (let el = element; el; el = el.parentElement) count += el.hasAttribute('data-menu-dropdown');
    return count;
  };
  win.HTMLElement.prototype.getBoundingClientRect = function () {
    const column = depth(this);
    if (this.matches('[data-menu-dropdown]')) return new win.DOMRect((column - 1) * 200, 20, 200, 400);
    if (this.matches('[data-menu-item]')) {
      const list = this.closest('[data-menu-dropdown]');
      const row = [...list.querySelectorAll('[data-menu-item]')].filter(item => item.closest('[data-menu-dropdown]') === list).indexOf(this);
      return new win.DOMRect((column - 1) * 200, 20 + row * 20, 200, 20);
    }
    return this.closest('[data-hint-menu]') ? new win.DOMRect(0, 0, 200, 20) : new win.DOMRect();
  };
  win.HTMLElement.prototype.getClientRects = function () { return [this.getBoundingClientRect()]; };
  document.elementFromPoint = (x, y) => [...document.querySelectorAll('[data-hint-menu], [data-hint-menu] button, [data-menu-dropdown], [data-menu-item]')]
    .filter(element => {
      const r = element.getBoundingClientRect();
      return x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;
    }).at(-1) ?? document.body;

  let over = null;
  const chain = element => element ? [element, ...chain(element.parentElement)] : [];
  const fire = (element, type, init) => element.dispatchEvent(new win.MouseEvent(type, { bubbles: !/enter|leave/.test(type), ...init }));
  const hover = (next, at) => {
    if (next === over) return;
    const from = chain(over), to = chain(next);
    for (const [out, leave] of [['pointerout', 'pointerleave'], ['mouseout', 'mouseleave']]) {
      if (over) fire(over, out, { ...at, relatedTarget: next });
      for (const element of from.filter(element => !to.includes(element))) fire(element, leave, { ...at, relatedTarget: next });
    }
    for (const [into, enter] of [['pointerover', 'pointerenter'], ['mouseover', 'mouseenter']]) {
      if (next) fire(next, into, { ...at, relatedTarget: over });
      for (const element of to.filter(element => !from.includes(element)).reverse()) fire(element, enter, { ...at, relatedTarget: over });
    }
    over = next;
  };
  const input = ({ type, x, y }) => {
    const at = { clientX: x, clientY: y };
    if (type === 'mouseLeave') return hover(null, at);
    const target = document.elementFromPoint(x, y);
    hover(target, at);
    if (type === 'mouseMove') return fire(target, 'mousemove', at);
    if (type === 'mouseDown') { fire(target, 'pointerdown', at); return fire(target, 'mousedown', at); }
    fire(target, 'pointerup', at);
    fire(target, 'mouseup', at);
    fire(target, 'click', at);
  };

  const handlers = new Map();
  const electron = { app: { on() {}, commandLine: { appendSwitch() {} } }, Menu: { setApplicationMenu() {}, buildFromTemplate() {} } };
  const AppWindow = {};
  const { Bootstrap } = load('app/main/bootstrap.ts', {
    electron, 'envim/shared/main/window': { AppWindow }, 'mime-types': {}, 'envim/navigation/main/overlay': {}, 'envim/shared/main/emit': { Emit: { on: (name, fn) => handlers.set(name, fn) } },
  });
  new Bootstrap();
  let queue = Promise.resolve();
  AppWindow.win = { webContents: { getZoomFactor: () => 1,
    sendInputEvent: event => { queue = queue.then(() => new Promise(resolve => setTimeout(() => { input(event); resolve(); }))); } } };
  const { appClick } = load('navigation/renderer/click.ts', {
    'envim/navigation/common/normalkeys': normalKeys,
    'envim/shared/renderer/emit': { Emit: { send: async (name, ...args) => handlers.get(name)(...args) } },
  });

  let labels = [];
  win.envimIPC = { overlay: patch => { labels = patch.hints; } };
  const hints = load('navigation/renderer/uihints.ts', { 'envim/navigation/common/normalkeys': normalKeys, 'envim/navigation/common/scroll': scroll })
    .installUiHints({ click: point => appClick(point) });
  t.after(() => hints.dispose());

  const { createElement: h } = require('react');
  const { MantineProvider } = require('@mantine/core');
  const { MenuComponent, SubMenuComponent, MenuItemComponent } = load('shared/renderer/menu.tsx', {
    'envim/shared/renderer/fuzzy': load('shared/renderer/fuzzy.ts'),
  });
  const selected = [];
  root.render(h(MantineProvider, { env: 'test' },
    h(MenuComponent, { label: () => h('button', null, 'Settings') },
      h(SubMenuComponent, { label: 'Viewport' },
        h(SubMenuComponent, { label: 'Galaxy' }, h(MenuItemComponent, { onClick: () => selected.push('S24') }, 'S24')),
        h(MenuItemComponent, { onClick: () => selected.push('Desktop') }, 'Desktop')))));
  await delay(50);

  const open = () => [...document.querySelectorAll('[data-menu-dropdown]')].length;
  const press = async (key, options) => {
    document.body.dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }));
    await delay(700);
  };
  // Hints follow the document order of the current dropdown: press the one of the nth target.
  const start = async () => {
    document.dispatchEvent(new win.CustomEvent('navigation:hint:requested'));
    await delay(400);
  };
  const pick = async index => press(labels[index].label);

  for (const [leaf, levels] of [[1, 2], [0, 3]]) {
    await start();
    await pick(0);
    assert.equal(open(), 1, 'Settings');
    await pick(0);
    assert.equal(open(), 2, 'Viewport');
    if (levels === 3) {
      await pick(0);
      assert.equal(open(), 3, 'Galaxy');
    }
    await pick(leaf);
    assert.equal(open(), 0, 'leaf');
  }
  assert.deepEqual(selected, ['Desktop', 'S24']);

  // Items below the fold of a long menu are reached by scrolling it while the hints stay.
  await start();
  await pick(0);
  await pick(0);
  const list = [...document.querySelectorAll('[data-menu-dropdown]')].at(-1);
  const scrolled = [];
  Object.defineProperty(list, 'clientHeight', { value: 100 });
  list.scrollBy = ({ top }) => { scrolled.push(top); list.dispatchEvent(new win.Event('scroll')); };
  await press('j', { ctrlKey: true });
  await press('d', { ctrlKey: true });
  await press('u', { metaKey: true });
  assert.deepEqual(scrolled, [100, 50, -50]);
  assert.equal(labels.length, 2, 'still labelled');
  await press(';', { ctrlKey: true, code: 'Semicolon' });

  // The pointer is left on the button, so only leaving the window first can reopen the menu.
  await start();
  await pick(0);
  await press(';', { ctrlKey: true, code: 'Semicolon' });
  assert.equal(open(), 0);
  await start();
  await pick(0);
  assert.equal(open(), 1, 'reopened');
});
