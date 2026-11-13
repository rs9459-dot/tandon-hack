// Official, public NYC services. Schemas verified against /api/views/<dataset>.json on 2026-11-12.
// These records describe published agency data, not a structural safety assessment.
export const NYC_DATASETS = Object.freeze({ footprints: '5zhs-2jue', hpd: 'wvxf-dwi5', dob: '3h2n-5cm9', dobNow: '855j-jady', ecb: '6bgk-3dad', complaints: 'eabe-havv' });
const OPEN_DATA = 'https://data.cityofnewyork.us/resource/';
const GEOSEARCH = 'https://geosearch.planninglabs.nyc/v2/';
export const ADDRESS_RESULT_LIMIT = 25;
const CACHE_TTL = 5 * 60 * 1000, CACHE_LIMIT = 128, REQUEST_TIMEOUT = 15000;
const RECORD_LIMIT = 20, GROUP_LIMIT = 1000, FOOTPRINT_LIMIT = 50;
const cache = new Map();

export class NycApiError extends Error {
  constructor(code, message) { super(message); this.name = 'NycApiError'; this.code = code; }
}
const aborted = () => new NycApiError('ABORTED', 'Lookup canceled.');
const invalid = message => new NycApiError('INVALID_RESPONSE', message);
function checkSignal(signal) { if (signal?.aborted) throw aborted(); }
export function validateBin(value) {
  const bin = String(value ?? '').trim();
  if (!/^[1-5]\d{6}$/.test(bin)) throw new NycApiError('INVALID_INPUT', 'Enter a valid seven-digit NYC BIN.');
  return bin;
}
function validBbl(value) { const bbl = String(value ?? ''); return /^[1-5]\d{9}$/.test(bbl) ? bbl : null; }
function validPoint(lon, lat) { return Number.isFinite(lon) && Number.isFinite(lat) && lon >= -74.30 && lon <= -73.65 && lat >= 40.45 && lat <= 40.93; }
function pointInput(lon, lat) {
  if (!validPoint(lon, lat)) throw new NycApiError('INVALID_INPUT', 'Choose a location within New York City.');
}
const clone = value => JSON.parse(JSON.stringify(value));
export function clearNycCache() { cache.clear(); }
function readCache(key) {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (Date.now() - entry.at > CACHE_TTL) { cache.delete(key); return undefined; }
  cache.delete(key); cache.set(key, entry);
  return clone(entry.value);
}
function writeCache(key, value) {
  cache.delete(key); cache.set(key, { at: Date.now(), value: clone(value) });
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  return value;
}
async function requestJson(url, { signal } = {}) {
  checkSignal(signal);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, REQUEST_TIMEOUT);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!response.ok) throw new NycApiError(response.status === 429 ? 'RATE_LIMITED' : 'HTTP_ERROR', response.status === 429 ? 'NYC data service is busy. Please try again shortly.' : `NYC data service returned HTTP ${response.status}.`);
    let body;
    try { body = await response.json(); } catch { throw invalid('NYC data service returned an unreadable response.'); }
    checkSignal(signal);
    return body;
  } catch (error) {
    if (signal?.aborted) throw aborted();
    if (timedOut) throw new NycApiError('TIMEOUT', 'NYC data service took too long. Please retry.');
    if (error instanceof NycApiError) throw error;
    throw new NycApiError('NETWORK_ERROR', 'Could not reach NYC data services. Check your connection and retry.');
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
}
// Optional NYC Open Data app token: raises the per-IP throttle that a live demo can hit. App tokens identify the
// client and are visible in the bundle by design; never put the account's secret token here. A query parameter,
// not the X-App-Token header, keeps these requests free of CORS preflights.
let appToken = String(import.meta.env?.VITE_NYC_APP_TOKEN ?? '').trim();
export function setNycAppToken(token) { appToken = String(token ?? '').trim(); }
function dataUrl(dataset, params) {
  const query = new URLSearchParams(params);
  if (appToken) query.set('$$app_token', appToken);
  return `${OPEN_DATA}${dataset}.json?${query}`;
}
function requireRows(value, limit) {
  if (!Array.isArray(value) || value.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw invalid('NYC data service returned an unexpected record format.');
  if (limit && value.length >= limit) throw invalid('NYC data returned too many matches to identify this building reliably.');
  return value;
}

export function parseSearchResults(data) {
  if (!data || !Array.isArray(data.features)) throw invalid('NYC address search returned an unexpected response.');
  const seen = new Set(), results = [];
  for (const feature of data.features) {
    const props = feature?.properties, pad = props?.addendum?.pad;
    const [lon, lat] = feature?.geometry?.coordinates || [];
    // GeoSearch's PAD addresses can be tagged as "venue" (including 1321 Flatbush),
    // not just "address". Do not mistake streets/neighborhoods for building addresses.
    const padSource = props?.source === 'nycpad' || (pad && typeof pad === 'object');
    const addressLayer = !props?.layer || ['address', 'venue'].includes(props.layer);
    if (feature?.geometry?.type !== 'Point' || !validPoint(lon, lat) || !padSource || !addressLayer) continue;
    const label = String(props.label || props.name || '').trim();
    if (!label) continue;
    // An address is still useful when PAD does not supply a valid building ID.
    // Preserve its point; callers must not fetch records or attach a model by proximity.
    const bin = /^[1-5]\d{6}$/.test(String(pad?.bin ?? '')) ? String(pad.bin) : null;
    const key = `${bin || `${lon},${lat}`}:${label.toLocaleLowerCase('en-US')}`;
    if (seen.has(key)) continue;
    seen.add(key); results.push({ label, bin, bbl: validBbl(pad?.bbl), lon, lat,
      identityStatus: bin ? 'verified-bin' : 'unverified', borough: props.borough || null,
      padVersion: pad?.version || null });
  }
  return results;
}
export async function searchAddresses(text, { signal, autocomplete = false } = {}) {
  checkSignal(signal);
  text = String(text ?? '').trim().replace(/\s+/g, ' ');
  if (text.length < 3) return [];
  if (text.length > 200) throw new NycApiError('INVALID_INPUT', 'Use an address shorter than 200 characters.');
  const endpoint = autocomplete ? 'autocomplete' : 'search';
  const key = `${endpoint}:${text.toLowerCase()}`, hit = readCache(key);
  if (hit) return hit;
  // Keep Queens hyphens, unit text and borough names intact; GeoSearch parses them.
  // No borough boundary/focus bias: all five boroughs remain eligible.
  const data = await requestJson(`${GEOSEARCH}${endpoint}?${new URLSearchParams({ text, size: String(ADDRESS_RESULT_LIMIT) })}`, { signal });
  return writeCache(key, parseSearchResults(data));
}
export async function resolveAddress(bin, lon, lat, { signal } = {}) {
  bin = validateBin(bin); pointInput(lon, lat); checkSignal(signal);
  const key = `address:${bin}`, hit = readCache(key);
  if (hit) return hit;
  const data = await requestJson(`${GEOSEARCH}reverse?${new URLSearchParams({ 'point.lon': String(lon), 'point.lat': String(lat), size: '10' })}`, { signal });
  const result = parseSearchResults(data).find(result => result.bin === bin) || null;
  return result ? writeCache(key, result) : null;
}
function validRing(ring) {
  return Array.isArray(ring) && ring.length >= 4 && ring.every(p => Array.isArray(p) && p.length >= 2 && validPoint(p[0], p[1])) && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1];
}
export function normalizeFootprints(rows, sourceUrl) {
  return requireRows(rows, FOOTPRINT_LIMIT).map(row => {
    if (!/^[1-5]\d{6}$/.test(String(row.bin ?? ''))) throw invalid('NYC returned an invalid footprint BIN.');
    const bin = String(row.bin), geometry = row.the_geom;
    const polygons = geometry?.type === 'MultiPolygon' ? geometry.coordinates : geometry?.type === 'Polygon' ? [geometry.coordinates] : null;
    if (!Array.isArray(polygons) || !polygons.length || polygons.some(p => !Array.isArray(p) || !p.length || !p.every(validRing))) throw invalid('NYC returned an invalid building footprint.');
    return { bin, bbl: validBbl(row.base_bbl) || validBbl(row.mappluto_bbl), geometry, constructionYear: row.construction_year || null, status: row.last_status_type || null, sourceUrl };
  });
}
async function footprints(where, key, { signal } = {}) {
  checkSignal(signal);
  const hit = readCache(key); if (hit) return hit;
  const sourceUrl = dataUrl(NYC_DATASETS.footprints, { '$where': where, '$limit': String(FOOTPRINT_LIMIT) });
  const rows = await requestJson(sourceUrl, { signal });
  const normalized = normalizeFootprints(rows, sourceUrl);
  if (key.startsWith('footprint:') && normalized.some(row => row.bin !== key.slice('footprint:'.length))) throw invalid('NYC returned a footprint for a different building.');
  return writeCache(key, normalized);
}
export async function getFootprintsByBin(bin, options = {}) {
  bin = validateBin(bin);
  const rows = await footprints(`bin=${bin}`, `footprint:${bin}`, options);
  if (rows.some(row => row.bin !== bin)) throw invalid('NYC returned a footprint for a different building.');
  return rows;
}
export async function getFootprintsAt(lon, lat, options = {}) {
  pointInput(lon, lat);
  // Exact query coordinates are kept in the cache key: rounding can cross a narrow building boundary.
  return footprints(`intersects(the_geom, 'POINT (${lon} ${lat})')`, `point:${lon}:${lat}`, options);
}

const SPECS = [
  { key: 'hpd', label: 'HPD housing violations', groups: ['violationstatus', 'class'], status: 'violationstatus', class: 'class', id: 'violationid', date: 'inspectiondate', description: 'novdescription', select: 'bin,violationid,inspectiondate,violationstatus,class,novdescription,currentstatus,currentstatusdate,certifieddate', order: 'inspectiondate DESC,violationid DESC' },
  { key: 'dob', label: 'DOB BIS violations (legacy)', groups: ['violation_category'], status: 'violation_category', id: 'isn_dob_bis_viol', date: 'issue_date', description: 'description', select: 'bin,isn_dob_bis_viol,violation_number,issue_date,violation_category,violation_type,description,disposition_comments,disposition_date', order: 'issue_date DESC,isn_dob_bis_viol DESC', note: 'Legacy BIS civil penalties. Some records also appear in DOB NOW; do not add these source totals together.' },
  { key: 'ecb', label: 'DOB OATH/ECB violations', groups: ['ecb_violation_status', 'severity'], status: 'ecb_violation_status', class: 'severity', id: 'ecb_violation_number', date: 'issue_date', description: 'violation_description', select: 'bin,ecb_violation_number,issue_date,ecb_violation_status,severity,violation_type,violation_description,certification_status,hearing_status', order: 'issue_date DESC,ecb_violation_number DESC' },
  { key: 'complaints', label: 'DOB complaints', groups: ['status'], status: 'status', id: 'complaint_number', date: 'date_entered', description: 'complaint_category', select: 'bin,complaint_number,date_entered,status,complaint_category,disposition_code,disposition_date,inspection_date', order: 'substring(date_entered,7,4) DESC,substring(date_entered,1,2) DESC,substring(date_entered,4,2) DESC,complaint_number DESC' },
  { key: 'dobNow', label: 'DOB NOW safety violations', groups: ['violation_status'], status: 'violation_status', id: 'violation_number', date: 'violation_issue_date', description: 'violation_remarks', select: 'bin,violation_number,violation_issue_date,violation_type,violation_remarks,violation_status,device_type', order: 'violation_issue_date DESC,violation_number DESC', note: 'Newer DOB civil penalties. Some records also appear in BIS; separate source totals may overlap.' },
];
// Only explicit published statuses are normalized. A paid fine is not evidence
// of correction; unrecognized source values remain unknown.
export function publishedStatusState(key, rawStatus) {
  const value = String(rawStatus || '').trim().toUpperCase();
  if (key === 'dob') {
    // Match known categories in full: a suffix match would misread statuses
    // such as "NOT ACTIVE" or "NOT RESOLVED" as an affirmative state.
    if (['ACTIVE', 'V-DOB VIOLATION - ACTIVE'].includes(value)) return 'active';
    if (['RESOLVED', 'DISMISSED', 'V*-DOB VIOLATION - RESOLVED',
      'V*-DOB VIOLATION - DISMISSED', 'VW*-VIOLATION - WORK W/O PERMIT DISMISSED',
      'VP*-VIOLATION UNSERVED ECB- DISMISSED'].includes(value)) return 'resolved';
  }
  if (key === 'ecb' || key === 'dobNow') {
    if (value === 'ACTIVE') return 'active';
    if (['RESOLVE', 'RESOLVED', 'DISMISSED'].includes(value)) return 'resolved';
  }
  if (key === 'hpd') {
    if (value === 'OPEN') return 'active';
    if (['CLOSE', 'CLOSED'].includes(value)) return 'resolved';
  }
  if (key === 'complaints') {
    if (value === 'ACTIVE') return 'active';
    if (value === 'CLOSED') return 'resolved';
  }
  return 'unknown';
}
function recordDate(value) {
  let s = String(value ?? '').trim();
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) s = `${s.slice(6)}-${s.slice(0, 2)}-${s.slice(3, 5)}`;
  if (/^\d{8}$/.test(s)) s = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  const day = s.slice(0, 10), date = new Date(`${day}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(s) && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day ? s : null;
}
function normalizeRecords(spec, rows, bin) {
  if (rows.some(row => String(row.bin) !== bin || !row[spec.id])) throw invalid('NYC returned records that could not be matched to this building.');
  const text = value => String(value ?? '').trim() || null;
  return rows.map(row => {
    const status = String(row[spec.status] || 'Not specified');
    const dispositionDate = ['dob', 'complaints'].includes(spec.key) ? recordDate(row.disposition_date) : null;
    const currentStatusDate = spec.key === 'hpd' ? recordDate(row.currentstatusdate) : null;
    return {
      id: String(row[spec.id]), bin, date: recordDate(row[spec.date]),
      violationNumber: text(row.violation_number),
      sourceUrl: dataUrl(NYC_DATASETS[spec.key], { '$where': `bin='${bin}' AND ${spec.id}='${String(row[spec.id]).replaceAll("'", "''")}'` }),
      dateLabel: spec.key === 'hpd' ? 'Inspected' : spec.key === 'complaints' ? 'Entered' : 'Issued',
      status, statusState: publishedStatusState(spec.key, status),
      class: spec.class ? String(row[spec.class] || 'Not specified') : null,
      description: spec.key === 'complaints' ? `Complaint category ${row.complaint_category || 'not specified'}${row.disposition_code ? ` · disposition ${row.disposition_code}` : ''}` : String(row[spec.description] || row.violation_type || 'Description not provided'),
      violationType: text(row.violation_type), deviceType: text(row.device_type),
      // These are agency status events, not inferred physical-repair dates.
      statusDate: currentStatusDate || dispositionDate,
      statusDateLabel: currentStatusDate ? 'Status updated' : dispositionDate ? 'Disposition recorded' : null,
      dispositionDate,
      ...(spec.key === 'dob' ? { dispositionComments: text(row.disposition_comments) } : {}),
      ...(spec.key === 'hpd' ? { currentStatus: text(row.currentstatus), currentStatusDate, certifiedDate: recordDate(row.certifieddate) } : {}),
      ...(spec.key === 'ecb' ? { certificationStatus: text(row.certification_status), hearingStatus: text(row.hearing_status) } : {}),
      ...(spec.key === 'complaints' ? { complaintCategory: text(row.complaint_category), dispositionCode: text(row.disposition_code), inspectionDate: recordDate(row.inspection_date) } : {}),
    };
  });
}
/** Load another bounded page without changing grouped source totals. */
export async function getBuildingRecordPage(bin, sectionKey, { offset = 0, signal } = {}) {
  bin = validateBin(bin); checkSignal(signal);
  const spec = SPECS.find(spec => spec.key === sectionKey);
  if (!spec || !Number.isSafeInteger(offset) || offset < 0) throw new NycApiError('INVALID_INPUT', 'Choose a valid record source and non-negative record offset.');
  const rows = requireRows(await requestJson(dataUrl(NYC_DATASETS[spec.key], {
    '$where': `bin='${bin}'`, '$select': spec.select, '$order': spec.order,
    '$limit': String(RECORD_LIMIT), '$offset': String(offset),
  }), { signal }));
  return normalizeRecords(spec, rows, bin);
}
// The preview and both pagination contracts share the same columns, order and normalization.
const recordQuery = (spec, bin, offset, limit) => dataUrl(NYC_DATASETS[spec.key], { '$where': `bin='${bin}'`, '$select': spec.select, '$order': spec.order, ...(offset ? { '$offset': String(offset) } : {}), '$limit': String(limit) });

export const RECORD_SOURCES = Object.freeze(SPECS.map(spec => spec.key));
export const RECORD_PAGE_LIMIT = 50;
const MAX_RECORD_OFFSET = 50000;
/**
 * One older page of a source's records for a verified BIN, newest first, continuing the preview's ordering at `offset`
 * (the number of records already shown). Offset paging over a live feed can shift if the agency publishes between
 * pages: callers deduplicate by record ID, and a short page ends browsing. Failed pages are never cached.
 */
export async function getRecordPage(key, bin, { offset, limit = RECORD_PAGE_LIMIT, signal } = {}) {
  const spec = SPECS.find(item => item.key === key);
  if (!spec) throw new NycApiError('INVALID_INPUT', 'Unknown NYC record source.');
  bin = validateBin(bin); checkSignal(signal);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > MAX_RECORD_OFFSET) throw new NycApiError('INVALID_INPUT', 'Invalid record position.');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new NycApiError('INVALID_INPUT', 'Invalid record page size.');
  const cacheKey = `page:${key}:${bin}:${offset}:${limit}`, hit = readCache(cacheKey);
  if (hit) return hit;
  const url = recordQuery(spec, bin, offset, limit);
  const records = normalizeRecords(spec, requireRows(await requestJson(url, { signal })), bin);
  if (records.length > limit) throw invalid('NYC returned more records than requested.');
  return writeCache(cacheKey, { key, bin, offset, limit, records, sourceUrl: url, retrievedAt: new Date().toISOString() });
}
async function sectionRecords(spec, bin, options) {
  const dataset = NYC_DATASETS[spec.key], where = `bin='${bin}'`;
  const sourceUrl = dataUrl(dataset, { '$where': where });
  try {
    const groupedUrl = dataUrl(dataset, { '$where': where, '$select': `${spec.groups.join(',')},count(*) as count`, '$group': spec.groups.join(','), '$limit': String(GROUP_LIMIT) });
    const grouped = requireRows(await requestJson(groupedUrl, options), GROUP_LIMIT);
    const counts = grouped.map(row => {
      const count = Number(row.count);
      if (!Number.isSafeInteger(count) || count < 0 || row.count === undefined || row.count === null || row.count === '') throw invalid('NYC returned an invalid record count.');
      const status = String(row[spec.status] || 'Not specified');
      return { status, statusState: publishedStatusState(spec.key, status), ...(spec.class ? { class: String(row[spec.class] || 'Not specified') } : {}), count };
    });
    const total = counts.reduce((sum, row) => sum + row.count, 0);
    if (!Number.isSafeInteger(total)) throw invalid('NYC returned an invalid record total.');
    const records = total > 0 ? normalizeRecords(spec, requireRows(await requestJson(recordQuery(spec, bin, 0, RECORD_LIMIT), options)), bin) : [];
    const statusSummary = counts.reduce((summary, row) => { summary[row.statusState] += row.count; return summary; }, { active: 0, resolved: 0, unknown: 0 });
    return { key: spec.key, label: spec.label, sourceUrl, status: 'ok', total, counts, records, recordLimit: RECORD_LIMIT,
      previewTruncated: total > records.length, statusSummary, note: spec.note || null };
  } catch (error) {
    if (error.code === 'ABORTED' || options.signal?.aborted) throw aborted();
    return { key: spec.key, label: spec.label, sourceUrl, status: 'error', total: null, counts: [], records: [], error: error.message || 'Records could not be loaded.' };
  }
}
export async function getBuildingRecords(bin, { signal, force = false } = {}) {
  bin = validateBin(bin); checkSignal(signal);
  const key = `records:${bin}`, hit = force ? undefined : readCache(key);
  if (hit) return { ...hit, cached: true, cacheAgeMs: Math.max(0, Date.now() - Date.parse(hit.retrievedAt)) };
  if (force) {
    cache.delete(key);
    // A refresh must also invalidate older manual pages of this building.
    for (const pageKey of cache.keys()) if (pageKey.startsWith('page:') && pageKey.split(':')[2] === bin) cache.delete(pageKey);
  }
  const sections = await Promise.all(SPECS.map(spec => sectionRecords(spec, bin, { signal })));
  checkSignal(signal);
  const result = { bin, retrievedAt: new Date().toISOString(), sections, cached: false, cacheAgeMs: 0 };
  // A retry must actually retry failed services, rather than serve a cached failure for five minutes.
  return sections.every(section => section.status === 'ok') ? writeCache(key, result) : result;
}
