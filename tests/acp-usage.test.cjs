const assert = require('node:assert/strict');
const { test } = require('node:test');
const { screen } = require('./fixtures/screen.cjs');

// Mantine puts its style elements in the container: their text is not shown.
function shownText(container) {
  const copy = container.cloneNode(true);
  copy.querySelectorAll('style').forEach(style => style.remove());
  return copy.textContent;
}

const later = hours => new Date(Date.now() + hours * 3600e3).toISOString();
const quota = (...meters) => ({ updatedAt: new Date().toISOString(), pools: [{ poolId: 'p', meters }] });

function setup(t) {
  const ui = screen(t);
  const usage = ui.load('acp/renderer/usage');
  const h = ui.React.createElement;
  return {
    ui, usage, text: () => shownText(ui.container),
    drawer: props => ui.render(h(usage.UsageDrawerComponent, props)),
    button: props => ui.render(h(usage.UsageButtonComponent, props)),
    colors: () => [...ui.container.querySelectorAll('circle[stroke-dasharray]')].map(circle => circle.getAttribute('stroke').match(/color-(\w+)-/)[1]),
  };
}

test('hasUsage needs a usage or a pool', t => {
  const { usage: { hasUsage } } = setup(t);
  assert.equal(hasUsage(), false);
  assert.equal(hasUsage(undefined, { pools: [] }), false);
  assert.equal(hasUsage(undefined, quota()), true);
  assert.equal(hasUsage({ used: 0, size: 0 }), true);
});

test('quotaResetLabel tells only a reset that is still to come', t => {
  const { usage: { quotaResetLabel } } = setup(t);
  assert.match(quotaResetLabel(later(1)), /^Resets .*\d/);
  assert.ok(quotaResetLabel(later(72)).length > quotaResetLabel(later(1)).length, 'a later day is named');
  for (const value of [later(-1), undefined, null, '', 'not a time']) assert.ok(!quotaResetLabel(value), String(value));
});

test('the button shows the busiest meter and the context, in colors that follow how full they are', async t => {
  const { button, colors, text } = setup(t);
  await button({});
  assert.equal(text(), 'Usage');
  assert.deepEqual(colors(), []);
  await button({ usage: { used: 10, size: 100 }, quota: quota({ meterId: 'a', usedPercent: 20 }, { meterId: 'b', usedPercent: 90 }, { meterId: 'c' }) });
  assert.deepEqual(colors(), ['yellow', 'green']);
  assert.equal(text(), '', 'no reset is known');
  await button({ usage: { used: 70, size: 100 }, quota: quota({ meterId: 'a', usedPercent: 100, resetsAt: later(1) }) });
  assert.deepEqual(colors(), ['red', 'yellow']);
  assert.match(text(), /\d/);
  await button({ usage: { used: 90, size: 100 }, quota: quota({ meterId: 'a', usedPercent: 5, status: 'exceeded', resetsAt: later(-1) }) });
  assert.deepEqual(colors(), ['red', 'red']);
  assert.equal(text(), '', 'a reset in the past is not shown');
  await button({ usage: { used: 5, size: 0 } });
  assert.deepEqual(colors(), ['green'], 'an unknown size counts as empty');
});

test('the drawer shows the context and the cost of the session', async t => {
  const { drawer, text } = setup(t);
  await drawer({ usage: { used: 1000, size: 4000, cost: { amount: 1.5, currency: 'USD' } } });
  assert.match(text(), /Context25%/);
  assert.ok(text().includes(`${(1000).toLocaleString()} / ${(4000).toLocaleString()} tokens`));
  assert.match(text(), /Cost\$1\.50/);
  assert.doesNotMatch(text(), /Limits/);
  await drawer({ usage: { used: 0, size: 0, cost: { amount: 3, currency: 'EUR' } } });
  assert.match(text(), /Context0%/);
  assert.match(text(), /Cost3 EUR/);
});

test('the drawer shows each meter by what it knows: percent, the rest, the used amount or nothing', async t => {
  const { drawer, text } = setup(t);
  await drawer({ quota: quota(
    { meterId: 'percent', label: 'Weekly', usedPercent: 40.4, used: 4, limit: 10, unit: 'USD', resetsAt: later(48) },
    { meterId: 'rest', remaining: 7, unit: 'requests' }, { meterId: 'used', used: 3 }, { meterId: 'empty' },
  ) });
  assert.match(text(), /Weekly40%\$4\.00 \/ \$10\.00 · Resets /);
  assert.match(text(), /rest7 requests left/);
  assert.match(text(), /used3empty–/);
  assert.doesNotMatch(text(), /Session/);
});

test('the drawer names the pools and marks the ones that cannot be used', async t => {
  const { drawer, text } = setup(t);
  const pool = fields => ({ poolId: 'id', meters: [], ...fields });
  await drawer({ quota: { updatedAt: new Date().toISOString(), pools: [
    pool({ poolId: 'a', label: 'Team', state: 'exhausted', description: 'Shared' }), pool({ poolId: 'b', state: 'unavailable' }), pool({ poolId: 'c', state: 'available' }),
  ] } });
  assert.match(text(), /TeamexhaustedSharedbunavailablec$/);
  await drawer({ quota: { updatedAt: new Date().toISOString(), pools: [] } });
  assert.match(text(), /No quota data yet/);
});
