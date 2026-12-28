const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { load, harness } = require('./fixtures/normal-harness.cjs');

test('the pane under the normal mode cursor is green; input mode, dialogs and a focused page are not', t => {
  const { window } = new JSDOM('<body></body>');
  global.window = window;
  global.document = window.document;
  const React = require('react');
  const { createRoot } = require('react-dom/client');
  const { flushSync } = require('react-dom');
  const input = document.createElement('input');
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  dialog.append(document.createElement('input'));
  document.body.append(input, dialog);
  const state = { active: input, x: 20, focused: false };
  const layers = { normal: { current: input } };
  const { usePaneMode } = load('navigation/renderer/panemode.ts', {
    'envim/shared/renderer/appcontext': { useApp: () => ({ browser: { groups: [{ tabs: [{ focused: state.focused }] }] } }) },
    'envim/navigation/renderer/cursor': { useCursor: () => ({ cell: { x: state.x, y: 20, width: 8, height: 16 } }) },
    'envim/navigation/renderer/focus': { useFocus: () => ({ active: state.active, layers }) },
  });
  const pane = { current: { getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 100 }) } };
  let mode;
  function Probe({ disabled }) {
    mode = usePaneMode(pane, disabled);
    return null;
  }
  const root = createRoot(document.createElement('div'));
  t.after(async () => {
    root.unmount();
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setTimeout(resolve, 10));
    window.close();
    delete global.window;
    delete global.document;
  });
  const render = (changes, disabled) => {
    Object.assign(state, { active: input, x: 20, focused: false }, changes);
    layers.normal.current = input;
    flushSync(() => root.render(React.createElement(Probe, { disabled })));
    flushSync(() => {});
    return mode;
  };
  assert.equal(render({}), 'green');
  assert.equal(render({ x: 200 }), undefined);
  assert.equal(render({}, true), undefined);
  assert.equal(render({ active: document.body }), undefined);
  assert.equal(render({ focused: true }), undefined);
  layers.normal.current = dialog.firstChild;
  state.active = dialog.firstChild;
  flushSync(() => root.render(React.createElement(Probe, { disabled: false })));
  assert.equal(mode, undefined);
  assert.equal(render({}), 'green');
});

test('q closes the pointed window’s tab once and returns to normal', async t => {
  const ui = harness(t, 10000);
  ui.render(false);
  ui.press('q');
  assert.ok(ui.press('q', { repeat: true }).defaultPrevented);
  await ui.settle();
  ui.press('q', { repeat: true });
  assert.deepEqual(ui.sent, [['neovim:input:send', 'q', 1000, undefined]]);
  assert.ok(document.activeElement === ui.input.current);
});

test('a pending confirmation receives input and prevents another close', async t => {
  const ui = harness(t, 10000);
  let resolve;
  ui.replies.normalAction = new Promise(done => { resolve = done; });
  ui.render(false);
  ui.press('q');
  assert.ok(document.activeElement === ui.editor);
  assert.ok(!ui.press('c').defaultPrevented);
  ui.input.current.focus();
  ui.press('q');
  resolve('normal');
  await ui.settle();
  assert.equal(ui.sent.length, 1);
  assert.ok(document.activeElement === ui.input.current);
});

test('q does not cancel an ACP conversation', t => {
  const ui = harness(t);
  const panel = document.body.appendChild(document.createElement('div'));
  ui.layers.acp = { panel, cancel: () => assert.fail('unexpected cancellation') };
  document.elementFromPoint = () => panel;
  ui.render(false);
  ui.press('q');
  assert.deepEqual(ui.sent, []);
});
