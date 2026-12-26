const assert = require('node:assert/strict');
const { test } = require('node:test');
const { project } = require('./fixtures/load.cjs');

const { hasCredentials, maskCredentials, maskValues, presetLabels, stripCredentials } = project()('shared/common/connectionuri');
const shown = uri => [stripCredentials(uri), maskCredentials(uri)];

test('the password and every passphrase are removed or masked, and nothing else changes', () => {
  assert.deepEqual(shown('ssh://u:p@host:22'), ['ssh://u@host:22', 'ssh://u:***@host:22']);
  assert.deepEqual(shown('ssh://u:p%40ss%23@host?key=/home/u/id'), ['ssh://u@host?key=/home/u/id', 'ssh://u:***@host?key=/home/u/id']);
  assert.deepEqual(shown('ssh://u:p@q@host'), ['ssh://u@host', 'ssh://u:***@host']);
  assert.deepEqual(shown(`ssh://u:a b"c'd@host`), ['ssh://u@host', 'ssh://u:***@host']);
  assert.deepEqual(shown('SSH://u:a:b@Host/Path#x'), ['SSH://u@Host/Path#x', 'SSH://u:***@Host/Path#x']);
  assert.deepEqual(shown('ssh://u@h?pass=a b&key=/k&%70ass=c'), ['ssh://u@h?key=/k', 'ssh://u@h?pass=***&key=/k&%70ass=***']);
  assert.deepEqual(shown('ssh://u:p@h?key=/k&pass=x'), ['ssh://u@h?key=/k', 'ssh://u:***@h?key=/k&pass=***']);
  assert.deepEqual(shown('ssh://u@h?pass=x'), ['ssh://u@h', 'ssh://u@h?pass=***']);
  assert.deepEqual(shown('  ssh://u:p@h\n'), ['ssh://u@h', 'ssh://u:***@h']);
});

test('the parts are the ones that Connection reads with URL', () => {
  for (const [uri, password, pass] of [
    ['ssh://u:p%40ss@host:2222?pass=a%26b', 'p%40ss', 'a&b'],
    ['ssh://u:p@q@host?key=/k&%70ass=x+y', 'p%40q', 'x y'],
    ['ssh://u:a b"c@host', 'a%20b%22c', null],
  ]) {
    const url = new URL(uri);
    assert.deepEqual([url.password, url.searchParams.get('pass')], [password, pass]);
    const rest = new URL(stripCredentials(uri));
    assert.deepEqual([rest.username, rest.host, rest.password, rest.searchParams.has('pass')], ['u', url.host, '', false]);
  }
});

test('a URI whose credentials cannot be told apart is hidden as a whole', () => {
  for (const uri of [
    'ssh://u:pa#ss@host', 'ssh://u:pa/ss@host', 'ssh://u:pa?ss@host',
    // These are valid for URL, with the start of the password as the port.
    'ssh://u:12#ss@host', 'ssh://u:12/ss@host', 'ssh://u:12?ss@host', 'ssh://a@b:12#ss@host',
    'ssh://u@host?pass=pa#ss', 'ssh:u:p@host', 'ssh://u:p@ho st',
    // Part of the password or passphrase looks like a parameter or a fragment.
    'ssh://u:p@ss?x=1@host', 'ssh://u@host?pass=#secret', 'ssh://u@host?pass=pa&ss', 'ssh://u@host?pass=pa&s=s', 'ssh://u@host?pass=&secret',
  ]) {
    assert.equal(hasCredentials(uri), true, uri);
    assert.deepEqual(shown(uri), ['ssh://', 'ssh://***'], uri);
  }
  assert.equal(URL.parse('ssh://u:12#ss@host').host, 'u:12');
});

test('text without credentials stays as it is', () => {
  for (const text of ['', 'nvim', 'localhost:6666', 'ssh', 'ssh://', 'ssh://host', 'ssh://u@host:22', 'ssh://[::1]:22', ' ssh://u@host ',
    'ssh://u@host?key=/home/u@work/id', 'ssh://u@host?key=/k&pass=', 'https://u:p@host']) {
    assert.equal(hasCredentials(text), false, text);
    assert.deepEqual(shown(text), [text, text]);
  }
});

test('equal labels are numbered from the second in the saved order', () => {
  const keys = ['[ssh]:ssh://u:1@h', '[command]:nvim', '[ssh]:ssh://u:2@h', '[ssh]:ssh://u:3@h', '[ssh]:ssh://u:4@other', '[command]:ssh://u:5@h'];
  assert.deepEqual(Object.entries(presetLabels(keys)), [
    [keys[0], '[ssh]:ssh://u:***@h'], [keys[1], '[command]:nvim'], [keys[2], '[ssh]:ssh://u:***@h (2)'],
    [keys[3], '[ssh]:ssh://u:***@h (3)'], [keys[4], '[ssh]:ssh://u:***@other'], [keys[5], '[command]:ssh://u:***@h'],
  ]);
});

test('the debug view masks a URI as a value, in a preset key and inside other text', () => {
  for (const secret of ['hidden', 'hid den', 'hid"den', "hid'den", 'hid#den', 'hid/den', 'hid?den', 'hid&den', 'hid@x?y=den', '#hidden']) {
    for (const uri of [`ssh://u:${secret}@host`, `ssh://u@host?pass=${secret}`]) {
      const masked = maskValues([uri, `[ssh]:${uri}`, `Could not connect to "[ssh]:${uri}".\nDelete preset?`, { [`[ssh]:${uri}`]: { path: uri, list: [uri] } }]);
      assert.doesNotMatch(JSON.stringify(masked), /hid|den/, uri);
    }
  }
  assert.deepEqual(maskValues(['[ssh]:ssh://u:p@h', 'to ssh://u:p@h now', 'ssh://a@b/ ssh://u:p@h', 'ssh://a@b?key=c ssh://u:p@h']),
    ['[ssh]:ssh://u:***@h', 'to ssh://***', 'ssh://***', 'ssh://a@b?key=c ssh://***']);
});

test('the debug view keeps other values, and entries whose keys look the same', () => {
  const date = new Date(0);
  const args = ['nvim', 'see ssh: no address', 1, null, undefined, true, date, { a: ['ssh://u@h'], b: {} }];
  assert.deepEqual(maskValues(args), args);
  assert.deepEqual(maskValues({ '[ssh]:ssh://u:1@h': 1, '[ssh]:ssh://u:2@h': 2 }), { '[ssh]:ssh://u:***@h': 1, '[ssh]:ssh://u:***@h (2)': 2 });
});
