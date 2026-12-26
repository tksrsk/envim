const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { EventEmitter } = require('node:events');
const { load, normalKeys, scroll } = require('./fixtures/normal-harness.cjs');

test('app:pointer:click moves and clicks in DIP, leaving first only on request, and rejects non-finite points', () => {
  const handlers = new Map();
  const events = [];
  const electron = { app: { on() {}, commandLine: { appendSwitch() {} } }, Menu: { setApplicationMenu() {}, buildFromTemplate() {} } };
  const AppWindow = {};
  const { Bootstrap } = load('app/main/bootstrap.ts', {
    electron, 'envim/shared/main/window': { AppWindow }, 'mime-types': {}, 'envim/navigation/main/overlay': {}, 'envim/shared/main/emit': { Emit: { on: (name, fn) => handlers.set(name, fn) } },
  });
  new Bootstrap();
  AppWindow.win = { webContents: { getZoomFactor: () => 1.5, sendInputEvent: event => events.push(event) } };
  for (const point of [[NaN, 1], [1, Infinity], ['1', 2]]) handlers.get('app:pointer:click')(...point);
  assert.deepEqual(events, []);
  handlers.get('app:pointer:click')(10, 21, true);
  assert.deepEqual(events.map(({ type, x, y }) => [type, x, y]), ['mouseLeave', 'mouseMove', 'mouseDown', 'mouseUp'].map(type => [type, 15, 32]));
  assert.ok(events.slice(2).every(event => event.button === 'left' && event.clickCount === 1));
  events.length = 0;
  handlers.get('app:pointer:click')(10, 21, false);
  assert.deepEqual(events.map(event => event.type), ['mouseMove', 'mouseDown', 'mouseUp']);
});

test('a page click reports whether it landed on a field, or that no mouseup came', async t => {
  const { window } = new JSDOM('<input><input type="checkbox"><button></button><iframe></iframe>');
  const names = ['window', 'document', 'requestAnimationFrame'];
  const previous = new Map(names.map(name => [name, global[name]]));
  Object.assign(global, { window, document: window.document, requestAnimationFrame: callback => setTimeout(callback) });
  t.after(async () => {
    window.close();
    for (const [name, value] of previous) global[name] = value;
  });
  const { armClick, clickResult } = load('navigation/preload/cursor.ts', {
    electron: { ipcRenderer: {} }, 'envim/navigation/common/normalkeys': normalKeys, 'envim/navigation/common/scroll': scroll,
  });
  assert.equal(await clickResult(), false);
  const [text, checkbox, button, frame] = document.body.children;
  for (const [element, editable] of [[text, true], [checkbox, false], [button, false]]) {
    element.focus();
    armClick();
    window.dispatchEvent(new window.MouseEvent('mouseup'));
    assert.equal(await clickResult(), editable);
  }
  frame.focus();
  armClick();
  assert.equal(await clickResult(), true);
  button.focus();
  armClick();
  assert.equal(await clickResult(), false);
});

test('g / G scroll smoothly and keep the horizontal position', t => {
  const { window } = new JSDOM('<div></div>');
  const names = ['window', 'document'];
  const previous = new Map(names.map(name => [name, global[name]]));
  Object.assign(global, { window, document: window.document });
  t.after(() => {
    window.close();
    for (const [name, value] of previous) global[name] = value;
  });
  let target = null;
  const { scrollEdge } = load('navigation/preload/cursor.ts', {
    electron: { ipcRenderer: {} }, 'envim/navigation/common/normalkeys': normalKeys, 'envim/navigation/common/scroll': { findScrollable: () => target },
  });
  const scrolls = [];
  document.elementFromPoint = () => null;
  window.scrollTo = options => scrolls.push(options);
  Object.defineProperty(document.documentElement, 'scrollHeight', { value: 900 });
  scrollEdge('bottom', { x: 0, y: 0 }, 1);
  target = document.body.firstChild;
  target.scrollTo = options => scrolls.push(options);
  scrollEdge('top', { x: 0, y: 0 }, 1);
  assert.deepEqual(scrolls, [{ top: 900, behavior: 'smooth' }, { top: 0, behavior: 'smooth' }]);
});

test('page Escape returns to normal mode and the one typed in normal mode gets through', () => {
  const contents = Object.assign(new EventEmitter(), { id: 1, setWindowOpenHandler() {} });
  const prevented = [];
  let normal = 0;
  let owned = false;
  const input = (key, options) => {
    let blocked = false;
    contents.emit('before-input-event', { preventDefault: () => { blocked = true; } },
      { type: 'keyDown', key, code: key === '[' ? 'BracketLeft' : key, ...options });
    return blocked;
  };
  contents.sendInputEvent = event => prevented.push(input(event.keyCode));
  const { BrowserPage } = load('browser/main/page.ts', {
    'envim/navigation/common/normalkeys': normalKeys, electron: {}, dns: {}, 'envim/shared/common/schema': {},
    'envim/shared/main/window': { AppWindow: { win: { webContents: { focus() {} } } } },
    'envim/shared/main/emit': { Emit: { on() {}, off() {} } }, 'envim/browser/main/tools/dialogs': { Dialogs: { track() {} } },
  });
  const page = new BrowserPage(contents, () => {}, () => {}, () => normal++, () => owned);
  assert.ok(input('Escape'));
  assert.ok(input('[', { control: true }));
  assert.equal(normal, 2);
  for (const options of [{ shift: true }, { alt: true }, { meta: true }, { control: true }, { isComposing: true }]) assert.ok(!input('Escape', options));
  page.sendEscape();
  assert.deepEqual(prevented, [false]);
  assert.ok(input('Escape'), 'the bypass is used up');
  owned = true;
  assert.ok(!input('Escape'));
  assert.equal(normal, 3);
});
