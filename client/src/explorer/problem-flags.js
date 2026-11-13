import { rateBuilding } from './rating.js';

export const PROBLEM_FLAG_VERSION = 'record-flags-v1';
const REQUIRED = ['dob', 'dobNow', 'ecb', 'complaints', 'hpd'];
const DAY = 86400000;
const validBin = value => /^[1-5]\d{6}$/.test(String(value || ''));
const text = value => String(value || '').trim();
const source = raw => {
  try { const url = new URL(raw); return url.protocol === 'https:' && url.hostname === 'data.cityofnewyork.us' ? url.href : null; }
  catch { return null; }
};
function publishedState(key, raw) {
  const value = text(raw).toUpperCase();
  if (key === 'dob') {
    if (['ACTIVE', 'V-DOB VIOLATION - ACTIVE'].includes(value)) return 'active';
    if (['RESOLVED', 'DISMISSED', 'V*-DOB VIOLATION - RESOLVED', 'V*-DOB VIOLATION - DISMISSED', 'VW*-VIOLATION - WORK W/O PERMIT DISMISSED'].includes(value)) return 'resolved';
  }
  if (['ecb', 'dobNow'].includes(key)) {
    if (value === 'ACTIVE') return 'active';
    if (['RESOLVE', 'RESOLVED', 'DISMISSED'].includes(value)) return 'resolved';
  }
  if (key === 'complaints') return value === 'ACTIVE' ? 'active' : value === 'CLOSED' ? 'resolved' : 'unknown';
  if (key === 'hpd') return value === 'OPEN' ? 'active' : ['CLOSE', 'CLOSED'].includes(value) ? 'resolved' : 'unknown';
  return 'unknown';
}
const structuralTerms = /\b(?:structural|facade|façade|collapse|collapsing|load[- ]bearing|shoring|underpinning|excavation|foundation|retaining wall|falling (?:brick|masonry|debris)|vacate order|stop[- ]work order)\b/i;
const countRows = rows => rows.reduce((sum, row) => sum + row.count, 0);

/** Flags are review prompts from published records, not inferred building hazards.
 * Record descriptions cover the loaded records only (the newest preview plus any older pages the user
 * loaded); counts cover the source query.
 * This function neither sends alerts nor changes the separate six-level rating.
 */
export function deriveProblemFlags({ bin, records = null, adjacency = null, now = Date.now() } = {}) {
  bin = String(bin || ''); now = typeof now === 'number' ? now : Date.parse(now);
  const flags = [], coverage = { matched: false, checked: [], missing: [], truncated: [], current: false, adjacency: 'unavailable' };
  const temporal = stamp => {
    const date = Date.parse(stamp), age = now - date;
    return Number.isFinite(age) && age >= -300000 && age <= DAY ? 'current-snapshot' : 'stale-snapshot';
  };
  const add = (id, category, title, detail, extra = {}) => flags.push({ id, category,
    severity: category === 'data-gap' ? 'unknown' : ['structural-review', 'agency-review'].includes(category) ? 'review' : 'context',
    title, detail, sourceKey: null, sourceUrl: null, recordIds: [], status: 'unknown', temporal: 'unknown', retrievedAt: null, ...extra });
  const gap = (id, title, detail) => add(id, 'data-gap', title, detail);
  const matched = validBin(bin) && String(records?.bin || '') === bin && Array.isArray(records?.sections);
  if (!validBin(bin)) gap('identity-unverified', 'Building identity is unverified', 'Choose an address with a verified NYC BIN. No records from nearby buildings have been substituted.');
  if (!matched) {
    coverage.missing = [...REQUIRED];
    gap('records-unavailable', records ? 'Building records do not match' : 'Building records unavailable', 'Automatic record flags need source records matched to this building. Missing data does not establish safety.');
  } else {
    coverage.matched = true; coverage.current = temporal(records.retrievedAt) === 'current-snapshot';
    if (!coverage.current) gap('stale-records', 'Refresh the record snapshot', 'The retrieval timestamp is missing, invalid, in the future, or more than 24 hours old. Any active status below is only the status in that snapshot.');
    for (const key of REQUIRED) {
      const candidates = records.sections.filter(section => section?.key === key), section = candidates.length === 1 ? candidates[0] : null;
      const url = source(section?.sourceUrl);
      if (!section || section.status !== 'ok' || !url || !Array.isArray(section.counts) || !Number.isSafeInteger(section.total) || section.total < 0 ||
          section.counts.some(row => !row || !Number.isSafeInteger(row.count) || row.count < 0) || countRows(section.counts) !== section.total) {
        coverage.missing.push(key); gap(`source-${key}`, `${section?.label || key} unavailable`, 'This source could not be checked reliably. It has not been treated as a clean record.'); continue;
      }
      coverage.checked.push(key);
      const rows = section.counts.map(row => ({ ...row, state: publishedState(key, row.status) }));
      const base = { sourceKey: key, sourceUrl: url, retrievedAt: records.retrievedAt, temporal: temporal(records.retrievedAt) };
      const active = countRows(rows.filter(row => row.state === 'active'));
      const resolved = countRows(rows.filter(row => row.state === 'resolved'));
      if (rows.some(row => row.count > 0 && row.state === 'unknown')) {
        coverage.missing.push(`${key}:status`);
        add(`${key}-unknown-status`, 'data-gap', `${section.label || key}: status needs review`, 'Some published statuses are unrecognized. Those records have not been classified as active or resolved.', base);
      }
      if (active) {
        const housing = key === 'hpd', complaint = key === 'complaints';
        add(`${key}-active`, housing ? 'housing-context' : 'agency-review',
          `${active} ${housing ? 'open housing violations' : complaint ? 'active complaints' : 'active agency records'}`,
          `${section.label || key} reports this source count. ${housing ? 'Housing conditions are shown separately and do not by themselves establish structural danger.' : complaint ? 'Complaints are reports, not confirmed findings.' : 'Review the published conditions and status; an active violation is not itself a finding of structural instability.'} Totals from overlapping sources are not combined.`,
          { ...base, status: 'active' });
      }
      if (key === 'complaints' && section.total) add('complaint-description-coverage', 'data-gap', 'Complaint descriptions use category codes',
        'The connected complaint preview supplies category codes, not detailed narratives. It cannot reliably identify structural concerns from description text.', base);
      // Text matching nominates passages for inspection only. It never asserts an
      // active order, a confirmed structural defect, or changes the grade.
      const preview = Array.isArray(section.records) ? section.records.filter(record => record && record.id &&
        (record.bin == null || String(record.bin) === bin)) : [];
      const mentions = preview.filter(record => publishedState(key, record.status) === 'active' && structuralTerms.test(text(record.description)));
      if (mentions.length) add(`${key}-structural-terms`, 'structural-review', 'Structural terms in active records',
        `${section.label || key}: ${mentions.length} loaded description${mentions.length === 1 ? '' : 's'} mention structural work, conditions, or orders. Read the original wording, including any negation or correction. This text match does not confirm a defect or a current order.`,
        { ...base, status: 'active', recordIds: [...new Set(mentions.map(record => String(record.id)))],
          excerpts: mentions.slice(0, 5).map(record => ({ id: String(record.id), date: record.date || null, text: text(record.description).slice(0, 500) })) });
      if (resolved) add(`${key}-resolved`, 'historical', `${resolved} resolved or closed records`,
        `${section.label || key} marks these records resolved or closed. They are historical context and do not establish a current hazard or certify the building's safety.`, { ...base, status: 'resolved' });
      if (section.previewTruncated || section.total > preview.length) {
        coverage.truncated.push(key);
        add(`${key}-limited-preview`, 'data-gap', `${section.label || key}: limited description coverage`,
          `Only ${preview.length} of ${section.total} record descriptions are loaded. Structural text flags cover the loaded records only; source counts cover the full query. Load older records to inspect more descriptions.`, base);
      }
    }
  }
  if (validBin(bin)) {
    const history = rateBuilding({ bin, now }).evidence.filter(item => item.kind === 'historical');
    for (const item of history) add('documented-collapse-history', 'historical', 'Documented collapse history',
      'This curated case was documented after the incident. It is retrospective evidence, not a warning issued before the collapse.',
      { sourceKey: 'curated-case', sourceUrl: item.url || null, status: 'historical', temporal: 'historical', date: item.date });
  }
  if (validBin(bin) && String(adjacency?.bin || '') === bin && Array.isArray(adjacency?.items)) {
    coverage.adjacency = temporal(adjacency.retrievedAt) === 'current-snapshot' ? adjacency.status : 'stale';
    const permits = adjacency.items.filter(item => item?.verified === true && validBin(item.bin) && String(item.bin) !== bin &&
      Number.isFinite(item.distanceMeters) && item.distanceMeters >= 0 && item.distanceMeters <= 100 && source(item.sourceUrl));
    const seen = new Set();
    for (const item of permits) {
      const id = `nearby:${item.bin}:${item.permitId || ''}:${item.sourceUrl}`;
      if (seen.has(id)) continue; seen.add(id);
      const expired = item.activity === 'expired';
      add(id, 'nearby-work', `${expired ? 'Expired permit' : 'Nearby permit'}: ${item.type || 'work type unavailable'}`,
        `${item.address || `BIN ${item.bin}`} · ${Math.round(item.distanceMeters)} m from the lookup point. Published status: ${item.status || 'unavailable'}. ${expired ? 'Expired permits are historical context.' : item.activity !== 'permit-on-file' ? 'Current permit activity is unknown.' : 'A permit is on file.'} This does not prove work is happening, a shared wall, or a hazard.`,
        { sourceKey: 'nearby-permits', sourceUrl: source(item.sourceUrl), recordIds: item.permitId ? [String(item.permitId)] : [],
          status: expired ? 'expired' : item.activity === 'permit-on-file' ? 'permit-on-file' : 'unknown',
          temporal: temporal(adjacency.retrievedAt), retrievedAt: adjacency.retrievedAt, date: item.issuedAt || null });
    }
    if (permits.length !== adjacency.items.length || permits.some(item => !['permit-on-file', 'expired'].includes(item.activity))) coverage.adjacency = 'partial';
  }
  if (coverage.adjacency !== 'ok') gap('nearby-coverage', 'Nearby-work coverage is incomplete', 'Nearby permit data is missing, partial, stale, or unmatched. An empty list does not establish that no work is occurring.');
  gap('structural-feed-coverage', 'Some structural feeds are not connected', 'Comprehensive façade assessments, current vacate orders, stop-work orders, and emergency notices are not connected. Description matches are not a substitute for those feeds.');
  const counts = { review: flags.filter(flag => flag.severity === 'review').length, context: flags.filter(flag => flag.severity === 'context').length, unknown: flags.filter(flag => flag.severity === 'unknown').length };
  return { version: PROBLEM_FLAG_VERSION, bin: validBin(bin) ? bin : null, flags, coverage, counts, summary: `${counts.review} review prompts · ${counts.context} context items · ${counts.unknown} coverage notices`,
    caveats: ['Flags are generated when records load or refresh. Background monitoring and outbound alerts are not connected.',
      'These are prompts to review published records, not a structural safety assessment. Missing flags do not establish safety.'] };
}
