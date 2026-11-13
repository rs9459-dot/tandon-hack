// Apply explorer defaults before the renderer's modules read URL switches.
import { installAssetSource, IMAGE_EXTENSIONS } from './asset-source.js';
// A production build without bundled city banks reads them from its pinned release (#9); before any asset request.
const assetSource = installAssetSource(typeof __ASSET_SOURCE__ === 'undefined' ? null : __ASSET_SOURCE__);
// three.js decodes jpg/png through <img>, which bypasses fetch: point those at the release directly (CORS-enabled)
const routeImages = manager => { if (assetSource) manager.setURLModifier(url => IMAGE_EXTENSIONS.test(url.split(/[?#]/)[0]) ? assetSource.urlFor(url) : url); };
import { choosePerformanceProfile, performanceDefaults } from './explorer/performance.js';
const url = new URL(location.href);
const legacy = url.searchParams.get('mode') === 'simulation' || ['api', 'record', 'shot', 'play', 'showcase', 'fly'].some(k => url.searchParams.has(k));
const explorer = !legacy && url.searchParams.get('explorer') !== '0';
if (legacy && url.searchParams.has('explorer')) {
  url.searchParams.delete('explorer');
  history.replaceState(null, '', url);
}
if (explorer) {
  document.body.classList.add('building-explorer');
  document.title = 'Safe to Sign NYC';
  const profile = choosePerformanceProfile({ quality: url.searchParams.get('quality'),
    coarsePointer: matchMedia('(pointer: coarse)').matches, viewportWidth: innerWidth,
    deviceMemory: navigator.deviceMemory, hardwareConcurrency: navigator.hardwareConcurrency,
    saveData: navigator.connection?.saveData });
  document.body.dataset.quality = profile.name;
  window.__EXPLORER_PERFORMANCE = profile;
  // Prioritize the buildings around the camera; distant blocks keep their coarse skyline.
  const defaults = { explorer: 1, spawn: 'wallst', ...performanceDefaults(profile), nocascade2: 1,
    ar32: 0, el14: 0,
    ao: 0, gi: 0, probe: 0, lod16: 0, lc69: 0, nosim: 1, nodress: 1, tw: 0, hero: 0, life: 0, vg36: 0, trains: 0,
    gfx: 'ssr:0,godrays:0,motionBlur:0,grain:0,chromAb:0,sharpness:0.2,definition:0.15', time: 'day' };
  // Touch-first devices are usually phones and tablets: a tighter detail radius and smaller shadow map spare their GPUs.
  if (matchMedia('(pointer: coarse)').matches) Object.assign(defaults, { near: 350, sm: 512 });
  for (const [key, value] of Object.entries(defaults)) if (!url.searchParams.has(key)) url.searchParams.set(key, value);
  url.searchParams.set('quality', profile.name);
  // Shared desktop URLs may contain the old, expanded defaults. Low quality is a budget,
  // so clamp those values as well instead of silently inheriting a desktop-sized workload.
  if (profile.name === 'low') {
    for (const key of ['near', 'macro', 'pr', 'sm']) {
      const value = Number(url.searchParams.get(key));
      url.searchParams.set(key, Number.isFinite(value) && value > 0 ? Math.min(value, defaults[key]) : defaults[key]);
    }
    url.searchParams.set('noshadow', '1');
  }
  history.replaceState(null, '', url);
  document.querySelector('#loading h1').textContent = 'Safe to Sign NYC';
  document.querySelector('#loading p').textContent = 'Opening the lightweight neighborhood map…';
  const hint = document.createElement('span');
  hint.className = 'boot-hint'; hint.textContent = 'Simple building shapes. Nearby tiles only.';
  document.querySelector('#loading').append(hint);
}
function fail(message, retry = true) {
  const loading = document.getElementById('loading');
  loading.style.display = 'flex'; loading.style.opacity = '1';
  loading.querySelector('h1').textContent = 'Unable to open the city';
  loading.querySelector('p').textContent = message;
  loading.querySelector('#bar').hidden = true;
  loading.querySelector('.boot-hint')?.remove();
  if (retry && !loading.querySelector('button')) {
    const button = document.createElement('button'); button.textContent = 'Retry loading';
    button.onclick = () => location.reload(); loading.append(button);
  }
}
window.addEventListener('city-boot-error', e => fail('City assets could not load. Check setup and try again.'));
const openRecords = fallback => import('./explorer/records-view.js')
  .then(({ startRecordsView }) => startRecordsView({ fallback }))
  .catch(error => { console.error(error); fail('The records view could not start. Check your connection and retry.'); });
if (explorer && url.searchParams.get('view') === 'pricing') {
  // Plans never create a graphics context or download city tiles.
  await import('./explorer/pricing-view.js').then(({ startPricingView }) => startPricingView())
    .catch(error => { console.error(error); fail('The plans page could not load. Please retry.'); });
} else if (explorer && url.searchParams.get('view') === 'records') {
  // This branch deliberately precedes canvas creation: records never need WebGL.
  await openRecords(false);
} else {
const canvas = document.createElement('canvas');
const context = canvas.getContext('webgl2', { antialias: false, powerPreference: 'low-power' });
if (!context) {
  if (explorer) await openRecords(true);
  else fail('This demo needs WebGL2. Enable browser hardware acceleration or use a WebGL2-capable browser.', false);
} else if (explorer) {
  // Do not import the simulation graph, facade shaders, models or textures in the default viewer.
  (assetSource ? import('three').then(({ DefaultLoadingManager }) => routeImages(DefaultLoadingManager)) : Promise.resolve())
    .then(() => import('./explorer/lite.js')).then(({ startLiteExplorer }) => startLiteExplorer(canvas, context))
    .then(() => import('./explorer/signal-board.js'))
    .catch(error => { console.error(error); fail('The map could not start. Check the city tiles and retry.'); });
} else {
  context.getExtension('WEBGL_lose_context')?.loseContext();
  const { DefaultLoadingManager } = await import('three');
  routeImages(DefaultLoadingManager);
  window.__CITY_ASSET_ERRORS = new Set();
  DefaultLoadingManager.onError = url => {
    window.__CITY_ASSET_ERRORS.add(url);
    window.dispatchEvent(new Event('city-asset-error'));
  };
  import('./main.js').catch(error => { console.error(error); fail('The 3D viewer could not start. Check the connection and retry.'); });
}
}
