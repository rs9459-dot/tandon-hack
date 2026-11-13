// Production builds that do not ship the city banks (#9). With VALDRADA_ASSET_REVISION=<HF commit> at build time:
//  - __ASSET_SOURCE__ points the client (src/asset-source.js) at that immutable revision of the release dataset;
//  - dist/asset-index.json lists every bank file with its size and SHA-256 from the listing at that revision;
//  - public/ is copied to dist WITHOUT tiles/, models/ and textures/ (the multi-gigabyte banks).
// VITE_ASSET_BASE may point at a mirror holding the same Content/ layout of that revision (it must end in "/").
// Without VALDRADA_ASSET_REVISION a build is unchanged: it copies public/ as before and the client serves banks itself.
import fsp from 'node:fs/promises';
import path from 'node:path';

export const RELEASE_REPO = 'mehmetkeremturkcan/valdrada';
const BANKS = ['tiles', 'models', 'textures'];
const UA = { 'User-Agent': 'NYC-Building-Explorer/1.0' };
export const PRELOAD_INDEX = "if(new URLSearchParams(location.search).get('view')!=='records'){const l=document.createElement('link');"
  + "l.rel='preload';l.as='fetch';l.crossOrigin='anonymous';l.href='asset-index.json';document.head.append(l)}";

export async function releaseListing({ revision, cacheDir, fetchImpl = fetch }) {
  if (!/^[0-9a-f]{40}$/.test(revision)) throw new Error('VALDRADA_ASSET_REVISION must be a full 40-character dataset commit, not a tag or branch.');
  const file = path.join(cacheDir, `valdrada-${revision}-listing.json`);
  try { return JSON.parse(await fsp.readFile(file, 'utf8')); } catch {}
  const files = {};
  for (const bank of BANKS) {
    let url = `https://huggingface.co/api/datasets/${RELEASE_REPO}/tree/${revision}/Content/${bank}?recursive=true&limit=1000`;
    while (url) {
      const response = await fetchImpl(url, { headers: UA });
      if (!response.ok) throw new Error(`Release listing HTTP ${response.status} for ${bank}`);
      for (const entry of await response.json()) {
        if (entry.type !== 'file') continue;
        if (!Number.isSafeInteger(entry.size) || entry.size < 0) throw new Error(`Release listing has an invalid size for ${entry.path}`);
        files[entry.path.slice('Content/'.length)] = [entry.size, entry.lfs?.oid || null];
      }
      url = /<([^>]+)>; rel="next"/.exec(response.headers.get('link') || '')?.[1] || null;
    }
  }
  if (!files['tiles/manifest.json']) throw new Error('Release listing has no tiles/manifest.json');
  const listing = { revision, repo: RELEASE_REPO, files };
  await fsp.mkdir(cacheDir, { recursive: true });
  await fsp.writeFile(file, JSON.stringify(listing));
  return listing;
}

async function copyWithoutBanks(from, to) {
  for (const entry of await fsp.readdir(from, { withFileTypes: true })) {
    if (BANKS.includes(entry.name) || /^tiles_/.test(entry.name) || entry.name.endsWith('.part') || entry.name === '.DS_Store') continue;
    const source = path.join(from, entry.name), target = path.join(to, entry.name);
    if (entry.isDirectory()) { await fsp.mkdir(target, { recursive: true }); await copyWithoutBanks(source, target); }
    else if (entry.isFile()) await fsp.copyFile(source, target);
  }
}

export function releaseAssets({ publicDir, cacheDir, env = process.env, fetchImpl = fetch }) {
  const revision = env.VALDRADA_ASSET_REVISION || '';
  const base = env.VITE_ASSET_BASE || (revision ? `https://huggingface.co/datasets/${RELEASE_REPO}/resolve/${revision}/Content/` : '');
  let active = false, outDir = null;
  return {
    name: 'valdrada-release-assets',
    config(_, { command }) {
      active = command === 'build' && !!revision;
      if (active && !/^https:\/\/.+\/$/.test(base)) throw new Error('VITE_ASSET_BASE must be an https URL ending in "/".');
      return { define: { __ASSET_SOURCE__: JSON.stringify(active ? { base, revision, index: 'asset-index.json' } : null) },
        ...(active ? { build: { copyPublicDir: false } } : {}) };
    },
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir); },
    // The first bank request waits for the index; start downloading it while the JavaScript bundle loads. Records-only
    // view never needs it. The preload matches asset-source.js's same-origin CORS fetch, so the browser reuses it.
    transformIndexHtml(html, ctx) {
      if (!active || !/(^|\/)index\.html$/.test(ctx.filename || ctx.path || '')) return;
      return [{ tag: 'script', injectTo: 'head-prepend', children: PRELOAD_INDEX }];
    },
    async generateBundle() {
      if (!active) return;
      const listing = await releaseListing({ revision, cacheDir, fetchImpl });
      this.emitFile({ type: 'asset', fileName: 'asset-index.json', source: JSON.stringify({ revision, repo: listing.repo, files: listing.files }) });
    },
    async writeBundle() {
      if (active) await copyWithoutBanks(publicDir, outDir);
    },
  };
}
