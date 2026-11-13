import { getBuildingRecordPage, publishedStatusState, validateBin } from './nyc-api.js';
import { summarizeRecord } from './record-summary.js';

// This review reads published narratives. It neither fetches documents linked
// from them nor infers that an active record establishes a physical hazard.
const SOURCE_KEYS = ['dob', 'dobNow', 'ecb', 'complaints', 'hpd'];
const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const copyCounts = value => ({ active: value?.active ?? 0, resolved: value?.resolved ?? 0, unknown: value?.unknown ?? 0 });
const abortError = () => Object.assign(new Error('Building review canceled.'), { name: 'AbortError', code: 'ABORTED' });
const checkAbort = signal => { if (signal?.aborted) throw abortError(); };

// Labels describe subject matter, not a conclusion about the condition. Keep
// paperwork separate from equipment conditions and retain the full example so
// negations such as "no structural damage observed" remain visible.
function themeFor(key, record, issue) {
  const text = `${issue} ${clean(record.violationType)} ${clean(record.deviceType)}`;
  if (key === 'complaints') return { key: `complaint-${clean(record.complaintCategory) || 'unknown'}`, label: 'Complaint records', priority: 1 };
  if (/benchmark|energy (?:use|efficiency|grade)|\beer\b|28-308\.4|28-309\./i.test(text)) return { key: 'energy', label: 'Energy reporting and compliance', priority: 1 };
  const filing = /fil(?:e|ed|ing)|paperwork|submit|report|affirmation/i.test(text);
  if (/elevator|\blift\b/i.test(text)) return { key: filing ? 'elevator-filing' : 'elevator', label: filing ? 'Elevator inspection paperwork' : 'Elevator records', priority: filing ? 1 : 3 };
  if (/boiler/i.test(text)) return { key: filing ? 'boiler-filing' : 'boiler', label: filing ? 'Boiler inspection paperwork' : 'Boiler records', priority: filing ? 1 : 3 };
  if (/stop[- ]work|vacate|demolition|excavat|shor(?:e|ing)|underpinn/i.test(text)) return { key: 'work-orders', label: 'Construction and order-related records', priority: 5 };
  if (/structur|collapse|crack|load[- ]bearing|foundation/i.test(text)) return { key: 'structure', label: 'Records mentioning structural conditions', priority: 5 };
  if (/fa[çc]ade|exterior wall|parapet|masonry|brickwork/i.test(text)) return { key: 'exterior', label: 'Exterior wall and façade records', priority: 4 };
  if (/fire|sprinkler|smoke detect|carbon monoxide|self.closing|egress|exit/i.test(text)) return { key: 'fire', label: filing ? 'Fire protection reporting and records' : 'Fire protection and exit records', priority: 4 };
  if (/leak|water|plaster|ceiling|mold/i.test(text)) return { key: 'water', label: 'Water and interior maintenance records', priority: 2 };
  if (/roach|mice|rats|bedbug|infestation|heat|hot water/i.test(text)) return { key: 'housing', label: 'Housing maintenance records', priority: 1 };
  if (filing) return { key: 'filing', label: 'Filing and reporting records', priority: 1 };
  return { key: 'other', label: 'Other published conditions', priority: 1 };
}

function recordState(key, record) {
  // Derive from the source field again rather than trusting inferred correction,
  // hearing, certification, payment, or a caller-supplied statusState.
  return publishedStatusState(key, record.status);
}

function ingest(source, rows, bin) {
  if (!Array.isArray(rows)) throw new Error('The city returned an unreadable record page.');
  if (rows.some(record => !record || String(record.bin) !== bin || !clean(record.id))) throw new Error('A record could not be matched to this building.');
  for (const record of rows) {
    const id = String(record.id);
    if (source.seen.has(id)) { source.duplicate = true; continue; }
    source.seen.add(id);
    const statusState = recordState(source.key, record);
    const summary = summarizeRecord(source.key, { ...record, statusState });
    const definition = themeFor(source.key, record, summary.issue);
    let theme = source.themes.get(definition.key);
    if (!theme) {
      theme = { ...definition, count: 0, active: 0, resolved: 0, unknown: 0, examples: [], activeExamples: [], resolvedExamples: [], unknownExamples: [] };
      source.themes.set(definition.key, theme);
    }
    // A published Class 1 record deserves review before routine filing records;
    // this ordering is not a new hazard classification or rating rule.
    if (source.key === 'ecb' && statusState === 'active' && /^(?:CLASS\s*)?1(?:\b|$)/i.test(clean(record.class))) theme.priority = Math.max(theme.priority, 6);
    theme.count++; theme[statusState]++; source.reviewedStatusSummary[statusState]++;
    const example = { id, issue: summary.issue, explanation: summary.explanation || null, location: summary.location, originalDescription: record.description, status: summary.status, statusState, publishedStatus: clean(record.status), classification: clean(record.class) || null, severity: summary.severity, date: record.date || null, dates: summary.dates, sourceUrl: record.sourceUrl || source.sourceUrl };
    const examples = theme[`${statusState}Examples`];
    if (examples.length < 3) examples.push(example);
    // Keep active/unknown examples before history so a recent resolved record
    // cannot obscure an older active finding within the same subject.
    theme.examples = [...theme.activeExamples, ...theme.unknownExamples, ...theme.resolvedExamples].slice(0, 3);
  }
}

function finishSource(source) {
  const notices = source.limitations;
  if (source.seen.size !== source.total) notices.push('The number of unique records reviewed differs from the published total. Records may have changed during the review; refresh to check again.');
  if (source.duplicate) notices.push('Repeated record IDs appeared across pages. The review cannot confirm that every record was read.');
  if (source.statusSummary && ['active', 'resolved', 'unknown'].some(key => source.statusSummary[key] !== source.reviewedStatusSummary[key])) notices.push('Reviewed statuses differ from the source totals retrieved at the start. City records may have changed during the review.');
  source.status = notices.length ? 'partial' : 'complete';
}

function sourceSnapshot(source) {
  const themes = [...source.themes.values()].sort((a, b) => Boolean(b.active) - Boolean(a.active) || b.priority - a.priority || b.count - a.count || a.label.localeCompare(b.label)).map(theme => ({ ...theme, examples: [...theme.examples], activeExamples: [...theme.activeExamples], resolvedExamples: [...theme.resolvedExamples], unknownExamples: [...theme.unknownExamples] }));
  const lead = themes.find(theme => theme.active > 0) || themes[0];
  const example = lead?.examples[0];
  let summary = source.status === 'error' ? 'This source could not be reviewed.' : source.total === 0 ? 'This source returned no records. This is not a finding that the building is safe.' : example ? `${example.issue} ${example.status}` : 'No readable record descriptions have been reviewed yet.';
  if (lead && example) summary += ` This subject appears in ${lead.count} of the ${source.seen.size} records reviewed from this source.`;
  return { key: source.key, label: source.label, sourceUrl: source.sourceUrl, total: source.total, reviewed: source.seen.size, status: source.status, complete: source.status === 'complete', summary, statusSummary: source.statusSummary ? copyCounts(source.statusSummary) : null, reviewedStatusSummary: copyCounts(source.reviewedStatusSummary), themes, limitations: [...new Set(source.limitations)] };
}

function digestSource(source, state) {
  const counts = source.statusSummary;
  const population = counts ? `${source.label} reports` : `${source.label}: among ${source.reviewed} records reviewed, there are`;
  const statusCounts = counts || source.reviewedStatusSummary;
  const countText = `${population} ${statusCounts.active} active/open and ${statusCounts.resolved} resolved/closed records${statusCounts.unknown ? `, plus ${statusCounts.unknown} with unconfirmed status` : ''}.`;
  const themes = source.themes.filter(theme => theme[state] > 0).slice(0, 2);
  const example = themes[0]?.[`${state}Examples`][0];
  const topicText = themes.length ? ` Reviewed ${state === 'active' ? 'active' : 'historical'} records cover ${themes.map(theme => theme.label.toLowerCase()).join(' and ')}.` : '';
  const issue = example?.issue;
  const exampleText = issue ? ` For example: ${issue.length > 240 ? `${issue.slice(0, 240)}…` : issue} ${example.status}` : '';
  return countText + topicText + exampleText;
}

function snapshotFor(records, sources, reviewing, extraLimitations) {
  const sections = sources.map(sourceSnapshot).sort((a, b) => SOURCE_KEYS.indexOf(a.key) - SOURCE_KEYS.indexOf(b.key));
  const complete = sections.length > 0 && sections.every(source => source.complete) && !extraLimitations.length;
  const status = reviewing ? 'reviewing' : complete ? 'complete' : 'partial';
  const activeSources = sections.filter(source => source.themes.some(theme => theme.active)).sort((a, b) => b.themes.find(theme => theme.active).priority - a.themes.find(theme => theme.active).priority);
  const resolvedSources = sections.filter(source => source.themes.some(theme => theme.resolved));
  const take = (sources, state) => sources.slice(0, 3).map(source => digestSource(source, state));
  const narrative = [...take(activeSources, 'active'), ...take(resolvedSources.filter(source => !activeSources.includes(source)), 'resolved')].slice(0, 3);
  let summary = narrative.length ? narrative.join(' ') : sections.some(source => source.reviewed > 0) ? 'The reviewed records do not provide a recognized active or resolved status. Review the original city text.' : reviewing ? 'Reading the available city records and their published statuses.' : complete ? 'The connected sources returned no records for this building. That does not establish safety.' : 'The review could not establish a complete record history. Check the source coverage below.';
  const paragraphs = narrative.length ? [...narrative] : [summary];
  if (narrative.length && !complete) {
    const incomplete = 'These subjects reflect only the records read so far; the review is incomplete.';
    summary += ` ${incomplete}`; paragraphs.push(incomplete);
  }
  return {
    bin: records.bin, retrievedAt: records.retrievedAt, status,
    headline: reviewing ? 'Reviewing this building’s records…' : complete ? 'City record review complete' : 'City record review is incomplete',
    summary, paragraphs, sections,
    limitations: [
      'Summaries describe published records, not a structural assessment. Closed or resolved does not by itself verify a physical repair.',
      'Sources can overlap. Subject counts refer to records read from each source, not distinct incidents or combined building totals.',
      'Agency data can lag events. Pages are read over time and are not an atomic snapshot.',
      ...extraLimitations,
    ],
  };
}

// Race with cancellation even when a test adapter or intermediary does not
// honor AbortSignal. The underlying real NYC request also receives the signal.
async function cancellable(promise, signal) {
  if (!signal) return promise;
  checkAbort(signal);
  let abort;
  const canceled = new Promise((_, reject) => { abort = () => reject(abortError()); signal.addEventListener('abort', abort, { once: true }); });
  try { return await Promise.race([promise, canceled]); }
  finally { signal.removeEventListener('abort', abort); }
}

/**
 * Read every available bounded page, streaming grounded summaries as it goes.
 * Two sources run concurrently by default. At most 250 additional 20-row pages
 * per source are read automatically; reaching that bound is explicitly partial.
 */
export async function reviewBuildingRecords(records, { signal, onProgress = () => {}, loadPage = getBuildingRecordPage, maxPagesPerSource = 250, concurrency = 2 } = {}) {
  checkAbort(signal);
  const bin = validateBin(records?.bin);
  if (!Array.isArray(records.sections) || !Number.isSafeInteger(maxPagesPerSource) || maxPagesPerSource < 0 || maxPagesPerSource > 250 || !Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 2) throw new TypeError('Use valid records and bounded review options.');
  const missing = SOURCE_KEYS.filter(key => !records.sections.some(source => source.key === key));
  const extraLimitations = missing.length ? [`These sources were not supplied for review: ${missing.join(', ')}.`] : [];
  const sources = records.sections.map(section => {
    const source = { key: section.key, label: section.label || section.key, sourceUrl: section.sourceUrl, total: section.total, status: 'reviewing', statusSummary: section.statusSummary ? copyCounts(section.statusSummary) : null, reviewedStatusSummary: copyCounts(), seen: new Set(), themes: new Map(), limitations: [], duplicate: false, offset: 0 };
    if (section.status !== 'ok' || !Number.isSafeInteger(section.total) || section.total < 0) {
      source.status = 'error'; source.total = null; source.limitations.push(section.error || 'This source is unavailable. Its record count is unknown.'); return source;
    }
    if (!SOURCE_KEYS.includes(section.key)) { source.status = 'error'; source.limitations.push('This record source does not support automatic review.'); return source; }
    try {
      ingest(source, section.records || [], bin);
      source.offset = (section.records || []).length;
      if (source.seen.size >= source.total) finishSource(source);
    } catch (error) { source.status = 'error'; source.limitations.push(error.message); }
    return source;
  });
  const emit = reviewing => { checkAbort(signal); const snapshot = snapshotFor({ ...records, bin }, sources, reviewing, extraLimitations); onProgress(snapshot); return snapshot; };
  const queue = sources.filter(source => source.status === 'reviewing');
  emit(queue.length > 0);
  let cursor = 0;
  async function worker() {
    while (cursor < queue.length) {
      checkAbort(signal);
      const source = queue[cursor++];
      let pages = 0;
      try {
        while (source.seen.size < source.total && pages < maxPagesPerSource) {
          checkAbort(signal);
          const rows = await cancellable(Promise.resolve().then(() => loadPage(bin, source.key, { offset: source.offset, signal })), signal);
          checkAbort(signal);
          const before = source.seen.size;
          ingest(source, rows, bin); pages++; source.offset += rows.length;
          if (rows.length === 0 || source.seen.size === before) {
            source.limitations.push('No additional unique records were returned before the published total was reached.'); break;
          }
          if (source.seen.size >= source.total) break;
          emit(true);
        }
        if (source.seen.size < source.total && pages >= maxPagesPerSource) source.limitations.push(`Automatic review stopped at its ${maxPagesPerSource}-page limit for this source. Additional records have not been summarized.`);
        finishSource(source);
      } catch (error) {
        if (signal?.aborted || error?.name === 'AbortError' || error?.code === 'ABORTED') throw abortError();
        source.status = 'partial'; source.limitations.push(error?.message || 'An older record page could not be loaded.');
      }
      emit(cursor < queue.length || sources.some(source => source.status === 'reviewing'));
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
  return emit(false);
}
