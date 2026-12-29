const { test } = require('node:test');
const assert = require('node:assert/strict');
const { project } = require('./fixtures/load.cjs');

const bounds = { x: 8, y: 16, width: 32, height: 64 };
const image = { isEmpty: () => false, toPNG: () => Buffer.from('png'), toJPEG: () => Buffer.from('jpg') };

function fixture() {
  const captures = [], writes = [];
  const page = { mainFrame: {}, getZoomFactor: () => 1.25, isDestroyed: () => false,
    capturePage: async rect => { captures.push(rect); return image; } };
  const win = { webContents: page, getContentSize: () => [800, 600], isDestroyed: () => false };
  const electron = {
    app: { on() {}, commandLine: { appendSwitch() {} } },
    Menu: { setApplicationMenu() {}, buildFromTemplate() {} },
    clipboard: { write: async items => writes.push(items) },
    ClipboardItem: class { constructor(data) { Object.assign(this, data); } },
  };
  const load = project({ real: ['path', 'fs'], mocks: {
    electron, 'mime-types': {}, 'navigation/main/overlay': {}, 'shared/main/window': { AppWindow: { win } },
    'shared/main/emit': { Emit: { on() {} } }, 'shared/main/setting': {}, 'browser/main/view': {},
    'browser/main/pageclient': {}, 'browser/main/debugger': {}, 'browser/main/emulation': {},
  } });
  const { Bootstrap } = load('app/main/bootstrap');
  const app = new Bootstrap();
  const event = { sender: page, senderFrame: page.mainFrame };
  return { page, captures, writes, load, copy: (rect = bounds, source = event) => app.copySelection(source, rect) };
}

test('snapshots keep PNG for the host and JPEG for thumbnails', async () => {
  const { page, load } = fixture();
  const { BrowserCommands } = load('browser/main/commands');
  const tab = { view: { webContents: page } };
  const commands = new BrowserCommands({ tab: () => tab }, { visible: tab });
  assert.equal(await commands.onBrowserSnapshotTake(1, bounds), 'data:image/png;base64,cG5n');
  assert.equal(await commands.onBrowserSnapshotTake(1, bounds, 'thumbnail'), 'data:image/jpeg;base64,anBn');
});

test('selection copy converts CSS edges once and writes one PNG', async () => {
  const { copy, captures, writes } = fixture();
  assert.equal(await copy(), true);
  assert.deepEqual(captures, [{ x: 10, y: 20, width: 40, height: 80 }]);
  assert.equal(writes.length, 1);
  assert.equal(await writes[0][0]['image/png'].text(), 'png');
});

test('invalid host selection or sender cannot capture', async () => {
  const { copy, captures, page } = fixture();
  for (const value of [null, { x: NaN }, { y: -1 }, { width: 0 }, { height: 800 }])
    assert.equal(await copy(value && { ...bounds, ...value }), false);
  assert.equal(await copy(bounds, { sender: {} }), false);
  assert.equal(await copy(bounds, { sender: page, senderFrame: {} }), false);
  assert.deepEqual(captures, []);
});

test('empty or failed capture leaves clipboard intact', async t => {
  const { copy, page, writes } = fixture();
  page.capturePage = async () => ({ isEmpty: () => true });
  assert.equal(await copy(), false);
  t.mock.method(console, 'error', () => {});
  page.capturePage = async () => { throw new Error('unavailable'); };
  assert.equal(await copy(), false);
  assert.deepEqual(writes, []);
});
