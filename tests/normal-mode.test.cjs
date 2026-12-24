const { test } = require('node:test');
const assert = require('node:assert/strict');
const { harness, motion } = require('./fixtures/normal-harness.cjs');

test('browser and Envim use cell-sized cursor motions', () => {
  const cell = { x: 48, y: 80, width: 8, height: 16 };
  const move = key => motion.cursorMotion(key, cell, 640, 480);
  assert.deepEqual(move('h'), { x: 40, y: 80 });
  assert.deepEqual(move('j'), { x: 48, y: 96 });
  assert.deepEqual(move('w'), { x: 168, y: 80 });
  assert.deepEqual(move('M'), { x: 48, y: 240 });
  assert.equal(move('i'), undefined);
});

test('normal input routes across browser and editor, opens hints, then hands off i', t => {
  const { press, render, input, calls, canvas, editor } = harness(t, 16);
  render(false);
  press('l');
  assert.equal(calls.at(-1)[0], 'cursor');
  assert.equal(calls.at(-1)[1].point.x, 0);
  press('Enter');
  assert.equal(calls.at(-1)[0], 'cursor-click');
  press('j', { ctrlKey: true });
  assert.equal(calls.at(-1)[0], 'scroll');
  press('h');
  assert.deepEqual(calls.at(-1), ['selection', null]);
  const events = [];
  canvas.onmousedown = canvas.onmouseup = e => events.push(e.type);
  press('Enter');
  assert.deepEqual(events, ['mousedown', 'mouseup']);
  document.addEventListener('envim:show-hints', () => events.push('f'));
  press('f');
  assert.equal(events.at(-1), 'f');
  press('i', { isComposing: true });
  assert.ok(document.activeElement === input.current);
  press('i');
  assert.ok(document.activeElement === editor);
  assert.equal(editor.value, '');
});

test('ACP keys operate under the shared normal input until i focuses the composer', t => {
  const { render, press, input, layers, canvas, editor } = harness(t, 100);
  const keys = [];
  const paints = [];
  window.envimIPC = { overlay: patch => paints.push(patch) };
  layers.acp = {
    panel: canvas.parentElement,
    input: { current: editor },
    scroll: direction => keys.push(direction),
    search: () => keys.push('search'),
    find: step => keys.push(step),
    cancel: () => keys.push('cancel'),
  };
  render(false);
  const initial = paints.at(-1).cursor;
  press('j');
  assert.equal(paints.at(-1).cursor.y, initial.y + initial.height);
  press('j', { ctrlKey: true });
  press('u', { ctrlKey: true });
  press('/');
  press('n');
  press('N');
  press('q');
  assert.deepEqual(keys, ['down', 'pageup', 'search', 1, -1, 'cancel']);
  assert.ok(document.activeElement === input.current);
  press('i');
  assert.ok(document.activeElement === editor);
  assert.equal(paints.at(-1).cursor, null);
});

test('Neovim grid presses and drags keep keyboard focus through the Normal mouseup fallback', async t => {
  const { render, input, editor, flushSync } = harness(t);
  const { load } = require('./fixtures/normal-harness.cjs');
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
