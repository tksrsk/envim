const assert = require('node:assert/strict');
const { test } = require('node:test');
const { project } = require('./fixtures/load.cjs');

function setup(invoke = async () => undefined) {
  const incoming = new Map();
  const sent = [];
  let api;
  project({ mocks: { electron: {
    ipcRenderer: {
      on: (name, handler) => { incoming.set(name, [...incoming.get(name) ?? [], handler]); },
      invoke, send: (...args) => sent.push(args),
    },
    contextBridge: { exposeInMainWorld: (name, value) => { assert.equal(name, 'envimIPC'); api = value; } },
  } } })('app/preload');
  const calls = [];
  const listen = name => api.on(name, (...args) => calls.push([name, ...args]));
  return { api, sent, calls, listen, receive: (name, ...args) => incoming.get(name).forEach(handler => handler({}, ...args)) };
}

test('a call returns the answer of main and appears in the debug view', async () => {
  const { api, calls, listen } = setup(async (...args) => args);
  listen('app:ipc:traced');
  assert.deepEqual(await api.send('app:window:init', 1), ['app:window:init', 1]);
  assert.deepEqual(calls, [['app:ipc:traced', 'send', 'app:window:init', 1]]);
});

test('a failed call becomes a notification named after the event', async () => {
  const { api, calls, listen } = setup(async () => {
    throw new Error("Error invoking remote method 'app:window:init': TypeError: broken");
  });
  listen('app:notification:added');
  assert.equal(await api.send('app:window:init'), undefined);
  assert.deepEqual(calls, [['app:notification:added', '', { source: 'app', name: 'app:window:init', kind: 'error', detail: 'TypeError: broken' }]]);
});

test('a failure that is not an Error is not notified', async () => {
  const { api, calls, listen } = setup(() => Promise.reject('plain'));
  listen('app:notification:added');
  assert.equal(await api.send('app:window:init'), undefined);
  assert.deepEqual(calls, []);
});

test('received events reach the listeners before the debug view', () => {
  const { calls, listen, receive } = setup();
  listen('app:theme:changed');
  listen('app:ipc:traced');
  receive('app:theme:changed', 'dark');
  assert.deepEqual(calls, [['app:theme:changed', 'dark'], ['app:ipc:traced', 'receive', 'app:theme:changed', 'dark']]);
});

test('overlay patches are sent without waiting for an answer', () => {
  const { api, sent } = setup();
  api.overlay({ hints: [] });
  assert.deepEqual(sent, [['navigation:overlay:update', { hints: [] }]]);
});
