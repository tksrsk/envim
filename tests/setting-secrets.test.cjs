const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { project } = require('./fixtures/load.cjs');
const { screen } = require('./fixtures/screen.cjs');

const uri = (password, host = 'host') => `ssh://user:${password}@${host}?key=/id&pass=phrase-${password}`;
const bare = (host = 'host') => `ssh://user@${host}?key=/id`;

// Files are written by the real Setting, with an encryption that the test can take away.
function setup(t, saved) {
  const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'envim-secrets-'));
  const file = path.join(appData, 'envim.json');
  t.after(() => fs.rmSync(appData, { recursive: true, force: true }));
  if (saved) fs.writeFileSync(file, JSON.stringify(saved));

  const system = { available: true, backend: 'gnome_libsecret', key: 'one', calls: [], count: 0 };
  const sent = [];
  const safeStorage = {
    isEncryptionAvailable: () => { system.calls.push('available'); return system.available; },
    getSelectedStorageBackend: () => system.backend,
    encryptString: text => { system.calls.push('encrypt'); return Buffer.from(`${system.key}|${++system.count}|${Buffer.from(text).toString('hex')}`); },
    decryptString: buffer => {
      system.calls.push('decrypt');
      const [key, , text] = buffer.toString().split('|');
      if (!system.available || key !== system.key) throw new Error('Error while decrypting the ciphertext');
      return Buffer.from(text, 'hex').toString();
    },
  };
  const open = () => {
    const load = project({ mocks: {
      electron: { app: { getPath: () => appData }, safeStorage },
      'shared/main/emit': { Emit: { send: (...args) => sent.push(args), on() {}, share() {}, update() {} } },
      child_process: {}, net: {}, dockerode: {}, ssh2: {}, neovim: {}, 'neovim/main/workspace': { Workspace: class {} },
    }, real: ['zod', 'path', 'fs', 'stream'] });
    const { settingSchema } = load('shared/common/setting');
    const { Setting } = load('shared/main/setting');
    const save = fields => Setting.set(settingSchema.parse({ ...Setting.get(), ...fields }));
    return { Setting, save, Connection: load('neovim/main/connection').Connection };
  };
  const text = () => fs.readFileSync(file, 'utf8');
  return { open, system, sent, text, read: () => JSON.parse(text()) };
}

const hidden = (h, ...secrets) => {
  for (const secret of secrets) assert.equal(h.text().includes(secret), false, `${secret} is in the file`);
};
const paths = setting => Object.values(setting.presets).map(preset => preset.path);

test('credentials are saved only encrypted, and come back with the next start', async t => {
  const h = setup(t);
  const { save, Setting } = h.open();
  const encoded = uri('p%40ss');
  await save({ type: 'ssh', path: encoded, opacity: 5 });
  hidden(h, 'p%40ss', 'p@ss', 'phrase');
  const saved = h.read();
  assert.deepEqual([saved.path, Object.keys(saved.presets)], [bare(), [`[ssh]:${bare()}`]]);
  assert.equal(saved.secret, saved.presets[`[ssh]:${bare()}`].secret);
  assert.equal(h.system.count, 1, 'the same URI is encrypted once');
  assert.equal(Setting.get().path, encoded, 'the settings in memory are complete');
  assert.equal(JSON.stringify(Setting.get()).includes('secret'), false, 'the encrypted value stays in main');

  await save({ opacity: 6 });
  assert.equal(h.system.count, 1, 'a value at hand is written again');
  const next = h.open().Setting.get();
  assert.equal(next.path, encoded);
  assert.deepEqual(Object.keys(next.presets), [`[ssh]:${encoded}`]);
  assert.equal(next.opacity, 6);
});

test('an existing file in plain text is read, and replaced only by the next save', async t => {
  const preset = (type, path) => ({ [`[${type}]:${path}`]: { type, path } });
  const h = setup(t, { type: 'ssh', path: uri('one'), presets: { ...preset('ssh', uri('one')), ...preset('ssh', uri('two')), ...preset('command', 'nvim'), ...preset('command', uri('three')) } });
  const before = h.text();
  const { Setting, save } = h.open();
  assert.deepEqual(paths(Setting.get()), [uri('one'), uri('two'), 'nvim', uri('three')]);
  assert.equal(h.text(), before);
  assert.deepEqual(h.system.calls, []);

  await save({});
  hidden(h, 'one', 'two', 'three', 'phrase');
  assert.deepEqual(Object.keys(h.read().presets), [`[ssh]:${bare()}`, `[ssh]:${bare()} #2`, '[command]:nvim', `[command]:${bare()}`]);
  assert.deepEqual(paths(h.open().Setting.get()), [uri('one'), uri('two'), 'nvim', uri('three')]);
});

test('a password that breaks the URI is encrypted as a whole', async t => {
  const h = setup(t);
  const { save } = h.open();
  await save({ type: 'ssh', path: 'ssh://user:12#hidden@host' });
  hidden(h, 'hidden', 'user:12');
  assert.equal(h.read().path, 'ssh://');
  assert.equal(h.open().Setting.get().path, 'ssh://user:12#hidden@host');
});

test('without credentials the encryption of the system is never asked', async t => {
  const h = setup(t);
  const { save } = h.open();
  await save({ type: 'ssh', path: bare() });
  await save({ type: 'command', path: 'nvim' });
  h.open().Setting.get();
  assert.deepEqual(h.system.calls, []);
  assert.equal(h.text().includes('secret'), false);
});

for (const [name, unavailable] of [['no encryption', { available: false }], ['the fixed key of basic_text', { backend: 'basic_text' }], ['an unknown keyring', { backend: 'unknown' }]]) {
  test(`with ${name}, credentials are not saved, and everything else is`, { skip: unavailable.backend && process.platform !== 'linux' && 'only Linux has several keyrings' }, async t => {
    const preset = (password, opacity) => ({ [`[ssh]:${uri(password)}`]: { type: 'ssh', path: uri(password), opacity } });
    const h = setup(t, { type: 'ssh', path: uri('one'), opacity: 1, presets: { ...preset('one', 1), ...preset('two', 2), '[command]:nvim': { type: 'command', path: 'nvim' } } });
    Object.assign(h.system, unavailable);
    const { Setting, save } = h.open();
    await save({});
    hidden(h, 'one', 'two', 'phrase', 'secret');
    assert.equal(h.system.count, 0);
    assert.deepEqual(Object.entries(h.read().presets).map(([key, { opacity }]) => [key, opacity]), [[`[ssh]:${bare()}`, 1], ['[command]:nvim', 0]], 'the preset in use stands for both');
    assert.equal(Setting.get().path, uri('one'), 'the password works until the application ends');

    await save({ type: 'command', path: 'nvim' });
    assert.equal(h.read().presets[`[ssh]:${bare()}`].opacity, 2, 'otherwise the last one does');
  });
}

test('a saved secret survives a time without encryption', async t => {
  const h = setup(t);
  await h.open().save({ type: 'ssh', path: uri('one') });
  const { secret } = h.read();

  h.system.available = false;
  const { Setting, save } = h.open();
  assert.equal(Setting.get().path, bare());
  await save({ opacity: 3 });
  // A new password for the same destination cannot be saved, and does not add a preset.
  await save({ type: 'ssh', path: uri('new') });
  hidden(h, 'new');
  assert.deepEqual(Object.values(h.read().presets).map(preset => preset.secret), [secret]);

  h.system.available = true;
  const next = h.open().Setting.get();
  assert.deepEqual(paths(next), [uri('one')]);
  assert.equal(next.opacity, 3);
});

test('a value that cannot be read is kept until its preset is deleted or gets new credentials', async t => {
  const h = setup(t);
  const first = h.open();
  await first.save({ type: 'ssh', path: uri('other', 'other') });
  await first.save({ type: 'ssh', path: uri('one') });
  await first.save({ type: 'ssh', path: uri('two') });
  const secrets = () => Object.values(h.read().presets).flatMap(preset => preset.secret ?? []);
  const [other, one, two] = secrets();

  h.system.key = 'changed';
  const { Setting, save } = h.open();
  assert.deepEqual(paths(Setting.get()), [bare('other'), bare()], 'the presets look the same without credentials');
  assert.equal(h.sent.length, 0);
  await save({ opacity: 9 });
  assert.deepEqual(secrets(), [other, one, two]);
  assert.equal(h.read().secret, two);
  await save({ type: 'command', path: 'nvim' });
  assert.equal(h.read().secret, undefined);
  await save({ type: 'ssh', path: bare() });
  assert.equal(h.read().secret, one, 'the current connection takes the first secret of its preset');

  await save({ type: 'ssh', path: uri('three') });
  assert.equal(secrets().length, 2);
  assert.deepEqual([secrets().includes(other), secrets().includes(one), secrets().includes(two)], [true, false, false]);
  assert.equal(h.open().Setting.get().path, uri('three'));

  Setting.remove('ssh', bare('other'));
  await save({});
  assert.equal(secrets().includes(other), false);
  assert.equal(secrets().length, 1);
});

test('presets that become the same keep the values of the current one, or else of the last', t => {
  const item = (path, opacity, key) => ({ type: 'ssh', path, opacity, secret: Buffer.from(`lost|${key}|`).toString('base64') });
  const presets = { a: item(bare(), 1, 1), b: item(bare(), 2, 2), c: item(bare('other'), 3, 3), d: item(bare('other'), 4, 4) };
  const { Setting } = setup(t, { ...item(bare(), 7, 1), presets }).open();
  assert.deepEqual(Object.values(Setting.get().presets).map(({ path, opacity }) => [path, opacity]), [[bare(), 7], [bare('other'), 4]]);
});

test('the connection error names the masked preset and deletes only that one', async t => {
  const h = setup(t);
  const { save, Setting, Connection } = h.open();
  await save({ type: 'ssh', path: uri('one') });
  await save({ type: 'ssh', path: uri('two') });
  Connection.error('ssh', uri('two'));
  const [[event, form]] = h.sent;
  assert.equal(event, 'app:form:requested');
  assert.equal(form.message, 'Could not connect to "[ssh]:ssh://user:***@host?key=/id&pass=*** (2)".\nDelete preset?');
  assert.deepEqual(form.reply.args, ['ssh', uri('two')]);

  Setting.remove(...form.reply.args);
  assert.deepEqual(paths(Setting.get()), [uri('one')]);
});

test('the list of presets shows masked labels and connects with the original one', async t => {
  const ui = screen(t);
  const { AppProvider } = ui.load('shared/renderer/appcontext');
  const { SettingComponent } = ui.load('app/renderer/setting');
  const { settingSchema } = ui.load('shared/common/setting');
  await ui.render(ui.React.createElement(AppProvider, null, ui.React.createElement(SettingComponent, { width: 800, height: 600 })));
  await ui.receive('app:setting:changed', settingSchema.parse({ path: 'nvim', presets: Object.fromEntries(['one', 'two'].map(password =>
    [`[ssh]:${uri(password)}`, { type: 'ssh', path: uri(password) }])) }));
  const radios = [...ui.container.querySelectorAll('input[type=radio]')].filter(input => input.value.startsWith('[ssh]'));
  assert.deepEqual(radios.map(radio => ui.window.document.querySelector(`label[for="${radio.id}"]`).textContent),
    ['[ssh]:ssh://user:***@host?key=/id&pass=***', '[ssh]:ssh://user:***@host?key=/id&pass=*** (2)']);
  assert.doesNotMatch(ui.container.textContent, /:one|:two|phrase-/);

  await ui.click(radios[1]);
  assert.equal(ui.container.querySelector('input[spellcheck=false]').value, uri('two'), 'the field stays editable');
  await ui.act(() => ui.container.querySelector('form').requestSubmit());
  assert.equal(ui.named('neovim:connection:open')[0][0].path, uri('two'));
});

test('the debug view shows events without the credentials in them', async t => {
  const ui = screen(t, { mocks: {
    'neovim/renderer/editorcontext': { useEditor: () => ({ options: {} }) },
    'shared/renderer/appcontext': { useApp: () => app },
  } });
  const app = { debugFilter: /open|setting/, history: false, updateApp() {} };
  const { Emit, WorkspaceEmit } = ui.load('shared/renderer/emit');
  const emit = new WorkspaceEmit('w1');
  ui.load('neovim/renderer/workspace').useNeovimWorkspace = () => ({ active: true, emit, highlights: { style: () => ({}) } });
  const shown = [];
  emit.on('neovim:message-history:added', messages => {
    assert.equal(messages[0].kind, 'debug');
    shown.push(messages[0].contents[1].content);
  });
  const { MessagesComponent } = ui.load('neovim/renderer/messages');
  await ui.render(ui.React.createElement(MessagesComponent));
  await ui.act(() => {
    Emit.share('app:ipc:traced', 'send', 'neovim:connection:open', { type: 'ssh', path: uri('one') }, '/work');
    Emit.share('app:ipc:traced', 'receive', 'app:setting:changed', { presets: { [`[ssh]:${uri('two')}`]: { path: uri('two') } } });
  });
  assert.equal(shown.length, 2);
  assert.doesNotMatch(shown.join(), /one|two|phrase/);
  assert.match(shown[0], /ssh:\/\/user:\*\*\*@host\?key=\/id&pass=\*\*\*/);
  assert.match(shown[0], /\/work/);
  const { notificates, uiIcons } = ui.load('shared/renderer/icons');
  assert.equal(notificates.find(({ kinds }) => kinds.includes('debug')).font, uiIcons.debug);
});
