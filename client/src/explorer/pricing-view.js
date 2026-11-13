import './pricing-view.css';
import { getSearchUsage, grantDemoSearches } from './search-access.js';

/** Plan presentation is separate from payment enforcement and checkout creation. */
export function startPricingView({ plan = null } = {}) {
  document.body.classList.add('building-explorer', 'pricing-only');
  document.title = 'Plans · Safe to Sign NYC';
  const root = document.createElement('main'); root.id = 'pricing-view';
  root.innerHTML = `
    <header class="pricing-header"><a class="pricing-brand" href="/">Safe to Sign <span>NYC</span></a><a id="pricing-back" href="/?quality=low">Back to map ↗</a></header>
    <section class="pricing-intro"><p class="pricing-eyebrow">NYC buildings. Public records. Clearer decisions.</p><h1>Know more before<br>you sign.</h1><p>Start with five free building searches. This checkout is a demo: no payment is collected. Read the published issues, see their recorded status, and explore buildings across all five boroughs.</p></section>
    <section class="pricing-plans" aria-label="Building search plans">
      <article class="pricing-card"><p class="pricing-eyebrow">Start exploring</p><h2>Five free building searches</h2><p class="pricing-price">$0</p><p class="pricing-usage" id="pricing-usage"></p><meter id="pricing-usage-meter" min="0" max="5" value="0" aria-label="Demo building searches used"></meter><p>Get to know the records behind a building.</p><ul><li>Official DOB and HPD records</li><li>Plain-language record summaries</li><li>Open and resolved agency statuses</li><li>City map and building details</li></ul><a class="pricing-action pricing-secondary" href="/?view=records">Search a building ↗</a></article>
      <article class="pricing-card pricing-paid"><p class="pricing-eyebrow">Keep exploring</p><h2 id="pricing-plan-name">5 more building searches</h2><p class="pricing-price" id="pricing-plan-price">$10</p><p id="pricing-plan-billing">Illustrative offer · $10 USD for five additional searches, one time.</p><p>Add five building searches to keep comparing official records and readable summaries. The demo unlocks them without charging you.</p><button class="pricing-action" id="pricing-checkout" type="button">Unlock 5 demo searches — no charge</button><p class="pricing-status" id="pricing-checkout-status" role="status">Demo only. No payment or card details are collected.</p></article>
    </section>
    <section class="pricing-explainer"><h2>What counts as a search?</h2><p>A building search opens a matched building’s official records. Each newly opened building counts once. Reopening a building you have already viewed does not use another search. Typing an address or browsing the map does not count.</p></section>
    <footer><p>Record summaries describe published city data. They are not a structural inspection or a guarantee that a building is safe.</p><a href="/explorer-credits.html">Data & asset credits</a></footer>
  `;
  document.getElementById('app').replaceChildren(root);
  document.getElementById('hud').style.display = 'none';
  document.getElementById('loading').style.display = 'none';
  const usage = getSearchUsage();
  root.querySelector('#pricing-usage').textContent = `${usage.used} of ${usage.limit} demo searches used · ${usage.remaining} remaining`;
  const meter = root.querySelector('#pricing-usage-meter'); meter.max = usage.limit; meter.value = usage.used;
  const persistence = document.createElement('p'); persistence.className = 'pricing-status';
  persistence.textContent = usage.storageAvailable ? 'Search usage is saved in this browser.' : 'Browser storage is unavailable. Usage is kept only while this page is open; it resets after navigation or reload.';
  meter.after(persistence);
  const fromRecords = new URLSearchParams(location.search).get('from') === 'records';
  if (fromRecords) {
    const back = root.querySelector('#pricing-back'); back.href = '/?view=records'; back.textContent = 'Back to building records ↗';
  }
  function returnAfterDemo() {
    const raw = new URLSearchParams(location.search).get('returnTo');
    try {
      const target = new URL(raw || '/?view=records', location.origin);
      const bin = target.searchParams.get('bin');
      if (target.origin === location.origin && target.pathname === '/' && target.searchParams.get('view') === 'records' && /^[1-5]\d{6}$/.test(bin || '')) {
        return `/?view=records&bin=${encodeURIComponent(bin)}`;
      }
    } catch { /* Untrusted return links fall back to our records page. */ }
    return '/?view=records';
  }
  function updatePlan(nextPlan) {
    const title = root.querySelector('#pricing-plan-name');
    const price = root.querySelector('#pricing-plan-price');
    const billing = root.querySelector('#pricing-plan-billing');
    const button = root.querySelector('#pricing-checkout');
    const status = root.querySelector('#pricing-checkout-status');
    title.textContent = nextPlan?.name || '5 more building searches';
    price.textContent = nextPlan?.priceLabel || '$10';
    billing.textContent = nextPlan?.billingLabel || 'Illustrative offer · $10 USD for five additional searches, one time.';
    button.disabled = false;
    button.textContent = 'Unlock 5 demo searches — no charge';
    status.textContent = 'Demo only. No payment or card details are collected.';
    button.onclick = () => {
      if (button.disabled) return;
      button.disabled = true;
      try {
        grantDemoSearches();
        status.textContent = 'Five demo searches unlocked. Returning to building records…';
        location.assign(returnAfterDemo());
      } catch { status.textContent = 'Demo searches could not be unlocked. Please try again.'; button.disabled = false; }
    };
  }
  updatePlan(plan);
  return { updatePlan, destroy() { root.remove(); } };
}
