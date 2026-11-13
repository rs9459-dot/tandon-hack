// Pure row logic for the signal board, kept free of DOM and renderer imports so it can be tested in Node.
/** Letter, colour and wording for each kind of signal, in display order. */
export const SIGNAL_KINDS = [
  { key: 'structural', letter: 'S', tone: 'red', group: 'review', where: 'Your building' },
  { key: 'agency', letter: 'A', tone: 'orange', group: 'review', where: 'Your building' },
  { key: 'collapse', letter: 'C', tone: 'red', group: 'history', where: 'Your building · documented history' },
  { key: 'nearby', letter: 'N', tone: 'yellow', group: 'nearby', where: 'Within 100 m' },
  { key: 'housing', letter: 'H', tone: 'blue', group: 'housing', where: 'Your building · housing conditions' },
  { key: 'gaps', letter: '?', tone: 'grey', group: 'unknown', where: 'Not checked is not the same as clear' },
];
const KIND = Object.fromEntries(SIGNAL_KINDS.map(kind => [kind.key, kind]));
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** Collapse the detailed flag list into at most one board row per kind. Pure. */
export function boardRows(result) {
  const flags = Array.isArray(result?.flags) ? result.flags : [];
  const rows = [];
  const push = (key, title, extra = {}) => rows.push({ ...KIND[key], title, ...extra });
  const structural = flags.filter(flag => flag.category === 'structural-review');
  if (structural.length) push('structural', 'Structural terms in active records');
  // Sources overlap, so their counts are never added together: name how many sources report something active.
  const agency = flags.filter(flag => flag.category === 'agency-review');
  if (agency.length) push('agency', agency.length === 1 ? agency[0].title : `Active records in ${agency.length} city sources`);
  if (flags.some(flag => flag.id === 'documented-collapse-history')) push('collapse', 'Documented collapse');
  const nearby = flags.filter(flag => flag.category === 'nearby-work' && flag.status !== 'expired');
  if (nearby.length) push('nearby', `${plural(nearby.length, 'permit')} on file nearby`);
  for (const flag of flags.filter(flag => flag.category === 'housing-context')) push('housing', flag.title);
  const gaps = flags.filter(flag => flag.category === 'data-gap');
  if (gaps.length) push('gaps', `${plural(gaps.length, 'thing')} not checked`);
  return rows;
}
