const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const ts = require('typescript');
const fs = require('node:fs');
const Module = require('node:module');

function load(path) {
  const mod = new Module(path, module);
  mod.paths = module.paths;
  mod.require = name => name === 'common/normalKeys' ? load('common/normalKeys.ts') : name === 'renderer/utils/fuzzy' ? load('renderer/utils/fuzzy.ts') : require(name);
  mod._compile(ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    fileName: path, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, path);
  return mod.exports;
}

test('UI hints navigate real Mantine menus, isolate keys, and activate visible controls', async t => {
  const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true });
  const win = dom.window;
  for (const key of ['window', 'innerWidth', 'innerHeight', 'document', 'HTMLElement', 'Element', 'Node', 'Event', 'KeyboardEvent',
    'CustomEvent', 'AbortController', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) global[key] = win[key];
  win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  global.ResizeObserver = win.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  // jsdom has no layout. Give each control a distinct, hit-testable rectangle.
  const positions = new Map();
  win.HTMLElement.prototype.getBoundingClientRect = function () {
    if (!positions.has(this)) positions.set(this, positions.size + 1);
    return new win.DOMRect(positions.get(this) * 5, 5, 4, 4);
  };
  win.HTMLElement.prototype.getClientRects = function () { return [this.getBoundingClientRect()]; };
  document.elementFromPoint = x => [...positions.keys()].find(el => positions.get(el) * 5 === x - 2);

  const { createElement: h } = require('react');
  const { createRoot } = require('react-dom/client');
  const { MantineProvider } = require('@mantine/core');
  const { MenuComponent, SubMenuComponent, MenuItemComponent } = load('renderer/components/menu.tsx');
  const root = createRoot(document.getElementById('root'));
  let clicks = 0;
  let labels = [];
  win.envimIPC = { overlay: patch => { labels = patch.hints; } };
  const hints = load('renderer/components/uiHints.ts').installUiHints();
  t.after(() => { hints.dispose(); root.unmount(); win.close(); });
  root.render(h(MantineProvider, { env: 'test' },
    h('button', { 'data-hint-key': 'g', onClick: () => clicks++ }, 'Agent'),
    h('button', { disabled: true }, 'Disabled'),
    h(MenuComponent, { label: () => h('button', { 'data-hint-key': 'k' }, 'Settings') },
      h(SubMenuComponent, { label: 'Buffers' },
        h(MenuItemComponent, { onClick: () => clicks++ }, 'README.md')))));
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const keys = () => labels.map(item => item.label);
  async function press(key) {
    const event = new KeyboardEvent('keydown', { key, code: key === ' ' ? 'Space' : '', ctrlKey: key === ' ', bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    assert.ok(event.defaultPrevented);
    await delay(300);
  }
  await delay(100);
  await press(' ');
  assert.deepEqual(keys(), ['g', 'k']);
  await press('g');
  assert.equal(clicks, 1);
  await press('k');
  assert.deepEqual(keys(), ['a']);
  await press('a');
  assert.equal(document.querySelectorAll('[data-menu-dropdown]').length, 2);
  await press('Backspace');
  assert.equal(document.querySelectorAll('[data-menu-dropdown]').length, 1);
  await press('a');
  await press('a');
  assert.equal(clicks, 2);
  assert.deepEqual(keys(), []);
  await press(' ');
  await press('k');
  await press('Escape');
  assert.equal(document.querySelectorAll('[data-menu-dropdown]').length, 0);
  assert.deepEqual(keys(), []);

  const controls = Array.from({ length: 30 }, () => document.body.appendChild(document.createElement('button')));
  controls[0].onclick = () => clicks++;
  await press(' ');
  assert.equal(new Set(keys()).size, 32);
  assert.ok(keys().includes('aa'));
  await press('a');
  assert.equal(keys().length, 26);
  await press('Backspace');
  assert.equal(keys().length, 32);
  await press('a');
  positions.set(controls[0], 170);
  await press('a');
  assert.equal(clicks, 2);
  await press('a');
  await press('a');
  assert.equal(clicks, 3);
});

test('Ctrl+; resumes normal and f selects UI or browser hints from one session', async t => {
  let hints;
  t.after(() => hints?.dispose());
  const { harness } = require('./fixtures/normal-harness.cjs');
  const { render, editor, press, input, calls } = harness(t);
  let frame;
  global.requestAnimationFrame = callback => { frame = callback; return 1; };
  global.cancelAnimationFrame = () => { frame = undefined; };
  hints = load('renderer/components/uiHints.ts').installUiHints(() => input.current.focus());
  const button = document.body.appendChild(document.createElement('button'));
  button.setAttribute('role', 'tab');
  button.dataset.hintKey = 'g';
  button.getBoundingClientRect = () => new window.DOMRect(100, 10, 12, 12);
  const hit = document.elementFromPoint;
  document.elementFromPoint = x => x === 106 ? button : hit(x);
  render(false);
  editor.focus();
  press(';', { ctrlKey: true, code: 'Semicolon', isComposing: true });
  assert.ok(document.activeElement === editor);
  press(';', { ctrlKey: true, code: 'Semicolon' });
  assert.ok(document.activeElement === input.current);
  press('f');
  frame();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(window.overlayState.hints[0].label, 'g');
  assert.ok(calls.some(([action, arg]) => action === 'cursor-hints' && arg?.width === 8));
  press('s');
  assert.equal(window.overlayState.hints.length, 0);
  press('Backspace');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(window.overlayState.hints[0].label, 'g');
  press('s');
  press('a');
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(calls.filter(([name]) => name === 'cursor').at(-1)[1].point.x, 32);
  assert.ok(!calls.some(([name]) => name === 'cursor-click'));
  press('f');
  frame();
  press('g');
  assert.deepEqual(window.overlayState.cursor, { x: 106, y: 16, width: 8, height: 16 });
  assert.ok(calls.some(([name, arg]) => name === 'cursor-hints' && arg === null));
});

test('dialog receives Normal, scopes hints and restores keyboard control on close', t => {
  let hints;
  t.after(() => hints?.dispose());
  const { harness } = require('./fixtures/normal-harness.cjs');
  const { render, press, input, calls } = harness(t);
  let frame;
  global.requestAnimationFrame = callback => { frame = callback; return 1; };
  global.cancelAnimationFrame = () => { frame = undefined; };
  hints = load('renderer/components/uiHints.ts').installUiHints(() => input.current.focus());
  render(false);
  const dialog = document.body.appendChild(document.createElement('div'));
  dialog.setAttribute('role', 'dialog');
  dialog.innerHTML = '<div data-envim-dialog></div><input><button>OK</button>';
  const field = dialog.querySelector('input');
  field.getClientRects = () => [{}];
  const ok = dialog.querySelector('button');
  ok.getBoundingClientRect = () => new window.DOMRect(100, 10, 12, 12);
  document.elementFromPoint = () => ok;
  render(false, dialog.firstChild);
  assert.ok(dialog.contains(document.activeElement));
  press('f');
  frame();
  assert.equal(window.overlayState.hints.length, 1);
  assert.ok(!calls.some(([name]) => name === 'cursor-hints'));
  press('Escape');
  press('i');
  assert.ok(document.activeElement === field);
  press(';', { ctrlKey: true, code: 'Semicolon' });
  assert.ok(document.activeElement === input.current);
  render(false);
  assert.ok(!dialog.contains(input.current));
  assert.ok(document.activeElement === input.current);
});

test('ACP hints move without clicking, then Normal scrolls the nested output before the conversation', t => {
  let hints;
  t.after(() => hints?.dispose());
  const { harness } = require('./fixtures/normal-harness.cjs');
  const { render, press, input, layers } = harness(t);
  let frame;
  global.requestAnimationFrame = callback => { frame = callback; return 1; };
  global.cancelAnimationFrame = () => { frame = undefined; };
  hints = load('renderer/components/uiHints.ts').installUiHints(() => input.current.focus());
  const panel = document.body.appendChild(document.createElement('div'));
  panel.className = 'acp-messages';
  panel.innerHTML = '<div class="acp-message"><div class="mantine-Accordion-content" data-hint-key="g"><button data-hint-key="r">Run</button></div></div>';
  const output = panel.querySelector('.mantine-Accordion-content');
  const button = panel.querySelector('button');
  let clicks = 0;
  button.onclick = () => clicks++;
  const rect = (y, height) => new window.DOMRect(100, y, 100, height);
  panel.getBoundingClientRect = () => rect(20, 300);
  panel.firstChild.getBoundingClientRect = () => rect(20, 500);
  output.getBoundingClientRect = () => rect(20, 120);
  button.getBoundingClientRect = () => rect(30, 20);
  for (const el of [panel, output]) {
    el.style.overflow = el.style.overflowY = 'auto';
    Object.defineProperties(el, { scrollHeight: { value: 600 }, clientHeight: { value: el === panel ? 300 : 120 } });
    el.scrollBy = ({ top, behavior }) => {
      assert.equal(behavior, "smooth");
      el.scrollTop += top;
    };
  }
  document.elementFromPoint = (x, y) => x < 100 ? null : y === 40 ? button : y < 140 ? output : panel.firstChild;
  layers.acp = { panel, input: { current: null } };
  render(false);
  press('f');
  frame();
  press('r');
  assert.equal(clicks, 0);
  assert.ok(document.activeElement === input.current);
  press('Enter');
  assert.equal(clicks, 1);
  press('f');
  frame();
  press('g');
  assert.deepEqual(window.overlayState.cursor, { x: 150, y: 80, width: 8, height: 16 });
  const ctrl = { ctrlKey: true };
  press('j', ctrl);
  assert.equal(output.scrollTop, 100);
  assert.equal(panel.scrollTop, 0);
  press('k', ctrl);
  assert.equal(output.scrollTop, 0);
  press('d', ctrl);
  assert.equal(output.scrollTop, 120);
  output.scrollTop = 480;
  press('j', ctrl);
  assert.equal(panel.scrollTop, 100);
});

test('f selects a visible Neovim split and hands off input without clicking the buffer', async t => {
  let hints;
  t.after(() => hints?.dispose());
  const { harness } = require('./fixtures/normal-harness.cjs');
  const { render, press, input, editor } = harness(t);
  const { installUiHints, registerWindowHint } = load('renderer/components/uiHints.ts');
  let frame;
  global.requestAnimationFrame = callback => { frame = callback; return 1; };
  global.cancelAnimationFrame = () => { frame = undefined; };
  hints = installUiHints(() => input.current.focus());
  render(false);
  const selected = [];
  let clicks = 0;
  const splits = [0, 1].map(index => {
    const el = document.body.appendChild(document.createElement('div'));
    el.getBoundingClientRect = () => new window.DOMRect(index * 200, 0, 200, 200);
    el.onclick = () => clicks++;
    registerWindowHint(el, { current: editor }, async () => {
      selected.push(index);
      return index === 1 ? 1 : 0;
    });
    return el;
  });
  // The centre of the second split is behind a floating window.
  document.elementFromPoint = x => x === 300 ? document.body : splits[Math.floor(x / 200)];
  const select = async index => {
    press('f');
    frame();
    const labels = window.overlayState.hints;
    assert.equal(labels.length, 2);
    press(labels[index].label);
    await new Promise(resolve => setImmediate(resolve));
  };
  await select(0);
  assert.ok(document.activeElement === input.current);
  await select(1);
  assert.deepEqual(selected, [0, 1]);
  assert.equal(clicks, 0);
  assert.ok(document.activeElement === editor);
  assert.equal(window.overlayState.hints.length, 0);
});
