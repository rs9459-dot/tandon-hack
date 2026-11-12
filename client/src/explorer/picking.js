import * as THREE from 'three';
import earcut from 'earcut';

/** One CPU-only mesh per tile. Triangles map to records; decorative meshes never participate. */
export function pickingGeometry(records, origin = [0, 0]) {
  const positions = [], ranges = [];
  for (const record of records) {
    const rings = [record.footprint, ...record.holes];
    const flat = [], holeIndices = [];
    for (let r = 0; r < rings.length; r++) {
      if (r) holeIndices.push(flat.length / 2);
      for (const [x, z] of rings[r]) flat.push(x - origin[0], z - origin[1]);
    }
    const top = record.baseY + record.height, bottom = record.baseY;
    const triangles = earcut(flat, holeIndices, 2);
    for (const i of triangles) positions.push(flat[i * 2], top, flat[i * 2 + 1]);
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        const ax = a[0] - origin[0], az = a[1] - origin[1], bx = b[0] - origin[0], bz = b[1] - origin[1];
        positions.push(ax, bottom, az, bx, bottom, bz, bx, top, bz, ax, bottom, az, bx, top, bz, ax, top, az);
      }
    }
    ranges.push({ end: positions.length / 9, record });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeBoundingSphere(); geometry.computeBoundingBox();
  return { geometry, ranges };
}

export class BuildingPicker {
  constructor() {
    this.tiles = new Map();
    this.material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    this.raycaster = new THREE.Raycaster();
  }
  addTile(key, records) {
    this.removeTile(key);
    const origin = key.split('_').map(Number).map(n => n * 512);
    const { geometry, ranges } = pickingGeometry(records, origin);
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.position.set(origin[0], 0, origin[1]); mesh.updateMatrixWorld(true);
    mesh.userData.ranges = ranges;
    this.tiles.set(key, { mesh, records: new Map(records.map(r => [r.id, r])) });
  }
  removeTile(key) {
    this.tiles.get(key)?.mesh.geometry.dispose();
    this.tiles.delete(key);
  }
  get(id) {
    const [, tile] = id.split(':');
    return this.tiles.get(tile)?.records.get(id) || null;
  }
  pick(ndc, camera) {
    camera.updateMatrixWorld();
    this.raycaster.setFromCamera(ndc, camera);
    const hit = this.raycaster.intersectObjects([...this.tiles.values()].map(t => t.mesh), false)[0];
    if (!hit) return null;
    return hit.object.userData.ranges.find(r => hit.faceIndex < r.end)?.record || null;
  }
  get count() { return [...this.tiles.values()].reduce((sum, t) => sum + t.records.size, 0); }
  dispose() {
    for (const key of this.tiles.keys()) this.removeTile(key);
    this.material.dispose();
  }
}
