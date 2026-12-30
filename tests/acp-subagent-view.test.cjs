const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { project, root } = require('./fixtures/load.cjs');

const status = project()('acp/renderer/status');
const { subagentReason, planProgress } = status;

const session = (id, state, { plan = [], plans, subagent = {}, name = `Name ${id}` } = {}) => ({
  id, name, plan, ...(plans && { plans }),
  subagent: { sessionId: id, parentId: 'p', ...(state === undefined ? {} : { state }), ...subagent },
});
const idle = (stopReason, error) => ({ state: 'idle', stopReason, ...(error !== undefined && { error }) });
const entry = (status, content = 'x') => ({ content, status, priority: 'medium' });

test('AC3.1.1 subagentReason: an error with a message gives the message', () => {
  assert.equal(subagentReason(session('c', idle('error', { code: -1, message: 'Out of tokens' }))), 'Out of tokens');
});

test('AC3.2.2 subagentReason: an error without an error, a message, or with a blank or non-string message gives nothing', () => {
  assert.equal(subagentReason(session('c', idle('error'))), undefined);
  assert.equal(subagentReason(session('c', idle('error', null))), undefined);
  assert.equal(subagentReason(session('c', idle('error', {}))), undefined);
  assert.equal(subagentReason(session('c', idle('error', { message: '' }))), undefined);
  assert.equal(subagentReason(session('c', idle('error', { message: 3 }))), undefined);
});

test('AC3.1.1 subagentReason: only a stop with the reason error has a reason', () => {
  for (const stopReason of ['end_turn', 'cancelled', 'refusal']) assert.equal(subagentReason(session('c', idle(stopReason, { message: 'm' }))), undefined, stopReason);
  assert.equal(subagentReason(session('c', { state: 'running', error: { message: 'm' } })), undefined);
  assert.equal(subagentReason(session('c', { state: 'requires_action' })), undefined);
});

test('NFR5.2 subagentReason: values that are not subagents give nothing and never throw', () => {
  for (const value of [undefined, null, 0, 'x', {}, { subagent: null }, session('c', null), session('c', 7)]) assert.equal(subagentReason(value), undefined);
});

test('AC2.1.1 planProgress counts the entries of plan and of the items of plans, and the completed and failed ones', () => {
  const s = session('c', { state: 'running' }, {
    plan: [entry('completed'), entry('pending')],
    plans: [{ planId: 'a', type: 'items', entries: [entry('failed'), entry('in_progress'), entry('completed')] }, { planId: 'b', type: 'markdown', content: 'text' }],
  });
  const { entries, completed } = planProgress(s);
  assert.equal(entries.length, 5);
  assert.equal(completed, 3);
});

test('AC2.1.4 planProgress: no plan, a plan of text only, and no plans field', () => {
  assert.deepEqual(planProgress(session('c')), { entries: [], completed: 0 });
  assert.deepEqual(planProgress(session('c', undefined, { plans: [{ planId: 'b', type: 'markdown', content: 'text' }] })), { entries: [], completed: 0 });
});

// ---- subagentrow.ts (pure functions) ----

const row = project()('acp/renderer/subagentrow');
const { toSubagentRow, sameSubagentRow, pendingRequests, allowOptionId, ariaLabel, stripProgress, STATE_VIEW, shouldResetBusy, BUSY_TIMEOUT } = row;

const running = { state: 'running' };
const waiting = { state: 'requires_action' };
const states = {
  RUN: running, WAIT: waiting, FAIL: idle('error', { message: 'Boom' }), DONE: idle('end_turn'), DONE_STOPPED: idle('cancelled'), NA: { state: 'unknown' },
};
const cancellable = state => session('c', state, { subagent: { capabilities: { cancel: {} } } });
const permission = { kind: 'permission', id: 'perm_1', text: 'Run ls', allowOptionId: 'once' };

test('AC1.1.1 toSubagentRow: the six states give their state, id and name', () => {
  for (const [name, state] of Object.entries(states)) {
    const value = toSubagentRow(session('c1', state), undefined);
    assert.equal(value.state, name);
    assert.equal(value.id, 'c1');
    assert.equal(value.name, 'Name c1');
  }
});

test('AC2.1.1 AC2.1.3 AC2.1.4 toSubagentRow: plan 2/5, plan ?/?, and no plan', () => {
  const items = [entry('completed'), entry('failed'), entry('pending'), entry('pending'), entry('in_progress')];
  assert.equal(toSubagentRow(session('c', running, { plan: items }), undefined).plan, 'plan 2/5');
  assert.equal(toSubagentRow(session('c', running, { plan: [entry('pending')], plans: [{ planId: 'a', type: 'items', entries: [entry('completed')] }] }), undefined).plan, 'plan 1/2');
  assert.equal(toSubagentRow(session('c', running, { plans: [{ planId: 'a', type: 'markdown', content: 'x' }] }), undefined).plan, 'plan ?/?');
  assert.equal(toSubagentRow(session('c', running), undefined).plan, undefined);
});

test('AC3.1.1 AC3.2.1 AC3.2.2 toSubagentRow: a failure has its reason or No reason given, other states have none', () => {
  assert.equal(toSubagentRow(session('c', idle('error', { message: 'Boom' })), undefined).reason, 'Boom');
  assert.equal(toSubagentRow(session('c', idle('error')), undefined).reason, 'No reason given');
  for (const name of ['RUN', 'WAIT', 'DONE', 'DONE_STOPPED', 'NA']) assert.equal(toSubagentRow(session('c', states[name]), undefined).reason, undefined, name);
});

test('AC5.1.3 AC5.1.4 toSubagentRow: Cancel is possible only when running or waiting and the agent can cancel', () => {
  for (const [name, state] of Object.entries(states)) {
    assert.equal(toSubagentRow(cancellable(state), undefined).canCancel, name === 'RUN' || name === 'WAIT', name);
    assert.equal(toSubagentRow(session('c', state), undefined).canCancel, false, `${name} without the capability`);
  }
});

test('AC5.3.1 toSubagentRow: the request is kept for a waiting subagent only', () => {
  assert.deepEqual(toSubagentRow(session('c', waiting), permission).request, permission);
  assert.equal(toSubagentRow(session('c', waiting), undefined).request, undefined);
  for (const name of ['RUN', 'FAIL', 'DONE', 'DONE_STOPPED', 'NA']) assert.equal(toSubagentRow(session('c', states[name]), permission).request, undefined, name);
});

test('NFR5.2 toSubagentRow: a session that is not a subagent is N/A and does not throw', () => {
  assert.equal(toSubagentRow({ id: 'x', name: 'X', plan: [] }, undefined).state, 'NA');
});

test('NFR1.1 NFR1.2 sameSubagentRow: same values are the same, one different field is different', () => {
  const base = toSubagentRow(session('c', waiting, { plan: [entry('completed')] }), { ...permission });
  assert.equal(sameSubagentRow(base, { ...base }), true);
  assert.equal(sameSubagentRow(base, { ...base, request: { ...base.request } }), true);
  for (const change of [{ id: 'd' }, { name: 'n' }, { state: 'RUN' }, { plan: 'plan 0/1' }, { reason: 'r' }, { canCancel: !base.canCancel }, { request: undefined },
    { request: { ...permission, kind: 'input' } }, { request: { ...permission, id: 'perm_2' } }, { request: { ...permission, text: 'other' } }, { request: { ...permission, allowOptionId: undefined } }]) {
    assert.equal(sameSubagentRow(base, { ...base, ...change }), false, JSON.stringify(change));
  }
  assert.equal(sameSubagentRow({ ...base, request: undefined }, { ...base, request: undefined }), true);
});

test('NFR1.1 sameSubagentRow: of ten rows, only the changed one differs, whatever the session reference', () => {
  const sessions = Array.from({ length: 10 }, (_, i) => session(`c${i}`, running));
  const before = sessions.map(s => toSubagentRow(s, undefined));
  const next = sessions.map((s, i) => i === 4 ? { ...s, subagent: { ...s.subagent, state: waiting } } : { ...s });
  const after = next.map(s => toSubagentRow(s, undefined));
  assert.deepEqual(before.map((value, i) => sameSubagentRow(value, after[i])), before.map((_, i) => i !== 4));
});

const call = (id, extra, sessionId = 'c', sessionUpdate = 'tool_call_update') => ({ sessionId, update: { sessionUpdate, toolCallId: id, ...extra } });
const asking = (requestId, options = [{ optionId: 'once', kind: 'allow_once', name: 'Allow' }], title = 'Run ls') =>
  call(`t-${requestId}`, { title, _meta: { permissionRequest: { requestId, options } } });
const questioning = (requestId, message = 'Which one?') => call(`t-${requestId}`, { _meta: { elicitationRequest: { requestId, params: { mode: 'form', message } } } });

test('AC5.3.1 pendingRequests: a permission gives its title and its Allow option', () => {
  const map = pendingRequests([asking('perm_1')]);
  assert.deepEqual(map.get('c'), { kind: 'permission', id: 'perm_1', text: 'Run ls', allowOptionId: 'once' });
});

test('AC5.3.1 pendingRequests: a permission without a title says Asking for permission', () => {
  assert.equal(pendingRequests([asking('perm_1', undefined, null)]).get('c').text, 'Asking for permission');
  assert.equal(pendingRequests([asking('perm_1', undefined, '')]).get('c').text, 'Asking for permission');
});

test('AC5.5.1 pendingRequests: a question gives its message, or Asking for input', () => {
  const elicitation = { requestId: 'elicit_1', params: { mode: 'form', message: 'Which one?' } };
  assert.deepEqual(pendingRequests([questioning('elicit_1')]).get('c'), { kind: 'input', id: 'elicit_1', text: 'Which one?', elicitation });
  assert.equal(pendingRequests([questioning('elicit_1', '')]).get('c').text, 'Asking for input');
});

test('NFR5.2 pendingRequests: the last request of a child wins, requests of other children stay apart', () => {
  const map = pendingRequests([asking('perm_1'), asking('perm_2', undefined, 'Second'), asking('perm_3', undefined, 'Other child'), questioning('elicit_9')].map((message, i) =>
    i === 2 ? { ...message, sessionId: 'd' } : message));
  assert.equal(map.get('c').kind, 'input');
  assert.equal(map.get('d').id, 'perm_3');
  assert.equal(pendingRequests([asking('perm_1'), asking('perm_2')]).get('c').id, 'perm_2');
  assert.equal(pendingRequests([questioning('elicit_1'), asking('perm_2')]).get('c').kind, 'permission');
});

test('NFR5.2 pendingRequests: messages without a request, without _meta, or of another kind are skipped', () => {
  const messages = [
    { sessionId: 'c', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } } },
    call('a', {}), call('b', { _meta: {} }), call('c', { _meta: null }),
    { sessionId: 'c', update: { sessionUpdate: 'agent_message_chunk', _meta: { permissionRequest: { requestId: 'x', options: [] } } } },
  ];
  assert.equal(pendingRequests(messages).size, 0);
  assert.equal(pendingRequests([]).size, 0);
});

test('NFR5.2 pendingRequests: a request of an unexpected shape is ignored, and does not hide an earlier one', () => {
  for (const meta of [{ permissionRequest: 'x' }, { permissionRequest: { options: [] } }, { permissionRequest: { requestId: 1, options: [] } },
    { elicitationRequest: { requestId: 'e' } }, { elicitationRequest: { requestId: 'e', params: 5 } }, { elicitationRequest: null }, { permissionRequest: null }]) {
    assert.equal(pendingRequests([call('t', { _meta: meta })]).size, 0, JSON.stringify(meta));
  }
  assert.equal(pendingRequests([asking('perm_1'), call('t', { _meta: { permissionRequest: 'x' } })]).get('c').id, 'perm_1');
  assert.equal(pendingRequests([{ sessionId: 'c' }, null, { update: null }]).size, 0);
});

test('AC5.3.1 allowOptionId: allow_once first, then allow_always, never a reject', () => {
  const option = (kind, optionId = kind) => ({ kind, optionId, name: kind });
  assert.equal(allowOptionId([option('reject_once'), option('allow_always'), option('allow_once', 'a'), option('allow_once', 'b')]), 'a');
  assert.equal(allowOptionId([option('reject_always'), option('allow_always', 'x'), option('allow_always', 'y')]), 'x');
  assert.equal(allowOptionId([option('reject_once'), option('reject_always')]), undefined);
  assert.equal(allowOptionId([]), undefined);
});

test('NFR5.2 allowOptionId: values that are not options give nothing and never throw', () => {
  for (const value of [undefined, null, 'allow_once', 5, {}, [null], [1], [{}], [{ kind: 3, optionId: 'a' }], [{ kind: 'allow_once' }], [{ kind: 'allow_once', optionId: 4 }]]) {
    assert.equal(allowOptionId(value), undefined, JSON.stringify(value));
  }
});

test('AC1.2.2 AC1.2.3 AC4.3.2 NFR2.1 ariaLabel: the label, name and plan, then the English state and viewing', () => {
  const label = (name, extra, selected) => ariaLabel({ id: 'c', name: 'Worker', canCancel: false, ...toSubagentRow(session('c', states[name], { name: 'Worker' }), undefined), ...extra }, selected);
  assert.equal(label('RUN'), 'RUN Worker, Running');
  assert.equal(label('WAIT'), 'WAIT Worker, Waiting');
  assert.equal(label('FAIL'), 'FAIL Worker, Failed');
  assert.equal(label('DONE'), 'DONE Worker, Done');
  assert.equal(label('DONE_STOPPED'), 'DONE stopped Worker, Done (stopped)');
  assert.equal(label('NA'), 'N/A Worker, Status unknown');
  assert.equal(label('RUN', { plan: 'plan 2/5' }), 'RUN Worker plan 2/5, Running');
  assert.equal(label('RUN', {}, true), 'RUN Worker, Running, viewing');
  assert.equal(label('RUN', {}, false), 'RUN Worker, Running');
});

test('AC2.3.1 NFR2.1 stripProgress: failed and stopped ones count as finished, waiting and unknown ones do not', () => {
  const counts = { run: 2, wait: 1, fail: 1, done: 3, stopped: 1, unknown: 1, total: 9 };
  assert.deepEqual(stripProgress(counts), { text: '5/9', label: 'Subagents, 5 of 9 finished' });
  assert.deepEqual(stripProgress({ run: 0, wait: 1, fail: 0, done: 0, stopped: 0, unknown: 1, total: 2 }), { text: '0/2', label: 'Subagents, 0 of 2 finished' });
});

test('NFR2.2 AC1.2.1 AC1.3.2 AC1.4.1 STATE_VIEW: every state has an icon of the app, and no two look alike', () => {
  const { uiIcons } = project()('shared/renderer/icons');
  assert.deepEqual(Object.keys(STATE_VIEW).sort(), ['DONE', 'DONE_STOPPED', 'FAIL', 'NA', 'RUN', 'WAIT']);
  const looks = Object.values(STATE_VIEW).map(({ spinner, glyph, color }) => [spinner, glyph, color].join('|'));
  assert.equal(new Set(looks).size, 6);
  // The same icons and colors as the plan entries and the tool calls: pending, success, error, a spinner while running.
  assert.deepEqual([STATE_VIEW.RUN.spinner, STATE_VIEW.WAIT.spinner], [true, false]);
  assert.deepEqual([STATE_VIEW.WAIT.glyph, STATE_VIEW.WAIT.color], [uiIcons.pending, 'yellow']);
  assert.deepEqual([STATE_VIEW.FAIL.glyph, STATE_VIEW.FAIL.color], [uiIcons.error, 'red']);
  assert.deepEqual([STATE_VIEW.DONE.glyph, STATE_VIEW.DONE.color], [uiIcons.success, 'green']);
  assert.deepEqual([STATE_VIEW.DONE_STOPPED.glyph, STATE_VIEW.DONE_STOPPED.color], [uiIcons.stop, 'gray']);
  // The words stay for the reading name only.
  assert.deepEqual([STATE_VIEW.RUN.label, STATE_VIEW.WAIT.label, STATE_VIEW.FAIL.label, STATE_VIEW.DONE.label, STATE_VIEW.NA.label], ['RUN', 'WAIT', 'FAIL', 'DONE', 'N/A']);
  assert.equal(STATE_VIEW.DONE.stopped, false);
  assert.equal(STATE_VIEW.DONE_STOPPED.stopped, true);
});

test('NFR2.7 shouldResetBusy: Cancel waits for the state to leave RUN and WAIT, or for 10 seconds', () => {
  const at = state => toSubagentRow(session('c', state), undefined);
  const cancel = { kind: 'cancel' };
  assert.equal(BUSY_TIMEOUT, 10000);
  assert.equal(shouldResetBusy(cancel, at(running), 0), false);
  assert.equal(shouldResetBusy(cancel, at(waiting), 9999), false);
  assert.equal(shouldResetBusy(cancel, at(running), 10000), true);
  for (const name of ['FAIL', 'DONE', 'DONE_STOPPED', 'NA']) assert.equal(shouldResetBusy(cancel, at(states[name]), 0), true, name);
});

test('NFR2.7 shouldResetBusy: Allow waits for its request to change or go away, or for 10 seconds', () => {
  const at = request => toSubagentRow(session('c', waiting), request);
  const allow = { kind: 'allow', requestId: 'perm_1' };
  assert.equal(shouldResetBusy(allow, at(permission), 100), false);
  assert.equal(shouldResetBusy(allow, at({ ...permission, id: 'perm_2' }), 100), true);
  assert.equal(shouldResetBusy(allow, at(undefined), 100), true);
  assert.equal(shouldResetBusy(allow, at(permission), 10000), true);
});

test('NFR4.3 NFR4.2 subagent.tsx and subagentrow.ts have no state strings and do not import message', () => {
  const state = /["'`](idle|running|requires_action|cancelled|error|end_turn|disconnected|connecting|connected|processing|authenticating)["'`]/;
  for (const file of ['acp/renderer/subagent.tsx', 'acp/renderer/subagentrow.ts']) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    assert.doesNotMatch(text, state, file);
    assert.doesNotMatch(text, /acp\/renderer\/message/, file);
    assert.ok(text.trimEnd().split('\n').length <= 500, file);
  }
});

// ---- subagent.tsx (rendered with the real React, Mantine and Emit) ----

const { screen } = require('./fixtures/screen.cjs');

// A list of rows, the form host and a counter of the rows that were drawn: each row calls useWorkspace once for each draw.
async function setup(t, { answers = {} } = {}) {
  const draws = { count: 0 };
  let emit;
  const ui = screen(t, {
    answer: name => {
      const answer = Object.hasOwn(answers, name) ? answers[name] : true;
      if (answer instanceof Error) throw answer;
      return typeof answer === 'function' ? answer() : answer;
    },
    mocks: { 'shared/renderer/workspace': { useWorkspace: () => { draws.count++; return { active: true, emit }; } } },
  });
  emit = new (ui.load('shared/renderer/emit').WorkspaceEmit)('w1');
  const view = ui.load('acp/renderer/subagent');
  const { FormHostComponent } = ui.load('shared/renderer/form');
  const h = ui.React.createElement;
  const settle = () => ui.act(async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); });
  const state = { sessions: [], messages: [], viewingId: undefined, onOpen: () => {} };
  const list = async next => {
    Object.assign(state, next);
    await ui.render(h(ui.React.Fragment, null, h(view.SubagentList, { ...state }), h(FormHostComponent, { active: true, emit })));
  };
  const find = (id, text) => [...ui.container.querySelectorAll(`[data-subagent-id="${id}"] button`)].find(button => button.textContent === text);
  const row = id => ui.container.querySelector(`[data-subagent-id="${id}"]`);
  return { ui, view, draws, list, settle, find, row, state, emit, h,
    ids: () => [...ui.container.querySelectorAll('[data-subagent-id]')].map(item => item.getAttribute('data-subagent-id')),
    notes: id => [...row(id).querySelectorAll('[role=status]')].map(item => item.textContent).filter(Boolean),
    dialogs: () => [...ui.window.document.querySelectorAll('[role=dialog]')],
  };
}

const of = (id, state, extra) => session(id, state, { subagent: { capabilities: { cancel: {} } }, ...extra });
const asks = (id, requestId = 'perm_1', title = 'Run ls', options) => ({ ...asking(requestId, options, title), sessionId: id });
const questions = (id, requestId = 'elicit_1', message = 'Which one?') => ({ ...questioning(requestId, message), sessionId: id });

test('AC1.1.1 AC1.2.2 AC1.3.2 AC1.4.1 each of the six states shows its icon and name, and the state is in the reading name only', async t => {
  const { list, row, ids, ui } = await setup(t);
  const { uiIcons } = ui.load('shared/renderer/icons');
  const sessions = Object.entries(states).map(([name, state]) => of(`c-${name}`, state, { name: `Worker ${name}` }));
  await list({ sessions });
  // Six subagents: the waiting and the failed one come first.
  assert.deepEqual(ids(), ['c-WAIT', 'c-FAIL', 'c-RUN', 'c-DONE', 'c-DONE_STOPPED', 'c-NA']);
  const expected = { RUN: ['RUN', 'Running'], WAIT: ['WAIT', 'Waiting'], FAIL: ['FAIL', 'Failed'], DONE: ['DONE', 'Done'], DONE_STOPPED: ['DONE', 'Done (stopped)'], NA: ['N/A', 'Status unknown'] };
  for (const [name, [label, word]] of Object.entries(expected)) {
    const main = row(`c-${name}`).querySelector('[data-subagent-open]');
    assert.equal(main.tagName, 'BUTTON');
    assert.equal(main.getAttribute('aria-label'), `${label}${name === 'DONE_STOPPED' ? ' stopped' : ''} Worker ${name}, ${word}`);
    assert.ok(main.textContent.includes(`Worker ${name}`), name);
    assert.doesNotMatch(main.textContent.replace(`Worker ${name}`, ''), /RUN|WAIT|FAIL|DONE|N\/A|stopped/, `${name} shows no state word`);
    const icon = main.querySelector('[aria-hidden=true]');
    assert.ok(icon, `${name} icon is hidden from readers`);
    // The icons of the app: a Mantine loader while running, else an icon font glyph.
    const glyph = { WAIT: uiIcons.pending, FAIL: uiIcons.error, DONE: uiIcons.success, DONE_STOPPED: uiIcons.stop, NA: uiIcons.info }[name];
    if (name === 'RUN') assert.ok(icon.querySelector('.mantine-Loader-root'), 'RUN shows the loader of the app');
    else assert.equal(icon.textContent, glyph, name);
    assert.equal(main.querySelector('.subagent-mark'), null, 'no own mark shape');
  }
  assert.equal(ui.container.querySelector('[role=list]').children.length, 6);
  assert.ok([...ui.container.querySelectorAll('[role=list] > *')].every(item => item.getAttribute('role') === 'listitem'));
});

test('AC2.1.1 AC2.1.3 AC2.1.4 a row shows plan 2/5, plan ?/? or no plan', async t => {
  const { list, row } = await setup(t);
  const items = [entry('completed'), entry('failed'), entry('pending'), entry('pending'), entry('pending')];
  await list({ sessions: [of('a', running, { plan: items }), of('b', running, { plans: [{ planId: 'x', type: 'markdown', content: 'text' }] }), of('c', running)] });
  assert.match(row('a').textContent, /plan 2\/5/);
  assert.match(row('b').textContent, /plan \?\/\?/);
  assert.doesNotMatch(row('c').textContent, /plan/);
});

test('AC3.1.1 AC3.2.1 AC3.2.2 a failure shows its reason, or No reason given, on its own line', async t => {
  const { list, row } = await setup(t);
  await list({ sessions: [of('a', idle('error', { message: 'Out of tokens' })), of('b', idle('error')), of('c', idle('end_turn'))] });
  assert.match(row('a').textContent, /Out of tokens/);
  assert.match(row('b').textContent, /No reason given/);
  assert.doesNotMatch(row('c').textContent, /No reason given|Out of tokens/);
});

test('AC4.3.1 AC4.3.2 the viewed row is marked with data-selected and aria-current, and says no Viewing', async t => {
  const { list, row } = await setup(t);
  const sessions = [of('a', running), of('b', running)];
  await list({ sessions, viewingId: 'b' });
  assert.equal(row('b').querySelector('[data-subagent-open]').getAttribute('aria-current'), 'true');
  assert.equal(row('a').querySelector('[data-subagent-open]').hasAttribute('aria-current'), false);
  assert.doesNotMatch(row('b').textContent, /Viewing/i);
  assert.doesNotMatch(row('a').textContent, /Viewing/i);
  assert.equal(row('b').hasAttribute('data-selected'), true);
  assert.equal(row('a').hasAttribute('data-selected'), false);
  assert.match(row('b').querySelector('[data-subagent-open]').getAttribute('aria-label'), /, viewing$/);
  await list({ viewingId: undefined });
  assert.equal(row('b').hasAttribute('data-selected'), false);
});

test('NFR3.1 the selection is styled with the tokens of the lists of the app, and the rows have no shapes of their own', () => {
  const scss = fs.readFileSync(path.join(root, 'app/renderer/styles/index.scss'), 'utf8');
  const block = scss.slice(scss.indexOf('.subagent-row {'));
  const selected = block.slice(block.indexOf('&[data-selected]'), block.indexOf('}', block.indexOf('&[data-selected]')));
  assert.match(selected, /var\(--mantine-primary-color-light\)/);
  assert.match(selected, /inset 2px 0 0 var\(--mantine-primary-color-filled\)/);
  assert.match(block, /&:hover[^}]*var\(--mantine-color-default-hover\)/);
  assert.doesNotMatch(scss, /\.subagent-mark|subagent-viewing|subagent-label/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'app/renderer/styles/animate.scss'), 'utf8'), /subagent/);
});

test('AC4.1.1 AC6.1.1 choosing a row calls onOpen with its id, and the row is a button', async t => {
  const { list, row, ui } = await setup(t);
  const opened = [];
  await list({ sessions: [of('a', running), of('b', running)], onOpen: id => opened.push(id) });
  await ui.click(row('b').querySelector('[data-subagent-open]'));
  assert.deepEqual(opened, ['b']);
});

test('AC6.1.2 NFR2.3 no button is inside another button, and the action buttons are siblings of the row button', async t => {
  const { list, row, ui } = await setup(t);
  await list({ sessions: [of('a', waiting)], messages: [asks('a')] });
  assert.equal(ui.container.querySelectorAll('button button').length, 0);
  const main = row('a').querySelector('[data-subagent-open]');
  for (const button of row('a').querySelectorAll('button')) if (button !== main) assert.equal(main.contains(button), false);
  assert.ok(row('a').querySelectorAll('button').length >= 3);
});

test('AC2.5.1 no subagent: the list and the button of the strip draw nothing', async t => {
  const { list, ui, view, h } = await setup(t);
  await list({ sessions: [], messages: [] });
  assert.equal(ui.container.querySelector('[role=list]'), null);
  assert.equal(ui.container.querySelector('[data-subagent-id]'), null);
  await ui.render(h(view.SubagentStripButton, { sessions: [], open: false, onToggle() {} }));
  assert.equal(ui.container.querySelector('button, [role=list], span'), null);
});

test('AC2.2.1 ten subagents at once all have a row', async t => {
  const { list, ids } = await setup(t);
  await list({ sessions: Array.from({ length: 10 }, (_, i) => of(`c${i}`, i % 2 ? running : waiting)) });
  assert.equal(ids().length, 10);
});

test('AC2.4.1 with five or more, waiting and failed rows come first; with fewer, the order stays', async t => {
  const { list, ids } = await setup(t);
  await list({ sessions: [of('r1', running), of('d1', idle('end_turn')), of('w1', waiting), of('f1', idle('error')), of('r2', running)] });
  assert.deepEqual(ids(), ['w1', 'f1', 'r1', 'd1', 'r2']);
  await list({ sessions: [of('r1', running), of('w1', waiting), of('f1', idle('error'))] });
  assert.deepEqual(ids(), ['r1', 'w1', 'f1']);
});

test('AC2.3.2 a failed row and a stopped row stay visible when all else is done', async t => {
  const { list, ids } = await setup(t);
  await list({ sessions: [of('d', idle('end_turn')), of('f', idle('error')), of('s', idle('cancelled'))] });
  assert.deepEqual(ids(), ['d', 'f', 's']);
});

test('AC2.2.2 NFR1.1 when one subagent changes, only its row is drawn again', async t => {
  const { list, draws } = await setup(t);
  const sessions = Array.from({ length: 10 }, (_, i) => of(`c${i}`, running));
  await list({ sessions });
  assert.equal(draws.count, 10);
  // Every update brings new objects, also for the sessions that did not change.
  await list({ sessions: sessions.map((s, i) => i === 3 ? { ...s, subagent: { ...s.subagent, state: waiting } } : { ...s, subagent: { ...s.subagent } }) });
  assert.equal(draws.count, 11);
});

test('NFR1.3 a new onOpen or a new array of the same messages draws no row again', async t => {
  const { list, draws, ui, row } = await setup(t);
  const sessions = [of('a', waiting), of('b', running)];
  const messages = [asks('a')];
  const opened = [];
  await list({ sessions, messages, onOpen: () => opened.push('old') });
  const before = draws.count;
  await list({ onOpen: id => opened.push(`new ${id}`) });
  await list({ messages: [...messages] });
  await list({ messages: [{ ...messages[0] }] });
  assert.equal(draws.count, before);
  await ui.click(row('b').querySelector('[data-subagent-open]'));
  assert.deepEqual(opened, ['new b'], 'the latest onOpen is the one called');
});

test('AC5.1.3 AC5.1.4 Cancel shows for RUN and WAIT with the capability, and for nothing else', async t => {
  const { list, find } = await setup(t);
  const sessions = Object.entries(states).map(([name, state]) => of(`c-${name}`, state));
  await list({ sessions: [...sessions, session('plain', running)] });
  for (const name of Object.keys(states)) assert.equal(!!find(`c-${name}`, 'Cancel'), name === 'RUN' || name === 'WAIT', name);
  assert.equal(find('plain', 'Cancel'), undefined);
});

test('AC5.1.1 AC5.1.2 Cancel sends one request, shows Cancelling… and cannot be pressed again', async t => {
  const { list, find, ui, settle } = await setup(t, { answers: { 'w1:acp:prompt:cancel': true } });
  await list({ sessions: [of('a', running)] });
  await ui.click(find('a', 'Cancel'));
  await settle();
  assert.deepEqual(ui.named('w1:acp:prompt:cancel'), [['a']]);
  assert.equal(find('a', 'Cancel'), undefined);
  const busy = find('a', 'Cancelling…');
  assert.equal(busy.disabled || busy.hasAttribute('data-disabled'), true);
  await ui.click(busy);
  assert.equal(ui.named('w1:acp:prompt:cancel').length, 1);
});

test('AC5.4.2 Cancelling… ends when the work is done, and the row has no Cancel', async t => {
  const { list, find, ui, settle, row } = await setup(t);
  const a = of('a', running);
  await list({ sessions: [a] });
  await ui.click(find('a', 'Cancel'));
  await settle();
  assert.ok(find('a', 'Cancelling…'));
  await list({ sessions: [{ ...a, subagent: { ...a.subagent, state: idle('end_turn') } }] });
  assert.equal(find('a', 'Cancelling…'), undefined);
  assert.equal(find('a', 'Cancel'), undefined);
  assert.doesNotMatch(row('a').textContent, /DONE/);
  assert.equal(row('a').querySelector('[data-subagent-open]').getAttribute('aria-label'), 'DONE Name a, Done');
});

test('AC5.1.2 NFR2.7 Cancelling… ends after ten seconds and Cancel can be chosen again', async t => {
  const { list, find, ui, settle } = await setup(t);
  await list({ sessions: [of('a', running)] });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    await ui.click(find('a', 'Cancel'));
    await settle();
    assert.ok(find('a', 'Cancelling…'));
    await ui.act(() => t.mock.timers.tick(9999));
    assert.ok(find('a', 'Cancelling…'));
    await ui.act(() => t.mock.timers.tick(1));
    assert.ok(find('a', 'Cancel'));
    assert.equal(find('a', 'Cancelling…'), undefined);
  } finally { t.mock.timers.reset(); }
});

for (const [name, answer, note] of [['false', false, 'Cancel is not available'], ['undefined', undefined, 'Request failed'], ['an exception', new Error('x'), 'Request failed']]) {
  test(`AC5.4.1 when Cancel answers ${name}, the row says ${note} and Cancel can be chosen again`, async t => {
    const { list, find, ui, settle, notes } = await setup(t, { answers: { 'w1:acp:prompt:cancel': answer } });
    await list({ sessions: [of('a', running)] });
    await ui.click(find('a', 'Cancel'));
    await settle();
    assert.deepEqual(notes('a'), [note]);
    assert.ok(find('a', 'Cancel'));
    assert.equal(find('a', 'Cancelling…'), undefined);
  });
}

test('AC5.4.1 NFR2.4 the failure line is a polite status and not an alert, and it goes when the state changes', async t => {
  const { list, find, ui, settle, row } = await setup(t, { answers: { 'w1:acp:prompt:cancel': false } });
  const a = of('a', running);
  await list({ sessions: [a] });
  await ui.click(find('a', 'Cancel'));
  await settle();
  const status = row('a').querySelector('[role=status]');
  assert.equal(status.getAttribute('aria-live'), 'polite');
  assert.equal(row('a').querySelector('[role=alert]'), null);
  await list({ sessions: [{ ...a, subagent: { ...a.subagent, state: waiting } }] });
  assert.deepEqual([...row('a').querySelectorAll('[role=status]')].map(item => item.textContent).filter(Boolean), []);
});

test('AC5.3.1 Allow sends the first allow_once option of the request of that row', async t => {
  const { list, find, ui, settle } = await setup(t);
  const options = [{ optionId: 'no', kind: 'reject_once', name: 'No' }, { optionId: 'always', kind: 'allow_always', name: 'Always' }, { optionId: 'once', kind: 'allow_once', name: 'Once' }];
  await list({ sessions: [of('a', waiting), of('b', waiting)], messages: [asks('a', 'perm_a', 'Run ls', options), asks('b', 'perm_b', 'Other')] });
  assert.equal(find('a', 'Allow').getAttribute('aria-label'), 'Allow: Run ls');
  await ui.click(find('a', 'Allow'));
  await settle();
  assert.deepEqual(ui.named('w1:acp:permission:reply'), [['perm_a', 'once']]);
  assert.ok(find('a', 'Cancel') === undefined || find('a', 'Cancel').textContent === 'Cancel');
});

test('AC5.3.1 the waiting text is shown in full, from the title of the request', async t => {
  const { list, row } = await setup(t);
  const title = 'Run a very long command '.repeat(20).trim();
  await list({ sessions: [of('a', waiting), of('b', waiting), of('c', waiting)], messages: [asks('a', 'perm_a', title), questions('b', 'elicit_b', 'Which branch?')] });
  assert.ok(row('a').textContent.includes(title));
  assert.ok(row('b').textContent.includes('Which branch?'));
  assert.ok(row('c').textContent.includes('Waiting for a response'));
});

test('AC5.3.1 without a permission request, Allow and Reply are not shown, and Cancel stays', async t => {
  const { list, find } = await setup(t);
  await list({ sessions: [of('a', waiting)], messages: [] });
  assert.equal(find('a', 'Allow'), undefined);
  assert.equal(find('a', 'Reply'), undefined);
  assert.ok(find('a', 'Cancel'));
});

test('AC5.3.1 a permission request without an allowing option has no Allow, and Cancel stays', async t => {
  const { list, find } = await setup(t);
  await list({ sessions: [of('a', waiting)], messages: [asks('a', 'perm_a', 'Run', [{ optionId: 'no', kind: 'reject_once', name: 'No' }])] });
  assert.equal(find('a', 'Allow'), undefined);
  assert.ok(find('a', 'Cancel'));
});

test('AC5.4.1 when Allow answers false, the row says Request is no longer pending, and Allow can be chosen again', async t => {
  const { list, find, ui, settle, notes } = await setup(t, { answers: { 'w1:acp:permission:reply': false } });
  await list({ sessions: [of('a', waiting)], messages: [asks('a')] });
  await ui.click(find('a', 'Allow'));
  await settle();
  assert.deepEqual(notes('a'), ['Request is no longer pending']);
  assert.ok(find('a', 'Allow'));
});

test('AC5.4.1 when Allow throws, the row says Request failed', async t => {
  const { list, find, ui, settle, notes } = await setup(t, { answers: { 'w1:acp:permission:reply': new Error('x') } });
  await list({ sessions: [of('a', waiting)], messages: [asks('a')] });
  await ui.click(find('a', 'Allow'));
  await settle();
  assert.deepEqual(notes('a'), ['Request failed']);
});

test('AC5.3.1 NFR2.7 after Allow was accepted, the row waits for the request to go, and then asks again for the next', async t => {
  const { list, find, ui, settle } = await setup(t);
  const a = of('a', waiting);
  await list({ sessions: [a], messages: [asks('a', 'perm_1')] });
  await ui.click(find('a', 'Allow'));
  await settle();
  assert.equal(find('a', 'Allow').disabled, true);
  await ui.click(find('a', 'Allow'));
  assert.equal(ui.named('w1:acp:permission:reply').length, 1, 'one request for one press');
  await list({ messages: [asks('a', 'perm_2', 'Second')] });
  assert.equal(find('a', 'Allow').disabled, false, 'a new request can be answered');
  await ui.click(find('a', 'Allow'));
  assert.deepEqual(ui.named('w1:acp:permission:reply').map(([id]) => id), ['perm_1', 'perm_2']);
});

test('AC5.5.1 Reply opens the form of the question, and the answer goes to elicitationReply', async t => {
  const { list, find, ui, settle, dialogs } = await setup(t);
  await list({ sessions: [of('a', waiting)], messages: [questions('a', 'elicit_1', 'Which one?')] });
  assert.equal(dialogs().length, 0);
  await ui.click(find('a', 'Reply'));
  assert.equal(dialogs().length, 1);
  assert.match(dialogs()[0].textContent, /Which one\?/);
  await ui.click(dialogs()[0].querySelector('button[title=Decline]'));
  await settle();
  assert.deepEqual(ui.named('w1:acp:elicitation:reply'), [['elicit_1', 'decline', undefined]]);
  assert.equal(dialogs().length, 0);
});

test('AC5.5.2 when the answer to the question did not arrive, the row says Request is no longer pending', async t => {
  const { list, find, ui, settle, dialogs, notes } = await setup(t, { answers: { 'w1:acp:elicitation:reply': false } });
  await list({ sessions: [of('a', waiting)], messages: [questions('a')] });
  await ui.click(find('a', 'Reply'));
  await ui.click(dialogs()[0].querySelector('button[title=Decline]'));
  await settle();
  assert.deepEqual(notes('a'), ['Request is no longer pending']);
  assert.ok(find('a', 'Reply'), 'the question is still there, so Reply can be chosen again');
});

test('AC5.5.2 an answer that threw or gave nothing says Request failed; one that arrived says nothing', async t => {
  const { list, find, ui, settle, dialogs, notes } = await setup(t, { answers: { 'w1:acp:elicitation:reply': undefined } });
  await list({ sessions: [of('a', waiting)], messages: [questions('a')] });
  await ui.click(find('a', 'Reply'));
  await ui.click(dialogs()[0].querySelector('button[title=Decline]'));
  await settle();
  assert.deepEqual(notes('a'), ['Request failed']);
});

test('AC5.5.2 an answer that arrived, and a form that was only closed, say nothing', async t => {
  const answers = { 'w1:acp:elicitation:reply': true };
  const { list, find, ui, settle, dialogs, notes } = await setup(t, { answers });
  await list({ sessions: [of('a', waiting)], messages: [questions('a')] });
  await ui.click(find('a', 'Reply'));
  await ui.click(dialogs()[0].querySelector('button[title=Decline]'));
  await settle();
  assert.deepEqual(notes('a'), []);
  answers['w1:acp:elicitation:reply'] = false;
  await ui.click(find('a', 'Reply'));
  await ui.click(dialogs()[0].querySelector('.mantine-Modal-close'));
  await settle();
  assert.deepEqual(notes('a'), [], 'closing the form is not a failure');
});

test('AC5.2.1 AC5.2.2 AC7.1.3 no row has a Retry button, in any state', async t => {
  const { list, ui } = await setup(t);
  await list({ sessions: Object.entries(states).map(([name, state]) => of(`c-${name}`, state)), messages: [asks('c-WAIT')] });
  assert.doesNotMatch(ui.container.textContent, /Retry/i);
});

test('AC2.3.1 AC6.1.3 the button of the strip is a chip like the plans, with the finished and the total count only, and opens and closes', async t => {
  const { ui, view, h } = await setup(t);
  const { uiIcons } = ui.load('shared/renderer/icons');
  const toggled = [];
  const render = (sessions, open = false) => ui.render(h(view.SubagentStripButton, { sessions, 'aria-expanded': open, title: 'Subagents', variant: 'default', onClick: () => toggled.push(1) }));
  const many = [of('a', running), of('b', running), of('c', waiting), of('d', idle('error')), of('e', idle('cancelled')), of('f', idle('end_turn')), of('g', { state: 'unknown' })];
  await render(many);
  const button = () => ui.container.querySelector('button');
  assert.equal(button().getAttribute('aria-label'), 'Subagents, 3 of 7 finished');
  assert.equal(button().getAttribute('title'), 'Subagents');
  assert.equal(button().getAttribute('aria-expanded'), 'false');
  assert.ok(button().className.includes('subagent-strip') && button().className.includes('mantine-Button-root'));
  assert.equal(button().textContent, `${uiIcons.agent}3/7`, 'the states are told by the list, not here');
  assert.equal(button().querySelector('.mantine-Loader-root, .subagent-icon'), null);
  await ui.click(button());
  assert.equal(toggled.length, 1);
  await render(many, true);
  assert.equal(button().getAttribute('aria-expanded'), 'true');
  await render([of('a', idle('end_turn')), of('b', idle('end_turn'))]);
  assert.equal(button().getAttribute('aria-label'), 'Subagents, 2 of 2 finished');
  assert.equal(button().textContent, `${uiIcons.agent}2/2`);
});

test('AC4.2.1 the breadcrumb goes back, names the subagent, and shows the reason of a failure', async t => {
  const { ui, view, h } = await setup(t);
  const back = [];
  await ui.render(h(view.SubagentBreadcrumb, { name: 'Worker', onBack: () => back.push(1) }));
  const button = ui.container.querySelector('button');
  // Only < goes back; the English name is for readers of the screen.
  assert.equal(button.textContent, '<');
  assert.equal(button.getAttribute('aria-label'), 'Back to parent conversation');
  assert.doesNotMatch(ui.container.textContent, /Parent conversation|›/);
  assert.equal(ui.container.querySelector('[aria-current=page]').textContent.includes('Worker'), true);
  assert.doesNotMatch(ui.container.textContent, /Out of tokens/);
  await ui.click(button);
  assert.deepEqual(back, [1]);
  await ui.render(h(view.SubagentBreadcrumb, { name: 'Worker', reason: 'Out of tokens', onBack() {} }));
  assert.match(ui.container.textContent, /Out of tokens/);
});

test('AC1.1.1 the nested message of a subagent keeps its look: Cancel work, Cancelled, Failed, children and icon', async t => {
  const { ui, view, h, settle } = await setup(t);
  const show = (state, extra) => ui.render(h(view.SubagentMessageComponent, { session: of('c', state, { subagent: { description: 'Does things', capabilities: { cancel: {} } }, ...extra }), open: true, icon: h('i', { id: 'icon' }, 'I') },
    h('p', { id: 'child' }, 'child conversation')));
  await show(running);
  assert.ok(ui.container.querySelector('#icon') === null, 'a running subagent has a spinner instead of the icon');
  assert.match(ui.container.textContent, /Does things/);
  assert.ok(ui.container.querySelector('#child'));
  const cancel = [...ui.container.querySelectorAll('button')].find(button => button.textContent === 'Cancel work');
  await ui.click(cancel);
  await settle();
  assert.deepEqual(ui.named('w1:acp:prompt:cancel'), [['c']]);
  await show(idle('cancelled'));
  assert.match(ui.container.textContent, /Cancelled/);
  assert.ok(ui.container.querySelector('#icon'));
  assert.equal([...ui.container.querySelectorAll('button')].some(button => button.textContent === 'Cancel work'), false);
  await show(idle('error'));
  assert.match(ui.container.textContent, /Failed/);
  await show(waiting);
  assert.ok([...ui.container.querySelectorAll('button')].some(button => button.textContent === 'Cancel work'));
  await show(idle('end_turn'));
  assert.doesNotMatch(ui.container.textContent, /Cancelled|Failed/);
});

test('AC1.1.1 AC5.1.4 the nested message of a subagent that cannot be cancelled has no Cancel work', async t => {
  const { ui, view, h } = await setup(t);
  await ui.render(h(view.SubagentMessageComponent, { session: session('c', running), open: true, icon: null }, null));
  assert.equal([...ui.container.querySelectorAll('button')].some(button => button.textContent === 'Cancel work'), false);
});

