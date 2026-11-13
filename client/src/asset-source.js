// Production asset source (#9). A static deployment does not ship the multi-gigabyte city banks: a build made with
// VALDRADA_ASSET_REVISION (tools/releaseAssets.js) defines __ASSET_SOURCE__, and requests for tiles/, models/ and
// textures/ are answered from that immutable release revision instead of the page's origin.
//
// Every file is checked against the build's release index (size + SHA-256) before use, kept in Cache Storage under a
// revision-scoped cache so repeat visits need no network, retried on network errors, 429 and 5xx, and coalesced when
// several callers ask for the same file. A path outside the release is a 404 without a network request. Without an
// asset source (development, or a build that bundles its own banks) nothing is changed.
export const BANKS = ['tiles', 'models', 'textures'];
const CACHE_PREFIX = 'valdrada-assets-';
const TYPES = { json: 'application/json', bin: 'application/octet-stream', ktx2: 'image/ktx2', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  png: 'image/png', webp: 'image/webp', glb: 'model/gltf-binary', gltf: 'model/gltf+json', hdr: 'image/vnd.radiance', txt: 'text/plain' };
export const IMAGE_EXTENSIONS = /\.(?:jpe?g|png|webp)$/i;

const typeOf = path => TYPES[path.split('.').pop().toLowerCase()] || 'application/octet-stream';
const hex = buffer => [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, '0')).join('');
const abortError = () => new DOMException('The operation was aborted.', 'AbortError');

/** The bank-relative path ("tiles/t_1_2.bin") a request URL refers to, or null for every other URL. */
export function bankPath(raw, { base, origin, appRoot = '/' }) {
  let url;
  try { url = new URL(String(raw), `${origin}${appRoot}`); } catch { return null; }
  let path = null;
  if (base && url.href.startsWith(base)) path = url.href.slice(base.length).split(/[?#]/)[0];
  else if (url.origin === origin && url.pathname.startsWith(appRoot)) path = url.pathname.slice(appRoot.length);
  if (!path) return null;
  try { path = decodeURIComponent(path); } catch { return null; }
  const parts = path.split('/');
  if (!BANKS.includes(parts[0]) || parts.length < 2 || parts.some(part => !part || part === '.' || part === '..')) return null;
  return parts.join('/');
}

export function createAssetSource({ base, indexUrl, revision, origin, appRoot = '/', fetchImpl, cacheStorage = globalThis.caches,
  subtle = globalThis.crypto?.subtle, retries = 3, maxParallel = 6, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  if (!/^https:\/\/.+\/$/.test(base || '')) throw new TypeError('The asset base must be an https URL ending in "/".');
  const cacheName = `${CACHE_PREFIX}${revision}`;
  const inflight = new Map(), queue = [];
  let index = null, running = 0;
  const stats = { network: 0, cached: 0, verified: 0, retried: 0, failed: 0 };

  function loadIndex() {
    return index ??= (async () => {
      const response = await fetchImpl(indexUrl, { credentials: 'same-origin' });
      if (!response.ok) throw new TypeError(`Asset index HTTP ${response.status}`);
      const body = await response.json();
      if (body?.revision !== revision || !body.files || typeof body.files !== 'object') throw new TypeError('Asset index does not match this build.');
      return body.files;
    })().catch(error => { index = null; throw error; });   // a failed index is fetched again by the next request
  }
  async function openCache() {
    if (!cacheStorage) return null;
    try { return await cacheStorage.open(cacheName); } catch { return null; }   // private modes may refuse storage
  }
  async function slot(fn) {
    if (running >= maxParallel) await new Promise(resolve => queue.push(resolve));
    running++;
    try { return await fn(); } finally { running--; queue.shift()?.(); }
  }
  async function verify(path, entry, buffer) {
    const [size, sha] = entry;
    if (buffer.byteLength !== size) throw new TypeError(`${path}: size ${buffer.byteLength}, expected ${size}`);
    if (sha) {
      if (!subtle) throw new TypeError('This browser cannot verify asset integrity (no Web Crypto).');
      if (hex(await subtle.digest('SHA-256', buffer)) !== sha) throw new TypeError(`${path}: SHA-256 mismatch`);
    }
    stats.verified++;
  }
  async function download(path, entry) {
    const url = base + path.split('/').map(encodeURIComponent).join('/');
    let lastError;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt) { stats.retried++; await sleep(lastError?.retryAfter ?? Math.min(8000, 400 * 2 ** (attempt - 1))); }
      try {
        const response = await slot(() => fetchImpl(url, { mode: 'cors', credentials: 'omit' }));
        stats.network++;
        if (response.status === 404) throw Object.assign(new TypeError(`${path}: HTTP 404`), { final: true });
        if (!response.ok) {
          const after = Number(response.headers.get('retry-after'));
          throw Object.assign(new TypeError(`${path}: HTTP ${response.status}`), { final: response.status < 500 && response.status !== 429,
            retryAfter: Number.isFinite(after) && after > 0 ? Math.min(after, 30) * 1000 : undefined });
        }
        const buffer = await response.arrayBuffer();
        await verify(path, entry, buffer);
        const cache = await openCache();
        if (cache) {
          try { await cache.put(url, new Response(buffer.slice(0), { headers: { 'Content-Type': typeOf(path) } })); }
          catch { /* quota or storage errors keep the file usable for this visit */ }
        }
        return buffer;
      } catch (error) {
        lastError = error;
        if (error.final) break;
      }
    }
    stats.failed++;
    throw lastError;
  }
  async function bytes(path) {
    const files = await loadIndex();
    const entry = Object.hasOwn(files, path) ? files[path] : null;
    if (!entry) return null;
    const url = base + path.split('/').map(encodeURIComponent).join('/');
    const cache = await openCache();
    const hit = cache && await cache.match(url).catch(() => null);
    if (hit) {
      const buffer = await hit.arrayBuffer();
      if (buffer.byteLength === entry[0]) { stats.cached++; return buffer; }
      await cache.delete(url).catch(() => {});   // a damaged entry is replaced, not served
    }
    let job = inflight.get(path);
    if (!job) { job = download(path, entry).finally(() => inflight.delete(path)); inflight.set(path, job); }
    return job;
  }
  /** fetch() for bank paths; every other request goes straight to the platform fetch. */
  async function assetFetch(input, init = {}) {
    const raw = typeof input === 'string' || input instanceof URL ? String(input) : input?.url;
    const method = String(init.method || (typeof input === 'object' && input?.method) || 'GET').toUpperCase();
    const path = (method === 'GET' || method === 'HEAD') ? bankPath(raw, { base, origin, appRoot }) : null;
    if (!path) return fetchImpl(input, init);
    const signal = init.signal || (typeof input === 'object' ? input?.signal : undefined);
    if (signal?.aborted) throw abortError();
    // The shared download is not tied to one caller's signal: an aborted caller stops waiting, others still get the file.
    const pending = bytes(path);
    const buffer = signal ? await Promise.race([pending, new Promise((_, reject) => signal.addEventListener('abort', () => reject(abortError()), { once: true }))]) : await pending;
    if (!buffer) return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
    return new Response(method === 'HEAD' ? null : buffer.slice(0), { status: 200, headers: { 'Content-Type': typeOf(path), 'Content-Length': String(buffer.byteLength) } });
  }
  /** Remote URL for loaders that cannot use fetch (three.js ImageLoader uses <img>). */
  function urlFor(raw) {
    const path = bankPath(raw, { base, origin, appRoot });
    return path ? base + path.split('/').map(encodeURIComponent).join('/') : raw;
  }
  async function pruneOldCaches() {
    if (!cacheStorage?.keys) return;
    try { for (const name of await cacheStorage.keys()) if (name.startsWith(CACHE_PREFIX) && name !== cacheName) await cacheStorage.delete(name); } catch {}
  }
  return { fetch: assetFetch, urlFor, pruneOldCaches, stats, cacheName };
}

/** Install the build's asset source, if it has one, before any city asset is requested. */
export function installAssetSource(config, win = globalThis) {
  if (!config?.base) return null;
  const nativeFetch = win.fetch.bind(win);
  const source = createAssetSource({ ...config, indexUrl: new URL(config.index, win.location.href).href,
    origin: win.location.origin, appRoot: new URL('./', win.location.href).pathname, fetchImpl: nativeFetch });
  win.fetch = source.fetch;
  win.__ASSET_SOURCE = source;   // read-only diagnostics for the verification harness
  void source.pruneOldCaches();
  return source;
}
