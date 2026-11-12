import test from 'node:test';
import assert from 'node:assert/strict';
import { RATING_LEVELS, rateBuilding } from '../../src/explorer/rating.js';

const now = Date.parse('2026-11-12T23:00:00Z');
const bin = '1015862', fetched = new Date(now).toISOString();
const keys = ['dob', 'dobNow', 'ecb', 'complaints', 'hpd'];
const empty = key => ({ key, label: key, status: 'ok', total: 0, counts: [], records: [], sourceUrl: 'https://data.cityofnewyork.us/resource/test.json' });
const snapshot = (overrides = {}, identity = bin) => ({ bin: identity, retrievedAt: fetched, sections: keys.map(key => ({ ...empty(key), ...overrides[key] })) });
const nearby = (items = [], identity = bin) => ({ bin: identity, status: 'ok', retrievedAt: fetched, items });
const evaluate = (records = snapshot(), adjacency = nearby(), identity = bin) => rateBuilding({ bin: identity, records, adjacency, now });
const count = (status, n, severity) => ({ status, count: n, ...(severity ? { class: severity } : {}) });
const ecb = (status, severity, n = 1) => ({ total: n, counts: [count(status, n, severity)] });

test('six explicit levels reserve official emergency for a future verified feed', () => {
  assert.deepEqual(RATING_LEVELS.map(l => l.code), ['U', 'A', 'B', 'C', 'D', 'E']);
  assert.equal(rateBuilding({ bin, records: snapshot(), adjacency: nearby(), now, emergency: true }).code, 'A');
});
test('missing, failed, mismatched, stale and unknown-status records cannot receive A', () => {
  assert.equal(rateBuilding({ bin, now }).code, 'U');
  assert.equal(evaluate(snapshot({ dob: { status: 'error' } })).code, 'U');
  assert.equal(evaluate(snapshot({}, '3120364')).code, 'U');
  assert.equal(evaluate({ ...snapshot(), retrievedAt: '2026-11-10T23:00:00Z' }).code, 'U');
  assert.equal(evaluate(snapshot({ dob: { total: 1, counts: [count('Unrecognized', 1)] } })).code, 'U');
  assert.equal(evaluate(snapshot(), null).code, 'U');
  assert.equal(evaluate(snapshot(), { ...nearby(), status: 'partial' }).code, 'U');
});
test('complete checked snapshots can yield A without certifying safety', () => {
  const result = evaluate();
  assert.equal(result.code, 'A'); assert.equal(result.coverage.complete, true);
  assert.match(result.caveats.join(' '), /not a safety certification/);
});
test('active ECB Classes 1, 2, 3 map to D, C, B and resolved Class 1 does not escalate', () => {
  for (const [severity, expected] of [['CLASS - 1', 'D'], ['2', 'C'], ['Class 3', 'B']]) {
    assert.equal(evaluate(snapshot({ ecb: ecb('ACTIVE', severity) })).code, expected);
  }
  assert.equal(evaluate(snapshot({ ecb: ecb('RESOLVE', '1', 98) })).code, 'A');
  assert.equal(evaluate(snapshot({ ecb: { ...ecb('RESOLVE', '1'), statusSummary: { active: 1 } } })).code, 'A', 'Raw source status outranks a cached derived summary');
});
test('partial or stale coverage preserves positive red-flag evidence with caveats', () => {
  const result = evaluate({ ...snapshot({ ecb: ecb('ACTIVE', '1'), dob: { status: 'error' } }), retrievedAt: '2026-11-10T23:00:00Z' });
  assert.equal(result.code, 'D'); assert.equal(result.coverage.complete, false);
  assert.match(result.caveats.join(' '), /older than 24 hours/);
});
test('98 HPD violations never determine a structural review red flag', () => {
  const result = evaluate(snapshot({ hpd: { total: 98, counts: [count('Open', 98, 'C')] } }));
  assert.equal(result.code, 'A'); assert.equal(result.signals.length, 0);
});
test('Flatbush D is retrospective source-backed history and not an invented earlier prediction', () => {
  const result = rateBuilding({ bin: '3120364', now });
  assert.equal(result.code, 'D'); assert.equal(result.retrospective, true);
  assert.match(result.reasons.join(' '), /retrospective/);
  assert.ok(result.evidence.some(e => e.kind === 'historical' && e.url.startsWith('https://www.cbsnews.com/')));
  assert.equal(rateBuilding({ bin: '3120364', now: '2026-11-10T23:00:00Z' }).code, 'U');
  assert.equal(rateBuilding({ bin: '3430674', now }).code, 'U');
});
test('positive overlapping BIS and NOW records are not summed into a higher grade', () => {
  const result = evaluate(snapshot({ dob: { total: 100, counts: [count('V-DOB VIOLATION - ACTIVE', 100)] }, dobNow: { total: 100, counts: [count('Active', 100)] } }));
  assert.equal(result.code, 'B'); assert.equal(result.signals.length, 2);
  assert.ok(result.reasons.every(reason => reason.includes('100') && !reason.includes('200')));
});
test('negated and unknown DOB categories cannot create active flags or clean grades', () => {
  for (const status of ['NOT ACTIVE', 'NO LONGER ACTIVE', 'NOT RESOLVED', 'NOT DISMISSED',
    'V-DOB VIOLATION - NOT ACTIVE', 'NEW CATEGORY ACTIVE']) {
    const result = evaluate(snapshot({ dob: { total: 1, counts: [count(status, 1)] } }));
    assert.equal(result.code, 'U', status);
    assert.equal(result.signals.length, 0, status);
    assert.ok(result.coverage.missing.includes('dob:unrecognized-status'), status);
  }
  for (const status of ['V*-DOB VIOLATION - Resolved', 'V*-DOB VIOLATION - DISMISSED',
    'VW*-VIOLATION - WORK W/O PERMIT DISMISSED']) {
    assert.equal(evaluate(snapshot({ dob: { total: 1, counts: [count(status, 1)] } })).code, 'A', status);
  }
});
test('active complaints trigger only follow-up and not a confirmed hazard grade', () => {
  const result = evaluate(snapshot({ complaints: { total: 4, counts: [count('ACTIVE', 4)] } }));
  assert.equal(result.code, 'B'); assert.match(result.reasons[0], /not confirmed findings/);
});
test('nearby permits are monitor context only and never prove adjacent active work', () => {
  const item = { bin: '1000002', verified: true, activity: 'permit-on-file', distanceMeters: 30, sourceUrl: 'https://data.cityofnewyork.us/resource/test.json' };
  const result = evaluate(snapshot(), nearby([item]));
  assert.equal(result.code, 'B'); assert.match(result.reasons[0], /not proof of adjoining work/);
  for (const bad of [{ ...item, activity: 'expired' }, { ...item, distanceMeters: 101 }, { ...item, bin }]) {
    assert.equal(evaluate(snapshot(), nearby([bad])).code, 'A');
  }
  assert.equal(evaluate(snapshot(), nearby([{ ...item, verified: false }])).code, 'U');
  assert.equal(evaluate(snapshot(), nearby([{ ...item, activity: 'unknown' }])).code, 'U');
  assert.equal(evaluate(snapshot(), nearby([item], '3430674')).code, 'U', 'Neighbor query identity must match selected BIN');
});
test('invalid counts and duplicate source sections cannot manufacture clean or hazard grades', () => {
  assert.equal(evaluate(snapshot({ ecb: { total: 1, counts: [count('ACTIVE', -1, '1')] } })).code, 'U');
  const rows = snapshot(); rows.sections.push(empty('ecb'));
  assert.equal(evaluate(rows).code, 'U');
});
