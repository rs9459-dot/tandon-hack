import { unproject } from '../shared/geo.js';

export const DATASET_VERSION = 'v0.7.1';
export const STORAGE_KEY = 'nyc-building-explorer.my-building.v1';

export function ringArea(ring) {
  let area = 0;
  // Shift the origin to avoid subtracting large world-coordinate products.
  const [ox, oz] = ring[0];
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    area += (ring[j][0] - ox) * (ring[i][1] - oz) - (ring[i][0] - ox) * (ring[j][1] - oz);
  }
  return Math.abs(area) / 2;
}

/** A model identity, not a BIN. Original record indices must never be renumbered. */
export function buildingRecord(tileKey, building, footprint, holes = []) {
  const x = footprint.reduce((sum, p) => sum + p[0], 0) / footprint.length;
  const z = footprint.reduce((sum, p) => sum + p[1], 0) / footprint.length;
  const [longitude, latitude] = unproject(x, z);
  return {
    id: `${DATASET_VERSION}:${tileKey}:${building.i}`,
    datasetVersion: DATASET_VERSION, tileKey, recordIndex: building.i,
    x, z, longitude, latitude, baseY: building.baseY,
    height: building.height, floors: building.floors || null,
    footprint: footprint.map(p => [...p]), holes: holes.map(ring => ring.map(p => [...p])),
    footprintArea: Math.max(0, ringArea(footprint) - holes.reduce((sum, ring) => sum + ringArea(ring), 0)),
  };
}

export function parseSavedBuilding(raw) {
  if (!raw) return null;
  try {
    const r = JSON.parse(raw);
    if (r.datasetVersion !== DATASET_VERSION || !/^-?\d+_-?\d+$/.test(r.tileKey) ||
        !Number.isInteger(r.recordIndex) || r.recordIndex < 0 ||
        r.id !== `${DATASET_VERSION}:${r.tileKey}:${r.recordIndex}` ||
        !Number.isFinite(r.x) || !Number.isFinite(r.z) || Math.abs(r.x) > 60000 || Math.abs(r.z) > 60000) return null;
    // Only use the persisted identity and navigation point; facts are read again from the tile.
    return { id: r.id, datasetVersion: r.datasetVersion, tileKey: r.tileKey, recordIndex: r.recordIndex, x: r.x, z: r.z };
  } catch { return null; }
}

// Fingers jitter more than a mouse; a press that ever overlapped a second pointer is a pinch, not a tap.
export const tapSlop = pointerType => pointerType === 'touch' ? 10 : 5;
export function isClick(start, end) {
  return !!start && start.button === 0 && end.button === 0 && !start.dragged && !start.multi &&
    Math.hypot(start.x - end.clientX, start.y - end.clientY) <= tapSlop(start.pointerType);
}
