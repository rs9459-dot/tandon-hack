// Pinned sources and bulk downloads for the PAD coverage audit. Everything lands in .cache/address-coverage/
// (gitignored). The PAD release is pinned by URL and SHA-256; live NYC Open Data exports cannot be pinned upstream, so
// each export records its retrieval time, the dataset's rowsUpdatedAt, its row count and the SHA-256 of the saved file.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const CACHE = path.join(ROOT, '.cache', 'address-coverage');
const UA = { 'User-Agent': 'NYC-Building-Explorer-coverage-audit/1.0' };

export const PAD = Object.freeze({
  version: '26c',
  url: 'https://s-media.nyc.gov/agencies/dcp/assets/files/zip/data-tools/bytes/pad/pad_26c.zip',
  bytes: 46236382,
  sha256: '7d37fd4d1d194cbe29e37069ac402bc4e99344fa6a05d6ed4688b68b1e23d21a',
  files: { adr: 'bobaadr.txt', bbl: 'bobabbl.txt', snd: 'snd26Ccow.txt' },
  page: 'https://www.nyc.gov/content/planning/pages/resources/datasets/property-address-directory',
});
// GeoSearch's PAD normalizer at the commit that moved it to 26c (version.env VERSION=26c).
export const GEOSEARCH_NORMALIZER = Object.freeze({
  repo: 'https://github.com/NYCPlanning/labs-geosearch-pad-normalize',
  commit: 'bac9456b5ff49bca20b673f9307514eea35985fd',
});
export const OPEN_DATA = Object.freeze({
  // The dataset the app queries for footprints (client/src/explorer/nyc-api.js NYC_DATASETS.footprints).
  footprints: { id: '5zhs-2jue', select: 'bin,doitt_id,base_bbl,feature_code,last_status_type', order: 'doitt_id' },
  // Footprint centroids: the BIN coordinate source in GeoSearch's normalizer (_download_data.R).
  centroids: { id: 'u9wf-3gbt', select: 'bin,doitt_id,the_geom', order: 'doitt_id' },
  // PLUTO tax-lot centroids stand in for GeoSearch's BBL fallback (it reads MapPLUTO from Carto at build time).
  pluto: { id: '64uk-42ks', select: 'bbl,version', where: 'latitude IS NOT NULL', order: 'bbl' },
});
export const MODEL = Object.freeze({ release: 'v0.7.1', repo: 'mehmetkeremturkcan/valdrada' });

const appToken = String(process.env.NYC_APP_TOKEN || process.env.VITE_NYC_APP_TOKEN || '').trim();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function sha256File(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
// NYC Open Data intermittently answers 503 under load; back off (3 s doubling, capped at 60 s) before giving up.
async function fetchRetry(url, init = {}, attempts = 7) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try {
      const response = await fetch(url, { headers: UA, signal: AbortSignal.timeout(300000), ...init });
      if (response.ok) return response;
      last = new Error(`HTTP ${response.status} for ${url}`);
      if (response.status < 500 && response.status !== 429) break;
    } catch (error) { last = error; }
    if (i < attempts - 1) await sleep(Math.min(60000, 3000 * 2 ** i));
  }
  throw last;
}
async function download(url, target) {
  const response = await fetchRetry(url);
  const part = `${target}.part`;
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const out = fs.createWriteStream(part);
  for await (const chunk of response.body) if (!out.write(chunk)) await new Promise(r => out.once('drain', r));
  await new Promise((resolve, reject) => out.end(err => err ? reject(err) : resolve()));
  await fsp.rename(part, target);
}

/** Download (once) and verify the pinned PAD zip, then extract the three tables. Returns their paths. */
export async function ensurePad(log = console.log) {
  const dir = path.join(CACHE, 'pad'), zip = path.join(dir, `pad_${PAD.version}.zip`);
  if (!fs.existsSync(zip)) { log(`Downloading PAD ${PAD.version} (${(PAD.bytes / 1e6).toFixed(1)} MB)`); await download(PAD.url, zip); }
  const sha = await sha256File(zip);
  if (sha !== PAD.sha256) throw new Error(`PAD ${PAD.version} checksum mismatch: ${sha}. Delete ${zip} and rerun.`);
  const extracted = path.join(dir, PAD.version);
  const files = Object.fromEntries(Object.entries(PAD.files).map(([k, f]) => [k, path.join(extracted, f)]));
  if (!Object.values(files).every(f => fs.existsSync(f))) {
    await fsp.mkdir(extracted, { recursive: true });
    execFileSync('unzip', ['-oq', zip, ...Object.values(PAD.files), '-d', extracted]);
  }
  return { zip, sha256: sha, files };
}

async function datasetMeta(id) {
  const response = await fetchRetry(`https://data.cityofnewyork.us/api/views/${id}.json`);
  const meta = await response.json();
  return { id, name: meta.name, rowsUpdatedAt: meta.rowsUpdatedAt ? new Date(meta.rowsUpdatedAt * 1000).toISOString() : null };
}

/** Bulk CSV export of selected columns through paged SODA requests (100k rows/page, sequential). Cached by name. */
export async function ensureExport(name, { refresh = false, log = console.log } = {}) {
  const spec = OPEN_DATA[name];
  const dir = path.join(CACHE, 'open-data'), file = path.join(dir, `${name}.csv`), metaFile = path.join(dir, `${name}.json`);
  if (!refresh && fs.existsSync(file) && fs.existsSync(metaFile)) return { file, meta: JSON.parse(await fsp.readFile(metaFile, 'utf8')) };
  await fsp.mkdir(dir, { recursive: true });
  const meta = { ...(await datasetMeta(spec.id)), select: spec.select, where: spec.where || null, retrievedAt: new Date().toISOString() };
  const part = `${file}.part`, out = fs.createWriteStream(part);
  const PAGE = 100000;
  let rows = 0, header = null;
  for (let offset = 0; ; offset += PAGE) {
    const params = new URLSearchParams({ $select: spec.select, $order: spec.order, $limit: String(PAGE), $offset: String(offset) });
    if (spec.where) params.set('$where', spec.where);
    if (appToken) params.set('$$app_token', appToken);
    const text = await (await fetchRetry(`https://data.cityofnewyork.us/resource/${spec.id}.csv?${params}`)).text();
    const lines = text.split('\n').filter(Boolean);
    if (!lines.length) break;
    if (header === null) { header = lines[0]; out.write(`${header}\n`); }
    else if (lines[0] !== header) throw new Error(`${name}: header changed between pages`);
    const body = lines.slice(1);
    if (body.length) out.write(`${body.join('\n')}\n`);
    rows += body.length;
    log(`  ${name}: ${rows.toLocaleString()} rows`);
    if (body.length < PAGE) break;
    await sleep(500);
  }
  await new Promise((resolve, reject) => out.end(err => err ? reject(err) : resolve()));
  await fsp.rename(part, file);
  Object.assign(meta, { rows, bytes: (await fsp.stat(file)).size, sha256: await sha256File(file) });
  await fsp.writeFile(metaFile, JSON.stringify(meta, null, 2) + '\n');
  return { file, meta };
}

/** Official footprint geometry intersecting a lon/lat box (one paged query per sampled model tile). */
export async function footprintsInBox([west, south, east, north]) {
  const polygon = `POLYGON((${west} ${south}, ${east} ${south}, ${east} ${north}, ${west} ${north}, ${west} ${south}))`;
  const rows = [];
  for (let offset = 0; ; offset += 5000) {
    const params = new URLSearchParams({ $select: 'bin,doitt_id,base_bbl,the_geom', $where: `intersects(the_geom, '${polygon}')`,
      $order: 'doitt_id', $limit: '5000', $offset: String(offset) });
    if (appToken) params.set('$$app_token', appToken);
    const page = await (await fetchRetry(`https://data.cityofnewyork.us/resource/${OPEN_DATA.footprints.id}.json?${params}`)).json();
    if (!Array.isArray(page)) throw new Error('Unexpected footprint response');
    rows.push(...page);
    if (page.length < 5000) break;
    await sleep(300);
  }
  return rows;
}

/** Release index of the pinned Valdrada model (path -> {size, sha}); reuses a checkout's lazy-asset cache when present. */
export async function modelIndex() {
  const candidates = [path.join(ROOT, '.cache', `valdrada-${MODEL.release}-index.json`),
    path.join(ROOT, '..', 'tandon-hack', '.cache', `valdrada-${MODEL.release}-index.json`)];
  for (const file of candidates) if (fs.existsSync(file)) return new Map(JSON.parse(await fsp.readFile(file, 'utf8')));
  const entries = [];
  let url = `https://huggingface.co/api/datasets/${MODEL.repo}/tree/${MODEL.release}/Content/tiles?recursive=true&limit=1000`;
  while (url) {
    const response = await fetchRetry(url);
    for (const e of await response.json()) if (e.type === 'file') entries.push([e.path.slice('Content/'.length), { size: e.size, sha: e.lfs?.oid || null }]);
    url = /<([^>]+)>; rel="next"/.exec(response.headers.get('link') || '')?.[1] || null;
  }
  return new Map(entries);
}

/** Fetch one release tile into client/public/tiles (same layout as the lazy-asset server), verifying size and SHA-256. */
export async function ensureTile(file, index) {
  const target = path.join(ROOT, 'client', 'public', 'tiles', file);
  const entry = index.get(`tiles/${file}`);
  if (!entry) return { file, status: 'not-in-release' };
  if (fs.existsSync(target) && (await fsp.stat(target)).size === entry.size) return { file, status: 'cached', bytes: 0 };
  const response = await fetchRetry(`https://huggingface.co/datasets/${MODEL.repo}/resolve/${MODEL.release}/Content/tiles/${file}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length !== entry.size) throw new Error(`${file}: size ${buffer.length} != ${entry.size}`);
  if (entry.sha && crypto.createHash('sha256').update(buffer).digest('hex') !== entry.sha) throw new Error(`${file}: SHA-256 mismatch`);
  const part = `${target}.${process.pid}.part`;
  await fsp.writeFile(part, buffer);
  await fsp.rename(part, target);
  return { file, status: 'downloaded', bytes: buffer.length };
}
