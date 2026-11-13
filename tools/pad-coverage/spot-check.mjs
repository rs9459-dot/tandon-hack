// Small, rate-limited live check of the offline corpus against NYC GeoSearch. It validates the pipeline's predictions
// on a seeded stratified sample; it is not a coverage measurement and must stay small (default 10 per borough,
// one request every 1.5 s, sequential). Requires a prior run of audit.mjs (reads the corpus from .cache).
//
//   node tools/pad-coverage/spot-check.mjs [--per-borough=10] [--seed=26]
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { parseSearchResults } from '../../client/src/explorer/nyc-api.js';
import { CACHE, PAD, ROOT } from './sources.mjs';
import { rng } from './model-sample.mjs';
import { BOROUGHS, parseHnd } from './pad.mjs';

const perBorough = Number(process.argv.find(a => a.startsWith('--per-borough='))?.split('=')[1] || 10);
const seed = Number(process.argv.find(a => a.startsWith('--seed='))?.split('=')[1] || 26);
if (!Number.isInteger(perBorough) || perBorough < 1 || perBorough > 12) throw new Error('--per-borough must be 1..12 (keep live traffic small)');
const GAP_MS = 1500;

async function* readNdjson(file) {
  const rl = readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  for await (const line of rl) if (line) yield JSON.parse(line);
}

// Strata per borough, in quota priority. Each keeps one seeded reservoir sample (streaming: the corpus is large).
const strata = [
  ['single address, predicted indexed', a => !a.ranged && a.geosearch === 'indexed' && a.binStatus === 'valid'],
  ['inside an expanded range, predicted indexed', a => a.ranged && a.geosearch === 'indexed' && a.binStatus === 'valid'],
  ['hyphenated house number', a => a.houseNumber.includes('-') && a.geosearch === 'indexed'],
  ['house-number suffix', a => parseHnd(a.houseNumber)?.suffix && a.geosearch.startsWith('indexed')],
  ['vanity address', a => a.kinds.includes('vanity') && a.geosearch.startsWith('indexed')],
  ['street-name alias', a => a.aliases.length > 1 && a.geosearch === 'indexed', a => a.aliases.find(n => n !== a.street)],
  ['same text in another borough', a => a.textInOtherBorough && a.geosearch === 'indexed'],
  ['predicted absent: range form not emitted', a => a.geosearch.startsWith('dropped') || a.geosearch === 'not-emitted'],
  ['predicted absent: no coordinate', a => a.geosearch === 'no-coordinate'],
  ['pseudo-address (outside denominator)', a => a.pseudo && !a.alsoAddress],
];
const random = rng(seed), reservoir = new Map(), seen = new Map();
function offer(a) {
  strata.forEach(([name, filter], i) => {
    if (!filter(a)) return;
    const key = `${a.borough}|${i}`, n = (seen.get(key) || 0) + 1;
    seen.set(key, n);
    if (random() * n < 1) reservoir.set(key, a);
  });
}
for await (const a of readNdjson(path.join(CACHE, `corpus-${PAD.version}.ndjson.gz`))) offer(a);
for await (const p of readNdjson(path.join(CACHE, `pseudo-${PAD.version}.ndjson.gz`))) offer({ ...p, pseudo: true, geosearch: 'pseudo', kinds: [], aliases: [], ranged: false, binStatus: 'placeholder (pseudo)' });
const samples = [];
for (const borough of Object.values(BOROUGHS)) {
  let taken = 0;
  strata.forEach(([stratum, , streetOf], i) => {
    const pick = reservoir.get(`${borough}|${i}`);
    if (!pick || taken >= perBorough) return;
    samples.push({ borough, stratum, key: pick.key, houseNumber: pick.houseNumber, street: streetOf?.(pick) || pick.street,
      expectedBins: pick.bins, prediction: pick.geosearch, binStatus: pick.binStatus || 'placeholder (pseudo)' });
    taken++;
  });
}

const norm = s => String(s ?? '').toUpperCase().replace(/\s+/g, ' ').trim();
const results = [];
for (const s of samples) {
  const text = `${s.houseNumber} ${s.street}, ${s.borough}`;
  const url = `https://geosearch.planninglabs.nyc/v2/search?${new URLSearchParams({ text, size: '25' })}`;
  const row = { ...s, query: text, checkedAt: new Date().toISOString() };
  try {
    const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const features = data.features || [];
    const exact = features.filter(f => norm(f.properties?.housenumber) === norm(s.houseNumber) && f.properties?.borough === s.borough);
    row.resultCount = features.length;
    row.exactHouseNumberInBorough = exact.length > 0;
    row.expectedBinFound = exact.some(f => s.expectedBins.includes(String(f.properties?.addendum?.pad?.bin)));
    row.returnedBins = [...new Set(exact.map(f => String(f.properties?.addendum?.pad?.bin)))];
    row.padVersions = [...new Set(features.map(f => f.properties?.addendum?.pad?.version).filter(Boolean))];
    // How the app's own parser treats the matching result (a placeholder BIN would pass its regex).
    const parsed = parseSearchResults({ features: exact });
    row.appIdentity = [...new Set(parsed.map(p => `${p.identityStatus}:${p.bin}`))];
  } catch (error) { row.error = error.message; }
  results.push(row);
  console.log(`${row.error ? 'ERROR' : row.expectedBinFound ? 'FOUND' : row.exactHouseNumberInBorough ? 'OTHER-BIN' : 'ABSENT'} ${s.borough} | ${s.stratum} | ${text}`);
  await new Promise(resolve => setTimeout(resolve, GAP_MS));
}
const report = { checkedAt: new Date().toISOString(), service: 'https://geosearch.planninglabs.nyc/v2/search', pad: PAD.version, seed, perBorough,
  note: 'Seeded stratified spot check of offline predictions; not a coverage estimate.', queries: results.length, results };
await fsp.mkdir(path.join(ROOT, 'output/pad-coverage'), { recursive: true });
await fsp.writeFile(path.join(ROOT, 'output/pad-coverage/spot-check.json'), JSON.stringify(report, null, 2) + '\n');
console.log(`${results.length} live queries. Evidence: output/pad-coverage/spot-check.json`);
