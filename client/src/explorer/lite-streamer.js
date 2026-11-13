import * as THREE from 'three';
import { parseTile, buildingsOf, holesOf, roadsOf } from '../world/tiledata.js';
import { TILE } from '../shared/geo.js';
import { buildingRecord } from './records.js';
import { pickingGeometry } from './picking.js';

export const MAX_TILES = 9;
const CONCURRENCY = 2;

export function decodeBuildings(buffer, key) {
  if (buffer.byteLength < 8 || buffer.byteLength > 32_000_000) throw new Error('Invalid tile size');
  const tile = parseTile(buffer), { S, header } = tile;
  if (!Array.isArray(header.origin) || header.origin.length !== 2 || !header.origin.every(Number.isFinite) ||
      !S.bldg || S.bldg.length % 44 || !S.bldgXZ) throw new Error('Invalid building sections');
  const [ox, oz] = header.origin, holes = holesOf(tile);
  const ring = (start, len) => {
    if (len < 3 || (start + len) * 2 > S.bldgXZ.length) throw new Error('Invalid footprint');
    return Array.from({ length: len }, (_, i) => [S.bldgXZ[(start + i) * 2] + ox, S.bldgXZ[(start + i) * 2 + 1] + oz]);
  };
  const records = [];
  for (const building of buildingsOf(tile)) {
    if (!Number.isFinite(building.height) || building.height <= 0 || building.len < 3) continue;
    // Simplified level ground; modeled heights and original record indices are retained.
    const record = buildingRecord(key, { ...building, baseY: 0 }, ring(building.start, building.len),
      (holes.get(building.i) || []).map(h => ring(h.start, h.len)));
    // Retain the original renderer's authored material parameters. These are
    // model appearance attributes, not a claim about the actual current facade.
    record.facade = Object.fromEntries(['style', 'r', 'g', 'b', 'floorH', 'winW', 'storeH', 'flags', 'blind', 'colorVar', 'lit']
      .map(name => [name, building[name]]));
    records.push(record);
  }
  return { records, tile };
}

export class LiteStreamer {
  constructor(scene, invalidate = () => {}) {
    this.scene = scene; this.invalidate = invalidate; this.tiles = new Map(); this.failures = new Map();
    this.manifest = null; this.fetching = 0; this.queue = []; this.outstanding = 0;
    this.listeners = { add: [], remove: [] }; this.wanted = new Set(); this.cell = '';
    this.material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
    this.roadMaterial = new THREE.LineBasicMaterial({ color: '#31505a' });
  }
  async init() {
    const response = await fetch('/tiles/manifest.json');
    if (!response.ok) throw new Error(`City manifest: HTTP ${response.status}`);
    this.manifest = await response.json();
    if (!this.manifest?.tiles || this.manifest.tile !== TILE) throw new Error('Invalid city manifest');
  }
  onTile(add, remove) {
    this.listeners.add.push(add); this.listeners.remove.push(remove);
    for (const [key, record] of this.tiles) if (record.state === 'ready') add(key, record.data);
  }
  update(x, z) {
    const tx = Math.floor(x / TILE), tz = Math.floor(z / TILE), cell = `${tx}_${tz}`;
    if (cell !== this.cell) {
      this.cell = cell;
      const candidates = [];
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const key = `${tx + dx}_${tz + dz}`;
        if (this.manifest.tiles[key]) candidates.push({ key, distance: dx * dx + dz * dz });
      }
      candidates.sort((a, b) => a.distance - b.distance);
      this.wanted = new Set(candidates.map(c => c.key));
      for (const key of this.tiles.keys()) if (!this.wanted.has(key)) this.remove(key);
      for (const [id, failure] of this.failures) if (!this.wanted.has(failure.key)) this.failures.delete(id);
      this.queue = candidates.map(c => c.key).filter(key => !this.tiles.has(key));
    }
    this.pump();
    this.outstanding = this.queue.length + [...this.tiles.values()].filter(r => r.state === 'loading').length;
  }
  pump() {
    while (this.fetching < CONCURRENCY && this.queue.length) {
      const key = this.queue.shift();
      if (this.wanted.has(key) && !this.tiles.has(key)) void this.load(key);
    }
  }
  async load(key) {
    const record = { state: 'loading', abort: new AbortController() };
    this.tiles.set(key, record); this.fetching++;
    const timeout = setTimeout(() => record.abort.abort(), 20000);
    try {
      const file = this.manifest.tiles[key].f;
      if (!/^t_-?\d+_-?\d+\.bin$/.test(file)) throw new Error('Invalid tile path');
      const response = await fetch(`/tiles/${file}`, { signal: record.abort.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const buffer = await response.arrayBuffer();
      if (this.tiles.get(key) !== record) return;
      const { records, tile } = decodeBuildings(buffer, key);
      const origin = tile.header.origin;
      const { geometry, ranges } = pickingGeometry(records, origin);
      // Fixed per-face colors give depth without lights, shadow maps or shader effects.
      const positions = geometry.attributes.position, colors = new Float32Array(positions.count * 3);
      let buildingIndex = 0;
      for (let i = 0; i < positions.count; i += 3) {
        while (buildingIndex < ranges.length - 1 && i / 3 >= ranges[buildingIndex].end) buildingIndex++;
        const facade = ranges[buildingIndex]?.record.facade;
        const roof = positions.getY(i) === positions.getY(i + 1) && positions.getY(i + 1) === positions.getY(i + 2);
        const shade = roof ? .65 : Math.abs(positions.getX(i) - positions.getX(i + 1)) > Math.abs(positions.getZ(i) - positions.getZ(i + 1)) ? .8 : 1;
        const rgb = roof ? [.27, .28, .29] : ['r', 'g', 'b'].map(key => ((facade?.[key] ?? 150) / 255) ** 2);
        for (let j = 0; j < 3; j++) colors.set(rgb.map(value => value * shade), (i + j) * 3);
      }
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const group = new THREE.Group(), mesh = new THREE.Mesh(geometry, this.material);
      group.position.set(origin[0], 0, origin[1]); group.add(mesh);
      const roadPositions = [], vertices = tile.S.roadVerts;
      if (vertices) for (const road of roadsOf(tile)) for (let i = 1; i < road.len; i++) {
        const a = (road.start + i - 1) * 3, b = (road.start + i) * 3;
        if (b + 2 < vertices.length) roadPositions.push(vertices[a], .1, vertices[a + 2], vertices[b], .1, vertices[b + 2]);
      }
      const roads = new THREE.BufferGeometry(); roads.setAttribute('position', new THREE.Float32BufferAttribute(roadPositions, 3));
      group.add(new THREE.LineSegments(roads, this.roadMaterial));
      record.group = group; record.data = { selectableBuildings: records }; record.state = 'ready';
      this.scene.add(group);
      for (const add of this.listeners.add) add(key, record.data);
      this.invalidate();
    } catch (error) {
      if (this.tiles.get(key) === record) {
        if (record.group) { this.scene.remove(record.group); record.group.traverse(o => o.geometry?.dispose()); }
        record.state = 'failed';
        this.failures.set(`near:${key}`, { key, message: error.message }); this.invalidate();
      }
    } finally { clearTimeout(timeout); this.fetching--; this.pump(); }
  }
  remove(key) {
    const record = this.tiles.get(key); if (!record) return;
    record.abort.abort();
    if (record.group) {
      this.scene.remove(record.group); record.group.traverse(o => o.geometry?.dispose());
      for (const remove of this.listeners.remove) remove(key);
    }
    this.tiles.delete(key); this.invalidate();
  }
  retryFailures() {
    for (const { key } of this.failures.values()) { this.remove(key); if (this.wanted.has(key)) this.queue.push(key); }
    this.failures.clear(); this.pump();
  }
  dispose() {
    this.wanted.clear(); this.queue = [];
    for (const key of this.tiles.keys()) this.remove(key);
    this.material.dispose(); this.roadMaterial.dispose();
  }
}
