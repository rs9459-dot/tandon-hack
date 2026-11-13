import { FLATBUSH_CASE } from './cases.js';
import { publishedStatusState } from './nyc-api.js';

// A transparent product triage rule, not an engineering assessment or NYC grade.
export const RATING_VERSION = 'records-review-v1';
export const RATING_LEVELS = Object.freeze([
  { code: 'U', label: 'Unrated', description: 'Not enough current, matched source data to assign a lower review priority.' },
  { code: 'A', label: 'No flagged records in checked sources', description: 'The checked feeds returned no rule triggers. This does not establish safety.' },
  { code: 'B', label: 'Monitor', description: 'Other active DOB records, active complaints, or nearby permit activity warrant review.' },
  { code: 'C', label: 'Priority review', description: 'The source lists an active Class 2 OATH/ECB violation.' },
  { code: 'D', label: 'Red flag', description: 'An active Class 1 OATH/ECB violation or a documented historical collapse calls for focused review.' },
  { code: 'E', label: 'Official emergency', description: 'Reserved for a verified, current official emergency notice. The connected feeds do not assign this level.' },
]);
const REQUIRED = ['dob', 'dobNow', 'ecb', 'complaints', 'hpd'];
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const validBin = value => /^[1-5]\d{6}$/.test(String(value || ''));
const statusText = value => String(value || '').trim().toUpperCase();
const classNumber = value => String(value || '').trim().match(/^(?:CLASS\s*[-:]?\s*)?([123])$/i)?.[1] || null;
const fresh = (date, now) => Number.isFinite(Date.parse(date)) && now - Date.parse(date) >= -300000 && now - Date.parse(date) <= MAX_AGE_MS;
function newYorkDay(now) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
const sourceUrl = section => {
  try { const url = new URL(section.sourceUrl); return url.protocol === 'https:' && url.hostname === 'data.cityofnewyork.us' ? url.href : null; }
  catch { return null; }
};
function stateOf(key, raw) {
  const value = statusText(raw);
  if (['dob', 'ecb', 'dobNow'].includes(key)) return publishedStatusState(key, raw);
  if (key === 'complaints') {
    if (value === 'ACTIVE') return 'active';
    if (value === 'CLOSED') return 'resolved';
  }
  if (key === 'hpd' && ['OPEN', 'CLOSE', 'CLOSED'].includes(value)) return 'context';
  return 'unknown';
}

/**
 * Rates review priority for a verified selected BIN. It never joins records by
 * proximity, adds overlapping BIS/NOW totals, or infers structural danger from
 * housing counts. `now` is injectable for reproducible historical tests.
 */
export function rateBuilding({ bin, records = null, adjacency = null, now = Date.now() } = {}) {
  bin = String(bin || ''); now = typeof now === 'number' ? now : Date.parse(now);
  const signals = [], caveats = [], evidence = [];
  const coverage = { recordsMatched: false, current: false, complete: false, checked: [], missing: [], adjacency: 'unavailable' };
  const add = (level, code, reason, source = null) => {
    signals.push({ level, code, reason });
    if (source) evidence.push(source);
  };
  if (!validBin(bin)) caveats.push('A verified NYC BIN is required; no nearby building’s records are substituted.');
  // This evidence was supplied after the incident. Do not manufacture a prior alert.
  const historyKnown = validBin(bin) && bin === FLATBUSH_CASE.bin && Number.isFinite(now) &&
    newYorkDay(now) >= FLATBUSH_CASE.checkedDate;
  if (historyKnown) {
    add('D', 'historical-collapse', `Documented collapse at ${FLATBUSH_CASE.address} on ${FLATBUSH_CASE.incidentDate}. This is retrospective case evidence, not a pre-incident alert.`,
      { label: 'Reported collapse · historical case', url: FLATBUSH_CASE.sources.find(s => s.label.startsWith('CBS'))?.url, kind: 'historical', date: FLATBUSH_CASE.incidentDate });
  }
  const matched = validBin(bin) && String(records?.bin || '') === bin && Array.isArray(records?.sections);
  if (!matched) {
    coverage.missing = [...REQUIRED];
    caveats.push(records ? 'Returned record identity is missing or does not match this BIN; those records were excluded.' : 'Official building records have not loaded.');
  } else {
    coverage.recordsMatched = true; coverage.current = fresh(records.retrievedAt, now);
    if (!coverage.current) caveats.push('Record retrieval is older than 24 hours or has no valid timestamp. Refresh before relying on the displayed status.');
    for (const key of REQUIRED) {
      const candidates = records.sections.filter(s => s?.key === key);
      const section = candidates.length === 1 ? candidates[0] : null;
      if (!section || section.status !== 'ok' || !Array.isArray(section.counts) || !Number.isSafeInteger(section.total) || section.total < 0 ||
          section.counts.some(row => !Number.isSafeInteger(row.count) || row.count < 0) || section.counts.reduce((sum, row) => sum + row.count, 0) !== section.total) {
        coverage.missing.push(key); continue;
      }
      coverage.checked.push(key);
      const states = section.counts.map(row => ({ ...row, state: stateOf(key, row.status) }));
      if (states.some(row => row.count && (row.state === 'unknown' || key === 'ecb' && row.state === 'active' && !classNumber(row.class)))) {
        coverage.missing.push(`${key}:unrecognized-status`);
      }
      const active = states.filter(row => row.state === 'active' && row.count > 0);
      const source = { label: section.label || key, url: sourceUrl(section), kind: 'agency-records', retrievedAt: records.retrievedAt };
      if (key === 'ecb') {
        for (const [number, level] of [['1', 'D'], ['2', 'C']]) {
          const count = active.filter(row => classNumber(row.class) === number).reduce((sum, row) => sum + row.count, 0);
          if (count) add(level, `active-class-${number}`, `${count} OATH/ECB violation${count === 1 ? '' : 's'} marked ACTIVE and Class ${number} in the retrieved source. Review the specific conditions; this is not a finding of structural instability.`, source);
        }
        const lesser = active.filter(row => classNumber(row.class) === '3').reduce((sum, row) => sum + row.count, 0);
        if (lesser) add('B', 'active-class-3', `${lesser} active Class 3 OATH/ECB record${lesser === 1 ? '' : 's'} warrant review.`, source);
      } else if (key === 'dob' || key === 'dobNow') {
        const count = active.reduce((sum, row) => sum + row.count, 0);
        if (count) add('B', `active-${key}`, `${section.label || key}: ${count} record${count === 1 ? '' : 's'} marked active. This source total is not added to other DOB feeds.`, source);
      } else if (key === 'complaints' && active.length) {
        const count = active.reduce((sum, row) => sum + row.count, 0);
        add('B', 'active-complaints', `${count} active DOB complaint${count === 1 ? '' : 's'} warrant follow-up. Complaints are reports, not confirmed findings.`, source);
      }
      // HPD Open/Close counts are context only and never increase this rating.
    }
    if (coverage.missing.length) caveats.push('One or more source feeds, totals, or status classifications are unavailable. Missing data is not a clean record.');
  }

  const adjacencyMatched = validBin(bin) && String(adjacency?.bin || '') === bin;
  if (adjacencyMatched) {
    coverage.adjacency = adjacency.status || 'unavailable';
    if (!fresh(adjacency.retrievedAt, now)) coverage.adjacency = 'stale';
    if (!Array.isArray(adjacency.items) || adjacency.items.some(item => item.verified !== true || item.activity === 'unknown' ||
        !validBin(item.bin) || !Number.isFinite(item.distanceMeters))) coverage.adjacency = 'partial';
    const permits = (Array.isArray(adjacency.items) ? adjacency.items : []).filter(item => item.verified === true && validBin(item.bin) && String(item.bin) !== bin &&
      item.activity === 'permit-on-file' && Number.isFinite(item.distanceMeters) && item.distanceMeters >= 0 && item.distanceMeters <= 100 && sourceUrl(item));
    if (permits.length) add('B', 'nearby-permit-activity', 'Nearby permit activity is on file within 100 m. This is context to monitor, not proof of adjoining work, work happening now, or a hazard.',
      { label: 'Nearby permits · point-to-point search', url: sourceUrl(permits[0]), kind: 'nearby-permits', retrievedAt: adjacency.retrievedAt });
  }
  if (coverage.adjacency !== 'ok') caveats.push('Nearby-work coverage is missing, partial, or stale; an empty view does not establish that no work is happening.');
  caveats.push('Façade assessments, current vacate orders, current stop-work orders, and emergency notices are not comprehensive connected feeds.');
  caveats.push('This review prioritizes city records; it does not assess structural safety. Grade A is not a safety certification; grade D is not a collapse prediction.');
  coverage.complete = coverage.recordsMatched && coverage.current && coverage.missing.length === 0 && coverage.adjacency === 'ok';
  const highest = signals.reduce((code, signal) => signal.level > code ? signal.level : code, 'A');
  const code = signals.length ? highest : coverage.complete ? 'A' : 'U';
  const level = RATING_LEVELS.find(level => level.code === code);
  return {
    version: RATING_VERSION, bin: validBin(bin) ? bin : null, code, label: level.label,
    reasons: signals.length ? signals.map(signal => signal.reason) : [code === 'A' ? 'No rule triggers were found in the checked source snapshots.' : 'Insufficient matched, current source coverage to assign a lower review priority.'],
    signals, caveats, evidence, coverage, retrospective: historyKnown,
  };
}
