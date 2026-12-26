const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { load } = require('./fixtures/normal-harness.cjs');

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
