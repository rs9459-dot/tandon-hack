import earcut from 'earcut';
import { project } from '../shared/geo.js';

// Conservative geometry agreement, not a citywide matching-accuracy claim. Both
// coverages matter: a small building inside a large/merged footprint is no match.
export const MIN_FOOTPRINT_COVERAGE = 0.90;
export const MIN_FOOTPRINT_IOU = 0.82;
const EPS = 1e-8;
const MAX_VERTICES = 2048;
const modelCache = new WeakMap(), officialCache = new WeakMap();
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const same = (a, b) => Math.abs(a[0] - b[0]) < EPS && Math.abs(a[1] - b[1]) < EPS;
const finitePoint = p => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);
function area(ring) {
  if (ring.length < 3) return 0;
  let sum = 0;
  for (let i = 1; i < ring.length - 1; i++) sum += cross(ring[0], ring[i], ring[i + 1]);
  return Math.abs(sum) / 2;
}
function onSegment(p, a, b) {
  return Math.abs(cross(a, b, p)) <= EPS && p[0] >= Math.min(a[0], b[0]) - EPS && p[0] <= Math.max(a[0], b[0]) + EPS && p[1] >= Math.min(a[1], b[1]) - EPS && p[1] <= Math.max(a[1], b[1]) + EPS;
}
function segmentsMeet(a, b, c, d) {
  const x = cross(a, b, c), y = cross(a, b, d), z = cross(c, d, a), w = cross(c, d, b);
  return ((x > EPS && y < -EPS || x < -EPS && y > EPS) && (z > EPS && w < -EPS || z < -EPS && w > EPS)) ||
    onSegment(c, a, b) || onSegment(d, a, b) || onSegment(a, c, d) || onSegment(b, c, d);
}
function insideRing(p, ring, boundary = true) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j], b = ring[i];
    if (onSegment(p, a, b)) return boundary;
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
function cleanRing(raw) {
  if (!Array.isArray(raw) || raw.length > MAX_VERTICES || !raw.every(finitePoint)) return null;
  const ring = [];
  for (const p of raw) {
    if (Math.abs(p[0]) > 1e6 || Math.abs(p[1]) > 1e6) return null;
    if (!ring.length || !same(p, ring[ring.length - 1])) ring.push([p[0], p[1]]);
  }
  if (ring.length > 1 && same(ring[0], ring[ring.length - 1])) ring.pop();
  if (ring.length < 3 || area(ring) < EPS) return null;
  // Reject self-intersection instead of asking the triangulator to repair it.
  for (let i = 0; i < ring.length; i++) for (let j = i + 1; j < ring.length; j++) {
    if (j === i + 1 || i === 0 && j === ring.length - 1) continue;
    if (segmentsMeet(ring[i], ring[(i + 1) % ring.length], ring[j], ring[(j + 1) % ring.length])) return null;
  }
  return ring;
}
function ringsMeet(a, b) {
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) {
    if (segmentsMeet(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])) return true;
  }
  return false;
}
const box = ring => ring.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);
const boxesOverlap = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
function polygon(rawRings) {
  if (!Array.isArray(rawRings) || !rawRings.length || rawRings.reduce((n, r) => n + (r?.length || 0), 0) > MAX_VERTICES) return null;
  const rings = rawRings.map(cleanRing);
  if (rings.some(r => !r)) return null;
  const [outer, ...holes] = rings;
  for (let i = 0; i < holes.length; i++) {
    if (!insideRing(holes[i][0], outer, false) || ringsMeet(outer, holes[i])) return null;
    for (let j = 0; j < i; j++) {
      if (ringsMeet(holes[i], holes[j]) || insideRing(holes[i][0], holes[j]) || insideRing(holes[j][0], holes[i])) return null;
    }
  }
  const flat = [], holeIndices = [], points = [];
  for (let i = 0; i < rings.length; i++) {
    if (i) holeIndices.push(points.length);
    for (const p of rings[i]) { flat.push(...p); points.push(p); }
  }
  const indices = earcut(flat, holeIndices, 2), triangles = [];
  let triangleArea = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const tri = indices.slice(i, i + 3).map(index => points[index]);
    const a = area(tri);
    if (a > EPS) { triangles.push({ points: tri, box: box(tri) }); triangleArea += a; }
  }
  const size = area(outer) - holes.reduce((n, r) => n + area(r), 0);
  if (size <= EPS || Math.abs(triangleArea - size) > Math.max(1e-5, size * 1e-6)) return null;
  return { footprint: outer, holes, triangles, area: size, box: box(outer) };
}
function model(record) {
  if (!record || typeof record !== 'object') return null;
  if (!modelCache.has(record)) {
    const valid = record.holes === undefined || Array.isArray(record.holes);
    modelCache.set(record, valid ? polygon([record.footprint, ...(record.holes || [])]) : null);
  }
  return modelCache.get(record);
}
function official(footprint) {
  if (!footprint || typeof footprint !== 'object') return null;
  if (officialCache.has(footprint)) return officialCache.get(footprint);
  const geometry = footprint.geometry;
  let parts = null;
  try {
    const coords = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : null;
    if (Array.isArray(coords) && coords.length && coords.length <= 64) {
      parts = coords.map(rings => polygon(rings.map(ring => ring.map(p => {
        if (!finitePoint(p) || Math.abs(p[0]) > 180 || Math.abs(p[1]) > 90) throw new Error('Invalid geographic coordinate');
        return project(p[0], p[1]);
      }))));
      if (parts.some(p => !p)) parts = null;
      // Overlapping MultiPolygon components would double-count area. Reject them.
      if (parts) {
        let overlapping = false;
        for (let i = 0; i < parts.length && !overlapping; i++) for (let j = 0; j < i; j++) {
          if (intersectionArea(parts[i], parts[j]) > EPS) { overlapping = true; break; }
        }
        if (overlapping) parts = null;
      }
    }
  } catch { parts = null; }
  const result = parts ? { parts, area: parts.reduce((n, p) => n + p.area, 0) } : null;
  officialCache.set(footprint, result);
  return result;
}
// Sutherland–Hodgman clips each triangle against the three half-planes of a
// second triangle. Earcut's non-overlapping triangles already exclude holes.
function triangleIntersection(subject, clip) {
  let out = subject;
  const sign = cross(clip[0], clip[1], clip[2]) >= 0 ? 1 : -1;
  for (let edge = 0; edge < 3 && out.length; edge++) {
    const a = clip[edge], b = clip[(edge + 1) % 3], input = out;
    out = [];
    for (let i = 0, j = input.length - 1; i < input.length; j = i++) {
      const prev = input[j], next = input[i];
      const d0 = cross(a, b, prev) * sign, d1 = cross(a, b, next) * sign;
      const in0 = d0 >= -EPS, in1 = d1 >= -EPS;
      if (in0 !== in1) {
        const t = d0 / (d0 - d1);
        out.push([prev[0] + t * (next[0] - prev[0]), prev[1] + t * (next[1] - prev[1])]);
      }
      if (in1) out.push(next);
    }
  }
  return area(out);
}
function intersectionArea(a, b) {
  if (!boxesOverlap(a.box, b.box)) return 0;
  let total = 0;
  for (const t of a.triangles) for (const u of b.triangles) {
    if (boxesOverlap(t.box, u.box)) total += triangleIntersection(t.points, u.points);
  }
  return Math.min(a.area, b.area, Math.max(0, total));
}
function compare(record, footprint) {
  const a = model(record), b = official(footprint);
  if (!a || !b) return null;
  const shared = Math.min(a.area, b.area, b.parts.reduce((n, p) => n + intersectionArea(a, p), 0));
  const modelCoverage = shared / a.area, officialCoverage = shared / b.area;
  const score = shared / (a.area + b.area - shared);
  return { score, modelCoverage, officialCoverage, qualifies: modelCoverage >= MIN_FOOTPRINT_COVERAGE && officialCoverage >= MIN_FOOTPRINT_COVERAGE && score >= MIN_FOOTPRINT_IOU };
}
function pickInterior(polygon) {
  if (!polygon) return null;
  // A non-degenerate triangulated face's centroid is strictly inside the filled
  // polygon; choosing the largest face avoids unstable points beside a boundary.
  let best = null, largest = 0;
  for (const { points } of polygon.triangles) {
    const a = area(points);
    if (a > largest) { largest = a; best = [points.reduce((n, p) => n + p[0], 0) / 3, points.reduce((n, p) => n + p[1], 0) / 3]; }
  }
  return best;
}
export function interiorPoint(record) { return pickInterior(model(record)); }
export function officialInteriorPoint(footprint) {
  const value = official(footprint);
  return value ? pickInterior(value.parts.reduce((a, b) => a.area >= b.area ? a : b)) : null;
}
export function pointInFootprint(record, point) {
  const p = model(record);
  return !!p && finitePoint(point) && insideRing(point, p.footprint) && !p.holes.some(h => insideRing(point, h));
}
export function matchFootprints(record, officialFootprints) {
  if (!model(record) || !Array.isArray(officialFootprints)) return { status: 'none', score: 0 };
  const matches = new Map();
  let best = 0;
  for (const footprint of officialFootprints) {
    if (!/^[1-5]\d{6}$/.test(String(footprint?.bin || ''))) continue;
    const result = compare(record, footprint);
    best = Math.max(best, result?.score || 0);
    // Duplicate/overlapping source rows for one BIN do not create two identities.
    // Distinct BINs remain ambiguous even when their geometries are identical.
    if (result?.qualifies && (!matches.has(String(footprint.bin)) || result.score > matches.get(String(footprint.bin)).score)) {
      matches.set(String(footprint.bin), { footprint, ...result });
    }
  }
  if (matches.size !== 1) return { status: matches.size ? 'ambiguous' : 'none', score: best };
  const { qualifies, ...match } = matches.values().next().value;
  return { status: 'matched', ...match };
}
export function matchModelBuilding(officialFootprint, records) {
  if (!/^[1-5]\d{6}$/.test(String(officialFootprint?.bin || '')) || !official(officialFootprint) || !records?.[Symbol.iterator]) return { status: 'none', score: 0 };
  const matches = [];
  let best = 0;
  for (const record of records) {
    const result = compare(record, officialFootprint);
    best = Math.max(best, result?.score || 0);
    if (result?.qualifies) matches.push({ record, ...result });
  }
  if (matches.length !== 1) return { status: matches.length ? 'ambiguous' : 'none', score: best };
  const { qualifies, ...match } = matches[0];
  return { status: 'matched', ...match };
}

/** Select a navigation footprint, never a nearest-building identity guess.
 * Address points on boundaries or in a courtyard cannot disambiguate a campus.
 */
export function selectAddressFootprint(footprints, longitude, latitude) {
  if (!Array.isArray(footprints) || !footprints.length ||
      footprints.some(f => !/^[1-5]\d{6}$/.test(String(f?.bin || '')) || !official(f)) ||
      new Set(footprints.map(f => String(f.bin))).size !== 1) return null;
  if (footprints.length === 1) return footprints[0];
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || Math.abs(longitude) > 180 || Math.abs(latitude) > 90) return null;
  const point = project(longitude, latitude);
  const containing = footprints.filter(f => official(f).parts.some(p =>
    insideRing(point, p.footprint, false) && !p.holes.some(h => insideRing(point, h))));
  // Duplicate rows may still be ambiguous as navigation footprints. Preserve the
  // records-only fallback instead of arbitrarily selecting a representation.
  return containing.length === 1 ? containing[0] : null;
}

/** Join an address's official footprints against a complete candidate set.
 * Callers must load all relevant tiles before treating uniqueness as final.
 */
export function matchAddressModels(footprints, records) {
  if (!Array.isArray(footprints) || !records?.[Symbol.iterator]) return { status: 'none', score: 0 };
  const matches = [];
  let best = 0;
  for (const record of records) {
    const result = matchFootprints(record, footprints);
    best = Math.max(best, result.score || 0);
    if (result.status === 'ambiguous') return { status: 'ambiguous', score: best };
    if (result.status === 'matched') matches.push({ ...result, record });
  }
  if (matches.length !== 1) return { status: matches.length ? 'ambiguous' : 'none', score: best };
  return matches[0];
}
