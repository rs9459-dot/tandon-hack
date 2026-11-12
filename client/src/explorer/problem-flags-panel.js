import { deriveProblemFlags } from './problem-flags.js';
import './problem-flags-panel.css';

const GROUPS = [
  ['review', 'Records needing review'],
  ['housing', 'Housing-condition context'],
  ['history', 'Historical and resolved records'],
  ['nearby', 'Nearby-work context'],
  ['stale', 'Older snapshots — refresh to check status'],
  ['unknown', 'Coverage and verification gaps'],
];
function groupFor(flag) {
  if (flag.category === 'data-gap') return 'unknown';
  if (flag.temporal === 'stale-snapshot') return 'stale';
  if (flag.category === 'historical' || flag.temporal === 'historical') return 'history';
  if (flag.category === 'nearby-work') return 'nearby';
  if (flag.category === 'housing-context') return 'housing';
  return 'review';
}
function retrievalTime(value) {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime())
    ? date.toLocaleString('en-US', { timeZone: 'America/New_York' }) + ' (New York time)' : null;
}

/** Rebuilt for each selection/request state; no prior building's flags survive a refresh. */
export function renderProblemFlags(container, state) {
  const doc = container.ownerDocument;
  const add = (tag, text, parent = container, className = '') => {
    const node = doc.createElement(tag); node.textContent = text;
    if (className) node.className = className;
    parent.append(node); return node;
  };
  const section = add('section', '', container, 'problem-flags');
  section.setAttribute('aria-label', 'Automatically flagged concerns');
  add('h3', 'Automatically flagged concerns', section);
  add('p', 'Checked when you open or refresh this building. No background monitoring or outbound alerts are connected.', section, 'problem-flags-intro');
  if (!/^[1-5]\d{6}$/.test(String(state?.identity?.bin || ''))) {
    add('p', 'A verified building ID is needed before records can be checked.', section).setAttribute('role', 'status');
    return;
  }
  if (state.loadingRecords) {
    section.setAttribute('aria-busy', 'true');
    add('p', 'Checking this building’s records for review flags…', section).setAttribute('role', 'status');
    return;
  }
  if (state.recordsError && !state.records) {
    add('p', 'The records check could not complete. Retry official records to check for concerns; unavailable records do not establish safety.', section).setAttribute('role', 'status');
    return;
  }
  const result = deriveProblemFlags({ bin: state.identity.bin, records: state.records, adjacency: state.adjacency });
  if (result.summary) {
    add('p', `${result.summary} These are grouped prompts, not a count of distinct incidents.`, section, 'problem-flags-summary');
  }
  const flags = Array.isArray(result.flags) ? result.flags : [];
  for (const [key, title] of GROUPS) {
    const groupFlags = flags.filter(flag => groupFor(flag) === key);
    if (!groupFlags.length) continue;
    const group = add('div', '', section, 'problem-flags-group'); group.dataset.group = key;
    add('h4', title, group);
    if (groupFlags.length > 20) add('p', `Showing 20 of ${groupFlags.length} items in this group to keep the view lightweight. Review the linked sources for the full records.`, group, 'problem-flag-meta');
    for (const flag of groupFlags.slice(0, 20)) {
      const item = add('article', '', group, 'problem-flag');
      item.dataset.category = flag.category; item.dataset.temporal = flag.temporal;
      add('strong', flag.title, item, 'problem-flag-title');
      add('p', flag.detail, item, 'problem-flag-detail');
      if (flag.status) add('p', `Source status: ${flag.status}`, item, 'problem-flag-meta');
      if (flag.date) add('p', `Record date: ${flag.date}`, item, 'problem-flag-meta');
      if (flag.recordIds?.length) add('p', `Record IDs: ${flag.recordIds.join(', ')}`, item, 'problem-flag-meta');
      if (flag.excerpts?.length) {
        const excerpts = add('details', '', item);
        add('summary', 'Read the matched descriptions', excerpts);
        for (const excerpt of flag.excerpts) {
          add('p', `#${excerpt.id}${excerpt.date ? ` · ${excerpt.date}` : ' · Record date unavailable'}`, excerpts, 'problem-flag-meta');
          add('blockquote', excerpt.text, excerpts);
        }
      }
      const retrieved = retrievalTime(flag.retrievedAt);
      if (retrieved) add('p', `Retrieved ${retrieved}`, item, 'problem-flag-meta');
      if (flag.sourceUrl) {
        try {
          const url = new URL(flag.sourceUrl);
          const official = url.hostname === 'data.cityofnewyork.us';
          if (url.protocol === 'https:' && (official || flag.category === 'historical')) {
            const link = add('a', official ? 'Review official source ↗' : 'Review historical source ↗', item);
            link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
          }
        } catch { /* A missing or invalid source must never become a fabricated link. */ }
      }
    }
  }
  if (!flags.length) add('p', 'No review flags were produced from the available records. This does not establish safety.', section);
  if (result.caveats?.length) {
    const details = add('details', '', section, 'problem-flags-limitations');
    add('summary', 'What this check covers', details);
    const list = add('ul', '', details);
    for (const caveat of result.caveats) add('li', caveat, list);
  }
  add('p', 'These flags identify records to review. They do not confirm a structural hazard or predict a collapse.', section, 'problem-flags-intro');
}
