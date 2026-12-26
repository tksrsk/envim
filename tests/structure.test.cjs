const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { isBuiltin } = require('node:module');
const path = require('node:path');
const ts = require('typescript');
const { events, sourceFile } = require('./fixtures/load.cjs');

const root = path.resolve(__dirname, '..');
const features = ['app', 'neovim', 'acp', 'mcp', 'browser', 'navigation', 'shared'];
const processes = ['main', 'preload', 'renderer', 'common'];
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const walk = directory => fs.readdirSync(path.join(root, directory), { withFileTypes: true })
  .flatMap(entry => entry.isDirectory() ? walk(`${directory}/${entry.name}`) : [`${directory}/${entry.name}`]);
const sources = features.flatMap(walk).filter(file => /\.tsx?$/.test(file));

// The files that a file needs while it runs, so without `import type`. A named import of types only counts as a
// type import too, because the build removes it.
function runtimeImports(file, program) {
  const checker = program.getTypeChecker();
  const isType = name => {
    let symbol = checker.getSymbolAtLocation(name);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    return !!symbol && !(symbol.flags & ts.SymbolFlags.Value);
  };
  return program.getSourceFile(path.join(root, file)).statements.flatMap(statement => {
    if (!ts.isImportDeclaration(statement) && !(ts.isExportDeclaration(statement) && statement.moduleSpecifier)) return [];
    const clause = ts.isImportDeclaration(statement) ? statement.importClause : statement;
    if (clause?.isTypeOnly) return [];
    const named = ts.isImportDeclaration(statement) ? !clause?.name && clause?.namedBindings : statement.exportClause;
    if (named && (ts.isNamedImports(named) || ts.isNamedExports(named)) && named.elements.every(item => item.isTypeOnly || isType(item.name))) return [];
    const target = sourceFile(statement.moduleSpecifier.text);
    return target ? [target] : [];
  });
}

function programs() {
  return ['tsconfig.node.json', 'tsconfig.web.json'].map(name => {
    const { config } = ts.readConfigFile(path.join(root, name), ts.sys.readFile);
    const { fileNames, options } = ts.parseJsonConfigFileContent(config, ts.sys, root);
    return ts.createProgram(fileNames, options);
  });
}

function findCycle(graph) {
  const done = new Set();
  function visit(file, trail) {
    if (trail.includes(file)) return [...trail.slice(trail.indexOf(file)), file];
    if (done.has(file)) return;
    for (const next of graph.get(file) ?? []) {
      const cycle = visit(next, [...trail, file]);
      if (cycle) return cycle;
    }
    done.add(file);
  }
  for (const file of graph.keys()) {
    const cycle = visit(file, []);
    if (cycle) return cycle;
  }
}

test('every source is in its feature and process, with a lowercase name and no leftovers in the old directories', () => {
  for (const file of sources) {
    const [feature, process] = file.split('/');
    assert.ok(processes.includes(process), file);
    if (process === 'common') assert.ok(['shared', 'navigation'].includes(feature), file);
    assert.match(file, /^[a-z0-9/]+\.tsx?$/);
  }
  for (const old of processes) assert.ok(!fs.existsSync(path.join(root, old)) || !walk(old).some(file => /\.tsx?$/.test(file)), `${old}/ still has TypeScript`);
});

test('no source is longer than 500 lines, except the WebGL drawing', () => {
  const long = sources.filter(file => read(file).trimEnd().split('\n').length > 500);
  assert.deepEqual(long, ['neovim/renderer/drawing/webgl.ts']);
});

test('only status.ts decides and reads the ACP status', () => {
  const written = /\bstatus: [^,;\n]*"(disconnected|connecting|connected|processing|authenticating)"/;
  const compared = /["'](disconnected|connecting|connected|processing|authenticating|requires_action)["']/;
  assert.match('{ ...state, status: active ? "processing" : "connected" }', written);
  assert.deepEqual(sources.filter(file => file.startsWith('acp/main/') && written.test(read(file))), ['acp/main/status.ts']);
  assert.deepEqual(sources.filter(file => file.startsWith('acp/renderer/') && compared.test(read(file))), ['acp/renderer/status.ts']);
});

test('no remote debugging port is opened, and every imported package is declared', () => {
  assert.deepEqual([...sources, 'package.json', 'electron.vite.config.ts'].filter(file => /remote-debugging-(port|pipe)|8315/.test(read(file))), []);
  const { dependencies, devDependencies } = JSON.parse(read('package.json'));
  const packages = new Set(sources.flatMap(file => ts.preProcessFile(read(file)).importedFiles.map(({ fileName }) => fileName))
    .filter(name => !name.startsWith('envim/') && !name.startsWith('.') && !isBuiltin(name))
    .map(name => name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/')));
  assert.ok(packages.has('mime-types') && packages.has('electron'));
  assert.deepEqual([...packages].filter(name => !dependencies[name] && !devDependencies[name]), []);
  assert.equal(dependencies['mime-types'], '^2.1.35');
});

test('the documents name only files and events that exist', () => {
  const names = new Set(['app', 'neovim', 'acp', 'mcp', 'browser', 'navigation'].flatMap(scope =>
    Object.values(events('envim/shared/common/events')[`${scope}Events`]).flatMap(kind => Object.values(kind))));
  const documents = fs.readdirSync(path.join(root, 'doc')).map(file => `doc/${file}`);
  assert.deepEqual(documents.filter(file => /key/.test(file)), ['doc/06-keybindings.md']);
  const seen = { paths: new Set(), events: new Set() };
  for (const document of documents) {
    // The old names are in the first column of the table of renamed events, and in the line about the removed one.
    const text = read(document).replace(/^## Renamed Events$[^]*/m, table => table.replace(/^\| `[^`]+`/gm, '|').replace('`console:log`', ''));
    for (const [, token] of text.matchAll(/`([^`\n]+)`/g)) {
      if (/^[\w.-]+(\/[\w.-]+)*(\/|\.(tsx?|mjs|lua|json|md|cjs))$/.test(token) && token !== 'envim.json') {
        seen.paths.add(token);
        assert.ok(fs.existsSync(path.join(root, token)) || ['main/', 'preload/', 'renderer/', 'common/'].includes(token), `${document}: ${token}`);
      }
      if (/^[a-z]+(:[a-z-]+)+(:<id>)?$/.test(token) && token !== 'scope:domain:action') {
        seen.events.add(token.replace(':<id>', ''));
        assert.ok(names.has(token.replace(':<id>', '')), `${document}: ${token}`);
      }
    }
    for (const [name] of text.matchAll(/\benvim_[a-z_]+/g)) assert.ok(names.has(name), `${document}: ${name}`);
  }
  assert.ok(seen.paths.has('neovim/main/rpc.ts'));
  assert.deepEqual([...names].filter(name => !name.startsWith('envim_') && !seen.events.has(name)), [], 'every event is listed');
});

test('every source is type checked, and no import runs in a circle', () => {
  assert.deepEqual(findCycle(new Map([['a', ['b']], ['b', ['c']], ['c', ['b']]])), ['b', 'c', 'b'], 'the search finds a circle');

  const graph = new Map();
  for (const program of programs()) {
    for (const file of program.getRootFileNames().map(name => path.relative(root, name)).filter(file => sources.includes(file))) {
      graph.set(file, [...new Set([...graph.get(file) ?? [], ...runtimeImports(file, program)])]);
    }
  }
  assert.deepEqual(sources.filter(file => !graph.has(file)), []);
  assert.ok(graph.get('app/main/index.ts').includes('app/main/controller.ts'), 'the graph has edges');
  assert.equal(findCycle(graph)?.join(' -> '), undefined);
});

test('lint refuses imports against the direction, across processes and through a parent directory', () => {
  const lint = (file, source) => {
    const script = `const { ESLint } = require('eslint');
      new ESLint().lintText(${JSON.stringify(source)}, { filePath: ${JSON.stringify(file)} })
        .then(([result]) => process.stdout.write(JSON.stringify(result.messages.map(({ ruleId, severity }) => [ruleId, severity]))));`;
    return JSON.parse(execFileSync(process.execPath, ['-e', script], { cwd: root, encoding: 'utf8' }));
  };
  const refused = [['no-restricted-imports', 2]];
  assert.deepEqual(lint('acp/main/agent.ts', 'import "envim/mcp/main/servers";\nimport type { IAcpStatus } from "envim/shared/common/types/acp";\n'), []);
  assert.deepEqual(lint('acp/main/agent.ts', 'import type { Workspace } from "envim/neovim/main/workspace";\n'), refused);
  assert.deepEqual(lint('acp/main/agent.ts', 'import type { AcpComponent } from "envim/acp/renderer/panel";\n'), refused);
  assert.deepEqual(lint('shared/common/schema.ts', 'import "envim/shared/main/emit";\n'), refused);
  assert.deepEqual(lint('acp/main/agent.ts', 'import "../../mcp/main/servers";\n'), refused);
  assert.deepEqual(lint('acp/main/agent.ts', 'import "envim/main/emit";\n').map(([rule]) => rule)[0], 'no-restricted-imports');
});
