import test from 'node:test';
import assert from 'node:assert/strict';
import { createSearchAccess, SEARCH_STORAGE_KEY, buildingPricingUrl } from '../../src/explorer/search-access.js';
import { createBuildingConnection } from '../../src/explorer/connection.js';

const bins = Array.from({ length: 12 }, (_, index) => String(1001001 + index));
function memoryStorage(initial = null) {
  let data = initial;
  return { getItem(key) { assert.equal(key, SEARCH_STORAGE_KEY); return data; }, setItem(key, value) { assert.equal(key, SEARCH_STORAGE_KEY); data = value; }, get value() { return data; } };
}

test('five distinct verified BINs are free and the sixth redirects to its exact building return URL', () => {
  const navigations = [], access = createSearchAccess({ storage: memoryStorage(), navigate: href => navigations.push(href) });
  for (const bin of bins.slice(0, 5)) assert.equal(access.authorize(bin).allowed, true);
  const sixth = access.authorize(bins[5]);
  assert.equal(sixth.allowed, false); assert.equal(sixth.usage.used, 5); assert.equal(sixth.usage.remaining, 0);
  const url = new URL(navigations[0], 'http://localhost');
  assert.equal(url.searchParams.get('view'), 'pricing');
  assert.equal(url.searchParams.get('returnTo'), `/?view=records&bin=${bins[5]}`);
  assert.equal(sixth.href, buildingPricingUrl(bins[5]));
});

test('revisits, aliases sharing a BIN, and refreshes do not consume additional allowance', () => {
  const access = createSearchAccess();
  for (let i = 0; i < 20; i++) assert.equal(access.authorize(bins[0]).allowed, true);
  assert.equal(access.getUsage().used, 1);
  assert.equal(access.authorize(bins[0]).counted, false);
  for (const bin of bins.slice(1, 5)) access.authorize(bin);
  assert.equal(access.authorize(bins[0]).allowed, true);
  assert.equal(access.getUsage().used, 5);
});

test('unverified input never consumes allowance or redirects', () => {
  let redirects = 0;
  const access = createSearchAccess({ navigate: () => redirects++ });
  for (const bin of [null, '', '123', '6000000', 'some address', '1001004 OR 1=1']) assert.equal(access.authorize(bin).allowed, false);
  assert.equal(access.getUsage().used, 0); assert.equal(redirects, 0);
});

test('counts survive reload and incorporate another tab’s verified selections', () => {
  const storage = memoryStorage();
  const one = createSearchAccess({ storage }), two = createSearchAccess({ storage });
  one.authorize(bins[0]); two.authorize(bins[1]);
  assert.equal(one.getUsage().used, 2);
  assert.equal(createSearchAccess({ storage }).getUsage().remaining, 3);
});

test('unavailable storage preserves an honest in-memory demo counter', () => {
  for (const storage of [null, { getItem() { throw new Error('blocked'); } }, { getItem() { return null; }, setItem() { throw new Error('quota'); } }]) {
    const access = createSearchAccess({ storage });
    for (const bin of bins.slice(0, 5)) access.authorize(bin);
    assert.equal(access.authorize(bins[5]).allowed, false);
    assert.equal(access.getUsage().used, 5);
    assert.equal(access.getUsage().storageAvailable, false);
    assert.equal(access.getUsage().persistence, 'session');
    assert.equal(access.getUsage().demo, true);
  }
});

test('malformed stored data and invented payment fields never grant real access', () => {
  const access = createSearchAccess({ storage: memoryStorage(JSON.stringify({ version: 1, bins: ['bad'], paid: true, unlimited: true })) });
  assert.equal(access.getUsage().limit, 5);
  assert.equal(access.getUsage().used, 0);
  assert.equal(access.getUsage().demo, true);
});

test('demo unlock adds exactly five more distinct searches, persists, and never makes a payment claim', () => {
  const storage = memoryStorage(), access = createSearchAccess({ storage });
  for (const bin of bins.slice(0, 5)) access.authorize(bin);
  assert.equal(access.authorize(bins[5]).allowed, false);
  const usage = access.grantDemoSearches();
  assert.equal(usage.limit, 10); assert.equal(usage.remaining, 5); assert.equal(usage.bonusSearches, 5); assert.equal(usage.demo, true);
  for (const bin of bins.slice(5, 10)) assert.equal(access.authorize(bin).allowed, true);
  assert.equal(access.authorize(bins[10]).allowed, false);
  const reloaded = createSearchAccess({ storage });
  assert.equal(reloaded.getUsage().limit, 10); assert.equal(reloaded.getUsage().used, 10);
  assert.equal(reloaded.authorize(bins[0]).allowed, true);
  assert.equal(JSON.parse(storage.value).bonus, 5);
  assert.equal(JSON.parse(storage.value).paid, undefined);
});

test('demo unlock still works for this page when persistence is blocked', () => {
  const access = createSearchAccess();
  for (const bin of bins.slice(0, 5)) access.authorize(bin);
  const usage = access.grantDemoSearches();
  assert.equal(usage.storageAvailable, false); assert.equal(usage.remaining, 5);
  assert.equal(access.authorize(bins[5]).allowed, true);
});

test('connection gates before publishing a matched identity or starting records and nearby requests', async () => {
  const access = createSearchAccess(), requested = [], states = [], identities = [], nearbyBins = [];
  const connection = createBuildingConnection({ access, onState: state => states.push(state), onIdentity: identity => identities.push(identity),
    api: { getBuildingRecords: async bin => { requested.push(bin); return { bin, sections: [] }; } },
    nearby: async identity => { nearbyBins.push(identity.bin); return { bin: identity.bin, status: 'ok', items: [] }; },
  });
  for (const bin of bins.slice(0, 5)) await connection.connectIdentity({ bin, lon: -74, lat: 40.7 });
  await connection.refresh();
  assert.equal(access.getUsage().used, 5);
  const before = states.length;
  await connection.connectIdentity({ bin: bins[5], lon: -74, lat: 40.7 });
  assert.equal(connection.state.status, 'access-required'); assert.equal(connection.state.identity, null);
  assert.ok(states.slice(before).every(state => !state.identity));
  assert.ok(!requested.includes(bins[5])); assert.ok(!identities.some(identity => identity.bin === bins[5])); assert.ok(!nearbyBins.includes(bins[5]));
  access.grantDemoSearches();
  await connection.retry();
  assert.equal(connection.state.identity.bin, bins[5]); assert.ok(requested.includes(bins[5]));
});

test('a missing verified BIN does not enter the connection allowance', async () => {
  const access = createSearchAccess();
  const connection = createBuildingConnection({ access, onState() {}, api: { getBuildingRecords() { throw new Error('Unexpected request'); } } });
  await connection.connectIdentity({ label: 'Address without a BIN' });
  assert.equal(connection.state.status, 'unmatched'); assert.equal(access.getUsage().used, 0);
});
