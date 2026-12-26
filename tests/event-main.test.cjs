const assert = require('node:assert/strict');
const { test } = require('node:test');
const { project } = require('./fixtures/load.cjs');

function setup() {
  const ipc = new Map();
  const sent = [];
  const load = project({ mocks: {
    electron: { ipcMain: { handle: (name, handler) => ipc.set(name, handler) } },
    'shared/main/window': { AppWindow: { win: { webContents: { send: (...args) => sent.push(args) } } } },
  } });
  return { ...load('shared/main/emit'), ipc, sent };
}

test('handlers run in registration order and the first truthy result answers the caller', async () => {
  const { Emit, ipc } = setup();
  const order = [];
  Emit.on('app:window:init', () => { order.push('first'); });
  Emit.on('app:window:init', value => { order.push('second'); return value; });
  Emit.on('app:window:init', () => { order.push('third'); return 'late'; });

  assert.equal(ipc.size, 1);
  assert.equal(await ipc.get('app:window:init')({}, 'answer'), 'answer');
  assert.deepEqual(order, ['first', 'second', 'third']);
  assert.equal(await Emit.share('app:window:init', ''), 'late');
});

test('sharing an event nobody registered rejects', async () => {
  const { Emit } = setup();
  await assert.rejects(Emit.share('app:window:init'), TypeError);
});

test('a handler that throws rejects the caller and the handlers after it do not run', async () => {
  const { Emit } = setup();
  let later = false;
  Emit.on('app:window:init', () => { throw new Error('broken'); });
  Emit.on('app:window:init', () => { later = true; });
  await assert.rejects(Emit.share('app:window:init'), /broken/);
  assert.equal(later, false);
});

test('update skips unchanged values and off forgets the last one', () => {
  const { Emit, sent } = setup();
  Emit.update('app:theme:changed', false, 'dark');
  Emit.update('app:theme:changed', false, 'dark');
  Emit.update('app:theme:changed', false, 'light');
  assert.deepEqual(sent, [['app:theme:changed', 'dark'], ['app:theme:changed', 'light']]);

  Emit.off('app:theme:changed');
  Emit.update('app:theme:changed', false, 'light');
  assert.equal(sent.length, 3);
});

test('async update sends the first value at once and only the last one 200 ms later', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // A mocked timer does not convert to a number as a real one does.
  const { setTimeout: mocked } = global;
  let id = 0;
  global.setTimeout = (...args) => { mocked(...args); return ++id; };
  t.after(() => { global.setTimeout = mocked; });
  const { Emit, sent } = setup();
  Emit.update('app:theme:changed', true, 1);
  Emit.update('app:theme:changed', true, 2);
  Emit.update('app:theme:changed', true, 3);
  assert.deepEqual(sent, [['app:theme:changed', 1]]);
  t.mock.timers.tick(199);
  assert.equal(sent.length, 1);
  t.mock.timers.tick(1);
  assert.deepEqual(sent, [['app:theme:changed', 1], ['app:theme:changed', 3]]);

  // Back to the value already on screen within the window: nothing more to send.
  Emit.update('app:theme:changed', true, 4);
  Emit.update('app:theme:changed', true, 5);
  Emit.update('app:theme:changed', true, 4);
  t.mock.timers.tick(200);
  assert.deepEqual(sent.slice(2), [['app:theme:changed', 4]]);
});

test('disposing a workspace answers its pending calls with undefined and drops only its handlers', async () => {
  const { Emit, WorkspaceEmit, sent } = setup();
  const one = new WorkspaceEmit('one');
  const two = new WorkspaceEmit('two');
  one.on('neovim:command:run', () => new Promise(() => {}));
  two.on('neovim:command:run', () => 'two');
  one.send('neovim:cwd:changed', '/one');
  assert.deepEqual(sent, [['one:neovim:cwd:changed', '/one']]);

  // Emit answers with the promise itself, which Electron waits for.
  const pending = Emit.share('one:neovim:command:run');
  one.dispose();
  assert.equal(await pending, undefined);
  assert.equal(await one.share('neovim:command:run'), undefined);
  assert.equal(await two.share('neovim:command:run'), 'two');
});
