const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const ts = require('typescript');
const fs = require('node:fs');
const Module = require('node:module');

test('normal mode resumes visible layers and receives focus after blur', async t => {
  const { window } = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true });
  for (const key of ['window', 'document', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'HTMLButtonElement', 'getComputedStyle']) global[key] = window[key];
  window.HTMLElement.prototype.getClientRects = function () { return this.hidden ? [] : [new window.DOMRect()]; };
  const file = 'renderer/context/focus.tsx';
  const mod = new Module(file, module);
  mod.paths = module.paths;
  mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, file);
  const { FocusProvider, resumeLayer } = mod.exports;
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
  resumeLayer(layers);
  focused(editor);
  acp.current.focus();
  normal.current.focus();
  resumeLayer(layers);
  focused(acp);
  await render(true, false);
  focused(normal);
  resumeLayer(layers);
  focused(editor);
  await render(false, false);
  resumeLayer(layers);
  focused(normal);
  await render(true, true);
  editor.current.focus();
  editor.current.blur();
  await Promise.resolve();
  focused(normal);
  acp.current.focus();
  acp.current.blur();
  await Promise.resolve();
  focused(normal);
  acp.current.focus();
  normal.current.focus();
  acp.current.hidden = true;
  resumeLayer(layers);
  focused(editor);
});
