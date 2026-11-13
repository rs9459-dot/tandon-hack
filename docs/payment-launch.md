# Safe to Sign NYC: demo search plans

The displayed offer is **five free building searches, then $10 USD once for five additional searches**. The $10 pack illustrates the intended one-time price, not a subscription. **This version is a demo: no payment is collected.** It does not create a Stripe Checkout Session, ask for a card, or grant a paid entitlement.

A search means opening a new verified building BIN. Reopening the same BIN, refreshing its records, or following another address alias for that BIN does not consume another search. Typing an address or browsing the map does not count.

## Demo behavior

The free allowance is remembered in this browser. After five distinct buildings, the next new building opens the pricing page. The page labels its action **“Unlock 5 demo searches — no charge”** and explains that no payment is collected. Clicking it adds five local demo searches, then returns to the requested building where available. The additional allowance is clearly a demo grant, not a purchase or receipt. Previously opened buildings remain accessible.

The counter is local demo state, not secure billing: clearing browser storage, using another browser, or changing stored values can reset it. It does not create an account or transfer credits between devices. When browser storage is unavailable, the interface explains that usage lasts only while the current page is open and resets after navigation or reload. There is no real payment processing or production credit ledger in this scope.

## Verification

`tools/search-quota-browser.mjs` uses fresh browser storage and synthetic NYC API responses. It checks five distinct BINs, revisiting a previously opened BIN without consuming allowance, the sixth-building pricing page, the displayed $10 one-time five-search pack, no-charge demo unlocking, and access to five additional buildings. It also checks phone layout and that pricing does not initialize WebGL or request city tiles.

The harness intercepts GPT requests with fixture responses so it cannot spend OpenAI credits. It watches for external payment requests and asserts that none occur. These checks validate a demo flow; they do not test or claim live checkout, card charging, paid credits, or Stripe integration.
