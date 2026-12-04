// Run as a custom Envim ACP agent with the shared ACP protocol set to Prefer v2 Preview.
const { randomUUID } = require('node:crypto');
const { Readable, Writable } = require('node:stream');
const v1 = require('@agentclientprotocol/sdk/unstable');
const { agent, agentProtocolRouter, methods, ndJsonStream } = require('@agentclientprotocol/sdk/experimental/v2/unstable');

const scenarios = {
  demo: 'Show the available scenarios',
  background: 'Leave a tool and a terminal running after the reply',
  permission: 'Wait for an approval before continuing',
  form: 'Ask for structured input',
  updates: 'Replace streamed text, show plans, a diff, and a child session',
  error: 'Report an error after accepting the prompt',
  auth: 'Require a simulated sign-in after accepting the prompt',
  mcp: 'Show the MCP servers attached to this session',
};
const commands = Object.entries(scenarios).map(([name, description]) => ({ type: "command", name, description }));
const skill = { type: 'skill', name: 'echo', description: 'Repeat the prompt as a demo skill' };
let skills = false;
const availableCommands = () => skills ? [...commands, skill] : commands;
const sessions = new Map();
let signedIn = false;
let nextSessionNumber = 0;

const text = value => ({ type: 'text', text: value });
const wireUpdate = (client, sessionId, update) => client.notify(methods.client.session.update, { sessionId, update });
const base64 = value => Buffer.from(value).toString('base64');
const authStatus = () => signedIn
  ? { state: 'authenticated', accounts: [{ label: 'Demo account', name: 'Envim', active: true }] }
  : { state: 'not_required' };
function setSignedIn(client, value) {
  signedIn = value;
  void client.notify(methods.client.auth.statusUpdate, authStatus());
  return {};
}

function getSession(id) {
  const session = sessions.get(id);
  if (!session) throw new Error(`Unknown demo session: ${id}`);
  return session;
}

function addSession(cwd, mcpServers, history = []) {
  const session = {
    id: randomUUID(), cwd, title: `V2 demo ${++nextSessionNumber}`, history: [...history],
    activity: 'idle', tasks: new Map(), turns: new Set(), turn: undefined, mcpServers: mcpServers ?? [],
    format: 'compact', showDetails: true, archived: false,
  };
  sessions.set(session.id, session);
  return session;
}

function configuration(session) {
  return [
    { configId: 'format', name: 'Demo format', type: 'select', currentValue: session.format,
      options: [{ value: 'compact', name: 'Compact' }, { value: 'detailed', name: 'Detailed' }] },
    { configId: 'details', name: 'Show details', type: 'boolean', currentValue: session.showDetails },
  ];
}

function applyConfig(session, { configId, type, value }) {
  if (configId === 'format' && type === 'id' && ['compact', 'detailed'].includes(value)) session.format = value;
  else if (configId === 'details' && type === 'boolean') session.showDetails = value;
  else return false;
  return true;
}

function cancelTurns(session) {
  for (const turn of session.turns) {
    turn.abort();
    turn.insertion.reject(v1.RequestError.requestCancelled());
  }
}

function sessionOptions(session) {
  return { configOptions: configuration(session), availableCommands: availableCommands() };
}

function update(client, session, payload, retain = false, sessionId = session.id) {
  if (retain) session.history.push({ sessionId: sessionId === session.id ? undefined : sessionId, payload });
  return wireUpdate(client, sessionId, payload);
}

function state(client, session, activity, completion = {}) {
  session.activity = activity;
  return update(client, session, {
    sessionUpdate: 'state_update',
    state: activity,
    ...completion,
    background: [...session.tasks.values()].map(({ item }) => item),
  });
}

function reply(client, session, message, messageId = randomUUID()) {
  return update(client, session, { sessionUpdate: 'agent_message', messageId, content: [text(message)] }, true);
}

async function beginBackground(client, session) {
  const toolCallId = randomUUID();
  const terminalId = randomUUID();
  session.tasks.set(toolCallId, { item: { type: 'tool_call', toolCallId } });
  session.tasks.set(terminalId, { item: { type: 'terminal', terminalId }, ticks: 0 });
  await update(client, session, { sessionUpdate: 'tool_call_update', toolCallId,
    title: 'Demo test', status: 'in_progress', capabilities: { cancel: {} } });
  await update(client, session, { sessionUpdate: 'terminal_update', terminalId,
    command: 'Demo terminal', output: { data: base64('Demo terminal started\r\n') }, capabilities: { cancel: {} } });
  const terminal = session.tasks.get(terminalId);
  if (terminal) {
    terminal.timer = setInterval(() => {
      const data = base64(`Background tick ${++terminal.ticks} from ${session.title}\r\n`);
      void update(client, session, { sessionUpdate: 'terminal_output_chunk', terminalId, data }).catch(() => clearInterval(terminal.timer));
    }, 1500);
    terminal.timer.unref();
  }
  await reply(client, session, 'The reply has finished. Create another session, run /background there, then return here. Each session has its own work. Use either Stop button to stop just that item.');
}

async function stopTask(client, session, id) {
  const task = session.tasks.get(id);
  if (!task) return;
  clearInterval(task.timer);
  session.tasks.delete(id);
  if (task.item.type === 'terminal') {
    await update(client, session, { sessionUpdate: 'terminal_update', terminalId: id,
      exitStatus: { signal: 'SIGTERM' }, capabilities: null });
  } else {
    await update(client, session, { sessionUpdate: 'tool_call_update', toolCallId: id,
      title: 'Demo test (stopped)', status: 'failed', capabilities: null });
  }
  await state(client, session, session.activity);
}

async function showUpdates(client, session) {
  const messageId = randomUUID();
  await update(client, session, { sessionUpdate: 'agent_message', messageId, content: [text('Streaming an initial message')] }, true);
  await update(client, session, { sessionUpdate: 'agent_message_chunk', messageId, content: text('…') }, true);
  await reply(client, session, 'This final message replaced the streamed text in the same row.', messageId);
  await update(client, session, { sessionUpdate: 'plan_update', plan: {
    type: 'items', planId: 'checklist', entries: [{ content: 'Send an identified plan', priority: 'high', status: 'completed' }],
  } }, true);
  await update(client, session, { sessionUpdate: 'plan_update',
    plan: { type: 'markdown', planId: 'notes', content: '### Demo plan\n\n- [x] Update by plan ID' } }, true);
  const childId = randomUUID();
  await update(client, session, { sessionUpdate: 'subagent_update', sessionId: childId,
    title: 'Demo reviewer', state: { state: 'idle', stopReason: 'end_turn' } }, true);
  await update(client, session, { sessionUpdate: 'agent_message', messageId: randomUUID(),
    content: [text('Review complete.')],
  }, true, childId);
  if (!session.showDetails) return;
  await update(client, session, { sessionUpdate: 'tool_call_update', toolCallId: randomUUID(), title: 'Review structured diff',
    status: 'completed', content: [{ type: 'diff',
      changes: [{ operation: 'move', oldPath: `${session.cwd}/old.txt`, path: `${session.cwd}/new.txt`, fileType: 'text' }],
    }],
  }, true);
}

async function runTurn(client, session, turn, scenario, user, inserted) {
  await state(client, session, 'running');
  await update(client, session, user, true);
  inserted();
  let completion = { stopReason: 'end_turn' };
  switch (scenario) {
    case 'background':
      await beginBackground(client, session);
      break;
    case 'permission': {
      await state(client, session, 'requires_action');
      const { outcome } = await client.request(methods.client.session.requestPermission, {
        sessionId: session.id, title: 'Allow the demo operation?',
        options: [{ optionId: 'allow', name: 'Allow once', kind: 'allow_once' },
          { optionId: 'reject', name: 'Reject', kind: 'reject_once' }],
      }, { cancellationSignal: turn.signal });
      if (turn.signal.aborted) return;
      await state(client, session, 'running');
      await reply(client, session, outcome.optionId === 'allow' ? 'Permission granted.' : 'Permission declined.');
      break;
    }
    case 'form': {
      await state(client, session, 'requires_action');
      const response = await client.request(methods.client.elicitation.create, {
        sessionId: session.id, mode: 'form', message: 'Enter a label for the demo.',
        requestedSchema: { type: 'object', properties: { label: { type: 'string', title: 'Label' } }, required: ['label'] },
      }, { cancellationSignal: turn.signal });
      if (turn.signal.aborted) return;
      await state(client, session, 'running');
      await reply(client, session, response.action === 'accept' ? `Label: ${response.content?.label}` : 'No label was submitted.');
      break;
    }
    case 'updates':
      await showUpdates(client, session);
      break;
    case 'error':
      completion = { stopReason: 'error', error: { code: -32603, message: 'Simulated failure after prompt acceptance' } };
      break;
    case 'auth':
      if (signedIn) await reply(client, session, 'Simulated sign-in completed.');
      else completion = { stopReason: 'error', error: { code: -32000, message: 'Simulated sign-in required' } };
      break;
    case 'skill':
      await reply(client, session, `Echo skill: ${user.content.filter(block => block.type === 'text').map(block => block.text).join(' ')}`);
      break;
    case 'mcp':
      await reply(client, session, `Attached MCP servers: ${session.mcpServers.map(({ name }) => name).join(', ') || 'none'}.`);
      break;
    default: {
      const lines = Object.entries(scenarios).map(([name, description]) =>
        session.format === 'detailed' ? `- /${name} — ${description}` : `- /${name}`);
      await reply(client, session, lines.join('\n'));
    }
  }
  if (!turn.signal.aborted) await state(client, session, 'idle', completion);
}

const demo = agent({ name: 'Envim ACP v2 Demo' })
  .onRequest(methods.agent.initialize, ({ params }) => {
    skills = !!params.capabilities?.session?.commands?.skill;
    return {
      protocolVersion: 2,
      info: { name: 'Envim ACP v2 Demo', version: '1.0.0' },
      capabilities: { auth: { status: {} }, session: {
        delete: {}, fork: {}, archive: {}, options: {}, title: {}, status: {}, mcp: { stdio: {}, http: {} }, prompt: { skill: {} },
      } },
      authMethods: [{ type: 'agent', methodId: 'demo', name: 'Simulate sign-in' }],
    };
  })
  .onRequest(methods.agent.auth.login, ({ client }) => setSignedIn(client, true))
  .onRequest(methods.agent.auth.logout, ({ client }) => setSignedIn(client, false))
  .onRequest(methods.agent.auth.status, authStatus)
  .onRequest(methods.agent.session.new, ({ params }) => {
    const session = addSession(params.cwd, params.mcpServers);
    for (const option of params.configOptions ?? []) applyConfig(session, option);
    return { sessionId: session.id, ...sessionOptions(session) };
  })
  .onRequest(methods.agent.session.list, ({ params }) => ({
    sessions: [...sessions.values()]
      .filter(({ archived }) => params.archived === 'include' || archived === (params.archived === 'only'))
      .map(({ id: sessionId, cwd, title, archived }) => ({ sessionId, cwd, title, archived })),
  }))
  .onRequest(methods.agent.session.resume, async ({ client, params }) => {
    const session = getSession(params.sessionId);
    session.mcpServers = params.mcpServers ?? [];
    if (params.replayFrom) {
      const children = new Set();
      for (const { sessionId, payload } of session.history) {
        await wireUpdate(client, sessionId ?? session.id, payload);
        if (payload.sessionUpdate === 'subagent_update') children.add(payload.sessionId);
      }
      for (const childId of children) await wireUpdate(client, childId, { sessionUpdate: 'replay_complete' });
      await update(client, session, { sessionUpdate: 'replay_complete' });
    }
    await state(client, session, session.activity);
    return sessionOptions(session);
  })
  .onRequest(methods.agent.session.fork, ({ params }) => {
    const source = getSession(params.sessionId);
    const childIds = new Map(source.history.filter(({ payload }) => payload.sessionUpdate === 'subagent_update')
      .map(({ payload }) => [payload.sessionId, randomUUID()]));
    const history = source.history.map(({ sessionId, payload }) => ({
      sessionId: childIds.get(sessionId),
      payload: payload.sessionUpdate === 'subagent_update' ? { ...payload, sessionId: childIds.get(payload.sessionId) } : payload,
    }));
    const session = addSession(params.cwd, params.mcpServers, history);
    return { sessionId: session.id };
  })
  .onRequest(methods.agent.session.setConfigOption, ({ params }) => {
    const session = getSession(params.sessionId);
    if (!applyConfig(session, params)) throw v1.RequestError.invalidParams();
    return { configOptions: configuration(session) };
  })
  .onRequest(methods.agent.session.options, () => ({ configOptions: configuration({ format: 'compact', showDetails: true }), availableCommands: availableCommands() }))
  .onRequest(methods.agent.session.status, ({ params }) => {
    const session = getSession(params.sessionId);
    return { status: 'open', state: { state: session.activity, background: [...session.tasks.values()].map(({ item }) => item) } };
  })
  .onRequest(methods.agent.session.setTitle, ({ params }) => {
    const title = params.title.trim();
    if (!title) throw v1.RequestError.invalidParams();
    getSession(params.sessionId).title = title;
    return { title };
  })
  .onRequest(methods.agent.session.archive, ({ params }) => { getSession(params.sessionId).archived = true; return {}; })
  .onRequest(methods.agent.session.unarchive, ({ params }) => { getSession(params.sessionId).archived = false; return {}; })
  .onRequest(methods.agent.session.prompt, ({ client, params }) => {
    const session = getSession(params.sessionId);
    const command = params.prompt.find(block => block.type === 'text')?.text.trim().split(/\s+/, 1)[0];
    const invoked = params.prompt[0]?.type === 'skill' ? params.prompt[0].name : undefined;
    if (invoked && (!skills || invoked !== skill.name)) throw v1.RequestError.invalidParams();
    const scenario = invoked ? 'skill' : command === 'demo' ? 'demo' : command?.startsWith('/') ? command.slice(1) : 'background';
    const user = { sessionUpdate: 'user_message', messageId: randomUUID(), content: params.prompt };
    const previous = session.turn;
    const turn = new AbortController();
    const insertion = Promise.withResolvers();
    turn.insertion = insertion;
    session.turn = turn;
    session.turns.add(turn);
    turn.done = (previous?.done ?? Promise.resolve()).then(async () => {
      if (!turn.signal.aborted) await runTurn(client, session, turn, scenario, user, () => insertion.resolve({ messageId: user.messageId }));
    }).catch(async err => {
      if (!turn.signal.aborted) await state(client, session, 'idle', {
        stopReason: 'error', error: { code: -32603, message: err.message },
      });
    }).catch(() => {}).finally(() => {
      session.turns.delete(turn);
      insertion.reject(v1.RequestError.requestCancelled());
    });
    return insertion.promise;
  })
  .onNotification(methods.agent.session.cancel, ({ client, params }) => {
    const session = getSession(params.sessionId);
    cancelTurns(session);
    return state(client, session, 'idle', { stopReason: 'cancelled' });
  })
  .onRequest(methods.agent.toolCall.cancel, async ({ client, params }) => {
    await stopTask(client, getSession(params.sessionId), params.toolCallId);
    return {};
  })
  .onRequest(methods.agent.terminal.cancel, async ({ client, params }) => {
    await stopTask(client, getSession(params.sessionId), params.terminalId);
    return {};
  })
  .onRequest(methods.agent.session.close, ({ params }) => {
    const session = getSession(params.sessionId);
    cancelTurns(session);
    for (const task of session.tasks.values()) clearInterval(task.timer);
    session.tasks.clear();
    session.activity = 'idle';
    return {};
  })
  .onRequest(methods.agent.session.delete, ({ params }) => {
    const session = getSession(params.sessionId);
    cancelTurns(session);
    for (const task of session.tasks.values()) clearInterval(task.timer);
    sessions.delete(session.id);
    return {};
  });

const v1Diagnostic = v1.agent({ name: 'Envim ACP v2 Demo' })
  .onRequest(v1.methods.agent.initialize, () => {
    throw new v1.RequestError(-32022, 'This demo requires ACP v2. In the ACP panel, set Settings > ACP protocol to Prefer v2 Preview, then reconnect.');
  });

agentProtocolRouter().withV1(v1Diagnostic).withV2(demo)
  .connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
