const assert = require('node:assert/strict');
const { test } = require('node:test');
const { project } = require('./fixtures/load.cjs');
const { screen } = require('./fixtures/screen.cjs');

const none = () => null;

test('returning to Envim cancels command entry once and keeps focus during redraws', async t => {
  const ui = require('./fixtures/normal-harness.cjs').harness(t, 10000);
  ui.installHints();
  ui.render(false);
  const line = ui.commandLine();
  line.setMode('ci');
  assert.ok(document.activeElement === ui.layers.primary.current);
  ui.press(';', { ctrlKey: true });
  line.setMode('cr');
  line.setMode('ci');
  line.setMode('n');
  assert.ok(document.activeElement === ui.input.current);
  ui.press(';', { ctrlKey: true });
  assert.deepEqual(ui.sent, [['neovim:api:call', 'nvim_feedkeys', ['\x1c\x0e', 'n', false]]]);
  line.unmount();
});

test('moving to an app control exits insert exactly once', async t => {
  const ui = require('./fixtures/normal-harness.cjs').harness(t, 10000);
  ui.installHints();
  ui.render(false);
  const line = ui.commandLine('i');
  ui.layers.primary.current.focus();
  document.body.appendChild(document.createElement('button')).focus();
  assert.deepEqual(ui.sent, [['neovim:api:call', 'nvim_feedkeys', ['\x1c\x0e', 'n', false]]]);
  ui.press(';', { ctrlKey: true });
  assert.ok(document.activeElement === ui.input.current);
  assert.deepEqual(ui.sent, [['neovim:api:call', 'nvim_feedkeys', ['\x1c\x0e', 'n', false]]]);
  line.unmount();
});

for (const [key, description] of [[':', 'command from insert'], ['/', 'search from insert'], ['n', 'next without history']]) {
  test(description + ' hands off once to the pointed window', async t => {
    const ui = require('./fixtures/normal-harness.cjs').harness(t, 10000);
    ui.render(false);
    assert.ok(ui.press(key).defaultPrevented);
    await ui.settle();
    assert.ok(document.activeElement === ui.editor);
    assert.ok(ui.press(key, { repeat: true }).defaultPrevented);
    assert.deepEqual(ui.sent, [['neovim:input:send', key, 1000, undefined]]);
  });
}
const grid = { x2Col: x => Math.trunc(x / 8), y2Row: y => Math.trunc(y / 17), col2X: col => col * 8, row2Y: row => row * 17 };

function setup(t, { editor = {}, mocks = {}, answer } = {}) {
  const styles = [];
  const highlights = { style: (id, options) => { styles.push([id, options]); return { color: `#${id}` }; }, setHighlight: (...args) => styles.push(args) };
  const app = { grid, setting: { font: { size: 16, height: 17 }, options: { ext_multigrid: true } }, mode: 'editor', acp: { visible: false },
    updateApp: update => { const next = update(app); if (next === app) return false; Object.assign(app, next); return true; } };
  const state = { options: { ext_cmdline: true, ext_tabline: true }, tabs: [], menus: [], busy: false, drag: '', ...editor };
  const focus = { active: null };
  const workspace = { active: true, highlights };
  const ui = screen(t, { answer, mocks: {
    'shared/renderer/appcontext': { useApp: () => app },
    'neovim/renderer/editorcontext': { useEditor: () => state, EditorProvider: ({ children }) => children },
    'neovim/renderer/workspace': { useNeovimWorkspace: () => workspace },
    'navigation/renderer/focus': { useFocus: () => focus, FocusProvider: ({ children }) => children },
    ...mocks,
  } });
  workspace.emit = new (ui.load('shared/renderer/emit').WorkspaceEmit)('w1');
  return { ui, app, state, focus, workspace, styles };
}

test('the command line is drawn from Neovim events with its cursor and kind', async t => {
  const { ui } = setup(t);
  await ui.render(ui.React.createElement(ui.load('neovim/renderer/cmdline').CmdlineComponent));
  assert.equal(ui.container.querySelector('.envim-cmdline'), null);
  await ui.receive('w1:neovim:cmdline:shown', [['1', 'あb']], 3, ':', 0);
  const line = ui.container.querySelector('.envim-cmdline');
  assert.match(line.textContent, /Cmdline.*あb/s);
  const cells = () => [...line.lastElementChild.children].map(cell => cell.textContent);
  assert.deepEqual(cells(), ['あ', 'b', ' ']);
  await ui.receive('w1:neovim:cmdline-special:shown', '\x16', true);
  assert.ok(cells().includes('^V'));
  await ui.receive('w1:neovim:cmdline-block:shown', [[['1', 'function']]]);
  assert.match(line.textContent, /function/);
  await ui.receive('w1:neovim:cmdline:shown', [['1', 'x']], 1, '/', 0);
  assert.match(line.textContent, /Search/);
  await ui.receive('w1:neovim:cmdline-block:hidden');
  assert.equal(ui.container.querySelector('.envim-cmdline'), null);
});

test('keys are sent as Neovim notation and composed text once it is committed', async t => {
  const { ui, focus, state } = setup(t);
  const input = ui.React.createRef();
  const { InputComponent } = ui.load('neovim/renderer/input');
  const render = () => ui.render(ui.React.createElement(InputComponent, { input }));
  await render();
  focus.active = input.current;
  await ui.receive('w1:neovim:cursor:moved', { x: 2, y: 3, width: 2, zIndex: 5 });
  state.mode = { short_name: 'n', cursor_shape: 'vertical' };
  await render();
  const cursor = ui.container.querySelector('.envim-input');
  assert.equal(cursor.style.transform, 'translate(16px, 51px)');
  assert.equal(cursor.style.minWidth, '16px');
  assert.match(cursor.style.borderLeft, /2px solid/);

  await ui.key(input.current, 'keydown', { key: 'Enter', shiftKey: true });
  await ui.key(input.current, 'keydown', { key: 'Shift' });
  await ui.key(input.current, 'keydown', { key: 'x', isComposing: true });
  input.current.value = '日本';
  await ui.key(input.current, 'keyup', { key: 'Process', isComposing: true });
  assert.equal(ui.container.querySelector('.envim-input-value').textContent, '日本');
  await ui.key(input.current, 'keyup', { key: 'Enter' });
  assert.deepEqual(ui.named('w1:neovim:input:send'), [['<S-CR>'], ['日本']]);
  assert.equal(input.current.value, '');
});

test('the command line takes the focus and gives it back', async t => {
  const { ui, state } = setup(t);
  const input = ui.React.createRef(), field = ui.React.createRef();
  const { InputComponent } = ui.load('neovim/renderer/input');
  const render = () => ui.render([ui.React.createElement('textarea', { key: 1, ref: field }), ui.React.createElement(InputComponent, { key: 2, input })]);
  await render();
  field.current.focus();
  state.mode = { short_name: 'c', cursor_shape: 'block' };
  await render();
  assert.equal(document.activeElement, input.current);
  state.mode = { short_name: 'n', cursor_shape: 'block' };
  await render();
  assert.equal(document.activeElement, field.current);
});

test('key codes cover modifiers, special keys and keys left to the input method', () => {
  const { keycode } = project({ real: ['react'] })('neovim/renderer/keycode');
  const code = (key, options = {}) => keycode({ key, keyCode: 0, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...options });
  assert.deepEqual([code('a'), code('<'), code('¥'), code('Escape'), code('ArrowUp', { shiftKey: true })], ['a', '<LT>', '\\', '<Esc>', '<S-Up>']);
  assert.deepEqual([code('a', { ctrlKey: true }), code('a', { altKey: true }), code('a', { metaKey: true }), code('|', { ctrlKey: true })], ['<C-a>', '<A-a>', '<D-a>', '<C-\\>']);
  assert.deepEqual([code('Shift', { shiftKey: true }), code('a', { keyCode: 229 })], ['', '']);
});

test('tabs and menus of Neovim are shown in the title bar and run commands', async t => {
  const menus = [{ name: 'File', mappings: {}, submenus: [] }, { name: 'My Menu.', mappings: { n: { enabled: 1, rhs: 'x' } }, submenus: [] }];
  const { ui, app, state } = setup(t, { editor: { mode: { short_name: 'n' }, menus, tabs: [{ tabId: 1, name: '/one/a.lua', active: true }, { tabId: 8, name: 'b', active: false }] },
    mocks: { 'shared/renderer/tabs': { TabsComponent: props => { shown = props; return null; } } } });
  let shown;
  const slot = document.createElement('div');
  document.body.append(slot);
  Object.assign(app, { tabSlot: slot, menuSlot: slot, cwd: '' });
  let focused = 0;
  const { NeovimTablineComponent } = ui.load('neovim/renderer/tabline');
  await ui.render(ui.React.createElement(NeovimTablineComponent, { onFocusEditor: () => focused++ }));
  assert.deepEqual(shown.items.map(({ text, color, active }) => [text, color, active]), [['…/a.lua', 'cyan', true], ['b', 'gray', false]]);
  const event = { stopPropagation() {}, preventDefault() {} };
  await shown.items[1].onClick(event);
  assert.deepEqual(ui.named('w1:neovim:input:send'), [['select', 0, 8]]);
  shown.items[1].onClose(event);
  shown.onAdd();
  shown.onMove(0, 1);
  shown.onMove(1, 0);
  const [file, own] = slot.querySelectorAll('button');
  assert.equal(file.disabled, true);
  await ui.click(own);
  assert.equal(focused, 1);
  assert.deepEqual(ui.named('w1:neovim:command:run').map(([command]) => command.trim()), [
    'confirm tabclose 2', '$tab split', 'tabmove +1', 'tabnext 2 | tabmove -1 | tabnext 2', 'emenu My\\ Menu\\.',
  ]);
  await ui.receive('w1:neovim:cwd:changed', '/one');
  assert.equal(app.cwd, '/one');
  assert.equal(state.tabs.length, 2);
});

test('the editor attaches with its size and follows windows and highlights', async t => {
  const drawn = [];
  let mode;
  const mocks = Object.fromEntries([
    ['navigation/renderer/panemode', { usePaneMode: () => mode }],
    ['neovim/renderer/tabline', { NeovimTablineComponent: none }],
    ['neovim/renderer/editor', { EditorComponent: ({ gid, type, style }) => { drawn.push([gid, type, style]); return null; } }],
    ['neovim/renderer/messages', { MessagesComponent: none }],
    ['neovim/renderer/cmdline', { CmdlineComponent: none }],
    ['neovim/renderer/popupmenu', { PopupmenuComponent: none }],
    ['neovim/renderer/input', { InputComponent: none }],
    ['acp/renderer/panel', { AcpComponent: none }],
    ['shared/renderer/form', { FormHostComponent: none }],
  ]);
  const { ui, styles } = setup(t, { mocks });
  const { NeovimComponent } = ui.load('neovim/renderer');
  const render = () => ui.render(ui.React.createElement(NeovimComponent, { main: { width: 808, height: 348 } }));
  await render();
  mode = 'green';
  await render();
  assert.deepEqual(ui.named('w1:neovim:ui:attach'), [[100, 20, { ext_multigrid: true }]]);
  assert.deepEqual(ui.named('w1:neovim:grid:resize'), [[0, 100, 20]]);
  assert.equal(ui.container.querySelector('.envim-frame').dataset.mode, 'green');
  await ui.receive('w1:neovim:highlight:changed', [{ id: '1', ui: true, hl: { bold: true } }]);
  assert.deepEqual(styles.at(-1), ['1', true, { bold: true }]);

  const win = { gid: 2, revision: 1, winid: 1000, x: 1, y: 2, width: 10, height: 5, zIndex: 3, focusable: true, focus: true, shadow: false, type: 'normal', status: 'show' };
  await ui.receive('w1:neovim:window:updated', [win]);
  assert.deepEqual(drawn.at(-1), [2, 'normal', { zIndex: 4, width: 80, height: 85, transform: 'translate(8px, 34px)', visibility: 'visible' }]);
  await ui.receive('w1:neovim:window:updated', [{ ...win, width: 20 }]);
  await ui.act(() => new Promise(resolve => setTimeout(resolve, 120)));
  assert.deepEqual(ui.named('w1:neovim:command:run'), [['mode']]);
  drawn.length = 0;
  await ui.receive('w1:neovim:window:updated', [{ ...win, status: 'delete' }]);
  assert.equal(drawn.length, 0);
  await ui.act(() => new Promise(resolve => setTimeout(resolve, 120)));
  assert.equal(ui.named('w1:neovim:command:run').length, 2);
});

test('highlights resolve colors, fonts and decorations', () => {
  const { Highlights } = project()('neovim/renderer/highlight');
  const highlights = new Highlights(20, false);
  highlights.setHighlight('0', true, { foreground: 0xffffff, background: 0x102030 });
  highlights.setHighlight('1', false, { foreground: 0xff0000, bold: true, undercurl: true, special: 0x00ff00, reverse: true });
  assert.equal(highlights.color('0', 'background'), 'rgba(16, 32, 48, 0.8)');
  assert.equal(highlights.color('9', 'foreground'), '#ffffff');
  assert.equal(highlights.color('1', 'background', { normal: true }), '#ff0000');
  assert.equal(highlights.font('1', 16), ' 16px "Bold","Icon","Git"');
  assert.deepEqual(highlights.decoration('1'), ['undercurl']);
  assert.match(highlights.style('1').textDecoration, /underline/);
});

function surfaces() {
  const calls = [];
  const context = canvas => new Proxy({ canvas }, { get: (target, name) => name in target ? target[name]
    : (...args) => { calls.push([name, ...args]); }, set: (target, name, value) => { target[name] = value; return true; } });
  return { calls, element: (width, height) => {
    const canvas = { width, height, getContext: type => type === '2d' ? canvas.context ??= context(canvas) : null };
    return canvas;
  } };
}

test('a grid is drawn without WebGL, keeps its links while scrolling, and stops when removed', t => {
  const { calls, element } = surfaces();
  const previous = { document: global.document, requestAnimationFrame: global.requestAnimationFrame, cancelAnimationFrame: global.cancelAnimationFrame };
  let frame;
  global.document = { createElement: () => element(0, 0) };
  global.requestAnimationFrame = callback => { frame = callback; return 1; };
  global.cancelAnimationFrame = () => { frame = undefined; };
  t.after(() => Object.assign(global, previous));
  const load = project();
  const highlights = new (load('neovim/renderer/highlight').Highlights)(0, true);
  highlights.setHighlight('0', true, { foreground: 0xffffff, background: 0 });
  highlights.setHighlight('1', false, { foreground: 0xffffff, underline: true, url: 'https://link.test/' });
  const canvas = new (load('neovim/renderer/canvas').Canvas)(highlights);
  canvas.create(1, element(80, 34), true, { size: 16, width: 8, height: 17, lspace: 1, scale: 1 });
  canvas.push(1, [{ row: 1, col: 2, width: 1, hl: '1', text: 'a' }], undefined);
  assert.deepEqual(calls.find(([name]) => name === 'fillText'), ['fillText', 'a', 16, 17.5]);
  assert.equal(calls.filter(([name]) => name === 'stroke').length, 1);
  assert.equal(canvas.link(1, 1, 2), 'https://link.test/');
  canvas.push(1, [], { x: 0, y: 0, width: 10, height: 2, rows: 1, cols: 0 });
  assert.equal(canvas.link(1, 0, 2), 'https://link.test/');
  assert.equal(canvas.link(1, 1, 2), undefined);
  assert.ok(frame);
  canvas.clear(1);
  assert.equal(canvas.link(1, 0, 2), undefined);
  canvas.delete(1);
  assert.equal(frame, undefined);
  const drawn = calls.length;
  canvas.push(1, [{ row: 0, col: 0, width: 1, hl: '0', text: 'b' }], undefined);
  assert.equal(calls.length, drawn);
});
