const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { project } = require('./fixtures/load.cjs');

const settle = () => new Promise(resolve => setImmediate(resolve));

// The real RPC, grids and highlights on a workspace that records what it tells the renderer.
function setup({ opened = false } = {}) {
  const global = [], sent = [], shared = [], calls = [];
  const record = name => (...args) => { calls.push([name, ...args]); };
  const load = project({ mocks: { 'shared/main/emit': { Emit: {
    share: (...args) => { global.push(args); }, send: (...args) => { global.push(args); },
  } } } });
  const { NeovimRpc } = load('neovim/main/rpc');
  const { Grids } = load('neovim/main/grids');
  const { Highlights } = load('neovim/main/highlights');
  const nvim = Object.assign(new EventEmitter(), { call: async () => [{ name: 'File' }, { name: 'PopUp' }, { name: ']Hidden' }] });
  const workspace = {
    id: 'w1', nvim, highlights: new Highlights(),
    emit: {
      send: (...args) => { sent.push(args); },
      update: (name, _async, ...args) => { sent.push([name, ...args]); },
      share: async (...args) => { shared.push(args); return opened; },
    },
    clipboard: { copy: record('copy'), paste: record('paste') },
    acp: { notify: record('notify') },
    mcpGateway: { onOpen: record('open'), onData: record('data'), onClose: record('close') },
    messages: { show: record('show'), status: record('status'), clear: record('clear'), showHistory: record('history'), flush: record('flush') },
  };
  workspace.grids = new Grids(workspace);
  const rpc = new NeovimRpc(workspace);
  const named = name => sent.filter(([event]) => event === name).map(([, ...args]) => args);
  return {
    rpc, workspace, nvim, global, sent, shared, calls, named,
    redraw: (...events) => nvim.emit('notification', 'redraw', events),
    lua: (name, ...args) => nvim.emit('notification', name, args),
    last: name => named(name).at(-1),
    info: gid => workspace.grids.get(gid).getInfo(),
    windows: () => named('neovim:window:updated').at(-1)[0],
    ready: gid => workspace.grids.onReady(gid, workspace.grids.get(gid).getInfo().revision),
  };
}

test('notifications of the Lua side reach the part that handles them', async () => {
  const { lua, calls, global, shared, sent } = setup();
  lua('envim_clipboard', ['a'], 'v');
  lua('envim_mcp_open', 'c1');
  lua('envim_mcp_data', 'c1', 'text');
  lua('envim_mcp_close', 'c1');
  lua('envim_acp_error', 'broken');
  assert.deepEqual(calls, [['copy', ['a'], 'v'], ['open', 'c1'], ['data', 'c1', 'text'], ['close', 'c1'], ['notify', 'error', 'broken']]);
  lua('envim_acp_stdout', 'line');
  lua('envim_acp_exited', 1);
  lua('envim_acp_terminal_output', { terminalId: 't', output: 'o' });
  lua('envim_acp_terminal_exit', { terminalId: 't', exitCode: 0 });
  assert.deepEqual(shared.map(([, value]) => value), ['line', 1, { terminalId: 't', output: 'o' }, { terminalId: 't', exitCode: 0 }]);
  assert.equal(new Set(shared.map(([name]) => name)).size, 4);
  lua('envim_acp_file_add', '/a.ts');
  assert.ok(sent.some(([, value]) => value === '/a.ts'));
  lua('envim_setbackground', 'light');
  assert.equal(global.at(-1)[1], 'light');
  assert.doesNotThrow(() => lua('unknown_event', 1));
});

test('a clipboard request is answered by the clipboard, and another request by nothing', () => {
  const { nvim, calls } = setup();
  const response = { send() {} };
  nvim.emit('request', 'envim_clipboard', [], response);
  nvim.emit('request', 'other', [], response);
  assert.deepEqual(calls, [['paste', response]]);
});

test('an address opens a browser tab, and a path opens a file first', async () => {
  const file = setup({ opened: true });
  file.lua('envim_openurl', ' src/a.ts ');
  await settle();
  assert.deepEqual(file.shared, [['neovim:lua:call', 'envim_open_file', ['src/a.ts']]]);
  assert.deepEqual(file.global, [], 'an opened file needs no tab');

  const word = setup();
  word.lua('envim_openurl', 'some words');
  await settle();
  assert.equal(word.global.at(-1)[1], 'some words');
  word.lua('envim_openurl', 'HTTPS://envim.test');
  await settle();
  assert.equal(word.shared.length, 1, 'an address is not looked up as a file');
  assert.equal(word.global.at(-1)[1], 'HTTPS://envim.test');
  word.lua('envim_openurl', undefined);
  await settle();
  assert.equal(word.global.length, 2);
});

test('the menu leaves out the popup menus', async () => {
  const { last, redraw, named } = setup();
  await settle();
  assert.deepEqual(last('neovim:menu:updated'), [[{ name: 'File' }]]);
  redraw(['update_menu', []]);
  await settle();
  assert.equal(named('neovim:menu:updated').length, 2);
});

test('grid lines are written with repeats and the highlight of the cell before, and flushed once the renderer is ready', () => {
  const { redraw, named, ready } = setup();
  redraw(['hl_attr_define', [7, { foreground: 1 }, {}, [{ kind: 'ui' }]]], ['grid_resize', [1, 6, 2]], ['grid_line', [1, 0, 0, [['a', 7], ['b', 7, 2], ['c']]]], ['flush']);
  assert.deepEqual(named('neovim:grid:flushed:1'), [], 'nothing is sent before the renderer is ready');
  ready(1);
  const cells = named('neovim:grid:flushed:1')[0][0][0].cells;
  assert.equal(cells.length, 12);
  assert.deepEqual(cells.filter(cell => cell.row === 0).map(cell => cell.text).join(''), 'abbc  ');
  assert.equal(cells[3].hl, 7, 'a cell without a highlight takes the one before');
  assert.deepEqual(named('neovim:highlight:changed')[0][0], [{ id: 7, ui: true, hl: { foreground: 1 } }]);
});

test('a highlight that did not change is not sent again', () => {
  const { redraw, last } = setup();
  const define = ['hl_attr_define', [7, { bold: true }, {}, []]];
  redraw(structuredClone(define));
  assert.equal(last('neovim:highlight:changed')[0].length, 1);
  redraw(structuredClone(define));
  assert.deepEqual(last('neovim:highlight:changed'), [[]]);
});

test('default colors fall back to white on black, and the special color to the foreground', () => {
  const { redraw, last } = setup();
  redraw(['default_colors_set', [-1, -1, -1]]);
  assert.deepEqual(last('neovim:highlight:changed')[0][0].hl, { foreground: 0xffffff, background: 0, special: 0xffffff });
  redraw(['default_colors_set', [1, 2, 3]]);
  assert.deepEqual(last('neovim:highlight:changed')[0][0], { id: '0', ui: true, hl: { foreground: 1, background: 2, special: 3 } });
});

for (const [name, scroll, expected] of [
  ['up', [0, 3, 0, 2, 1, 0], ['bb', 'cc', 'cc']],
  ['down', [0, 3, 0, 2, -1, 0], ['aa', 'aa', 'bb']],
]) {
  test(`scrolling ${name} moves the lines and tells the area`, () => {
    const { redraw, workspace, named, ready } = setup();
    redraw(['hl_attr_define', [0, {}, {}, []]], ['grid_resize', [1, 2, 3]]);
    ready(1);
    redraw(['grid_line', ...['a', 'b', 'c'].map((text, row) => [1, row, 0, [[text, 0, 2]]])], ['flush']);
    redraw(['grid_scroll', [1, ...scroll]], ['flush']);
    const flush = named('neovim:grid:flushed:1').at(-1)[0];
    assert.deepEqual(flush.at(-1).scroll, { x: 0, y: 0, width: 2, height: 3, rows: scroll[4], cols: 0 });
    workspace.grids.refresh();
    redraw(['flush']);
    const cells = named('neovim:grid:flushed:1').at(-1)[0][0].cells;
    assert.deepEqual([0, 1, 2].map(row => cells.filter(cell => cell.row === row).map(cell => cell.text).join('')), expected);
  });
}

test('clearing a grid empties it and tells the renderer', () => {
  const { redraw, workspace, named, ready } = setup();
  redraw(['hl_attr_define', [0, {}, {}, []]], ['grid_resize', [1, 2, 1]], ['grid_line', [1, 0, 0, [['x', 0, 2]]]], ['grid_clear', [1]]);
  assert.equal(named('neovim:grid:cleared:1').length, 1);
  ready(1);
  assert.deepEqual(named('neovim:grid:flushed:1').at(-1)[0][0].cells.map(cell => cell.text), [' ', ' ']);
  assert.equal(workspace.grids.get(1).getInfo().width, 2);
});

test('a window is placed inside the screen, and the first grid stays at the back', () => {
  const { redraw, info, windows } = setup();
  redraw(['grid_resize', [1, 80, 24], [2, 20, 10]], ['win_pos', [2, { id: 1000 }, 20, 70, 20, 10]], ['grid_cursor_goto', [2, 1, 3]], ['flush']);
  const { x, y, width, height, winid, zIndex, type } = info(2);
  assert.deepEqual({ x, y, width, height, winid, zIndex, type }, { x: 60, y: 14, width: 20, height: 10, winid: 1000, zIndex: 3, type: 'normal' });
  assert.equal(windows().find(win => win.gid === 2).focus, true);
  assert.equal(windows().find(win => win.gid === 1).focus, false);
  redraw(['win_pos', [1, null, 0, 0, 80, 24]]);
  assert.equal(info(1).zIndex, 1);
});

test('the cursor is told at the place of its window, and a move to another window updates both', () => {
  const { redraw, last, windows, workspace } = setup();
  redraw(['grid_resize', [1, 80, 24], [2, 20, 10], [3, 20, 10]], ['win_pos', [2, { id: 1 }, 2, 5, 20, 10], [3, { id: 2 }, 12, 0, 20, 10]], ['grid_cursor_goto', [2, 1, 3]], ['flush']);
  assert.deepEqual(last('neovim:cursor:moved')[0], { x: 8, y: 3, width: 1, zIndex: 4 });
  redraw(['grid_cursor_goto', [3, 0, 0]], ['flush']);
  assert.deepEqual(windows().map(({ gid, focus }) => [gid, focus]), [[2, false], [3, true]]);
  redraw(['grid_cursor_goto', [1, 0, 0]], ['flush']);
  assert.deepEqual(last('neovim:cursor:moved')[0], { x: 0, y: 12, width: 1, zIndex: 4 }, 'the first grid does not take the cursor from a window');
  assert.equal(workspace.grids.findByWinId(2).getInfo().gid, 3);
  assert.equal(workspace.grids.findByWinId(99), undefined);
});

test('a floating window is anchored to its parent, or placed where Neovim says', () => {
  const { redraw, info } = setup();
  redraw(['grid_resize', [1, 80, 24], [2, 40, 20], [4, 10, 4]], ['win_pos', [2, { id: 1 }, 2, 5, 40, 20]]);
  redraw(['win_float_pos', [4, { id: 9 }, 'NW', 2, 3, 6, true, 50]]);
  assert.deepEqual([info(4).x, info(4).y, info(4).zIndex, info(4).type], [11, 5, 50, 'floating']);
  redraw(['win_float_pos', [4, { id: 9 }, 'SE', 2, 10, 20, true, 50]]);
  assert.deepEqual([info(4).x, info(4).y], [15, 8]);
  redraw(['win_float_pos', [4, { id: 9 }, 'NW', 2, 3, 6, false, 50, 70, 1, 2]]);
  assert.deepEqual([info(4).x, info(4).y, info(4).zIndex, info(4).focusable], [2, 1, 70, false]);
});

test('of two floats of one layer, only the outer one has a shadow, whichever comes first', () => {
  for (const order of [[4, 5], [5, 4]]) {
    const { redraw, info } = setup();
    const floats = { 4: [4, { id: 1 }, 'NW', 1, 1, 1, true, 50], 5: [5, { id: 2 }, 'NW', 1, 3, 3, true, 50] };
    redraw(['grid_resize', [1, 80, 24], [4, 20, 10], [5, 5, 3]], ['win_float_pos', ...order.map(gid => floats[gid])]);
    assert.deepEqual([info(4).shadow, info(5).shadow], [true, false], `order ${order}`);
  }
});

test('floats side by side both keep their shadow, and a closed one leaves its layer', () => {
  const { redraw, info, windows } = setup();
  redraw(['grid_resize', [1, 80, 24], [4, 10, 5], [5, 10, 5]], ['win_float_pos', [4, { id: 1 }, 'NW', 1, 0, 0, true, 50], [5, { id: 2 }, 'NW', 1, 0, 30, true, 50]]);
  assert.deepEqual([info(4).shadow, info(5).shadow], [true, true]);
  redraw(['win_close', [4]], ['flush']);
  assert.equal(windows().find(win => win.gid === 4).status, 'delete');
  redraw(['grid_resize', [6, 4, 2]], ['win_float_pos', [6, { id: 3 }, 'NW', 1, 1, 1, true, 50]]);
  assert.equal(info(6).shadow, true, 'the closed float no longer holds the place');
});

test('hidden windows are told as hidden, and destroyed or empty ones as deleted', () => {
  const { redraw, windows } = setup();
  redraw(['grid_resize', [1, 80, 24], [2, 10, 5], [3, 10, 5], [4, 0, 0]], ['flush']);
  assert.equal(windows().find(win => win.gid === 4).status, 'delete');
  redraw(['win_hide', [2]], ['grid_destroy', [3]], ['flush']);
  assert.deepEqual(windows().map(({ gid, status }) => [gid, status]), [[2, 'hide'], [3, 'delete']]);
});

test('a window larger than the screen asks for a smaller grid', () => {
  const { redraw, shared } = setup();
  redraw(['grid_resize', [1, 80, 24], [2, 100, 30]], ['flush']);
  assert.deepEqual(shared, [['neovim:grid:resize', 2, 78, 22]]);
});

test('an external window is placed once its size is known, and not when it is gone', async () => {
  const { redraw, info } = setup();
  const external = valid => ({ id: 5, valid: Promise.resolve(valid), width: Promise.resolve(30), height: Promise.resolve(8) });
  redraw(['grid_resize', [1, 80, 24], [7, 10, 5], [8, 10, 5]], ['win_external_pos', [7, external(true)], [8, external(false)]]);
  await settle();
  assert.deepEqual([info(7).type, info(7).width, info(7).height, info(7).zIndex], ['external', 30, 8, 10000]);
  assert.equal(info(8).type, 'normal');
});

test('the message area reaches from its row to the bottom and takes no focus', () => {
  const { redraw, info } = setup();
  redraw(['grid_resize', [1, 80, 24]], ['msg_set_pos', [9, 20]]);
  const { x, y, width, height, focusable, winid } = info(9);
  assert.deepEqual({ x, y, width, height, focusable, winid }, { x: 0, y: 20, width: 80, height: 4, focusable: false, winid: 0 });
});

test('tabs and buffers are told with the active one, and a tab without a buffer is left out', async () => {
  const { redraw, last } = setup();
  const tab = (data, buffer) => ({ data, window: { buffer } });
  const first = tab(1, Promise.resolve({ data: 11 }));
  redraw(['tabline_update', [first, [{ tab: first, name: 'a%20b' }, { tab: tab(2, Promise.reject(new Error('gone'))), name: 'gone' }], { data: 12 }, [{ buffer: { data: 11 }, name: 'a' }, { buffer: { data: 12 }, name: 'b' }]]]);
  await settle();
  assert.deepEqual(last('neovim:tabline:updated'), [
    [{ tabId: 1, name: 'a b', buffer: 11, active: true }],
    [{ name: 'a', buffer: 11, active: false }, { name: 'b', buffer: 12, active: true }],
  ]);
});

test('the command line is shown, moved and hidden, and only a prompt asks for attention', () => {
  const { redraw, last, named, global } = setup();
  redraw(['cmdline_show', [[['a', 'x']], 1, ':', '', 0]]);
  assert.deepEqual(last('neovim:cmdline:shown'), [[['a', 'x']], 1, ':', 0]);
  redraw(['cmdline_show', [[], 0, '', 'Name? ', 2]]);
  assert.deepEqual(global.at(-1).slice(1), ['w1', { source: 'neovim', name: 'Neovim', kind: 'waiting', detail: 'Name? ' }]);
  const asked = global.length;
  redraw(['cmdline_pos', [3]], ['cmdline_special_char', ['^', true]], ['cmdline_hide', []]);
  assert.deepEqual(last('neovim:cmdline-cursor:moved'), [3]);
  assert.deepEqual(last('neovim:cmdline-special:shown'), ['^', true]);
  assert.deepEqual(last('neovim:cmdline:shown'), [[], 0, '', 0]);
  assert.equal(global.length, asked);
  redraw(['cmdline_block_show', [[[['a', 'one']]]]], ['cmdline_block_append', [[['a', 'two']]]], ['cmdline_block_hide']);
  assert.deepEqual(named('neovim:cmdline-block:shown'), [[[[['a', 'one']]]], [[[['a', 'two']]]]]);
  assert.equal(named('neovim:cmdline-block:hidden').length, 1);
});

test('the completion menu opens below the cursor, above it near the bottom, and beside the command line', () => {
  const { redraw, last } = setup();
  const items = Array.from({ length: 5 }, (_, i) => [`word${i}`, 'f', 'menu', 'info']);
  redraw(['grid_resize', [1, 80, 24]], ['popupmenu_show', [items, 0, 2, 4, 1]]);
  const shown = last('neovim:popupmenu:shown')[0];
  assert.deepEqual({ ...shown, items: shown.items[0] }, { items: { word: 'word0', kind: 'f', menu: 'menu' }, selected: 0, start: 0, row: 3, col: 4, height: 5, zIndex: 2 });
  redraw(['popupmenu_show', [items, 0, 22, 78, 1]]);
  assert.deepEqual([last('neovim:popupmenu:shown')[0].row, last('neovim:popupmenu:shown')[0].col], [17, 70]);
  redraw(['popupmenu_show', [items, 0, 0, 0, -1]]);
  assert.deepEqual([last('neovim:popupmenu:shown')[0].col, last('neovim:popupmenu:shown')[0].zIndex], [11, 21]);
  redraw(['popupmenu_select', [2]], ['popupmenu_hide']);
  assert.deepEqual(last('neovim:popupmenu:selected'), [2]);
  assert.deepEqual(last('neovim:popupmenu:hidden'), []);
});

test('messages go to the message list with all they carry', () => {
  const { redraw, calls } = setup();
  redraw(['msg_show', ['echo', [], true, false, false, 4, 'id']], ['msg_showmode', ['m']], ['msg_showcmd', ['c']], ['msg_ruler', ['r']], ['msg_history_show', [['h']]], ['msg_clear'], ['flush']);
  assert.deepEqual(calls, [['show', 'echo', [], true, false, false, 4, 'id'], ['status', 'mode', 'm'], ['status', 'command', 'c'], ['status', 'ruler', 'r'], ['history', ['h']], ['clear'], ['flush']]);
});

test('the directory, the mode, the options and the busy state are told', () => {
  const { redraw, last, shared, windows } = setup();
  redraw(['chdir', ['/work']]);
  assert.deepEqual(shared, [['neovim:cwd:sync', '/work']]);
  assert.deepEqual(last('neovim:cwd:changed'), ['/work']);
  redraw(['option_set', ['ext_tabline', true], ['ext_messages', false]], ['busy_start']);
  assert.deepEqual(last('neovim:option:changed'), [{ ext_tabline: true, ext_messages: false }]);
  assert.deepEqual(last('neovim:busy:changed'), [true]);
  redraw(['busy_stop']);
  assert.deepEqual(last('neovim:busy:changed'), [false]);
  const modes = [{ short_name: 'n' }, { short_name: 'c' }];
  redraw(['grid_resize', [1, 80, 24]], ['mode_info_set', [true, modes]], ['mode_change', ['cmdline', 1]], ['grid_cursor_goto', [1, 0, 0]], ['flush']);
  assert.deepEqual(last('neovim:mode:changed'), [modes[1]]);
  assert.equal(windows()[0].focus, false, 'no window has the focus while the command line does');
});
