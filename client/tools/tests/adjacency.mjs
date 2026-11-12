import assert from 'node:assert/strict';
import { test, afterEach } from 'node:test';
import { getNearbyWork, clearNearbyWorkCache, distanceMeters } from '../../src/explorer/adjacency.js';
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; clearNearbyWorkCache(); });
const target = { bin: '3120364', longitude: -73.953841, latitude: 40.638989 };
const now = new Date('2026-11-12T18:00:00Z');
const row = overrides => ({ bin: '3430674', house_no: '2625', street_name: 'BEDFORD AVENUE', work_type: 'Foundation', permit_status: 'Permit Issued', issued_date: '2026-09-09T00:00:00.000', expired_date: '2027-01-05T00:00:00.000', latitude: '40.639235', longitude: '-73.954124', work_permit: 'B01330433-S3-FO-EA', ...overrides });
const response = rows => ({ ok: true, json: async () => rows });

test('nearby issued permits retain their own BIN and dates without asserting active onsite work', async () => {
  const queries = [];
  globalThis.fetch = async url => { queries.push(new URL(url)); return response(url.includes('rbx6-tga4') ? [row(), row()] : []); };
  const result = await getNearbyWork(target, { now });
  assert.equal(result.status, 'ok'); assert.equal(result.bin, target.bin); assert.equal(result.items.length, 1);
  const item = result.items[0];
  assert.equal(item.bin, '3430674'); assert.equal(item.activity, 'permit-on-file'); assert.equal(item.type, 'Foundation');
  assert.equal(item.issuedAt, '2026-09-09'); assert.equal(item.expiresAt, '2027-01-05');
  assert.ok(item.distanceMeters > 30 && item.distanceMeters < 40); assert.equal(item.verified, true);
  assert.match(result.coverage, /Nearby does not establish a shared boundary/);
  assert.ok(queries.every(url => url.searchParams.get('$limit') === '500'));
  assert.ok(queries.every(url => !url.searchParams.get('$select').includes('owner_')));
});

test('same-building, invalid-BIN, out-of-radius, future and stale expired rows are excluded', async () => {
  globalThis.fetch = async url => response(url.includes('rbx6-tga4') ? [
    row({ bin: target.bin }), row({ bin: '0000000' }), row({ latitude: 40.7 }),
    row({ issued_date: '2027-01-01' }), row({ issued_date: '2010-01-01', expired_date: '2011-01-01' }),
    row({ issued_date: '2026-02-30' }), row({ latitude: null }), row({ work_permit: null }),
  ] : []);
  const result = await getNearbyWork(target, { now });
  assert.deepEqual(result.items, []);
  assert.ok(distanceMeters(target.longitude, target.latitude, target.longitude, target.latitude) < .001);
});

test('revoked permits and expired permits never become current permit context', async () => {
  globalThis.fetch = async url => response(url.includes('rbx6-tga4') ? [
    row({ permit_status: 'REVOKED', work_permit: 'a' }),
    row({ expired_date: '2026-10-01', work_permit: 'b' }),
    row({ expired_date: null, work_permit: 'c' }),
  ] : []);
  const { items } = await getNearbyWork(target, { now });
  assert.deepEqual(items.map(item => item.activity), ['unknown', 'expired', 'unknown']);
});

test('one permit with multiple work types preserves excavation and foundation without double counting', async () => {
  globalThis.fetch = async url => response(url.includes('rbx6-tga4') ? [row(), row({ work_type: 'Earth Work' })] : []);
  const { items } = await getNearbyWork(target, { now });
  assert.equal(items.length, 1); assert.deepEqual(items[0].workTypes, ['Earth Work', 'Foundation']);
  assert.equal(items[0].type, 'Earth Work / Foundation');
});

test('BIS mixed date formats and demolition work type are normalized without treating pending as issued', async () => {
  globalThis.fetch = async url => response(url.includes('ipu4-2q9a') ? [{ bin__: '3430674', house__: '2625', street_name: 'BEDFORD AVENUE', job_type: 'DM', work_type: 'EQ', permit_status: 'IN PROCESS', issuance_date: '09/09/2026', expiration_date: '01/05/2027', gis_latitude: '40.639235', gis_longitude: '-73.954124', permit_si_no: 'sample-1' }] : []);
  const { items } = await getNearbyWork(target, { now });
  assert.equal(items[0].type, 'Demolition · EQ'); assert.equal(items[0].issuedAt, '2026-09-09'); assert.equal(items[0].activity, 'unknown');
});

test('partial failures and capped results are explicit rather than a complete no-work conclusion', async () => {
  globalThis.fetch = async url => url.includes('ipu4-2q9a') ? { ok: false, status: 503 } : response([row()]);
  let result = await getNearbyWork(target, { now });
  assert.equal(result.status, 'partial'); assert.equal(result.items.length, 1); assert.equal(result.sources[0].status, 'error');
  globalThis.fetch = async url => response(url.includes('ipu4-2q9a') ? [] : Array.from({ length: 500 }, () => row()));
  result = await getNearbyWork(target, { now });
  assert.equal(result.status, 'partial'); assert.equal(result.sources[1].truncated, true);
  assert.match(result.caveats.join(' '), /result limit/);
});

test('cache is identity-and-location-specific, refresh bypasses it, and abort rejects', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return response([]); };
  await getNearbyWork(target, { now });
  assert.equal((await getNearbyWork(target, { now })).cached, true); assert.equal(calls, 2);
  await getNearbyWork(target, { now, force: true }); assert.equal(calls, 4);
  await getNearbyWork({ ...target, bin: '3120365' }, { now }); assert.equal(calls, 6);
  await assert.rejects(getNearbyWork(target, { now, signal: AbortSignal.abort() }), { name: 'AbortError' });
  await assert.rejects(getNearbyWork({ ...target, bin: "3120364'" }, { now }), TypeError);
});
