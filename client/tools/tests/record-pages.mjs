// Complete record browsing (#7): bounded older pages per source and BIN. Offline: fetch and the API are mocked.
import assert from 'node:assert/strict';
import { test, afterEach } from 'node:test';
import { getRecordPage, getBuildingRecords, clearNycCache, RECORD_PAGE_LIMIT } from '../../src/explorer/nyc-api.js';
import { createBuildingConnection } from '../../src/explorer/connection.js';
import { deriveProblemFlags } from '../../src/explorer/problem-flags.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; clearNycCache(); });
const response = value => ({ ok: true, json: async () => value });
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const flush = () => new Promise(resolve => setImmediate(resolve));
const BIN = '1015862', OTHER = '3120364';
const ecbRow = (n, status = 'RESOLVE', description = 'Failure to maintain building') =>
  ({ bin: BIN, ecb_violation_number: `E${String(n).padStart(4, '0')}`, issue_date: `2026${String(12 - (n % 12)).padStart(2, '0')}01`, ecb_violation_status: status, severity: 'CLASS - 2', violation_description: description });

test('an older page repeats the preview query shape with an offset and validates every row', async () => {
  const seen = [];
  globalThis.fetch = async raw => {
    const url = new URL(raw); seen.push(url);
    if (url.searchParams.has('$group')) return response([{ ecb_violation_status: 'RESOLVE', severity: 'CLASS - 2', count: '75' }]);
    const offset = Number(url.searchParams.get('$offset') || 0), limit = Number(url.searchParams.get('$limit'));
    return response(Array.from({ length: Math.min(limit, 75 - offset) }, (_, i) => ecbRow(offset + i)));
  };
  const report = await getBuildingRecords(BIN);
  const ecb = report.sections.find(section => section.key === 'ecb');
  const page = await getRecordPage('ecb', BIN, { offset: ecb.records.length });
  const preview = seen.find(url => url.pathname.includes('6bgk-3dad') && !url.searchParams.has('$group') && !url.searchParams.has('$offset'));
  const older = seen.at(-1);
  for (const key of ['$where', '$select', '$order']) assert.equal(older.searchParams.get(key), preview.searchParams.get(key), key);
  assert.equal(older.searchParams.get('$where'), `bin='${BIN}'`);
  assert.equal(older.searchParams.get('$offset'), '20');
  assert.equal(older.searchParams.get('$limit'), String(RECORD_PAGE_LIMIT));
  assert.deepEqual(page.records.map(record => record.id), Array.from({ length: 50 }, (_, i) => ecbRow(20 + i).ecb_violation_number));
  assert.equal(page.records[0].statusState, 'resolved');
  assert.equal(page.bin, BIN); assert.equal(page.key, 'ecb');
});

test('pages fail closed on another building, bad input and cancellation; failures are not cached', async () => {
  globalThis.fetch = async () => response([{ ...ecbRow(1), bin: OTHER }]);
  await assert.rejects(getRecordPage('ecb', BIN, { offset: 20 }), { code: 'INVALID_RESPONSE' });
  await assert.rejects(getRecordPage('permits', BIN, { offset: 20 }), { code: 'INVALID_INPUT' });
  await assert.rejects(getRecordPage('ecb', "1015862' OR 1=1", { offset: 20 }), { code: 'INVALID_INPUT' });
  for (const offset of [-1, 1.5, 50001, undefined]) await assert.rejects(getRecordPage('ecb', BIN, { offset }), { code: 'INVALID_INPUT' });
  await assert.rejects(getRecordPage('ecb', BIN, { offset: 20, limit: 101 }), { code: 'INVALID_INPUT' });
  await assert.rejects(getRecordPage('ecb', BIN, { offset: 20, signal: AbortSignal.abort() }), { code: 'ABORTED' });
  let calls = 0, fail = true;
  globalThis.fetch = async () => { calls++; if (fail) return { ok: false, status: 503 }; return response([ecbRow(20)]); };
  await assert.rejects(getRecordPage('ecb', BIN, { offset: 20 }), { code: 'HTTP_ERROR' });
  fail = false;
  assert.equal((await getRecordPage('ecb', BIN, { offset: 20 })).records.length, 1);
  await getRecordPage('ecb', BIN, { offset: 20 });
  assert.equal(calls, 2, 'the failure is retried; the success is cached');
});

// A snapshot like getBuildingRecords returns: complete counts, a 20-record preview.
function snapshot({ ecbTotal = 45, ecbActive = 1, bin = BIN } = {}) {
  const preview = Array.from({ length: 20 }, (_, i) => ({ id: `E${i}`, date: '2026-10-01', status: 'RESOLVE', statusState: 'resolved', class: 'CLASS - 2', description: 'Failure to maintain building' }));
  const section = (key, label, total, counts, records = []) => ({ key, label, status: 'ok', total, counts, records, recordLimit: 20, previewTruncated: total > records.length,
    sourceUrl: `https://data.cityofnewyork.us/resource/${key}.json?%24where=bin%3D%27${bin}%27`, statusSummary: {} });
  return { bin, retrievedAt: new Date().toISOString(), cached: false, sections: [
    section('hpd', 'HPD housing violations', 0, []),
    section('dob', 'DOB BIS violations (legacy)', 3, [{ status: 'V*-DOB VIOLATION - Resolved', count: 3 }]),
    section('ecb', 'DOB OATH/ECB violations', ecbTotal, [{ status: 'RESOLVE', class: 'CLASS - 2', count: ecbTotal - ecbActive }, { status: 'ACTIVE', class: 'CLASS - 1', count: ecbActive }], preview),
    section('complaints', 'DOB complaints', 0, []),
    section('dobNow', 'DOB NOW safety violations', 2, [{ status: 'Dismissed', count: 2 }]),
  ] };
}
const olderEcb = (offset, count, { activeAt = -1 } = {}) => Array.from({ length: count }, (_, i) => offset + i === activeAt
  ? { id: `E${offset + i}`, date: '2019-03-04', status: 'ACTIVE', statusState: 'active', class: 'CLASS - 1', description: 'Failure to maintain exterior facade; loose masonry' }
  : { id: `E${offset + i}`, date: '2020-01-01', status: 'RESOLVE', statusState: 'resolved', class: 'CLASS - 2', description: 'Failure to maintain building' });

test('an old active structural record outside the first page is only inspected after its page loads', async () => {
  const pages = [];
  const connection = createBuildingConnection({ onState() {}, api: {
    getBuildingRecords: async () => snapshot(),
    getRecordPage: async (key, bin, { offset }) => { pages.push({ key, bin, offset }); return { key, bin, offset, limit: 50, records: olderEcb(offset, 25, { activeAt: 31 }) }; },
  } });
  await connection.connectIdentity({ bin: BIN, label: 'Empire State Building' });
  const flagsOf = () => deriveProblemFlags({ bin: BIN, records: connection.state.records }).flags.map(flag => flag.id);
  assert.ok(!flagsOf().includes('ecb-structural-terms'), 'the preview has no structural mention');
  assert.ok(flagsOf().includes('ecb-limited-preview'));
  await connection.loadMoreRecords('ecb');
  const ecb = connection.state.records.sections.find(section => section.key === 'ecb');
  assert.deepEqual(pages, [{ key: 'ecb', bin: BIN, offset: 20 }]);
  assert.equal(ecb.records.length, 45);
  assert.equal(ecb.previewTruncated, false);
  assert.equal(ecb.paging.exhausted, true);
  assert.equal(ecb.paging.shifted, false);
  const flags = deriveProblemFlags({ bin: BIN, records: connection.state.records }).flags;
  const structural = flags.find(flag => flag.id === 'ecb-structural-terms');
  assert.deepEqual(structural.recordIds, ['E31']);
  assert.ok(!flags.some(flag => flag.id === 'ecb-limited-preview'), 'every ECB description is now inspected');
  // Paging never changes the grouped source totals, and BIS / DOB NOW stay separate sources.
  assert.equal(ecb.total, 45);
  assert.deepEqual(connection.state.records.sections.filter(s => ['dob', 'dobNow'].includes(s.key)).map(s => s.total), [3, 2]);
  await connection.loadMoreRecords('ecb');
  assert.equal(pages.length, 1, 'a fully loaded source is not requested again');
});

test('paging is bounded, deduplicates shifted rows and reports a feed that changed under it', async () => {
  const pages = [];
  const connection = createBuildingConnection({ onState() {}, api: {
    getBuildingRecords: async () => snapshot({ ecbTotal: 200 }),
    // the agency inserted two newer rows between the count and this page: its first two rows repeat the preview's last two
    getRecordPage: async (key, bin, { offset }) => { pages.push(offset); return { key, bin, offset, limit: 50, records: pages.length === 1 ? olderEcb(18, 50) : olderEcb(68, 7) }; },
  } });
  await connection.connectIdentity({ bin: BIN });
  await connection.loadMoreRecords('ecb');
  let ecb = connection.state.records.sections.find(section => section.key === 'ecb');
  assert.equal(ecb.records.length, 68); assert.equal(new Set(ecb.records.map(r => r.id)).size, 68);
  assert.equal(ecb.paging.added, 48); assert.equal(ecb.paging.exhausted, false);
  await connection.loadMoreRecords('ecb');
  ecb = connection.state.records.sections.find(section => section.key === 'ecb');
  assert.deepEqual(pages, [20, 68], 'the next page starts after the records actually shown');
  assert.equal(ecb.records.length, 75);
  assert.equal(ecb.paging.exhausted, true); assert.equal(ecb.paging.shifted, true);
  assert.equal(ecb.previewTruncated, true, 'a short listing still counts as limited coverage');
  await connection.loadMoreRecords('ecb');
  assert.equal(pages.length, 2, 'an exhausted source stops paging until a refresh');
});

test('a late page never lands on another building, a cleared selection or a refreshed snapshot', async () => {
  const page = deferred();
  let bin = BIN;
  const connection = createBuildingConnection({ onState() {}, api: {
    getBuildingRecords: async requested => snapshot({ bin: requested }),
    getRecordPage: () => page.promise,
  } });
  await connection.connectIdentity({ bin });
  const loading = connection.loadMoreRecords('ecb');
  assert.equal(connection.state.records.sections.find(s => s.key === 'ecb').paging.loading, true);
  bin = OTHER; await connection.connectIdentity({ bin: OTHER });
  page.resolve({ key: 'ecb', bin: BIN, offset: 20, limit: 50, records: olderEcb(20, 25) }); await loading;
  const ecb = connection.state.records.sections.find(s => s.key === 'ecb');
  assert.equal(connection.state.records.bin, OTHER);
  assert.equal(ecb.records.length, 20); assert.equal(ecb.paging, undefined);

  const second = deferred();
  const refreshing = createBuildingConnection({ onState() {}, api: { getBuildingRecords: async () => snapshot(), getRecordPage: () => second.promise } });
  await refreshing.connectIdentity({ bin: BIN });
  const pending = refreshing.loadMoreRecords('ecb');
  await refreshing.retry();   // "Refresh official records" replaces the snapshot
  second.resolve({ key: 'ecb', bin: BIN, offset: 20, limit: 50, records: olderEcb(20, 25) }); await pending;
  assert.equal(refreshing.state.records.sections.find(s => s.key === 'ecb').records.length, 20);

  const third = deferred();
  const clearing = createBuildingConnection({ onState() {}, api: { getBuildingRecords: async () => snapshot(), getRecordPage: () => third.promise } });
  await clearing.connectIdentity({ bin: BIN });
  const late = clearing.loadMoreRecords('ecb');
  clearing.clear(); third.resolve({ key: 'ecb', bin: BIN, offset: 20, limit: 50, records: olderEcb(20, 25) }); await late;
  assert.equal(clearing.state.records, null);
});

test('a failed page keeps the loaded records, explains itself and can be retried; other sources are untouched', async () => {
  let attempt = 0;
  const states = [];
  const connection = createBuildingConnection({ onState: state => states.push(state), api: {
    getBuildingRecords: async () => snapshot(),
    getRecordPage: async (key, bin, { offset }) => {
      if (++attempt === 1) throw Object.assign(new Error('busy'), { code: 'RATE_LIMITED' });
      return { key, bin, offset, limit: 50, records: olderEcb(offset, 25) };
    },
  } });
  await connection.connectIdentity({ bin: BIN });
  const before = connection.state.records.sections.filter(s => s.key !== 'ecb');
  await connection.loadMoreRecords('ecb');
  let ecb = connection.state.records.sections.find(s => s.key === 'ecb');
  assert.equal(ecb.records.length, 20);
  assert.match(ecb.paging.error, /busy/);
  assert.equal(ecb.paging.loading, false);
  assert.deepEqual(connection.state.records.sections.filter(s => s.key !== 'ecb'), before);
  // a double press while a page is loading sends one request
  const first = connection.loadMoreRecords('ecb'), duplicate = connection.loadMoreRecords('ecb');
  await Promise.all([first, duplicate]);
  ecb = connection.state.records.sections.find(s => s.key === 'ecb');
  assert.equal(attempt, 2);
  assert.equal(ecb.records.length, 45); assert.equal(ecb.paging.error, null);
  assert.ok(states.some(s => s.records?.sections.find(x => x.key === 'ecb')?.paging?.loading), 'loading is published for the panel');
  await flush();
});

test('sources that failed, are empty, or are unknown never page', async () => {
  let calls = 0;
  const report = snapshot();
  report.sections[1] = { key: 'dob', label: 'DOB BIS', status: 'error', total: null, counts: [], records: [] };
  const connection = createBuildingConnection({ onState() {}, api: { getBuildingRecords: async () => report, getRecordPage: async () => { calls++; return null; } } });
  await connection.connectIdentity({ bin: BIN });
  for (const key of ['dob', 'hpd', 'missing']) await connection.loadMoreRecords(key);
  assert.equal(calls, 0);
});

test('refreshing official records invalidates cached older-page resolution statuses for that BIN', async () => {
  let pageCalls = 0, resolved = false;
  globalThis.fetch = async raw => {
    const url = new URL(raw);
    if (url.searchParams.has('$group')) return response([]);
    pageCalls++;
    return response([ecbRow(20, resolved ? 'RESOLVE' : 'ACTIVE')]);
  };
  assert.equal((await getRecordPage('ecb', BIN, { offset: 20 })).records[0].statusState, 'active');
  resolved = true;
  assert.equal((await getRecordPage('ecb', BIN, { offset: 20 })).records[0].statusState, 'active');
  assert.equal(pageCalls, 1);
  await getBuildingRecords(BIN, { force: true });
  assert.equal((await getRecordPage('ecb', BIN, { offset: 20 })).records[0].statusState, 'resolved');
  assert.equal(pageCalls, 2);
});
