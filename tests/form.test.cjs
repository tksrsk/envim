const assert = require('node:assert/strict');
const { test } = require('node:test');
const { screen } = require('./fixtures/screen.cjs');

const blank = 'Please fill out this field.';
const send = { action: 'send', name: 'Send', color: 'green', font: 's', submit: true };

async function setup(t) {
  const ui = screen(t);
  const { appEvents } = ui.load('shared/common/events');
  const { WorkspaceEmit } = ui.load('shared/renderer/emit');
  const { FormHostComponent } = ui.load('shared/renderer/form');
  const emit = new WorkspaceEmit('w1');
  const replies = [];
  emit.on(appEvents.local.debugFilterReply, (...args) => replies.push(args));
  await ui.render(ui.React.createElement(FormHostComponent, { active: true, emit }));

  const request = fields => ({
    title: 'Note', schema: { type: 'object', properties: { text: { type: 'string', title: 'Text', format: 'multiline' } }, required: ['text'] },
    actions: [send], reply: { event: appEvents.local.debugFilterReply, via: 'share' }, ...fields,
  });
  const dialogs = () => [...ui.window.document.querySelectorAll('[role=dialog]')];
  return {
    ui, replies, request, dialogs,
    open: fields => ui.act(() => emit.share(appEvents.local.workspaceFormRequested, request(fields))),
    field: () => dialogs()[0].querySelector('textarea'),
    button: (name = 'Send') => dialogs()[0].querySelector(`button[title="${name}"]`),
    press: (options, element = dialogs()[0].querySelector('textarea')) => ui.key(element, 'keydown', { key: 'Enter', ...options }),
  };
}

test('a multiline field answers the button with the text as it was written', async t => {
  const { ui, replies, open, field, button, dialogs } = await setup(t);
  await open();
  assert.equal(dialogs()[0].querySelector('label').getAttribute('for'), field().id);
  await ui.type(field(), ' first\n\nsecond ');
  await ui.click(button());
  assert.deepEqual(replies, [['send', { text: ' first\n\nsecond ' }]]);
  assert.equal(dialogs().length, 0);
});

test('Ctrl+Enter and Cmd+Enter submit a multiline field, Enter alone does not', async t => {
  const { ui, replies, open, field, press, dialogs } = await setup(t);
  for (const modifier of ['ctrlKey', 'metaKey']) {
    replies.length = 0;
    await open();
    await ui.type(field(), 'text');
    await press({});
    await press({ shiftKey: true });
    await ui.key(field(), 'keydown', { key: 'a', [modifier]: true });
    assert.deepEqual(replies, []);
    await press({ [modifier]: true });
    assert.deepEqual(replies, [['send', { text: 'text' }]]);
    assert.equal(dialogs().length, 0);
  }
});

test('Ctrl+Enter does not submit while the input method is composing', async t => {
  const { ui, replies, open, field, press, dialogs } = await setup(t);
  await open();
  await ui.type(field(), 'text');
  await press({ ctrlKey: true, isComposing: true });
  assert.deepEqual(replies, []);
  assert.equal(dialogs().length, 1);
  await press({ ctrlKey: true });
  assert.equal(replies.length, 1);
});

test('a required multiline field refuses an empty and a blank text alike', async t => {
  const { ui, replies, open, field, button, press, dialogs } = await setup(t);
  await open();
  for (const value of ['', '   ', ' \n\t\n ']) {
    await ui.type(field(), value);
    assert.equal(field().validationMessage, blank);
    await ui.click(button());
    await press({ ctrlKey: true });
    assert.deepEqual(replies, []);
    assert.equal(dialogs().length, 1);
  }
  await ui.type(field(), 'text');
  assert.equal(field().validationMessage, '');
  await ui.click(button());
  assert.deepEqual(replies, [['send', { text: 'text' }]]);

  await open({ schema: { type: 'object', properties: { text: { type: 'string', title: 'Text', format: 'multiline' } } } });
  await ui.click(button());
  assert.deepEqual(replies.at(-1), ['send', {}]);
});

test('a disabled action answers neither a click nor Ctrl+Enter', async t => {
  const { ui, replies, open, field, button, press, dialogs } = await setup(t);
  await open({ actions: [{ ...send, disabled: true }, { action: 'other', name: 'Other', color: 'red', font: 'o', disabled: true }] });
  await ui.type(field(), 'text');
  assert.ok(button().disabled && button('Other').disabled);
  await ui.click(button());
  await ui.click(button('Other'));
  await press({ ctrlKey: true });
  await press({ metaKey: true });
  assert.deepEqual(replies, []);
  assert.equal(dialogs().length, 1);
});

test('a request with the id of the open form changes it and keeps what was entered', async t => {
  const { ui, replies, open, field, button, press, dialogs } = await setup(t);
  await open({ id: 'note', actions: [{ ...send, disabled: true }] });
  const input = field();
  input.focus();
  await ui.type(input, 'written');
  input.setSelectionRange(2, 4);
  await open({ id: 'note' });
  assert.equal(dialogs().length, 1);
  assert.equal(field(), input, 'the field is still the same element');
  assert.deepEqual([input.value, input.selectionStart, input.selectionEnd], ['written', 2, 4]);
  assert.equal(ui.window.document.activeElement, input);
  assert.equal(button().disabled, false);
  assert.deepEqual(replies, []);
  await press({ ctrlKey: true });
  assert.deepEqual(replies, [['send', { text: 'written' }]]);
  assert.equal(dialogs().length, 0);
});

test('a waiting form is replaced in its place, without adding another one', async t => {
  const { ui, replies, open, button, dialogs } = await setup(t);
  const actions = action => [{ ...send, action, submit: undefined }];
  await open({ title: 'First', actions: actions('first') });
  await open({ id: 'note', title: 'Second', actions: actions('second') });
  await open({ title: 'Third', actions: actions('third') });
  await open({ id: 'note', title: 'Changed', actions: actions('changed') });
  const titles = [];
  while (dialogs().length) {
    titles.push(dialogs()[0].querySelector('h2').textContent);
    await ui.click(button());
  }
  assert.deepEqual(titles, ['First', 'Changed', 'Third']);
  assert.deepEqual(replies, [['first', undefined], ['changed', undefined], ['third', undefined]]);
});

test('forms without an id wait in line, and their fields stay single lines', async t => {
  const { ui, replies, open, button, press, dialogs } = await setup(t);
  const schema = { type: 'object', properties: { text: { type: 'string', title: 'Text' } }, required: ['text'] };
  await open({ schema });
  await open({ schema });
  for (const value of ['one', ' ']) {
    const input = dialogs()[0].querySelector('input');
    assert.equal(dialogs()[0].querySelector('textarea'), null);
    assert.equal(input.value, '');
    assert.equal(button().disabled, false);
    await ui.type(input, value);
    await press({ ctrlKey: true }, input);
    assert.equal(dialogs().length, 1);
    await ui.click(button());
  }
  assert.deepEqual(replies, [['send', { text: 'one' }], ['send', { text: ' ' }]]);
  assert.equal(dialogs().length, 0);
});

// The form answers with a request. What the request answered goes to `onReplied`, and the form does not wait for it.
async function setupReplied(t, answer) {
  const ui = screen(t, { answer });
  const { appEvents, acpEvents } = ui.load('shared/common/events');
  const { WorkspaceEmit } = ui.load('shared/renderer/emit');
  const { FormHostComponent } = ui.load('shared/renderer/form');
  const emit = new WorkspaceEmit('w1');
  await ui.render(ui.React.createElement(FormHostComponent, { active: true, emit }));

  const replied = [];
  const dialogs = () => [...ui.window.document.querySelectorAll('[role=dialog]')];
  const settle = () => ui.act(async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); });
  return {
    ui, replied, dialogs, settle, emit, appEvents,
    open: fields => ui.act(() => emit.share(appEvents.local.workspaceFormRequested, {
      title: 'Elicitation', message: 'Which?', actions: [
        { action: 'accept', name: 'Accept', color: 'green', font: 'a', submit: true },
        { action: 'decline', name: 'Decline', color: 'red', font: 'd' },
      ],
      reply: { event: acpEvents.request.elicitationReply, via: 'send', args: ['elicit_1'] },
      onReplied: (...args) => replied.push(args), ...fields,
    })),
    button: name => dialogs()[0].querySelector(`button[title="${name}"]`),
  };
}

test('AC5.5.1 onReplied gets the result of the answer and its action, and the form closes without waiting for it', async t => {
  let finish;
  const h = await setupReplied(t, () => new Promise(resolve => { finish = resolve; }));
  await h.open();
  await h.ui.click(h.button('Decline'));
  assert.deepEqual(h.ui.named('w1:acp:elicitation:reply'), [['elicit_1', 'decline', undefined]]);
  assert.equal(h.dialogs().length, 0);
  assert.deepEqual(h.replied, []);
  finish(true);
  await h.settle();
  assert.deepEqual(h.replied, [[true, 'decline']]);
});

for (const [name, result] of [['false', false], ['undefined', undefined]]) {
  test(`AC5.5.2 onReplied gets ${name} when the answer is ${name}`, async t => {
    const h = await setupReplied(t, () => result);
    await h.open();
    await h.ui.click(h.button('Accept'));
    await h.settle();
    assert.deepEqual(h.replied, [[result, 'accept']]);
  });
}

test('AC5.5.2 onReplied gets undefined when the request throws', async t => {
  const h = await setupReplied(t, () => { throw new Error('refused'); });
  await h.open();
  await h.ui.click(h.button('Decline'));
  await h.settle();
  assert.deepEqual(h.replied, [[undefined, 'decline']]);
});

test('AC5.5.2 closing the form gives onReplied no action', async t => {
  const h = await setupReplied(t, () => false);
  await h.open();
  await h.ui.click(h.dialogs()[0].querySelector('.mantine-Modal-close'));
  await h.settle();
  assert.deepEqual(h.replied, [[false, undefined]]);
  assert.equal(h.dialogs().length, 0);
});

test('AC5.5.1 a form without onReplied works as before, and the next form in line opens', async t => {
  const h = await setupReplied(t, () => true);
  await h.open({ onReplied: undefined });
  await h.open();
  await h.ui.click(h.button('Decline'));
  assert.equal(h.dialogs().length, 1);
  assert.deepEqual(h.replied, []);
  await h.ui.click(h.button('Decline'));
  await h.settle();
  assert.deepEqual(h.replied, [[true, 'decline']]);
  assert.equal(h.ui.named('w1:acp:elicitation:reply').length, 2);
});

test('a form answered by a shared event gives onReplied undefined', async t => {
  const { ui, replies, open, button } = await setup(t);
  const replied = [];
  await open({ schema: undefined, onReplied: (...args) => replied.push(args), actions: [{ action: 'ok', name: 'Ok', color: 'green', font: 'o' }] });
  await ui.click(button('Ok'));
  assert.deepEqual(replies, [['ok', undefined]]);
  await ui.act(async () => { await new Promise(resolve => setImmediate(resolve)); });
  assert.deepEqual(replied, [[undefined, 'ok']]);
});

// A form with one field of each kind, and the inputs of its dialog by their label.
async function setupFields(t, properties, fields = {}) {
  const h = await setup(t);
  await h.open({ schema: { type: 'object', properties, required: fields.required }, values: fields.values });
  const dialog = () => h.dialogs()[0];
  return {
    ...h, dialog,
    input: text => { const label = [...dialog().querySelectorAll('label')].find(label => label.textContent.replace(' *', '') === text); return label && h.ui.window.document.getElementById(label.getAttribute('for')); },
    press: text => h.ui.click([...dialog().querySelectorAll('button')].find(button => button.textContent.includes(text))),
    answer: async () => { await h.ui.click(h.button()); return h.replies.at(-1)?.[1]; },
  };
}

test('a form gives back the defaults, and leaves out an empty field that is not required', async t => {
  const h = await setupFields(t, {
    name: { type: 'string', title: 'Name', default: 'first' }, note: { type: 'string', title: 'Note' }, count: { type: 'integer', title: 'Count' },
    on: { type: 'boolean', title: 'On' }, kind: { const: 'fixed' }, secret: { type: 'string', title: 'Secret', format: 'password' },
  });
  assert.equal(h.input('Secret').type, 'password');
  assert.equal([...h.dialog().querySelectorAll('label')].some(label => label.textContent === 'kind'), false, 'a constant is not asked');
  assert.deepEqual(await h.answer(), { name: 'first', on: false, kind: 'fixed' });
});

test('a form gives back what was entered, as the type of the field, and keeps the values it does not know', async t => {
  const h = await setupFields(t, { name: { type: 'string', title: 'Name' }, count: { type: 'integer', title: 'Count' }, on: { type: 'boolean', title: 'On' } }, { values: { name: 'old', extra: 1 } });
  assert.equal(h.input('Name').value, 'old');
  await h.ui.type(h.input('Name'), 'new');
  await h.ui.type(h.input('Count'), '12');
  await h.ui.click(h.input('On'));
  assert.deepEqual(await h.answer(), { extra: 1, name: 'new', count: 12, on: true });
});

test('one of several options is chosen, and a field that is not required can be left open', async t => {
  const h = await setupFields(t, { size: { type: 'string', title: 'Size', enum: ['small', 'large'], description: 'How big' } });
  assert.match(h.dialog().textContent, /SizeHow bigNot selectsmalllarge/);
  await h.ui.click(h.input('large'));
  assert.equal(h.input('large').checked, true);
  await h.ui.click(h.input('Not select'));
  assert.deepEqual(await h.answer(), {});
});

test('several options are chosen and taken back', async t => {
  const h = await setupFields(t, { tags: { type: 'array', title: 'Tags', items: { anyOf: [{ const: 'a', title: 'First' }, { const: 'b', title: 'Second' }] } } });
  await h.ui.click(h.input('First'));
  await h.ui.click(h.input('Second'));
  await h.ui.click(h.input('First'));
  assert.deepEqual(await h.answer(), { tags: ['b'] });
});

test('rows are added to a list, filled and removed', async t => {
  const h = await setupFields(t, { args: { type: 'array', title: 'Arguments', description: 'In order', items: { type: 'string', title: 'Argument' } } });
  assert.match(h.dialog().textContent, /ArgumentsIn order/);
  const rows = () => [...h.dialog().querySelectorAll('input[placeholder=Argument]')];
  for (const value of ['one', 'two']) {
    await h.press('Add');
    await h.ui.type(rows().at(-1), value);
  }
  await h.ui.click(h.dialog().querySelector('button[title=Remove]'));
  assert.deepEqual(rows().map(row => row.value), ['two']);
  assert.deepEqual(await h.answer(), { args: ['two'] });
});

test('names with values are edited as pairs', async t => {
  const h = await setupFields(t, { env: { type: 'object', title: 'Environment', additionalProperties: { type: 'string', title: 'Value' } } }, { values: { env: { A: '1' } } });
  const inputs = () => [...h.dialog().querySelectorAll('form input')];
  assert.deepEqual(inputs().map(input => input.value), ['A', '1']);
  await h.press('Add');
  await h.ui.type(inputs()[2], 'B');
  await h.ui.type(inputs()[3], '2');
  await h.ui.type(inputs()[1], '3');
  assert.deepEqual(await h.answer(), { env: { A: '3', B: '2' } });
});

test('a group inside a form has its title and its own fields', async t => {
  const h = await setupFields(t, { server: { type: 'object', title: 'Server', properties: { host: { type: 'string', title: 'Host' }, port: { type: 'number', title: 'Port' } }, required: ['host'] } }, { required: ['server'] });
  assert.match(h.dialog().textContent, /ServerHost \*Port/);
  await h.ui.type(h.input('Host'), 'envim.test');
  assert.deepEqual(await h.answer(), { server: { host: 'envim.test' } });
});

test('a form with an address shows its host, and the whole text when it is no address', async t => {
  const h = await setup(t);
  await h.open({ url: 'https://envim.test/login?a=1', message: 'Open it' });
  assert.match(h.dialogs()[0].textContent, /Open itenvim\.test(?!\/)/);
  await h.ui.click(h.dialogs()[0].querySelector('.mantine-Modal-close'));
  await h.open({ url: 'not an address' });
  assert.match(h.dialogs()[0].textContent, /not an address/);
});

test('a request with the id of the open form replaces it and keeps what was entered', async t => {
  const h = await setup(t);
  await h.open({ id: 'one' });
  await h.ui.type(h.field(), 'kept');
  await h.open({ id: 'one', title: 'Changed' });
  assert.equal(h.dialogs().length, 1);
  assert.match(h.dialogs()[0].textContent, /Changed/);
  assert.equal(h.field().value, 'kept');
});
