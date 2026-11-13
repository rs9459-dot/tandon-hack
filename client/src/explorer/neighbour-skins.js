// Paints graded neighbours on the 3D map: one translucent shell per building, coloured by grade.
import * as THREE from 'three';
import { pickingGeometry } from './picking.js';

/** Colour per display grade. "Not fully checked" is left unpainted so it never reads as a result. */
export const SKIN_COLOURS = Object.freeze({ E: '#ee352e', D: '#ee352e', C: '#ff6319', B: '#fccc0a', OK: '#ffffff' });
const SKIN_OPACITY = 0.62;
const SKIN_LIFT_M = 0.1;
const SKIN_RENDER_ORDER = 9;

export function createNeighbourSkins(scene, invalidate = () => {}) {
  const materials = new Map();
  let meshes = [];
  const material = grade => {
    if (!materials.has(grade)) materials.set(grade, new THREE.MeshBasicMaterial({ color: SKIN_COLOURS[grade], transparent: true, opacity: SKIN_OPACITY,
      side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    return materials.get(grade);
  };
  function clear() {
    for (const mesh of meshes) { scene.remove(mesh); mesh.geometry.dispose(); }
    if (meshes.length) invalidate();
    meshes = [];
  }
  function show(results) {
    clear();
    for (const { record, grade } of results) {
      if (!SKIN_COLOURS[grade]) continue;
      const { geometry } = pickingGeometry([record], [record.x, record.z]);
      const mesh = new THREE.Mesh(geometry, material(grade));
      mesh.position.set(record.x, SKIN_LIFT_M, record.z); mesh.renderOrder = SKIN_RENDER_ORDER;
      scene.add(mesh); meshes.push(mesh);
    }
    invalidate();
  }
  return { show, clear };
}
