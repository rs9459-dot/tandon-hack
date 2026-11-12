import { rateBuilding, RATING_LEVELS } from './rating.js';
import { renderRating, renderNearby } from './rating-panel.js';
import { renderProblemFlags } from './problem-flags-panel.js';

// Keep external record text as textContent, never HTML.
export function createLivePanel({ container, onRetry = () => {}, ratingContainer = null, onRating = () => {} }) {
  if (!container) throw new TypeError('Live records need a container.');
  const doc = container.ownerDocument;
  const element = (tag, text, parent = container) => {
    const node = doc.createElement(tag); node.textContent = text; parent.append(node); return node;
  };
  const sourceLink = (url, parent) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' || !['data.cityofnewyork.us', 'geosearch.planninglabs.nyc'].includes(parsed.hostname)) return;
      const link = element('a', 'Official source ↗', parent);
      link.href = parsed.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
    } catch { /* An unavailable source URL is not an actionable link. */ }
  };
  function retry(label = 'Retry official records') {
    const button = element('button', label);
    button.type = 'button'; button.onclick = onRetry;
  }
  function render(state) {
    container.replaceChildren(); container.classList.add('live-records');
    const rating = rateBuilding({ bin: state?.identity?.bin, records: state?.records, adjacency: state?.adjacency });
    if (ratingContainer) renderRating(ratingContainer, rating, RATING_LEVELS);
    onRating(rating);
    if (!state || state.status === 'idle') return;
    if (!ratingContainer || ratingContainer.closest('[hidden]')) renderRating(element('div', ''), rating, RATING_LEVELS);
    element('h2', state.status === 'unverified' ? 'Address found' : 'Official building records');
    if (state.status === 'loading') {
      element('p', 'Matching this footprint to an official NYC building…').setAttribute('role', 'status'); return;
    }
    if (state.identity) {
      const hasBin = /^[1-5]\d{6}$/.test(String(state.identity.bin || ''));
      element('h3', state.identity.label || (hasBin ? `NYC building ${state.identity.bin}` : 'NYC address'));
      element('p', hasBin ? `BIN ${state.identity.bin}${state.identity.bbl ? ` · BBL ${state.identity.bbl}` : ''}` : 'Building BIN unavailable in this address result.');
      element('p', state.identity.modelMatched ? 'Matched to the selected model footprint.' : 'A matching model has not been confirmed.');
      if (/^[1-5]\d{6}$/.test(String(state.identity.bin))) {
        const link = element('a', 'Open building link');
        link.href = `/?view=records&bin=${encodeURIComponent(state.identity.bin)}`;
      }
    }
    if (state.message) element('p', state.message).setAttribute('role', 'status');
    if (state.status === 'error' || state.recordsError) retry();
    if (state.status === 'unmatched') element('p', 'No records have been attached to this model. Unknown does not mean safe.');
    if (state.loadingRecords) element('p', 'Automatically fetching DOB and NYC records for this BIN…').setAttribute('role', 'status');
    renderProblemFlags(container, state);
    if (state.identity?.bin) renderNearby(container, state.adjacency);
    if (!state.records) return;
    if (String(state.records.bin) !== String(state.identity?.bin)) {
      element('p', 'These records do not match the selected building. Retry to retrieve its records.'); retry(); return;
    }
    element('p', `Retrieved ${new Date(state.records.retrievedAt).toLocaleString('en-US', { timeZone: 'America/New_York' })} (New York time).`);
    element('p', 'Loaded automatically from NYC Open Data. Agency publication can lag events. Sources may overlap; their totals are not added together. These records are not a structural safety assessment.');
    retry('Refresh official records');
    let failed = false;
    const order = ['dob', 'dobNow', 'ecb', 'facade', 'complaints', 'hpd'];
    for (const section of [...(state.records.sections || [])].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))) {
      const group = element('section', '');
      element('h3', section.label, group);
      sourceLink(section.sourceUrl, group);
      if (section.status !== 'ok') { failed = true; element('p', section.error || 'This source is unavailable.', group); continue; }
      element('p', section.total === 0 ? 'No records returned by this source. This does not establish safety.' : `${section.total} records returned by this source.`, group);
      const counts = element('ul', '', group);
      for (const row of section.counts || []) element('li', `${row.status}${row.class ? ` · Class ${row.class}` : ''}: ${row.count}`, counts);
      if (section.records?.length) {
        const details = element('details', '', group);
        element('summary', `View ${section.records.length} recent records of ${section.total}`, details);
        const list = element('ol', '', details); list.className = 'record-list';
        for (const record of section.records) {
          const item = element('li', '', list);
          element('strong', `#${record.id} · ${record.date || 'Date unavailable'} · ${record.status}`, item);
          element('p', record.description, item);
          if (record.certificationStatus) element('p', `Certification: ${record.certificationStatus}`, item);
          if (record.currentStatus) element('p', `Current status: ${record.currentStatus}`, item);
          if (record.hearingStatus) element('p', `Hearing: ${record.hearingStatus}`, item);
        }
      }
    }
    if (failed) retry();
  }
  return { render };
}
