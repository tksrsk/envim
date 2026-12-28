const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const ts = require('typescript');
const fs = require('node:fs');
const Module = require('node:module');

test('IME completion while holding Ctrl+; requires a fresh press before normal mode', t => {
  const ui = require('./fixtures/normal-harness.cjs').harness(t);
  ui.installHints();
  ui.render(false);
  ui.editor.focus();
  const options = { ctrlKey: true, code: 'Semicolon' };
  ui.editor.dispatchEvent(new window.Event('compositionstart'));
  ui.press(';', options);
  ui.editor.dispatchEvent(new window.Event('compositionend'));
  ui.press(';', { ...options, repeat: true });
  assert.ok(document.activeElement === ui.editor);
  ui.editor.dispatchEvent(new window.KeyboardEvent('keyup', { ...options, bubbles: true }));
  ui.press(';', options);
  assert.ok(document.activeElement === ui.input.current);
});

test('normal mode tracks the primary layer and receives focus after blur or unmount', async t => {
  const { window } = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true });
  for (const key of ['window', 'document', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'HTMLButtonElement', 'getComputedStyle']) global[key] = window[key];
  window.HTMLElement.prototype.getClientRects = function () { return this.hidden ? [] : [new window.DOMRect()]; };
  const file = 'navigation/renderer/focus.tsx';
  const mod = new Module(file, module);
  mod.paths = module.paths;
  mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, file);
  const { FocusProvider } = mod.exports;
  const { createElement: h, createRef } = require('react');
  const { createRoot } = require('react-dom/client');
  const { flushSync } = require('react-dom');
  const root = createRoot(document.getElementById('root'));
  t.after(() => { root.unmount(); window.close(); });
  const normal = createRef(), editor = createRef(), acp = createRef();
  const layers = { normal };
  const render = async (primary, secondary) => {
    flushSync(() => root.render(h(FocusProvider, { layers, targets: [normal] },
      h('input', { ref: normal }),
      h(FocusProvider, { layer: primary ? 'primary' : undefined, targets: [editor] }, primary && h('input', { ref: editor }),
        h(FocusProvider, { layer: secondary ? 'secondary' : undefined, targets: [acp] }, h('input', { ref: acp }))))));
    await Promise.resolve();
  };
  const focused = ref => assert.equal(document.activeElement === ref.current, true);
  await render(true, true);
  focused(normal);
  assert.equal(layers.primary, editor);
  await render(false, false);
  assert.equal(layers.primary, undefined);
  focused(normal);
  await render(true, true);
  editor.current.focus();
  editor.current.blur();
  await Promise.resolve();
  focused(normal);
  acp.current.focus();
  await render(true, false);
  focused(normal);
});
