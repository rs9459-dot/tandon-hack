import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { interiorPoint, officialInteriorPoint, pointInFootprint, matchFootprints, matchModelBuilding, selectAddressFootprint, matchAddressModels } from '../../src/explorer/identity.js';
import { project, unproject } from '../../src/shared/geo.js';
import { FLATBUSH_CASE } from '../../src/explorer/cases.js';
import { buildingRecord } from '../../src/explorer/records.js';
import { parseTile, buildingsOf, holesOf } from '../../src/world/tiledata.js';

const square = (x = 0, z = 0, w = 10, h = w) => [[x, z], [x + w, z], [x + w, z + h], [x, z + h]];
const record = (footprint = square(), holes = []) => ({ id: 'test', footprint, holes });
const official = (r, bin = '1000001') => ({ bin, bbl: '1000010001', geometry: { type: 'Polygon', coordinates: [r.footprint, ...r.holes].map(ring => [...ring, ring[0]].map(p => unproject(...p))) } });
const close = (a, b, eps = 1e-7) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('identical geometry matches regardless of winding or repeated closing vertex', () => {
  const r = record(), o = official(record([...square()].reverse()));
  const m = matchFootprints(r, [o]);
  assert.equal(m.status, 'matched'); assert.equal(m.footprint, o); close(m.score, 1);
  assert.equal(matchModelBuilding(o, [r]).record, r);
});

test('concave L-shaped footprint gets a point inside its actual area', () => {
  const r = record([[0, 0], [12, 0], [12, 2], [2, 2], [2, 12], [0, 12]]);
  assert.equal(pointInFootprint(r, [28 / 6, 28 / 6]), false);
  assert.equal(pointInFootprint(r, interiorPoint(r)), true);
  close(matchFootprints(r, [official(r)]).score, 1);
});

test('courtyard holes are excluded from interior points and overlap area', () => {
  const r = record(square(0, 0, 20), [square(3, 3, 14)]);
  assert.equal(pointInFootprint(r, [10, 10]), false);
  assert.equal(pointInFootprint(r, interiorPoint(r)), true);
  close(matchFootprints(r, [official(r)]).score, 1);
  assert.equal(matchFootprints(r, [official(record(square(0, 0, 20)))]).status, 'none');
  assert.equal(matchFootprints(r, [official(record(square(3, 3, 14)))]).status, 'none');
});

test('known partial overlaps use area rather than nearest centroid or bounds', () => {
  const a = record(square()), shifted = official(record(square(1, 0)));
  const m = matchFootprints(a, [shifted]);
  close(m.score, 90 / 110);
  assert.equal(m.status, 'none');
  assert.equal(matchFootprints(a, [official(record(square(10, 0)))]).status, 'none');
  assert.equal(matchFootprints(a, [official(record(square(0, 0, 100)))]).status, 'none');
});

test('more than one qualifying official or model match fails ambiguous', () => {
  const r = record(), a = official(r), b = official(r, '1000002');
  assert.equal(matchFootprints(r, [a, b]).status, 'ambiguous');
  assert.equal(matchModelBuilding(a, [r, record()]).status, 'ambiguous');
  assert.equal(matchFootprints(r, []).status, 'none');
});

test('duplicate source rows for the same BIN do not hide a verified building', () => {
  const r = record(), first = official(r), duplicate = structuredClone(first);
  assert.equal(matchFootprints(r, [first, duplicate]).status, 'matched');
  assert.equal(matchAddressModels([first, duplicate], [r]).record, r);
  assert.equal(matchModelBuilding({ ...first, bin: null }, [r]).status, 'none');
});

test('a shared BIN with multiple footprints navigates only on unique address containment', () => {
  const first = official(record(square())), second = official(record(square(100, 0)));
  assert.equal(selectAddressFootprint([first, second], ...unproject(105, 5)), second);
  assert.equal(selectAddressFootprint([first, second], ...unproject(50, 5)), null, 'do not use nearest building');
  assert.equal(selectAddressFootprint([first, second], ...unproject(100, 5)), null, 'boundary does not disambiguate');
  assert.equal(selectAddressFootprint([first, second], NaN, 40), null);
  assert.equal(selectAddressFootprint([first], NaN, 40), first, 'unique official footprint can supply a navigation point');
  assert.equal(selectAddressFootprint([first, { ...second, bin: '1000002' }], ...unproject(105, 5)), null);
});

test('courtyard address points and overlapping campus rows preserve records-only fallback', () => {
  const courtyard = official(record(square(0, 0, 20), [square(4, 4, 12)]));
  const other = official(record(square(100, 0)));
  assert.equal(selectAddressFootprint([courtyard, other], ...unproject(10, 10)), null);
  assert.equal(selectAddressFootprint([courtyard, other], ...unproject(2, 2)), courtyard);
  assert.equal(selectAddressFootprint([courtyard, structuredClone(courtyard)], ...unproject(2, 2)), null);
});

test('address model joins require a unique full-footprint model, not just a shared BIN', () => {
  const first = record(), second = record(square(100, 0));
  const footprints = [official(first), official(second)];
  assert.equal(matchAddressModels(footprints, [first, second]).status, 'ambiguous');
  assert.equal(matchAddressModels(footprints, [record(square(500, 0))]).status, 'none');
  const result = matchAddressModels(footprints, [first, record(square(500, 0))]);
  assert.equal(result.record, first); assert.equal(result.footprint, footprints[0]);
});

test('MultiPolygon target navigates into its largest part and compares the whole area', () => {
  const a = record(square()), b = record(square(100, 0, 5));
  const o = { bin: '1000001', geometry: { type: 'MultiPolygon', coordinates: [official(a).geometry.coordinates, official(b).geometry.coordinates] } };
  assert.equal(pointInFootprint(a, officialInteriorPoint(o)), true);
  assert.equal(matchFootprints(a, [o]).status, 'none', 'a component is not the whole building');
  const overlapping = { bin: '1000001', geometry: { type: 'MultiPolygon', coordinates: [official(a).geometry.coordinates, official(a).geometry.coordinates] } };
  assert.equal(officialInteriorPoint(overlapping), null);
});

test('malformed, self-intersecting, nested holes, and missing BIN fail closed', () => {
  for (const r of [null, {}, { footprint: square(), holes: {} }, record([]), record([[0, 0], [1, 1], [NaN, 0]]), record([[0, 0], [10, 10], [0, 10], [10, 0]]), record(square(), [square(20, 20)]), record(square(0, 0, 30), [square(2, 2, 20), square(5, 5, 5)])]) {
    assert.equal(interiorPoint(r), null);
    assert.equal(matchFootprints(r, [official(record())]).status, 'none');
  }
  for (const o of [null, {}, { bin: '1000001', geometry: { type: 'Point', coordinates: [0, 0] } }, { bin: '1000001', geometry: { type: 'Polygon', coordinates: [[[Infinity, 40]]] } }]) {
    assert.equal(officialInteriorPoint(o), null);
    assert.equal(matchFootprints(record(), [o]).status, 'none');
  }
  assert.equal(matchFootprints(record(), [{ ...official(record()), bin: undefined }]).status, 'none');
});

test('projected Flatbush official record matches the downloaded model but never its neighbor', () => {
  const tilePath = new URL('../../public/tiles/t_2_31.bin', import.meta.url);
  assert.ok(fs.existsSync(tilePath), 'Download the pinned tile assets before this test');
  const bytes = fs.readFileSync(tilePath);
  const tile = parseTile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const holes = holesOf(tile);
  const ring = (start, length) => Array.from({ length }, (_, i) => [tile.S.bldgXZ[(start + i) * 2] + tile.header.origin[0], tile.S.bldgXZ[(start + i) * 2 + 1] + tile.header.origin[1]]);
  const records = [...buildingsOf(tile)].map(b => buildingRecord('2_31', b, ring(b.start, b.len), (holes.get(b.i) || []).map(h => ring(h.start, h.len))));
  const flatbush = records.find(r => r.id === FLATBUSH_CASE.modelId), neighbor = records.find(r => r.recordIndex === 10);
  const o = { bin: FLATBUSH_CASE.bin, bbl: FLATBUSH_CASE.bbl, geometry: { type: 'Polygon', coordinates: [[...FLATBUSH_CASE.officialFootprint, FLATBUSH_CASE.officialFootprint[0]]] } };
  const result = matchFootprints(flatbush, [o]);
  assert.equal(result.status, 'matched'); assert.equal(result.footprint.bin, '3120364'); assert.ok(result.score > .98);
  assert.equal(matchFootprints(neighbor, [o]).status, 'none');
  assert.equal(matchModelBuilding(o, records).record.id, FLATBUSH_CASE.modelId);
  assert.ok(pointInFootprint(flatbush, officialInteriorPoint(o)));
});
