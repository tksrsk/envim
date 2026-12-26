const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { readFileSync } = require('node:fs');
const ts = require('typescript');
const Module = require('node:module');
const { sourceFile } = require('./fixtures/load.cjs');

function preload(file, ipcRenderer) {
  const mod = new Module(file, module);
  mod.require = name => name === 'electron' ? { ipcRenderer }
    : sourceFile(name) ? preload(sourceFile(name), ipcRenderer) : require(name);
  mod._compile(ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, file);
  return mod.exports;
}

test('native overlay scales host cells and labels, keeping guest picks in DIP', t => {
  const { window } = new JSDOM('<body></body>');
  global.window = window;
  global.document = window.document;
  global.innerWidth = 1024;
  global.innerHeight = 768;
  t.after(() => window.close());
  let draw;
  preload('navigation/preload/overlay.ts', { on(name, fn) { assert.equal(name, 'navigation:overlay:changed'); draw = fn; } });
  window.dispatchEvent(new window.Event('DOMContentLoaded'));
  const rect = { x: 24, y: 32, width: 8, height: 16 };
  draw(null, { cursor: rect, hints: [{ label: 'a', x: 100, y: 200 }], zoom: 1.5 });
  const [pick, cursor, hints] = document.body.children;
  assert.ok(pick.hidden);
  draw(null, { cursor: rect, pick: { area: rect, hover: rect, zoom: 2 },
    hints: [{ label: 'a', x: 100, y: 200 }], zoom: 1.5 });
  assert.equal(pick.style.transform, 'translate(24px, 32px)');
  assert.equal(pick.firstChild.style.transform, 'translate(48px, 64px)');
  assert.match(pick.firstChild.style.outline, /dotted/);
  assert.equal(pick.children.length, 1);
  assert.equal(cursor.style.transform, 'translate(36px, 48px)');
  assert.equal(cursor.style.width, '12px');
  assert.equal(cursor.style.height, '24px');
  assert.equal(cursor.style.outline, '');
  assert.equal(cursor.style.transition, 'transform 100ms linear, width 100ms linear, height 100ms linear');
  assert.equal(cursor.style.boxShadow, 'rgba(0, 0, 0, 0.2) 0px 0px 2px 2px');
  assert.equal(hints.textContent, 'a');
  assert.match(hints.firstChild.style.transform, /150px, 300px/);
  draw(null, { cursor: null, hints: [], zoom: 1 });
  assert.ok(cursor.hidden && !hints.children.length);
});

test('browser hint coordinates go to the overlay and are cleared on scroll', t => {
  const { window } = new JSDOM('<button>Open</button>');
  for (const key of ['window','document','innerWidth','innerHeight','AbortController']) global[key] = window[key];
  t.after(() => window.close());
  const button = document.querySelector('button');
  button.getClientRects = () => [new window.DOMRect(20, 30, 80, 20)];
  document.elementFromPoint = () => button;
  const calls = [];
  const { elementHints } = preload('navigation/preload/cursor.ts', { send: (...args) => calls.push(args) });
  const start = () => elementHints(true, 2);
  assert.deepEqual(start(), ['sa']);
  assert.deepEqual(calls.at(-1), ['navigation:page-hint:changed', [{ label: 'sa', x: 119, y: 79 }]]);
  assert.equal(document.querySelectorAll('[aria-hidden]').length, 0);
  assert.deepEqual(elementHints('sa', 2), { x: 119, y: 79 });
  start();
  window.dispatchEvent(new window.Event('scroll'));
  assert.deepEqual(calls.at(-1), ['navigation:page-hint:changed', []]);
  assert.equal(elementHints('sa', 2), null);
});

test('the element under the cursor is tracked without styling the page, until it is picked or hidden', t => {
  const { window } = new JSDOM('<button>Pick</button>');
  const names = ['document', 'Element', 'HTMLElement', 'requestAnimationFrame', 'cancelAnimationFrame'];
  const previous = new Map(names.map(name => [name, global[name]]));
  t.after(() => {
    window.close();
    for (const [name, value] of previous) {
      if (value === undefined) delete global[name];
      else global[name] = value;
    }
  });
  let frame;
  global.document = window.document;
  global.Element = window.Element;
  global.HTMLElement = window.HTMLElement;
  global.requestAnimationFrame = fn => { frame = fn; return 1; };
  global.cancelAnimationFrame = () => { frame = undefined; };
  const button = document.querySelector('button');
  let y = 16;
  button.getBoundingClientRect = () => new window.DOMRect(20, y, 80, 40);
  document.elementFromPoint = () => button;
  const messages = [];
  const { pick } = preload('browser/preload/pick.ts', { send: (name, rects) => {
    assert.equal(name, 'browser:pick:changed');
    messages.push(rects);
  } });
  const point = { x: 24, y: 20 };
  pick(point, undefined);
  assert.deepEqual(messages, [{ hover: { x: 20, y, width: 80, height: 40 } }]);
  frame();
  assert.equal(messages.length, 1);
  y = 80;
  frame();
  assert.equal(messages.at(-1).hover.y, 80);
  pick(point, undefined, 'hide');
  assert.equal(frame, undefined);
  assert.equal(messages.length, 2);

  pick(point, undefined);
  assert.ok(pick(point, 'token', 'confirm'));
  assert.deepEqual(messages.at(-1), { hover: null });
  assert.equal(frame, undefined, 'the picked element is not tracked');
  assert.equal(button.dataset.envimPicked, 'token');
  assert.equal(document.querySelector('style,[data-envim-picking],[data-envim-pick-current]'), null);
  pick(null, undefined);
  assert.deepEqual(messages.at(-1), { hover: null });
});
