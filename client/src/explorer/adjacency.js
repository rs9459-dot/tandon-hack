// Official permit locations are nearby points, not surveyed shared-lot boundaries.
// Permit issuance is context; it does not prove work is occurring or is unsafe.
export const NEARBY_RADIUS_METERS = 100;
const LIMIT = 500, TTL = 5 * 60 * 1000, TIMEOUT = 15000;
const cache = new Map();
const feeds = [
  { key: 'bis', id: 'ipu4-2q9a', label: 'DOB BIS permit issuance', bin: 'bin__', lat: 'gis_latitude', lon: 'gis_longitude',
    select: 'bin__,house__,street_name,job_type,work_type,permit_status,issuance_date,expiration_date,gis_latitude,gis_longitude,permit_si_no',
    order: 'issuance_date DESC,permit_si_no DESC' },
  { key: 'now', id: 'rbx6-tga4', label: 'DOB NOW approved permits', bin: 'bin', lat: 'latitude', lon: 'longitude',
    select: 'bin,house_no,street_name,work_type,permit_status,issued_date,expired_date,latitude,longitude,job_filing_number,work_permit',
    order: 'issued_date DESC,work_permit DESC' },
];
const isBin = value => /^[1-5]\d{6}$/.test(String(value || ''));
const clone = value => JSON.parse(JSON.stringify(value));
const abortError = () => new DOMException('Nearby-work lookup cancelled.', 'AbortError');
function dateOnly(raw) {
  if (!raw) return null;
  let text = String(raw).slice(0, 10);
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(text)) text = `${text.slice(6)}-${text.slice(0, 2)}-${text.slice(3, 5)}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === text ? text : null;
}
export function distanceMeters(lon1, lat1, lon2, lat2) {
  const radians = Math.PI / 180, p1 = lat1 * radians, p2 = lat2 * radians;
  const a = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin((lon2 - lon1) * radians / 2) ** 2;
  return 6371008.8 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}
function validPoint(lon, lat) { return Number.isFinite(lon) && Number.isFinite(lat) && lon >= -74.30 && lon <= -73.65 && lat >= 40.45 && lat <= 40.93; }
function normalise(row, feed, context) {
  const bin = String(row[feed.bin] || ''), longitude = Number(row[feed.lon]), latitude = Number(row[feed.lat]);
  if (!isBin(bin) || bin === context.bin || !validPoint(longitude, latitude)) return null;
  const distance = distanceMeters(context.longitude, context.latitude, longitude, latitude);
  if (distance > NEARBY_RADIUS_METERS) return null;
  const issuedAt = dateOnly(row.issued_date || row.issuance_date), expiresAt = dateOnly(row.expired_date || row.expiration_date);
  if (!issuedAt || issuedAt > context.today || (issuedAt < context.since && (!expiresAt || expiresAt < context.today))) return null;
  const status = String(row.permit_status || 'Status unavailable');
  const issuedStatus = /^(PERMIT ISSUED|ISSUED|REISSUED|RENEWED)$/i.test(status.trim());
  const activity = expiresAt && expiresAt < context.today ? 'expired'
    : issuedStatus && expiresAt && expiresAt >= context.today ? 'permit-on-file' : 'unknown';
  const permitId = String(row.work_permit || row.permit_si_no || '');
  if (!permitId) return null;
  const address = `${row.house_no || row.house__ || ''} ${row.street_name || ''}`.trim() || `BIN ${bin}`;
  const type = feed.key === 'bis' && row.job_type === 'DM' ? `Demolition${row.work_type ? ` · ${row.work_type}` : ''}` : String(row.work_type || row.job_type || 'Work type unavailable');
  const sourceUrl = `https://data.cityofnewyork.us/resource/${feed.id}.json?${new URLSearchParams({ '$where': `${feed.bin}='${bin}'` })}`;
  return { bin, address, distanceMeters: Math.round(distance * 10) / 10, longitude, latitude, type, status, issuedAt, expiresAt,
    permitId, workTypes: [type], source: feed.label, sourceUrl, activity, verified: true };
}
async function requestFeed(feed, context, signal) {
  const latDelta = NEARBY_RADIUS_METERS / 110500, lonDelta = NEARBY_RADIUS_METERS / (111000 * Math.cos(context.latitude * Math.PI / 180));
  // BIS stores coordinates as decimal text. Its in-NYC latitude/longitude have
  // fixed-width integer parts; lexical longitude order reverses for negatives.
  // Avoid casting every row in the multi-million-row source (which can time out).
  let where = feed.key === 'bis'
    ? `${feed.lat} between '${context.latitude - latDelta}' and '${context.latitude + latDelta}' and ${feed.lon} between '${context.longitude + lonDelta}' and '${context.longitude - lonDelta}'`
    : `${feed.lat} between ${context.latitude - latDelta} and ${context.latitude + latDelta} and ${feed.lon} between ${context.longitude - lonDelta} and ${context.longitude + lonDelta}`;
  if (feed.key === 'now') where += ` and (issued_date >= '${context.since}T00:00:00' or expired_date >= '${context.today}T00:00:00')`;
  const sourceUrl = `https://data.cityofnewyork.us/resource/${feed.id}.json?${new URLSearchParams({ '$where': where, '$select': feed.select, '$order': feed.order, '$limit': String(LIMIT) })}`;
  const controller = new AbortController(), cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(cancel, TIMEOUT);
  try {
    if (signal?.aborted) throw abortError();
    const response = await fetch(sourceUrl, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw new Error('Invalid permit response');
    return { key: feed.key, label: feed.label, sourceUrl, status: 'ok', truncated: rows.length >= LIMIT,
      items: rows.map(row => normalise(row, feed, context)).filter(Boolean) };
  } catch (error) {
    if (signal?.aborted) throw abortError();
    return { key: feed.key, label: feed.label, sourceUrl, status: 'error', truncated: false, items: [], message: controller.signal.aborted ? 'Nearby permit lookup timed out.' : `Nearby permits unavailable (${error.message}).` };
  } finally { clearTimeout(timeout); signal?.removeEventListener('abort', cancel); }
}

export function clearNearbyWorkCache() { cache.clear(); }
export async function getNearbyWork({ bin, longitude, latitude }, { signal, force = false, now = new Date() } = {}) {
  if (signal?.aborted) throw abortError();
  if (!isBin(bin) || !validPoint(longitude, latitude)) throw new TypeError('Nearby work needs a verified NYC BIN and location.');
  bin = String(bin);
  const date = new Date(now);
  if (!Number.isFinite(date.getTime())) throw new TypeError('Invalid lookup date.');
  const today = date.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const cutoff = new Date(`${today}T00:00:00Z`); cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 2);
  const since = cutoff.toISOString().slice(0, 10);
  const key = `${bin}:${longitude}:${latitude}:${today}`, hit = cache.get(key);
  if (!force && hit && Date.now() - hit.at < TTL) return { ...clone(hit.value), cached: true };
  if (force) cache.delete(key);
  const context = { bin, longitude, latitude, today, since };
  const sources = await Promise.all(feeds.map(feed => requestFeed(feed, context, signal)));
  if (signal?.aborted) throw abortError();
  const items = [], seen = new Map();
  for (const source of sources) for (const item of source.items) {
    const identity = `${source.key}:${item.bin}:${item.permitId}`;
    const previous = seen.get(identity);
    if (!previous) { seen.set(identity, item); items.push(item); }
    else if (previous.issuedAt === item.issuedAt && previous.expiresAt === item.expiresAt && previous.status === item.status) {
      previous.workTypes = [...new Set([...previous.workTypes, ...item.workTypes])].sort();
      previous.type = previous.workTypes.join(' / ');
    }
  }
  items.sort((a, b) => a.distanceMeters - b.distanceMeters || b.issuedAt.localeCompare(a.issuedAt));
  const successful = sources.filter(s => s.status === 'ok').length;
  const status = successful === 0 ? 'error' : successful === sources.length && !sources.some(s => s.truncated) ? 'ok' : 'partial';
  const result = { bin, status, retrievedAt: date.toISOString(), radiusMeters: NEARBY_RADIUS_METERS, since,
    items, sources: sources.map(({ items, ...source }) => source), cached: false,
    coverage: 'Point-to-point permits within 100 m, issued in the last two years or not yet expired in the source. Missing coordinates and excluded permit types are not covered. Nearby does not establish a shared boundary.',
    caveats: ['A permit does not prove work is occurring or is hazardous.', 'DOB NOW excludes electrical, elevator and Limited Alteration Application permits. BIS and NOW may overlap.',
      ...(status !== 'ok' ? ['One or more sources failed or reached the result limit. No complete nearby-work conclusion is available.'] : [])] };
  if (status === 'ok') {
    cache.set(key, { at: Date.now(), value: clone(result) });
    while (cache.size > 64) cache.delete(cache.keys().next().value);
  }
  return result;
}
