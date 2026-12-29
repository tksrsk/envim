const { JSDOM } = require('jsdom');
const ts = require('typescript');
const fs = require('node:fs');
const Module = require('node:module');
const { events } = require('./load.cjs');

function load(path, imports = {}) {
  const mod = new Module(path, module);
  mod.require = name => imports[name] ?? events(name) ?? require(name);
  mod._compile(ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    fileName: path, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, path);
  return mod.exports;
}

const motion = load('navigation/renderer/cursormotion.ts');
const normalKeys = load('navigation/common/normalkeys.ts');
const scroll = load('navigation/common/scroll.ts');
const keymap = load('navigation/renderer/keymap.ts');

// What main's app:pointer:click does to the document, including the browser's default focus change.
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

function harness(t, left = 8, Snapshot) {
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
    Emit: { send: async (name, ...args) => {
      sent.push([name, ...args]);
      if (name === 'app:pointer:click') realClick(win, ...args);
      if (name === 'app:selection:copy') return replies.copy ?? true;
    } },
    WorkspaceEmit: class { async send(name, ...args) {
      sent.push([name, ...args]);
      if (name === 'neovim:input:send') return replies.normalAction ?? (args[0] === 'q' ? 'normal' : 'editor');
    } },
  };
  const area = document.querySelector('#page');
  const canvas = document.querySelector('canvas');
  document.elementFromPoint = x => x >= left ? area : canvas;
  area.getBoundingClientRect = () => ({ left, top: 8, width: 800, height: 600 });
  const cursor = load('navigation/renderer/cursor.tsx', {
    'envim/shared/renderer/appcontext': { useApp: () => ({ grid: { col2X: () => 8, row2Y: () => 16 } }) },
  });
  const focus = load('navigation/renderer/focus.tsx');
  const click = load('navigation/renderer/click.ts', { 'envim/navigation/common/normalkeys': normalKeys, 'envim/shared/renderer/emit': emit });
  const panes = load('navigation/renderer/panes.ts', {
    'envim/navigation/common/normalkeys': normalKeys, 'envim/navigation/common/scroll': scroll, 'envim/navigation/renderer/click': click, 'envim/navigation/renderer/cursormotion': motion,
  });
  const imports = {
    'envim/shared/renderer/appcontext': { useApp: () => ({ workspaceId: 'workspace' }) },
    'envim/navigation/renderer/cursor': cursor,
    'envim/navigation/renderer/focus': focus,
    'envim/navigation/renderer/keymap': keymap, 'envim/navigation/renderer/panes': panes, 'envim/shared/renderer/emit': emit,
  };
  const { NormalModeComponent } = load('navigation/renderer/normalmode.tsx', imports);
  const { useBrowserActions } = load('browser/renderer/actions.ts', imports);
  let mode;
  const tab = { id: 1, url: 'https://example.test', loading: false };
  function Pane({ shared, owned }) {
    mode = useBrowserActions({ shared, owned, command, tab, search: '', address: { current: editor }, searchInput: { current: null }, area: { current: area } });
    return Snapshot ? React.createElement(Snapshot, { mode, area }) : null;
  }
  const root = createRoot(document.querySelector('main'));
  function commandLine(initialMode = 'c') {
    const editorState = {};
    const component = load('neovim/renderer/input.tsx', {
      ...imports,
      'envim/shared/renderer/appcontext': { useApp: () => ({ grid: { col2X: x => x, row2Y: y => y } }) },
      'envim/neovim/renderer/editorcontext': { useEditor: () => editorState },
      'envim/neovim/renderer/workspace': { useNeovimWorkspace: () => ({ emit: { on() {}, off() {}, send: emit.Emit.send } }) },
      'envim/navigation/renderer/focus': { useFocus: () => ({ active: document.activeElement }) },
      'envim/neovim/renderer/keycode': load('neovim/renderer/keycode.ts'),
    }).InputComponent;
    const editorRoot = createRoot(document.body.appendChild(document.createElement('div')));
    const setMode = short_name => {
      editorState.mode = { short_name, cursor_shape: 'block' };
      flushSync(() => editorRoot.render(React.createElement(component, { input: layers.primary })));
    };
    setMode(initialMode);
    return { setMode, unmount: () => editorRoot.unmount() };
  }
  let hints;
  function installHints() {
    hints = load('navigation/renderer/uihints.ts', {
      'envim/navigation/common/normalkeys': normalKeys,
      'envim/shared/renderer/fuzzy': load('shared/renderer/fuzzy.ts'),
    }).installUiHints({ enterNormal: () => input.current.focus() });
  }
  t.after(async () => {
    hints?.dispose();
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
      React.createElement(NormalModeComponent, { input, dialogSlot }),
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
  return { render, press, settle, input, layers, calls, sent, replies, tab, panes, click, canvas, editor, flushSync, installHints, commandLine, get mode() { return mode; } };
}
module.exports = { harness, motion, load, normalKeys, scroll, keymap };
