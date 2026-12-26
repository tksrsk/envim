const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const Module = require('node:module');

const implementation = new Module(__filename, module);
implementation.paths = module.paths;
implementation._compile(ts.transpileModule(fs.readFileSync('shared/renderer/fuzzy.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, __filename);
const { fuzzySearch } = implementation.exports;

test('empty command prefix preserves order and only names are searched by default', () => {
  const commands = [{ name: 'review' }, { name: 'compact', description: 'review' }];
  assert.deepEqual(fuzzySearch(commands, ''), commands);
  assert.deepEqual(fuzzySearch(commands, 'RVW'), [commands[0]]);
  assert.deepEqual(fuzzySearch(commands, 'xyz'), []);
});

test('exact, prefix, fuzzy name and optional text matches retain original objects and stable ties', () => {
  const extra = { name: 'other', path: 'cmp' };
  const first = { name: 'compact', id: 1 };
  const second = { name: 'compact', id: 2 };
  const prefix = { name: 'cmp-tool' };
  const exact = { name: 'CMP' };
  const items = Object.freeze([extra, first, second, prefix, exact]);
  const results = fuzzySearch(items, 'cmp', item => item.path ?? '');
  assert.deepEqual(results, [exact, prefix, first, second, extra]);
  assert.equal(results[2], first);
});

test('higher scores win within the same rank', () => {
  const items = [{ name: 'review-all-commands' }, { name: 'review' }];
  assert.deepEqual(fuzzySearch(items, 'rev'), [items[1], items[0]]);
});
