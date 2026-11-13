// Fetch only the release tiles the unit tests read, through the same verified path as the dev server
// (size + SHA-256 against the pinned release listing, atomic writes). Used by CI; safe to run locally.
//   node client/tools/fetch-test-tiles.mjs [extra/release/paths ...]
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lazyAssets } from './lazyAssets.js';

const client = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { fetchAsset, release } = lazyAssets({ publicDir: path.join(client, 'public'), cacheDir: path.join(client, '..', '.cache') }).api;

// geometry.mjs samples every ceil(n/40)th manifest key; explorer.mjs and identity.mjs read the Flatbush tile.
export function geometrySample(manifest) {
  const keys = Object.keys(manifest.tiles);
  return keys.filter((_, i) => i % Math.ceil(keys.length / 40) === 0).map(key => `tiles/${manifest.tiles[key].f}`);
}

const manifestPath = await fetchAsset('tiles/manifest.json');
const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
const wanted = [...new Set(['tiles/bridges.json', 'tiles/t_2_31.bin', ...geometrySample(manifest), ...process.argv.slice(2)])];
const files = await Promise.all(wanted.map(fetchAsset));
let bytes = 0;
for (const file of [manifestPath, ...files]) bytes += (await fs.stat(file)).size;
console.log(`[test-tiles] ${files.length + 1} files from ${release} ready in client/public (${(bytes / 1e6).toFixed(1)} MB)`);
