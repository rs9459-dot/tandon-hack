import * as THREE from 'three';
import earcut from 'earcut';
import { BF } from '../shared/geo.js';

export const DETAIL_VERTEX_LIMIT = 12000;
export const WALL_TEXTURES = Object.freeze({ wA: 'wall_redbrick', wB: 'wall_brownbrick', wC: 'wall_whitebrick', wS: 'wall_stone', wP: 'wall_plaster' });

// Same material-family mapping as world/materials.js, including the closed
// upper range that keeps siding/rainscreen styles out of the red-brick family.
export function wallTextureFamily(style) {
  if ([0, 7, 12, 13].includes(style)) return 'wA';
  if (style === 1) return 'wB';
  if (style === 2) return 'wC';
  if ([4, 5, 8, 9].includes(style)) return 'wS';
  if ([6, 10].includes(style)) return 'wP';
  return null;
}

const finite = (n, fallback, min, max) => Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
function signedArea(ring) {
  const [ox, oz] = ring[0];
  return ring.reduce((sum, a, i) => { const b = ring[(i + 1) % ring.length]; return sum + (a[0] - ox) * (b[1] - oz) - (b[0] - ox) * (a[1] - oz); }, 0);
}

/** Exact existing footprint + holes, original facade attributes, one draw call.
 * No landmarks, crowds, furniture, shadows, or full tile assembly are imported. */
export function detailedBuildingGeometry(record) {
  const rings = [record.footprint, ...(record.holes || [])];
  const points = rings.reduce((sum, ring) => sum + ring.length, 0);
  if (points * 12 > DETAIL_VERTEX_LIMIT || !Number.isFinite(record.height) || record.height <= 0 ||
      !Number.isFinite(record.baseY) || !Number.isFinite(record.x) || !Number.isFinite(record.z) ||
      rings.some(r => r.length < 3 || r.some(p => p.length !== 2 || !p.every(Number.isFinite)))) return null;
  const f = record.facade || {}, height = record.height, base = record.baseY;
  const floorH = finite(f.floorH, height / Math.max(1, record.floors || Math.round(height / 3.2)), 2, 8);
  const style = finite(f.style, 0, 0, 15), variation = finite(f.colorVar, .5, 0, 1);
  const aux = [floorH, finite(f.winW, 2.6, .8, 8), finite(f.storeH, 0, 0, 12), style];
  const color = ['r', 'g', 'b'].map(key => (finite(f[key], 150, 0, 255) / 255) ** 2);
  const flags = (f.flags & BF.CORNICE ? 1 : 0) + (f.flags & BF.STOREFRONT ? 8 : 0);
  const arrays = { position: [], normal: [], color: [], uv: [], aux: [], aux2: [], aux3: [], aBid: [] };
  function vertex(p, normal, uv, faceFlags, extra, tint = color) {
    arrays.position.push(p[0] - record.x, p[1], p[2] - record.z);
    arrays.normal.push(...normal); arrays.color.push(...tint); arrays.uv.push(...uv);
    arrays.aux.push(...aux); arrays.aux2.push(height, finite(f.lit, 0, 0, 1), variation, faceFlags);
    arrays.aux3.push(...extra); arrays.aBid.push(0);
  }
  // Earcut uses X/Z; enforce upward winding explicitly, retaining courtyards.
  const flat = [], holes = [];
  rings.forEach((ring, i) => { if (i) holes.push(flat.length / 2); for (const [x, z] of ring) flat.push(x - record.x, z - record.z); });
  const triangles = earcut(flat, holes, 2);
  for (let i = 0; i < triangles.length; i += 3) {
    const p = triangles.slice(i, i + 3).map(j => [flat[j * 2] + record.x, base + height, flat[j * 2 + 1] + record.z]);
    if ((p[1][0] - p[0][0]) * (p[2][2] - p[0][2]) - (p[1][2] - p[0][2]) * (p[2][0] - p[0][0]) > 0) [p[1], p[2]] = [p[2], p[1]];
    for (const v of p) vertex(v, [0, 1, 0], [0, 0], 4, [0, record.x, record.z], [.22, .23, .24]);
  }
  rings.forEach((ring, ringIndex) => {
    const orientation = (signedArea(ring) >= 0 ? 1 : -1) * (ringIndex === 0 ? 1 : -1);
    let along = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length], dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz);
      if (length < .05) continue;
      const normal = [orientation * dz / length, 0, -orientation * dx / length];
      const p = [[a[0], base, a[1]], [a[0], base + height, a[1]], [b[0], base + height, b[1]], [b[0], base, b[1]]];
      const uv = [[0, 0], [0, height], [length, height], [length, 0]];
      const blind = ringIndex === 0 && i < 32 && ((f.blind >>> i) & 1);
      const indices = orientation > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      for (const j of indices) vertex(p[j], normal, uv[j], flags + (blind ? 2 : 0), [length, (along % 97) + i * .13, 0]);
      along += length;
    }
  });
  if (arrays.position.length / 3 > DETAIL_VERTEX_LIMIT) return null;
  const geometry = new THREE.BufferGeometry();
  for (const [name, size] of Object.entries({ position: 3, normal: 3, color: 3, uv: 2, aux: 4, aux2: 4, aux3: 3, aBid: 1 })) {
    geometry.setAttribute(name, new THREE.Float32BufferAttribute(arrays[name], size));
  }
  geometry.computeBoundingSphere(); geometry.computeBoundingBox();
  return geometry;
}
