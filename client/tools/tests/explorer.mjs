// Run from either repository root or client/: node client/tools/tests/explorer.mjs
// These checks use real ray intersections and the downloaded release tile; no browser or network is needed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import * as THREE from 'three';
import { buildingRecord, DATASET_VERSION, isClick, parseSavedBuilding, ringArea } from '../../src/explorer/records.js';
import { BuildingPicker } from '../../src/explorer/picking.js';
import { FLATBUSH_CASE, caseForBuilding } from '../../src/explorer/cases.js';
import { buildingsOf, holesOf, parseTile } from '../../src/world/tiledata.js';
import { project } from '../../src/shared/geo.js';
import { decodeBuildings } from '../../src/explorer/lite-streamer.js';

const rectangle = (x, z, w = 10, d = 10) => [[x, z], [x + w, z], [x + w, z + d], [x, z + d]];
const record = (tile, index, footprint, height = 10, holes = []) =>
  buildingRecord(tile, { i: index, baseY: 2, height, floors: Math.round(height / 3) }, footprint, holes);

function cameraAt(position, target, up = [0, 1, 0]) {
  const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 2000);
  camera.up.set(...up);
  camera.position.set(...position);
  camera.lookAt(...target);
  camera.updateMatrixWorld(true);
  return camera;
}

function pickDown(picker, x, z, y = 1000) {
  return picker.pick(new THREE.Vector2(0, 0), cameraAt([x, y, z], [x, 0, z], [0, 0, -1]));
}

test('clicking adjacent roofs selects their own original record IDs', () => {
  const picker = new BuildingPicker();
  try {
    const left = record('0_0', 4, rectangle(0, 0));
    const right = record('0_0', 97, rectangle(10, 0));
    picker.addTile('0_0', [left, right]);
    assert.equal(pickDown(picker, 5, 5)?.id, `${DATASET_VERSION}:0_0:4`);
    assert.equal(pickDown(picker, 15, 5)?.id, `${DATASET_VERSION}:0_0:97`);
    assert.equal(picker.get(right.id), right);
    assert.equal(pickDown(picker, 25, 5), null);
    assert.equal(picker.count, 2);
  } finally { picker.dispose(); }
});

test('raycasting a tall facade selects the nearest building, not the building behind it', () => {
  const picker = new BuildingPicker();
  try {
    const foreground = record('0_0', 20, rectangle(0, 0), 180);
    const background = record('0_0', 21, rectangle(0, 25), 220);
    // Reverse record order to ensure distance, rather than insertion order, decides the hit.
    picker.addTile('0_0', [background, foreground]);
    const camera = cameraAt([5, 120, -30], [5, 120, 30]);
    assert.equal(picker.pick(new THREE.Vector2(0, 0), camera)?.id, foreground.id);
    assert.equal(pickDown(picker, 5, 30)?.id, background.id);
  } finally { picker.dispose(); }
});

test('courtyard holes remain empty while their roof surrounds and interior walls are selectable', () => {
  const picker = new BuildingPicker();
  try {
    const footprint = rectangle(0, 0, 20, 20);
    const hole = rectangle(6, 6, 8, 8).reverse();
    const courtyard = record('0_0', 7, footprint, 20, [hole]);
    picker.addTile('0_0', [courtyard]);
    assert.equal(courtyard.footprintArea, 336);
    assert.equal(pickDown(picker, 3, 10)?.id, courtyard.id);
    assert.equal(pickDown(picker, 10, 10), null);
    const camera = cameraAt([10, 10, 10], [0, 10, 10]);
    assert.equal(picker.pick(new THREE.Vector2(0, 0), camera)?.id, courtyard.id);
  } finally { picker.dispose(); }
});

test('picking uses world coordinates across tile boundaries, including negative tiles', () => {
  const picker = new BuildingPicker();
  try {
    const crossing = record('0_0', 31, rectangle(507, 4, 10, 10));
    const east = record('1_0', 32, rectangle(518, 4));
    const negative = record('-1_-1', 33, rectangle(-20, -20));
    picker.addTile('0_0', [crossing]);
    picker.addTile('1_0', [east]);
    picker.addTile('-1_-1', [negative]);
    assert.equal(pickDown(picker, 509, 9)?.id, crossing.id);
    assert.equal(pickDown(picker, 515, 9)?.id, crossing.id);
    assert.equal(pickDown(picker, 523, 9)?.id, east.id);
    assert.equal(pickDown(picker, -15, -15)?.id, negative.id);
  } finally { picker.dispose(); }
});

test('tile replacement, unloading, and disposal release geometry and remove stale selections', () => {
  const picker = new BuildingPicker();
  const old = record('0_0', 2, rectangle(0, 0));
  picker.addTile('0_0', [old]);
  let oldDisposed = 0;
  picker.tiles.get('0_0').mesh.geometry.addEventListener('dispose', () => oldDisposed++);
  const replacement = record('0_0', 9, rectangle(30, 30));
  picker.addTile('0_0', [replacement]);
  assert.equal(oldDisposed, 1);
  assert.equal(picker.get(old.id), null);
  assert.equal(pickDown(picker, 5, 5), null);
  assert.equal(pickDown(picker, 35, 35)?.id, replacement.id);
  let replacementDisposed = 0;
  picker.tiles.get('0_0').mesh.geometry.addEventListener('dispose', () => replacementDisposed++);
  picker.removeTile('0_0');
  picker.removeTile('0_0');
  assert.equal(replacementDisposed, 1);
  assert.equal(picker.count, 0);
  assert.equal(picker.get(replacement.id), null);
  assert.equal(pickDown(picker, 35, 35), null);
  let materialDisposed = 0;
  picker.material.addEventListener('dispose', () => materialDisposed++);
  picker.dispose();
  assert.equal(materialDisposed, 1);
});

test('repeated borough-style tile swaps keep the picking registry bounded', () => {
  const picker = new BuildingPicker();
  try {
    let previous = null;
    for (let i = 0; i < 30; i++) {
      const key = `${i}_${i}`;
      picker.addTile(key, [record(key, i, rectangle(i * 512 + 5, i * 512 + 5))]);
      if (previous) picker.removeTile(previous);
      assert.equal(picker.tiles.size, 1);
      assert.equal(picker.count, 1);
      assert.equal(pickDown(picker, i * 512 + 10, i * 512 + 10)?.recordIndex, i);
      previous = key;
    }
  } finally { picker.dispose(); }
});

test('building profile measurements subtract holes and do not alias streamed geometry', () => {
  const footprint = rectangle(24000, 32000, 20, 30);
  const holes = [rectangle(24005, 32005, 5, 10)];
  const r = record('46_62', 305, footprint, 12, holes);
  assert.equal(r.footprintArea, 550);
  assert.equal(ringArea([...footprint].reverse()), 600);
  assert.ok(r.latitude > 40 && r.latitude < 41);
  assert.ok(r.longitude > -75 && r.longitude < -73);
  footprint[0][0] = 0;
  holes[0][0][0] = 0;
  assert.equal(r.footprint[0][0], 24000);
  assert.equal(r.holes[0][0][0], 24005);
  assert.equal(record('0_0', 8, rectangle(0, 0), 0).floors, null);
});

test('saved-building restoration trusts only versioned identity and a finite navigation point', () => {
  const r = record('0_0', 47, rectangle(5, 5));
  const parsed = parseSavedBuilding(JSON.stringify({ ...r, height: 999999, address: 'untrusted' }));
  assert.deepEqual(parsed, { id: r.id, datasetVersion: DATASET_VERSION, tileKey: '0_0', recordIndex: 47, x: 10, z: 10 });
  const invalid = [null, '', '{bad', 'null', '[]', '{}', 'false'];
  for (const raw of invalid) assert.equal(parseSavedBuilding(raw), null);
  for (const change of [
    { datasetVersion: 'v0.6.1' }, { tileKey: '../tiles' }, { tileKey: 'no_tile' },
    { recordIndex: -1 }, { recordIndex: 4.5 }, { recordIndex: '47' },
    { id: `${DATASET_VERSION}:0_0:48` }, { x: 60001 }, { z: -60001 },
    { x: null }, { z: '10' },
  ]) assert.equal(parseSavedBuilding(JSON.stringify({ ...r, ...change })), null, JSON.stringify(change));
});

test('left clicks tolerate small jitter, while pans, drags, and canceled gestures do not select', () => {
  const start = { button: 0, x: 100, y: 200, dragged: false };
  assert.equal(isClick(start, { button: 0, clientX: 103, clientY: 204 }), true);
  assert.equal(isClick(start, { button: 0, clientX: 106, clientY: 200 }), false);
  assert.equal(isClick({ ...start, dragged: true }, { button: 0, clientX: 100, clientY: 200 }), false);
  assert.equal(isClick({ ...start, button: 2 }, { button: 2, clientX: 100, clientY: 200 }), false);
  assert.equal(isClick(start, { button: 2, clientX: 100, clientY: 200 }), false);
  assert.equal(isClick(null, { button: 0, clientX: 100, clientY: 200 }), false);
});

test('touch taps allow finger jitter, while pinches never select', () => {
  const start = { button: 0, x: 100, y: 200, dragged: false, pointerType: 'touch' };
  assert.equal(isClick(start, { button: 0, clientX: 106, clientY: 206 }), true);
  assert.equal(isClick(start, { button: 0, clientX: 111, clientY: 200 }), false);
  assert.equal(isClick({ ...start, multi: true }, { button: 0, clientX: 100, clientY: 200 }), false);
  assert.equal(isClick({ ...start, pointerType: 'mouse' }, { button: 0, clientX: 106, clientY: 200 }), false);
});

const snapshot = JSON.parse(fs.readFileSync(new URL('../../src/explorer/flatbush-hpd.json', import.meta.url), 'utf8'));

test('the verified HPD snapshot contains 98 open and 31 closed violations for the correct BIN', () => {
  assert.equal(snapshot.bin, '3120364');
  assert.equal(snapshot.bbl, '3052110073');
  assert.equal(snapshot.address, '1321 FLATBUSH AVENUE, BROOKLYN');
  assert.equal(snapshot.dataset, 'wvxf-dwi5');
  assert.equal(new URL(snapshot.source).hostname, 'data.cityofnewyork.us');
  assert.equal(new URL(snapshot.source).searchParams.get('$where'), "bin='3120364'");
  assert.match(snapshot.retrievedAt, /^2026-11-12T/);
  assert.equal(snapshot.total, 129);
  assert.equal(snapshot.records.length, snapshot.total);
  assert.equal(new Set(snapshot.records.map(r => r.violationid)).size, snapshot.total);
  assert.equal(snapshot.records.filter(r => r.violationstatus === 'Open').length, 98);
  assert.equal(snapshot.records.filter(r => r.violationstatus === 'Close').length, 31);
  assert.equal(snapshot.open, 98);
  assert.equal(snapshot.closed, 31);
  assert.equal(snapshot.open + snapshot.closed, snapshot.total);
  assert.ok(snapshot.records.every(r => typeof r.novdescription === 'string' && r.novdescription.length > 0));
  assert.ok(snapshot.records.filter(r => r.violationstatus === 'Open').some(r => r.class === 'C'));
});

const tilePath = new URL('../../public/tiles/t_2_31.bin', import.meta.url);
assert.ok(fs.existsSync(tilePath), 'Real Flatbush tile is required. Run python3 tools/explorer-assets.py first.');
const bytes = fs.readFileSync(tilePath);
const tile = parseTile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const courtyardMap = holesOf(tile);
const worldRing = (start, len) => Array.from({ length: len }, (_, i) => [
  tile.S.bldgXZ[(start + i) * 2] + tile.header.origin[0],
  tile.S.bldgXZ[(start + i) * 2 + 1] + tile.header.origin[1],
]);
const realRecords = [...buildingsOf(tile)].map(b => buildingRecord('2_31', b, worldRing(b.start, b.len),
  (courtyardMap.get(b.i) || []).map(h => worldRing(h.start, h.len))));
const flatbush = realRecords.find(r => r.id === FLATBUSH_CASE.modelId);

test('1321 Flatbush maps to the pinned tile index and official footprint, not an approximate geocoder point', () => {
  assert.ok(flatbush, 'Pinned model record must exist');
  assert.equal(flatbush.id, 'v0.7.1:2_31:130');
  assert.equal(flatbush.recordIndex, 130);
  assert.equal(flatbush.floors, 3);
  assert.ok(flatbush.height > 9 && flatbush.height < 11);
  assert.equal(FLATBUSH_CASE.bin, snapshot.bin);
  assert.equal(FLATBUSH_CASE.bbl, snapshot.bbl);
  const official = FLATBUSH_CASE.officialFootprint.map(([lon, lat]) => project(lon, lat));
  const maxError = Math.max(...official.map(p => Math.min(...flatbush.footprint.map(q => Math.hypot(p[0] - q[0], p[1] - q[1])))));
  assert.ok(maxError < 0.5, `Official footprint mismatch: ${maxError} m`);
  assert.equal(caseForBuilding(flatbush), FLATBUSH_CASE);
  assert.equal(realRecords.filter(r => caseForBuilding(r)).length, 1);
});

test('the red flag fails closed for a neighboring ID, changed release, or shifted geometry', () => {
  assert.ok(flatbush);
  const neighbor = realRecords.find(r => r.recordIndex === 10);
  assert.ok(neighbor);
  assert.equal(caseForBuilding(neighbor), null);
  assert.equal(caseForBuilding({ ...flatbush, id: 'v0.7.1:2_31:10' }), null);
  assert.equal(caseForBuilding({ ...flatbush, id: 'v0.8.0:2_31:130' }), null);
  assert.equal(caseForBuilding({ ...flatbush, footprint: flatbush.footprint.map(([x, z]) => [x + 5, z]) }), null);
  assert.equal(caseForBuilding({ ...flatbush, footprint: neighbor.footprint }), null);
});

test('real Flatbush roof and adjacent roof clicks produce separate, correctly flagged profiles', () => {
  const picker = new BuildingPicker();
  try {
    picker.addTile('2_31', realRecords);
    const target = pickDown(picker, flatbush.x, flatbush.z);
    assert.equal(target?.id, FLATBUSH_CASE.modelId);
    assert.equal(caseForBuilding(target)?.bin, '3120364');
    const neighbor = realRecords.find(r => r.recordIndex === 10);
    const next = pickDown(picker, neighbor.x, neighbor.z);
    assert.equal(next?.id, neighbor.id);
    assert.equal(caseForBuilding(next), null);
    picker.removeTile('2_31');
    assert.equal(pickDown(picker, flatbush.x, flatbush.z), null);
  } finally { picker.dispose(); }
});


test('lightweight tile decoding preserves exact case identity, dimensions, and footprint', () => {
  const { records } = decodeBuildings(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '2_31');
  const decoded = records.find(r => r.id === FLATBUSH_CASE.modelId);
  assert.ok(decoded);
  assert.equal(caseForBuilding(decoded), FLATBUSH_CASE);
  assert.equal(decoded.height, flatbush.height);
  assert.equal(decoded.floors, flatbush.floors);
  assert.deepEqual(decoded.footprint, flatbush.footprint);
  assert.deepEqual(decoded.holes, flatbush.holes);
  assert.equal(decoded.baseY, 0, 'Lite renderer uses flat ground without changing modeled height');
});

test('lightweight decoding filters invalid height without renumbering original records', () => {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const parsed = parseTile(buffer);
  new DataView(buffer).setFloat32(parsed.S.bldg.byteOffset + 10 * 44 + 12, -1, true);
  const { records } = decodeBuildings(buffer, '2_31');
  assert.equal(records.some(r => r.recordIndex === 10), false);
  assert.equal(caseForBuilding(records.find(r => r.recordIndex === 130)), FLATBUSH_CASE);
});

test('lightweight decoding rejects invalid binary and out-of-range footprint sections', () => {
  assert.throws(() => decodeBuildings(new ArrayBuffer(0), '2_31'), /Invalid tile size/);
  assert.throws(() => decodeBuildings(new ArrayBuffer(16), '2_31'), /bad tile magic/);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const parsed = parseTile(buffer);
  new DataView(buffer).setUint32(parsed.S.bldg.byteOffset + 10 * 44, 0xffffffff, true);
  assert.throws(() => decodeBuildings(buffer, '2_31'), /Invalid footprint/);
});
