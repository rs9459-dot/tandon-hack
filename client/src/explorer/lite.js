import * as THREE from 'three';
import { createExplorer } from './explorer.js';
import { LiteStreamer, MAX_TILES } from './lite-streamer.js';

export async function startLiteExplorer(canvas, context) {
  const low = document.body.dataset.quality === 'low';
  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: false, alpha: false, powerPreference: 'low-power' });
  renderer.setPixelRatio(1);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#101f26');
  scene.fog = new THREE.Fog('#101f26', 1100, 2300);
  const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 2, 3000);
  document.getElementById('app').append(canvas);
  const engine = { renderer, scene, camera, holdDraw: false };
  let dirty = true, lost = false;
  const invalidate = () => { dirty = true; };
  engine.invalidate = invalidate;
  const streamer = new LiteStreamer(scene, invalidate);
  await streamer.init();
  const explorer = createExplorer({ engine, streamer });
  const controls = window.__BUILDING_EXPLORER.controls;
  controls.maxDistance = 1000;
  controls.addEventListener('change', invalidate);
  function resize() {
    // At most one million physical pixels, even on a Retina or external 4K display.
    const scale = Math.min(low ? .8 : 1, Math.sqrt((low ? 350_000 : 1_000_000) / (innerWidth * innerHeight)));
    renderer.setSize(Math.floor(innerWidth * scale), Math.floor(innerHeight * scale), false);
    canvas.style.width = '100%'; canvas.style.height = '100%';
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); invalidate();
  }
  resize(); window.addEventListener('resize', resize);
  canvas.addEventListener('pointerup', invalidate);
  document.getElementById('explorer').addEventListener('click', invalidate);
  window.addEventListener('keydown', invalidate);
  canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); lost = true; });
  canvas.addEventListener('webglcontextrestored', () => { lost = false; invalidate(); });
  document.addEventListener('visibilitychange', invalidate);
  let previous = 0, frames = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    // Pause GPU work when hidden or lost; cap active motion at 30 fps and draw nothing while idle.
    if (document.hidden || now - previous < 1000 / 30) return;
    const dt = Math.min(.1, (now - previous) / 1000); previous = now;
    const position = explorer.update(dt);
    if (!lost) streamer.update(position.x, position.z);
    if (dirty && !lost) { renderer.render(scene, camera); dirty = false; frames++; }
  }
  window.__LITE_EXPLORER_STATS = () => ({
    mode: 'lightweight', quality: low ? 'low' : 'balanced', maxTiles: MAX_TILES, tiles: streamer.tiles.size,
    geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures,
    calls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
    pixels: canvas.width * canvas.height, pixelRatio: renderer.getPixelRatio(), frames, contextLost: lost,
  });
  requestAnimationFrame(frame);
  // Water and sparse tiles are valid views too; no artificial building-count loading gate.
  document.getElementById('loading').style.display = 'none';
}
