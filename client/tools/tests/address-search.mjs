import test from 'node:test';
import assert from 'node:assert/strict';
import { createAddressSearch } from '../../src/explorer/search.js';

// Minimal event/element adapter keeps race and keyboard tests offline and GPU-free.
class Element {
  constructor(tag, doc) { this.tagName = tag; this.ownerDocument = doc; this.children = []; this.attributes = {}; this.dataset = {}; this.listeners = new Map(); this.value = ''; }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  removeAttribute(key) { delete this.attributes[key]; }
  append(...nodes) { for (const node of nodes) { this.children.push(node); node.parent = this; } }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  addEventListener(type, callback) { const list = this.listeners.get(type) || []; list.push(callback); this.listeners.set(type, list); }
  removeEventListener(type, callback) { this.listeners.set(type, (this.listeners.get(type) || []).filter(fn => fn !== callback)); }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); }
  event(type, data = {}) {
    const event = { target: this, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, ...data };
    for (const callback of this.listeners.get(type) || []) callback(event);
    return event;
  }
}
function fixture(search) {
  const doc = new Element('document'); doc.ownerDocument = doc;
  doc.defaultView = { navigator: { onLine: true } };
  doc.createElement = tag => new Element(tag, doc);
  const container = doc.createElement('div');
  const selections = [];
  const widget = createAddressSearch({ container, search, onSelect: address => selections.push(address) });
  const form = container.children[0], list = form.children[2], status = form.children[3];
  return { doc, container, widget, input: widget.input, form, list, status, selections };
}
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const settle = () => new Promise(resolve => setImmediate(resolve));
const address = (bin, label) => ({ bin, label, lon: -73.95, lat: 40.7 });

test('search is initially quiet, debounced, and keyboard selection is accessible', async () => {
  const calls = [];
  const f = fixture(async (text, options) => { calls.push({ text, options }); return [address('3120364', '1321 Flatbush Avenue'), address('3430674', '2621 Bedford Avenue')]; });
  assert.equal(calls.length, 0);
  f.input.value = '13'; f.input.event('input');
  assert.equal(f.status.dataset.state, 'short');
  f.input.value = '1321'; f.input.event('input');
  f.input.value = '1321 Flatbush'; f.input.event('input');
  assert.equal(calls.length, 0);
  await new Promise(resolve => setTimeout(resolve, 340));
  assert.equal(calls.length, 1); assert.equal(calls[0].text, '1321 Flatbush');
  assert.equal(f.input.attributes['aria-expanded'], 'true');
  f.input.event('keydown', { key: 'ArrowDown' });
  assert.equal(f.list.children[0].attributes['aria-selected'], 'true');
  f.form.event('submit'); await settle();
  assert.equal(f.selections[0].bin, '3120364'); assert.equal(f.list.hidden, true);
  f.widget.destroy();
});

test('late responses cannot replace a newer search even when the provider ignores abort', async () => {
  const a = deferred(), b = deferred(), requests = [];
  const f = fixture((text, options) => { requests.push(options.signal); return text === 'old' ? a.promise : b.promise; });
  f.widget.setValue('old', { search: true });
  f.widget.setValue('new', { search: true });
  assert.equal(requests[0].aborted, true);
  b.resolve([address('1000001', '<img src=x onerror=alert(1)>')]); await settle();
  a.resolve([address('2000001', 'Stale address')]); await settle();
  assert.equal(f.list.children.length, 1);
  assert.equal(f.list.children[0].textContent, '<img src=x onerror=alert(1)>');
  assert.equal(f.list.children[0].children.length, 0, 'labels remain text rather than HTML');
  f.list.children[0].event('click'); await settle();
  assert.equal(f.selections[0].bin, '1000001');
  f.widget.destroy();
});

test('Escape cancels work without reaching the map, and destroy releases listeners', async () => {
  const response = deferred(); let signal;
  const f = fixture((text, options) => { signal = options.signal; return response.promise; });
  f.widget.setValue('Flatbush', { search: true });
  const event = f.input.event('keydown', { key: 'Escape' });
  assert.equal(event.stopped, true); assert.equal(signal.aborted, true);
  response.resolve([address('3120364', '1321 Flatbush Avenue')]); await settle();
  assert.equal(f.list.children.length, 0); assert.equal(f.status.dataset.state, 'closed');
  f.widget.destroy();
  assert.equal(f.container.children.length, 0); assert.equal(f.doc.listeners.get('pointerdown').length, 0);
});

test('offline, empty results, and server failure remain distinct', async () => {
  let calls = 0;
  const f = fixture(async () => { calls++; if (calls > 1) throw new Error('503'); return []; });
  f.doc.defaultView.navigator.onLine = false;
  f.widget.setValue('Flatbush', { search: true });
  assert.equal(f.status.dataset.state, 'offline'); assert.equal(calls, 0);
  f.doc.defaultView.navigator.onLine = true;
  f.form.event('submit'); await settle();
  assert.equal(f.status.dataset.state, 'empty');
  f.form.event('submit'); await settle();
  assert.equal(f.status.dataset.state, 'error');
  f.widget.destroy();
});
