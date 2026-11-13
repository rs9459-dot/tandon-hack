import * as THREE from 'three';
import { detailedBuildingGeometry, wallTextureFamily, WALL_TEXTURES } from './detail-geometry.js';

let facadeModule;
const loadFacade = () => facadeModule ??= import('../world/materials.js').catch(error => { facadeModule = null; throw error; });
const MAX_BYTES = 750_000;

function pixel(rgb, srgb = false) {
  const texture = new THREE.DataTexture(new Uint8Array([...rgb, 255]), 1, 1);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

async function loadWall(family, size, signal) {
  const response = await fetch(`/textures/${WALL_TEXTURES[family]}.jpg`, { signal });
  if (!response.ok) throw new Error(`Texture HTTP ${response.status}`);
  if (+response.headers.get('content-length') > MAX_BYTES) throw new Error('Texture exceeds download budget');
  const reader = response.body.getReader(), chunks = []; let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) { await reader.cancel(); throw new Error('Texture exceeds download budget'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  signal.throwIfAborted();
  const bitmap = await createImageBitmap(new Blob(chunks, { type: 'image/jpeg' }), {
    resizeWidth: size, resizeHeight: size, resizeQuality: 'high', imageOrientation: 'flipY',
  });
  if (signal.aborted) { bitmap.close(); signal.throwIfAborted(); }
  const texture = new THREE.Texture(bitmap);
  texture.flipY = false; texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 2; texture.needsUpdate = true;
  return { texture, bytes, size };
}

/** One detailed mesh and one resized wall image, replaced on every selection. */
export function createSelectedDetail({ engine, low = true, onState = () => {} }) {
  let generation = 0, controller, mesh, resources = [], record = null, enabled = true;
  let stats = { status: 'idle', buildingId: null, textureSize: 0, bytes: 0, vertices: 0 };
  const lightGroup = new THREE.Group();
  lightGroup.add(new THREE.HemisphereLight(0xddeaff, 0x6c5a43, 1.8));
  const sun = new THREE.DirectionalLight(0xfff1d9, 2.4); sun.position.set(-400, 700, 300); lightGroup.add(sun);
  const publish = next => { stats = { ...stats, ...next }; onState({ ...stats }); };
  function dispose() {
    controller?.abort(); generation++;
    if (mesh) { engine.scene.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose(); mesh = null; }
    for (const texture of resources) { texture.dispose(); texture.image?.close?.(); }
    resources = []; engine.scene.remove(lightGroup); engine.invalidate?.();
  }
  async function select(nextRecord, { loadTexture = false } = {}) {
    dispose(); record = nextRecord;
    publish({ status: 'idle', buildingId: record?.id || null, textureSize: 0, bytes: 0, vertices: 0 });
    if (!record || !enabled) return;
    const current = generation, selected = record;
    const geometry = detailedBuildingGeometry(selected);
    if (!geometry) { publish({ status: 'limited' }); return; }
    controller = new AbortController();
    const signal = controller.signal, timer = setTimeout(() => controller?.signal === signal && controller.abort(), 15000);
    const family = wallTextureFamily(selected.facade?.style);
    const saveData = navigator.connection?.saveData || /(^|-)2g$/.test(navigator.connection?.effectiveType || '');
    let loaded, material, localTextures = [];
    publish({ status: 'loading' });
    try {
      const source = await loadFacade();
      if (current !== generation) return;
      signal.throwIfAborted();
      let textureFailed = false;
      if (family && (!saveData || loadTexture)) {
        try { loaded = await loadWall(family, low ? 512 : 1024, signal); }
        catch (error) { if (signal.aborted) throw error; textureFailed = true; }
      }
      if (signal.aborted || current !== generation) return;
      const textures = {
        wA: pixel([100, 62, 35], true), wB: pixel([188, 151, 111], true), wC: pixel([150, 138, 119], true),
        wS: pixel([199, 167, 129], true), wP: pixel([68, 71, 76], true),
        brN: pixel([128, 128, 255]), brR: pixel([230, 230, 230]),
      };
      localTextures = [...Object.values(textures)];
      const sign = pixel([126, 132, 125], true), hide = pixel([0, 0, 0]); localTextures.push(sign, hide);
      if (loaded) { textures[family] = loaded.texture; localTextures.push(loaded.texture); }
      material = source.makeFacadeMaterial({ textureOverrides: textures, signTexture: sign, hideTex: hide });
      material.side = THREE.DoubleSide; material.polygonOffset = true;
      material.polygonOffsetFactor = -1; material.polygonOffsetUnits = -1;
      mesh = new THREE.Mesh(geometry, material); mesh.position.set(selected.x, 0, selected.z); mesh.renderOrder = 1;
      mesh.name = 'selected-building-original-facade';
      engine.scene.add(lightGroup, mesh); resources = localTextures; localTextures = [];
      publish({ status: textureFailed ? 'texture-error' : family && saveData && !loadTexture ? 'data-saver' : 'ready',
        textureSize: loaded?.size || 0, bytes: loaded?.bytes || 0, vertices: geometry.attributes.position.count });
      engine.invalidate?.();
    } catch (error) {
      if (current === generation) publish({ status: 'error' });
    } finally {
      clearTimeout(timer);
      if (mesh?.geometry !== geometry) {
        geometry.dispose(); material?.dispose();
        for (const texture of localTextures) { texture.dispose(); texture.image?.close?.(); }
        if (loaded && !localTextures.includes(loaded.texture)) { loaded.texture.dispose(); loaded.texture.image?.close?.(); }
      }
    }
  }
  return {
    select,
    setEnabled(value) { enabled = !!value; void select(record); },
    retry() { return select(record, { loadTexture: true }); },
    clear() { dispose(); record = null; publish({ status: 'idle', buildingId: null, textureSize: 0, bytes: 0, vertices: 0 }); },
    get stats() { return { ...stats, enabled }; },
  };
}
