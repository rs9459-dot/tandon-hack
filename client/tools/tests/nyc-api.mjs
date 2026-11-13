import assert from 'node:assert/strict';
import { test, afterEach } from 'node:test';
import { searchAddresses, resolveAddress, getFootprintsByBin, getFootprintsAt, getBuildingRecords, parseSearchResults, normalizeFootprints, clearNycCache, validateBin, publishedStatusState, setNycAppToken } from '../../src/explorer/nyc-api.js';
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; clearNycCache(); setNycAppToken(''); });
const point = { type: 'Point', coordinates: [-73.953841, 40.638989] };
const feature = (bin = '3120364') => ({ geometry: point, properties: { label: '1321 FLATBUSH AVENUE', addendum: { pad: { bin, bbl: '3052110073' } } } });
const footprint = { bin: '3120364', base_bbl: '3052110073', the_geom: { type: 'MultiPolygon', coordinates: [[[[-73.954, 40.638], [-73.953, 40.638], [-73.953, 40.639], [-73.954, 40.638]]]] } };
const response = value => ({ ok: true, json: async () => value });

test('in-city addresses distinguish verified BINs from location-only results', () => {
  const badPoint = feature(); badPoint.geometry = { type: 'Point', coordinates: [-118, 34] };
  const results = parseSearchResults({ features: [feature(), feature(), feature('0000000'), badPoint, {}] });
  assert.equal(results.length, 2);
  assert.equal(results[0].bin, '3120364');
  assert.equal(results[1].bin, null);
  assert.equal(results[1].identityStatus, 'unverified');
  assert.throws(() => parseSearchResults({ error: 'bad' }), { code: 'INVALID_RESPONSE' });
  assert.throws(() => validateBin("3120364' OR 1=1"), { code: 'INVALID_INPUT' });
});
test('address requests encode text, cache successful replies, and reject pre-aborted calls', async () => {
  let calls = 0;
  globalThis.fetch = async url => { calls++; assert.equal(new URL(url).searchParams.get('text'), '1321 Flatbush Avenue'); return response({ features: [feature()] }); };
  const one = await searchAddresses('1321   Flatbush Avenue');
  one[0].label = 'changed';
  assert.equal((await searchAddresses('1321 Flatbush Avenue'))[0].label, '1321 FLATBUSH AVENUE');
  assert.equal(calls, 1);
  await assert.rejects(searchAddresses('1321 Flatbush Avenue', { signal: AbortSignal.abort() }), { code: 'ABORTED' });
});
test('reverse geocoding never assigns the neighboring BIN address', async () => {
  globalThis.fetch = async () => response({ features: [feature('3120365')] });
  assert.equal(await resolveAddress('3120364', -73.953841, 40.638989), null);
});
test('footprint geometry validation rejects malformed and unclosed polygons', () => {
  assert.equal(normalizeFootprints([footprint], 'https://data.cityofnewyork.us/')[0].bin, '3120364');
  assert.throws(() => normalizeFootprints([{ ...footprint, the_geom: { type: 'Point', coordinates: point.coordinates } }]), { code: 'INVALID_RESPONSE' });
  const open = structuredClone(footprint); open.the_geom.coordinates[0][0][3][1] = 40.640;
  assert.throws(() => normalizeFootprints([open]), { code: 'INVALID_RESPONSE' });
});
test('BIN queries verify response identity and point queries reject out-of-city input', async () => {
  globalThis.fetch = async () => response([{ ...footprint, bin: '3120365' }]);
  await assert.rejects(getFootprintsByBin('3120364'), { code: 'INVALID_RESPONSE' });
  await assert.rejects(getFootprintsAt(-118, 34), { code: 'INVALID_INPUT' });
});
test('record totals come from grouped counts, not the bounded record preview', async () => {
  globalThis.fetch = async raw => {
    const url = new URL(raw), grouped = url.searchParams.has('$group');
    if (url.pathname.includes('wvxf-dwi5')) return response(grouped ? [{ violationstatus: 'Open', class: 'C', count: '800' }, { violationstatus: 'Close', class: 'A', count: '31' }] : [{ bin: '3120364', violationid: '1', violationstatus: 'Open', class: 'C', novdescription: 'Example', inspectiondate: '2026-11-01' }]);
    if (url.pathname.includes('eabe-havv')) {
      if (!grouped) assert.match(url.searchParams.get('$order'), /substring\(date_entered,7,4\)/);
      return response(grouped ? [{ status: 'ACTIVE', count: '1' }] : [{ bin: '3120364', complaint_number: '3A88671', date_entered: '11/11/2026', status: 'ACTIVE', complaint_category: '30' }]);
    }
    return response([]);
  };
  const report = await getBuildingRecords('3120364');
  assert.equal(report.sections[0].total, 831);
  assert.equal(report.sections[0].records.length, 1);
  assert.equal(report.sections[1].total, 0);
  assert.equal(report.sections[3].records[0].date, '2026-11-11');
  assert.ok(!('riskScore' in report));
});
test('one failed dataset leaves others available and failures can be retried', async () => {
  let calls = 0;
  globalThis.fetch = async raw => { calls++; return new URL(raw).pathname.includes('6bgk-3dad') ? { ok: false, status: 429 } : response([]); };
  const first = await getBuildingRecords('3120364');
  assert.equal(first.sections.filter(s => s.status === 'ok').length, 4);
  assert.equal(first.sections[2].total, null);
  assert.match(first.sections[2].error, /busy/);
  await getBuildingRecords('3120364');
  assert.equal(calls, 10);
});
test('wrong-building records and invalid counts fail closed per dataset', async () => {
  globalThis.fetch = async raw => {
    const url = new URL(raw), grouped = url.searchParams.has('$group');
    if (url.pathname.includes('wvxf-dwi5')) return response(grouped ? [{ violationstatus: 'Open', count: '1' }] : [{ bin: '3120365', violationid: '1' }]);
    if (url.pathname.includes('3h2n-5cm9')) return response([{ count: '-1' }]);
    return response([]);
  };
  const report = await getBuildingRecords('3120364');
  assert.equal(report.sections[0].status, 'error');
  assert.equal(report.sections[1].status, 'error');
  assert.equal(report.sections[2].status, 'ok');
});
test('cancellation remains cancellation rather than an empty record result', async () => {
  const controller = new AbortController();
  globalThis.fetch = (_, { signal }) => new Promise((resolve, reject) => { signal.addEventListener('abort', () => reject(new DOMException('Canceled', 'AbortError')), { once: true }); });
  const pending = getBuildingRecords('3120364', { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { code: 'ABORTED' });
});

test('published DOB states distinguish active, resolved and unknown without payment heuristics', () => {
  assert.equal(publishedStatusState('dob', 'V-DOB VIOLATION - ACTIVE'), 'active');
  assert.equal(publishedStatusState('dob', 'V*-DOB VIOLATION - Resolved'), 'resolved');
  assert.equal(publishedStatusState('dob', 'V*-DOB VIOLATION - DISMISSED'), 'resolved');
  assert.equal(publishedStatusState('dob', 'VW*-VIOLATION - WORK W/O PERMIT DISMISSED'), 'resolved');
  assert.equal(publishedStatusState('ecb', 'RESOLVE'), 'resolved');
  assert.equal(publishedStatusState('dobNow', 'Active'), 'active');
  for (const value of ['INACTIVE', 'PAID', '$0 BALANCE', 'CERTIFICATE PENDING', 'Unknown', '']) {
    assert.equal(publishedStatusState('ecb', value), 'unknown');
  }
  for (const value of ['NOT ACTIVE', 'NO LONGER ACTIVE', 'NOT RESOLVED', 'NOT DISMISSED',
    'V-DOB VIOLATION - NOT ACTIVE', 'NEW CATEGORY ACTIVE']) {
    assert.equal(publishedStatusState('dob', value), 'unknown', value);
  }
});
test('DOB NOW is queried separately and complete totals are not inferred from record previews', async () => {
  globalThis.fetch = async raw => {
    const url = new URL(raw);
    assert.equal(url.searchParams.get('$where'), "bin='3120364'");
    if (!url.pathname.includes('855j-jady')) return response([]);
    if (url.searchParams.has('$group')) return response([{ violation_status: 'Active', count: '21' }]);
    assert.equal(url.searchParams.get('$limit'), '20');
    return response([{ bin: '3120364', violation_number: 'NOD-EXAMPLE', violation_issue_date: '2025-01-31T00:00:00.000', violation_status: 'Active', violation_remarks: 'Example record' }]);
  };
  const report = await getBuildingRecords('3120364');
  const section = report.sections.find(s => s.key === 'dobNow');
  assert.equal(report.sections.length, 5);
  assert.equal(section.total, 21); assert.equal(section.records.length, 1);
  assert.equal(section.previewTruncated, true);
  assert.equal(section.statusSummary.active, 21);
  assert.equal(section.records[0].statusState, 'active');
  assert.match(section.note, /overlap/);
  assert.equal(report.total, undefined, 'Overlapping sources must never be summed');
});
test('manual refresh bypasses successful cache while ordinary selection retains timestamp', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return response([]); };
  const first = await getBuildingRecords('3120364');
  assert.equal(calls, 5); assert.equal(first.cached, false);
  const cached = await getBuildingRecords('3120364');
  assert.equal(calls, 5); assert.equal(cached.cached, true);
  assert.equal(cached.retrievedAt, first.retrievedAt);
  assert.ok(cached.cacheAgeMs >= 0);
  const fresh = await getBuildingRecords('3120364', { force: true });
  assert.equal(calls, 10); assert.equal(fresh.cached, false);
});
test('an optional Open Data app token rides on dataset queries only, never on GeoSearch', async () => {
  const seen = [];
  globalThis.fetch = async raw => { seen.push(new URL(raw)); return raw.includes('geosearch') ? response({ features: [feature()] }) : response([footprint]); };
  await getFootprintsByBin('3120364');
  assert.equal(seen[0].searchParams.get('$$app_token'), null);
  clearNycCache(); setNycAppToken('  demo-token  ');
  await getFootprintsByBin('3120364');
  await searchAddresses('1321 Flatbush Avenue');
  assert.equal(seen[1].searchParams.get('$$app_token'), 'demo-token');
  assert.equal(seen[2].hostname, 'geosearch.planninglabs.nyc');
  assert.equal(seen[2].searchParams.get('$$app_token'), null);
});
