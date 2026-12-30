const assert = require('node:assert/strict');
const { test } = require('node:test');
const { screen } = require('./fixtures/screen.cjs');

// Mantine puts its style elements in the container: their text is not shown.
function shownText(container) {
  const copy = container.cloneNode(true);
  copy.querySelectorAll('style').forEach(style => style.remove());
  return copy.textContent;
}

// The real Markdown and diff packages, so that what the agent sends is drawn as in the app.
const packages = Object.fromEntries(['react-markdown', 'remark-gfm', 'rehype-highlight', 'diff', '@agentclientprotocol/sdk/unstable'].map(name => [name, require(name)]));

async function setup(t) {
  const ui = screen(t, { mocks: packages });
  const { MessageComponent, SessionPlansComponent, AgentIconComponent } = ui.load('acp/renderer/message');
  const { WorkspaceProvider } = ui.load('shared/renderer/workspace');
  const { uiIcons } = ui.load('shared/renderer/icons');
  const h = ui.React.createElement;
  const draw = element => ui.render(h(WorkspaceProvider, { active: true, workspaceId: 'w1' }, element));
  let key = 0;
  return {
    ui, h, draw, uiIcons, SessionPlansComponent, AgentIconComponent,
    show: (updates, sessions) => draw(h(MessageComponent, { key: ++key, sessionId: 's', sessions, messages: [updates].flat().map(update => ({ sessionId: 's', update })) })),
    text: () => shownText(ui.container),
    find: selector => ui.container.querySelector(selector),
    all: selector => [...ui.container.querySelectorAll(selector)],
    // The panel of a collapsed part is drawn a moment after its click.
    open: async () => {
      for (const control of ui.container.querySelectorAll('.mantine-Accordion-control:not([data-active])')) await ui.click(control);
      await ui.act(() => new Promise(resolve => setTimeout(resolve, 50)));
    },
    tab: name => ui.click([...ui.container.querySelectorAll('[role=tab]')].find(tab => tab.textContent === name)),
  };
}

const chunk = content => ({ sessionUpdate: 'agent_message_chunk', content });
const tool = fields => ({ sessionUpdate: 'tool_call', toolCallId: 'call', title: 'Run', kind: 'execute', status: 'in_progress', ...fields });

test('text is drawn as Markdown, and a path with a line becomes a file address', async t => {
  const { show, find, text } = await setup(t);
  await show(chunk({ type: 'text', text: '**bold** [file](/src/a.ts:12) [web](https://envim.test/) [bad](javascript:alert(1))' }));
  assert.equal(find('strong').textContent, 'bold');
  const links = [...find('.markdown').querySelectorAll('a')].map(link => link.getAttribute('href'));
  assert.deepEqual(links, ['file:///src/a.ts#L12', 'https://envim.test/', '']);
  await show({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'question' } });
  assert.equal(find('.acp-user-prompt').textContent.trim(), 'question');
  assert.equal(text().trim(), 'question');
});

test('every kind of content is drawn, and an unknown one is left out', async t => {
  const { show, find, text } = await setup(t);
  await show(chunk({ type: 'image', mimeType: 'image/png', data: 'AAAA' }));
  assert.equal(find('img').getAttribute('src'), 'data:image/png;base64,AAAA');
  await show(chunk({ type: 'image', uri: 'https://envim.test/a.png' }));
  assert.equal(find('img').getAttribute('src'), 'https://envim.test/a.png');
  await show(chunk({ type: 'resource', resource: { uri: 'file:///a' } }));
  assert.equal(text(), '[resource: file:///a]');
  await show(chunk({ type: 'resource_link', uri: 'https://envim.test/', name: 'name', title: 'Title' }));
  assert.equal(find('a').textContent, 'Title');
  await show(chunk({ type: 'skill', name: 'review' }));
  assert.equal(text(), '[skill: review]');
  await show(chunk({ type: 'audio' }));
  assert.equal(text(), '');
  await show({ sessionUpdate: 'user_message_chunk', content: { type: 'resource', resource: { uri: 'x' } } });
  assert.equal(find('.acp-user-prompt'), null, 'only text is drawn as a prompt');
});

test('a message between sessions names both, by id when the name is not known', async t => {
  const { show, text } = await setup(t);
  await show({ sessionUpdate: 'session_message', senderSessionId: 'a', recipientSessionId: 'b', content: [{ type: 'text', text: 'hello' }] }, new Map([['a', { id: 'a', name: 'Lead' }]]));
  assert.match(text(), /^Lead → b\s*hello/);
  await show({ sessionUpdate: 'session_message' });
  assert.equal(text(), 'Unknown sender → Unknown recipient');
});

test('a message between the conversation and its own subagent is left to the conversation of the subagent', async t => {
  const { show, all, text } = await setup(t);
  const message = (senderSessionId, recipientSessionId, value) => ({ sessionUpdate: 'session_message', messageId: value, senderSessionId, recipientSessionId, content: [{ type: 'text', text: value }] });
  const started = { sessionUpdate: 'subagent_update', sessionId: 'child' };
  const child = { id: 'child', name: 'Worker', plan: [], subagent: { sessionId: 'child', parentId: 's', state: { state: 'running' } } };
  const sessions = new Map([['child', child]]);
  const updates = [message('s', 'child', 'before'), started, message('s', 'child', 'order'), message('child', 's', 'report'), message(undefined, 'child', 'no sender'),
    message('s', 'other', 'elsewhere'), message('child', 'other', 'between others')];
  await show(updates, sessions);
  assert.deepEqual(all('[data-kind="session_message"]').map(item => item.textContent.match(/elsewhere|between others|before|order|report|no sender/)[0]), ['elsewhere', 'between others']);
  // The subagent is gone from the sessions: what it was told does not come back.
  await show(updates, new Map());
  assert.doesNotMatch(text(), /before|order|report|no sender/);
  // In the conversation of the subagent the parent is not its subagent, so the order is shown.
  await show(message('parent', 's', 'order'), new Map([['s', { ...child, id: 's' }]]));
  assert.match(text(), /parent → Worker\s*order/);
});

test('a notice shows its title, its text and when the quota resets', async t => {
  const { show, text } = await setup(t);
  await show({ sessionUpdate: 'notice', severity: 'warning', title: 'Limit', description: 'Slow down', _meta: { resetsAt: new Date(Date.now() + 3600e3).toISOString() } });
  assert.match(text(), /^LimitSlow down · Resets /);
  await show({ sessionUpdate: 'notice', severity: 'error', title: 'Broken' });
  assert.equal(text(), 'Broken');
});

test('a compaction tells its state, and its error and summary when opened', async t => {
  const { show, open, text } = await setup(t);
  for (const [status, label] of [['in_progress', 'Compacting context…'], ['completed', 'Context compacted'], ['failed', 'Context compaction failed'], ['cancelled', 'Context compaction cancelled'], ['paused', 'Context compaction: paused']]) {
    await show({ sessionUpdate: 'compaction_update', status });
    assert.ok(text().startsWith(label), status);
  }
  await show({ sessionUpdate: 'compaction_update', status: 'failed', error: 'No space', summary: [{ type: 'text', text: 'Short' }] });
  assert.doesNotMatch(text(), /No space/);
  await open();
  assert.match(text(), /No space.*Short/s);
});

test('a tool call shows its content first, and its input and output in their tabs', async t => {
  const { show, open, tab, all, text } = await setup(t);
  await show(tool({ rawInput: { command: 'ls' }, rawOutput: 'plain output', content: [{ type: 'content', content: { type: 'text', text: 'the content' } }] }));
  assert.match(text(), /Run/);
  await open();
  assert.deepEqual(all('[role=tab]').map(item => item.textContent), ['Content', 'Input', 'Output']);
  assert.match(text(), /the content/);
  await tab('Input');
  assert.match(text(), /"command": "ls"/);
  assert.doesNotMatch(text(), /the content/);
  await tab('Output');
  assert.match(text(), /plain output/);
});

test('a tool call without a title falls back to its name, kind or id, and empty data has no tab', async t => {
  const { show, open, all, text } = await setup(t);
  await show(tool({ title: undefined, name: 'shell' }));
  assert.match(text(), /shell/);
  await show(tool({ title: undefined, kind: undefined, rawInput: {}, rawOutput: '{}' }));
  assert.match(text(), /call/);
  await open();
  assert.equal(all('[role=tab]').length, 0);
});

test('a diff shows the file, the counts and the signs of its lines', async t => {
  const { show, open, find, text } = await setup(t);
  await show(tool({ content: [{ type: 'diff', path: '/a.ts', oldText: 'same\nold\n', newText: 'same\nnew\n```\n' }] }));
  await open();
  assert.equal(find('a').getAttribute('href'), 'file:///a.ts');
  assert.match(text(), /\+2-1/);
  assert.equal(find('.acp-diff-signs').textContent.trimEnd(), ' \n-\n+\n+'.trimEnd());
  assert.match(find('.acp-diff').lastElementChild.textContent, /same\nold\nnew\n```/, 'a fence in the file does not end the block');
});

test('a diff of version 2 lists the changes and the patch', async t => {
  const { show, open, text } = await setup(t);
  await show(tool({ content: [{ type: 'diff', changes: [{ operation: 'move', path: 'b', oldPath: 'a' }, { operation: 'add', path: 'c' }], patch: { text: '@@ patch' } }] }));
  await open();
  assert.match(text(), /move a → badd c@@ patch/);
});

test('a terminal shows its output, and how it failed', async t => {
  const { show, open, text } = await setup(t);
  const terminal = value => tool({ content: [{ type: 'terminal', terminalId: 't' }], _meta: { terminals: { t: value } } });
  await show(terminal({ output: 'done\n', truncated: true, exitStatus: { exitCode: 2 } }));
  await open();
  assert.match(text(), /\(truncated\)exit 2.*done/s);
  await show(terminal({ output: '', exitStatus: { signal: 'SIGTERM' } }));
  await open();
  assert.match(text(), /signal SIGTERM/);
  await show(terminal({ output: 'fine', exitStatus: { exitCode: 0 } }));
  await open();
  assert.doesNotMatch(text(), /exit|signal/);
  await show(terminal(undefined));
  await open();
  assert.doesNotMatch(text(), /exit|signal/);
});

test('a session in a tool call is named', async t => {
  const { show, open, text } = await setup(t);
  await show(tool({ content: [{ type: 'session', sessionId: 'a' }, { type: 'session', sessionId: 'b' }, { type: 'other' }] }), new Map([['a', { id: 'a', name: 'Worker' }]]));
  await open();
  assert.match(text(), /Session WorkerSession b/);
});

test('a permission has a button for each option, and the pressed one is sent', async t => {
  const { ui, show, all, text, uiIcons } = await setup(t);
  await show(tool({ _meta: { permissionRequest: { requestId: 'r', options: [
    { optionId: 'yes', name: 'Yes', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }, { optionId: 'else', name: 'Else', kind: 'other' },
  ] } } }));
  const button = name => all('button').find(item => item.title === name);
  assert.ok(button('Yes').textContent.includes(uiIcons.accept));
  assert.ok(button('No').textContent.includes(uiIcons.decline));
  await ui.click(button('No'));
  assert.deepEqual(ui.named('w1:acp:permission:reply'), [['r', 'no']]);
  await show(tool({ _meta: { elicitationRequest: { requestId: 'e', params: { mode: 'form', message: 'Which?' } } } }));
  assert.match(text(), /Agent is asking for input/);
});

test('finished tool calls in a row are put together, with the number of the failed ones', async t => {
  const { show, open, text } = await setup(t);
  const done = (toolCallId, status = 'completed') => tool({ toolCallId, title: `Tool ${toolCallId}`, status });
  await show([done('1')]);
  assert.match(text(), /Tool 1/);
  await show([done('1'), done('2')]);
  assert.match(text(), /2 tool calls · Completed/);
  assert.doesNotMatch(text(), /Tool 1/);
  await open();
  assert.match(text(), /Tool 1.*Tool 2/s);
  await show([done('1'), done('2', 'failed')]);
  assert.match(text(), /2 tool calls · 1 failed/);
  await show([done('1'), done('2'), { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'hm' } }]);
  assert.match(text(), /2 tool calls · Thinking…/);
  await show([done('1'), chunk({ type: 'text', text: 'between' }), done('2')]);
  assert.doesNotMatch(text(), /tool calls/);
});

test('plans show the state and the priority of each entry, the progress and a plan of text', async t => {
  const { draw, h, SessionPlansComponent, text, all, uiIcons } = await setup(t);
  const entry = (status, priority) => ({ content: `Do ${status}`, status, priority });
  await draw(h(SessionPlansComponent, { session: { plan: [entry('completed', 'high'), entry('pending', 'medium'), entry('in_progress', 'low')], plans: [
    { planId: 'a', type: 'items', entries: [entry('failed', 'other')] }, { planId: 'b', type: 'markdown', content: '# Heading' },
  ] } }));
  assert.match(text(), /Plans2 \/ 4/);
  assert.ok(text().includes(`${uiIcons.success}Do completed`) && text().includes(`${uiIcons.error}Do failed`) && text().includes(`${uiIcons.pending}Do pending`));
  assert.equal(all('.mantine-Loader-root').length, 1);
  assert.equal(all('h1')[0].textContent, 'Heading');
  await draw(h(SessionPlansComponent, { session: { plan: [] } }));
  assert.equal(text(), '');
});

test('an agent has its own icon, or the one of the app', async t => {
  const { draw, h, AgentIconComponent, find, text } = await setup(t);
  await draw(h(AgentIconComponent, { icon: 'https://envim.test/icon.svg' }));
  assert.ok(find('.acp-agent-icon'));
  await draw(h(AgentIconComponent));
  assert.equal(find('.acp-agent-icon'), null);
  assert.equal(text().length, 1);
});
