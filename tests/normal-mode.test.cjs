const { test } = require('node:test');
const assert = require('node:assert/strict');
const { harness, motion, load, normalKeys, scroll, keymap } = require('./fixtures/normal-harness.cjs');

test('browser and Envim use cell-sized cursor motions', () => {
  const cell = { x: 48, y: 80, width: 8, height: 16 };
  const move = key => motion.cursorMotion(key, cell, 640, 480);
  assert.deepEqual(move('h'), { x: 40, y: 80 });
  assert.deepEqual(move('j'), { x: 48, y: 96 });
  assert.deepEqual(move('w'), { x: 168, y: 80 });
  assert.deepEqual(move('M'), { x: 48, y: 240 });
  assert.equal(move('i'), undefined);
});

test('keys map to actions; Cmd is Ctrl and held keys do not repeat clicks, hints or picks', () => {
  const action = (key, options) => keymap.keyAction({ key, ...options });
  for (const modifier of ['ctrlKey', 'metaKey']) {
    assert.equal(action('j', { [modifier]: true }), 'scroll');
    assert.equal(action('Enter', { [modifier]: true }), 'submit');
    assert.equal(action(';', { [modifier]: true }), 'input');
    assert.equal(action('t', { [modifier]: true }), undefined);
  }
  for (const key of ['i', 'Tab', 'V', 'y', 'Y']) assert.equal(action(key), undefined);
  for (const key of ['Enter', 'f', 'v']) assert.equal(action(key, { repeat: true }), null);
  assert.equal(action('j', { repeat: true }), 'move');
});

test('each pane allows exactly its own actions', t => {
  const { panes } = harness(t);
  const allowed = name => Object.keys(panes.panes[name]).filter(action => panes.panes[name][action]).sort().join(' ');
  const expected = {
    editor: 'move hints click scroll edge input',
    browser: 'move hints click scroll edge input escape search find close address zoom history reload',
    agentTab: 'move hints click escape pick',
    acp: 'move hints click scroll edge input escape search find close submit',
    dom: 'move hints click scroll edge input',
    dialog: 'move hints click scroll edge input',
  };
  for (const [name, actions] of Object.entries(expected)) assert.equal(allowed(name), actions.split(' ').sort().join(' '), name);
});

test('browser pane sends its commands; unmapped keys are swallowed unless modified', async t => {
  const ui = harness(t);
  const { press, render, calls, editor, tab } = ui;
  render(false);
  press('l');
  assert.equal(calls.at(-1)[0], 'cursor');
  const point = calls.at(-1)[1];
  assert.deepEqual(point, { x: 12, y: 8 });
  const expect = (key, command, options) => {
    press(key, options);
    assert.deepEqual(calls.at(-1), command);
  };
  expect('j', ['scroll', { direction: 'j', point }], { ctrlKey: true });
  expect('g', ['scroll-edge', { edge: 'top', point }]);
  expect('G', ['scroll-edge', { edge: 'bottom', point }]);
  expect('+', ['zoom', 0.1]);
  expect('o', ['back'], { ctrlKey: true });
  expect('i', ['forward'], { metaKey: true });
  expect('r', ['reload'], { ctrlKey: true });
  expect('n', ['stop-find']);
  press('Escape');
  assert.deepEqual(calls.slice(-2), [['send-escape'], ['stop-find']]);
  expect(';', ['focus'], { ctrlKey: true, code: 'Semicolon' });

  const count = calls.length;
  for (const key of ['i', 'Tab', 'v', 'y']) assert.ok(press(key).defaultPrevented);
  assert.ok(!press('t', { ctrlKey: true }).defaultPrevented);
  assert.ok(!press('j', { altKey: true }).defaultPrevented);
  press('Enter', { repeat: true });
  press('j', { isComposing: true });
  assert.equal(calls.length, count);

  expect('Enter', ['cursor-click', point]);
  await ui.settle();
  tab.url = 'about:blank';
  render(false);
  press(';', { ctrlKey: true });
  assert.ok(document.activeElement === editor);
});

test('an agent tab takes no scroll, edge or input, and Enter only asks to confirm a pick', t => {
  const { press, render, calls, sent, editor, input, mode } = harness(t);
  render(false, undefined, true);
  press('l');
  const count = calls.length;
  press('j', { ctrlKey: true });
  press('g');
  press('v');
  press('Escape');
  press(';', { ctrlKey: true });
  assert.equal(calls.length, count);
  assert.ok(document.activeElement === input.current && document.activeElement !== editor);
  press('Enter');
  assert.equal(calls.at(-1)[0], 'cursor-click');
  assert.deepEqual(sent, []);
});

test('v picks elements only on a tab shared with this session', t => {
  const ui = harness(t, 16);
  const { calls, render, press, flushSync } = ui;
  render(true);
  press('l');
  for (const exit of [() => ui.mode.focusNormal(), () => press('Escape'), () => press('v'), () => window.dispatchEvent(new window.Event('blur'))]) {
    press('v');
    assert.ok(ui.mode.picking);
    assert.deepEqual(calls.at(-1), ['picking', true]);
    flushSync(exit);
    assert.ok(!ui.mode.picking);
    assert.ok(calls.slice(-2).some(([action, on]) => action === 'picking' && on === false));
  }
  press('v');
  press('j');
  assert.ok(ui.mode.picking);
  press('h');
  assert.ok(!ui.mode.picking, 'leaving the pane stops picking');
  render(false, undefined, true);
  press('l');
  press('v');
  assert.ok(!ui.mode.picking);
});

test('ACP pane scrolls what is under the cursor or the conversation, and submits only with Ctrl+Enter', async t => {
  const ui = harness(t, 100);
  const { render, press, layers, editor, input } = ui;
  const keys = [];
  const panel = document.body.appendChild(document.createElement('div'));
  document.elementFromPoint = () => panel;
  const messages = document.createElement('div');
  messages.scrollBy = ({ top }) => keys.push(top);
  messages.scrollTo = ({ top }) => keys.push(`to ${top}`);
  Object.defineProperties(messages, { clientHeight: { value: 300 }, scrollHeight: { value: 900 } });
  layers.acp = {
    panel, input: { current: editor }, messages: () => messages,
    search: () => keys.push('search'), find: step => keys.push(step), cancel: () => keys.push('cancel'),
    submit: () => keys.push('submit'), clearSearch: () => keys.push('clear'),
  };
  render(false);
  press('j', { ctrlKey: true });
  press('u', { ctrlKey: true });
  press('h', { ctrlKey: true });
  press('g');
  press('G');
  for (const key of ['/', 'n', 'N', 'q', 'Escape']) press(key);
  press('Enter', { metaKey: true });
  assert.deepEqual(keys, [100, -150, 'to 0', 'to 900', 'search', 1, -1, 'cancel', 'clear', 'submit']);
  press('Enter');
  await ui.settle();
  assert.equal(keys.length, 10);
  assert.ok(document.activeElement === input.current);
  press(';', { ctrlKey: true });
  assert.ok(document.activeElement === editor);
});

test('after a click only fields, frames and the Neovim screen keep the keyboard', async t => {
  const ui = harness(t, 10000);
  const { render, press, input, editor, settle, sent } = ui;
  const host = document.body.appendChild(document.createElement('div'));
  host.innerHTML = '<input type="text"><button></button><input type="checkbox"><input type="range"><select></select><iframe></iframe><p></p><button></button>';
  const [text, button, checkbox, range, select, frame, plain, moves] = host.children;
  moves.onclick = () => text.focus();
  let target = text;
  document.elementFromPoint = () => target;
  render(false);
  const check = async (element, expected) => {
    target = element;
    input.current.focus();
    press('Enter');
    await settle();
    assert.ok(document.activeElement === expected(), element.outerHTML);
  };
  for (const element of [text, select, frame]) await check(element, () => element);
  for (const element of [button, checkbox, range, plain]) await check(element, () => input.current);
  await check(moves, () => text);
  await check(document.querySelector('canvas'), () => editor);
  assert.deepEqual(sent.at(-1), ['app:click', 12, 16, true]);
});

test('clicks run one at a time and a click without a mouseup settles by itself', async t => {
  const { click, sent, layers, input } = harness(t);
  input.current = document.body.appendChild(document.createElement('input'));
  input.current.readOnly = true;
  document.elementFromPoint = () => null;
  const first = click.appClick({ x: 1, y: 1 }, layers);
  const second = click.appClick({ x: 2, y: 2 }, layers);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(sent, [['app:click', 1, 1, true]]);
  await first;
  await second;
  assert.deepEqual(sent, [['app:click', 1, 1, true], ['app:click', 2, 2, true]]);
  assert.ok(document.activeElement === input.current);
});

test('Neovim scrolls by about 100px of wheel input, half a window and to either end', t => {
  const ui = harness(t, 10000);
  const { render, press, editor, flushSync, sent } = ui;
  const { createElement } = require('react');
  const { createRoot } = require('react-dom/client');
  const events = [];
  const noop = () => {};
  const emit = {
    on: noop, off: noop, share: noop,
    send: (name, ...args) => { if (name === 'neovim:mouse') events.push(args); },
  };
  const canvas = { create: noop, update: noop, delete: noop, forget: noop, link: noop };
  const state = { options: {}, drag: '' };
  const { EditorComponent } = load('renderer/components/envim/editor.tsx', {
    'renderer/context/app': { useApp: () => ({ grid: { x2Col: x => Math.trunc(x / 8), y2Row: y => Math.trunc(y / 16) } }) },
    'renderer/context/editor': { useEditor: () => state },
    'renderer/context/workspace': { useWorkspace: () => ({ active: true, emit, canvas }) },
    'renderer/components/uiHints': { registerWindowHint: () => noop }, 'renderer/utils/icons': { uiIcons: {} },
    '@mantine/core': { Menu: {} }, 'renderer/components/menu': { MenuComponent: () => null, SubMenuComponent: () => null, MenuItemComponent: () => null },
  });
  render(false);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  flushSync(() => root.render([[2, 1001], [1, 0]].map(([gid, winid]) => createElement(EditorComponent, {
    key: gid, gid, winid, editorInput: { current: editor }, font: { scale: 1 },
    style: { visibility: 'visible', width: 100, height: 100 },
  }))));
  const [grid, base] = host.querySelectorAll('.envim-grid');
  assert.equal(base.dataset.winid, undefined);
  let target = grid;
  document.elementFromPoint = () => target;
  const wheel = key => {
    events.length = 0;
    press(key, { ctrlKey: true });
    return events.map(args => args[2]);
  };
  assert.deepEqual(wheel('j'), ['down', 'down']);
  assert.deepEqual(wheel('k'), ['up', 'up']);
  assert.deepEqual(wheel('l'), ['right', 'right']);
  assert.deepEqual(wheel('h'), ['left', 'left']);
  press('u', { ctrlKey: true });
  press('d', { ctrlKey: true });
  press('g');
  press('G');
  assert.deepEqual(sent.map(([, , args]) => args), ['normal! \x15', 'normal! \x04', 'normal! gg', 'normal! G'].map(command => [1001, command]));
  target = base;
  press('g');
  press('d', { ctrlKey: true });
  assert.equal(sent.length, 4);
  flushSync(() => root.unmount());
});

test('scrolling skips ancestors that cannot go further', t => {
  harness(t);
  const outer = document.body.appendChild(document.createElement('div'));
  const inner = outer.appendChild(document.createElement('div'));
  for (const element of [outer, inner]) {
    element.style.overflowY = 'auto';
    Object.defineProperties(element, { clientHeight: { value: 100 }, scrollHeight: { value: 300 } });
  }
  assert.equal(scroll.findScrollable(inner, 'y', 1), inner);
  assert.equal(scroll.findScrollable(inner, 'y', -1), null);
  inner.scrollTop = 200;
  assert.equal(scroll.findScrollable(inner, 'y', 1), outer);
  assert.equal(scroll.findScrollable(inner, 'x', 1), null);
  assert.equal(normalKeys.scrollDelta('d', 300).y, 150);
});

test('Neovim grid presses and drags keep keyboard focus through the Normal mouseup fallback', async t => {
  const { render, input, editor, flushSync } = harness(t);
  const { createElement } = require('react');
  const { createRoot } = require('react-dom/client');
  const events = [];
  const noop = () => {};
  const emit = {
    on: noop, off: noop, share: noop,
    send: (name, ...args) => { if (name === 'neovim:mouse') events.push(args); },
  };
  const canvas = { create: noop, update: noop, delete: noop, forget: noop, link: noop };
  const state = { options: {}, drag: '' };
  const { EditorComponent } = load('renderer/components/envim/editor.tsx', {
    'renderer/context/app': { useApp: () => ({ grid: { x2Col: x => x, y2Row: y => y } }) },
    'renderer/context/editor': { useEditor: () => state },
    'renderer/context/workspace': { useWorkspace: () => ({ active: true, emit, canvas }) },
    'renderer/components/uiHints': {}, 'renderer/utils/icons': {}, '@mantine/core': {}, 'renderer/components/menu': {},
  });
  render(false);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    const renderGrid = () => flushSync(() => root.render(createElement(EditorComponent, {
      gid: 1, editorInput: { current: editor }, font: { scale: 1 },
      style: { visibility: 'visible', width: 100, height: 100 },
    })));
    renderGrid();
    const grid = host.querySelector('.envim-grid');
    const mouse = (type, x) => grid.dispatchEvent(new window.MouseEvent(type, {
      bubbles: true, cancelable: true, clientX: x, clientY: 10,
    }));
    assert.ok(document.activeElement === input.current);
    for (const drag of [false, true]) {
      assert.equal(mouse('mousedown', 10), false);
      assert.ok(document.activeElement === editor);
      if (drag) {
        state.drag = 1;
        renderGrid();
        mouse('mousemove', 20);
      }
      mouse('mouseup', 20);
      await Promise.resolve();
      assert.ok(document.activeElement === editor);
    }
    assert.deepEqual(events.map(args => args[2]), ['press', 'release', 'press', 'drag', 'release']);
  } finally {
    root.unmount();
  }
});
