const assert = require('node:assert/strict');
const { test } = require('node:test');
const { project } = require('./fixtures/load.cjs');

const status = project()('acp/renderer/status');
const { subagentStatus, countSubagents, sortSubagents, allSubagentsDone, childWork } = status;

const child = (state, id = 'c') => ({ id, subagent: { sessionId: id, parentId: 'p', ...(state === undefined ? {} : { state }) } });
const idle = stopReason => child({ state: 'idle', stopReason });
const run = id => child({ state: 'running' }, id);
const wait = id => child({ state: 'requires_action' }, id);
const fail = id => idle('error');
const done = id => idle('end_turn');
const stopped = id => idle('cancelled');
const na = id => child({ state: 'unknown' }, id);
const named = (session, id) => ({ ...session, id });

test('BR1.1 running is RUN and requires_action is WAIT', () => {
  assert.equal(subagentStatus(run()), 'RUN');
  assert.equal(subagentStatus(wait()), 'WAIT');
});

test('BR1.2 idle with error is FAIL', () => {
  assert.equal(subagentStatus(idle('error')), 'FAIL');
});

test('BR1.2 idle with cancelled is DONE_STOPPED', () => {
  assert.equal(subagentStatus(idle('cancelled')), 'DONE_STOPPED');
});

test('BR1.2 idle with end_turn, max_tokens, max_turn_requests, refusal or an unknown string is DONE', () => {
  for (const reason of ['end_turn', 'max_tokens', 'max_turn_requests', 'refusal', 'other']) {
    assert.equal(subagentStatus(idle(reason)), 'DONE', reason);
  }
});

test('BR1.3 an unreported, null, unknown or unrecognised state is NA', () => {
  assert.equal(subagentStatus(child(undefined)), 'NA');
  assert.equal(subagentStatus(child(null)), 'NA');
  assert.equal(subagentStatus(child({ state: 'unknown' })), 'NA');
  assert.equal(subagentStatus(child({ state: 'other' })), 'NA');
  assert.equal(subagentStatus(child(7)), 'NA');
  assert.equal(subagentStatus(child('running')), 'NA');
});

test('BR1.3 idle without a string stopReason is NA', () => {
  assert.equal(subagentStatus(idle(undefined)), 'NA');
  assert.equal(subagentStatus(idle(null)), 'NA');
  assert.equal(subagentStatus(idle(3)), 'NA');
});

test('BR1.9 a session or subagent that is not an object is not a subagent', () => {
  for (const value of [undefined, null, 0, 'x', true, {}, { subagent: null }, { subagent: 0 }, { subagent: 'x' }]) {
    assert.equal(subagentStatus(value), undefined);
  }
});

test('BR1.4 counts: the six counts sum to total and done excludes stopped', () => {
  const sessions = [run(), run(), wait(), fail(), done(), done(), done(), stopped(), na(), child(null)];
  const counts = countSubagents(sessions);
  assert.deepEqual(counts, { run: 2, wait: 1, fail: 1, done: 3, stopped: 1, unknown: 2, total: 10 });
  assert.equal(counts.run + counts.wait + counts.fail + counts.done + counts.stopped + counts.unknown, counts.total);
});

test('BR1.4 and BR1.9 counts of zero and one session, parents and bad elements skipped', () => {
  const zero = { run: 0, wait: 0, fail: 0, done: 0, stopped: 0, unknown: 0, total: 0 };
  assert.deepEqual(countSubagents([]), zero);
  assert.deepEqual(countSubagents({ not: 'array' }), zero);
  assert.deepEqual(countSubagents(undefined), zero);
  assert.deepEqual(countSubagents([{ id: 'parent' }, null, 3, 'x', { subagent: null }]), zero);
  assert.deepEqual(countSubagents([run()]), { ...zero, run: 1, total: 1 });
});

test('BR1.5 sort: fewer than 5 keep the original order', () => {
  const sessions = [done('a'), wait('b'), fail('c'), run('d')].map((s, i) => named(s, 'abcd'[i]));
  assert.deepEqual(sortSubagents(sessions).map(s => s.id), ['a', 'b', 'c', 'd']);
});

test('BR1.5 sort: 5 or more put WAIT and FAIL first, stably, the rest in original order', () => {
  const sessions = [done(), run(), wait(), stopped(), fail(), na(), wait()].map((s, i) => named(s, `s${i}`));
  assert.deepEqual(sortSubagents(sessions).map(s => s.id), ['s2', 's4', 's6', 's0', 's1', 's3', 's5']);
});

test('BR1.5 and BR1.9 sort: bad input yields an array without throwing', () => {
  assert.deepEqual(sortSubagents(null), []);
  assert.deepEqual(sortSubagents({}), []);
  const sorted = sortSubagents([null, done(), done(), done(), done(), wait()]);
  assert.equal(sorted.length, 5);
  assert.equal(subagentStatus(sorted[0]), 'WAIT');
});

test('BR1.6 allSubagentsDone is false for none, true only when every session is DONE', () => {
  assert.equal(allSubagentsDone([]), false);
  assert.equal(allSubagentsDone(null), false);
  assert.equal(allSubagentsDone([done(), done()]), true);
  assert.equal(allSubagentsDone([done(), fail()]), false);
  assert.equal(allSubagentsDone([done(), stopped()]), false);
  assert.equal(allSubagentsDone([done(), na()]), false);
  assert.equal(allSubagentsDone([done(), run()]), false);
  assert.equal(allSubagentsDone([done(), { id: 'parent' }]), true);
});

test('BR1.7 never throws and never mutates its input', () => {
  const sessions = Object.freeze([1, 2, 3, 4, 5, 6].map(i => Object.freeze(named(i % 2 ? wait() : done(), `s${i}`))));
  const before = JSON.stringify(sessions);
  assert.doesNotThrow(() => {
    sortSubagents(sessions); countSubagents(sessions); allSubagentsDone(sessions);
  });
  assert.equal(JSON.stringify(sessions), before);
  assert.notEqual(sortSubagents(sessions), sessions);
  for (const value of [undefined, null, 0, 'x', [], {}, [undefined]]) {
    assert.doesNotThrow(() => { subagentStatus(value); countSubagents(value); sortSubagents(value); allSubagentsDone(value); });
  }
});

test('BR1.7 pure: the same input twice gives the same value, one change does not reach others', () => {
  const sessions = [run('a'), done('b')].map((s, i) => named(s, 'ab'[i]));
  assert.deepEqual(countSubagents(sessions), countSubagents(sessions));
  assert.equal(subagentStatus(sessions[1]), subagentStatus(sessions[1]));
  const changed = [named(fail(), 'a'), sessions[1]];
  assert.equal(subagentStatus(changed[0]), 'FAIL');
  assert.equal(subagentStatus(sessions[0]), 'RUN');
  assert.equal(subagentStatus(changed[1]), 'DONE');
  assert.deepEqual(countSubagents(changed), { run: 0, wait: 0, fail: 1, done: 1, stopped: 0, unknown: 0, total: 2 });
});

test('NFR2.1 the six states are distinct strings', () => {
  const values = [subagentStatus(run()), subagentStatus(wait()), subagentStatus(fail()), subagentStatus(done()), subagentStatus(stopped()), subagentStatus(na())];
  assert.equal(new Set(values).size, 6);
  assert.ok(values.every(value => typeof value === 'string'));
});

test('BR1.8 childWork keeps its existing behaviour', () => {
  assert.equal(childWork(run()), 'running');
  assert.equal(childWork(wait()), 'waiting');
  assert.equal(childWork(idle('error')), 'failed');
  assert.equal(childWork(idle('cancelled')), 'cancelled');
  assert.equal(childWork(idle('end_turn')), undefined);
  assert.equal(childWork({ id: 'p' }), undefined);
});
