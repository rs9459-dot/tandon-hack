import { searchAddresses, ADDRESS_RESULT_LIMIT } from './nyc-api.js';

let searchId = 0;
const MIN_QUERY_LENGTH = 3, DEBOUNCE_MS = 300;

/** A keyboard- and touch-accessible address search, independent of the 3D view. */
export function createAddressSearch({ container, onSelect, search = searchAddresses }) {
  if (!container || typeof onSelect !== 'function') throw new TypeError('Address search needs a container and selection callback.');
  const doc = container.ownerDocument;
  const id = `nyc-address-search-${++searchId}`;
  const form = doc.createElement('form');
  form.setAttribute('role', 'search'); form.setAttribute('aria-label', 'Find an NYC building');
  const label = doc.createElement('label'); label.htmlFor = id; label.textContent = 'Find an NYC building';
  const row = doc.createElement('div'); row.className = 'search-input-row';
  const input = doc.createElement('input');
  input.id = id; input.type = 'search'; input.maxLength = 200;
  input.placeholder = 'Enter an NYC street address'; input.autocomplete = 'off'; input.spellcheck = false;
  input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', `${id}-results`); input.setAttribute('aria-expanded', 'false');
  input.setAttribute('enterkeyhint', 'search');
  const submit = doc.createElement('button'); submit.type = 'submit'; submit.textContent = 'Search';
  const list = doc.createElement('ul');
  list.id = `${id}-results`; list.className = 'search-results'; list.hidden = true;
  list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', 'NYC address results');
  const status = doc.createElement('p');
  status.id = `${id}-status`; status.className = 'search-status';
  status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  const provenance = doc.createElement('p'); provenance.className = 'search-provenance';
  provenance.textContent = 'All five boroughs · NYC GeoSearch / PAD. Include a borough or ZIP for ambiguous addresses.';
  input.setAttribute('aria-describedby', status.id);
  row.append(input, submit); form.append(label, row, list, status, provenance); container.append(form);

  let timer = null, controller = null, generation = 0, destroyed = false;
  let results = [], resultQuery = '', active = -1;
  const query = () => input.value.trim().replace(/\s+/g, ' ');
  function setStatus(message, kind = '') { status.textContent = message; status.dataset.state = kind; }
  function close() {
    list.hidden = true; active = -1; input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    for (const option of list.children) option.setAttribute('aria-selected', 'false');
  }
  function cancel() {
    clearTimeout(timer); timer = null; controller?.abort(); controller = null; generation++;
    form.removeAttribute('aria-busy');
  }
  function resetResults() { results = []; resultQuery = ''; list.replaceChildren(); close(); }
  function setActive(index) {
    if (!results.length) return;
    active = (index + results.length) % results.length;
    list.hidden = false; input.setAttribute('aria-expanded', 'true');
    for (const [i, option] of [...list.children].entries()) option.setAttribute('aria-selected', String(i === active));
    const option = list.children[active];
    input.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView?.({ block: 'nearest' });
  }
  function choose(index) {
    const address = results[index];
    if (!address) return;
    cancel(); close(); input.value = address.label;
    results = []; resultQuery = ''; list.replaceChildren();
    setStatus(`Opening ${address.label}…`, 'selected');
    const selectedGeneration = generation;
    Promise.resolve().then(() => onSelect(address)).then(() => {
      if (!destroyed && selectedGeneration === generation) setStatus(`Selected ${address.label}.`, 'selected');
    }).catch(() => {
      if (!destroyed && selectedGeneration === generation) setStatus('This building could not be opened. Search again to retry.', 'error');
    });
  }
  function showResults(items, text) {
    results = items; resultQuery = text; active = -1; list.replaceChildren();
    for (const [index, address] of items.entries()) {
      const option = doc.createElement('li');
      option.id = `${id}-option-${index}`; option.setAttribute('role', 'option'); option.setAttribute('aria-selected', 'false');
      option.textContent = address.label + (address.bin ? '' : ' · Location only — no verified building ID');
      // Keep combobox focus so keyboard navigation works after touch/mouse activity.
      option.addEventListener('pointerdown', event => event.preventDefault());
      option.addEventListener('click', () => choose(index));
      list.append(option);
    }
    if (!items.length) {
      close(); setStatus('No matching address was returned. Try the street number, street, and borough or ZIP. Missing results do not mean an address does not exist.', 'empty');
    } else {
      list.hidden = false; input.setAttribute('aria-expanded', 'true');
      setStatus(`${items.length} address suggestion${items.length === 1 ? '' : 's'}. Choose the exact address.${items.length >= ADDRESS_RESULT_LIMIT ? ' This is a limited result list; add a borough or ZIP to narrow it.' : ''}`, 'results');
    }
  }
  async function runSearch({ autocomplete = false } = {}) {
    cancel(); resetResults();
    const text = query();
    if (text.length < MIN_QUERY_LENGTH) {
      setStatus(text ? 'Enter at least 3 characters to search.' : '', 'short'); return;
    }
    if (doc.defaultView?.navigator.onLine === false) {
      setStatus('You are offline. Reconnect to search NYC addresses.', 'offline'); return;
    }
    const thisGeneration = generation;
    const request = new AbortController(); controller = request;
    form.setAttribute('aria-busy', 'true'); setStatus('Searching NYC addresses…', 'loading');
    try {
      const items = await search(text, { signal: request.signal, autocomplete });
      if (destroyed || thisGeneration !== generation || request.signal.aborted) return;
      if (!Array.isArray(items)) throw new TypeError('Invalid address search response');
      showResults(items.filter(item => item && typeof item.label === 'string' &&
        (/^[1-5]\d{6}$/.test(String(item.bin)) || (item.bin === null && item.identityStatus === 'unverified' && Number.isFinite(item.lon) && Number.isFinite(item.lat)))), text);
    } catch (error) {
      if (destroyed || thisGeneration !== generation || request.signal.aborted) return;
      if (doc.defaultView?.navigator.onLine === false) setStatus('You are offline. Reconnect to search NYC addresses.', 'offline');
      else setStatus(error?.code === 'RATE_LIMITED' ? 'NYC address search is busy. Wait a moment and try again.'
        : 'NYC address search is unavailable. Check your connection and try again.', 'error');
    } finally {
      if (thisGeneration === generation) { form.removeAttribute('aria-busy'); controller = null; }
    }
  }
  const onInput = () => {
    cancel(); resetResults();
    const text = query();
    if (text.length < MIN_QUERY_LENGTH) { setStatus(text ? 'Enter at least 3 characters to search.' : '', 'short'); return; }
    setStatus('Waiting to search…', 'pending');
    timer = setTimeout(() => runSearch({ autocomplete: true }), DEBOUNCE_MS);
  };
  const onSubmit = event => {
    event.preventDefault();
    // Enter only selects a suggestion the user explicitly highlighted. A Search
    // click / plain Enter requests the precise endpoint instead of guessing row one.
    if (active >= 0 && resultQuery === query()) choose(active);
    else void runSearch();
  };
  const onKeyDown = event => {
    if (event.key === 'Escape') {
      event.stopPropagation(); event.preventDefault(); cancel(); resetResults(); setStatus('Search closed.', 'closed');
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!results.length) return;
      event.preventDefault(); event.stopPropagation();
      setActive(active < 0 ? (event.key === 'ArrowDown' ? 0 : results.length - 1) : active + (event.key === 'ArrowDown' ? 1 : -1));
    }
  };
  const onOutside = event => {
    if (!container.contains(event.target)) {
      const pending = timer !== null || controller !== null;
      cancel(); close();
      if (pending) setStatus('Search closed.', 'closed');
    }
  };
  input.addEventListener('input', onInput); input.addEventListener('keydown', onKeyDown);
  form.addEventListener('submit', onSubmit); doc.addEventListener('pointerdown', onOutside);
  return {
    input,
    setValue(text, { search: shouldSearch = false } = {}) {
      cancel(); resetResults(); input.value = String(text ?? '').slice(0, 200); setStatus('');
      if (shouldSearch) void runSearch();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true; cancel();
      doc.removeEventListener('pointerdown', onOutside);
      input.removeEventListener('input', onInput); input.removeEventListener('keydown', onKeyDown);
      form.removeEventListener('submit', onSubmit); form.remove();
    },
  };
}
