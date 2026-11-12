// Apply explorer defaults before the renderer's modules read URL switches.
const url = new URL(location.href);
const legacy = url.searchParams.get('mode') === 'simulation' || ['api', 'record', 'shot', 'play', 'showcase', 'fly'].some(k => url.searchParams.has(k));
const explorer = !legacy && url.searchParams.get('explorer') !== '0';
if (legacy && url.searchParams.has('explorer')) {
  url.searchParams.delete('explorer');
  history.replaceState(null, '', url);
}
if (explorer) {
  document.body.classList.add('building-explorer');
  document.title = 'NYC Building Explorer';
  // Prioritize the buildings around the camera; distant blocks keep their coarse skyline.
  const defaults = { explorer: 1, spawn: 'wallst', near: 500, macro: 4500, pr: 1, sm: 1024, nocascade2: 1,
    ar32: 0, el14: 0,
    ao: 0, gi: 0, probe: 0, lod16: 0, lc69: 0, nosim: 1, nodress: 1, tw: 0, hero: 0, life: 0, vg36: 0, trains: 0,
    gfx: 'ssr:0,godrays:0,motionBlur:0,grain:0,chromAb:0,sharpness:0.2,definition:0.15', time: 'day' };
  // Touch-first devices are usually phones and tablets: a tighter detail radius and smaller shadow map spare their GPUs.
  if (matchMedia('(pointer: coarse)').matches) Object.assign(defaults, { near: 350, sm: 512 });
  for (const [key, value] of Object.entries(defaults)) if (!url.searchParams.has(key)) url.searchParams.set(key, value);
  history.replaceState(null, '', url);
  document.querySelector('#loading h1').textContent = 'NYC Building Explorer';
  document.querySelector('#loading p').textContent = 'Preparing the five boroughs…';
  const hint = document.createElement('span');
  hint.className = 'boot-hint'; hint.textContent = 'Building the first view can take a moment. Buildings stream as you explore.';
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
const canvas = document.createElement('canvas');
const context = canvas.getContext('webgl2');
if (!context) {
  fail('This demo needs WebGL2. Enable browser hardware acceleration or use a WebGL2-capable browser.', false);
} else {
  context.getExtension('WEBGL_lose_context')?.loseContext();
  const { DefaultLoadingManager } = await import('three');
  window.__CITY_ASSET_ERRORS = new Set();
  DefaultLoadingManager.onError = url => {
    window.__CITY_ASSET_ERRORS.add(url);
    window.dispatchEvent(new Event('city-asset-error'));
  };
  import('./main.js').catch(error => { console.error(error); fail('The 3D viewer could not start. Check the connection and retry.'); });
}
