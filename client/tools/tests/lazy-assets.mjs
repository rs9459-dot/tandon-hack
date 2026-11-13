import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { lazyAssets } from '../lazyAssets.js';

const nativeFetch = globalThis.fetch;
async function fixture({ offline = false, badHash = false } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nyc-lazy-assets-'));
  const publicDir = path.join(root, 'public'); await fs.mkdir(publicDir);
  const body = Buffer.from('verified city tile fixture');
  let downloads = 0, listings = 0;
  globalThis.fetch = async url => {
    assert.ok(String(url).startsWith('https://huggingface.co/'));
    if (String(url).includes('/api/datasets/')) {
      listings++;
      const entries = String(url).includes('/Content/tiles?') ? [{ type: 'file', path: 'Content/tiles/t_0_0.bin', size: body.length,
        lfs: { oid: badHash ? '0'.repeat(64) : createHash('sha256').update(body).digest('hex') } }] : [];
      return new Response(JSON.stringify(entries));
    }
    downloads++; await new Promise(resolve => setTimeout(resolve, 10));
    return new Response(body);
  };
  const previous = process.env.VALDRADA_LAZY;
  process.env.VALDRADA_LAZY = offline ? '0' : '1';
  const plugin = lazyAssets({ publicDir, cacheDir: path.join(root, 'cache') });
  if (previous === undefined) delete process.env.VALDRADA_LAZY; else process.env.VALDRADA_LAZY = previous;
  let handler; plugin.configureServer({ middlewares: { use(fn) { handler = fn; } } });
  const server = createServer((req, res) => handler(req, res, error => { res.statusCode = error ? 500 : 404; res.end(); }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { root, publicDir, body, plugin, get downloads() { return downloads; }, get listings() { return listings; },
    get: (url, options) => nativeFetch(`http://127.0.0.1:${server.address().port}${url}`, options),
    async close() { globalThis.fetch = nativeFetch; await new Promise(resolve => server.close(resolve)); await fs.rm(root, { recursive: true, force: true }); },
  };
}

test('missing pinned assets download once, verify, and serve from disk with HEAD and ETag support', async () => {
  const f = await fixture();
  try {
    const responses = await Promise.all([f.get('/tiles/t_0_0.bin'), f.get('/tiles/t_0_0.bin')]);
    for (const response of responses) { assert.equal(response.status, 200); assert.equal(await response.text(), f.body.toString()); }
    assert.equal(f.downloads, 1); assert.equal(f.listings, 3);
    const head = await f.get('/tiles/t_0_0.bin', { method: 'HEAD' });
    assert.equal(head.headers.get('content-length'), String(f.body.length)); assert.equal(await head.text(), '');
    const cached = await f.get('/tiles/t_0_0.bin', { headers: { 'if-none-match': head.headers.get('etag') } });
    assert.equal(cached.status, 304); assert.equal(f.downloads, 1);
    assert.equal((await f.get('/tiles/not-in-release.bin')).status, 404);
  } finally { await f.close(); }
});

test('offline assets never fetch and normalized paths cannot escape allowed banks', async () => {
  const f = await fixture({ offline: true });
  try {
    await fs.writeFile(path.join(f.publicDir, 'outside.txt'), 'not a city-bank asset');
    assert.equal((await f.get('/tiles/missing.bin')).status, 404);
    assert.equal((await f.get('/tiles/%2e%2e%2foutside.txt')).status, 400);
    assert.equal(f.downloads, 0); assert.equal(f.listings, 0);
  } finally { await f.close(); }
});

test('a corrupt remote asset never becomes a cached city tile', async () => {
  const f = await fixture({ badHash: true });
  try {
    assert.equal((await f.get('/tiles/t_0_0.bin')).status, 502);
    assert.equal(f.downloads, 3);
    await assert.rejects(fs.stat(path.join(f.publicDir, 'tiles/t_0_0.bin')), { code: 'ENOENT' });
    assert.deepEqual(await fs.readdir(path.join(f.publicDir, 'tiles')), []);
  } finally { await f.close(); }
});

test('fetchAsset gives scripts the same verified, deduplicated download without a server', async () => {
  const f = await fixture();
  try {
    const { fetchAsset } = f.plugin.api;
    const [a, b] = await Promise.all([fetchAsset('tiles/t_0_0.bin'), fetchAsset('/tiles/t_0_0.bin')]);
    assert.equal(a, b);
    assert.deepEqual(await fs.readFile(a), f.body);
    assert.equal(f.downloads, 1);
    assert.equal(await fetchAsset('tiles/t_0_0.bin'), a);   // already on disk: no new download
    assert.equal(f.downloads, 1);
    await assert.rejects(fetchAsset('tiles/../../outside.txt'), /not a release asset path/);
    await assert.rejects(fetchAsset('tiles/not-in-release.bin'), /not in release/);
  } finally { await f.close(); }
});

test('fetchAsset refuses to reach the network when VALDRADA_LAZY=0', async () => {
  const f = await fixture({ offline: true });
  try {
    await assert.rejects(f.plugin.api.fetchAsset('tiles/t_0_0.bin'), /VALDRADA_LAZY=0/);
    assert.equal(f.downloads, 0);
  } finally { await f.close(); }
});
