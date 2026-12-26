const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { project } = require('./fixtures/load.cjs');

function setup(t, saved) {
  const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'envim-controller-'));
  const file = path.join(appData, 'envim.json');
  if (saved) fs.writeFileSync(file, JSON.stringify(saved));

  const handlers = new Map();
  const sent = [];
  const nativeTheme = { shouldUseDarkColors: true, themeSource: 'system', on() {} };
  const workspace = { shared: [], nvim: {} };
  const before = new Set(['uncaughtException', 'unhandledRejection'].flatMap(name => process.listeners(name)));
  const load = project({ mocks: {
    electron: {
      app: { getPath: () => appData }, nativeTheme,
      ipcMain: { handle: (name, handler) => handlers.set(name, (...args) => handler({}, ...args)) },
      safeStorage: { isEncryptionAvailable: () => false },
    },
    child_process: {}, net: {}, dockerode: {}, ssh2: {}, neovim: {},
    'shared/main/window': { AppWindow: { win: { webContents: { send: (...args) => sent.push(args) } } } },
    'neovim/main/workspace': { Workspace: class {} },
  }, real: ['zod', 'events', 'path', 'fs', 'stream'] });
  const { AppController } = load('app/main/controller');
  const { Connection } = load('neovim/main/connection');
  new AppController;
  t.after(() => {
    for (const name of ['uncaughtException', 'unhandledRejection']) {
      process.listeners(name).filter(listener => !before.has(listener)).forEach(listener => process.off(name, listener));
    }
    fs.rmSync(appData, { recursive: true, force: true });
  });
  return { call: (name, ...args) => handlers.get(name)(...args), handlers, sent, nativeTheme, workspace, Connection, file };
}

test('starting sends the shared state and then the saved settings, as separate events', async t => {
  const { call, sent } = setup(t, { path: 'nvim', bookmarks: [{ name: 'One', path: '/one' }] });
  await call('app:window:init');
  assert.deepEqual(sent.map(([name]) => name), ['app:state:changed', 'app:setting:changed']);
  assert.deepEqual(sent[0][1], { workspaceId: '', workspaces: [], browser: { groups: [] } });
  assert.equal(sent[1][1].path, 'nvim');
  assert.deepEqual(sent[1][1].bookmarks, [{ name: 'One', path: '/one', selected: false }]);
});

test('without saved settings only the state is sent', async t => {
  const { call, sent } = setup(t);
  await call('app:window:init');
  assert.deepEqual(sent.map(([name]) => name), ['app:state:changed']);
});

test('settings are validated and written, and invalid ones are refused', async t => {
  const { call, file } = setup(t);
  await call('app:setting:save', { type: 'address', path: 'localhost:1' });
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.type, 'address');
  assert.deepEqual(Object.keys(saved.presets), ['[address]:localhost:1']);
  await assert.rejects(call('app:setting:save', { type: 'unknown' }), /type/);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).type, 'address');
});

test('deleting a preset answers the form only for "delete" and sends the settings again', async t => {
  const { call, sent } = setup(t);
  await call('app:setting:save', { type: 'address', path: 'localhost:1' });
  await call('app:preset:reply', 'address', 'localhost:1', undefined);
  assert.equal(sent.length, 0);
  await call('app:preset:reply', 'address', 'localhost:1', 'delete');
  assert.deepEqual(sent.map(([name, setting]) => [name, setting.path, setting.presets]), [['app:setting:changed', 'localhost:1', {}]]);
});

test('the theme follows the system unless one is given, and is sent once', async t => {
  const { call, sent, nativeTheme } = setup(t);
  assert.equal(await call('app:theme:set'), 'dark');
  assert.equal(await call('app:theme:set', 'light'), 'light');
  assert.equal(await call('app:theme:set', 'light'), 'light');
  assert.equal(nativeTheme.themeSource, 'light');
  assert.deepEqual(sent, [['app:theme:changed', 'dark'], ['app:theme:changed', 'light']]);
});

test('a system theme change reaches the active workspace after 200 ms', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { call, Connection, workspace } = setup(t);
  workspace.emit = { share: (...args) => { workspace.shared.push(args); return 'done'; } };
  await call('app:theme:sync');
  Connection.current = workspace;
  t.mock.timers.tick(200);
  assert.deepEqual(workspace.shared, [['neovim:command:run', 'set background=dark']]);
  assert.equal(await call('neovim:lua:forward', 'envim_open_file', ['/one']), 'done');
  assert.deepEqual(workspace.shared.at(-1), ['neovim:lua:call', 'envim_open_file', ['/one']]);
});
