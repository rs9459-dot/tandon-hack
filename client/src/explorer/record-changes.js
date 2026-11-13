// Change detection between two published-record snapshots of one BIN (issue #8, design in docs/monitoring-design.md).
// Pure: no network, storage or delivery. A future server-side monitoring job builds complete snapshots, calls
// diffSnapshots(), and drafts a message with draftAlert(); nothing here sends anything.
//
// Rules that keep alerts honest:
// - A source that failed, was truncated, or holds duplicate IDs in either snapshot is "unknown", never "no change".
// - A record missing from a later complete snapshot is "no longer published", not "resolved"; only a published status
//   moving to a resolved state is a resolution.
// - Every change carries its source link and both retrieval times. Agency events are not safety judgments.
import { publishedStatusState } from './nyc-api.js';

export const CHANGE_DETECTION_VERSION = 'record-changes-v1';
export const MONITORED_SOURCES = Object.freeze(['dob', 'dobNow', 'ecb', 'complaints', 'hpd']);
export const DEFAULT_MAX_SNAPSHOT_AGE_MS = 36 * 3600 * 1000;   // a daily job may slip; older than this is stale

const validBin = value => /^[1-5]\d{6}$/.test(String(value ?? ''));
const officialUrl = raw => {
  try { const url = new URL(raw); return url.protocol === 'https:' && url.hostname === 'data.cityofnewyork.us' ? url.href : null; }
  catch { return null; }
};
// HPD and complaints statuses are not covered by publishedStatusState(); mirror problem-flags.js for them.
export function statusState(key, status) {
  const value = String(status ?? '').trim().toUpperCase();
  if (key === 'complaints') return value === 'ACTIVE' ? 'active' : value === 'CLOSED' ? 'resolved' : 'unknown';
  if (key === 'hpd') return value === 'OPEN' ? 'active' : ['CLOSE', 'CLOSED'].includes(value) ? 'resolved' : 'unknown';
  return publishedStatusState(key, status);
}

/**
 * Build a snapshot from getBuildingRecords()-shaped data. A section counts as complete only when it loaded and
 * every record the source counted is present (the live panel's 20-record preview is usually NOT complete).
 */
export function snapshotFromRecords(result) {
  const sources = {};
  for (const section of result?.sections || []) {
    if (!section?.key) continue;
    sources[section.key] = section.key in sources
      ? { status: 'invalid', reason: 'The source appeared more than once.' }
      : toSource(section);
  }
  return { version: CHANGE_DETECTION_VERSION, bin: String(result?.bin ?? ''), retrievedAt: result?.retrievedAt ?? null, sources };
}
function toSource(section) {
  if (section.status !== 'ok') return { status: 'error', reason: section.error || 'The source could not be loaded.', sourceUrl: officialUrl(section.sourceUrl) };
  const records = Array.isArray(section.records) ? section.records : [];
  return {
    status: 'ok', sourceUrl: officialUrl(section.sourceUrl), label: section.label || section.key, total: section.total,
    complete: Number.isSafeInteger(section.total) && records.length === section.total,
    records: records.map(r => ({ id: String(r.id ?? ''), status: String(r.status ?? ''), date: r.date ?? null, class: r.class ?? null, description: r.description ?? null })),
  };
}

function checkSource(key, source) {
  if (!source) return { ok: false, reason: 'Not checked in this snapshot.' };
  if (source.status !== 'ok') return { ok: false, reason: source.reason || 'The source could not be loaded.' };
  if (!source.sourceUrl) return { ok: false, reason: 'The source link is not an official NYC Open Data URL.' };
  if (!Number.isSafeInteger(source.total) || source.total < 0) return { ok: false, reason: 'The source total is invalid.' };
  const ids = (source.records || []).map(r => r.id);
  if (ids.some(id => !id)) return { ok: false, reason: 'A record has no identifier.' };
  if (new Set(ids).size !== ids.length) return { ok: false, reason: 'Record identifiers repeat, so changes cannot be attributed.' };
  return { ok: true, complete: source.complete === true };
}
const age = (stamp, now) => { const t = Date.parse(stamp); return Number.isFinite(t) ? now - t : Infinity; };

/**
 * Compare two snapshots of the same BIN. Returns { bin, comparable, stale, sources: { key: summary }, changes }.
 * changes[] items: { key, kind, sourceKey, recordId, before, after, sourceUrl, previousRetrievedAt, retrievedAt }
 * kinds: new-record, resolved, reopened, status-changed, no-longer-published, count-changed, source-unknown.
 */
export function diffSnapshots(previous, current, { now = Date.now(), maxAgeMs = DEFAULT_MAX_SNAPSHOT_AGE_MS, sources = MONITORED_SOURCES } = {}) {
  now = typeof now === 'number' ? now : Date.parse(now);
  const bin = String(current?.bin ?? '');
  if (!validBin(bin) || String(previous?.bin ?? '') !== bin) {
    return { bin, comparable: false, stale: true, reason: 'Snapshots must belong to the same verified BIN.', sources: {}, changes: [] };
  }
  const stale = age(current.retrievedAt, now) > maxAgeMs || age(current.retrievedAt, now) < -300000;
  const stamps = { previousRetrievedAt: previous.retrievedAt ?? null, retrievedAt: current.retrievedAt ?? null };
  const summary = {}, changes = [];
  const push = (change) => changes.push({ ...change, ...stamps, key: `${bin}:${change.sourceKey}:${change.recordId ?? '*'}:${change.kind}:${change.after ?? ''}` });

  for (const key of sources) {
    const before = previous.sources?.[key], after = current.sources?.[key];
    const a = checkSource(key, before), b = checkSource(key, after);
    const sourceUrl = after?.sourceUrl || before?.sourceUrl || null;
    if (!a.ok || !b.ok) {
      summary[key] = { state: 'unknown', reason: (!b.ok ? b : a).reason };
      push({ sourceKey: key, kind: 'source-unknown', recordId: null, before: null, after: null, sourceUrl, reason: summary[key].reason });
      continue;
    }
    const prior = new Map(before.records.map(r => [r.id, r])), latest = new Map(after.records.map(r => [r.id, r]));
    let count = 0;
    for (const [id, record] of latest) {
      const old = prior.get(id);
      if (!old) {
        // In a truncated snapshot an "unseen" ID may simply have been outside the previous preview; only a newer
        // record than anything previously seen is reported as new there.
        if (a.complete || isNewerThanAll(record, before.records)) { push({ sourceKey: key, kind: 'new-record', recordId: id, before: null, after: record.status, state: statusState(key, record.status), sourceUrl, record }); count++; }
        continue;
      }
      if (old.status === record.status) continue;
      const from = statusState(key, old.status), to = statusState(key, record.status);
      const kind = from === 'active' && to === 'resolved' ? 'resolved' : from === 'resolved' && to === 'active' ? 'reopened' : 'status-changed';
      push({ sourceKey: key, kind, recordId: id, before: old.status, after: record.status, state: to, sourceUrl, record }); count++;
    }
    if (a.complete && b.complete) {
      for (const [id, record] of prior) if (!latest.has(id)) { push({ sourceKey: key, kind: 'no-longer-published', recordId: id, before: record.status, after: null, state: 'unknown', sourceUrl, record }); count++; }
    } else if (before.total !== after.total) {
      push({ sourceKey: key, kind: 'count-changed', recordId: null, before: String(before.total), after: String(after.total), sourceUrl }); count++;
    }
    summary[key] = { state: count ? 'changed' : 'unchanged', complete: a.complete && b.complete };
  }
  return { bin, comparable: true, stale, sources: summary, changes };
}
function isNewerThanAll(record, records) {
  const t = Date.parse(record.date);
  if (!Number.isFinite(t)) return false;
  return records.every(r => { const u = Date.parse(r.date); return Number.isFinite(u) && t > u; });
}

const ALERTABLE = new Set(['new-record', 'reopened', 'resolved', 'source-unknown']);
/** Drop changes already delivered (by change key) and those not worth a message; returns { changes, keys }. */
export function unsentChanges(diff, sentKeys = new Set()) {
  const changes = (diff?.changes || []).filter(c => ALERTABLE.has(c.kind) && !sentKeys.has(c.key))
    // a source that cannot be checked is only worth a message when it is the only news
    .filter((c, _, all) => c.kind !== 'source-unknown' || all.every(o => o.kind === 'source-unknown'));
  return { changes, keys: changes.map(c => c.key) };
}

const LABELS = { dob: 'DOB BIS violations', dobNow: 'DOB NOW safety violations', ecb: 'DOB OATH/ECB violations', complaints: 'DOB complaints', hpd: 'HPD housing violations' };
/**
 * Plain-text alert draft for one building. Returns null when there is nothing to say. The text states the published
 * status as the agency wrote it, links each source, and never characterises the building's safety.
 */
export function draftAlert({ diff, address = null, changes = diff?.changes || [] }) {
  if (!diff?.comparable || !changes.length) return null;
  const name = address ? `${address} (BIN ${diff.bin})` : `BIN ${diff.bin}`;
  const line = c => {
    const where = `${LABELS[c.sourceKey] || c.sourceKey}${c.recordId ? ` #${c.recordId}` : ''}`;
    if (c.kind === 'new-record') return `New ${where}: published status "${c.after}"${c.record?.date ? ` (dated ${c.record.date})` : ''}.`;
    if (c.kind === 'resolved') return `${where} changed from "${c.before}" to "${c.after}".`;
    if (c.kind === 'reopened') return `${where} changed from "${c.before}" back to "${c.after}".`;
    if (c.kind === 'source-unknown') return `${LABELS[c.sourceKey] || c.sourceKey} could not be checked: ${c.reason} Changes there are unknown.`;
    return `${where}: ${c.kind}.`;
  };
  const sources = [...new Set(changes.map(c => c.sourceUrl).filter(Boolean))];
  return {
    subject: `Published NYC records changed for ${name}`,
    text: [
      `Published NYC agency records for ${name} changed between ${diff.changes[0]?.previousRetrievedAt ?? 'the previous check'} and ${diff.changes[0]?.retrievedAt ?? 'now'}.`,
      ...(diff.stale ? ['This check is older than the monitoring window; statuses may have changed since.'] : []),
      '', ...changes.map(c => `- ${line(c)}`), '',
      'These are agency record updates, not a structural safety assessment. Missing or unchanged records do not establish that a building is safe.',
      ...sources.map(url => `Source: ${url}`),
    ].join('\n'),
    changeKeys: changes.map(c => c.key),
  };
}
