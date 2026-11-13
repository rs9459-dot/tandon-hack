// Change detection between published-record snapshots (issue #8). Fixtures are synthetic and BIN-scoped; they
// assert nothing about real properties. No network: delivery is a dry run over drafted text.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffSnapshots, draftAlert, snapshotFromRecords, unsentChanges, statusState, DEFAULT_MAX_SNAPSHOT_AGE_MS } from '../../src/explorer/record-changes.js';

const BIN = '3120364';
const url = key => `https://data.cityofnewyork.us/resource/${key}.json?%24where=bin%3D%27${BIN}%27`;
const ok = (key, records, { total = records.length, label = key } = {}) =>
  ({ key, label, status: 'ok', sourceUrl: url(key), total, records: records.map(([id, status, date = '2026-11-01']) => ({ id, status, date })) });
const failed = key => ({ key, label: key, status: 'error', sourceUrl: url(key), error: 'NYC data service is busy.' });
const records = (retrievedAt, sections) => ({ bin: BIN, retrievedAt, sections });
const quiet = keys => keys.map(key => ok(key, []));
const T0 = '2026-11-11T12:00:00.000Z', T1 = '2026-11-12T12:00:00.000Z', NOW = Date.parse('2026-11-12T13:00:00.000Z');
const snap = (at, sections) => snapshotFromRecords(records(at, sections));

test('complete snapshots report new, resolved, reopened and unpublished records with sources and both timestamps', () => {
  const before = snap(T0, [ok('ecb', [['E1', 'ACTIVE'], ['E2', 'RESOLVE'], ['E3', 'ACTIVE']]), ok('hpd', [['H1', 'Open']]), ...quiet(['dob', 'dobNow', 'complaints'])]);
  const after = snap(T1, [ok('ecb', [['E1', 'RESOLVE'], ['E2', 'ACTIVE'], ['E4', 'ACTIVE', '2026-11-12']]), ok('hpd', [['H1', 'Open']]), ...quiet(['dob', 'dobNow', 'complaints'])]);
  const diff = diffSnapshots(before, after, { now: NOW });
  assert.equal(diff.comparable, true); assert.equal(diff.stale, false);
  const kinds = Object.fromEntries(diff.changes.map(c => [`${c.sourceKey}:${c.recordId}`, c.kind]));
  assert.deepEqual(kinds, { 'ecb:E1': 'resolved', 'ecb:E2': 'reopened', 'ecb:E4': 'new-record', 'ecb:E3': 'no-longer-published' });
  for (const change of diff.changes) {
    assert.equal(change.sourceUrl, url('ecb'));
    assert.equal(change.previousRetrievedAt, T0); assert.equal(change.retrievedAt, T1);
  }
  assert.equal(diff.sources.hpd.state, 'unchanged');
  assert.equal(diff.sources.ecb.state, 'changed');
});

test('a failed source in either snapshot is unknown, never "no change", and suppresses record-level claims', () => {
  const before = snap(T0, [ok('ecb', [['E1', 'ACTIVE']]), ...quiet(['dob', 'dobNow', 'complaints', 'hpd'])]);
  const after = snap(T1, [failed('ecb'), ...quiet(['dob', 'dobNow', 'complaints', 'hpd'])]);
  const diff = diffSnapshots(before, after, { now: NOW });
  assert.equal(diff.sources.ecb.state, 'unknown');
  assert.deepEqual(diff.changes.map(c => c.kind), ['source-unknown']);
  assert.match(diff.changes[0].reason, /busy/);
  // A source missing from the snapshot altogether is also unknown.
  const missing = diffSnapshots(before, snap(T1, quiet(['dob', 'dobNow', 'complaints', 'hpd'])), { now: NOW });
  assert.equal(missing.sources.ecb.state, 'unknown');
});

test('truncated previews never claim a resolution or a disappearance, only newer records and count changes', () => {
  const before = snap(T0, [ok('hpd', [['H9', 'Open', '2026-11-05'], ['H8', 'Open', '2026-11-04']], { total: 40 }), ...quiet(['dob', 'dobNow', 'complaints', 'ecb'])]);
  const after = snap(T1, [ok('hpd', [['H10', 'Open', '2026-11-12'], ['H9', 'Open', '2026-11-05']], { total: 41 }), ...quiet(['dob', 'dobNow', 'complaints', 'ecb'])]);
  const diff = diffSnapshots(before, after, { now: NOW });
  const hpd = diff.changes.filter(c => c.sourceKey === 'hpd').map(c => `${c.kind}:${c.recordId}`);
  assert.deepEqual(hpd, ['new-record:H10', 'count-changed:null']);   // H8 fell out of the preview: not reported
  assert.equal(diff.sources.hpd.complete, false);
  // An older record that only now entered the preview is not "new".
  const older = snap(T1, [ok('hpd', [['H7', 'Open', '2026-10-01'], ['H9', 'Open', '2026-11-05']], { total: 40 }), ...quiet(['dob', 'dobNow', 'complaints', 'ecb'])]);
  assert.equal(diffSnapshots(before, older, { now: NOW }).changes.length, 0);
});

test('identity: snapshots of different or unverified BINs are not comparable', () => {
  const a = snap(T0, quiet(['ecb'])), b = { ...snap(T1, quiet(['ecb'])), bin: '3120365' };
  assert.equal(diffSnapshots(a, b, { now: NOW }).comparable, false);
  assert.equal(diffSnapshots({ ...a, bin: '0000000' }, { ...a, bin: '0000000' }, { now: NOW }).comparable, false);
  assert.equal(draftAlert({ diff: diffSnapshots(a, b, { now: NOW }) }), null);
});

test('duplicate record IDs or a repeated source make that source unknown', () => {
  const before = snap(T0, [ok('ecb', [['E1', 'ACTIVE']]), ...quiet(['dob', 'dobNow', 'complaints', 'hpd'])]);
  const dupIds = snap(T1, [ok('ecb', [['E1', 'ACTIVE'], ['E1', 'RESOLVE']]), ...quiet(['dob', 'dobNow', 'complaints', 'hpd'])]);
  assert.equal(diffSnapshots(before, dupIds, { now: NOW }).sources.ecb.state, 'unknown');
  const dupSource = snap(T1, [ok('ecb', []), ok('ecb', []), ...quiet(['dob', 'dobNow', 'complaints', 'hpd'])]);
  assert.equal(diffSnapshots(before, dupSource, { now: NOW }).sources.ecb.state, 'unknown');
});

test('only official NYC Open Data source links are accepted', () => {
  const before = snap(T0, [ok('ecb', []), ...quiet(['dob', 'dobNow', 'complaints', 'hpd'])]);
  const spoofed = snap(T1, [{ ...ok('ecb', [['E1', 'ACTIVE']]), sourceUrl: 'https://example.com/ecb.json' }, ...quiet(['dob', 'dobNow', 'complaints', 'hpd'])]);
  assert.equal(diffSnapshots(before, spoofed, { now: NOW }).sources.ecb.state, 'unknown');
});

test('stale or future snapshots are flagged and the alert says so', () => {
  const before = snap(T0, [ok('ecb', []), ...quiet(['dob', 'dobNow', 'complaints', 'hpd'])]);
  const after = snap(T1, [ok('ecb', [['E1', 'ACTIVE', '2026-11-12']]), ...quiet(['dob', 'dobNow', 'complaints', 'hpd'])]);
  const late = Date.parse(T1) + DEFAULT_MAX_SNAPSHOT_AGE_MS + 1;
  const diff = diffSnapshots(before, after, { now: late });
  assert.equal(diff.stale, true);
  assert.match(draftAlert({ diff }).text, /older than the monitoring window/);
  assert.equal(diffSnapshots(before, after, { now: Date.parse(T1) - 3600000 }).stale, true);   // retrieved "in the future"
});

test('dry-run delivery: drafts are source-backed, never judge safety, and each change is sent once', () => {
  const before = snap(T0, [ok('ecb', [['E1', 'ACTIVE']]), ...quiet(['dob', 'dobNow', 'complaints', 'hpd'])]);
  const after = snap(T1, [ok('ecb', [['E1', 'RESOLVE'], ['E2', 'ACTIVE', '2026-11-12']]), ...quiet(['dob', 'dobNow', 'complaints', 'hpd'])]);
  const diff = diffSnapshots(before, after, { now: NOW });
  const outbox = [], sent = new Set();
  const deliver = () => {   // controlled environment: an in-memory outbox, no recipients
    const { changes, keys } = unsentChanges(diff, sent);
    const alert = draftAlert({ diff, changes, address: '1321 Flatbush Avenue, Brooklyn' });
    if (alert) { outbox.push(alert); keys.forEach(k => sent.add(k)); }
  };
  deliver(); deliver();
  assert.equal(outbox.length, 1, 'a rerun over the same snapshots must not resend');
  const { subject, text } = outbox[0];
  assert.equal(subject, 'Published NYC records changed for 1321 Flatbush Avenue, Brooklyn (BIN 3120364)');
  assert.match(text, /DOB OATH\/ECB violations #E2: published status "ACTIVE"/);
  assert.match(text, /#E1 changed from "ACTIVE" to "RESOLVE"/);
  assert.match(text, /not a structural safety assessment/);
  assert.match(text, new RegExp(`Source: ${url('ecb').replace(/[.?*+^$()[\]{}|\\]/g, '\\$&')}`));
  // The change lines report agency statuses only; safety wording appears solely in the fixed disclaimer.
  for (const line of text.split('\n').filter(l => l.startsWith('- '))) assert.doesNotMatch(line, /\b(safe|unsafe|dangerous|hazard\w*)\b/i);
});

test('an unknown source is only alerted when it is the only news', () => {
  const before = snap(T0, [ok('ecb', []), ok('hpd', []), ...quiet(['dob', 'dobNow', 'complaints'])]);
  const mixed = diffSnapshots(before, snap(T1, [failed('ecb'), ok('hpd', [['H1', 'Open', '2026-11-12']]), ...quiet(['dob', 'dobNow', 'complaints'])]), { now: NOW });
  assert.deepEqual(unsentChanges(mixed).changes.map(c => c.kind), ['new-record']);
  const onlyUnknown = diffSnapshots(before, snap(T1, [failed('ecb'), ok('hpd', []), ...quiet(['dob', 'dobNow', 'complaints'])]), { now: NOW });
  assert.deepEqual(unsentChanges(onlyUnknown).changes.map(c => c.kind), ['source-unknown']);
});

test('status vocabularies: HPD and complaints map like the flags; unknown statuses stay unknown', () => {
  assert.equal(statusState('hpd', 'Open'), 'active'); assert.equal(statusState('hpd', 'Close'), 'resolved');
  assert.equal(statusState('complaints', 'CLOSED'), 'resolved');
  assert.equal(statusState('ecb', 'RESOLVE'), 'resolved');
  assert.equal(statusState('dob', 'NOT ACTIVE'), 'unknown');
  assert.equal(statusState('hpd', 'Pending'), 'unknown');
});
