const { JSDOM } = require('jsdom');
const ts = require('typescript');
const fs = require('node:fs');
const Module = require('node:module');

function load(path, imports = {}) {
  const mod = new Module(path, module);
  mod.require = name => imports[name] ?? require(name);
  mod._compile(ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    fileName: path, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, path);
  return mod.exports;
}

const motion = load('renderer/utils/cursorMotion.ts');

function harness(t, left = 8) {
  const dom = new JSDOM('<main></main><div id="page"></div><div class="envim-grid"><div class="envim-grid-canvas"><canvas></canvas></div></div><textarea></textarea>');
  const win = dom.window;
  win.overlayState = { hints: [], cursor: null };
  win.envimIPC = { overlay: patch => Object.assign(win.overlayState, patch) };
  const keys = ['window', 'document', 'HTMLElement', 'Event', 'MouseEvent', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'HTMLButtonElement'];
  const previous = new Map(keys.map(key => [key, global[key]]));
  for (const key of keys) global[key] = win[key];
  const React = require('react');
  const { createRoot } = require('react-dom/client');
  const { flushSync } = require('react-dom');
  const input = React.createRef();
  const layers = { normal: input, last: { current: document.querySelector("textarea") } };
  const calls = [];
  const command = async (...args) => {
    calls.push(args);
    if (args[0] !== 'cursor-hints' || !args[1]) return;
    if (typeof args[1] === 'object') return ['sa', 'ss'];
    if (args[1] === 'sa') return { x: 32, y: 16 };
  };
  const area = document.querySelector('#page');
  const canvas = document.querySelector('canvas');
  const editor = document.querySelector('textarea');
  document.elementFromPoint = x => x >= left ? area : canvas;
  area.getBoundingClientRect = () => ({ left, top: 8, width: 800, height: 600 });
  const cursor = load('renderer/context/cursor.tsx', {
    'renderer/context/app': { useApp: () => ({ grid: { col2X: () => 8, row2Y: () => 16 } }) },
  });
  const focus = load('renderer/context/focus.tsx');
  const imports = {
    'common/normalKeys': load('common/normalKeys.ts'),
    'renderer/context/cursor': cursor,
    'renderer/context/focus': focus,
    'renderer/utils/emit': {}, 'renderer/utils/cursorMotion': motion,
  };
  const { NormalMode } = load('renderer/components/normalMode.tsx', imports);
  const { useBrowserActions } = load('renderer/components/browser/actions.ts', imports);
  let mode;
  function Pane({ shared }) {
    mode = useBrowserActions({ shared, command, tab: {}, address: { current: editor }, area: { current: area } });
    return null;
  }
  const root = createRoot(document.querySelector('main'));
  t.after(async () => {
    root.unmount();
    await new Promise(resolve => setImmediate(resolve));
    win.close();
    for (const [key, value] of previous) {
      if (value === undefined) delete global[key];
      else global[key] = value;
    }
  });
  function render(shared, dialogSlot) {
    flushSync(() => root.render(React.createElement(cursor.CursorProvider, null, React.createElement(focus.FocusProvider, {layers, targets: [input]},
      React.createElement(NormalMode, { input, dialogSlot, resume: () => editor.focus() }),
      React.createElement(Pane, { shared })))));
    flushSync(() => input.current.focus());
  }
  function press(key, options) {
    flushSync(() => document.activeElement.dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true, ...options })));
  }
  return { render, press, input, layers, calls, canvas, editor, flushSync, get mode() { return mode; } };
}
module.exports = { harness, motion, load };
