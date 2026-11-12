import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { parseSearchResults, searchAddresses, clearNycCache, resolveAddress } from '../../src/explorer/nyc-api.js';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; clearNycCache(); });
const feature = (bin, label, extra = {}) => ({
  geometry: { type: 'Point', coordinates: [-73.953841, 40.638989] },
  properties: { label, source: 'nycpad', layer: 'venue', housenumber: '1321', street: 'FLATBUSH AVENUE',
    addendum: { pad: { bin, version: '26c', bbl: '3052110073' } }, ...extra },
});
const reply = features => ({ ok: true, json: async () => ({ features }) });

test('preserves all five borough BINs and PAD venue address records', () => {
  const results = parseSearchResults({ features: ['1000001', '2000001', '3000001', '4000001', '5000001']
    .map((bin, i) => feature(bin, `Address ${i}`)) });
  assert.deepEqual(results.map(r => r.bin), ['1000001', '2000001', '3000001', '4000001', '5000001']);
  assert.ok(results.every(r => r.padVersion === '26c'));
});
test('retains official address locations without assigning an invalid or missing BIN', () => {
  const results = parseSearchResults({ features: [feature(undefined, 'A'), feature('0000000', 'B'), feature('not-a-bin', 'C')] });
  assert.equal(results.length, 3);
  assert.ok(results.every(r => r.bin === null && r.identityStatus === 'unverified'));
});
test('does not discard same-building address aliases or truncate at eight', () => {
  const features = Array.from({ length: 25 }, (_, i) => feature('3120364', `${i + 1} Example Street`));
  const results = parseSearchResults({ features: [...features, feature('3120364', '1 EXAMPLE STREET')] });
  assert.equal(results.length, 25);
  assert.equal(results[24].label, '25 Example Street');
});
test('rejects neighborhoods, streets, non-PAD venues and points outside NYC bounds', () => {
  const outside = feature('3120364', 'Outside'); outside.geometry.coordinates = [-118, 34];
  const nonPad = feature(null, 'Park', { source: 'whosonfirst', addendum: undefined });
  assert.deepEqual(parseSearchResults({ features: [outside, nonPad, feature('3120364', 'Flatbush', { layer: 'neighbourhood' }), feature(null, 'Broadway', { layer: 'street' })] }), []);
});
test('requests25 suggestions and preserves Queens hyphens and borough hints', async () => {
  globalThis.fetch = async raw => {
    const url = new URL(raw);
    assert.equal(url.pathname, '/v2/search');
    assert.equal(url.searchParams.get('text'), '37-30 73rd Street Queens 11372');
    assert.equal(url.searchParams.get('size'), '25');
    assert.ok(![...url.searchParams.keys()].some(key => key.startsWith('boundary.') || key.startsWith('focus.')));
    return reply([feature('4000001', '37-30 73rd Street, Queens')]);
  };
  assert.equal((await searchAddresses('37-30  73rd Street Queens 11372'))[0].bin, '4000001');
});
test('autocomplete and complete-address search have independent caches', async () => {
  const paths = [];
  globalThis.fetch = async raw => { paths.push(new URL(raw).pathname); return reply([feature('3120364', '1321 Flatbush')]); };
  await searchAddresses('1321 Flatbush', { autocomplete: true });
  await searchAddresses('1321 Flatbush');
  await searchAddresses('1321 Flatbush', { autocomplete: true });
  assert.deepEqual(paths, ['/v2/autocomplete', '/v2/search']);
});
test('reverse matching checks all returned addresses rather than only the first eight', async () => {
  globalThis.fetch = async () => reply(Array.from({ length: 10 }, (_, i) => feature(i === 9 ? '3120364' : `100000${i}`, `Address ${i}`)));
  assert.equal((await resolveAddress('3120364', -73.953841, 40.638989)).bin, '3120364');
});
