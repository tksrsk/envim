const { JSDOM } = require('jsdom');
const { project } = require('./load.cjs');

const packages = ['react', 'react-dom', '@mantine/core', 'zod', 'fuzzysort'];

// A jsdom window with the IPC of the preload, for rendering real components with the real Emit.
function screen(t, { mocks = {}, answer = () => undefined } = {}) {
  const dom = new JSDOM('<!doctype html><div id="app"></div>', { pretendToBeVisual: true, url: 'https://envim.test/' });
  const { window } = dom;
  const listeners = new Map();
  const sent = [];
  Object.assign(window, { devicePixelRatio: 1, innerWidth: 800, innerHeight: 600, envimIPC: {
    on: (name, callback) => listeners.set(name, [...listeners.get(name) ?? [], callback]),
    send: async (...args) => { sent.push(args); return answer(...args); },
    overlay() {},
  } });
  const globals = {
    window, document: window.document, CustomEvent: window.CustomEvent, Event: window.Event, MouseEvent: window.MouseEvent,
    getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window), cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const name of ['Element', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'HTMLButtonElement', 'MutationObserver', 'Node', 'NodeFilter']) globals[name] = window[name];
  const previous = new Map(Object.keys(globals).map(name => [name, Object.getOwnPropertyDescriptor(global, name)]));
  const previousNavigator = Object.getOwnPropertyDescriptor(global, 'navigator');
  Object.assign(global, globals);
  Object.defineProperty(global, 'navigator', { value: window.navigator, configurable: true });
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  window.HTMLElement.prototype.scrollIntoView = () => {};
  Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { value: 800, configurable: true });
  Object.defineProperty(window.document, 'fonts', { value: Object.assign(new window.EventTarget(), { load: async () => [] }) });

  const React = require('react');
  const { MantineProvider } = require('@mantine/core');
  const root = require('react-dom/client').createRoot(window.document.getElementById('app'));
  const load = project({ mocks, real: packages });
  t.after(async () => {
    await React.act(async () => root.unmount());
    await new Promise(resolve => setTimeout(resolve, 10));
    window.close();
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(global, name, descriptor);
      else delete global[name];
    }
    Object.defineProperty(global, 'navigator', previousNavigator);
  });
  const act = callback => React.act(async () => { await callback(); });
  return {
    React, window, sent, load, act,
    container: window.document.getElementById('app'),
    named: name => sent.filter(([event]) => event === name).map(([, ...args]) => args),
    listening: name => !!listeners.get(name),
    render: (element, wrap = true) => act(() => root.render(wrap ? React.createElement(MantineProvider, { env: 'test' }, element) : element)),
    receive: (name, ...args) => act(() => (listeners.get(name) ?? []).forEach(callback => callback(...args))),
    click: element => act(() => element.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }))),
    type: (input, value) => act(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value);
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    }),
    key: (element, type, options) => act(() => element.dispatchEvent(new window.KeyboardEvent(type, { bubbles: true, cancelable: true, ...options }))),
  };
}

module.exports = { screen };
