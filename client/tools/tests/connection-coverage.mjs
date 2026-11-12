import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBuildingConnection } from '../../src/explorer/connection.js';
import { unproject } from '../../src/shared/geo.js';

const square = x => [[x, 0], [x + 10, 0], [x + 10, 10], [x, 10]];
const model = { footprint: square(0), holes: [] };
const footprint = (x = 0, bin = '1000001') => ({ bin, geometry: { type: 'Polygon', coordinates: [[...square(x), square(x)[0]].map(p => unproject(...p))] } });
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

test('late nearby-work responses cannot rate the next selected property', async () => {
  const old = deferred();
  const connection = createBuildingConnection({ onState() {}, api: {
    async getBuildingRecords(bin) { return { bin, sections: [] }; },
  }, nearby: async ({ bin }) => bin === '1000001' ? old.promise : { bin, status: 'ok', items: [] } });
  await connection.connectIdentity({ bin: '1000001', lon: -73.98, lat: 40.75 });
  await connection.connectIdentity({ bin: '1000002', lon: -73.97, lat: 40.74 });
  old.resolve({ bin: '1000001', status: 'ok', items: [{ bin: '3430674' }] });
  await tick();
  assert.equal(connection.state.adjacency.bin, '1000002');
  assert.deepEqual(connection.state.adjacency.items, []);
});

test('nearby response identity is checked and refresh is forwarded', async () => {
  const forced = [];
  const connection = createBuildingConnection({ onState() {}, api: {
    async getBuildingRecords(bin) { return { bin, sections: [] }; },
  }, nearby: async (identity, options) => {
    forced.push(options.force);
    return { bin: '3430674', status: 'ok', items: [] };
  } });
  await connection.connectIdentity({ bin: '3120364', lon: -73.953841, lat: 40.638989 }); await tick();
  assert.equal(connection.state.adjacency.status, 'error');
  assert.equal(connection.state.adjacency.bin, '3120364');
  await connection.refresh(); await tick();
  assert.deepEqual(forced, [false, true]);
});

test('provided search identity must match selected geometry before any records attach', async () => {
  let calls = 0;
  const connection = createBuildingConnection({ onState() {}, api: { getBuildingRecords() { calls++; } } });
  await connection.selectModel(model, { official: footprint(100), label: 'Different property' });
  assert.equal(calls, 0); assert.equal(connection.state.status, 'unmatched'); assert.equal(connection.state.identity, null);
  await connection.selectModel(model, { official: { ...footprint(), bin: null } });
  assert.equal(calls, 0); assert.equal(connection.state.status, 'unmatched');
});

test('records-only address identity works without a matching historical 3D model', async () => {
  const connection = createBuildingConnection({ onState() {}, api: { async getBuildingRecords(bin) { return { bin, sections: [] }; } } });
  await connection.connectIdentity({ bin: '3000001', label: 'Verified address' });
  assert.equal(connection.state.status, 'matched'); assert.equal(connection.state.identity.modelMatched, false);
  assert.equal(connection.state.records.bin, '3000001');
});

test('an address without a verified BIN remains unmatched and makes no records query', async () => {
  let calls = 0;
  const connection = createBuildingConnection({ onState() {}, api: { getBuildingRecords() { calls++; } } });
  await connection.connectIdentity({ label: 'Address only', bin: null });
  assert.equal(calls, 0); assert.equal(connection.state.status, 'unmatched');
  assert.match(connection.state.message, /no verified NYC building identifier/);
});

test('mismatched response BIN cannot populate a verified address profile', async () => {
  const connection = createBuildingConnection({ onState() {}, api: { async getBuildingRecords() { return { bin: '3000002', sections: [] }; } } });
  await connection.connectIdentity({ bin: '3000001' });
  assert.equal(connection.state.records, null); assert.equal(connection.state.recordsError, true);
});

test('late old address results and clears cannot overwrite current property', async () => {
  const a = deferred(), b = deferred();
  const connection = createBuildingConnection({ onState() {}, api: { getBuildingRecords(bin) { return bin === '1000001' ? a.promise : b.promise; } } });
  const first = connection.connectIdentity({ bin: '1000001' });
  const second = connection.connectIdentity({ bin: '3000001' });
  b.resolve({ bin: '3000001', sections: [] }); await second;
  a.resolve({ bin: '1000001', sections: [] }); await first;
  assert.equal(connection.state.records.bin, '3000001');
  connection.clear(); await tick(); assert.equal(connection.state.status, 'idle'); assert.equal(connection.state.records, null);
});

test('explicit model refresh and retry bypass the records cache without changing BIN', async () => {
  const calls = [];
  const connection = createBuildingConnection({ onState() {}, api: {
    async getBuildingRecords(bin, options) { calls.push({ bin, force: options.force, signal: options.signal }); return { bin, sections: [] }; },
  } });
  await connection.selectModel(model, { official: footprint(), label: 'Exact model' }); await tick();
  await connection.refresh(); await tick();
  await connection.retry(); await tick();
  assert.deepEqual(calls.map(({ bin, force }) => ({ bin, force })), [
    { bin: '1000001', force: false }, { bin: '1000001', force: true }, { bin: '1000001', force: true },
  ]);
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(calls[1].signal.aborted, true);
  assert.equal(connection.state.records.bin, '1000001');
});

test('records-only refresh is forced and never borrows neighboring property results', async () => {
  let calls = 0;
  const connection = createBuildingConnection({ onState() {}, api: {
    async getBuildingRecords(bin, options) {
      calls++;
      if (calls === 1) { assert.equal(options.force, false); return { bin, sections: [] }; }
      assert.equal(bin, '3120364'); assert.equal(options.force, true);
      return { bin: '3430674', sections: [] }; // Neighboring construction site, not watched building.
    },
  } });
  await connection.connectIdentity({ bin: '3120364', label: '1321 Flatbush Avenue' });
  await connection.refresh();
  assert.equal(connection.state.identity.bin, '3120364');
  assert.equal(connection.state.records, null); assert.equal(connection.state.recordsError, true);
});
