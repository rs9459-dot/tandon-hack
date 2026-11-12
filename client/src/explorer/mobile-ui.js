export function setupMobileUI(root) {
  const toggle = root.querySelector('#toggle-panel');
  const panel = root.querySelector('.panel');
  const sheet = root.querySelector('#sheet-body');
  const sheetToggle = root.querySelector('#sheet-toggle');
  if (!toggle || !panel) return { destroy() {} };
  if (!panel.id) panel.id = 'building-details-panel';
  const mobile = matchMedia('(max-width: 720px)');
  root.dataset.panelExpanded ??= 'false';
  toggle.setAttribute('aria-controls', panel.id);
  function sync() {
    const expanded = root.dataset.panelExpanded === 'true';
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.textContent = expanded ? 'Hide building details' : 'Building details';
    const collapsed = mobile.matches && !expanded;
    panel.dataset.expanded = String(expanded);
    panel.inert = !sheet && collapsed;
    panel.setAttribute('aria-hidden', String(!sheet && collapsed));
    if (sheet) { sheet.inert = collapsed; sheet.setAttribute('aria-hidden', String(collapsed)); }
    sheetToggle?.setAttribute('aria-expanded', String(expanded));
    const guide = root.querySelector('#controls-guide');
    if (guide) guide.textContent = mobile.matches ? 'Drag to orbit · Pinch to zoom · Two fingers to pan · Tap a building' : 'Drag to orbit · Right-drag to pan · Scroll to zoom · Esc to clear';
  }
  const click = () => { root.dataset.panelExpanded = String(root.dataset.panelExpanded !== 'true'); };
  toggle.addEventListener('click', click);
  const observer = new MutationObserver(sync);
  observer.observe(root, { attributes: true, attributeFilter: ['data-panel-expanded', 'data-has-selection'] });
  mobile.addEventListener('change', sync);
  // Header wrapping and address feedback change height across phone sizes.
  // Measure only when layout changes, rather than on the map's render loop.
  const header = root.querySelector('header');
  const search = root.querySelector('.address-search');
  const nav = root.querySelector('.place-nav');
  function layout() {
    if (!header || !search || !nav) return;
    search.style.top = `${Math.ceil(header.getBoundingClientRect().bottom + 8)}px`;
    nav.style.top = `${Math.ceil(search.getBoundingClientRect().bottom + 8)}px`;
    root.style.setProperty('--navigation-bottom', `${Math.ceil(nav.getBoundingClientRect().bottom + 8)}px`);
  }
  const resizeObserver = new ResizeObserver(layout);
  for (const element of [header, search, nav]) if (element) resizeObserver.observe(element);
  window.addEventListener('resize', layout);
  layout();
  sync();
  return { destroy() { observer.disconnect(); resizeObserver.disconnect(); window.removeEventListener('resize', layout); toggle.removeEventListener('click', click); mobile.removeEventListener('change', sync); } };
}
