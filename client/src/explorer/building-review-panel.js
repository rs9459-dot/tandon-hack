import { reviewBuildingRecords } from './building-review.js';
import './building-review-panel.css';

// Keep the scan alive across address-label/nearby-work updates. A new selection
// or refreshed source snapshot owns a new request, so old pages cannot leak in.
export function createBuildingReviewPanel({ review = reviewBuildingRecords, loadPage, onRetry = () => {} } = {}) {
  let records = null, bin = null, controller = null, target = null, snapshot = null;
  let generation = 0, loading = false, failed = false;

  function cancel() { controller?.abort(); controller = null; generation++; }
  function paint() {
    if (!target) return;
    renderBuildingReview(target, snapshot, { bin, loading, failed, onRetry });
  }
  function setState(state) {
    target = null;
    const nextBin = /^[1-5]\d{6}$/.test(String(state?.identity?.bin || '')) ? String(state.identity.bin) : null;
    const nextRecords = nextBin && String(state?.records?.bin) === nextBin ? state.records : null;
    loading = !!nextBin && !!state.loadingRecords;
    failed = !!nextBin && !!state.recordsError;
    // Manual paging clones the records object to update flags and the full list.
    // Its retrieval timestamp still identifies the original source snapshot;
    // preserve the independent automatic scan. Selection/refresh clears records
    // before loading a snapshot, even if the clock yields the same timestamp.
    const sameSnapshot = nextRecords && records && nextRecords.retrievedAt && nextRecords.retrievedAt === records.retrievedAt;
    if (nextBin === bin && (nextRecords === records || sameSnapshot)) return;
    cancel(); bin = nextBin; records = nextRecords; snapshot = null;
    if (!records) return;
    const request = controller = new AbortController(), version = generation;
    const current = () => version === generation && !request.signal.aborted;
    const publish = value => {
      if (!current() || String(value?.bin) !== bin) return;
      snapshot = value; paint();
    };
    loading = true;
    Promise.resolve().then(() => {
      if (!current()) return null;
      return review(records, { signal: request.signal, onProgress: publish, ...(loadPage ? { loadPage } : {}) });
    }).then(result => {
      if (!current()) return;
      loading = false; publish(result);
    }).catch(error => {
      if (!current()) return;
      loading = false; failed = true;
      snapshot = { bin, status: 'partial', headline: 'The automatic review could not finish.', summary: 'The available city records remain below. Retry to check the remaining records.', sections: [], limitations: [error?.message || 'The record service could not be reached.'] };
      paint();
    });
  }
  function mount(container) { target = container; paint(); }
  function dispose() { cancel(); records = null; bin = null; target = null; snapshot = null; }
  return { setState, mount, dispose };
}

export function renderBuildingReview(container, snapshot, { bin, loading = false, failed = false, onRetry = () => {} } = {}) {
  const doc = container.ownerDocument;
  const add = (tag, text, parent = container, className) => {
    const node = doc.createElement(tag); node.textContent = text; if (className) node.className = className; parent.append(node); return node;
  };
  const expanded = new Set([...container.querySelectorAll('details[data-review-detail][open]')].map(node => node.dataset.reviewDetail));
  container.replaceChildren(); container.className = 'building-review';
  container.setAttribute('aria-label', 'Automatic building summary');
  const status = snapshot?.status === 'reviewing' ? 'loading' : snapshot?.status || (failed ? 'error' : 'loading');
  container.dataset.status = status; container.dataset.bin = String(bin || snapshot?.bin || '');
  container.setAttribute('aria-busy', String(status === 'loading'));
  add('h2', 'Building summary');
  add('p', 'Automatic review of official city records', container, 'building-review-eyebrow');
  const progress = add('p', '', container, 'building-review-progress');
  progress.setAttribute('role', 'status'); progress.setAttribute('aria-live', 'polite');
  if (!snapshot) {
    progress.textContent = failed ? 'Official records could not be loaded.' : loading ? 'Fetching records and preparing your summary…' : 'Waiting for official records…';
    if (failed) retry();
    return;
  }
  const sections = snapshot.sections || [];
  const reviewed = sections.reduce((total, source) => total + (Number(source.reviewed) || 0), 0);
  progress.textContent = status === 'loading'
    ? `Reviewing records automatically… ${reviewed.toLocaleString()} source rows read.`
    : status === 'complete'
      ? `Review complete · ${reviewed.toLocaleString()} source rows read.`
      : `Partial review · ${reviewed.toLocaleString()} source rows read. Coverage is incomplete; see source details.`;
  add('h3', snapshot.headline || 'What the records say', container, 'building-review-headline');
  for (const paragraph of snapshot.paragraphs?.length ? snapshot.paragraphs : [snapshot.summary || '']) {
    add('p', paragraph, container, 'building-review-narrative');
  }
  const sources = add('details', '', container, 'building-review-sources'); sources.dataset.reviewDetail = 'sources'; sources.open = expanded.has('sources');
  add('summary', 'Source-by-source review', sources);
  for (const source of sections) {
    const group = add('section', '', sources, 'building-review-source'); group.dataset.source = source.key; group.dataset.status = source.status;
    add('h4', source.label, group);
    add('p', source.summary || (source.status === 'error' ? 'This source is unavailable.' : 'Reviewing the published records…'), group, 'building-review-source-summary');
    add('p', `${Number(source.reviewed || 0).toLocaleString()} of ${source.total == null ? 'unknown' : Number(source.total).toLocaleString()} source records reviewed${source.complete ? '' : ' · incomplete'}`, group, 'building-review-coverage');
    if (source.themes?.length) {
      const list = add('ul', '', group, 'building-review-themes');
      for (const theme of source.themes.slice(0, 6)) {
        const item = add('li', '', list);
        add('strong', theme.label, item);
        const states = [];
        if (theme.active) states.push(`${theme.active} active/open`);
        if (theme.resolved) states.push(`${theme.resolved} resolved/closed`);
        if (theme.unknown) states.push(`${theme.unknown} status unclear`);
        if (states.length) add('span', ` — ${states.join(' · ')}`, item);
        if (theme.examples?.length) {
          const examples = add('details', '', item); examples.dataset.reviewDetail = `${source.key}:${theme.key}`; examples.open = expanded.has(examples.dataset.reviewDetail);
          add('summary', 'Supporting records', examples);
          for (const example of theme.examples) {
            add('p', `#${example.id}: ${example.issue || 'Issue not described.'}`, examples);
            if (example.explanation) add('p', example.explanation, examples);
            if (example.publishedStatus || example.status) add('p', `Published status: ${example.publishedStatus || example.status}`, examples);
            for (const date of example.dates || []) add('p', date, examples);
            sourceLink(example.sourceUrl, examples, 'Read official record ↗');
          }
        }
      }
      if (source.themes.length > 6) add('p', `${source.themes.length - 6} additional issue groups are included in this review. The official source contains the full records.`, group, 'building-review-coverage');
    }
    for (const limitation of source.limitations || []) add('p', limitation, group, 'building-review-limitation');
    sourceLink(source.sourceUrl, group);
  }
  if (snapshot.retrievedAt) {
    const timestamp = new Date(snapshot.retrievedAt);
    if (Number.isFinite(timestamp.getTime())) add('p', `Source snapshot: ${timestamp.toLocaleString('en-US', { timeZone: 'America/New_York' })} (New York time).`, container, 'building-review-coverage');
  }
  add('p', 'Source rows may overlap and are not a total of distinct incidents. “Resolved” or “closed” describes the agency record, not confirmation that a building is safe.', container, 'building-review-limitation');
  if (snapshot.limitations?.length) {
    const details = add('details', '', container, 'building-review-limitations'); details.dataset.reviewDetail = 'limits'; details.open = expanded.has('limits');
    add('summary', 'Review coverage and limits', details);
    const list = add('ul', '', details);
    for (const limitation of snapshot.limitations) add('li', limitation, list);
  }
  if (status === 'partial' || status === 'error') retry();
  function retry() {
    const button = add('button', 'Retry automatic review'); button.type = 'button'; button.onclick = onRetry;
  }
  function sourceLink(value, parent, label = 'Read official source ↗') {
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.hostname !== 'data.cityofnewyork.us') return;
      const link = add('a', label, parent); link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
    } catch { /* Missing or untrusted URLs are not actionable. */ }
  }
}
