import { rateBuilding, RATING_LEVELS } from './rating.js';
import { renderRating, renderNearby } from './rating-panel.js';
import { renderProblemFlags } from './problem-flags-panel.js';
import { getBuildingRecordPage, RECORD_PAGE_LIMIT } from './nyc-api.js';
import { summarizeRecord } from './record-summary.js';
import './record-summary.css';
import { createBuildingReviewPanel } from './building-review-panel.js';

// Keep external record text as textContent, never HTML.
export function createLivePanel({ container, onRetry = () => {}, ratingContainer = null, summaryContainer = null, onRating = () => {}, loadRecords = getBuildingRecordPage, onLoadMore = null }) {
  if (!container) throw new TypeError('Live records need a container.');
  const doc = container.ownerDocument;
  // Keep manual paging in the connection so flags and record lists share the same rows.
  const openLists = new Set();
  const automaticReview = createBuildingReviewPanel({ loadPage: loadRecords, onRetry });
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
  function renderRecord(section, record, list) {
    const summary = summarizeRecord(section.key, record);
    const item = element('li', '', list); item.className = 'record-summary';
    element('strong', summary.issue, item).className = 'record-issue';
    if (summary.explanation) element('p', summary.explanation, item).className = 'record-explanation';
    element('p', summary.status, item).className = 'record-status';
    if (summary.severity) element('p', summary.severity, item).className = 'record-severity';
    for (const date of summary.dates) element('p', date, item).className = 'record-date';
    const original = element('details', '', item); original.className = 'record-original';
    element('summary', `Original city record · #${record.id}`, original);
    element('p', record.description, original);
    if (record.violationNumber) element('p', `Violation number: ${record.violationNumber}`, original);
    sourceLink(record.sourceUrl, original);
    element('p', `Published status: ${record.status}`, original);
    if (record.dispositionComments) element('p', `Disposition: ${record.dispositionComments}`, original);
    if (record.certificationStatus) element('p', `Certification: ${record.certificationStatus}`, original);
    if (record.currentStatus) element('p', `Current status: ${record.currentStatus}`, original);
    if (record.hearingStatus) element('p', `Hearing: ${record.hearingStatus}`, original);
  }
  function render(state) {
    automaticReview.setState(state);
    if (summaryContainer) {
      summaryContainer.replaceChildren(); summaryContainer.hidden = !state || state.status === 'idle';
      if (!summaryContainer.hidden && !summaryContainer.parentElement?.closest('[hidden]')) {
        const summary = doc.createElement('section'); summaryContainer.append(summary); automaticReview.mount(summary);
      }
    }
    const focusedPager = container.contains(doc.activeElement) ? doc.activeElement.dataset?.loadMore : null;
    container.replaceChildren(); container.classList.add('live-records');
    const rating = rateBuilding({ bin: state?.identity?.bin, records: state?.records, adjacency: state?.adjacency });
    if (ratingContainer) renderRating(ratingContainer, rating, RATING_LEVELS);
    onRating(rating);
    if (!state || state.status === 'idle') return;
    const embeddedRating = !ratingContainer || ratingContainer.closest('[hidden]');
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
    const externalSummaryVisible = summaryContainer && !summaryContainer.hidden && !summaryContainer.parentElement?.closest('[hidden]');
    if (!externalSummaryVisible && state.identity?.bin) automaticReview.mount(element('section', ''));
    if (embeddedRating) renderRating(element('div', ''), rating, RATING_LEVELS);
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
    element('h2', 'Issues and resolution history');
    element('p', 'Each record explains the reported issue and its published status. Dates describe agency records; closure or certification does not by itself verify that a condition was repaired.');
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
        const details = element('details', '', group), listKey = `${state.records.bin}:${section.key}`;
        const loaded = section.records.length, remaining = Math.max(0, section.total - loaded), paging = section.paging || {};
        details.open = openLists.has(listKey);
        details.addEventListener('toggle', () => { if (details.open) openLists.add(listKey); else openLists.delete(listKey); });
        const summary = element('summary', remaining ? `View ${loaded} most recent of ${section.total} records` : `View all ${loaded} records`, details);
        element('p', remaining
          ? `Showing the newest ${loaded} of ${section.total}, newest first. Problem flags read only these ${loaded} descriptions; status counts above cover all ${section.total}.`
          : `All ${loaded} records from this source are listed, newest first.`, details).className = 'record-coverage';
        const list = element('ol', '', details); list.className = 'record-list';
        for (const record of section.records) renderRecord(section, record, list);
        // Explicit, bounded paging: each press fetches one page of older records for this source and BIN only.
        const pagerStatus = element('p', paging.loading ? 'Loading older records…' : paging.error || (paging.added != null ? `Loaded ${paging.added} older record${paging.added === 1 ? '' : 's'}.` : ''), details);
        pagerStatus.setAttribute('role', 'status'); pagerStatus.className = paging.error ? 'record-page-error' : 'record-page-status';
        if (paging.shifted) element('p', `This source returned fewer records than its count of ${section.total}; it may have been updated since the count was taken. Refresh the official records for a complete listing.`, details);
        if (onLoadMore && remaining && !paging.exhausted) {
          const more = element('button', paging.loading ? 'Loading older records…' : paging.error ? 'Retry loading older records'
            : `Load ${Math.min(RECORD_PAGE_LIMIT, remaining)} older record${Math.min(RECORD_PAGE_LIMIT, remaining) === 1 ? '' : 's'}`, details);
          more.type = 'button'; more.dataset.loadMore = section.key;
          if (paging.loading) more.setAttribute('aria-disabled', 'true');   // stays focusable while its page loads
          more.onclick = () => { if (!paging.loading) { openLists.add(listKey); onLoadMore(section.key); } };
          if (focusedPager === section.key) more.focus();
        } else if (focusedPager === section.key) summary.focus();   // the pager is gone: everything is loaded
      }
    }
    if (failed) retry();
  }
  return { render };
}
