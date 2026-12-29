const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { project, root } = require('./fixtures/load.cjs');

const { requestEvents, ...definitions } = project()('shared/common/events');
const scopes = Object.fromEntries(Object.entries(definitions).filter(([name]) => name.endsWith('Events')));
const events = Object.entries(scopes).flatMap(([scope, kinds]) => Object.entries(kinds)
  .flatMap(([kind, group]) => Object.entries(group).map(([key, name]) => ({ scope: scope.replace('Events', ''), kind, key, name }))));

// The names the renderer could ask for before the names were changed, with their names now. Ten more could be
// asked for and no longer can.
const requests = new Map([
  ['app:click', 'app:pointer:click'], ['app:init', 'app:window:init'], ['app:setting', 'app:setting:save'],
  ['app:form:preset:delete', 'app:preset:reply'], ['neovim:connect', 'neovim:connection:open'], ['neovim:theme', 'app:theme:set'],
  ['browser:open', 'browser:tab:open'], ['browser:tabs:select', 'browser:tab:select'], ['browser:tabs:close', 'browser:tab:close'],
  ['browser:groups:move', 'browser:group:move'], ['browser:groups:merge', 'browser:group:merge'], ['browser:tab:move', 'browser:tab:move'],
  ['browser:bounds:update', 'browser:bounds:update'], ['browser:tab:command', 'browser:tab:control'], ['browser:devices', 'browser:device:list'],
  ['browser:snapshot', 'browser:snapshot:take'], ['browser:share:toggle', 'browser:share:toggle'], ['browser:form:login', 'browser:login:reply'],
  ['browser:form:cert', 'browser:certificate:reply'], ['browser:passwords:list', 'browser:password:list'],
  ['browser:password:fill', 'browser:password:fill'], ['browser:password:edit', 'browser:password:edit'],
  ['browser:password:form', 'browser:password:reply'], ['neovim:api', 'neovim:api:call'], ['neovim:command', 'neovim:command:run'],
  ['neovim:function', 'neovim:function:call'], ['neovim:input', 'neovim:input:send'], ['neovim:mouse', 'neovim:mouse:send'],
  ['neovim:ui:attach', 'neovim:ui:attach'], ['neovim:ui:option', 'neovim:option:set'], ['neovim:ui:position', 'neovim:window:move'],
  ['neovim:ui:grid:ready', 'neovim:grid:activate'], ['neovim:ui:resize', 'neovim:grid:resize'], ['acp:agent:start', 'acp:agent:start'],
  ['acp:agent:stop', 'acp:agent:stop'], ['acp:auth:authenticate', 'acp:auth:authenticate'], ['acp:auth:logout', 'acp:auth:logout'],
  ['acp:elicitation:response', 'acp:elicitation:reply'], ['acp:permission:response', 'acp:permission:reply'],
  ['acp:follow:toggle', 'acp:follow:toggle'], ['acp:background:cancel', 'acp:background:cancel'], ['acp:prompt:send', 'acp:prompt:send'],
  ['acp:prompt:cancel', 'acp:prompt:cancel'], ['acp:quota:refresh', 'acp:quota:refresh'], ['acp:registry', 'acp:registry:list'],
  ['acp:session:create', 'acp:session:create'], ['acp:session:switch', 'acp:session:switch'], ['acp:session:config', 'acp:config:set'],
  ['acp:session:action', 'acp:session:reply'], ['mcp:resource:read', 'mcp:resource:read'],
  ['mcp:resource:templates:list', 'mcp:resource-template:list'], ['mcp:resources:list', 'mcp:resource:list'], ['mcp:tool:call', 'mcp:tool:call'],
]);
const internals = [
  'app:theme:sync', 'neovim:command:forward', 'neovim:lua:forward', 'neovim:cwd:sync', 'neovim:lua:call', 'neovim:lua:load',
  'acp:stdout:received', 'acp:agent:exited', 'acp:terminal:received', 'acp:terminal:exited',
];
const luaNames = [
  'envim_clipboard', 'envim_setbackground', 'envim_openurl', 'envim_acp_stdout', 'envim_acp_exited', 'envim_acp_error', 'envim_acp_file_add',
  'envim_acp_terminal_output', 'envim_acp_terminal_exit', 'envim_mcp_open', 'envim_mcp_data', 'envim_mcp_close',
];

const past = action => /ed$|^(shown|hidden)$/.test(action);

function invalidName(name) {
  const [scope, domain, action, ...rest] = name.split(':');
  if (rest.length || !action) return 'not three parts';
  if (![scope, domain, action].every(part => /^[a-z]+(-[a-z]+)*$/.test(part))) return 'not lowercase words';
  if (!['app', 'neovim', 'acp', 'mcp', 'browser', 'navigation'].includes(scope)) return 'unknown scope';
  // One status, one focus, and the bounds of one area.
  if (/s$/.test(domain) && !['status', 'focus', 'bounds'].includes(domain)) return 'plural domain';
}

test('every name is scope:domain:action, and its action tells whether it asks or reports', () => {
  assert.equal(invalidName('app:setting:save'), undefined);
  for (const wrong of ['app:init', 'app:a:b:c', 'app:groups:move', 'envim:page:call', 'app:Setting:save', 'app:_x:save']) assert.ok(invalidName(wrong), wrong);

  for (const { scope, kind, key, name } of events.filter(({ kind }) => kind !== 'lua')) {
    assert.equal(invalidName(name), undefined, name);
    assert.equal(name.split(':')[0], scope, name);
    const camel = name.split(':').slice(1).join('-').replace(/-(\w)/g, (_, letter) => letter.toUpperCase());
    assert.equal(key, camel, `${name} is defined as ${key}`);
    const action = name.split(':')[2];
    if (kind === 'request') assert.ok(!past(action), name);
    if (kind === 'notice') assert.ok(past(action), name);
    if (kind === 'local') assert.ok(past(action) || action === 'reply', name);
  }
  const names = events.map(({ name }) => name);
  assert.deepEqual(names.filter((name, index) => names.indexOf(name) !== index), [], 'no name is defined twice');
});

test('the renderer adds only the host selection copy request', () => {
  assert.equal(requests.size + internals.length, 63);
  assert.deepEqual([...requestEvents].sort(), [...requests.values(), 'app:selection:copy'].sort());
  assert.deepEqual(events.filter(({ kind }) => kind === 'internal').map(({ name }) => name).sort(), [...internals].sort());
});

test('the names shared with Lua are the same as before, and the Lua files use them', () => {
  assert.deepEqual(events.filter(({ kind }) => kind === 'lua').map(({ name }) => name).sort(), [...luaNames].sort());
  const lua = fs.readdirSync(path.join(root, 'lua')).map(file => fs.readFileSync(path.join(root, 'lua', file), 'utf8')).join('\n');
  for (const name of luaNames) assert.match(lua, new RegExp(`["']${name}["']`), name);
});

test('no name is written outside the definitions', () => {
  const names = new Set(events.map(({ name }) => name));
  const old = new Set([...requests.keys()].filter(name => !names.has(name)));
  const stray = source => {
    const found = [];
    const visit = node => {
      if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node)) {
        const text = node.text.replace(/:$/, '');
        if (names.has(text) || old.has(text) || /^envim:(?!terminal$)/.test(text)) found.push(node.text);
      }
      node.forEachChild(visit);
    };
    visit(ts.createSourceFile('a.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
    return found;
  };
  assert.deepEqual(stray('Emit.send("app:setting:save"); Emit.on(`browser:focus:released:${id}`); x("envim:draw");'),
    ['app:setting:save', 'browser:focus:released:', 'envim:draw']);

  for (const feature of ['app', 'neovim', 'acp', 'mcp', 'browser', 'navigation', 'shared']) {
    for (const file of fs.globSync(`${feature}/**/*.{ts,tsx}`, { cwd: root }).filter(file => !file.startsWith('shared/common/events/'))) {
      assert.deepEqual(stray(fs.readFileSync(path.join(root, file), 'utf8')), [], file);
    }
  }
});

// The type errors of a piece of code, as if it were a file of the given process.
function typeErrors(process, lines) {
  const { config } = ts.readConfigFile(path.join(root, process === 'main' ? 'tsconfig.node.json' : 'tsconfig.web.json'), ts.sys.readFile);
  const { fileNames, options } = ts.parseJsonConfigFileContent(config, ts.sys, root);
  const file = path.join(root, 'shared', process, 'sample.ts');
  const source = [
    `import { Emit, WorkspaceEmit } from "envim/shared/${process}/emit";`,
    'import { acpEvents, appEvents, browserEvents, neovimEvents, withId } from "envim/shared/common/events";',
    'const emit = new WorkspaceEmit("one");', ...lines,
  ].join('\n');
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = name => name === file || fileExists(name);
  host.readFile = name => name === file ? source : readFile(name);
  host.getSourceFile = (name, ...rest) => name === file ? ts.createSourceFile(name, source, ts.ScriptTarget.ES2022, true) : getSourceFile(name, ...rest);
  const program = ts.createProgram([...fileNames.filter(name => name.endsWith('app/renderer/index.tsx')), file], { ...options, noEmit: true, composite: false, noUnusedLocals: false }, host);
  const sample = program.getSourceFile(file);
  return [...new Set(program.getSemanticDiagnostics(sample).map(({ start }) => sample.getLineAndCharacterOfPosition(start).line - 3))].sort((a, b) => a - b);
}

test('the type check refuses undefined names, wrong arguments and requests the renderer may not make', () => {
  const correct = [
    'Emit.send(browserEvents.request.tabClose, 1);',
    'Emit.send(withId(browserEvents.request.loginReply, 1), "login");',
    'Emit.on(appEvents.notice.themeChanged, theme => theme === "dark");',
    'emit.send(neovimEvents.request.commandRun, "mode");',
    'emit.share(neovimEvents.local.dragChanged, 1);',
  ];
  const wrong = [
    'Emit.send(appEvents.request.unknown);',
    'Emit.send("app:setting:save");',
    'Emit.send(appEvents.internal.themeSync);',
    'Emit.send(neovimEvents.internal.luaForward, "print");',
    'emit.send(neovimEvents.internal.luaCall, "print");',
    'emit.send(acpEvents.internal.stdoutReceived, "data");',
    'Emit.send(appEvents.notice.themeChanged, "dark");',
    'Emit.on(appEvents.request.windowInit, () => {});',
    'Emit.send(browserEvents.request.tabClose, "1");',
    'Emit.send(browserEvents.request.tabClose);',
    'Emit.send(browserEvents.request.loginReply, "login");',
    'Emit.send(neovimEvents.request.commandRun, "mode");',
    'emit.send(browserEvents.request.tabClose, 1);',
    'Emit.on(appEvents.notice.themeChanged, (theme: number) => theme);',
  ];
  assert.deepEqual(typeErrors('renderer', [...correct, ...wrong]), wrong.map((_, index) => correct.length + index));

  const mainCorrect = ['Emit.share(neovimEvents.internal.luaForward, "print");', 'Emit.send(appEvents.notice.themeChanged, "dark");'];
  const mainWrong = ['Emit.share(appEvents.notice.themeChanged, "dark");', 'Emit.send(appEvents.request.windowInit);', 'Emit.on(browserEvents.request.deviceList, () => 1);'];
  assert.deepEqual(typeErrors('main', [...mainCorrect, ...mainWrong]), mainWrong.map((_, index) => mainCorrect.length + index));
});
