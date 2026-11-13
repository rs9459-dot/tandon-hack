// Grades for the buildings around the selected one.
//
// Six requests cover every neighbour: one footprint query for the area, then one
// grouped count per record source for all matched BINs together. Each neighbour
// is identified by matching its model footprint to an official footprint, never
// by proximity alone, and graded with the same rules as the selected building.
import { NYC_DATASETS, normalizeFootprints } from './nyc-api.js';
import { matchFootprints } from './identity.js';
import { rateBuilding } from './rating.js';
import { project, unproject } from '../shared/geo.js';

export const NEIGHBOUR_RADIUS_M = 80;
export const MAX_NEIGHBOURS = 40;
const FOOTPRINT_MARGIN_M = 40;
const CANDIDATE_RANGE_M = 60;
const FOOTPRINT_LIMIT = 400;
const GROUP_LIMIT = 5000;
const OPEN_DATA = 'https://data.cityofnewyork.us/resource/';

// Mirrors the status and class columns the single-building loader groups by.
export const NEIGHBOUR_SOURCES = Object.freeze([
  { key: 'hpd', label: 'HPD housing violations', status: 'violationstatus', class: 'class' },
  { key: 'dob', label: 'DOB BIS violations (legacy)', status: 'violation_category' },
  { key: 'dobNow', label: 'DOB NOW safety violations', status: 'violation_status' },
  { key: 'ecb', label: 'DOB OATH/ECB violations', status: 'ecb_violation_status', class: 'severity' },
  { key: 'complaints', label: 'DOB complaints', status: 'status' },
]);

/** Display grades, most serious first. OK and U are deliberately not called "A": a neighbour is never certified. */
export const NEIGHBOUR_GRADES = Object.freeze([
  { code: 'E', label: 'Official emergency' },
  { code: 'D', label: 'Red flag' },
  { code: 'C', label: 'Priority review' },
  { code: 'B', label: 'Monitor' },
  { code: 'OK', label: 'No flags in records checked' },
  { code: 'U', label: 'Not fully checked' },
]);
const GRADE_ORDER = NEIGHBOUR_GRADES.map(grade => grade.code);
const isBin = value => /^[1-5]\d{6}$/.test(String(value || ''));
const dataUrl = (dataset, params) => `${OPEN_DATA}${dataset}.json?${new URLSearchParams(params)}`;

/** Model buildings whose centre is within `radius` metres of the selected one, nearest first. */
export function nearbyModelRecords(records, selected, radius = NEIGHBOUR_RADIUS_M, max = MAX_NEIGHBOURS) {
  const found = [];
  for (const record of records) {
    if (!record || record.id === selected.id) continue;
    const distance = Math.hypot(record.x - selected.x, record.z - selected.z);
    if (distance <= radius) found.push({ record, distance });
  }
  return found.sort((a, b) => a.distance - b.distance).slice(0, max);
}

/** Turn grouped count rows into per-building record sections in the shape the rating rules read. */
export function sectionsByBin(bins, responses, retrievedAt) {
  const result = new Map();
  for (const bin of bins) {
    const sections = NEIGHBOUR_SOURCES.map(source => {
      const response = responses[source.key];
      if (!response || response.status !== 'ok') return { key: source.key, label: source.label, sourceUrl: response?.sourceUrl || null, status: 'error', total: null, counts: [] };
      const counts = response.rows.filter(row => String(row.bin) === bin).map(row => ({
        status: String(row[source.status] || 'Not specified'),
        ...(source.class ? { class: String(row[source.class] || 'Not specified') } : {}),
        count: Number(row.count),
      }));
      const valid = counts.every(row => Number.isSafeInteger(row.count) && row.count >= 0);
      return { key: source.key, label: source.label, sourceUrl: response.sourceUrl, status: valid ? 'ok' : 'error',
        total: valid ? counts.reduce((sum, row) => sum + row.count, 0) : null, counts: valid ? counts : [] };
    });
    result.set(bin, { bin, retrievedAt, sections });
  }
  return result;
}

/** A rule trigger gives its level. With none, the label depends on whether every source was actually checked. */
export function neighbourGrade(rating) {
  if (rating.signals.length) return rating.code;
  return rating.coverage.recordsMatched && rating.coverage.current && rating.coverage.missing.length === 0 ? 'OK' : 'U';
}

/** Permits on file by BIN, from the selected building's nearby-work lookup. Expired permits are left out. */
export function permitsByBin(adjacency) {
  const permits = new Map();
  for (const item of adjacency?.items || []) {
    if (item?.verified !== true || item.activity !== 'permit-on-file' || !isBin(item.bin)) continue;
    const entry = permits.get(item.bin) || { count: 0, types: [], demolition: false, address: item.address || null };
    entry.count++;
    if (item.type && !entry.types.includes(item.type)) entry.types.push(item.type);
    if (/demolition/i.test(item.type || '')) entry.demolition = true;
    permits.set(item.bin, entry);
  }
  return permits;
}

/** Most serious grade first, then buildings with a permit on file, then nearest. */
export function sortNeighbours(results) {
  return [...results].sort((a, b) => GRADE_ORDER.indexOf(a.grade) - GRADE_ORDER.indexOf(b.grade) ||
    Number(!!b.permit) - Number(!!a.permit) || a.distance - b.distance);
}
export function summariseNeighbours(results) {
  const counts = Object.fromEntries(GRADE_ORDER.map(code => [code, 0]));
  for (const result of results) counts[result.grade]++;
  return { total: results.length, counts, permits: results.filter(result => result.permit).length };
}

async function getRows(url, signal) {
  const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error('Invalid response');
  return rows;
}

/**
 * Identify and grade the model buildings around `selected`.
 * Returns { results, unmatched } where each result is
 * { record, bin, distance, grade, label, reasons, permit }.
 */
export async function loadNeighbourGrades({ selected, selectedBin, candidates, adjacency }, { signal, fetchRows = getRows, now = Date.now() } = {}) {
  if (!candidates.length) return { results: [], unmatched: 0 };
  const [longitude, latitude] = unproject(selected.x, selected.z);
  const footprintUrl = dataUrl(NYC_DATASETS.footprints, {
    '$where': `within_circle(the_geom, ${latitude}, ${longitude}, ${NEIGHBOUR_RADIUS_M + FOOTPRINT_MARGIN_M})`, '$limit': String(FOOTPRINT_LIMIT) });
  const rows = await fetchRows(footprintUrl, signal);
  if (rows.length >= FOOTPRINT_LIMIT) throw new Error('Too many footprints in this area to match reliably.');
  // One bad row must not discard the block; it is skipped and its building stays unmatched.
  const footprints = rows.flatMap(row => { try { return normalizeFootprints([row], footprintUrl); } catch { return []; } })
    .map(footprint => {
      const ring = (footprint.geometry.type === 'MultiPolygon' ? footprint.geometry.coordinates[0] : footprint.geometry.coordinates)[0];
      const [x, z] = project(ring.reduce((sum, p) => sum + p[0], 0) / ring.length, ring.reduce((sum, p) => sum + p[1], 0) / ring.length);
      return { footprint, x, z };
    });

  const matched = [];
  for (const { record, distance } of candidates) {
    const near = footprints.filter(f => Math.hypot(f.x - record.x, f.z - record.z) <= CANDIDATE_RANGE_M).map(f => f.footprint);
    const match = matchFootprints(record, near);
    if (match.status === 'matched' && String(match.footprint.bin) !== String(selectedBin)) matched.push({ record, distance, bin: String(match.footprint.bin) });
  }
  const bins = [...new Set(matched.map(item => item.bin))];
  if (!bins.length) return { results: [], unmatched: candidates.length };

  const where = `bin in(${bins.map(bin => `'${bin}'`).join(',')})`;
  const responses = {};
  await Promise.all(NEIGHBOUR_SOURCES.map(async source => {
    const fields = [source.status, source.class].filter(Boolean).join(',');
    const sourceUrl = dataUrl(NYC_DATASETS[source.key], { '$where': where });
    try {
      const counted = await fetchRows(dataUrl(NYC_DATASETS[source.key], { '$where': where, '$select': `bin,${fields},count(*) as count`, '$group': `bin,${fields}`, '$limit': String(GROUP_LIMIT) }), signal);
      responses[source.key] = counted.length >= GROUP_LIMIT ? { status: 'error', sourceUrl } : { status: 'ok', sourceUrl, rows: counted };
    } catch (error) {
      if (signal?.aborted) throw error;
      responses[source.key] = { status: 'error', sourceUrl };
    }
  }));

  const records = sectionsByBin(bins, responses, new Date(now).toISOString());
  const permits = permitsByBin(adjacency);
  const results = matched.map(item => {
    const rating = rateBuilding({ bin: item.bin, records: records.get(item.bin), now });
    const grade = neighbourGrade(rating);
    return { ...item, grade, label: NEIGHBOUR_GRADES.find(entry => entry.code === grade).label,
      reasons: rating.signals.map(signal => signal.reason), permit: permits.get(item.bin) || null };
  });
  return { results: sortNeighbours(results), unmatched: candidates.length - matched.length };
}
