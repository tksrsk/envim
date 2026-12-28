const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { project, root } = require('./fixtures/load.cjs');
const { spawnSync } = require('node:child_process');

test('editor actions reject stale or malformed identifiers before requesting any operation', async () => {
  const action = workspace({ request: () => assert.fail('invalid operation') }).handlers['neovim:input:send'];
  for (const args of [['/', 0], ['q', -1], ['q', 0, 0], [':', 0, 4], ['q!', 1]]) {
    assert.equal(await action(...args), 'normal');
  }
});

// Evaluate the actual RPC against throwaway, user-config-free tabs. No buffer is written to disk.
function tabCase(name, key, heading, setup, check) {
  test(name, async () => {
    const action = workspace({ request(method, [source, [operation, target, isHeading]]) {
      assert.equal(method, 'nvim_exec_lua');
      assert.deepEqual([operation, target, isHeading], [key, 17, heading]);
      const script = `local function run()
        local api = vim.api
        local action = function(...) ${source} end
        ${setup}
        local result = action("${operation}", target, ${isHeading})
        ${check}
      end
      local ok, err = pcall(run)
      if not ok then print(err) vim.cmd("cquit 1") end`;
      const result = spawnSync('nvim', ['--headless', '--clean', '-i', 'NONE', '-c', 'lua ' + script, '-c', 'qa!'],
        { encoding: 'utf8', timeout: 5000 });
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stderr);
    } }).handlers['neovim:input:send'];
    await action(key, heading ? 0 : 17, heading ? 17 : undefined);
  });
}

tabCase('a reordered tab is closed by handle, even when two tabs show the same buffer', 'q', true,
  'local target = api.nvim_get_current_tabpage() vim.cmd("tab split") vim.cmd("tabmove 0")',
  'assert(not api.nvim_tabpage_is_valid(target)) assert(#api.nvim_list_tabpages() == 1)');
tabCase('a vanished editor window cannot close a different tab', 'q', false,
  'vim.cmd("tabnew") local target = 999999', 'assert(#api.nvim_list_tabpages() == 2)');
tabCase('last tab survives a close request over a split', 'q', false,
  'vim.cmd("split") local target = api.nvim_get_current_win()', 'assert(#api.nvim_list_wins() == 2)');
tabCase('close goes through confirmation and cancellation leaves the tab alive', 'q', true,
  'local target = api.nvim_get_current_tabpage() vim.cmd("tabnew") local seen vim.cmd = function(cmd) seen = cmd end',
  'assert(seen == "confirm tabclose 1") assert(api.nvim_tabpage_is_valid(target))');
tabCase('an active command line prevents even a different tab from closing', 'q', true,
  'local target = api.nvim_get_current_tabpage() vim.cmd("tabnew") api.nvim_get_mode = function() return {mode="c"} end',
  'assert(result == "normal") assert(#api.nvim_list_tabpages() == 2)');

async function embedded(t) {
  const child = require('node:child_process').spawn('nvim', ['--embed', '--clean', '-n', '-i', 'NONE']);
  t.after(() => child.kill());
  const nvim = require('neovim').attach({ proc: child });
  await nvim.uiAttach(80, 24, { ext_linegrid: true, ext_messages: true, ext_cmdline: true });
  const { handlers } = workspace(nvim);
  const lua = source => nvim.executeLua('local api = vim.api ' + source, []);
  const state = () => lua('return {api.nvim_get_current_tabpage(), api.nvim_get_current_win(), vim.fn.getcmdline(), vim.fn.getcmdpos(), vim.fn.mode(), vim.fn.getcmdtype(), api.nvim_get_current_line()}');
  async function waitMode(mode) {
    for (let i = 0; i < 100; i++) {
      if ((await state())[4] === mode) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail('Neovim did not reach mode ' + mode);
  }
  const enterNormal = () => handlers['neovim:api:call']('nvim_feedkeys', ['\x1c\x0e', 'n', false]);
  return { nvim, enterNormal, action: handlers['neovim:input:send'], lua, state, waitMode };
}

for (const key of [':', '/', 'n', 'N']) {
  test('embedded Neovim handles ' + key + ' from insert in the pointed split without changing text', async t => {
    const { action, nvim, lua, state, waitMode } = await embedded(t);
    const target = await lua('local win = api.nvim_get_current_win() vim.cmd("split") return win');
    await nvim.input('iedited');
    await waitMode('i');
    const before = await state();
    assert.notEqual(before[1], target);
    assert.equal(before[6], 'edited');
    assert.equal(await lua('return vim.fn.getreg("/")'), '');
    assert.equal(await action(key, target), 'editor');
    const command = key === ':' || key === '/';
    await waitMode(command ? 'c' : 'n');
    const after = await state();
    assert.equal(after[1], target);
    assert.equal(after[2], '');
    assert.equal(after[5], command ? key : '');
    assert.equal(after[6], 'edited');
  });
}

for (const [keys, mode] of [['iedited', 'i'], ['v', 'v'], ['R', 'R'], [':quit!', 'c'], ['/xyz', 'c'], ['?', 'c'], ['d', 'no']]) {
  test('returning to Envim cancels ' + keys + ' in embedded Neovim', async t => {
    const { action, enterNormal, nvim, state, waitMode, lua } = await embedded(t);
    await nvim.input(keys);
    if (mode === 'no') assert.equal(await lua('return api.nvim_get_mode().mode'), mode);
    else await waitMode(mode);
    const before = await state();
    await enterNormal();
    await waitMode('n');
    const after = await state();
    assert.equal(after[2], '');
    assert.equal(after[6], before[6]);
    assert.equal(await action(':', after[1]), 'editor');
    await waitMode('c');
    assert.equal((await state())[2], '');
  });
}

test('only a manually typed Ctrl-backslash triggers the terminal mapping', async t => {
  const { enterNormal, nvim, lua, waitMode } = await embedded(t);
  await lua("vim.g.toggles = 0; vim.keymap.set({'n', 'i'}, string.char(28), function() vim.g.toggles = vim.g.toggles + 1 end)");
  await nvim.input('i');
  await waitMode('i');
  await enterNormal();
  await waitMode('n');
  assert.equal(await lua('return vim.g.toggles'), 0);
  await nvim.input('<C-\\>');
  assert.equal(await lua('return vim.g.toggles'), 1);
});

test('cancelling a search permits tab selection and a fresh command', async t => {
  const { action, enterNormal, nvim, state, lua, waitMode } = await embedded(t);
  const tab = await lua('local tab = api.nvim_get_current_tabpage() vim.cmd("tabnew") return tab');
  await nvim.input('/xyz<Left>');
  await waitMode('c');
  await enterNormal();
  await waitMode('n');
  await action('select', 0, tab);
  const [selected, win] = await state();
  assert.equal(selected, tab);
  assert.equal(await action(':', win), 'editor');
  await waitMode('c');
  assert.equal((await state())[2], '');
});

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
