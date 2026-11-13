import { reviewBuildingRecords } from './building-review.js';
import { renderRecordCard } from './record-card.js';
import { sourceCoverage } from './record-card-data.js';
import './building-review-panel.css';

async function fetchGptSummary(bin, { signal } = {}) {
  const response = await fetch('/api/building-summary', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bin }), signal });
  let result;
  try { result = await response.json(); } catch { throw new Error('The GPT summary service is unavailable.'); }
  if (!response.ok) {
    const error = new Error(result?.error?.message || 'The GPT summary could not be generated.');
    error.code = result?.error?.code; throw error;
  }
  if (String(result?.bin) !== bin || result?.generation?.provider !== 'openai' || !['complete', 'partial'].includes(result.status)
    || typeof result.headline !== 'string' || !Array.isArray(result.paragraphs) || result.paragraphs.some(text => typeof text !== 'string') || !Array.isArray(result.sections)) {
    throw new Error('The GPT response could not be verified for this building.');
  }
  return result;
}

// Keep the scan alive across address-label/nearby-work updates. A new selection
// or refreshed source snapshot owns a new request, so old pages cannot leak in.
export function createBuildingReviewPanel({ review = reviewBuildingRecords, loadPage, onRetry = () => {}, requestSummary = fetchGptSummary } = {}) {
  let records = null, bin = null, controller = null, target = null, snapshot = null;
  let generation = 0, loading = false, failed = false;
  let address = null;
  let gptBin = null, gptController = null, gptGeneration = 0;
  let gpt = { status: 'idle', snapshot: null };
  function setGptBuilding(nextBin) {
    if (nextBin === gptBin) return;
    gptController?.abort(); gptGeneration++; gptBin = nextBin;
    gpt = { status: 'idle', snapshot: null };
    if (!nextBin || !requestSummary) return;
    const request = gptController = new AbortController(), version = gptGeneration;
    gpt = { status: 'loading', snapshot: null };
    Promise.resolve().then(() => request.signal.aborted ? null : requestSummary(nextBin, { signal: request.signal })).then(result => {
      if (request.signal.aborted || version !== gptGeneration || String(result?.bin) !== gptBin) return;
      gpt = { status: 'complete', snapshot: result }; paint();
    }).catch(error => {
      if (request.signal.aborted || version !== gptGeneration) return;
      gpt = { status: error?.code === 'NOT_CONFIGURED' ? 'unavailable' : 'error', snapshot: null }; paint();
    });
  }

  function cancel() { controller?.abort(); controller = null; generation++; }
  function paint() {
    if (!target) return;
    renderBuildingReview(target, gpt.snapshot || snapshot, { bin, address, loading, failed, onRetry, gpt });
  }
  function setState(state) {
    target = null;
    const nextBin = /^[1-5]\d{6}$/.test(String(state?.identity?.bin || '')) ? String(state.identity.bin) : null;
    address = state?.identity?.label || null;
    setGptBuilding(nextBin);
    const nextRecords = nextBin && String(state?.records?.bin) === nextBin ? state.records : null;
    loading = state?.status === 'loading' || !!nextBin && !!state.loadingRecords;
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
  function dispose() { cancel(); setGptBuilding(null); records = null; bin = null; target = null; snapshot = null; }
  return { setState, mount, dispose };
}

export function renderBuildingReview(container, snapshot, { bin, address, loading = false, failed = false, onRetry = () => {}, gpt = { status: 'idle', snapshot: null } } = {}) {
  const doc = container.ownerDocument;
  const add = (tag, text, parent = container, className) => {
    const node = doc.createElement(tag); node.textContent = text; if (className) node.className = className; parent.append(node); return node;
  };
  const expanded = new Set([...container.querySelectorAll('details[data-review-detail][open]')].map(node => node.dataset.reviewDetail));
  const sourcesWereOpen = container.querySelector('.building-review-sources')?.open ?? false;
  const focusKey = container.contains(doc.activeElement) ? doc.activeElement.dataset.reviewFocus : null;
  container.replaceChildren(); container.className = 'building-review';
  container.setAttribute('aria-label', 'Automatic building summary');
  const status = snapshot?.status === 'reviewing' ? 'loading' : snapshot?.status || (failed ? 'error' : 'loading');
  container.dataset.mode = gpt.snapshot ? 'gpt' : 'local'; container.dataset.gptStatus = gpt.status;
  container.dataset.status = status; container.dataset.bin = String(bin || snapshot?.bin || '');
  container.setAttribute('aria-busy', String(status === 'loading'));
  add('h2', 'Summary');
  add('p', 'Based on city records', container, 'building-review-eyebrow');
  if (gpt.status === 'loading') add('p', 'Reading official records and preparing a GPT summary…', container, 'building-gpt-status').setAttribute('role', 'status');
  else if (['unavailable', 'error'].includes(gpt.status)) add('p', 'GPT summary is unavailable. Showing the local record summary.', container, 'building-gpt-status');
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
  const activeTopics = [...new Set(sections.flatMap(source => (source.themes || []).filter(theme => theme.active).map(theme => theme.label.toLowerCase())))];
  const pastTopics = [...new Set(sections.flatMap(source => (source.themes || []).filter(theme => theme.resolved).map(theme => theme.label.toLowerCase())))];
  const paragraphs = snapshot.paragraphs?.length ? snapshot.paragraphs : [snapshot.summary || ''];
  const longSummary = !gpt.snapshot && paragraphs.join(' ').split(/\s+/).length > 120;
  const brief = activeTopics.length
    ? `Open records concern ${activeTopics.slice(0, 3).join(', ')}${activeTopics.length > 3 ? ' and other issues' : ''}.`
    : pastTopics.length ? 'The records read so far show closed or resolved issues.' : 'No issues have been identified in the records read so far.';
  if (longSummary) {
    add('p', brief, container, 'building-review-narrative');
    if (pastTopics.length) add('p', `Past records include ${pastTopics.slice(0, 2).join(' and ')}. See the violation list for dates and outcomes.`, container, 'building-review-narrative');
  } else for (const paragraph of paragraphs) {
    const line = add('p', '', container, 'building-review-narrative');
    const labeled = paragraph.match(/^(What[’']s wrong|Still open|Resolved):\s*([\s\S]*)$/i);
    if (labeled) { add('strong', `${labeled[1]}: `, line); line.append(doc.createTextNode(labeled[2])); }
    else line.textContent = paragraph;
  }
  add('p', `Records are not a safety inspection.${status === 'complete' ? '' : ' Some records have not been checked yet.'}`, container, 'building-review-limitation');
  if (longSummary) {
    const full = add('details', '', container); full.dataset.reviewDetail = 'full-summary';
    add('summary', 'Read full summary', full);
    for (const paragraph of paragraphs) add('p', paragraph, full);
  }
  const sources = add('details', '', container, 'building-review-sources'); sources.dataset.reviewDetail = 'sources'; sources.open = sourcesWereOpen;
  add('summary', 'Sources and review details', sources);
  for (const source of sections) {
    const group = add('section', '', sources, 'building-review-source'); group.dataset.source = source.key; group.dataset.status = source.status;
    const sourceNames = { dob: 'Building violations · older records', dobNow: 'Building safety records', ecb: 'Building summonses', complaints: 'Reported complaints', hpd: 'Housing conditions' };
    add('h4', sourceNames[source.key] || source.label, group);
    add('p', source.label, group, 'building-review-source-name');
    const coverage = sourceCoverage(source), notice = add('div', '', group, 'building-review-coverage-box');
    add('strong', coverage.label, notice);
    add('p', coverage.detail, notice, 'building-review-coverage');
    if (coverage.max) {
      const meter = add('progress', '', notice); meter.max = coverage.max; meter.value = coverage.value;
      meter.setAttribute('aria-label', `Records read from ${source.label}`);
    }
    if (!source.themes?.length) add('p', source.summary || (source.status === 'error' ? 'This source is unavailable.' : 'Reviewing the published records…'), group, 'building-review-source-summary');
    if (source.themes?.length) {
      const list = add('ul', '', group, 'building-review-themes');
      for (const theme of source.themes.slice(0, 6)) {
        const item = add('li', '', list, 'building-review-theme');
        add('strong', theme.label, item);
        const states = [];
        if (theme.active) states.push(`${theme.active} active/open`);
        if (theme.resolved) states.push(`${theme.resolved} resolved/closed`);
        if (theme.unknown) states.push(`${theme.unknown} status unclear`);
        if (states.length) add('span', ` — ${states.join(' · ')}`, item);
        if (theme.examples?.length) {
          for (const [index, example] of theme.examples.entries()) {
            let parent = item;
            if (index) {
              parent = add('details', '', item, 'building-review-more'); parent.dataset.reviewDetail = `${source.key}:${theme.key}:${example.id}`;
              add('summary', `Another record: ${example.issue || example.id}`, parent);
            }
            renderRecordCard(add('article', '', parent), example, { bin, address, sourceKey: source.key });
          }
          if (theme.count > theme.examples.length) add('p', `Showing ${theme.examples.length} example${theme.examples.length === 1 ? '' : 's'} from ${theme.count} records about this issue. The full record list is below.`, item, 'building-review-coverage');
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
  // Progress updates must preserve keyboard position and expanded evidence.
  for (const detail of container.querySelectorAll('details[data-review-detail]')) {
    if (expanded.has(detail.dataset.reviewDetail)) detail.open = true;
    const toggle = detail.querySelector('summary');
    if (toggle) toggle.dataset.reviewFocus = detail.dataset.reviewDetail;
  }
  for (const link of container.querySelectorAll('.record-card-link')) link.dataset.reviewFocus = `link:${link.href}`;
  if (focusKey) [...container.querySelectorAll('[data-review-focus]')].find(node => node.dataset.reviewFocus === focusKey)?.focus({ preventScroll: true });
  function retry() {
    const button = add('button', 'Retry automatic review'); button.type = 'button'; button.onclick = onRetry; button.dataset.reviewFocus = 'retry';
  }
  function sourceLink(value, parent, label = 'Read official source ↗') {
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.hostname !== 'data.cityofnewyork.us') return;
      const link = add('a', label, parent); link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
    } catch { /* Missing or untrusted URLs are not actionable. */ }
  }
}
