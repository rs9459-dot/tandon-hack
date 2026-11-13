import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detailedBuildingGeometry, wallTextureFamily, DETAIL_VERTEX_LIMIT } from '../../src/explorer/detail-geometry.js';
import { decodeBuildings } from '../../src/explorer/lite-streamer.js';
import { readFileSync } from 'node:fs';

const record = { id: 'fixture', x: 6, z: 6, baseY: 2, height: 15, floors: 5,
  footprint: [[0, 0], [12, 0], [12, 12], [0, 12]], holes: [[[4, 4], [4, 8], [8, 8], [8, 4]]],
  facade: { style: 1, r: 150, g: 90, b: 60, floorH: 3, winW: 2, storeH: 0, flags: 0, blind: 1, colorVar: .4, lit: .1 } };

test('detail preserves the footprint, courtyard, height, facade attributes and outward normals', () => {
  for (const reverse of [false, true]) {
    const r = structuredClone(record);
    if (reverse) { r.footprint.reverse(); r.holes[0].reverse(); }
    const g = detailedBuildingGeometry(r), p = g.attributes.position, n = g.attributes.normal;
    let area = 0;
    for (let i = 0; i < p.count; i += 3) {
      const a = [p.getX(i), p.getY(i), p.getZ(i)], b = [p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1)], c = [p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2)];
      const cross = [(b[1]-a[1])*(c[2]-a[2])-(b[2]-a[2])*(c[1]-a[1]), (b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2]), (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])];
      assert.ok(cross[0]*n.getX(i)+cross[1]*n.getY(i)+cross[2]*n.getZ(i) > 0);
      if (n.getY(i) === 1) area += cross[1] / 2;
    }
    assert.equal(area, 128);
    assert.equal(g.boundingBox.min.y, 2); assert.equal(g.boundingBox.max.y, 17);
    assert.equal(g.attributes.aux.getX(0), 3); assert.equal(g.attributes.aux.getY(0), 2); assert.equal(g.attributes.aux.getW(0), 1);
    assert.ok(p.count <= DETAIL_VERTEX_LIMIT); g.dispose();
  }
});
test('complex and invalid footprints decline detail instead of partial or unbounded geometry', () => {
  assert.equal(detailedBuildingGeometry({ ...record, height: NaN }), null);
  assert.equal(detailedBuildingGeometry({ ...record, footprint: Array.from({ length: 1100 }, (_, i) => [i, i % 3]) }), null);
});
test('texture families preserve original masonry styles and do not invent glass or siding textures', () => {
  for (const s of [0, 7, 12, 13]) assert.equal(wallTextureFamily(s), 'wA');
  assert.equal(wallTextureFamily(1), 'wB'); assert.equal(wallTextureFamily(2), 'wC');
  for (const s of [4, 5, 8, 9]) assert.equal(wallTextureFamily(s), 'wS');
  for (const s of [6, 10]) assert.equal(wallTextureFamily(s), 'wP');
  for (const s of [3, 11, 14, 15, 99, undefined]) assert.equal(wallTextureFamily(s), null);
});
test('real Flatbush tile retains appearance data without changing original identity', () => {
  const buffer = readFileSync(new URL('../../public/tiles/t_2_31.bin', import.meta.url));
  const { records } = decodeBuildings(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength), '2_31');
  const r = records.find(r => r.recordIndex === 130);
  assert.equal(r.id, 'v0.7.1:2_31:130');
  assert.ok(Number.isFinite(r.facade.style)); assert.ok(r.facade.floorH > 0);
  const g = detailedBuildingGeometry(r); assert.ok(g); assert.ok(g.attributes.position.count <= DETAIL_VERTEX_LIMIT); g.dispose();
});
