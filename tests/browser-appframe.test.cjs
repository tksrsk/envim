const assert = require('node:assert/strict');
const { test } = require('node:test');
const { JSDOM } = require('jsdom');
const { project } = require('./fixtures/load.cjs');

const html = '<!doctype html><html><head><meta name="color-scheme" content="dark"></head><body>one</body></html>';

// The page of an app tab, with what its preload sends to main.
function setup(t) {
  const { window } = new JSDOM('<!doctype html>', { url: 'about:blank' });
  Object.assign(global, { window, document: window.document });
  t.after(() => { window.close(); delete global.window; delete global.document; });
  const sent = [];
  const { showApp, postApp } = project({ mocks: { electron: { ipcRenderer: { send: (...args) => sent.push(args) } } } })('browser/preload/appframe');
  const receive = (data, source) => window.dispatchEvent(new window.MessageEvent('message', { data, source }));
  return { window, sent, showApp, postApp, receive, frames: () => [...window.document.querySelectorAll('iframe')] };
}

test('an app gets a frame that may only run scripts, and showing it again changes only the title', t => {
  const { window, showApp, frames } = setup(t);
  showApp('Server / one', html);
  const [frame, ...others] = frames();
  assert.deepEqual(others, []);
  assert.equal(frame.getAttribute('sandbox'), 'allow-scripts');
  assert.equal(window.document.title, 'Server / one');
  const shown = frame.srcdoc;

  showApp('Server / two', '<p>two</p>');
  assert.deepEqual(frames(), [frame]);
  assert.equal(frame.srcdoc, shown);
  assert.equal(window.document.title, 'Server / two');
});

test('the default color scheme and base URL come after everything the app says itself', t => {
  const { window, showApp, frames } = setup(t);
  const own = html.replace('<head>', '<head><base href="https://app.example/">');
  showApp('Server / one', own);
  const { srcdoc } = frames()[0];
  assert.ok(srcdoc.startsWith(own));
  assert.equal(srcdoc.slice(own.length), '<meta name="color-scheme" content="light dark"><base href="about:srcdoc">');
  const app = new JSDOM(srcdoc).window.document;
  assert.equal(app.compatMode, 'CSS1Compat');
  assert.equal(app.querySelector('meta[name=color-scheme]').content, 'dark');
  assert.equal(app.baseURI, 'https://app.example/');
  assert.match(window.document.documentElement.getAttribute('style'), /color-scheme: light dark/);
});

test('messages pass between main and the frame, and those of others are ignored', t => {
  const { window, sent, showApp, postApp, receive, frames } = setup(t);
  postApp({ id: 0 });
  showApp('Server / one', html);
  const { contentWindow } = frames()[0];
  const posted = [];
  contentWindow.postMessage = (...args) => posted.push(args);

  receive({ id: 1 }, contentWindow);
  receive({ id: 2 }, window);
  receive({ id: 3 }, null);
  assert.deepEqual(sent, [['browser:app:messaged', { id: 1 }]]);

  postApp({ id: 4 });
  assert.deepEqual(posted, [[{ id: 4 }, '*']]);
});
