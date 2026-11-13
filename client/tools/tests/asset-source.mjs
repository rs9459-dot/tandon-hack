// Production asset source (#9): offline checks with a mocked release CDN, Cache Storage and Web Crypto (node's own).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, webcrypto } from 'node:crypto';
import { bankPath, createAssetSource } from '../../src/asset-source.js';
import { releaseAssets, releaseListing } from '../releaseAssets.js';

const REV = 'efff244716ac9c33d03ff01173185077740819c8';
const BASE = `https://huggingface.co/datasets/mehmetkeremturkcan/valdrada/resolve/${REV}/Content/`;
const ORIGIN = 'https://explorer.example';
const sha = data => createHash('sha256').update(data).digest('hex');
const tile = Buffer.from('CTL1 verified tile body');
const manifest = Buffer.from('{"tiles":{},"macros":{}}');

class MemoryCaches {
  constructor() { this.stores = new Map(); this.puts = 0; }
  async open(name) {
    if (!this.stores.has(name)) this.stores.set(name, new Map());
    const store = this.stores.get(name), self = this;
    return { async match(url) { const hit = store.get(url); return hit ? new Response(hit.slice(0)) : undefined; },
      async put(url, response) { self.puts++; store.set(url, await response.arrayBuffer()); },
      async delete(url) { return store.delete(url); } };
  }
  async keys() { return [...this.stores.keys()]; }
  async delete(name) { return this.stores.delete(name); }
}
function fixture({ responses = {}, files } = {}) {
  const calls = [], caches = new MemoryCaches(), sleeps = [];
  const index = { revision: REV, files: files || { 'tiles/t_1_2.bin': [tile.length, sha(tile)], 'tiles/manifest.json': [manifest.length, sha(manifest)] } };
  const fetchImpl = async (url, init) => {
    url = String(url); calls.push(url);
    if (url === `${ORIGIN}/asset-index.json`) return new Response(JSON.stringify(index));
    if (url.startsWith(ORIGIN) || url.startsWith('/')) return new Response('same-origin passthrough');
    const queued = responses[url.slice(BASE.length)];
    const next = Array.isArray(queued) ? queued.shift() : queued;
    if (typeof next === 'function') return next(init);
    if (next) return next;
    return new Response(url.endsWith('manifest.json') ? manifest : tile);
  };
  const source = createAssetSource({ base: BASE, revision: REV, indexUrl: `${ORIGIN}/asset-index.json`, origin: ORIGIN,
    fetchImpl, cacheStorage: caches, subtle: webcrypto.subtle, sleep: async ms => { sleeps.push(ms); } });
  return { source, calls, caches, sleeps, remote: calls => calls.filter(url => url.startsWith(BASE)) };
}

test('bank paths are recognized in relative, root-relative, same-origin and release URLs only', () => {
  const at = raw => bankPath(raw, { base: BASE, origin: ORIGIN, appRoot: '/' });
  assert.equal(at('tiles/t_1_2.bin'), 'tiles/t_1_2.bin');
  assert.equal(at('/tiles/manifest.json?v=1'), 'tiles/manifest.json');
  assert.equal(at(`${ORIGIN}/textures/pbr/asphalt/albedo.ktx2`), 'textures/pbr/asphalt/albedo.ktx2');
  assert.equal(at(`${BASE}models/trees25/trees25.bin`), 'models/trees25/trees25.bin');
  for (const other of ['/src/main.js', '/data/cityao.json', 'https://data.cityofnewyork.us/resource/x.json', '/tiles/', '/tiles/../package.json', 'https://evil.example/tiles/t_1_2.bin', '/tiles/%2e%2e/x'])
    assert.equal(at(other), null, other);
  assert.equal(bankPath('tiles/a.bin', { base: BASE, origin: ORIGIN, appRoot: '/app/' }), 'tiles/a.bin');
  assert.equal(bankPath('/tiles/a.bin', { base: BASE, origin: ORIGIN, appRoot: '/app/' }), null);
});

test('a bank file is fetched once from the pinned revision, verified, cached and served from cache afterwards', async () => {
  const f = fixture();
  const response = await f.source.fetch('/tiles/t_1_2.bin');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/octet-stream');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), tile);
  assert.deepEqual(f.remote(f.calls), [`${BASE}tiles/t_1_2.bin`]);
  assert.deepEqual([...f.caches.stores.keys()], [`valdrada-assets-${REV}`]);
  const again = await f.source.fetch('tiles/t_1_2.bin');
  assert.deepEqual(Buffer.from(await again.arrayBuffer()), tile);
  assert.equal(f.remote(f.calls).length, 1, 'the second request is served from Cache Storage');
  assert.equal(f.source.stats.cached, 1);
  assert.equal((await f.source.fetch('/src/main.js').then(r => r.text())), 'same-origin passthrough');
  assert.equal((await f.source.fetch('/tiles/t_1_2.bin', { method: 'HEAD' }).then(r => r.headers.get('content-length'))), String(tile.length));
});

test('integrity failures are retried, never cached, and finally fail the request', async () => {
  const bad = () => new Response(Buffer.from('CTL1 tampered tile body'));
  const f = fixture({ responses: { 'tiles/t_1_2.bin': [bad(), bad(), bad(), bad()] } });
  await assert.rejects(f.source.fetch('/tiles/t_1_2.bin'), /size|SHA-256/);
  assert.equal(f.remote(f.calls).length, 4);
  assert.equal(f.caches.puts, 0);
  const sameSize = Buffer.from(tile); sameSize[0] ^= 1;
  const g = fixture({ responses: { 'tiles/t_1_2.bin': [new Response(sameSize), new Response(tile)] } });
  assert.deepEqual(Buffer.from(await (await g.source.fetch('/tiles/t_1_2.bin')).arrayBuffer()), tile, 'a SHA mismatch of the right size is retried');
  assert.equal(g.source.stats.retried, 1);
});

test('429 and 5xx are retried with Retry-After or backoff; 404 and other 4xx are not', async () => {
  const f = fixture({ responses: { 'tiles/t_1_2.bin': [new Response('', { status: 429, headers: { 'Retry-After': '2' } }), new Response('', { status: 503 }), new Response(tile)] } });
  assert.equal((await f.source.fetch('/tiles/t_1_2.bin')).status, 200);
  assert.deepEqual(f.sleeps, [2000, 800]);
  const g = fixture({ responses: { 'tiles/t_1_2.bin': [new Response('', { status: 403 })] } });
  await assert.rejects(g.source.fetch('/tiles/t_1_2.bin'), /HTTP 403/);
  assert.equal(g.remote(g.calls).length, 1);
  const h = fixture({ responses: { 'tiles/t_1_2.bin': [Promise.reject(new TypeError('network down')), new Response(tile)] } });
  assert.equal((await h.source.fetch('/tiles/t_1_2.bin')).status, 200);
});

test('paths outside the release are 404 without a network request; a failed index fails closed and is retried', async () => {
  const f = fixture();
  const missing = await f.source.fetch('/tiles/t_999_999.bin');
  assert.equal(missing.status, 404);
  assert.equal(f.remote(f.calls).length, 0);
  let indexCalls = 0;
  const source = createAssetSource({ base: BASE, revision: REV, indexUrl: `${ORIGIN}/asset-index.json`, origin: ORIGIN, cacheStorage: null, subtle: webcrypto.subtle,
    fetchImpl: async url => String(url).endsWith('asset-index.json')
      ? (++indexCalls === 1 ? new Response('', { status: 503 }) : new Response(JSON.stringify({ revision: REV, files: { 'tiles/t_1_2.bin': [tile.length, sha(tile)] } })))
      : new Response(tile) });
  await assert.rejects(source.fetch('/tiles/t_1_2.bin'), /Asset index HTTP 503/);
  assert.equal((await source.fetch('/tiles/t_1_2.bin')).status, 200, 'works without Cache Storage after the index is retried');
  const wrong = createAssetSource({ base: BASE, revision: REV, indexUrl: `${ORIGIN}/i.json`, origin: ORIGIN, cacheStorage: null, subtle: webcrypto.subtle,
    fetchImpl: async () => new Response(JSON.stringify({ revision: 'f'.repeat(40), files: {} })) });
  await assert.rejects(wrong.fetch('/tiles/t_1_2.bin'), /does not match this build/);
});

test('concurrent callers share one download; an aborted caller does not cancel the others', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const f = fixture({ responses: { 'tiles/t_1_2.bin': async () => { await gate; return new Response(tile); } } });
  const controller = new AbortController();
  const a = f.source.fetch('/tiles/t_1_2.bin', { signal: controller.signal }), b = f.source.fetch('tiles/t_1_2.bin');
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  await assert.rejects(a, { name: 'AbortError' });
  release();
  assert.deepEqual(Buffer.from(await (await b).arrayBuffer()), tile);
  assert.equal(f.remote(f.calls).length, 1);
  await assert.rejects(f.source.fetch('/tiles/t_1_2.bin', { signal: AbortSignal.abort() }), { name: 'AbortError' });
});

test('damaged cache entries are replaced; caches of other revisions are pruned', async () => {
  const f = fixture();
  const store = await f.caches.open(`valdrada-assets-${REV}`);
  await store.put(`${BASE}tiles/t_1_2.bin`, new Response('short'));
  await f.caches.open('valdrada-assets-oldrevision'); await f.caches.open('unrelated-cache');
  assert.deepEqual(Buffer.from(await (await f.source.fetch('/tiles/t_1_2.bin')).arrayBuffer()), tile);
  assert.equal(f.remote(f.calls).length, 1);
  await f.source.pruneOldCaches();
  assert.deepEqual((await f.caches.keys()).sort(), ['unrelated-cache', `valdrada-assets-${REV}`]);
  assert.equal(f.source.urlFor('textures/marina/deck.jpg'), `${BASE}textures/marina/deck.jpg`);
  assert.equal(f.source.urlFor('/src/x.png'), '/src/x.png');
});

test('the build plugin pins a commit, emits the index and copies public/ without the banks', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'release-assets-'));
  try {
    const publicDir = path.join(root, 'public'), outDir = path.join(root, 'dist'), cacheDir = path.join(root, 'cache');
    for (const dir of ['tiles', 'models/x', 'textures', 'tiles_dev', 'data', 'fonts']) await fs.mkdir(path.join(publicDir, dir), { recursive: true });
    for (const file of ['tiles/manifest.json', 'models/x/a.glb', 'textures/a.ktx2', 'tiles_dev/b.bin', 'data/keep.json', 'fonts/keep.woff2', 'explorer-icon.svg']) await fs.writeFile(path.join(publicDir, file), 'x');
    await fs.mkdir(outDir);
    const listings = [];
    const fetchImpl = async url => { listings.push(String(url)); const bank = /Content\/(\w+)\?/.exec(url)[1];
      return new Response(JSON.stringify(bank === 'tiles' ? [{ type: 'file', path: 'Content/tiles/manifest.json', size: 1, lfs: { oid: 'a'.repeat(64) } }, { type: 'directory', path: 'Content/tiles/x' }] : [])); };
    await assert.rejects(releaseListing({ revision: 'v0.7.1', cacheDir, fetchImpl }), /40-character/);
    const plugin = releaseAssets({ publicDir, cacheDir, env: { VALDRADA_ASSET_REVISION: REV }, fetchImpl });
    const config = plugin.config({}, { command: 'build' });
    assert.equal(config.build.copyPublicDir, false);
    assert.deepEqual(JSON.parse(config.define.__ASSET_SOURCE__), { base: BASE, revision: REV, index: 'asset-index.json' });
    plugin.configResolved({ root, build: { outDir: 'dist' } });
    const [preload] = plugin.transformIndexHtml('', { filename: path.join(root, 'index.html') });
    assert.equal(preload.injectTo, 'head-prepend');
    assert.match(preload.children, /'view'\)!=='records'/, 'records-only view does not preload the index');
    assert.equal(plugin.transformIndexHtml('', { filename: path.join(root, 'explorer-credits.html') }), undefined);
    const emitted = [];
    await plugin.generateBundle.call({ emitFile: file => emitted.push(file) });
    assert.equal(emitted[0].fileName, 'asset-index.json');
    assert.deepEqual(JSON.parse(emitted[0].source).files, { 'tiles/manifest.json': [1, 'a'.repeat(64)] });
    assert.ok(listings.every(url => url.includes(`/tree/${REV}/`)), 'the listing is read at the pinned commit');
    await plugin.writeBundle();
    const copied = (await fs.readdir(outDir, { recursive: true })).sort();
    assert.deepEqual(copied, ['data', 'data/keep.json', 'explorer-icon.svg', 'fonts', 'fonts/keep.woff2']);
    // without a revision: dev and ordinary builds are untouched
    const off = releaseAssets({ publicDir, cacheDir, env: {}, fetchImpl });
    assert.deepEqual(off.config({}, { command: 'build' }), { define: { __ASSET_SOURCE__: 'null' } });
    off.config({}, { command: 'build' }); assert.equal(off.transformIndexHtml('', { filename: path.join(root, 'index.html') }), undefined);
    assert.throws(() => releaseAssets({ publicDir, cacheDir, env: { VALDRADA_ASSET_REVISION: REV, VITE_ASSET_BASE: 'http://mirror/' } }).config({}, { command: 'build' }), /https/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('vercel.json pins one release commit for the build and all three bank rewrites', async () => {
  const config = JSON.parse(await fs.readFile(new URL('../../../vercel.json', import.meta.url), 'utf8'));
  const build = /VALDRADA_ASSET_REVISION=([0-9a-f]{40})\b/.exec(config.buildCommand)?.[1];
  assert.ok(build, 'the Vercel build reads banks from a pinned commit');
  const banks = ['tiles', 'models', 'textures'];
  for (const bank of banks) {
    const rewrite = config.rewrites.find(r => r.source === `/${bank}/:path*`);
    assert.ok(rewrite, `${bank} rewrite exists as a fallback`);
    assert.equal(rewrite.destination, `https://huggingface.co/datasets/mehmetkeremturkcan/valdrada/resolve/${build}/Content/${bank}/:path*`);
  }
  const index = config.headers.find(h => h.source === '/asset-index.json');
  assert.match(index?.headers.find(h => h.key === 'Cache-Control')?.value || '', /must-revalidate|no-cache/, 'the index revalidates with each deployment');
});
