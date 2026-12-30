const assert = require('node:assert/strict');
const { test } = require('node:test');
const { screen } = require('./fixtures/screen.cjs');

// The real hook on a page area of 200 x 100 at 100, 50, with a cursor that the test moves.
async function setup(t, options = {}) {
  const state = { active: true, inside: true, anchor: undefined, cell: { x: 110, y: 60, width: 10, height: 20 }, props: {}, answer: true, ...options };
  const moves = [], commands = [], page = { current: null }, normal = { current: null };
  const ui = screen(t, { mocks: {
    'navigation/renderer/cursor': { useCursor: () => ({
      cell: state.cell, page, anchor: state.anchor, setAnchor: value => { state.anchor = value; }, ready: {}, freeze: false,
      move: point => moves.push(point), hit: () => ({ browser: state.inside ? page.current : undefined }),
    }) },
    'navigation/renderer/focus': { useFocus: () => ({ active: state.active ? normal.current : null, layers: { normal } }) },
  } });
  const { useBrowserActions } = ui.load('browser/renderer/actions');
  const { onDomEvent, dispatchDomEvent } = ui.load('shared/renderer/domevent');
  const { navigationEvents } = ui.load('shared/common/events');
  const h = ui.React.createElement;
  const command = async (...args) => { commands.push(args); return state.answer; };
  let result;
  function Page(props) {
    const area = ui.React.useRef(null), address = ui.React.useRef(null), searchInput = ui.React.useRef(null);
    result = useBrowserActions({ tab: { id: 7, focused: false, loading: false, ...props.tab }, owned: false, shared: true, search: '', command, area, address, searchInput, ...props.options });
    return h('div', null, h('div', { id: 'area', ref: area }), h('input', { id: 'address', ref: address, onKeyDown: result.onTextKey }), h('input', { id: 'search', ref: searchInput }));
  }
  normal.current = ui.window.document.body.appendChild(ui.window.document.createElement('button'));
  ui.window.HTMLElement.prototype.getBoundingClientRect = function () { return { left: 100, top: 50, width: 200, height: 100 }; };
  const render = props => { Object.assign(state.props, props); return ui.render(h(Page, { ...state.props })); };
  await render(options.props);
  return {
    ui, state, moves, commands, page, normal, render, result: () => result, onDomEvent, dispatchDomEvent, navigationEvents,
    focused: () => ui.window.document.activeElement, element: id => ui.window.document.getElementById(id),
    did: name => commands.filter(([command]) => command === name).map(([, ...args]) => args),
  };
}

test('the cursor is told as a point of the page, and kept inside it', async t => {
  const h = await setup(t);
  assert.deepEqual(h.did('cursor'), [[{ x: 15, y: 20 }]]);
  h.state.cell = { x: 900, y: 0, width: 10, height: 20 };
  await h.render();
  assert.deepEqual(h.did('cursor').at(-1), [{ x: 199, y: 0 }]);
  h.state.active = false;
  h.state.cell = { x: 120, y: 60, width: 10, height: 20 };
  await h.render();
  assert.equal(h.did('cursor').length, 2, 'without the focus nothing is told');
});

test('moving keeps the whole cell inside the page', async t => {
  const h = await setup(t);
  h.result().move(150, 90);
  h.result().move(-50, 5000);
  assert.deepEqual(h.moves, [{ x: 245, y: 130 }, { x: 100, y: 130 }]);
});

test('a click that the page does not take gives the focus back to the normal mode', async t => {
  const h = await setup(t);
  h.element('address').focus();
  await h.ui.act(() => h.page.current.click({ x: 1, y: 2 }, true));
  assert.deepEqual(h.did('cursor-click'), [[{ x: 1, y: 2, enter: true }]]);
  assert.equal(h.focused(), h.element('address'));
  h.state.answer = false;
  await h.ui.act(() => h.page.current.click({ x: 3, y: 4 }));
  assert.deepEqual(h.did('cursor-click').at(-1), [{ x: 3, y: 4 }]);
  assert.equal(h.focused(), h.normal.current);
});

test('Escape stops the loading or the search of a page of the user, and leaves the page of an agent alone', async t => {
  const h = await setup(t);
  await h.ui.act(() => h.page.current.escape());
  assert.equal(h.did('send-escape').length, 1);
  assert.equal(h.did('stop-find').length, 1);
  await h.render({ tab: { loading: true } });
  await h.ui.act(() => h.page.current.escape());
  assert.equal(h.did('stop').length, 1);
  await h.render({ options: { owned: true } });
  await h.ui.act(() => h.page.current.escape());
  assert.equal(h.did('send-escape').length, 2);
});

test('an element is picked only on the page of an agent, and picking ends with Escape or when the window loses the focus', async t => {
  const h = await setup(t);
  await h.ui.act(() => h.page.current.pick(false));
  assert.equal(h.result().picking, false);
  await h.render({ options: { owned: true } });
  for (const stop of [() => h.page.current.escape(), () => h.ui.window.dispatchEvent(new h.ui.window.Event('blur')), () => h.page.current.pick(false)]) {
    h.commands.length = 0;
    await h.ui.act(() => h.page.current.pick(false));
    assert.equal(h.result().picking, true);
    assert.equal(h.result().visual, true);
    await h.ui.act(stop);
    assert.equal(h.result().picking, false);
    assert.deepEqual(h.did('picking'), [[true], [false]]);
  }
});

test('picking ends when the cursor leaves the page', async t => {
  const h = await setup(t, { props: { options: { owned: true } } });
  await h.ui.act(() => h.page.current.pick(false));
  assert.equal(h.result().picking, true);
  h.state.inside = false;
  h.state.cell = { x: 0, y: 0, width: 10, height: 20 };
  await h.render();
  assert.equal(h.result().picking, false);
});

test('the whole page is copied only when nothing is selected', async t => {
  const h = await setup(t);
  h.page.current.copy(false);
  assert.equal(h.did('capture').length, 0);
  h.page.current.copy(true);
  assert.equal(h.did('capture').length, 1);
  h.state.anchor = { x: 0, y: 0, line: false };
  await h.render();
  assert.equal(h.result().visual, true);
  h.page.current.copy(true);
  assert.equal(h.did('capture').length, 1);
});

test('the keys of a page search, close the tab and go to the inputs', async t => {
  const h = await setup(t);
  h.page.current.find(true);
  assert.equal(h.did('stop-find').length, 1);
  await h.render({ options: { search: 'word' } });
  h.page.current.find(false);
  assert.deepEqual(h.did('find'), [['word', false]]);
  await h.ui.act(() => h.page.current.close());
  assert.deepEqual(h.ui.named('browser:tab:close'), [[7]]);
  h.page.current.address();
  assert.equal(h.focused(), h.element('address'));
  h.page.current.search();
  assert.equal(h.focused(), h.element('search'));
});

test('Escape in an input goes back to the page, but not while the input method is composing', async t => {
  const h = await setup(t, { inside: false });
  h.element('address').focus();
  await h.ui.key(h.element('address'), 'keydown', { key: 'a' });
  await h.ui.key(h.element('address'), 'keydown', { key: 'Escape', isComposing: true });
  assert.equal(h.focused(), h.element('address'));
  await h.ui.key(h.element('address'), 'keydown', { key: 'Escape' });
  assert.equal(h.focused(), h.normal.current);
  assert.deepEqual(h.moves, [{ x: 100, y: 50 }], 'a cursor outside goes to the start of the page');
});

test('the hints of the page are asked, narrowed and clicked', async t => {
  const h = await setup(t);
  const detail = {};
  h.dispatchDomEvent(h.ui.window.document, h.navigationEvents.dom.pageHintRequested, detail);
  await detail.page.open();
  await detail.page.input('a');
  assert.deepEqual(h.did('cursor-hints'), [[true], ['a']]);
  await h.ui.act(() => detail.page.click({ x: 50, y: 50 }));
  assert.deepEqual(h.moves, [{ x: 145, y: 90 }]);
  assert.deepEqual(h.did('cursor-click'), [[{ x: 50, y: 50 }]]);
});
