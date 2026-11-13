import { createAddressSearch } from './search.js';
import { createLivePanel } from './live-panel.js';
import { createBuildingConnection } from './connection.js';
import { getNearbyWork } from './adjacency.js';
import './records-view.css';

const VALID_BIN = /^[1-5]\d{6}$/;

/** An address/records route that never imports the map or creates a graphics context. */
export function startRecordsView({ fallback = false } = {}) {
  document.body.classList.add('building-explorer', 'records-only');
  document.title = 'Safe to Sign NYC · Building records';
  const app = document.getElementById('app');
  const root = document.createElement('main'); root.id = 'records-view';
  root.innerHTML = `
    <header class="records-header"><div><p class="records-eyebrow">NYC · Five boroughs</p><h1>Safe to Sign NYC</h1></div><a id="records-map-link" href="/?quality=low">Open 3D map</a></header>
    <section class="records-intro"><h2>Find your building.</h2><p>Search an address or enter a Building Identification Number (BIN) to read official NYC records. This view works without loading the 3D city.</p><p id="records-fallback" class="records-notice" hidden>The 3D map is unavailable on this device. You can still search and read building records here.</p></section>
    <section class="records-search" aria-label="Find a building"><div id="records-address-search" class="address-search"></div>
      <details class="records-bin"><summary>Have a building BIN?</summary><form id="records-bin-form"><label for="records-bin-input">Seven-digit NYC BIN</label><div class="records-bin-row"><input id="records-bin-input" type="text" inputmode="numeric" pattern="[1-5][0-9]{6}" maxlength="7" placeholder="3120364" required /><button type="submit">Open BIN</button></div></form><p id="records-bin-status" role="status"></p></details>
    </section>
    <section id="records-result" aria-label="Building records" hidden></section>
    <footer><p>Records come from NYC public data services. Records are not a structural safety assessment. An empty result or missing record does not mean a building is safe.</p><a href="/?view=pricing&from=records">Plans</a> · <a href="/explorer-credits.html">Data & asset credits</a></footer>
  `;
  app.replaceChildren(root);
  document.getElementById('hud').style.display = 'none';
  document.getElementById('loading').style.display = 'none';
  root.querySelector('#records-fallback').hidden = !fallback;
  const mapLink = root.querySelector('#records-map-link');
  const binInput = root.querySelector('#records-bin-input');
  const binStatus = root.querySelector('#records-bin-status');
  const result = root.querySelector('#records-result');
  let current = null;
  const panel = createLivePanel({ container: result, onRetry: () => current && selectBuilding(current, { force: true }),
    onLoadMore: key => connection.loadMoreRecords(key) });
  const connection = createBuildingConnection({ onState: state => panel.render(state), nearby: getNearbyWork });

  async function selectBuilding(address, { force = false } = {}) {
    const bin = String(address?.bin || '');
    connection.clear();
    result.hidden = false;
    if (!VALID_BIN.test(bin)) {
      result.hidden = false;
      current = null; binInput.value = ''; binStatus.textContent = '';
      mapLink.href = '/?quality=low';
      const url = new URL(location.href); url.searchParams.delete('bin'); history.replaceState(null, '', url);
      panel.render({ status: 'unverified', identity: { ...address, bin: null, modelMatched: false }, records: null,
        message: 'NYC address found, but its search result has no verified building BIN. No records have been attached. Search a more specific address or enter a known BIN.' });
      return;
    }
    current = { ...address, bin, label: address.label || `NYC building ${bin}`, modelMatched: false };
    binInput.value = bin; binStatus.textContent = '';
    result.hidden = false;
    mapLink.href = `/?quality=low&bin=${encodeURIComponent(bin)}`;
    const url = new URL(location.href); url.searchParams.set('view', 'records'); url.searchParams.set('bin', bin);
    history.replaceState(null, '', url);
    await connection.connectIdentity(current, { force });
  }
  const search = createAddressSearch({ container: root.querySelector('#records-address-search'), onSelect: selectBuilding });
  root.querySelector('#records-bin-form').addEventListener('submit', event => {
    event.preventDefault(); void selectBuilding({ bin: binInput.value.trim() });
  });
  const initialBin = new URLSearchParams(location.search).get('bin');
  if (initialBin) {
    if (VALID_BIN.test(initialBin)) void selectBuilding({ bin: initialBin });
    else {
      root.querySelector('.records-bin').open = true;
      binStatus.textContent = 'The link contains an invalid NYC BIN. Search an address or enter a seven-digit BIN.';
    }
  }
  return { selectBuilding, destroy() { connection.clear(); search.destroy(); root.remove(); } };
}
