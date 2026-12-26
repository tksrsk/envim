const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { project } = require('./fixtures/load.cjs');

function setup(t, content) {
  const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'envim-setting-'));
  const file = path.join(appData, 'envim.json');
  t.after(() => fs.rmSync(appData, { recursive: true, force: true }));
  if (content !== undefined) fs.writeFileSync(file, content);

  const sent = [];
  const open = () => {
    const load = project({ mocks: {
      electron: { app: { getPath: name => { assert.equal(name, 'appData'); return appData; } }, safeStorage: { isEncryptionAvailable: () => false } },
      'shared/main/emit': { Emit: { send: (...args) => sent.push(args) } },
    }, real: ['zod', 'path', 'fs'] });
    return { ...load('shared/main/setting'), ...load('shared/common/setting') };
  };
  return { open, file, sent, read: () => JSON.parse(fs.readFileSync(file, 'utf8')) };
}

const item = (settingSchema, fields) => settingSchema.parse(fields);

test('a file written by an earlier version loads with defaults and is saved in the same shape', async t => {
  const h = setup(t, JSON.stringify({ type: 'command', path: 'nvim', opacity: 10, presets: {
    '[command]:nvim': { type: 'command', path: 'nvim', opacity: 10 },
    '[docker]:box': { type: 'docker', path: 'box' },
  } }));
  const { Setting, settingSchema } = h.open();
  const loaded = Setting.get();
  assert.equal(loaded.font.size, 16);
  assert.equal(loaded.options.ext_multigrid, true);
  assert.deepEqual(Object.keys(loaded.presets), ['[command]:nvim', '[docker]:box']);

  await Setting.set({ ...loaded, opacity: 20 });
  const saved = h.read();
  assert.deepEqual(Object.keys(saved), Object.keys(settingSchema.parse({})));
  assert.equal(saved.presets['[command]:nvim'].opacity, 20);
  assert.deepEqual(saved.presets['[command]:nvim'].presets, {});
  assert.equal(saved.presets['[docker]:box'].opacity, 0);
  assert.equal(fs.existsSync(`${h.file}.tmp`), false);
});

test('each connection becomes a preset, and removing one keeps the others', async t => {
  const h = setup(t);
  const { Setting, settingSchema } = h.open();
  assert.equal(Setting.get(), undefined);
  await Setting.set(item(settingSchema, { type: 'command', path: 'nvim' }));
  await Setting.set(item(settingSchema, { type: 'address', path: 'localhost:1' }));
  assert.deepEqual(Object.keys(Setting.get().presets), ['[command]:nvim', '[address]:localhost:1']);

  Setting.remove('command', 'nvim');
  assert.deepEqual(Object.keys(Setting.get().presets), ['[address]:localhost:1']);
  await Setting.set(Setting.get());
  assert.deepEqual(Object.keys(h.read().presets), ['[address]:localhost:1']);
  assert.deepEqual(Object.keys(h.open().Setting.get().presets), ['[address]:localhost:1']);
});

test('a broken file is reported once and does not stop the application', t => {
  const h = setup(t, '{ broken');
  const { Setting } = h.open();
  assert.equal(Setting.get(), undefined);
  assert.equal(Setting.get(), undefined);
  assert.deepEqual(h.sent.map(([name, id, { name: source, kind }]) => [name, id, source, kind]), [['app:notification:added', '', 'Settings', 'error']]);
});

test('a failed write rejects, is reported, and does not block the next one', async t => {
  const h = setup(t);
  const { Setting, settingSchema } = h.open();
  const setting = item(settingSchema, { path: 'nvim' });
  fs.mkdirSync(`${h.file}.tmp`);
  await assert.rejects(Setting.set(setting));
  assert.equal(h.sent.length, 1);
  assert.equal(Setting.get().path, 'nvim');
  fs.rmdirSync(`${h.file}.tmp`);
  await Setting.set({ ...setting, opacity: 5 });
  assert.equal(h.read().opacity, 5);
});

test('a change answers with the current settings but without the presets, once the file is written', async t => {
  const h = setup(t);
  const { Setting, settingSchema } = h.open();
  const first = Setting.set(item(settingSchema, { path: 'nvim', opacity: 1 }));
  const second = Setting.set(item(settingSchema, { path: 'nvim', opacity: 2 }));
  assert.equal(fs.existsSync(h.file), false);
  const { presets, ...expected } = Setting.get();
  assert.deepEqual(Object.keys(presets), ['[command]:nvim']);
  assert.deepEqual(await first, expected);
  assert.equal(h.read().opacity >= 1, true);
  assert.deepEqual(await second, expected);
  assert.equal(h.read().opacity, 2);
});
