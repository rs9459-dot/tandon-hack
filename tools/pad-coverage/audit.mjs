// Offline NYC address and footprint coverage audit against a pinned PAD release.
//
//   node tools/pad-coverage/audit.mjs [--skip-model] [--tiles-per-borough=8] [--seed=26] [--refresh-open-data] [--write-doc]
//
// Downloads (once, into .cache/address-coverage/): the pinned PAD zip, bulk column exports of NYC Open Data building
// footprints (5zhs-2jue), footprint centroids (u9wf-3gbt) and PLUTO lot centroids (64uk-42ks), and for the model join
// a seeded sample of Valdrada v0.7.1 tiles. No per-address GeoSearch queries are made here; see spot-check.mjs.
// Writes output/pad-coverage/report.json, .cache/address-coverage/corpus-<pad>.ndjson.gz and, with --write-doc,
// docs/pad-coverage.md.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';
import v8 from 'node:v8';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BOROUGHS, parseHnd, rowReader } from './pad.mjs';
import { AddressCorpus, addressBin, billingBbl, buildSndIndex, footprintStatus, geosearchPrediction } from './corpus.mjs';
import { CACHE, GEOSEARCH_NORMALIZER, MODEL, OPEN_DATA, PAD, ROOT, ensureExport, ensurePad } from './sources.mjs';
import { runModelSample } from './model-sample.mjs';
import { renderReport } from './report.mjs';

// The full corpus (~1.6 million addresses with aliases) needs more than Node's default heap on some machines.
if (v8.getHeapStatistics().heap_size_limit < 6e9 && !process.env.PAD_AUDIT_CHILD) {
  const child = spawnSync(process.execPath, ['--max-old-space-size=8192', fileURLToPath(import.meta.url), ...process.argv.slice(2)],
    { stdio: 'inherit', env: { ...process.env, PAD_AUDIT_CHILD: '1' } });
  process.exit(child.status ?? 1);
}
const arg = (name, fallback) => process.argv.find(a => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const flag = name => process.argv.includes(`--${name}`);
const started = Date.now();
const log = message => console.log(`[${((Date.now() - started) / 1000).toFixed(1)}s] ${message}`);

async function* lines(file) {
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) if (line) yield line;
}
async function* csvRows(file) {
  let read = null;
  for await (const line of lines(file)) {
    if (!read) { read = rowReader(line); continue; }
    yield read(line);
  }
}

log(`PAD ${PAD.version}`);
const pad = await ensurePad(log);
const refresh = flag('refresh-open-data');
const exports = {};
for (const name of ['footprints', 'centroids', 'pluto']) {
  try { exports[name] = await ensureExport(name, { refresh, log }); }
  catch (error) { if (name !== 'pluto') throw error; log(`PLUTO export unavailable (${error.message}); lot-centroid fallback not modelled`); }
}

log('Loading street names, condo billing lots, footprint and centroid indexes');
const sndLines = [];
for await (const line of lines(pad.files.snd)) sndLines.push(line);
const snd = buildSndIndex(sndLines);
const billing = new Map();
for await (const row of csvRows(pad.files.bbl)) {
  const pair = billingBbl(row);
  if (pair && Number(row.lot) >= 1001 && Number(row.lot) <= 6999) billing.set(pair[0], pair[1]);
}
const footprintCounts = new Map();
for await (const row of csvRows(exports.footprints.file)) footprintCounts.set(row.bin, (footprintCounts.get(row.bin) || 0) + 1);
const centroidBins = new Set(), centroidPoints = [];
for await (const row of csvRows(exports.centroids.file)) {
  centroidBins.add(row.bin);
  const m = /POINT \(([-\d.]+) ([-\d.]+)\)/.exec(row.the_geom);
  if (m && /^[1-5]\d{6}$/.test(row.bin) && !/^[1-5]0{6}$/.test(row.bin)) centroidPoints.push({ bin: row.bin, lon: Number(m[1]), lat: Number(m[2]) });
}
let lotCentroids = null;
if (exports.pluto) {
  lotCentroids = new Set();
  for await (const row of csvRows(exports.pluto.file)) lotCentroids.add(String(row.bbl).split('.')[0]);
}

log('Expanding PAD address ranges');
const corpus = new AddressCorpus({ snd, billing });
let adrRows = 0;
for await (const row of csvRows(pad.files.adr)) { corpus.addRow(row); adrRows++; }
log(`${adrRows.toLocaleString()} ADR rows -> ${corpus.addresses.size.toLocaleString()} addresses, ${corpus.pseudo.size.toLocaleString()} pseudo-addresses`);

// Address text shared across boroughs (or by two streets within one) needs the borough or a choice to resolve.
const textBoroughs = new Map(), textStreets = new Map();
for (const entry of corpus.addresses.values()) {
  const text = `${entry.hn} ${entry.stname}`, local = `${entry.boro}|${text}`, prior = textStreets.get(local);
  textBoroughs.set(text, (textBoroughs.get(text) || 0) | (1 << Number(entry.boro)));
  textStreets.set(local, prior === undefined || prior === entry.sc ? entry.sc : '*');
}

const zero = () => Object.fromEntries(Object.keys(BOROUGHS).map(b => [b, {}]));
const tally = { denominator: zero(), bin: zero(), footprint: zero(), discovery: zero(), ambiguity: zero(), outcome: zero(), distinctBins: zero() };
const bump = (table, boro, key, n = 1) => { table[boro][key] = (table[boro][key] || 0) + n; };
const binsByBorough = Object.fromEntries(Object.keys(BOROUGHS).map(b => [b, new Map()]));
const addressesByBin = new Map();
const corpusFile = path.join(CACHE, `corpus-${PAD.version}.ndjson.gz`);
const gz = zlib.createGzip(), corpusOut = fs.createWriteStream(corpusFile);
gz.pipe(corpusOut);
let aliasForms = 0;
for (const entry of corpus.addresses.values()) {
  const b = entry.boro;
  if (!BOROUGHS[b]) continue;
  bump(tally.denominator, b, 'addresses');
  if (entry.hn.includes('-')) bump(tally.denominator, b, 'hyphenated');
  if (parseHnd(entry.hn)?.suffix) bump(tally.denominator, b, 'suffixed');
  if (entry.kinds === 2) bump(tally.denominator, b, 'vanityOnly');
  if (entry.kinds === 3) bump(tally.denominator, b, 'realAndVanity');
  if (entry.ranged) bump(tally.denominator, b, 'fromRanges');
  if (entry.flags.includes('cross-prefix')) bump(tally.denominator, b, 'crossPrefix');
  if (corpus.pseudo.has(`${b}|${entry.sc}|${entry.hn}`)) bump(tally.denominator, b, 'alsoPseudo');
  const aliases = corpus.aliases(entry);
  aliasForms += aliases.length;
  bump(tally.denominator, b, 'nameForms', aliases.length);
  if (aliases.length > 1) bump(tally.denominator, b, 'withAliases');

  const text = `${entry.hn} ${entry.stname}`, mask = textBoroughs.get(text);
  const textInOtherBorough = (mask & ~(1 << Number(b))) !== 0;
  if (textInOtherBorough) bump(tally.ambiguity, b, 'textInOtherBorough');
  if (textStreets.get(`${b}|${text}`) === '*') bump(tally.ambiguity, b, 'textOnTwoStreetsInBorough');

  const bin = addressBin(entry);
  bump(tally.bin, b, bin.status);
  if (bin.appAccepts && bin.status !== 'valid' && bin.status !== 'temporary' && bin.status !== 'multi-bin') bump(tally.bin, b, 'appAcceptsUnusable');
  let footprint = 'n/a';
  if (bin.status === 'valid' || bin.status === 'temporary') {
    footprint = footprintStatus(footprintCounts.get(bin.bins[0]));
    bump(tally.footprint, b, footprint);
    binsByBorough[b].set(bin.bins[0], footprint);
    const list = addressesByBin.get(bin.bins[0]);
    if (list) list.n++; else addressesByBin.set(bin.bins[0], { n: 1, boro: b });
  }
  const discovery = geosearchPrediction(entry, { centroidBins, lotCentroids, billing });
  bump(tally.discovery, b, discovery);
  // What the explorer can do with this address (given a search hit): location-only without a usable BIN,
  // records by BIN, and a footprint to place in the 3D model when the BIN has exactly one official footprint.
  const outcome = bin.status === 'multi-bin' ? 'choose-between-bins'
    : bin.status !== 'valid' && bin.status !== 'temporary' ? (bin.appAccepts ? 'unusable-bin-accepted-by-app' : 'location-only')
    : footprint === 'single' ? 'records-and-footprint' : footprint === 'multiple' ? 'records-footprint-by-address-point' : 'records-only';
  bump(tally.outcome, b, outcome);
  gz.write(JSON.stringify({ key: `${entry.boro}|${entry.sc}|${entry.hn}`, borough: BOROUGHS[b], b5sc: entry.sc, houseNumber: entry.hn,
    street: entry.stname, aliases, kinds: entry.kinds === 1 ? ['real'] : entry.kinds === 2 ? ['vanity'] : ['real', 'vanity'],
    bins: entry.bins, bbls: entry.bbls, zip: entry.zip, ranged: entry.ranged, flags: entry.flags, binStatus: bin.status,
    footprint, geosearch: discovery, outcome, textInOtherBorough }) + '\n');
}
await new Promise(resolve => { corpusOut.on('close', resolve); gz.end(); });
// Pseudo-addresses are outside the denominator but GeoSearch indexes them, so the spot check samples them too.
const pseudoFile = path.join(CACHE, `pseudo-${PAD.version}.ndjson.gz`);
await fsp.writeFile(pseudoFile, zlib.gzipSync([...corpus.pseudo.entries()].map(([key, p]) =>
  JSON.stringify({ key, borough: BOROUGHS[p.boro], houseNumber: p.hn, street: p.stname, bins: [p.bin],
    alsoAddress: corpus.addresses.has(key) })).join('\n') + '\n'));
for (const [b, map] of Object.entries(binsByBorough)) {
  tally.distinctBins[b].bins = map.size;
  for (const status of map.values()) bump(tally.distinctBins, b, status);
}
log(`Corpus written: ${corpusFile}`);

let model = null;
if (!flag('skip-model')) {
  log('Model join sample');
  const sample = await runModelSample({ centroids: centroidPoints, footprintCounts, perBorough: Number(arg('tiles-per-borough', 8)),
    seed: Number(arg('seed', 26)), log });
  const byBorough = zero(), addressLevel = zero(), byStratum = zero();
  const seen = new Set(), perTile = {};
  for (const r of sample.results) {
    const b = r.bin[0];
    bump(byStratum, r.stratum, 'footprints');
    const tile = (perTile[r.tile] ??= { stratum: r.stratum, footprints: 0, matched: 0 });
    tile.footprints++; if (r.status === 'matched') tile.matched++;
    if (!BOROUGHS[b]) continue;
    const key = r.binRows > 1 ? `multi-row:${r.status}` : r.status;
    bump(byBorough, b, 'footprints'); bump(byBorough, b, key);
    // Address-level: PAD addresses whose single valid BIN has exactly this one official footprint.
    if (r.binRows === 1 && !seen.has(r.bin)) {
      seen.add(r.bin);
      const addresses = addressesByBin.get(r.bin);
      if (addresses) { bump(addressLevel, addresses.boro, 'addresses', addresses.n); bump(addressLevel, addresses.boro, r.status, addresses.n); }
    }
  }
  const tilesPerStratum = Object.fromEntries(Object.entries(sample.picks).map(([b, list]) => [b, list.map(p => p.tile)]));
  model = { perBorough: sample.perBorough, seed: sample.seed, tilesPerStratum, tiles: sample.tiles, byBorough, addressLevel, byStratum, perTile,
    scores: sample.results.filter(r => r.status === 'matched').map(r => r.score).sort((a, b) => a - b),
    examples: sample.results.filter(r => r.status !== 'matched').slice(0, 40) };
}

const elapsedSeconds = Math.round((Date.now() - started) / 1000);
const report = {
  generatedAt: new Date().toISOString(), elapsedSeconds,
  pad: { version: PAD.version, url: PAD.url, sha256: pad.sha256, bytes: PAD.bytes, adrRows },
  geosearchNormalizer: GEOSEARCH_NORMALIZER,
  openData: Object.fromEntries(Object.entries(exports).map(([k, v]) => [k, { ...v.meta, dataset: OPEN_DATA[k].id }])),
  model: model && { release: MODEL.release, ...model },
  rowCounts: corpus.rowCounts, shapes: corpus.shapes, rangeFlags: corpus.rangeFlags, failureCounts: corpus.failureCounts,
  failures: corpus.failures.slice(0, 50), pseudo: Object.fromEntries(Object.keys(BOROUGHS).map(b => [b, [...corpus.pseudo.values()].filter(p => p.boro === b).length])),
  aliasForms, tally,
  placeholderFootprintRows: [...footprintCounts].filter(([bin]) => /^[1-5]0{6}$/.test(bin)).reduce((s, [, c]) => s + c, 0),
};
let spot = null;
try { spot = JSON.parse(await fsp.readFile(path.join(ROOT, 'output/pad-coverage/spot-check.json'), 'utf8')); } catch {}
await fsp.mkdir(path.join(ROOT, 'output/pad-coverage'), { recursive: true });
await fsp.writeFile(path.join(ROOT, 'output/pad-coverage/report.json'), JSON.stringify(report, null, 2) + '\n');
if (flag('write-doc')) await fsp.writeFile(path.join(ROOT, 'docs/pad-coverage.md'), renderReport(report, spot));
log(`Done in ${elapsedSeconds}s. Report: output/pad-coverage/report.json${flag('write-doc') ? ', docs/pad-coverage.md' : ''}`);
