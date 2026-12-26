const assert = require('node:assert/strict');
const { test } = require('node:test');
const { screen } = require('./fixtures/screen.cjs');

// The app is open, and `message` is what the page of the app sends to the agent.
async function setup(t, answer) {
  const bridges = [];
  class AppBridge {
    constructor() { bridges.push(this); }
    connect() { return new Promise(() => {}); }
    close() { return Promise.resolve(); }
  }
  let emit;
  const closed = [];
  const ui = screen(t, { answer, mocks: {
    '@modelcontextprotocol/ext-apps/app-bridge': { AppBridge, PostMessageTransport: class {} },
    'shared/renderer/dialog': { DialogComponent: ({ children }) => children },
    'shared/renderer/workspace': { useWorkspace: () => ({ emit }) },
  } });
  emit = new (ui.load('shared/renderer/emit').WorkspaceEmit)('w1');
  const { McpAppsComponent } = ui.load('mcp/renderer/apps');
  const app = { id: 's1_up_ui', upstreamId: 'up', server: 'Server', tool: 'tool', resource: { uri: 'ui', text: '' }, request: {}, result: {} };
  await ui.render(ui.React.createElement(McpAppsComponent, { sessionId: 's1', apps: [app], activeId: app.id, setActiveId: id => closed.push(id) }));
  await ui.act(() => ui.container.querySelector('iframe').dispatchEvent(new ui.window.Event('load')));
  const message = async content => {
    let result;
    await ui.act(async () => { result = await bridges.at(-1).onmessage({ role: 'user', content }); });
    return result;
  };
  return { ui, closed, message };
}

test('a message of an app is sent to its session and closes the app', async t => {
  const { ui, closed, message } = await setup(t, name => name === 'w1:acp:prompt:send' ? true : undefined);
  assert.deepEqual(await message([{ type: 'text', text: 'one' }, { type: 'image' }, { type: 'text', text: 'two' }]), {});
  assert.deepEqual(ui.named('w1:acp:prompt:send').map(args => args.slice(0, 2)), [['s1', 'one\ntwo']]);
  assert.deepEqual(closed, [null]);
});

for (const [name, answer] of [['was refused', false], ['could not be delivered', undefined]]) {
  test(`an app stays open and is told when its message ${name}`, async t => {
    const { ui, closed, message } = await setup(t, () => answer);
    assert.deepEqual(await message([{ type: 'text', text: 'one' }]), { isError: true });
    assert.equal(ui.named('w1:acp:prompt:send').length, 1);
    assert.deepEqual(closed, []);
  });
}

test('a message without text is not sent and leaves the app open', async t => {
  const { ui, closed, message } = await setup(t);
  assert.deepEqual(await message([{ type: 'image' }]), {});
  assert.deepEqual(ui.named('w1:acp:prompt:send'), []);
  assert.deepEqual(closed, []);
});
