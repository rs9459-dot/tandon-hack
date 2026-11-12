// Small reproducible integration sample, not an estimate of citywide coverage.
// Requires downloaded city tiles and access to NYC GeoSearch / Open Data.
// Run: node tools/explorer-match-rate.mjs [--refresh] [--per-tile=10]
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeBuildings } from '../client/src/explorer/lite-streamer.js';
import { project, unproject, tileId } from '../client/src/shared/geo.js';
import { interiorPoint, officialInteriorPoint, matchFootprints, matchModelBuilding, MIN_FOOTPRINT_COVERAGE, MIN_FOOTPRINT_IOU } from '../client/src/explorer/identity.js';
import { getFootprintsAt, getFootprintsByBin, searchAddresses, validateBin } from '../client/src/explorer/nyc-api.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'output', 'coverage');
const perTile = Number(process.argv.find(arg => arg.startsWith('--per-tile='))?.split('=')[1] || 10);
if (!Number.isInteger(perTile) || perTile < 3 || perTile > 20) throw new Error('--per-tile must be an integer from 3 to 20');
const refresh = process.argv.includes('--refresh');
await fs.mkdir(output, { recursive: true });
const cacheFile = path.join(output, 'footprints.json');
let cache = {};
if (!refresh) try { cache = JSON.parse(await fs.readFile(cacheFile, 'utf8')); } catch {}
const sites = [
  { borough: 'Manhattan', area: 'Financial District', lon: -74.011, lat: 40.707 },
  { borough: 'Manhattan', area: 'Harlem', lon: -73.94875, lat: 40.80915 },
  { borough: 'Brooklyn', area: 'Flatbush', lon: -73.953841, lat: 40.638989 },
  { borough: 'Brooklyn', area: 'Downtown Brooklyn', lon: -73.9895, lat: 40.6935 },
  { borough: 'Queens', area: 'Long Island City', lon: -73.9418, lat: 40.7447 },
  { borough: 'Queens', area: 'Jackson Heights', lon: -73.8918, lat: 40.7488 },
  { borough: 'The Bronx', area: 'Grand Concourse', lon: -73.9227, lat: 40.827 },
  { borough: 'The Bronx', area: 'Fordham', lon: -73.8979, lat: 40.8619 },
  { borough: 'Staten Island', area: 'St. George', lon: -74.077, lat: 40.642 },
  { borough: 'Staten Island', area: 'Great Kills', lon: -74.153, lat: 40.551 },
];
const manifest = JSON.parse(await fs.readFile(path.join(root, 'client/public/tiles/manifest.json'), 'utf8'));
const tileCache = new Map();
async function tileRecords(key) {
  if (!manifest.tiles[key]) return [];
  if (!tileCache.has(key)) {
    const buffer = await fs.readFile(path.join(root, 'client/public/tiles', manifest.tiles[key].f));
    tileCache.set(key, decodeBuildings(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength), key).records);
  }
  return tileCache.get(key);
}
const samples = [];
for (const site of sites) {
  const tile = tileId(...project(site.lon, site.lat));
  const records = (await tileRecords(tile)).filter(record => interiorPoint(record)).sort((a, b) => a.recordIndex - b.recordIndex);
  if (records.length < perTile) throw new Error(`Not enough valid buildings in ${site.area}`);
  // Evenly spaced original record indices: no selection based on match outcome.
  for (let i = 0; i < perTile; i++) samples.push({ site, tile, record: records[Math.floor((i + .5) * records.length / perTile)] });
}
let next = 0, completed = 0;
const results = new Array(samples.length);
async function worker() {
  while (next < samples.length) {
    const i = next++, { site, tile, record } = samples[i];
    const [lon, lat] = unproject(...interiorPoint(record));
    const key = `${record.id}:${lon}:${lat}`;
    const base = { borough: site.borough, area: site.area, tile, modelId: record.id, point: [lon, lat] };
    try {
      let entry = cache[key];
      if (!entry) {
        entry = { retrievedAt: new Date().toISOString(), footprints: await getFootprintsAt(lon, lat) };
        cache[key] = entry;
      }
      const match = matchFootprints(record, entry.footprints);
      results[i] = { ...base, status: match.status, score: match.score, modelCoverage: match.modelCoverage ?? null,
        officialCoverage: match.officialCoverage ?? null, bin: match.footprint?.bin ?? null, candidates: entry.footprints.length,
        retrievedAt: entry.retrievedAt };
    } catch (error) {
      results[i] = { ...base, status: 'error', code: error.code || error.name, message: error.message };
    }
    completed++;
    if (completed % 10 === 0) console.log(`Footprints ${completed}/${samples.length}`);
    // Bound traffic to two requests at once, with a small inter-request gap.
    await new Promise(resolve => setTimeout(resolve, 150));
  }
}
await Promise.all([worker(), worker()]);
await fs.writeFile(cacheFile, JSON.stringify(cache, null, 2) + '\n');
const summaries = [...new Set(sites.map(site => site.borough))].map(borough => {
  const rows = results.filter(row => row.borough === borough), counts = { matched: 0, ambiguous: 0, none: 0, error: 0 };
  for (const row of rows) counts[row.status]++;
  return { borough, samples: rows.length, ...counts, matchedFraction: counts.matched / rows.length };
});

const searchQueries = [
  ['Manhattan', '20 West 34th Street Manhattan', '1'],
  ['Brooklyn', '1321 Flatbush Avenue Brooklyn', '3'],
  ['Queens', '22-25 Jackson Avenue Queens', '4'],
  ['The Bronx', '851 Grand Concourse Bronx', '2'],
  ['Staten Island', '10 Richmond Terrace Staten Island', '5'],
];
const searches = [];
for (const [borough, query, prefix] of searchQueries) {
  try {
    const addresses = await searchAddresses(query), address = addresses.find(row => row.bin.startsWith(prefix));
    if (!address) { searches.push({ borough, query, status: 'no-address', resultCount: addresses.length }); continue; }
    const footprints = await getFootprintsByBin(address.bin);
    if (footprints.length !== 1) { searches.push({ borough, query, ...address, status: 'nonunique-footprint', footprintCount: footprints.length }); continue; }
    const point = officialInteriorPoint(footprints[0]);
    if (!point) { searches.push({ borough, query, ...address, status: 'invalid-footprint' }); continue; }
    const [tx, tz] = tileId(...point).split('_').map(Number), records = [];
    for (let z = -1; z <= 1; z++) for (let x = -1; x <= 1; x++) records.push(...await tileRecords(`${tx + x}_${tz + z}`));
    const match = matchModelBuilding(footprints[0], records);
    searches.push({ borough, query, ...address, status: match.status, modelId: match.record?.id ?? null, score: match.score });
  } catch (error) { searches.push({ borough, query, status: 'error', code: error.code || error.name, message: error.message }); }
}
const failures = [];
for (const value of ['123', "3120364' OR 1=1"]) {
  try { validateBin(value); failures.push({ probe: 'invalid BIN', rejected: false }); }
  catch (error) { failures.push({ probe: 'invalid BIN', rejected: true, code: error.code }); }
}
try { await getFootprintsAt(-0.12, 51.5); failures.push({ probe: 'outside NYC', rejected: false }); }
catch (error) { failures.push({ probe: 'outside NYC', rejected: true, code: error.code }); }
const report = { generatedAt: new Date().toISOString(), dataset: 'Valdrada v0.7.1', perTile,
  thresholds: { minimumCoverageOfBoth: MIN_FOOTPRINT_COVERAGE, minimumIoU: MIN_FOOTPRINT_IOU },
  methodology: 'Two fixed neighborhoods per borough; evenly spaced original record indices; 2 concurrent requests; exact overlap against official footprints containing a polygon-interior point. Small convenience sample, not a citywide estimate.',
  sites, summaries, searches, failures, results };
await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ summaries, searches, failures }, null, 2));
console.log(`Full evidence: ${path.join(output, 'report.json')}`);
