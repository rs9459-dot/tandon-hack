// Signal board: a street-sign summary of the selected building.
// One letter and colour per kind of record, pinned on the map and listed with a
// direction. It only reads the explorer's published state (selection, building
// connection, camera) and the flags derived from it; it fetches nothing itself.
import * as THREE from 'three';
import { project } from '../shared/geo.js';
import { deriveProblemFlags } from './problem-flags.js';
import './signal-board.css';

const EXPLORER_WAIT_MS = 60000;
const POLL_MS = 250;
const MAX_NEARBY_PINS = 6;
const PIN_SPACING_PX = 34;
const BOARD_GAP_PX = 12;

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
  for (const flag of flags.filter(flag => flag.category === 'agency-review')) push('agency', flag.title.replace(/^(\d)/, '$1'));
  if (flags.some(flag => flag.id === 'documented-collapse-history')) push('collapse', 'Documented collapse');
  const nearby = flags.filter(flag => flag.category === 'nearby-work' && flag.status !== 'expired');
  if (nearby.length) push('nearby', `${plural(nearby.length, 'permit')} on file nearby`);
  for (const flag of flags.filter(flag => flag.category === 'housing-context')) push('housing', flag.title);
  const gaps = flags.filter(flag => flag.category === 'data-gap');
  if (gaps.length) push('gaps', `${plural(gaps.length, 'thing')} not checked`);
  return rows;
}

function mount(api) {
  const root = document.getElementById('explorer');
  if (!root) return;
  const board = document.createElement('section');
  board.className = 'sb-board'; board.hidden = true; board.setAttribute('aria-label', 'Signal board for the selected building');
  board.innerHTML = '<div class="sb-sign"><b class="sb-title"></b><small class="sb-sub" role="status"></small></div><div class="sb-rows"></div>';
  const pins = document.createElement('div');
  pins.className = 'sb-pins'; pins.setAttribute('aria-hidden', 'true');
  root.append(pins, board);
  const title = board.querySelector('.sb-title'), sub = board.querySelector('.sb-sub'), list = board.querySelector('.sb-rows');
  const point = new THREE.Vector3();
  let seenState = null, seenSelected = null, markers = [], nearestArrow = null;

  const bullet = kind => {
    const node = document.createElement('i');
    node.className = 'sb-bullet'; node.dataset.tone = kind.tone; node.textContent = kind.letter;
    return node;
  };
  function openDetails(group) {
    root.dataset.panelExpanded = 'true';
    requestAnimationFrame(() => (root.querySelector(`.problem-flags-group[data-group="${group}"]`) || root.querySelector('.problem-flags'))
      ?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
  }
  function addRow(row) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'sb-row';
    const text = document.createElement('span'), where = document.createElement('em'), arrow = document.createElement('span');
    text.textContent = row.title; where.textContent = row.where; text.append(where);
    arrow.className = 'sb-arrow'; arrow.textContent = row.arrow ? '→' : '›';
    if (row.arrow) nearestArrow = arrow;
    button.append(bullet(row), text, arrow);
    button.addEventListener('click', () => openDetails(row.group));
    list.append(button);
  }

  function render(state, selected) {
    list.replaceChildren(); pins.replaceChildren(); markers = []; nearestArrow = null;
    board.hidden = !selected;
    if (!selected) return;
    const top = selected.baseY + selected.height;
    const identity = state?.identity;
    title.textContent = identity?.label || `Building ${selected.recordIndex + 1}`;
    if (!identity) {
      sub.textContent = state?.status === 'loading' ? 'Matching to NYC records…' : state?.message || 'No verified NYC match. Records are not attached.';
      if (state?.status !== 'loading') addRow({ ...KIND.gaps, title: 'Records not connected' });
      return;
    }
    if (state.loadingRecords) { sub.textContent = 'Checking city records…'; return; }
    const rows = boardRows(deriveProblemFlags({ bin: identity.bin, records: state.records, adjacency: state.adjacency }));
    const signals = rows.filter(row => row.key !== 'gaps');
    const checked = new Date(state.records?.retrievedAt);
    sub.textContent = `${signals.length ? plural(signals.length, 'signal') : 'No signals in connected records'}${Number.isFinite(checked.getTime())
      ? ` · checked ${checked.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : ''}`;

    // Pins for this building's own signals sit in a row above its roof.
    const own = signals.filter(row => row.key !== 'nearby');
    own.forEach((row, index) => {
      const node = bullet(row); pins.append(node);
      markers.push({ node, x: selected.x, y: top, z: selected.z, dx: (index - (own.length - 1) / 2) * PIN_SPACING_PX });
    });
    // One pin per nearby property with a permit on file, nearest first.
    const sites = new Map();
    for (const item of state.adjacency?.items || []) {
      if (item?.verified !== true || item.activity === 'expired' || sites.has(item.bin)) continue;
      sites.set(item.bin, item);
    }
    const nearest = [...sites.values()].slice(0, MAX_NEARBY_PINS);
    for (const item of nearest) {
      const [x, z] = project(item.longitude, item.latitude);
      const node = bullet(KIND.nearby); pins.append(node);
      markers.push({ node, x, y: selected.baseY, z, dx: 0, nearest: item === nearest[0] });
    }
    for (const row of rows) {
      if (row.key === 'nearby' && nearest[0]) addRow({ ...row, arrow: true, where: `Nearest: ${nearest[0].address} · ${Math.round(nearest[0].distanceMeters)} m` });
      else addRow(row);
    }
  }

  function toScreen(x, y, z) {
    point.set(x, y, z).project(api.camera);
    return { x: (point.x + 1) / 2 * innerWidth, y: (1 - point.y) / 2 * innerHeight, visible: point.z < 1 };
  }
  function place() {
    const selected = api.selected;
    if (!selected || !markers.length) return;
    const home = toScreen(selected.x, selected.baseY + selected.height, selected.z);
    for (const marker of markers) {
      const at = toScreen(marker.x, marker.y, marker.z);
      marker.node.style.visibility = at.visible ? 'visible' : 'hidden';
      marker.node.style.transform = `translate(${Math.round(at.x + marker.dx)}px, ${Math.round(at.y)}px) translate(-50%, -120%)`;
      if (marker.nearest && nearestArrow) nearestArrow.style.transform = `rotate(${Math.atan2(at.y - home.y, at.x - home.x)}rad)`;
    }
  }
  function layout() {
    const nav = root.querySelector('.place-nav');
    if (nav) board.style.setProperty('--sb-top', `${Math.ceil(nav.getBoundingClientRect().bottom + BOARD_GAP_PX)}px`);
  }
  function frame() {
    const state = api.connection?.state, selected = api.selected;
    if (state !== seenState || selected !== seenSelected) {
      seenState = state; seenSelected = selected;
      render(state, selected); layout();
    }
    place();
    requestAnimationFrame(frame);
  }
  addEventListener('resize', layout);
  requestAnimationFrame(frame);
}

// The explorer publishes its read-only handle once the first view is ready.
if (typeof window !== 'undefined' && new URLSearchParams(location.search).get('mode') !== 'simulation') {
  const started = Date.now();
  const timer = setInterval(() => {
    if (window.__BUILDING_EXPLORER) { clearInterval(timer); mount(window.__BUILDING_EXPLORER); }
    else if (Date.now() - started > EXPLORER_WAIT_MS) clearInterval(timer);
  }, POLL_MS);
}
