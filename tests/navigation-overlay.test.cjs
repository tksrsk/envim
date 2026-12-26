const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { project } = require('./fixtures/load.cjs');

function setup() {
  const drawn = [];
  let view, window;
  class Page extends EventEmitter {
    ipc = new EventEmitter();
    mainFrame = {};
    zoom = 1;
    isDestroyed() { return !!this.destroyed; }
    close() { this.destroyed = true; }
    setWindowOpenHandler() {}
    loadURL() {}
    getZoomFactor() { return this.zoom; }
    send(...args) { drawn.push(args); }
  }
  class Window extends EventEmitter {
    shown = false;
    contentView = { addChildView() {} };
    constructor(options) { super(); this.options = options; window = this; }
    setIgnoreMouseEvents(value) { this.ignored = value; }
    setBounds(bounds) { this.bounds = bounds; }
    isDestroyed() { return !!this.destroyed; }
    destroy() { this.destroyed = true; this.emit('closed'); }
    isVisible() { return this.shown; }
    showInactive() { this.shown = true; }
    hide() { this.shown = false; }
  }
  const host = Object.assign(new EventEmitter(), {
    webContents: new Page(), focused: true, isDestroyed: () => false, isFocused() { return this.focused; }, isVisible: () => true, isMinimized: () => false,
    getContentBounds: () => ({ x: 10, y: 20, width: 800, height: 600 }),
  });
  const { CursorOverlay } = project({ mocks: { electron: {
    BaseWindow: Window, WebContentsView: class { webContents = new Page(); constructor(options) { this.options = options; view = this; } setBackgroundColor() {} setBounds() {} },
  } }, real: ['path'] })('navigation/main/overlay');
  const overlay = new CursorOverlay(host);
  const send = (patch, senderFrame = host.webContents.mainFrame) => host.webContents.ipc.emit('navigation:overlay:update', { senderFrame }, patch);
  return { overlay, host, view, window, drawn, send };
}
const cursor = { x: 1, y: 2, width: 8, height: 16 };

test('the overlay never takes the mouse or the focus and is drawn once it has loaded', () => {
  const { view, window, drawn, send } = setup();
  assert.equal(window.ignored, true);
  assert.equal(window.options.focusable, false);
  assert.match(view.options.webPreferences.preload, /preload\/overlay\.js$/);
  send({ cursor });
  assert.equal(drawn.length, 0);
  view.webContents.emit('did-finish-load');
  assert.deepEqual(drawn, [['navigation:overlay:changed', { pick: null, cursor, hints: [], zoom: 1 }]]);
  assert.equal(window.shown, true);
  assert.deepEqual(window.bounds, { x: 10, y: 20, width: 800, height: 600 });
});

test('it hides without content, without focus, and after a navigation', () => {
  const { host, view, window, send } = setup();
  view.webContents.emit('did-finish-load');
  assert.equal(window.shown, false);
  send({ cursor });
  host.emit('blur');
  assert.equal(window.shown, false);
  host.focused = false;
  send({ cursor });
  assert.equal(window.shown, false);
  host.focused = true;
  host.emit('focus');
  assert.equal(window.shown, true);
  host.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
  assert.equal(window.shown, true);
  host.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  assert.equal(window.shown, false);
  host.emit('closed');
  assert.equal(window.destroyed, true);
  assert.equal(view.webContents.destroyed, true);
});

test('hints of the page join those of the application, in the coordinates of the window', () => {
  const { overlay, host, view, drawn, send } = setup();
  view.webContents.emit('did-finish-load');
  host.webContents.zoom = 2;
  send({ hints: [{ label: 'a', x: 1, y: 1 }] });
  send({ hints: [] }, {});
  overlay.hints({ x: 100, y: 50, width: 1, height: 1 }, [{ label: 'sa', x: 20, y: 30 }]);
  assert.deepEqual(drawn.at(-1)[1].hints, [{ label: 'a', x: 1, y: 1 }, { x: 60, y: 40, label: 'sa' }]);
  assert.equal(drawn.at(-1)[1].zoom, 2);

  overlay.pick(cursor, { hover: cursor }, 3);
  assert.deepEqual(drawn.at(-1)[1].pick, { hover: cursor, area: cursor, zoom: 3 });
  // Only an element under the cursor is outlined.
  overlay.pick(cursor, { hover: null, selected: cursor });
  assert.equal(drawn.at(-1)[1].pick, null);
});
