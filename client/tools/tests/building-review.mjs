import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewBuildingRecords } from '../../src/explorer/building-review.js';

const bin = '1001004';
const sourceKeys = ['dob', 'dobNow', 'ecb', 'complaints', 'hpd'];
const record = (id, fields = {}) => ({ bin, id: String(id), status: 'Active', statusState: 'active', description: 'Failure to file periodic elevator inspection', date: '2026-10-29', ...fields });
const section = (key, records = [], extra = {}) => ({ key, label: key, sourceUrl: `https://data.cityofnewyork.us/resource/${key}.json`, status: 'ok', total: records.length, records, ...extra });
const snapshot = (...overrides) => ({ bin, retrievedAt: '2026-11-13T00:00:00Z', sections: sourceKeys.map(key => overrides.find(section => section.key === key) || section(key)) });

test('automatically reads older pages and finds active conditions beyond the recent preview', async () => {
  const initial = Array.from({ length: 20 }, (_, index) => record(index, { status: 'RESOLVE' }));
  const events = [], calls = [];
  const result = await reviewBuildingRecords(snapshot(section('ecb', initial, { total: 22, statusSummary: { active: 1, resolved: 21, unknown: 0 } })), {
    onProgress: value => events.push(value),
    loadPage: async (requestedBin, key, options) => {
      calls.push({ bin: requestedBin, key, offset: options.offset });
      return [record('20', { description: 'Loose masonry at exterior wall' }), record('21', { status: 'RESOLVE' })];
    },
  });
  assert.deepEqual(calls, [{ bin, key: 'ecb', offset: 20 }]);
  assert.equal(result.status, 'complete');
  const ecb = result.sections.find(source => source.key === 'ecb');
  assert.equal(ecb.reviewed, 22);
  assert.equal(ecb.themes[0].key, 'exterior');
  assert.match(result.summary, /Loose masonry at exterior wall.*Active in city records/);
  assert.equal(events[0].status, 'reviewing');
  assert.equal(events[0].sections.find(source => source.key === 'ecb').reviewed, 20);
});

test('source totals stay separate and exact record links accompany retained originals', async () => {
  const exactUrl = 'https://data.cityofnewyork.us/resource/3h2n-5cm9.json?exact=1';
  const result = await reviewBuildingRecords(snapshot(section('dob', [record('x', { sourceUrl: exactUrl })]), section('dobNow', [record('x')])));
  assert.equal(result.status, 'complete');
  assert.equal(result.total, undefined);
  assert.equal(result.sections.find(source => source.key === 'dob').themes[0].examples[0].sourceUrl, exactUrl);
  assert.equal(result.sections.find(source => source.key === 'dobNow').reviewed, 1);
  assert.ok(result.limitations.some(text => /overlap/.test(text)));
});

test('paid or certified records stay active and unfamiliar statuses remain unknown', async () => {
  const result = await reviewBuildingRecords(snapshot(section('ecb', [record('paid', { certificationStatus: 'ACCEPTED', hearingStatus: 'PAID IN FULL' }), record('unknown', { status: 'NOT ACTIVE', statusState: 'resolved' })])));
  const ecb = result.sections.find(source => source.key === 'ecb');
  assert.deepEqual(ecb.reviewedStatusSummary, { active: 1, resolved: 0, unknown: 1 });
  assert.match(ecb.themes[0].unknownExamples[0].status, /unconfirmed/);
});

test('duplicates, premature end and count drift never appear as a complete scan', async () => {
  const duplicate = await reviewBuildingRecords(snapshot(section('ecb', [record('one')], { total: 2 })), { loadPage: async () => [record('one')] });
  assert.equal(duplicate.status, 'partial');
  assert.ok(duplicate.sections.find(source => source.key === 'ecb').limitations.some(text => /Repeated record IDs/.test(text)));
  const ended = await reviewBuildingRecords(snapshot(section('ecb', [record('one')], { total: 2 })), { loadPage: async () => [] });
  assert.equal(ended.status, 'partial');
  const drift = await reviewBuildingRecords(snapshot(section('ecb', [record('one')], { statusSummary: { active: 0, resolved: 1, unknown: 0 } })));
  assert.equal(drift.status, 'partial');
  assert.ok(drift.sections.find(source => source.key === 'ecb').limitations.some(text => /statuses differ/.test(text)));
});

test('a failed older page preserves reviewed evidence and reports an incomplete source', async () => {
  const result = await reviewBuildingRecords(snapshot(section('ecb', [record('one')], { total: 21 })), { loadPage: async () => { throw new Error('NYC returned HTTP 503.'); } });
  const ecb = result.sections.find(source => source.key === 'ecb');
  assert.equal(result.status, 'partial');
  assert.equal(ecb.total, 21);
  assert.equal(ecb.reviewed, 1);
  assert.equal(ecb.themes[0].active, 1);
  assert.match(ecb.limitations[0], /503/);
});

test('missing and failed sources stay unknown rather than zero and cannot yield complete coverage', async () => {
  const missing = await reviewBuildingRecords({ bin, sections: [section('ecb')] });
  assert.equal(missing.status, 'partial');
  assert.ok(missing.limitations.some(text => /not supplied/.test(text)));
  const failed = await reviewBuildingRecords(snapshot(section('hpd', [], { status: 'error', total: null, error: 'Service unavailable' })));
  const hpd = failed.sections.find(source => source.key === 'hpd');
  assert.equal(hpd.statusSummary, null);
  assert.equal(hpd.total, null);
  assert.equal(hpd.status, 'error');
});

test('page budget is bounded and explicitly partial', async () => {
  let calls = 0;
  const result = await reviewBuildingRecords(snapshot(section('ecb', [], { total: 100 })), { maxPagesPerSource: 2, loadPage: async () => [record(`row-${calls++}`)] });
  assert.equal(calls, 2);
  assert.equal(result.status, 'partial');
  assert.ok(result.sections.find(source => source.key === 'ecb').limitations.some(text => /2-page limit/.test(text)));
});

test('at most two source requests run concurrently', async () => {
  let inFlight = 0, peak = 0;
  const result = await reviewBuildingRecords(snapshot(...sourceKeys.map(key => section(key, [], { total: 1 }))), {
    loadPage: async () => {
      peak = Math.max(peak, ++inFlight);
      await new Promise(resolve => setTimeout(resolve, 5));
      inFlight--;
      return [record('one')];
    },
  });
  assert.equal(peak, 2);
  assert.equal(result.status, 'complete');
});

test('abort cancels an uncooperative loader promptly with no stale progress', async () => {
  const controller = new AbortController();
  let completePage, events = 0;
  const pending = reviewBuildingRecords(snapshot(section('ecb', [], { total: 1 })), {
    signal: controller.signal, onProgress: () => events++,
    loadPage: () => new Promise(resolve => { completePage = resolve; }),
  });
  await Promise.resolve(); await Promise.resolve();
  controller.abort();
  await assert.rejects(pending, error => error.name === 'AbortError');
  const before = events;
  completePage([record('one')]);
  await Promise.resolve(); await Promise.resolve();
  assert.equal(events, before);
});

test('records from a different BIN are rejected rather than entering the summary', async () => {
  const result = await reviewBuildingRecords(snapshot(section('ecb', [], { total: 1 })), { loadPage: async () => [record('wrong', { bin: '3120364', description: 'OTHER BUILDING CONDITION' })] });
  assert.equal(result.status, 'partial');
  const ecb = result.sections.find(source => source.key === 'ecb');
  assert.equal(ecb.reviewed, 0);
  assert.match(ecb.limitations[0], /matched to this building/);
  assert.doesNotMatch(result.summary, /OTHER BUILDING/);
});

test('negated findings and unknown type codes retain uncertainty', async () => {
  const result = await reviewBuildingRecords(snapshot(section('ecb', [record('no', { description: 'NO STRUCTURAL DAMAGE OBSERVED', status: 'RESOLVE' })]), section('dobNow', [record('opaque', { description: 'X-1234', violationType: 'X-1234', status: 'NOT ACTIVE' })])));
  assert.match(result.sections.find(source => source.key === 'ecb').summary, /No structural damage observed/);
  assert.match(result.sections.find(source => source.key === 'dobNow').summary, /does not explain the specific condition.*unconfirmed/);
});

test('digest prioritizes active Class 1 and structural records over filing and housing volume', async () => {
  const result = await reviewBuildingRecords(snapshot(
    section('dob', [record('filing')]),
    section('dobNow', [record('energy', { description: 'Failure to file benchmarking report of energy use' })]),
    section('hpd', [record('housing', { status: 'Open', description: 'Roach infestation' })]),
    section('ecb', [record('critical', { class: 'Class 1', description: 'Missing shoring during excavation' })], { statusSummary: { active: 1, resolved: 0, unknown: 0 } }),
  ));
  assert.match(result.summary, /^ecb reports 1 active\/open and 0 resolved\/closed/);
  assert.match(result.summary, /Missing shoring during excavation/);
  assert.equal(result.sections.find(source => source.key === 'ecb').themes[0].examples[0].classification, 'Class 1');
  assert.doesNotMatch(result.summary, /building is unsafe|will collapse/i);
});

test('published full-source counts never masquerade as counts of narratives reviewed so far', async () => {
  const events = [];
  const result = await reviewBuildingRecords(snapshot(section('ecb', [record('one')], { total: 79, statusSummary: { active: 79, resolved: 0, unknown: 0 } })), { maxPagesPerSource: 0, onProgress: value => events.push(value) });
  assert.equal(result.status, 'partial');
  assert.match(result.summary, /ecb reports 79 active\/open/);
  assert.match(result.summary, /only the records read so far/);
  assert.equal(result.sections.find(source => source.key === 'ecb').reviewed, 1);
  assert.equal(result.sections.find(source => source.key === 'ecb').themes[0].active, 1);
  assert.ok(events.every(event => event.sections.find(source => source.key === 'ecb').reviewed === 1));
});
