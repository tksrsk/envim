const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { project, root } = require('./fixtures/load.cjs');

function workspace(nvim = {}, setting) {
  const order = [], shared = [];
  const handlers = {};
  const part = name => class { constructor() { order.push(name); } };
  const load = project({ mocks: {
    neovim: {},
    'shared/main/emit': {
      Emit: { share: (...args) => shared.push(args) },
      WorkspaceEmit: class {
        constructor() { order.push('emit'); }
        on(event, handler) { handlers[event] = handler; }
        dispose() { order.push('dispose:emit'); }
      },
    },
    'shared/main/setting': { Setting: { get: () => setting } },
    'acp/main/agent': { Acp: part('acp') },
    'neovim/main/rpc': { NeovimRpc: part('app') },
    'neovim/main/autocmd': { Autocmd: part('autocmd') },
    'neovim/main/clipboard': { Clipboard: part('clipboard') },
    'neovim/main/luafunctions': { LuaFunctions: part('function') },
    'neovim/main/grids': { Grids: class {
      constructor() { order.push('grids'); }
      get() { return { setInfo: info => shared.push(['info', info]) }; }
      setStatus(...args) { shared.push(['status', ...args]); }
      flush() { shared.push(['flush']); }
    } },
    'neovim/main/messages': { Messages: part('messages') },
    'neovim/main/highlights': { Highlights: part('highlights') },
    'browser/main/tools/scopes': { browserScopes: { release: () => order.push('dispose:scopes') } },
    'mcp/main/gateway': { McpGateway: class { constructor() { order.push('mcp'); } dispose() { order.push('dispose:mcp'); } } },
  }, real: ['crypto', 'fs', 'path'] });
  const { Workspace } = load('neovim/main/workspace');
  return { workspace: new Workspace(nvim, '/one'), handlers, order, shared };
}

test('a workspace builds its parts in a fixed order and releases them', () => {
  const h = workspace();
  assert.deepEqual(h.order, ['emit', 'messages', 'app', 'autocmd', 'clipboard', 'function', 'highlights', 'grids', 'acp', 'mcp']);
  h.order.length = 0;
  h.workspace.dispose();
  assert.deepEqual(h.order, ['dispose:emit', 'dispose:scopes', 'dispose:mcp']);
});

test('requests of the renderer become Neovim calls', async () => {
  const calls = [];
  const record = name => async (...args) => { calls.push([name, ...args]); return name; };
  const h = workspace({ request: record('request'), command: record('command'), input: record('input'), inputMouse: record('mouse'),
    uiTryResize: record('resize'), uiTryResizeGrid: async () => { throw new Error('closed'); } });
  assert.equal(await h.handlers['neovim:function:call']('win_gotoid', [1]), 'request');
  await h.handlers['neovim:lua:call']('envim_open_file', ['/one']);
  await h.handlers['neovim:mouse:send'](2, 'left', 'press', 'S', 3, 4);
  h.handlers['neovim:grid:resize'](0, 80, 24);
  h.handlers['neovim:grid:resize'](2, 80, 24);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [
    ['request', 'nvim_call_function', ['win_gotoid', [1]]], ['request', 'nvim_exec_lua', ['return envim_open_file(...)', ['/one']]],
    ['mouse', 'left', 'press', 'S', 2, 3, 4], ['resize', 80, 24],
  ]);
  assert.deepEqual(h.shared, [['status', 2, 'delete', true]]);
});

test('a directory of another bookmark opens its workspace', () => {
  const setting = { bookmarks: [{ path: '/one' }, { path: '/two' }, { path: '/two/inner' }] };
  const h = workspace({}, setting);
  h.handlers['neovim:cwd:sync']('/one/src');
  h.handlers['neovim:cwd:sync']('/twofold');
  assert.deepEqual(h.shared, []);
  assert.equal(h.workspace.cwd, '/twofold');
  h.handlers['neovim:cwd:sync']('/two/inner/src');
  assert.deepEqual(h.shared, [['neovim:connection:open', setting, '/two/inner']]);
});

test('the Lua files shipped with the application are run in Neovim', async () => {
  const sources = [];
  const h = workspace({ lua: source => sources.push(source) });
  h.handlers['neovim:lua:load']('autocmd.lua');
  while (!sources.length) await new Promise(resolve => setImmediate(resolve));
  assert.equal(sources[0], fs.readFileSync(path.join(root, 'lua/autocmd.lua'), 'utf8'));

  const files = [];
  const load = project({ mocks: { electron: {} } });
  const parent = { emit: { share: (...args) => files.push(args) } };
  new (load('neovim/main/autocmd').Autocmd)(parent);
  new (load('neovim/main/clipboard').Clipboard)(parent);
  new (load('neovim/main/luafunctions').LuaFunctions)(parent);
  assert.deepEqual(files, [['neovim:lua:load', 'autocmd.lua'], ['neovim:lua:load', 'clipboard.lua'], ['neovim:lua:load', 'function.lua']]);
});

test('pasting keeps the register type only while the clipboard is unchanged', async () => {
  let text = '';
  const electron = { clipboard: { writeText: value => { text = value; }, readText: () => text } };
  const { Clipboard } = project({ mocks: { electron } })('neovim/main/clipboard');
  const clipboard = new Clipboard({ emit: { share() {} } });
  const paste = async () => {
    let answer;
    await clipboard.paste({ send: value => { answer = value; } });
    return answer;
  };
  await clipboard.copy(['one', 'two'], 'b');
  assert.equal(text, 'one\ntwo');
  assert.deepEqual(await paste(), [['one', 'two'], 'b']);
  text = 'other\nlines';
  assert.deepEqual(await paste(), [['other', 'lines'], 'V']);
  text = 'word';
  assert.deepEqual(await paste(), [['word'], 'v']);
});

test('a highlight reports whether anything visible changed', () => {
  const { Highlights } = project()('neovim/main/highlights');
  const highlights = new Highlights();
  assert.equal(highlights.get('1'), undefined);
  assert.equal(highlights.set('1', { foreground: 1, background: 2 }, false), true);
  assert.equal(highlights.set('1', { foreground: 1, background: 2 }, false), false);
  assert.deepEqual(highlights.get('1'), { fg: 1, bg: 2, sp: 0x03000000 });
  assert.equal(highlights.set('1', { foreground: 1, background: 2, reverse: true }, false), true);
  assert.deepEqual(highlights.get('1'), { fg: 2, bg: 1, sp: 0x03000000 });
  assert.equal(highlights.set('1', { foreground: 1, background: 2, reverse: true, underline: true }, true), true);
  assert.deepEqual(highlights.get('1'), { fg: 2, bg: 0x04000001, sp: 0x0b000000 });
});
