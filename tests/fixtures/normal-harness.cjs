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
const normalKeys = load('common/normalKeys.ts');
const scroll = load('common/scroll.ts');
const keymap = load('renderer/normal/keymap.ts');

// What main's app:click does to the document, including the browser's default focus change.
function realClick(win, x, y) {
  const target = win.document.elementFromPoint(x, y);
  if (!target) return;
  const fire = type => target.dispatchEvent(new win.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  if (fire('mousedown')) {
    const field = target.closest('button, input, textarea, select, iframe, [tabindex]');
    if (field) field.focus();
    else win.document.activeElement.blur();
  }
  fire('mouseup');
  fire('click');
}

function harness(t, left = 8) {
  const dom = new JSDOM('<main></main><div id="page"></div><div class="envim-grid" data-winid="1000"><div class="envim-grid-canvas"><canvas></canvas></div></div><textarea></textarea>');
  const win = dom.window;
  win.overlayState = { hints: [], cursor: null };
  win.envimIPC = { overlay: patch => Object.assign(win.overlayState, patch) };
  const keys = ['window', 'document', 'HTMLElement', 'Event', 'MouseEvent', 'WheelEvent', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'HTMLButtonElement',
    'requestAnimationFrame', 'cancelAnimationFrame'];
  const previous = new Map(keys.map(key => [key, global[key]]));
  for (const key of keys) global[key] = win[key];
  global.requestAnimationFrame = callback => setTimeout(callback);
  global.cancelAnimationFrame = clearTimeout;
  const React = require('react');
  const { createRoot } = require('react-dom/client');
  const { flushSync } = require('react-dom');
  const input = React.createRef();
  const editor = document.querySelector('textarea');
  const layers = { normal: input, primary: { current: editor } };
  const calls = [];
  const sent = [];
  const replies = {};
  const command = async (...args) => {
    calls.push(args);
    if (args[0] === 'cursor-click') return replies.editable ?? false;
    if (args[0] !== 'cursor-hints' || !args[1]) return;
    if (args[1] === true) return ['sa', 'ss'];
    if (args[1] === 'sa') return { x: 32, y: 16 };
  };
  const emit = {
    Emit: { send: async (name, ...args) => { sent.push([name, ...args]); if (name === 'app:click') realClick(win, ...args); } },
    WorkspaceEmit: class { async send(name, ...args) { sent.push([name, ...args]); } },
  };
  const area = document.querySelector('#page');
  const canvas = document.querySelector('canvas');
  document.elementFromPoint = x => x >= left ? area : canvas;
  area.getBoundingClientRect = () => ({ left, top: 8, width: 800, height: 600 });
  const cursor = load('renderer/context/cursor.tsx', {
    'renderer/context/app': { useApp: () => ({ grid: { col2X: () => 8, row2Y: () => 16 } }) },
  });
  const focus = load('renderer/context/focus.tsx');
  const click = load('renderer/normal/click.ts', { 'common/normalKeys': normalKeys, 'renderer/utils/emit': emit });
  const panes = load('renderer/normal/panes.ts', {
    'common/normalKeys': normalKeys, 'common/scroll': scroll, 'renderer/normal/click': click, 'renderer/utils/cursorMotion': motion,
  });
  const imports = {
    'renderer/context/app': { useApp: () => ({ workspaceId: 'workspace' }) },
    'renderer/context/cursor': cursor,
    'renderer/context/focus': focus,
    'renderer/normal/keymap': keymap, 'renderer/normal/panes': panes, 'renderer/utils/emit': emit,
  };
  const { NormalMode } = load('renderer/components/normalMode.tsx', imports);
  const { useBrowserActions } = load('renderer/components/browser/actions.ts', imports);
  let mode;
  const tab = { id: 1, url: 'https://example.test', loading: false };
  function Pane({ shared, owned }) {
    mode = useBrowserActions({ shared, owned, command, tab, search: '', address: { current: editor }, searchInput: { current: null }, area: { current: area } });
    return null;
  }
  const root = createRoot(document.querySelector('main'));
  t.after(async () => {
    root.unmount();
    await new Promise(resolve => setTimeout(resolve, 10));
    win.close();
    for (const [key, value] of previous) {
      if (value === undefined) delete global[key];
      else global[key] = value;
    }
  });
  function render(shared, dialogSlot, owned = shared) {
    flushSync(() => root.render(React.createElement(cursor.CursorProvider, null, React.createElement(focus.FocusProvider, {layers, targets: [input]},
      React.createElement(NormalMode, { input, dialogSlot }),
      React.createElement(Pane, { shared, owned })))));
    flushSync(() => input.current.focus());
  }
  function press(key, options) {
    let event;
    flushSync(() => {
      event = new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options });
      document.activeElement.dispatchEvent(event);
    });
    return event;
  }
  const settle = () => new Promise(resolve => setTimeout(resolve, 20));
  return { render, press, settle, input, layers, calls, sent, replies, tab, panes, click, canvas, editor, flushSync, get mode() { return mode; } };
}
module.exports = { harness, motion, load, normalKeys, scroll, keymap };
