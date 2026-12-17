// ─────────────────────────────────────────────
// AMEX SYNC — JS injection strings + load handler
//
// Amex uses a combobox + listbox pattern:
//   [data-testid="simple_switcher_combobox"]
//   [role="option"][data-testid*="CARD_PRODUCT"]  ← eligible page
//   [role="option"]                               ← enrolled page (numeric testIds)
//
// Card switching:
//   1. Click combobox to open listbox
//   2. Click target option by data-testid (CARD_PRODUCT)
//      OR fall back to first [role="option"] (enrolled page uses numeric testIds)
//   3. Wait for re-render, confirm via display label
//
// Two-phase sync:
//   Phase 1 (eligible)  → global.americanexpress.com/offers
//   Phase 2 (enrolled)  → global.americanexpress.com/offers/enrolled
//
// IMPORTANT: enrolledPath is a substring of eligiblePath so we ALWAYS
// check enrolled first and make them mutually exclusive.
//
// JSON capture strategy:
//   Instead of capturing DOM HTML, we intercept the ReadOffersHubPresentation
//   XHR/fetch response that Amex already fires when the page loads or when
//   the card switcher changes the selected card.
//   The interceptor is injected once on page load and posts CAPTURE_JSON
//   when the next matching response arrives.
//
// Key timing note:
//   Amex fires ReadOffersHubPresentation (REPLACE) BEFORE CARD_SWITCHED comes
//   back. So window.__amexJsonCaptureArmed must be set BEFORE injecting the
//   switch JS — not in the CARD_SWITCHED handler.
// ─────────────────────────────────────────────

// Honest card list only. Never fall back to document-wide [role="option"] —
// Amex offers filters (multiSelect* / selectCustom*) are also role=option and
// were counted as phantom "cards" (e.g. 11 filters when Rakesh has 2 cards).
const DETECT_CARDS_INNER = `
  (function detectAmexCards() {
    function switcherListbox() {
      var combobox = document.querySelector('[data-testid="simple_switcher_combobox"]');
      if (!combobox) return null;
      var listboxId = combobox.getAttribute('aria-controls');
      if (listboxId) {
        var byId = document.getElementById(listboxId);
        if (byId) return byId;
      }
      return document.querySelector('[data-testid="simple_switcher_listbox"]')
        || document.querySelector('[role="listbox"]');
    }
    function isAmexCardOption(opt) {
      var testId = opt.getAttribute('data-testid') || '';
      if (!testId) return false;
      if (testId.indexOf('multiSelect') === 0) return false;
      if (testId.indexOf('selectCustom') === 0) return false;
      if (testId.indexOf('simple_switcher_static_option') === 0) return false;
      if (testId.indexOf('CHECKING_ACCOUNT') !== -1) return false;
      var text = opt.innerText || '';
      if (/\\bClosed\\b/i.test(text)) return false;
      var nameEl = opt.querySelector('[data-testid="simple_switcher_display_name"]');
      if (!nameEl || !nameEl.innerText.trim()) return false;
      return true;
    }
    var root = switcherListbox();
    // Eligible page: CARD_PRODUCT rows (safe document-wide — filters lack this).
    var options = document.querySelectorAll('[role="option"][data-testid*="CARD_PRODUCT"]');
    // Enrolled page: product options live under the switcher listbox only.
    if (!options.length && root) {
      options = root.querySelectorAll('[role="option"][data-testid*="simple_switcher_product_option"]');
    }
    if (!options.length && root) {
      options = root.querySelectorAll('[role="option"]');
    }
    var cards = [];
    options.forEach(function(opt) {
      if (!isAmexCardOption(opt)) return;
      var nameEl   = opt.querySelector('[data-testid="simple_switcher_display_name"]');
      var numEl    = opt.querySelector('[data-testid="simple_switcher_display_number_val"]');
      var name     = nameEl ? nameEl.innerText.trim() : '';
      var numRaw   = numEl  ? numEl.innerText.trim()  : '';
      var last4    = numRaw.replace(/[^\\d]/g, '').slice(-4);
      var selected = opt.getAttribute('aria-selected') === 'true';
      var testId   = opt.getAttribute('data-testid') || '';
      cards.push({ label: name, last4: last4, testId: testId, index: cards.length, selected: selected });
    });
    var selectedCard = cards.find(function(c) { return c.selected; });
    window.ReactNativeWebView.postMessage(JSON.stringify({
      type: 'AMEX_CARDS_DETECTED',
      cards: cards,
      selectedLabel: selectedCard ? selectedCard.label + ' (...' + selectedCard.last4 + ')' : '',
    }));
  })()
`;

export const AMEX_OPEN_AND_DETECT_JS = `
  (function() {
    try {
      var combobox = document.querySelector('[data-testid="simple_switcher_combobox"]');
      if (!combobox) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'AMEX_CARDS_DETECTED', cards: [], selectedLabel: '', error: 'Combobox not found' }));
        return;
      }
      var alreadyOpen = combobox.getAttribute('aria-expanded') === 'true';
      if (alreadyOpen) {
        ${DETECT_CARDS_INNER}
        return;
      }
      combobox.click();
      setTimeout(function() {
        ${DETECT_CARDS_INNER}
      }, 600);
    } catch(e) {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'AMEX_CARDS_DETECTED', cards: [], selectedLabel: '', error: e.message }));
    }
  })();
  true;
`;

// Wait after clicking an Amex card option before posting CARD_SWITCHED.
export const AMEX_SWITCH_TIMEOUT_MS = 3500;
/** First wait for CAPTURE_JSON after arm/switch; then one nudge + second wait. */
export const AMEX_CAPTURE_NUDGE_AFTER_MS = 5000;
export const AMEX_CAPTURE_READY_TIMEOUT_MS = 12000;

/** Display label for cover / save attribution (matches detect last4 shape). */
export function amexCardDisplayLabel(card) {
  if (!card || !card.label) return '';
  return card.label + (card.last4 ? ` (...${card.last4})` : '');
}

/**
 * Re-click the expected card to force a fresh ReadOffersHubPresentation when the
 * SPA reused a cached card (common when returning to the initially selected card).
 * Keeps capture armed; bumps generation so prior-card replies stay ignored.
 */
export const buildAmexNudgeRecaptureJs = (testId) => `
  (function() {
    try {
      var requested = ${JSON.stringify(testId || '')};
      if (!requested) return;
      window.__amexCaptureGeneration = (window.__amexCaptureGeneration || 0) + 1;
      window.__amexBest = null;
      clearTimeout(window.__amexQuietTimer);
      window.__amexJsonCaptureArmed = true;
      var combobox = document.querySelector('[data-testid="simple_switcher_combobox"]');
      function clickOption() {
        var option = document.querySelector('[data-testid="' + requested + '"]');
        if (option) option.click();
      }
      var option = document.querySelector('[data-testid="' + requested + '"]');
      if (option) {
        option.click();
        return;
      }
      if (combobox) {
        combobox.click();
        setTimeout(clickOption, 600);
      }
    } catch (e) { /* best-effort nudge */ }
  })();
  true;
`;

/**
 * Shared filter-chip poke used to force ReadOffersHubPresentation.
 * Amex offer filters are role=option with multiSelect* / selectCustom* testIds
 * (not data-testid*="filter") — those are what live CDP counted as "phantom cards".
 */
const AMEX_FORCE_OFFERS_REFRESH_INNER = `
  window.__amexJsonCaptureArmed = true;
  function amexOfferFilterChip(selectedOnly) {
    var selected = document.querySelector(
      '[role="option"][data-testid^="multiSelect"][aria-selected="true"],' +
      '[role="option"][data-testid^="selectCustom"][aria-selected="true"],' +
      '[data-testid*="filter"][aria-pressed="true"],' +
      '[data-testid*="filter"][aria-selected="true"]'
    );
    if (selectedOnly) return selected;
    return selected
      || document.querySelector(
        '[role="option"][data-testid^="multiSelect"],' +
        '[role="option"][data-testid^="selectCustom"],' +
        '[data-testid*="filter-all"],' +
        '[data-testid*="RECOMMENDED"]'
      );
  }
  function toggleChip(chip) {
    if (!chip) return false;
    // The first click narrows the hub to one category and that response often
    // returns before the restoring click. Hold the post until the restoring
    // request answers so the category page cannot replace the card's offers.
    // A payload already in hand (prePoke) is the unfiltered hub and may post.
    if (window.__amexBest) window.__amexBest.prePoke = true;
    window.__amexFilterHold = true;
    chip.click();
    setTimeout(function() {
      var kept = window.__amexBest;
      window.__amexCaptureGeneration = (window.__amexCaptureGeneration || 0) + 1;
      window.__amexFilterRestoreGen = window.__amexCaptureGeneration;
      window.__amexBest = kept;
      window.__amexFilterHold = true;
      try { chip.click(); } catch (e2) {}
    }, 450);
    return true;
  }
  if (toggleChip(amexOfferFilterChip(false))) {
    /* toggled */
  }
`;

/**
 * After the target card is selected, poke Amex filters so ReadOffersHubPresentation
 * fires even when the SPA would otherwise reuse a cached card payload.
 */
export const buildAmexForceOffersRefreshJs = () => `
  (function() {
    try {
      ${AMEX_FORCE_OFFERS_REFRESH_INNER}
    } catch (e) { /* best-effort */ }
  })();
  true;
`;

/**
 * @param {string} testId
 * @param {number} [timeoutMs]
 * @param {{ refreshAfterClick?: boolean }} [opts]
 *   When refreshAfterClick, poke offer filters ~600ms after the option click so a
 *   cached card still emits ReadOffersHubPresentation before CARD_SWITCHED.
 */
export const buildAmexSwitchCardJs = (
  testId,
  timeoutMs = AMEX_SWITCH_TIMEOUT_MS,
  opts = {},
) => {
  const refreshAfterClick = Boolean(opts && opts.refreshAfterClick);
  const refreshHelper = refreshAfterClick
    ? `
      function pokeOffersRefresh() {
        try {
          ${AMEX_FORCE_OFFERS_REFRESH_INNER}
        } catch (eRefresh) { /* best-effort */ }
      }
    `
    : '';
  const refreshCall = refreshAfterClick
    ? 'setTimeout(pokeOffersRefresh, 600);'
    : '';
  return `
  (function() {
    try {
      var combobox = document.querySelector('[data-testid="simple_switcher_combobox"]');
      if (!combobox) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'CARD_SWITCH_ERROR', message: 'Amex card menu was not found.' }));
        return;
      }
      var requested = ${JSON.stringify(testId)};
      ${refreshHelper}
      function choose(attempt) {
        var option = document.querySelector('[data-testid="' + requested + '"]');
        if (!option) {
          if (attempt === 0) {
            combobox.click();
            setTimeout(function() { choose(1); }, 600);
            return;
          }
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'CARD_SWITCH_ERROR', message: 'Could not open the next Amex card. Nothing else was changed.' }));
          return;
        }
        // Responses already in flight belong to the card we are leaving.
        // Bump the generation before the click so only this card's replies are saved.
        // Clear a filter hold from the card we left so this card can still post.
        window.__amexCaptureGeneration = (window.__amexCaptureGeneration || 0) + 1;
        window.__amexBest = null;
        window.__amexFilterHold = false;
        clearTimeout(window.__amexQuietTimer);
        option.click();
        ${refreshCall}
        setTimeout(function() {
          var displayEl = document.querySelector('[data-testid="simple_switcher_selected_option_display"]');
          var nameEl    = displayEl ? displayEl.querySelector('[data-testid="simple_switcher_display_name"]') : null;
          var numEl     = displayEl ? displayEl.querySelector('[data-testid="simple_switcher_display_number_val"]') : null;
          var name      = nameEl ? nameEl.innerText.trim() : '';
          var numRaw    = numEl  ? numEl.innerText.trim()  : '';
          var last4     = numRaw.replace(/[^\\d]/g, '').slice(-4);
          var cardLabel = name + (last4 ? ' (...' + last4 + ')' : '');
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'CARD_SWITCHED',
            cardLabel: cardLabel,
            expectedTestId: requested,
          }));
        }, ${timeoutMs});
      }
      if (combobox.getAttribute('aria-expanded') === 'true') choose(1);
      else {
        combobox.click();
        setTimeout(function() { choose(0); }, 600);
      }
    } catch(e) {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'CARD_SWITCH_ERROR', message: e.message }));
    }
  })();
  true;
`;
};

export const AMEX_READ_CARD_LABEL_JS = `
  (function() {
    var displayEl = document.querySelector('[data-testid="simple_switcher_selected_option_display"]');
    var nameEl    = displayEl ? displayEl.querySelector('[data-testid="simple_switcher_display_name"]') : null;
    var numEl     = displayEl ? displayEl.querySelector('[data-testid="simple_switcher_display_number_val"]') : null;
    var name      = nameEl ? nameEl.innerText.trim() : '';
    var numRaw    = numEl  ? numEl.innerText.trim()  : '';
    var last4     = numRaw.replace(/[^\\d]/g, '').slice(-4);
    return name + (last4 ? ' (...' + last4 + ')' : '');
  })()
`;

// Resets all active filter chips so the full unfiltered offer set is returned.
export const buildAmexClearFiltersJs = () => `
  (function() {
    try {
      var activeFilters = document.querySelectorAll(
        '[role="option"][data-testid^="multiSelect"][aria-selected="true"],' +
        '[role="option"][data-testid^="selectCustom"][aria-selected="true"],' +
        '[data-testid*="filter"][aria-pressed="true"],' +
        '[data-testid*="filter"][aria-selected="true"]'
      );
      activeFilters.forEach(function(chip) { chip.click(); });
      var allChip = document.querySelector(
        '[data-testid*="filter-all"], [data-testid*="RECOMMENDED"],' +
        '[role="option"][data-testid^="multiSelect"],' +
        '[role="option"][data-testid^="selectCustom"]'
      );
      if (allChip && allChip.getAttribute('aria-selected') !== 'true'
          && allChip.getAttribute('aria-pressed') !== 'true') {
        allChip.click();
      }
    } catch(e) { /* silent — filter clear is best-effort */ }
  })();
  true;
`;

// Intercepts ReadOffersHubPresentation XHR/fetch.
// Forwards REPLACE and UPDATE while window.__amexJsonCaptureArmed is true,
// keeps the fullest payload, and posts it once after the responses go quiet.
// Arming is done externally by SyncWebView — this function never auto-arms.
export const buildAmexJsonCaptureJs = () => `
  (function() {
    try {
      if (!window.__amexCallCounter) window.__amexCallCounter = 0;

      function readCardLabel() {
        var displayEl = document.querySelector('[data-testid="simple_switcher_selected_option_display"]');
        var nameEl    = displayEl ? displayEl.querySelector('[data-testid="simple_switcher_display_name"]') : null;
        var numEl     = displayEl ? displayEl.querySelector('[data-testid="simple_switcher_display_number_val"]') : null;
        var name      = nameEl ? nameEl.innerText.trim() : '';
        var numRaw    = numEl  ? numEl.innerText.trim()  : '';
        var last4     = numRaw.replace(/[^\\d]/g, '').slice(-4);
        return name + (last4 ? ' (...' + last4 + ')' : '');
      }

      function countOffers(parsed) {
        function count(container) {
          if (!container || !container.offersList) return 0;
          return Object.keys(container.offersList).reduce(function(sum, key) {
            var list = container.offersList[key];
            return sum + (Array.isArray(list) ? list.length : 0);
          }, 0);
        }
        return count(parsed && parsed.recommendedOffers)
          + count(parsed && parsed.addedToCardViewAll)
          + count(parsed && parsed.addedToCard);
      }

      function postBest() {
        // Category page from the filter poke: do not post until the restoring
        // click's request has been answered. A pre-poke payload is unfiltered.
        if (window.__amexFilterHold && !(window.__amexBest && window.__amexBest.prePoke)) return;
        if (!window.__amexJsonCaptureArmed || !window.__amexBest) return;
        window.__amexFilterHold = false;
        window.__amexJsonCaptureArmed = false;
        var best = window.__amexBest;
        window.__amexBest = null;
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'CAPTURE_JSON',
          json: best.json,
          cardLabel: readCardLabel(),
        }));
      }

      // Amex can send the same card more than once while a page of offers
      // arrives or a filter refresh finishes. Keep the fullest payload and
      // post it once, after the responses go quiet.
      // sentGen is the capture generation when the request started. A reply
      // from the previous card must not replace this card's offers.
      function fireCapture(jsonText, sentGen) {
        var currentGen = window.__amexCaptureGeneration || 0;
        if (sentGen != null && sentGen !== currentGen) return;
        ++window.__amexCallCounter;
        try {
          var parsed = JSON.parse(jsonText);
          var responseType = parsed && parsed.responseType;
          if (responseType !== 'REPLACE' && responseType !== 'UPDATE') return;
          if (!window.__amexJsonCaptureArmed) return;
          // Only the request started by the restoring click ends the hold.
          // The category response from the first click shares the old generation.
          if (window.__amexFilterHold && window.__amexFilterRestoreGen
              && sentGen === window.__amexFilterRestoreGen) {
            window.__amexFilterHold = false;
          }
          var count = countOffers(parsed);
          if (!window.__amexBest || count >= window.__amexBest.count) {
            window.__amexBest = { json: parsed, count: count };
          }
          clearTimeout(window.__amexQuietTimer);
          window.__amexQuietTimer = setTimeout(postBest, 800);
        } catch(e) {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'ERROR',
            message: 'AmexCapture JSON parse error: ' + e.message,
          }));
        }
      }

      if (!window.__amexXhrPatched) {
        window.__amexXhrPatched = true;
        var OrigXHR = window.XMLHttpRequest;
        function PatchedXHR() {
          var xhr = new OrigXHR();
          var _url = '';
          var origOpen = xhr.open.bind(xhr);
          xhr.open = function(method, url) {
            _url = url || '';
            return origOpen.apply(xhr, arguments);
          };
          var origSend = xhr.send.bind(xhr);
          xhr.send = function() {
            var sentGen = window.__amexCaptureGeneration || 0;
            if (_url.includes('ReadOffersHubPresentation')) {
              xhr.addEventListener('load', function() {
                if (xhr.status >= 200 && xhr.status < 300) fireCapture(xhr.responseText, sentGen);
              });
            }
            return origSend.apply(xhr, arguments);
          };
          return xhr;
        }
        PatchedXHR.prototype = OrigXHR.prototype;
        window.XMLHttpRequest = PatchedXHR;
      }

      if (!window.__amexFetchPatched) {
        window.__amexFetchPatched = true;
        var origFetch = window.fetch;
        window.fetch = function(input, init) {
          var url = (typeof input === 'string' ? input : (input && input.url)) || '';
          var sentGen = window.__amexCaptureGeneration || 0;
          var p = origFetch.apply(window, arguments);
          if (url.includes('ReadOffersHubPresentation')) {
            p = p.then(function(response) {
              var cloned = response.clone();
              cloned.text().then(function(text) {
                if (response.ok) fireCapture(text, sentGen);
              });
              return response;
            });
          }
          return p;
        };
      }
    } catch(e) {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'ERROR', message: 'AmexCapture setup error: ' + e.message }));
    }
  })();
  true;
`;

export const amexHandleLoadEnd = ({
  url,
  config,
  syncPhase,
  cardsDiscovered,
  injectJavaScript,
}) => {
  const lower = url.toLowerCase();
  const enrolledPathLower = config.enrolledPath.toLowerCase();
  const eligiblePathLower = config.eligiblePath.toLowerCase();

  const onLogin = (config.loginPaths || []).some(p => lower.includes(p.toLowerCase()));

  const onEnrolled = !onLogin && lower.includes(enrolledPathLower);
  const onEligible = !onLogin && !onEnrolled && lower.includes(eligiblePathLower);

  const detectedPhase = onEnrolled ? 'enrolled' : 'eligible';
  const phaseMatch   = detectedPhase === syncPhase;
  const onOffersPage = phaseMatch && (onEligible || onEnrolled);

  if (onOffersPage && !cardsDiscovered) {
    injectJavaScript(AMEX_OPEN_AND_DETECT_JS);
  }

  return { onOffersPage, onLogin: !!onLogin, detectedPhase };
};

/**
 * Attribute a CAPTURE_JSON to the card we switched to, not the DOM label.
 *
 * Amex can keep the previous card's display name for a beat after click, while
 * ReadOffersHubPresentation already returned the new card's offers. Trusting
 * DOM cardLabel then collapses both saves onto one name via replaceCardPass
 * (Home tile "1 card" after an of-2 walk). Prefer expectedTestId from
 * CARD_SWITCHED / buildAmexSwitchCardJs.
 */
export function resolveAmexCaptureAttribution({
  cards = [],
  expectedTestId = null,
  pendingCardLabel = null,
  domCardLabel = null,
} = {}) {
  const list = Array.isArray(cards) ? cards : [];
  const labelFor = (card) => {
    if (!card) return null;
    const name = card.label || '';
    return name + (card.last4 ? ` (...${card.last4})` : '');
  };
  const byExpected = expectedTestId
    ? list.find((c) => c && c.testId === expectedTestId)
    : null;
  if (byExpected) {
    const cardLabel = labelFor(byExpected);
    return {
      capturedTestId: byExpected.testId,
      cardLabel,
      source: 'expectedTestId',
      domCardLabel: domCardLabel || null,
      labelMismatch: Boolean(domCardLabel && cardLabel && domCardLabel !== cardLabel),
    };
  }
  const byDom = domCardLabel
    ? list.find((c) => c && labelFor(c) === domCardLabel)
    : null;
  if (byDom) {
    return {
      capturedTestId: byDom.testId,
      cardLabel: domCardLabel,
      source: 'domCardLabel',
      domCardLabel,
      labelMismatch: false,
    };
  }
  const cardLabel = pendingCardLabel || domCardLabel || null;
  return {
    capturedTestId: null,
    cardLabel,
    source: pendingCardLabel ? 'pendingCardLabel' : (domCardLabel ? 'domOnly' : 'none'),
    domCardLabel: domCardLabel || null,
    labelMismatch: Boolean(
      pendingCardLabel && domCardLabel && pendingCardLabel !== domCardLabel,
    ),
  };
}

/** Stable key for a card across eligible/enrolled listboxes (testIds often differ). */
export function amexCardKey(card) {
  if (!card) return null;
  if (card.last4) return `4:${card.last4}`;
  if (card.label) return `n:${card.label}`;
  if (card.testId) return `t:${card.testId}`;
  return null;
}

/** Match a pending cycle card in a newly detected list (testId → last4 → label). */
export function matchAmexCard(cards, pending) {
  const list = Array.isArray(cards) ? cards : [];
  if (!pending) return null;
  return list.find((c) => c?.testId && c.testId === pending.testId)
    || list.find((c) => c?.last4 && pending.last4 && c.last4 === pending.last4)
    || list.find((c) => c?.label && pending.label && c.label === pending.label)
    || null;
}

/**
 * After MFA / NeedsInput, pick which Amex card to capture next.
 * Prefer the active per-card cycle (eligible→enrolled) over "first unvisited"
 * — mid-cycle resume must not skip to Blue Cash while Platinum enrolled is pending.
 */
export function resolveAmexResumeCapture({
  cards = [],
  cycleCard = null,
  visitedKeys = null,
  eligibleOrder = [],
} = {}) {
  const list = Array.isArray(cards) ? cards : [];
  const order = list.length
    ? list
    : (Array.isArray(eligibleOrder) ? eligibleOrder : []);
  const visited = visitedKeys instanceof Set
    ? visitedKeys
    : new Set(Array.isArray(visitedKeys) ? visitedKeys : []);

  if (cycleCard) {
    const match = matchAmexCard(list.length ? list : order, cycleCard);
    if (match) {
      return { action: 'capture_card', card: match, reason: 'cycle' };
    }
    return { action: 'redetect', card: null, reason: 'cycle_missing', cycleCard };
  }

  const next = order.find((c) => {
    const key = amexCardKey(c);
    return c?.testId && key && !visited.has(key);
  });
  if (next) {
    return { action: 'capture_card', card: next, reason: 'next_unvisited' };
  }
  return { action: 'done', card: null, reason: 'all_visited' };
}

/**
 * Apply one AMEX_CARDS_DETECTED message to RN walk state.
 * Chase-shaped: only latch cardsDiscovered / populate when hasCards.
 * Empty detects must not block a later honest card list (auto-start needs
 * cardOptions filled once amexCardsReady flips true).
 */
export function applyAmexCardsDetected({
  cards = [],
  cardsDiscovered = false,
  cardOptions = [],
} = {}) {
  const list = Array.isArray(cards) ? cards : [];
  const hasCards = list.length > 0;
  if (!hasCards) {
    return {
      hasCards: false,
      cardsDiscovered: !!cardsDiscovered,
      cardOptions: Array.isArray(cardOptions) ? cardOptions : [],
      populated: false,
      amexCardsReady: false,
      selectedIndex: -1,
    };
  }

  const prior = Array.isArray(cardOptions) ? cardOptions : [];
  const shouldPopulate = !cardsDiscovered || prior.length === 0;
  const nextOptions = shouldPopulate ? list : prior;
  const selectedIndex = nextOptions.findIndex((c) => c && c.selected);

  return {
    hasCards: true,
    cardsDiscovered: true,
    cardOptions: nextOptions,
    populated: shouldPopulate,
    amexCardsReady: true,
    selectedIndex: selectedIndex >= 0 ? selectedIndex : 0,
  };
}
