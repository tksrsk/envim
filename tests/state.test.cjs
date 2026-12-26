const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { test } = require('node:test');
const ts = require('typescript');
const { events } = require('./fixtures/load.cjs');

function load() {
  const handlers = new Map();
  const sent = [];
  const filename = path.resolve(__dirname, '../shared/main/state.ts');
  const loaded = new Module(filename);
  loaded.require = name => name === 'envim/shared/main/emit' ? { Emit: {
    on: (event, handler) => handlers.set(event, handler),
    send: (...args) => sent.push(['send', ...args]),
    update: (...args) => sent.push(['update', ...args]),
  } } : events(name) ?? require(name);
  loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
  return { appState: loaded.exports.appState, handlers, sent };
}

test('each writer updates only its own part and the renderer receives the whole state', () => {
  const { appState, handlers, sent } = load();
  appState.update(state => ({ ...state, workspaceId: 'one', workspaces: [{ id: 'one', path: '/one' }, { id: 'two', path: '/two' }] }));
  appState.updateWorkspace('two', workspace => ({ ...workspace, acp: { sessionId: 'session', sessions: [{ id: 'session', name: 'Session' }] } }));
  appState.update(state => ({ ...state, browser: { selected: 1, groups: [] } }));

  const expected = {
    workspaceId: 'one',
    workspaces: [{ id: 'one', path: '/one' }, { id: 'two', path: '/two', acp: { sessionId: 'session', sessions: [{ id: 'session', name: 'Session' }] } }],
    browser: { selected: 1, groups: [] },
  };
  assert.deepEqual(appState.get(), expected);
  assert.deepEqual(sent.at(-1), ['update', 'app:state:changed', false, expected]);

  assert.deepEqual(appState.current(), { workspaceId: 'one', sessionId: undefined });
  appState.update(state => ({ ...state, workspaceId: 'two' }));
  assert.deepEqual(appState.current(), { workspaceId: 'two', sessionId: 'session' });
  expected.workspaceId = 'two';

  handlers.get('app:window:init')();
  assert.deepEqual(sent.at(-1), ['send', 'app:state:changed', expected]);
});
