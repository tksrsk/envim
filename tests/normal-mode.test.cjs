const { test } = require('node:test');
const assert = require('node:assert/strict');
const { harness, motion, load, normalKeys, scroll, keymap } = require('./fixtures/normal-harness.cjs');

const shortcut = overrides => normalKeys.normalShortcut({ ctrlKey: true, key: ';', code: 'Semicolon', ...overrides });

test('US and JIS semicolon and semicolon on another position return to normal', () => {
  assert.equal(shortcut(), 'normal');
  assert.equal(shortcut({ code: 'Comma' }), 'normal');
});

test('known characters at Semicolon stay with their owner', () => {
  for (const key of ['m', 'ö', 'Dead', 'Process']) assert.equal(shortcut({ key }), undefined);
});

test('only unidentified characters use the physical fallback', () => {
  for (const key of ['', 'Unidentified']) {
    assert.equal(shortcut({ key }), 'normal');
    assert.equal(shortcut({ key, code: 'Quote' }), undefined);
  }
});

test('a reversed selection includes both cells', () => {
  const cell = { x: 4, y: 8, width: 8, height: 16 };
  assert.deepEqual(motion.selectionRect({ x: 20, y: 40, line: false }, cell, 100, 100),
    { x: 4, y: 8, width: 24, height: 48 });
});

test('line selections span the entire window regardless of pane bounds', () => {
  const cell = { x: 80, y: 72, width: 8, height: 16 };
  assert.deepEqual(motion.selectionRect({ x: 12, y: 8, line: true }, cell, 100, 80),
    { x: 0, y: 8, width: 100, height: 72 });
});

test('repeated edge motions preserve the anchor and perpendicular coordinate', () => {
  const anchor = Object.freeze({ x: 40, y: 32, line: false });
  for (const key of ['0', '$', 'H', 'L']) {
    const cell = { ...anchor, width: 8, height: 16 };
    const next = { ...cell, ...motion.cursorMotion(key, cell, 92, 64) };
    assert.equal(next['0$'.includes(key) ? 'y' : 'x'], '0$'.includes(key) ? 32 : 40);
    const repeat = { ...next, ...motion.cursorMotion(key, next, 92, 64) };
    assert.deepEqual(motion.selectionRect(anchor, repeat, 100, 80), motion.selectionRect(anchor, next, 100, 80));
  }
});

test('normal return requires Ctrl and no other modifiers', () => {
  for (const options of [{ ctrlKey: false }, { shiftKey: true }, { altKey: true }, { metaKey: true }])
    assert.equal(shortcut(options), undefined);
});

test('IME and repeats do not start a normal action', () => {
  assert.equal(shortcut({ isComposing: true }), undefined);
  assert.equal(shortcut({ keyCode: 229 }), undefined);
  assert.equal(shortcut({ repeat: true }), 'held');
  assert.equal(keymap.keyAction({ key: 'q', repeat: true }), null);
});

test('composition notifications protect a held key without a flag, then refocus resets state', () => {
  const state = normalKeys.normalInputState();
  const input = { key: ';', code: 'Semicolon' };
  assert.equal(state.protected(input), false);
  state.start();
  assert.equal(state.protected(input), true);
  state.end();
  assert.equal(state.protected({ ...input, repeat: true }), true);
  state.release(input);
  assert.equal(state.protected(input), false);
  state.start();
  state.reset();
  assert.equal(state.protected(input), false);
});

test('browser and Envim use cell-sized cursor motions', () => {
  const cell = { x: 48, y: 80, width: 8, height: 16 };
  const move = key => motion.cursorMotion(key, cell, 640, 480);
  assert.deepEqual(move('h'), { x: 40, y: 80 });
  assert.deepEqual(move('j'), { x: 48, y: 96 });
  assert.deepEqual(move('w'), { x: 168, y: 80 });
  assert.deepEqual(move('M'), { x: 48, y: 240 });
  assert.equal(move('i'), undefined);
});

test('keys map to actions; Cmd is Ctrl and held keys do not repeat clicks, hints, ranges or copies', () => {
  const action = (key, options) => keymap.keyAction({ key, ...options });
  for (const modifier of ['ctrlKey', 'metaKey']) {
    assert.equal(action('j', { [modifier]: true }), 'scroll');
    assert.equal(action('Enter', { [modifier]: true }), undefined);
    assert.equal(action(';', { [modifier]: true }), undefined);
    assert.equal(action('t', { [modifier]: true }), undefined);
  }
  for (const key of ['i', 'Tab']) assert.equal(action(key), undefined);
  for (const key of ['Enter', 'f', 'v', 'V', 'y', 'Y']) assert.equal(action(key, { repeat: true }), null);
  assert.equal(action('j', { repeat: true }), 'move');
});

test('each pane allows exactly its own actions', t => {
  const { panes } = harness(t);
  const allowed = name => Object.keys(panes.panes[name]).filter(action => panes.panes[name][action]).sort().join(' ');
  const expected = {
    editor: 'move hints click scroll edge search find address close pick',
    browser: 'move hints click scroll edge escape search find close address zoom history reload pick copy',
    agentTab: 'move hints click escape pick copy',
    acp: 'move hints click scroll edge escape search find pick',
    dom: 'move hints click scroll edge pick',
    dialog: 'move hints click scroll edge pick',
  };
  for (const [name, actions] of Object.entries(expected)) assert.equal(allowed(name), actions.split(' ').sort().join(' '), name);
});

test('toolbar, blank space and an agent-owned page accept both selection keys', t => {
  const ui = harness(t);
  ui.render(false, undefined, true);
  const toolbar = document.body.appendChild(document.createElement('button'));
  for (const target of [toolbar, null, document.querySelector('#page')]) {
    document.elementFromPoint = () => target;
    for (const key of ['v', 'V']) {
      ui.press(key);
      assert.equal(window.overlayState.selection.width, key === 'v' ? 8 : window.innerWidth);
      assert.equal(ui.mode.picking, false);
      ui.press('Escape');
      assert.equal(window.overlayState.selection, null);
    }
  }
});

test('first Escape clears the dialog range before Mantine can dismiss the dialog', t => {
  const ui = harness(t);
  const slot = document.body.appendChild(document.createElement('div'));
  slot.setAttribute('role', 'dialog');
  let closed = 0;
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && event.target.getAttribute('data-mantine-stop-propagation') !== 'true') closed++;
  }, true);
  ui.render(false, slot);
  for (const key of ['v', 'V']) {
    ui.press(key);
    assert.equal(window.overlayState.selection.width, key === 'v' ? 8 : window.innerWidth);
    assert.ok(ui.press('Escape').defaultPrevented);
    assert.equal(window.overlayState.selection, null);
    assert.equal(closed, 0);
  }
  assert.ok(!ui.press('Escape').defaultPrevented);
  assert.equal(closed, 1);
});

test('browser pane sends its commands; unmapped keys are swallowed unless modified', async t => {
  const ui = harness(t);
  const { press, render, calls } = ui;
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

  const count = calls.length;
  for (const key of ['i', 'Tab', 'y']) assert.ok(press(key).defaultPrevented);
  assert.ok(!press('t', { ctrlKey: true }).defaultPrevented);
  assert.ok(!press('j', { altKey: true }).defaultPrevented);
  press('Enter', { repeat: true });
  press('j', { isComposing: true });
  assert.equal(calls.length, count);

  expect('Enter', ['cursor-click', { ...point, enter: true }]);
  await ui.settle();
  // A hint click sends no enter, and returns to normal mode unless main kept the keyboard in the page.
  ui.editor.focus();
  await ui.mode.click(point);
  assert.deepEqual(calls.findLast(([name]) => name === 'cursor-click'), ['cursor-click', point]);
  assert.ok(document.activeElement === ui.input.current);
});

test('an agent tab takes no scroll or edge, and Enter only asks to confirm a pick', t => {
  const { press, render, calls, sent } = harness(t);
  render(false, undefined, true);
  press('l');
  const count = calls.length;
  press('j', { ctrlKey: true });
  press('g');
  press('v');
  press('Escape');
  assert.equal(calls.length, count);
  press('Enter');
  assert.deepEqual(calls.at(-1), ['cursor-click', { x: 12, y: 8 }]);
  assert.deepEqual(sent, []);
});

test('v and V select a range of a normal page, y copies it, Y the page, and Escape cancels', async t => {
  const ui = harness(t, 16);
  const { calls, render, press } = ui;
  render(false);
  press('l');
  press('v');
  assert.ok(ui.mode.visual && !ui.mode.picking);
  assert.deepEqual(window.overlayState.selection, { x: 16, y: 8, width: 8, height: 16 });
  press('l');
  press('j');
  assert.deepEqual(window.overlayState.selection, { x: 16, y: 8, width: 16, height: 32 });
  press('k');
  press('y');
  await ui.settle();
  assert.deepEqual(ui.sent.at(-1), ['app:selection:copy', { x: 16, y: 8, width: 16, height: 16 }]);
  assert.ok(!ui.mode.visual);
  assert.equal(window.overlayState.selection, null);

  press('V');
  press('j');
  assert.deepEqual(window.overlayState.selection, { x: 0, y: 8, width: window.innerWidth, height: 32 });
  const captures = calls.filter(([name]) => name === 'capture').length;
  press('Y');
  assert.equal(calls.filter(([name]) => name === 'capture').length, captures, 'Y does nothing while a range is selected');
  press('v');
  assert.deepEqual(window.overlayState.selection, { x: 24, y: 24, width: 8, height: 16 }, 'the other key starts its own kind');
  press('Escape');
  press('Y');
  assert.deepEqual(calls.at(-1), ['capture']);

  const count = () => calls.filter(([name]) => name === 'capture' || name === 'send-escape').length;
  const before = count();
  for (const exit of ['Escape', 'v']) {
    press('v');
    assert.ok(ui.mode.visual);
    press(exit);
    assert.ok(!ui.mode.visual);
  }
  press('y');
  assert.equal(count(), before);
  press('v');
  press('0');
  assert.ok(ui.mode.visual, 'leaving the page keeps the range');
  assert.equal(window.overlayState.selection.x, 0);
  press('Escape');
  assert.equal(window.overlayState.selection, null);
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

test('ACP pane scrolls what is under the cursor or the conversation, and takes no Ctrl+Enter', async t => {
  const ui = harness(t, 100);
  const { render, press, layers, input } = ui;
  const keys = [];
  const panel = document.body.appendChild(document.createElement('div'));
  document.elementFromPoint = () => panel;
  const messages = document.createElement('div');
  messages.scrollBy = ({ top }) => keys.push(top);
  messages.scrollTo = ({ top }) => keys.push(`to ${top}`);
  Object.defineProperties(messages, { clientHeight: { value: 300 }, scrollHeight: { value: 900 } });
  layers.acp = {
    panel, messages: () => messages,
    search: () => keys.push('search'), find: step => keys.push(step), cancel: () => keys.push('cancel'),
    clearSearch: () => keys.push('clear'),
  };
  render(false);
  press('j', { ctrlKey: true });
  press('u', { ctrlKey: true });
  press('h', { ctrlKey: true });
  press('g');
  press('G');
  for (const key of ['/', 'n', 'N', 'q', 'Escape']) press(key);
  assert.ok(!press('Enter', { metaKey: true }).defaultPrevented);
  assert.deepEqual(keys, [100, -150, 'to 0', 'to 900', 'search', 1, -1, 'clear']);
  press('Enter');
  await ui.settle();
  assert.equal(keys.length, 8);
  assert.ok(document.activeElement === input.current);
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
  assert.deepEqual(sent.at(-1), ['app:pointer:click', 12, 16, true]);
});

test('clicks run one at a time and a click without a mouseup settles by itself', async t => {
  const { click, sent, layers, input } = harness(t);
  input.current = document.body.appendChild(document.createElement('input'));
  input.current.readOnly = true;
  document.elementFromPoint = () => null;
  const first = click.appClick({ x: 1, y: 1 }, layers);
  const second = click.appClick({ x: 2, y: 2 }, layers);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(sent, [['app:pointer:click', 1, 1, true]]);
  await first;
  await second;
  assert.deepEqual(sent, [['app:pointer:click', 1, 1, true], ['app:pointer:click', 2, 2, true]]);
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
    send: (name, ...args) => { if (name === 'neovim:mouse:send') events.push(args); },
  };
  const canvas = { create: noop, update: noop, delete: noop, forget: noop, link: noop };
  const state = { options: {}, drag: '' };
  const { EditorComponent } = load('neovim/renderer/editor.tsx', {
    'envim/shared/renderer/appcontext': { useApp: () => ({ grid: { x2Col: x => Math.trunc(x / 8), y2Row: y => Math.trunc(y / 16) } }) },
    'envim/neovim/renderer/editorcontext': { useEditor: () => state },
    'envim/neovim/renderer/workspace': { useNeovimWorkspace: () => ({ active: true, emit, canvas }) },
    'envim/navigation/renderer/uihints': { registerWindowHint: () => noop }, 'envim/shared/renderer/icons': { uiIcons: {} },
    '@mantine/core': { Menu: {} }, 'envim/shared/renderer/menu': { MenuComponent: () => null, SubMenuComponent: () => null, MenuItemComponent: () => null },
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
    send: (name, ...args) => { if (name === 'neovim:mouse:send') events.push(args); },
  };
  const canvas = { create: noop, update: noop, delete: noop, forget: noop, link: noop };
  const state = { options: {}, drag: '' };
  const { EditorComponent } = load('neovim/renderer/editor.tsx', {
    'envim/shared/renderer/appcontext': { useApp: () => ({ grid: { x2Col: x => x, y2Row: y => y } }) },
    'envim/neovim/renderer/editorcontext': { useEditor: () => state },
    'envim/neovim/renderer/workspace': { useNeovimWorkspace: () => ({ active: true, emit, canvas }) },
    'envim/navigation/renderer/uihints': {}, 'envim/shared/renderer/icons': {}, '@mantine/core': {}, 'envim/shared/renderer/menu': {},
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

test('all edge keys preserve the anchor across page, editor and ACP in both modes', t => {
  const ui = harness(t, 16);
  ui.render(false);
  const panel = document.body.appendChild(document.createElement('section'));
  ui.layers.acp = { panel };
  const page = document.querySelector('#page');
  for (const origin of [page, ui.canvas, panel]) {
    for (const mode of ['v', 'V']) for (const key of ['0', '$', 'H', 'L']) {
      document.elementFromPoint = () => origin;
      ui.press('0'); ui.press('H'); ui.press('l'); ui.press('j');
      ui.press(mode);
      const anchor = window.overlayState.selection;
      assert.ok(anchor);
      document.elementFromPoint = () => origin === page ? ui.canvas : page;
      ui.press(key);
      const rect = window.overlayState.selection;
      assert.ok(rect);
      assert.ok(rect.x <= anchor.x && rect.y <= anchor.y);
      assert.ok(rect.x + rect.width >= anchor.x + anchor.width && rect.y + rect.height >= anchor.y + anchor.height);
      if (key === '0') assert.equal(rect.x, 0);
      if (key === '$') assert.equal(rect.x + rect.width, window.innerWidth);
      if (key === 'H') assert.equal(rect.y, 0);
      if (key === 'L') assert.equal(rect.y + rect.height, window.innerHeight);
      ui.press('Escape');
      assert.equal(window.overlayState.selection, null);
    }
  }
});

test('copy waits for the page and captures exactly the cross-pane overlay', async t => {
  const ui = harness(t, 16);
  ui.render(false);
  ui.press('l'); ui.press('v'); ui.press('0');
  const pending = Promise.withResolvers();
  ui.mode.ready.current = pending.promise;
  const rect = window.overlayState.selection;
  ui.press('y');
  assert.equal(ui.sent.length, 0);
  pending.resolve(true);
  await ui.settle();
  assert.deepEqual(ui.sent, [['app:selection:copy', rect]]);
  assert.equal(window.overlayState.selection, null);
  ui.mode.ready.current = null;
  ui.replies.copy = false;
  const errors = t.mock.method(console, 'error', () => {});
  ui.press('v'); ui.press('y');
  await ui.settle();
  assert.equal(ui.sent.length, 2);
  assert.equal(errors.mock.callCount(), 1);
  assert.equal(window.overlayState.selection, null);
  ui.press('v');
  assert.ok(ui.mode.visual);
});

test('escape during preparation discards late capture and allows reselection', async t => {
  const ui = harness(t);
  ui.render(false);
  ui.press('v');
  const pending = Promise.withResolvers();
  ui.mode.ready.current = pending.promise;
  ui.press('y'); ui.press('Escape');
  pending.resolve(true);
  await ui.settle();
  assert.equal(ui.sent.length, 0);
  assert.equal(window.overlayState.selection, null);
  ui.press('V');
  assert.ok(ui.mode.visual);
});
