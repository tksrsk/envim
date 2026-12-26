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
