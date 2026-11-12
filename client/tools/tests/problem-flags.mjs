import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveProblemFlags } from '../../src/explorer/problem-flags.js';

const bin = '1015862', now = Date.parse('2026-11-12T23:00:00Z'), stamp = new Date(now).toISOString();
const keys = ['dob', 'dobNow', 'ecb', 'complaints', 'hpd'];
const url = 'https://data.cityofnewyork.us/resource/test.json';
const section = (key, extra = {}) => ({ key, label: key, status: 'ok', sourceUrl: url, total: 0, counts: [], records: [], ...extra });
const snapshot = (overrides = {}) => ({ bin, retrievedAt: stamp, sections: keys.map(key => section(key, overrides[key])) });
const nearby = (items = []) => ({ bin, status: 'ok', retrievedAt: stamp, items });
const run = (records = snapshot(), adjacency = nearby(), extras = {}) => deriveProblemFlags({ bin, records, adjacency, now, ...extras });
const active = (status = 'ACTIVE', description = 'Unsafe structural wall', id = 'r1') => ({ total: 1, counts: [{ status, count: 1 }], records: [{ id, status, description, date: '2026-11-01' }] });

test('no records or mismatched identity never creates review flags', () => {
  for (const records of [null, { ...snapshot({ dobNow: active() }), bin: '3120364' }]) {
    const result = run(records);
    assert.equal(result.counts.review, 0);
    assert.ok(result.flags.some(f => f.id === 'records-unavailable'));
  }
  assert.equal(run(snapshot({ dobNow: active() }), nearby(), { bin: 'bad' }).counts.review, 0);
});
test('active description flags include source, record ID, date and limits', () => {
  const result = run(snapshot({ dobNow: active() }));
  const flag = result.flags.find(f => f.category === 'structural-review');
  assert.deepEqual(flag.recordIds, ['r1']);
  assert.equal(flag.excerpts[0].date, '2026-11-01');
  assert.equal(flag.sourceUrl, url);
  assert.equal(flag.temporal, 'current-snapshot');
  assert.match(flag.detail, /does not confirm a defect/);
});
test('resolved structural records never create active review flags', () => {
  const result = run(snapshot({ dobNow: active('Resolved'), ecb: active('RESOLVE') }));
  assert.equal(result.counts.review, 0);
  assert.equal(result.flags.filter(f => f.category === 'historical').length, 2);
});
test('HPD Open is housing context and never claims structural danger from counts', () => {
  const result = run(snapshot({ hpd: { total: 98, counts: [{ status: 'Open', count: 98, class: 'C' }], records: [] } }));
  assert.equal(result.counts.review, 0);
  assert.ok(result.flags.some(f => f.category === 'housing-context' && /98/.test(f.title)));
  assert.ok(result.flags.some(f => f.id === 'hpd-limited-preview'));
});
test('complaint categories are reported with explicit text-coverage limit', () => {
  const result = run(snapshot({ complaints: active('ACTIVE', 'Complaint category 30') }));
  assert.ok(result.flags.some(f => f.id === 'complaints-active'));
  assert.ok(result.flags.some(f => f.id === 'complaint-description-coverage'));
  assert.ok(!result.flags.some(f => f.category === 'structural-review'));
});
test('truncated previews cannot imply a complete structural search', () => {
  const result = run(snapshot({ dobNow: { ...active('ACTIVE', 'Boiler filing'), total: 30, counts: [{ status: 'ACTIVE', count: 30 }], previewTruncated: true } }));
  assert.deepEqual(result.coverage.truncated, ['dobNow']);
  assert.match(result.flags.find(f => f.id === 'dobNow-limited-preview').detail, /Only 1 of 30/);
});
test('stale positives preserve their snapshot date and demand refresh', () => {
  const result = run({ ...snapshot({ dobNow: active() }), retrievedAt: '2026-11-01T12:00:00Z' });
  assert.ok(result.flags.some(f => f.id === 'stale-records'));
  assert.equal(result.flags.find(f => f.id === 'dobNow-active').temporal, 'stale-snapshot');
});
test('unknown and malformed status/count/source input cannot manufacture review flags', () => {
  for (const override of [active('Unknown'), { ...active(), total: 4 }, { ...active(), counts: [null] }, { ...active(), sourceUrl: 'https://example.com/' }]) {
    const result = run(snapshot({ dobNow: override }));
    assert.equal(result.counts.review, 0);
    assert.ok(result.coverage.missing.length);
  }
  const duplicate = snapshot({ dobNow: active() }); duplicate.sections.push(section('dobNow'));
  assert.equal(run(duplicate).counts.review, 0);
});
test('false assertions are not inferred from structural mentions or negated descriptions', () => {
  const flag = run(snapshot({ dobNow: active('ACTIVE', 'No structural damage observed') })).flags.find(f => f.category === 'structural-review');
  assert.equal(flag.title, 'Structural terms in active records');
  assert.match(flag.detail, /including any negation or correction/);
  assert.match(flag.detail, /does not confirm a defect/);
});
test('unrecognized active-like statuses and mismatched individual rows are not structural evidence', () => {
  for (const status of ['INACTIVE', 'NOT ACTIVE', 'NO LONGER ACTIVE', 'NOT RESOLVED']) {
    const result = run(snapshot({ dob: active(status) }));
    assert.equal(result.counts.review, 0);
    assert.ok(result.flags.some(flag => flag.id === 'dob-unknown-status'));
    assert.ok(!result.flags.some(flag => flag.id === 'dob-resolved'));
  }
  assert.ok(run(snapshot({ dob: active('V-DOB VIOLATION - ACTIVE') })).flags.some(flag => flag.id === 'dob-active'));
  const data = active(); data.records[0].bin = '3120364';
  assert.ok(!run(snapshot({ dobNow: data })).flags.some(f => f.category === 'structural-review'));
});
test('nearby permits stay context, expired stay expired, unverified/mismatched are excluded', () => {
  const item = { bin: '1000002', verified: true, activity: 'permit-on-file', distanceMeters: 36, sourceUrl: url, permitId: 'p1', type: 'Foundation', status: 'ISSUED' };
  const result = run(snapshot(), nearby([item]));
  assert.equal(result.counts.review, 0);
  assert.equal(result.flags.find(f => f.category === 'nearby-work').status, 'permit-on-file');
  assert.match(result.flags.find(f => f.category === 'nearby-work').detail, /does not prove work is happening/);
  assert.equal(run(snapshot(), nearby([{ ...item, activity: 'expired' }])).flags.find(f => f.category === 'nearby-work').status, 'expired');
  for (const bad of [{ ...item, bin }, { ...item, distanceMeters: 101 }, { ...item, verified: false }]) assert.ok(!run(snapshot(), nearby([bad])).flags.some(f => f.category === 'nearby-work'));
  assert.ok(!run(snapshot(), { ...nearby([item]), bin: '3120364' }).flags.some(f => f.category === 'nearby-work'));
});
test('Flatbush history cannot masquerade as a pre-incident automatic alert', () => {
  const current = run(null, null, { bin: '3120364' });
  const history = current.flags.find(f => f.id === 'documented-collapse-history');
  assert.equal(history.temporal, 'historical');
  assert.match(history.detail, /not a warning issued before/);
  assert.ok(!run(null, null, { bin: '3120364', now: Date.parse('2026-11-10T23:00:00Z') }).flags.some(f => f.id === 'documented-collapse-history'));
});
test('empty connected feeds still disclose missing structural feeds and no background alerts', () => {
  const result = run();
  assert.equal(result.counts.review, 0);
  assert.ok(result.flags.some(f => f.id === 'structural-feed-coverage'));
  assert.match(result.caveats.join(' '), /Background monitoring and outbound alerts are not connected/);
});
