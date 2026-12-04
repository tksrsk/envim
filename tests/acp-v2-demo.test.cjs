const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawn } = require('node:child_process');
const { Readable, Writable } = require('node:stream');
const path = require('node:path');
const { client, methods, ndJsonStream } = require('@agentclientprotocol/sdk/experimental/v2/unstable');

test('the v2 demo exercises independent sessions and the visible protocol features', { timeout: 15000 }, async t => {
  const child = spawn(process.execPath, [path.join(__dirname, 'fixtures/acp-v2-demo.cjs')]);
  const updates = [];
  const authUpdates = [];
  let allowPermission;
  const connection = client({ name: 'Demo test' })
    .onNotification(methods.client.session.update, ({ params }) => { updates.push(params); })
    .onNotification(methods.client.auth.statusUpdate, ({ params }) => { authUpdates.push(params); })
    .onRequest(methods.client.session.requestPermission, () => new Promise(resolve => {
      allowPermission = () => resolve({ outcome: { outcome: 'selected', optionId: 'allow' } });
    }))
    .onRequest(methods.client.elicitation.create, () => ({ action: 'accept', content: { label: 'test label' } }))
    .connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout)));
  t.after(() => { connection.close(); child.kill(); });

  const m = methods.agent;
  const cwd = process.cwd();
  const request = (method, params) => connection.agent.request(method, params);
  const forSession = id => updates.filter(item => item.sessionId === id).map(item => item.update);
  const wait = async predicate => {
    const deadline = Date.now() + 4000;
    while (!predicate()) {
      if (Date.now() > deadline) assert.fail(JSON.stringify(updates.slice(-5)));
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  };
  async function prompt(id, command, reason = 'end_turn') {
    const offset = updates.length;
    await request(m.session.prompt, { sessionId: id, prompt: [{ type: 'text', text: command }] });
    await wait(() => updates.slice(offset).some(({ sessionId, update }) =>
      sessionId === id && update.state === 'idle' && update.stopReason === reason));
  }

  assert.equal((await request(m.initialize, {
    protocolVersion: 2, info: { name: 'Demo test', version: '1' }, capabilities: { session: { commands: { skill: {} } } },
  })).protocolVersion, 2);
  const first = await request(m.session.new, { cwd, mcpServers: [{ type: 'stdio', name: 'local', command: 'node' }] });
  const second = await request(m.session.new, { cwd });
  const id = first.sessionId;
  assert.ok(first.availableCommands.some(({ name }) => name === 'background'));
  assert.equal((await request(m.session.setConfigOption, { sessionId: id, configId: 'format', type: 'id', value: 'detailed' })).configOptions[0].currentValue, 'detailed');

  await Promise.all([prompt(id, '/background'), prompt(second.sessionId, '/background')]);
  await wait(() => [id, second.sessionId].every(sessionId => forSession(sessionId)
    .some(update => update.sessionUpdate === 'terminal_output_chunk')));
  const background = sessionId => forSession(sessionId).findLast(update => update.state === 'idle').background;
  const [{ toolCallId }, { terminalId }] = background(id);
  await request(m.toolCall.cancel, { sessionId: id, toolCallId });
  assert.equal(background(id).length, 1);
  await request(m.terminal.cancel, { sessionId: id, terminalId });
  assert.equal(background(id).length, 0);
  assert.equal(background(second.sessionId).length, 2);

  const approvalTurn = prompt(id, '/permission');
  await wait(() => allowPermission && forSession(id).at(-1).state === 'requires_action');
  await prompt(second.sessionId, '/demo');
  assert.equal(forSession(id).at(-1).state, 'requires_action');
  let heldInserted = false;
  const held = request(m.session.prompt, { sessionId: id, prompt: [{ type: 'text', text: '/demo' }] })
    .then(response => { heldInserted = true; return response; });
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(heldInserted, false);
  allowPermission();
  await approvalTurn;
  assert.ok((await held).messageId);
  await wait(() => forSession(id).at(-1).state === 'idle');
  await prompt(id, '/form');
  assert.ok(forSession(id).some(update => update.content?.some?.(block => block.text === 'Label: test label')));
  await prompt(id, '/updates');
  for (const type of ['agent_message_chunk', 'plan_update', 'subagent_update']) {
    assert.ok(forSession(id).some(update => update.sessionUpdate === type), type);
  }
  assert.ok(forSession(id).some(update => update.content?.some?.(block => block.type === 'diff')));
  const fork = await request(m.session.fork, { sessionId: id, cwd });
  await request(m.session.resume, { sessionId: fork.sessionId, cwd, replayFrom: { type: 'start' } });
  assert.ok(forSession(fork.sessionId).some(update => update.sessionUpdate === 'replay_complete'));
  assert.ok(forSession(fork.sessionId).some(update => update.sessionUpdate === 'plan_update'));

  await prompt(id, '/error', 'error');
  assert.equal(forSession(id).at(-1).error.code, -32603);
  await prompt(id, '/auth', 'error');
  assert.equal(forSession(id).at(-1).error.code, -32000);
  assert.equal((await request(m.auth.status, {})).state, 'not_required');
  await request(m.auth.login, { methodId: 'demo' });
  await wait(() => authUpdates.at(-1)?.state === 'authenticated');
  await prompt(id, '/auth');
  await prompt(id, '/mcp');
  assert.ok(forSession(id).some(update => update.content?.some?.(block => block.text === 'Attached MCP servers: local.')));
  await request(m.session.delete, { sessionId: fork.sessionId });
  assert.equal((await request(m.session.list, { cwd })).sessions.length, 2);

  assert.equal((await request(m.session.options, { cwd })).configOptions[0].currentValue, 'compact');
  const configured = await request(m.session.new, { cwd, configOptions: [{ configId: 'format', type: 'id', value: 'detailed' }] });
  assert.equal(configured.configOptions[0].currentValue, 'detailed');
  assert.equal((await request(m.session.setTitle, { sessionId: configured.sessionId, title: '  Renamed  ' })).title, 'Renamed');
  await request(m.session.archive, { sessionId: configured.sessionId });
  const titles = async archived => (await request(m.session.list, { cwd, archived })).sessions.map(({ title }) => title);
  assert.ok(!(await titles()).includes('Renamed'));
  assert.deepEqual(await titles('only'), ['Renamed']);
  assert.ok(configured.availableCommands.some(({ type, name }) => type === 'skill' && name === 'echo'));
  const offset = updates.length;
  await request(m.session.prompt, { sessionId: configured.sessionId, prompt: [{ type: 'skill', name: 'echo' }, { type: 'text', text: 'hello' }] });
  await wait(() => updates.slice(offset).some(({ update }) => update.content?.some?.(block => block.text === 'Echo skill: hello')));
  assert.equal((await request(m.session.status, { sessionId: configured.sessionId })).state.state, 'idle');
  await request(m.session.unarchive, { sessionId: configured.sessionId });
  assert.ok((await titles()).includes('Renamed'));
  const blocked = request(m.session.prompt, { sessionId: second.sessionId, prompt: [{ type: 'text', text: '/permission' }] });
  await wait(() => forSession(second.sessionId).at(-1).state === 'requires_action');
  await blocked;
  const queued = request(m.session.prompt, { sessionId: second.sessionId, prompt: [{ type: 'text', text: '/demo' }] }).catch(err => err.code);
  await connection.agent.notify(m.session.cancel, { sessionId: second.sessionId });
  assert.equal(await queued, -32800);
  await wait(() => forSession(second.sessionId).at(-1).stopReason === 'cancelled');
  await request(m.session.close, { sessionId: second.sessionId });
});
