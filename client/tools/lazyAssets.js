// Lazy city assets for the dev and preview servers.
//
// The full browser banks (Content/tiles, models, textures) are 4,980 files / ~4.8 GB, but a session only ever touches
// the tiles around the camera and the models/textures its features use. Instead of requiring `npm run assets` up front,
// this middleware serves /tiles, /models and /textures from client/public when the file is there, and otherwise fetches
// that one file from the pinned Hugging Face release on first request, verifies it (size + SHA-256 from the release
// listing), stores it atomically in client/public, and serves it. The on-disk layout is identical to the full download,
// so `npm run assets` still works as an offline prefetch and both can be mixed.
//
// VALDRADA_LAZY=0 turns the network off: missing files are a plain 404, as with a fully downloaded checkout.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const RELEASE = 'v0.7.1';
const REPO = 'mehmetkeremturkcan/valdrada';
const BANKS = ['tiles', 'models', 'textures'];
const UA = { 'User-Agent': 'NYC-Building-Explorer/1.0' };
const MAX_PARALLEL = 6;
const TYPES = {
  '.json': 'application/json', '.bin': 'application/octet-stream', '.ktx2': 'image/ktx2', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json', '.hdr': 'image/vnd.radiance', '.exr': 'image/x-exr', '.txt': 'text/plain',
};

export function lazyAssets({ publicDir, cacheDir }) {
  const online = process.env.VALDRADA_LAZY !== '0';
  const indexFile = path.join(cacheDir, `valdrada-${RELEASE}-index.json`);
  const inflight = new Map();   // relative path -> Promise<void>
  const waiting = [];
  let running = 0, indexPromise = null;
  const stats = { files: 0, bytes: 0, failed: 0 };
  let logTimer = null;

  function loadIndex() {
    return indexPromise ??= (async () => {
      try { return new Map(JSON.parse(await fsp.readFile(indexFile, 'utf8'))); } catch {}
      const entries = [];
      for (const bank of BANKS) {
        let url = `https://huggingface.co/api/datasets/${REPO}/tree/${RELEASE}/Content/${bank}?recursive=true&limit=1000`;
        while (url) {
          const response = await fetch(url, { headers: UA, signal: AbortSignal.timeout(15000) });
          if (!response.ok) throw new Error(`release listing HTTP ${response.status}`);
          for (const e of await response.json()) {
            if (e.type === 'file') entries.push([e.path.slice('Content/'.length), { size: e.size, sha: e.lfs?.oid || null }]);
          }
          url = /<([^>]+)>; rel="next"/.exec(response.headers.get('link') || '')?.[1] || null;
        }
      }
      await fsp.mkdir(cacheDir, { recursive: true });
      await fsp.writeFile(indexFile, JSON.stringify(entries));
      return new Map(entries);
    })().catch(error => { indexPromise = null; throw error; });   // a failed listing is retried on the next request
  }

  async function slot(fn) {
    if (running >= MAX_PARALLEL) await new Promise(resolve => waiting.push(resolve));
    running++;
    try { return await fn(); } finally { running--; waiting.shift()?.(); }
  }

  function report() {
    logTimer ??= setTimeout(() => {
      logTimer = null;
      console.log(`[lazy-assets] ${stats.files} files, ${(stats.bytes / 1e6).toFixed(1)} MB fetched from ${RELEASE}` +
        (inflight.size ? `, ${inflight.size} in flight` : '') + (stats.failed ? `, ${stats.failed} failed` : ''));
    }, 1500);
  }

  async function download(rel, entry, target) {
    const partial = `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.part`;
    await fsp.mkdir(path.dirname(target), { recursive: true });
    let lastError;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetch(`https://huggingface.co/datasets/${REPO}/resolve/${RELEASE}/Content/${rel}`, { headers: UA, signal: AbortSignal.timeout(60000) });
        if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
        const hash = crypto.createHash('sha256');
        let size = 0;
        const tap = new Transform({ transform(chunk, _, done) { hash.update(chunk); size += chunk.length; done(null, chunk); } });
        await pipeline(Readable.fromWeb(response.body), tap, fs.createWriteStream(partial));
        if (size !== entry.size || (entry.sha && hash.digest('hex') !== entry.sha)) throw new Error('verification failed');
        await fsp.rename(partial, target);
        stats.files++; stats.bytes += size; report();
        return;
      } catch (error) {
        lastError = error;
        await fsp.rm(partial, { force: true });
        await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));
      }
    }
    stats.failed++; report();
    throw new Error(`${rel}: ${lastError.message}`);
  }

  function ensure(rel, entry, target) {
    let job = inflight.get(rel);
    if (!job) {
      job = slot(() => download(rel, entry, target)).finally(() => inflight.delete(rel));
      inflight.set(rel, job);
    }
    return job;
  }

  function send(req, res, file, stat) {
    const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'no-cache');
    if (req.headers['if-none-match'] === etag) { res.statusCode = 304; res.end(); return; }
    res.setHeader('Content-Type', TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream');
    res.setHeader('Content-Length', stat.size);
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  }

  async function handle(req, res, next, roots) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    let rel;
    try { rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, ''); } catch { return next(); }
    if (!BANKS.includes(rel.split('/')[0])) return next();
    rel = path.posix.normalize(rel);
    if (!BANKS.includes(rel.split('/')[0]) || rel.startsWith('..') || rel.includes('\0') || rel.includes('\\') || rel.endsWith('.part')) { res.statusCode = 400; res.end(); return; }
    for (const root of roots) {
      const file = path.join(root, rel);
      const stat = await fsp.stat(file).catch(() => null);
      if (stat?.isFile()) return send(req, res, file, stat);
    }
    const target = path.join(publicDir, rel);
    try {
      if (!online) throw Object.assign(new Error('offline'), { status: 404 });
      const entry = (await loadIndex()).get(rel);
      if (!entry) throw Object.assign(new Error('not in release'), { status: 404 });
      await ensure(rel, entry, target);
      send(req, res, target, await fsp.stat(target));
    } catch (error) {
      if (!error.status) console.warn(`[lazy-assets] ${error.message}`);
      res.statusCode = error.status || 502;
      res.setHeader('Content-Type', 'text/plain');
      res.end(error.status === 404 ? 'Not found' : `Asset download failed: ${error.message}`);
    }
  }

  // Programmatic access for scripts (CI fixtures): same validation, verification and atomic write as a request.
  async function fetchAsset(relative) {
    const rel = path.posix.normalize(String(relative).replace(/^\/+/, ''));
    if (!BANKS.includes(rel.split('/')[0]) || rel.startsWith('..') || rel.includes('\0') || rel.includes('\\') || rel.endsWith('.part')) {
      throw new Error(`${relative}: not a release asset path`);
    }
    const target = path.join(publicDir, rel);
    if ((await fsp.stat(target).catch(() => null))?.isFile()) return target;
    if (!online) throw new Error(`${rel}: missing and VALDRADA_LAZY=0`);
    const entry = (await loadIndex()).get(rel);
    if (!entry) throw new Error(`${rel}: not in release ${RELEASE}`);
    await ensure(rel, entry, target);
    return target;
  }

  return {
    name: 'valdrada-lazy-assets',
    api: { fetchAsset, release: RELEASE },
    configureServer(server) {
      if (online) console.log(`[lazy-assets] city assets missing from client/public are fetched from ${REPO}@${RELEASE} on demand`);
      server.middlewares.use((req, res, next) => { handle(req, res, next, [publicDir]).catch(next); });
    },
    configurePreviewServer(server) {
      const dist = path.resolve(server.config.root, server.config.build.outDir);
      server.middlewares.use((req, res, next) => { handle(req, res, next, [dist, publicDir]).catch(next); });
    },
  };
}
