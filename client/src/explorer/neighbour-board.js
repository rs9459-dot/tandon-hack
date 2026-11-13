// "Surrounding buildings" section of the signal board: loads neighbour grades once
// per selected building, paints them on the map, and lists the ones worth a look.
import { loadNeighbourGrades, nearbyModelRecords, summariseNeighbours, NEIGHBOUR_GRADES, NEIGHBOUR_RADIUS_M } from './neighbours.js';
import { createNeighbourSkins, SKIN_COLOURS } from './neighbour-skins.js';

const MAX_LISTED = 5;
const FLAGGED = new Set(['E', 'D', 'C', 'B']);

export function createNeighbourBoard({ api, container }) {
  const section = document.createElement('div');
  section.className = 'sb-near'; section.hidden = true;
  container.append(section);
  // The lightweight renderer exposes its scene on the streamer; without one the list still works.
  const scene = api.streamer?.scene;
  const skins = scene ? createNeighbourSkins(scene, () => api.streamer.invalidate?.()) : null;
  let key = null, controller = null;

  const add = (tag, className, text, parent = section) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    parent.append(node); return node;
  };
  const swatch = (grade, parent) => {
    const node = add('i', 'sb-swatch', '', parent);
    node.style.background = SKIN_COLOURS[grade] || 'transparent';
    return node;
  };
  function reset() {
    controller?.abort(); controller = null; key = null;
    skins?.clear(); section.hidden = true; section.replaceChildren();
  }
  function heading(text) {
    section.hidden = false; section.replaceChildren();
    add('b', 'sb-near-title', 'Surrounding buildings');
    return add('small', 'sb-near-sub', text);
  }

  function show({ results, unmatched }) {
    skins?.show(results);
    const summary = summariseNeighbours(results);
    heading(`${summary.total} matched within ${NEIGHBOUR_RADIUS_M} m${unmatched ? ` · ${unmatched} not matched` : ''}`);
    if (!summary.total) { add('p', 'sb-near-note', 'No surrounding building could be matched to an official record.'); return; }
    const legend = add('div', 'sb-legend');
    for (const grade of NEIGHBOUR_GRADES) {
      if (!summary.counts[grade.code]) continue;
      const chip = add('span', 'sb-chip', '', legend);
      swatch(grade.code, chip); add('span', '', `${summary.counts[grade.code]} ${grade.label}`, chip);
    }
    if (summary.permits) add('span', 'sb-chip', `${summary.permits} with a work permit on file`, legend);

    const listed = results.filter(result => FLAGGED.has(result.grade) || result.permit).slice(0, MAX_LISTED);
    for (const result of listed) {
      const button = add('button', 'sb-row sb-near-row'); button.type = 'button';
      swatch(result.grade, button);
      const text = add('span', '', result.permit?.address || `BIN ${result.bin}`, button);
      const detail = [result.label, result.permit ? `Permit on file: ${result.permit.types.slice(0, 2).join(', ') || 'work type unavailable'}` : null, `${Math.round(result.distance)} m`];
      add('em', '', detail.filter(Boolean).join(' · '), text);
      add('span', 'sb-arrow', '›', button);
      button.addEventListener('click', () => api.select(result.record));
    }
    if (!listed.length) add('p', 'sb-near-note', 'No surrounding building has a flag or a permit on file in the records checked.');
    add('p', 'sb-near-note', 'Colours are record-review grades, not a safety rating. A permit on file does not prove work is under way. Unpainted buildings were not checked.');
  }

  function update(state, selected) {
    const identity = state?.identity;
    if (!selected || !identity?.modelMatched) { if (key) reset(); return; }
    // Wait for the nearby-permit lookup so construction is known when neighbours are listed.
    if (!state.adjacency || state.adjacency.status === 'loading') return;
    const next = `${selected.id}:${identity.bin}`;
    if (next === key) return;
    reset(); key = next;
    controller = new AbortController();
    const { signal } = controller;
    heading('Checking surrounding buildings…');
    const all = [...api.picker.tiles.values()].flatMap(tile => [...tile.records.values()]);
    loadNeighbourGrades({ selected, selectedBin: identity.bin, candidates: nearbyModelRecords(all, selected), adjacency: state.adjacency }, { signal })
      .then(outcome => { if (!signal.aborted) show(outcome); })
      .catch(() => { if (!signal.aborted) heading('Surrounding buildings could not be checked. Select the building again to retry.'); });
  }
  return { update, reset };
}
