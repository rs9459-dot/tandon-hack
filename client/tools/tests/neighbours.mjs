import test from 'node:test';
import assert from 'node:assert/strict';
import { nearbyModelRecords, sectionsByBin, neighbourGrade, permitsByBin, sortNeighbours, summariseNeighbours, loadNeighbourGrades, NEIGHBOUR_SOURCES } from '../../src/explorer/neighbours.js';
import { rateBuilding } from '../../src/explorer/rating.js';

const NOW = Date.parse('2026-11-12T20:00:00Z'), STAMP = new Date(NOW).toISOString();
const ok = rows => ({ status: 'ok', sourceUrl: 'https://data.cityofnewyork.us/resource/x.json', rows });
const allOk = (extra = {}) => Object.fromEntries(NEIGHBOUR_SOURCES.map(source => [source.key, ok(extra[source.key] || [])]));
const grade = (bin, responses) => neighbourGrade(rateBuilding({ bin, records: sectionsByBin([bin], responses, STAMP).get(bin), now: NOW }));

test('nearby model records exclude the selected building, respect the radius and cap, nearest first', () => {
  const selected = { id: 's', x: 0, z: 0 };
  const records = [selected, { id: 'far', x: 200, z: 0 }, { id: 'b', x: 30, z: 40 }, { id: 'a', x: 10, z: 0 }, { id: 'c', x: 0, z: 79 }];
  assert.deepEqual(nearbyModelRecords(records, selected, 80).map(item => item.record.id), ['a', 'b', 'c']);
  assert.deepEqual(nearbyModelRecords(records, selected, 80, 1).map(item => item.record.id), ['a']);
});

test('grouped rows are split per building and never shared between BINs', () => {
  const sections = sectionsByBin(['3000001', '3000002'], allOk({ complaints: [{ bin: '3000001', status: 'ACTIVE', count: '2' }] }), STAMP);
  assert.equal(sections.get('3000001').sections.find(s => s.key === 'complaints').total, 2);
  assert.equal(sections.get('3000002').sections.find(s => s.key === 'complaints').total, 0);
});

test('an active Class 1 ECB violation grades D and Class 2 grades C', () => {
  assert.equal(grade('3000001', allOk({ ecb: [{ bin: '3000001', ecb_violation_status: 'ACTIVE', severity: 'CLASS - 1', count: '1' }] })), 'D');
  assert.equal(grade('3000001', allOk({ ecb: [{ bin: '3000001', ecb_violation_status: 'ACTIVE', severity: 'CLASS - 2', count: '1' }] })), 'C');
});

test('active complaints grade B; resolved records and open housing violations do not raise the grade', () => {
  assert.equal(grade('3000001', allOk({ complaints: [{ bin: '3000001', status: 'ACTIVE', count: '1' }] })), 'B');
  assert.equal(grade('3000001', allOk({ complaints: [{ bin: '3000001', status: 'CLOSED', count: '4' }], hpd: [{ bin: '3000001', violationstatus: 'Open', class: 'C', count: '50' }] })), 'OK');
});

test('a failed source means not fully checked, never a clean result', () => {
  const responses = { ...allOk(), ecb: { status: 'error', sourceUrl: null } };
  assert.equal(grade('3000001', responses), 'U');
  assert.equal(grade('3000001', allOk({ dob: [{ bin: '3000001', violation_category: 'SOMETHING NEW', count: '1' }] })), 'U');
});

test('only verified permits on file count as construction, grouped by BIN', () => {
  const permits = permitsByBin({ items: [
    { bin: '3000001', verified: true, activity: 'permit-on-file', type: 'Demolition · Full', address: '1 A ST' },
    { bin: '3000001', verified: true, activity: 'permit-on-file', type: 'Plumbing' },
    { bin: '3000002', verified: true, activity: 'expired', type: 'Plumbing' },
    { bin: '3000003', verified: false, activity: 'permit-on-file', type: 'Plumbing' },
  ] });
  assert.deepEqual([...permits.keys()], ['3000001']);
  assert.deepEqual(permits.get('3000001'), { count: 2, types: ['Demolition · Full', 'Plumbing'], demolition: true, address: '1 A ST' });
});

test('neighbours sort by grade, then permit, then distance, and summarise by grade', () => {
  const results = [{ grade: 'OK', distance: 5 }, { grade: 'B', distance: 30 }, { grade: 'B', distance: 40, permit: {} }, { grade: 'D', distance: 70 }, { grade: 'U', distance: 1 }];
  assert.deepEqual(sortNeighbours(results).map(r => `${r.grade}${r.distance}`), ['D70', 'B40', 'B30', 'OK5', 'U1']);
  const summary = summariseNeighbours(results);
  assert.equal(summary.total, 5); assert.equal(summary.counts.B, 2); assert.equal(summary.permits, 1);
});

test('no candidates makes no requests', async () => {
  let calls = 0;
  const outcome = await loadNeighbourGrades({ selected: { id: 's', x: 0, z: 0 }, selectedBin: '3000001', candidates: [], adjacency: null }, { fetchRows: async () => { calls++; return []; } });
  assert.deepEqual(outcome, { results: [], unmatched: 0 }); assert.equal(calls, 0);
});

test('when no footprint matches, neighbours are reported unmatched and no record queries run', async () => {
  const urls = [];
  const candidates = [{ record: { id: 'n', x: 20, z: 0, footprint: [[15, -5], [25, -5], [25, 5], [15, 5]], holes: [] }, distance: 20 }];
  const outcome = await loadNeighbourGrades({ selected: { id: 's', x: 0, z: 0 }, selectedBin: '3000001', candidates, adjacency: null }, { fetchRows: async url => { urls.push(url); return []; }, now: NOW });
  assert.deepEqual(outcome, { results: [], unmatched: 1 });
  assert.equal(urls.length, 1); assert.match(decodeURIComponent(urls[0]), /within_circle\(the_geom/);
});
