const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { JSDOM } = require('jsdom');
const { project } = require('./fixtures/load.cjs');

function store(t, saved) {
  const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'envim-passwords-'));
  const file = path.join(appData, 'envim-passwords.json');
  t.after(() => fs.rmSync(appData, { recursive: true, force: true }));
  if (saved) fs.writeFileSync(file, JSON.stringify(saved));
  const handlers = new Map(), sent = [], calls = [];
  let available = true;
  const load = project({ mocks: {
    electron: { app: { getPath: () => appData }, safeStorage: {
      isEncryptionAvailable: () => available, encryptString: text => Buffer.from(`sealed:${text}`), decryptString: data => data.toString().replace('sealed:', ''),
    } },
    'shared/main/window': { AppWindow: { win: { isDestroyed: () => false, webContents: { getZoomFactor: () => 1 } } } },
    'shared/main/emit': { Emit: { on: (name, handler) => handlers.set(name, handler), send: (...args) => sent.push(args) } },
    'browser/main/pageclient': { callPage: async (_page, ...args) => { calls.push(args); } },
  }, real: ['path', 'fs'] });
  const { passwords, watchPasswords } = load('browser/main/passwords');
  return { passwords, watchPasswords, handlers, sent, calls, file, unavailable: () => { available = false; } };
}
function page(url) {
  return Object.assign(new EventEmitter(), { id: 7, ipc: new EventEmitter(), getURL: () => url, isDestroyed: () => false, getZoomFactor: () => 2 });
}
const flush = () => new Promise(resolve => setTimeout(resolve, 100));

test('passwords are stored encrypted in the existing file format and sorted', async t => {
  const h = store(t, { entries: [{ host: 'b.test', user: 'me', password: Buffer.from('sealed:old').toString('base64') }], never: ['a.test'] });
  assert.equal(h.passwords.get('b.test', 'me'), 'old');
  h.passwords.set('a.test', 'you', 'test-pass');
  await flush();
  assert.deepEqual(h.handlers.get('browser:password:list')(), [{ host: 'a.test', user: 'you' }, { host: 'b.test', user: 'me' }]);
  assert.deepEqual(h.sent, [['browser:password:changed', [{ host: 'a.test', user: 'you' }, { host: 'b.test', user: 'me' }]]]);
  const text = fs.readFileSync(h.file, 'utf8');
  assert.ok(!text.includes('test-pass'));
  assert.deepEqual(JSON.parse(text).never, []);
  assert.deepEqual(Object.keys(JSON.parse(text).entries[0]), ['host', 'user', 'password']);
  assert.equal(fs.statSync(h.file).mode & 0o777, 0o600);
});

test('the form replies save, rename, delete and refuse a password', t => {
  const h = store(t);
  const reply = h.handlers.get('browser:password:reply');
  h.handlers.get('browser:password:edit')('a.test');
  assert.deepEqual(h.sent[0][1].reply, { event: 'browser:password:reply', via: 'send', args: ['a.test', undefined] });
  reply('a.test', undefined, 'save', { user: 'me', password: 'test-pass' });
  reply('a.test', 'me', 'save', { user: 'you', password: 'test-pass' });
  assert.deepEqual(h.passwords.list(), [{ host: 'a.test', user: 'you' }]);
  reply('a.test', 'you', 'delete');
  reply('a.test', undefined, undefined, { user: 'me', password: 'test-pass' });
  assert.deepEqual(h.passwords.list(), []);
  reply('a.test', undefined, 'never');
  assert.equal(h.passwords.isNever('a.test'), true);
  h.unavailable();
  assert.throws(() => h.handlers.get('browser:password:edit')('a.test'), /not available/);
});

test('a login offers to save the password after its fields disappear, except on shared tabs', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = store(t);
  let shared = false;
  const login = page('https://a.test/login');
  h.watchPasswords(login, () => shared);
  login.ipc.emit('browser:password:submitted', {}, { user: 'me' });
  login.ipc.emit('browser:password:submitted', {}, { password: 'test-pass' });
  login.ipc.emit('browser:password-field:changed', {}, false);
  t.mock.timers.tick(1000);
  assert.deepEqual(h.sent.map(([name, form]) => [name, form.values, form.reply.args]), [['app:form:requested', { user: 'me', password: 'test-pass' }, ['a.test', undefined]]]);

  login.ipc.emit('browser:password-mark:clicked', {}, { x: 1, y: 2, width: 3, height: 4 });
  assert.deepEqual(h.sent[1], ['browser:password-menu:requested:7', { x: 2, y: 4, width: 6, height: 8 }]);
  login.ipc.emit('browser:password-mark:clicked', {}, { x: 'wrong' });
  shared = true;
  login.ipc.emit('browser:password:submitted', {}, { user: 'me', password: 'other-pass' });
  login.ipc.emit('browser:password-field:changed', {}, false);
  t.mock.timers.tick(1000);
  assert.equal(h.sent.length, 2);
});

test('a saved password is filled in the page', t => {
  const h = store(t);
  h.passwords.set('a.test', 'me', 'test-pass');
  const login = page('https://a.test/login');
  h.watchPasswords(login, () => false);
  h.calls.length = 0;
  h.handlers.get('browser:password:fill')(7, 'a.test', 'me', true);
  h.handlers.get('browser:password:fill')(8, 'a.test', 'me', true);
  h.handlers.get('browser:password:fill')(7, 'a.test', 'nobody', true);
  assert.deepEqual(h.calls, [['fillPassword', { user: 'me', password: 'test-pass' }, true, true]]);
});

test('calls to the page preload answer, fail, time out, and stop when the page changes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { callPage } = project()('browser/main/pageclient');
  const target = page('https://a.test/');
  const sent = [];
  target.send = (...args) => sent.push(args);
  const call = () => callPage(target, 'scrollSize');
  const [answered, failed, late, changed] = [call(), call(), call(), call()];
  const ids = sent.map(([name, id, method, args]) => { assert.deepEqual([name, method, args], ['browser:page:call', 'scrollSize', []]); return id; });
  target.ipc.emit('browser:page:replied', {}, ids[0], true, 5);
  target.ipc.emit('browser:page:replied', {}, ids[1], false, 'broken');
  assert.equal(await answered, 5);
  await assert.rejects(failed, /broken/);
  target.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
  target.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  await assert.rejects(Promise.all([late, changed]), /page changed/);
  const silent = call();
  t.mock.timers.tick(3000);
  await assert.rejects(silent, /did not respond/);
  await assert.rejects(callPage({ isDestroyed: () => true }, 'scrollSize'), /closed/);
});

test('the page side fills fields, marks them, and reports only what the user submitted', t => {
  const { window } = new JSDOM('<form><input name="email" type="email"><input type="password"><button>Log in</button></form>');
  const names = ['window', 'document', 'Element', 'HTMLElement', 'HTMLInputElement', 'Event', 'MutationObserver', 'AbortController'];
  const previous = new Map(names.map(name => [name, global[name]]));
  for (const name of names) global[name] = window[name];
  global.window = window;
  t.after(async () => {
    await flush();
    window.close();
    for (const [name, value] of previous) global[name] = value;
  });
  window.HTMLElement.prototype.getClientRects = () => [{}];
  window.HTMLElement.prototype.animate = () => {};
  const listeners = {};
  const { addEventListener } = window;
  window.addEventListener = (name, listener, options) => { listeners[name] = listener; addEventListener.call(window, name, listener, options); };
  const sent = [];
  const page = project({ mocks: { electron: { ipcRenderer: { send: (...args) => sent.push(args) } } } })('browser/preload/passwords');
  const [user, password] = document.querySelectorAll('input');

  page.setPasswordCount(1);
  user.focus();
  const mark = document.documentElement.lastElementChild;
  assert.equal(mark.getAttribute('aria-hidden'), 'true');
  page.setPasswordCount(0);
  assert.equal(mark.isConnected, false);

  password.value = 'typed';
  page.fillPassword({ user: 'me', password: 'test-pass' }, false, false);
  assert.deepEqual([user.value, password.value], ['me', 'typed']);
  page.fillPassword({ user: 'you', password: 'test-pass' }, true, true);
  assert.deepEqual([user.value, password.value], ['you', 'test-pass']);
  assert.equal(document.activeElement, password);
  assert.deepEqual(sent, [['browser:password:filled', 'password']]);

  // Synthetic events of a page are not trusted.
  document.querySelector('button').dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(sent.length, 1);
  listeners.click({ isTrusted: true, target: document.querySelector('button') });
  assert.deepEqual(sent.slice(1), [['browser:password:submitted', { user: 'you', password: 'test-pass' }], ['browser:password-field:changed', true]]);
});
