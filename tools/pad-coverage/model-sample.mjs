// Stratified cluster sample for the official-footprint -> model join. Full-city model tiles are 2.8 GB, so this joins
// every official footprint inside a seeded random sample of model tiles per borough instead of the whole city.
// Tiles are drawn by picking random footprint centroids per borough (so a tile's chance is proportional to its
// building count) and the join reuses the app's matchModelBuilding with the 3x3 tiles around each footprint.
import fs from 'node:fs/promises';
import path from 'node:path';
import { decodeBuildings } from '../../client/src/explorer/lite-streamer.js';
import { project, unproject, tileId, TILE } from '../../client/src/shared/geo.js';
import { officialInteriorPoint, matchModelBuilding } from '../../client/src/explorer/identity.js';
import { ROOT, CACHE, ensureTile, footprintsInBox, modelIndex } from './sources.mjs';
import { BOROUGHS } from './pad.mjs';

/** Deterministic PRNG (mulberry32) so a seed reproduces the tile sample. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pick `perBorough` distinct model tiles per borough from random footprint centroids [{bin, lon, lat}]. */
export function sampleTiles(centroids, manifestTiles, { perBorough, seed }) {
  const random = rng(seed), byBorough = {};
  for (const c of centroids) (byBorough[c.bin[0]] ??= []).push(c);
  const picks = {}, taken = new Set();
  for (const boro of Object.keys(BOROUGHS)) {
    const pool = byBorough[boro] || [];
    picks[boro] = [];
    for (let attempts = 0; picks[boro].length < perBorough && attempts < perBorough * 200 && pool.length; attempts++) {
      const c = pool[Math.floor(random() * pool.length)];
      const key = tileId(...project(c.lon, c.lat));
      if (!manifestTiles[key] || taken.has(key)) continue;   // outside the model's tile grid, or already drawn
      taken.add(key); picks[boro].push({ tile: key, seedBin: c.bin });
    }
  }
  return picks;
}

const neighbors = key => {
  const [x, z] = key.split('_').map(Number), out = [];
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) out.push(`${x + dx}_${z + dz}`);
  return out;
};
const tileBox = key => {
  const [x, z] = key.split('_').map(Number);
  const [west, north] = unproject(x * TILE, z * TILE), [east, south] = unproject((x + 1) * TILE, (z + 1) * TILE);
  return [west, south, east, north];
};
const boxOf = ring => ring.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);

export async function runModelSample({ centroids, footprintCounts, perBorough = 8, seed = 26, log = console.log }) {
  const manifest = JSON.parse(await fs.readFile(path.join(ROOT, 'client/public/tiles/manifest.json'), 'utf8'));
  const picks = sampleTiles(centroids, manifest.tiles, { perBorough, seed });
  const index = await modelIndex();
  const needed = new Set();
  for (const list of Object.values(picks)) for (const { tile } of list) for (const k of neighbors(tile)) if (manifest.tiles[k]) needed.add(k);
  let downloaded = 0, downloadedBytes = 0, cached = 0;
  for (const key of needed) {
    const result = await ensureTile(manifest.tiles[key].f, index);
    if (result.status === 'downloaded') { downloaded++; downloadedBytes += result.bytes; } else if (result.status === 'cached') cached++;
  }
  log(`Model tiles: ${needed.size} needed, ${cached} already local, ${downloaded} downloaded (${(downloadedBytes / 1e6).toFixed(1)} MB)`);
  // Keep a running total so later (cached) runs still report what this audit has downloaded.
  const ledgerFile = path.join(CACHE, 'tile-downloads.json');
  let ledger = { tiles: 0, bytes: 0 };
  try { ledger = JSON.parse(await fs.readFile(ledgerFile, 'utf8')); } catch {}
  ledger = { tiles: ledger.tiles + downloaded, bytes: ledger.bytes + downloadedBytes };
  await fs.writeFile(ledgerFile, JSON.stringify(ledger) + '\n');
  const recordCache = new Map();
  async function records(key) {
    if (!manifest.tiles[key]) return [];
    if (!recordCache.has(key)) {
      const buffer = await fs.readFile(path.join(ROOT, 'client/public/tiles', manifest.tiles[key].f));
      const list = decodeBuildings(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength), key).records;
      for (const r of list) r._box = boxOf(r.footprint);
      recordCache.set(key, list);
    }
    return recordCache.get(key);
  }
  const geometryCache = path.join(CACHE, 'tile-footprints');
  await fs.mkdir(geometryCache, { recursive: true });
  const results = [];   // one row per evaluated official footprint row
  for (const [boro, list] of Object.entries(picks)) {
    for (const { tile } of list) {
      const file = path.join(geometryCache, `${tile}.json`);
      let payload;
      try { payload = JSON.parse(await fs.readFile(file, 'utf8')); }
      catch { payload = { retrievedAt: new Date().toISOString(), rows: await footprintsInBox(tileBox(tile)) }; await fs.writeFile(file, JSON.stringify(payload)); }
      const nearby = (await Promise.all(neighbors(tile).map(records))).flat();
      for (const row of payload.rows) {
        const footprint = { bin: String(row.bin ?? ''), geometry: row.the_geom };
        const point = officialInteriorPoint(footprint);
        const base = { stratum: boro, tile, bin: footprint.bin, doittId: row.doitt_id, binRows: footprintCounts.get(footprint.bin) || 0 };
        if (!point) {
          // Only footprints whose interior falls in the tile are evaluated; invalid geometry is kept when its first vertex does.
          const first = row.the_geom?.coordinates?.flat(3);
          if (!first || tileId(...project(first[0], first[1])) !== tile) continue;
          results.push({ ...base, status: 'invalid-geometry' }); continue;
        }
        if (tileId(...point) !== tile) continue;
        if (!/^[1-5]\d{6}$/.test(footprint.bin) || /^[1-5]0{6}$/.test(footprint.bin)) { results.push({ ...base, status: 'invalid-bin' }); continue; }
        // Records whose bounding box misses the footprint's cannot reach the overlap thresholds; dropping them first
        // only saves time and leaves matchModelBuilding's result unchanged.
        const flat = row.the_geom.coordinates.flat(3), projected = [];
        for (let i = 0; i < flat.length; i += 2) projected.push(project(flat[i], flat[i + 1]));
        const box = boxOf(projected);
        const candidates = nearby.filter(r => r._box[0] < box[2] && r._box[2] > box[0] && r._box[1] < box[3] && r._box[3] > box[1]);
        const match = matchModelBuilding(footprint, candidates);
        results.push({ ...base, status: match.status, score: match.score, modelId: match.record?.id ?? null });
      }
      log(`  ${BOROUGHS[boro]} ${tile}: ${results.filter(r => r.tile === tile).length} official footprints evaluated`);
    }
  }
  return { perBorough, seed, picks, tiles: { needed: needed.size, cached, downloaded, downloadedBytes, downloadedForAudit: ledger.tiles, downloadedForAuditBytes: ledger.bytes }, results };
}
