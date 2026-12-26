const assert = require('node:assert/strict');
const { test } = require('node:test');
const { project } = require('./fixtures/load.cjs');

function setup(t) {
  const listeners = new Map();
  const sent = [];
  const previous = global.window;
  global.window = { envimIPC: {
    on: (name, callback) => { listeners.set(name, [...listeners.get(name) ?? [], callback]); },
    send: async (...args) => { sent.push(args); return 'answer'; },
  } };
  t.after(() => { global.window = previous; });
  const receive = (name, ...args) => (listeners.get(name) ?? []).forEach(callback => callback(...args));
  return { ...project()('shared/renderer/emit'), listeners, sent, receive };
}

test('a workspace prefixes its events in both directions', async t => {
  const { WorkspaceEmit, sent, receive } = setup(t);
  const emit = new WorkspaceEmit('one');
  const received = [];
  emit.on('neovim:cwd:changed', cwd => received.push(cwd));
  receive('one:neovim:cwd:changed', '/one');
  receive('two:neovim:cwd:changed', '/two');
  receive('neovim:cwd:changed', '/none');
  emit.share('neovim:cwd:changed', '/shared');
  assert.deepEqual(received, ['/one', '/shared']);

  assert.equal(await emit.send('neovim:command:run', 'mode'), 'answer');
  assert.deepEqual(sent, [['one:neovim:command:run', 'mode']]);
});

test('an event is taken from IPC once and reaches every callback in order', t => {
  const { Emit, listeners, receive } = setup(t);
  const calls = [];
  const first = value => calls.push(['first', value]);
  const second = value => calls.push(['second', value]);
  Emit.on('app:theme:changed', first);
  Emit.on('app:theme:changed', second);
  assert.equal(listeners.get('app:theme:changed').length, 1);
  receive('app:theme:changed', 'dark');
  Emit.off('app:theme:changed', first);
  receive('app:theme:changed', 'light');
  assert.deepEqual(calls, [['first', 'dark'], ['second', 'dark'], ['second', 'light']]);

  Emit.off('app:theme:changed', second);
  Emit.on('app:theme:changed', first);
  assert.equal(listeners.get('app:theme:changed').length, 1);
});

test('sharing or removing an unknown event is harmless, and share stays inside the renderer', t => {
  const { Emit, sent, listeners } = setup(t);
  Emit.share('app:theme:changed', 'dark');
  Emit.off('app:theme:changed', () => {});
  assert.equal(sent.length, 0);
  assert.equal(listeners.size, 0);
});
