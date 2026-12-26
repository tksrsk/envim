const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const Module = require('node:module');

const source = fs.readFileSync('acp/renderer/usage.tsx', 'utf8');
const implementation = new Module(__filename);
implementation.paths = module.paths;
implementation._compile(ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText, __filename);
const { hasUsage, UsageButtonComponent } = implementation.exports;

test('balance-only pools remain accessible without usage percentages', () => {
  const quota = { pools: [{ poolId: 'addon', state: 'exhausted', meters: [{ remaining: 0 }] }] };
  assert.equal(hasUsage(undefined, quota), true);
  assert.equal(UsageButtonComponent({ quota }).props.children, 'Usage');
  assert.equal(hasUsage(undefined, { pools: [] }), false);
});

test('an exhausted pool does not override another meter’s color', () => {
  const quota = { pools: [
    { poolId: 'addon', state: 'exhausted', meters: [] },
    { poolId: 'plan', state: 'available', meters: [{ usedPercent: 20 }] },
  ] };
  const button = UsageButtonComponent({ quota });
  assert.equal(button.props.c, undefined);
  assert.deepEqual(button.props.leftSection.props.rings, [{ value: 20, color: 'green' }]);
});
