import test from 'node:test';
import assert from 'node:assert/strict';
import { createBuildingConnection } from '../../src/explorer/connection.js';

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const flush = () => new Promise(resolve => setImmediate(resolve));

test('a late prior-building response cannot overwrite the active building', async () => {
  const first = deferred(), second = deferred(), states = [];
  const connection = createBuildingConnection({ onState: state => states.push(state), api: {
    getBuildingRecords: bin => bin === '1000001' ? first.promise : second.promise,
  } });
  const a = connection.connectIdentity({ bin: '1000001', label: 'First' });
  const b = connection.connectIdentity({ bin: '2000001', label: 'Second' });
  second.resolve({ bin: '2000001', sections: [] }); await b;
  first.resolve({ bin: '1000001', sections: [] }); await a;
  assert.equal(connection.state.identity.bin, '2000001');
  assert.equal(connection.state.records.bin, '2000001');
  assert.equal(states.some(s => s.identity?.bin === '2000001' && s.records?.bin === '1000001'), false);
});

test('clearing selection cancels publication and retry cannot restore the cleared building', async () => {
  const response = deferred();
  const connection = createBuildingConnection({ onState() {}, api: { getBuildingRecords: () => response.promise } });
  const request = connection.connectIdentity({ bin: '1000001' });
  connection.clear(); response.resolve({ bin: '1000001', sections: [] }); await request;
  await connection.retry();
  assert.equal(connection.state.status, 'idle'); assert.equal(connection.state.identity, null);
});

test('failed records stay associated with the correct BIN and can be retried', async () => {
  let attempts = 0;
  const connection = createBuildingConnection({ onState() {}, api: { getBuildingRecords: async bin => {
    if (++attempts === 1) throw new Error('offline');
    return { bin, sections: [] };
  } } });
  await connection.connectIdentity({ bin: '1000001' });
  assert.equal(connection.state.recordsError, true);
  assert.equal(connection.state.identity.bin, '1000001');
  await connection.retry();
  assert.equal(connection.state.records.bin, '1000001');
  assert.equal(connection.state.recordsError, undefined);
});

test('failed footprint matching never requests housing records', async () => {
  let recordCalls = 0;
  const connection = createBuildingConnection({ onState() {}, api: {
    getFootprintsAt: async () => [], getBuildingRecords: () => { recordCalls++; },
  } });
  await connection.selectModel({ footprint: [[0, 0], [10, 0], [10, 10], [0, 10]], holes: [] });
  await flush(); assert.equal(connection.state.status, 'unmatched'); assert.equal(recordCalls, 0);
});
