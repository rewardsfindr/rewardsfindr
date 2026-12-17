import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AMEX_OPEN_AND_DETECT_JS,
  AMEX_SWITCH_TIMEOUT_MS,
  AMEX_CAPTURE_NUDGE_AFTER_MS,
  AMEX_CAPTURE_READY_TIMEOUT_MS,
  applyAmexCardsDetected,
  resolveAmexCaptureAttribution,
  resolveAmexResumeCapture,
  amexCardKey,
  matchAmexCard,
  buildAmexJsonCaptureJs,
  buildAmexSwitchCardJs,
  buildAmexNudgeRecaptureJs,
  buildAmexForceOffersRefreshJs,
} from './amexSync.js';

const HERE = dirname(fileURLToPath(import.meta.url));

test('AMEX_SWITCH_TIMEOUT_MS is the prior shared Amex switch wait', () => {
  assert.equal(AMEX_SWITCH_TIMEOUT_MS, 3500);
  assert.ok(buildAmexSwitchCardJs('CARD_PRODUCT_1').includes(String(AMEX_SWITCH_TIMEOUT_MS)));
});

test('Amex capture wait constants and nudge re-click keep capture armed', () => {
  assert.equal(AMEX_CAPTURE_NUDGE_AFTER_MS, 5000);
  assert.equal(AMEX_CAPTURE_READY_TIMEOUT_MS, 12000);
  const nudge = buildAmexNudgeRecaptureJs('CARD_PRODUCT_PLAT');
  assert.match(nudge, /CARD_PRODUCT_PLAT/);
  assert.match(nudge, /__amexJsonCaptureArmed = true/);
  assert.match(nudge, /__amexCaptureGeneration/);
  const refresh = buildAmexForceOffersRefreshJs();
  assert.match(refresh, /__amexJsonCaptureArmed = true/);
  assert.match(refresh, /__amexFilterHold/);
  assert.match(refresh, /__amexFilterRestoreGen/);
  // Live Amex filters use multiSelect*/selectCustom*, not only *filter*.
  assert.match(refresh, /multiSelect/);
  assert.match(refresh, /selectCustom/);
  assert.match(refresh, /filter/);
});

test('Amex switch JS can poke offer filters soon after an armed card click', () => {
  const plain = buildAmexSwitchCardJs('CARD_PRODUCT_1');
  assert.doesNotMatch(plain, /pokeOffersRefresh/);
  assert.doesNotMatch(plain, /multiSelect/);
  const armed = buildAmexSwitchCardJs('CARD_PRODUCT_1', AMEX_SWITCH_TIMEOUT_MS, {
    refreshAfterClick: true,
  });
  assert.match(armed, /multiSelect/);
  assert.match(armed, /pokeOffersRefresh/);
  assert.match(armed, /setTimeout\(pokeOffersRefresh, 600\)/);
});

class El {
  constructor(attrs = {}, children = []) {
    this.attrs = { ...attrs };
    this.children = children;
  }

  get innerText() { return this.attrs.text || ''; }

  getAttribute(name) {
    return this.attrs[name] == null ? null : String(this.attrs[name]);
  }

  setAttribute(name, value) { this.attrs[name] = String(value); }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  querySelectorAll(selector) {
    const found = [];
    for (const child of this.children) {
      if (matches(child, selector)) found.push(child);
      found.push(...child.querySelectorAll(selector));
    }
    return found;
  }

  click() {}
}

function matches(el, selector) {
  let rest = selector;
  while (rest.startsWith('[')) {
    const end = rest.indexOf(']');
    const body = rest.slice(1, end);
    rest = rest.slice(end + 1);
    if (body.includes('*=')) {
      const [name, raw] = body.split('*=');
      const expected = raw.replace(/^"|"$/g, '');
      if (!String(el.attrs[name] || '').includes(expected)) return false;
    } else {
      const [name, raw] = body.split('=');
      const expected = raw.replace(/^"|"$/g, '');
      if (String(el.attrs[name] || '') !== expected) return false;
    }
  }
  return rest === '';
}

function runScript(script, document, extras = {}) {
  const messages = [];
  const window = {
    ReactNativeWebView: {
      postMessage(raw) { messages.push(JSON.parse(raw)); },
    },
    ...extras,
  };
  new Function('window', 'document', script)(window, document);
  return { messages, window };
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function amexMenu({ expanded, includeOption, testId = 'simple_switcher_product_option_CARD_PRODUCT_ABC' }) {
  const clicks = { combobox: 0, option: 0 };
  const combobox = new El({
    'data-testid': 'simple_switcher_combobox',
    'aria-expanded': expanded ? 'true' : 'false',
  });
  combobox.click = () => {
    clicks.combobox += 1;
    const open = combobox.getAttribute('aria-expanded') === 'true';
    combobox.setAttribute('aria-expanded', open ? 'false' : 'true');
  };
  const option = new El({ 'data-testid': testId, role: 'option' });
  option.click = () => { clicks.option += 1; };
  const display = new El({ 'data-testid': 'simple_switcher_selected_option_display' }, [
    new El({ 'data-testid': 'simple_switcher_display_name', text: 'Blue Cash' }),
    new El({ 'data-testid': 'simple_switcher_display_number_val', text: '1008' }),
  ]);
  const roots = [combobox, display];
  if (includeOption) roots.push(option);
  const document = {
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      const found = [];
      for (const root of roots) {
        if (matches(root, selector)) found.push(root);
        found.push(...root.querySelectorAll(selector));
      }
      return found;
    },
  };
  return { document, clicks, testId };
}

class FakeXHR {
  constructor() {
    this.status = 200;
    this.responseText = '';
    this.listeners = {};
  }

  open(_method, url) { this.url = url; }

  send() {
    (this.listeners.load || []).forEach(listener => listener());
  }

  addEventListener(name, listener) {
    this.listeners[name] = this.listeners[name] || [];
    this.listeners[name].push(listener);
  }
}

function offerPayload(responseType, count) {
  return JSON.stringify({
    responseType,
    recommendedOffers: { offersList: { page1: Array.from({ length: count }, (_, index) => index) } },
  });
}

test('an already open Amex menu is used without clicking it shut', async () => {
  const menu = amexMenu({ expanded: true, includeOption: true });
  const { messages } = runScript(buildAmexSwitchCardJs(menu.testId, 20), menu.document);
  await wait(80);
  assert.equal(menu.clicks.combobox, 0);
  assert.equal(menu.clicks.option, 1);
  assert.equal(messages[0].type, 'CARD_SWITCHED');
  assert.equal(messages[0].cardLabel, 'Blue Cash (...1008)');
  assert.equal(messages[0].expectedTestId, menu.testId);
});

test('a closed Amex menu is opened once before the card is chosen', async () => {
  const menu = amexMenu({ expanded: false, includeOption: true });
  const { messages } = runScript(buildAmexSwitchCardJs(menu.testId, 20), menu.document);
  await wait(700);
  assert.equal(menu.clicks.combobox, 1);
  assert.equal(menu.clicks.option, 1);
  assert.equal(messages.at(-1).type, 'CARD_SWITCHED');
});

test('a missing Amex card reports a safe error and does not include the option id', async () => {
  const menu = amexMenu({ expanded: true, includeOption: false });
  const { messages } = runScript(buildAmexSwitchCardJs(menu.testId, 20), menu.document);
  await wait(40);
  assert.equal(messages[0].type, 'CARD_SWITCH_ERROR');
  assert.equal(messages[0].message, 'Could not open the next Amex card. Nothing else was changed.');
  assert.equal(messages[0].message.includes(menu.testId), false);
  assert.equal(menu.clicks.combobox, 0);
});

test('card detection reads an already open menu without clicking it shut', () => {
  const product = new El({
    role: 'option',
    'data-testid': 'simple_switcher_product_option_CARD_PRODUCT_ONE',
    'aria-selected': 'true',
  }, [
    new El({ 'data-testid': 'simple_switcher_display_name', text: 'Platinum' }),
    new El({ 'data-testid': 'simple_switcher_display_number_val', text: '2009' }),
  ]);
  const combobox = new El({
    'data-testid': 'simple_switcher_combobox',
    'aria-expanded': 'true',
  });
  let clicks = 0;
  combobox.click = () => { clicks += 1; };
  const document = {
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
    querySelectorAll(selector) {
      const found = [];
      for (const root of [combobox, product]) {
        if (matches(root, selector)) found.push(root);
        found.push(...root.querySelectorAll(selector));
      }
      return found;
    },
  };
  const { messages } = runScript(AMEX_OPEN_AND_DETECT_JS, document);
  assert.equal(clicks, 0);
  assert.equal(messages[0].cards[0].label, 'Platinum');
  assert.equal(messages[0].cards[0].last4, '2009');
  assert.equal(messages[0].cards[0].selected, true);
});

function amexSwitcherDocument({ products = [], extras = [], listboxId = 'simple-switcher-listbox' } = {}) {
  const combobox = new El({
    'data-testid': 'simple_switcher_combobox',
    'aria-expanded': 'true',
    'aria-controls': listboxId,
  });
  const listbox = new El({
    id: listboxId,
    role: 'listbox',
    'data-testid': 'simple_switcher_listbox',
  }, products);
  const roots = [combobox, listbox, ...extras];
  const byId = { [listboxId]: listbox };
  return {
    getElementById(id) { return byId[id] || null; },
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
    querySelectorAll(selector) {
      const found = [];
      for (const root of roots) {
        if (matches(root, selector)) found.push(root);
        found.push(...root.querySelectorAll(selector));
      }
      return found;
    },
  };
}

test('card detection ignores offer filter role=option rows (no phantom cards)', () => {
  const platinum = new El({
    role: 'option',
    'data-testid': 'simple_switcher_product_option_CARD_PRODUCT_ONE',
    'aria-selected': 'true',
  }, [
    new El({ 'data-testid': 'simple_switcher_display_name', text: 'Platinum' }),
    new El({ 'data-testid': 'simple_switcher_display_number_val', text: '2009' }),
  ]);
  const blue = new El({
    role: 'option',
    'data-testid': 'simple_switcher_product_option_CARD_PRODUCT_TWO',
    'aria-selected': 'false',
  }, [
    new El({ 'data-testid': 'simple_switcher_display_name', text: 'Blue Cash' }),
    new El({ 'data-testid': 'simple_switcher_display_number_val', text: '1008' }),
  ]);
  const filters = [
    'multiSelectONLINE',
    'multiSelectIN_STORE',
    'multiSelectNEW',
    'multiSelectFEATURED',
    'multiSelectSTATEMENT_CREDIT',
    'multiSelectEXTRA_REWARDS',
    'selectCustomDINING',
    'selectCustomTRAVEL',
    'selectCustomSHOPPING',
    'selectCustomENTERTAINMENT',
    'selectCustomSERVICES',
  ].map((testId) => new El({ role: 'option', 'data-testid': testId, 'aria-selected': 'false' }, [
    new El({ attrs: {}, children: [] }),
  ]));
  // Give filters visible text like the live DOM (no display_name).
  filters.forEach((f, i) => { f.attrs.text = `Filter${i}`; });

  const document = amexSwitcherDocument({
    products: [platinum, blue],
    extras: filters,
  });
  const { messages } = runScript(AMEX_OPEN_AND_DETECT_JS, document);
  assert.equal(messages[0].cards.length, 2);
  assert.deepEqual(
    messages[0].cards.map((c) => c.label),
    ['Platinum', 'Blue Cash'],
  );
});

test('card detection returns no cards for filters-only role=option (no CARD_PRODUCT)', () => {
  const filters = ['multiSelectONLINE', 'selectCustomDINING'].map(
    (testId) => new El({ role: 'option', 'data-testid': testId, text: 'Online' }),
  );
  const document = amexSwitcherDocument({ products: [], extras: filters });
  const { messages } = runScript(AMEX_OPEN_AND_DETECT_JS, document);
  assert.equal(messages[0].cards.length, 0);
});

test('card detection skips Overview, closed checking, and keeps enrolled product options', () => {
  const overview = new El({
    role: 'option',
    'data-testid': 'simple_switcher_static_option_ALL',
  }, [
    new El({ 'data-testid': 'simple_switcher_display_name', text: 'Overview' }),
  ]);
  const checking = new El({
    role: 'option',
    'data-testid': 'simple_switcher_product_option_AEXP_PERSONAL_CHECKING_ACCOUNT_X',
    text: 'American Express Rewards Checking ••••0154 Closed',
  }, [
    new El({ 'data-testid': 'simple_switcher_display_name', text: 'American Express Rewards Checking' }),
    new El({ 'data-testid': 'simple_switcher_display_number_val', text: '0154' }),
  ]);
  const enrolled = new El({
    role: 'option',
    'data-testid': 'simple_switcher_product_option_12345',
    'aria-selected': 'true',
  }, [
    new El({ 'data-testid': 'simple_switcher_display_name', text: 'Platinum' }),
    new El({ 'data-testid': 'simple_switcher_display_number_val', text: '2009' }),
  ]);
  const document = amexSwitcherDocument({
    products: [overview, checking, enrolled],
  });
  const { messages } = runScript(AMEX_OPEN_AND_DETECT_JS, document);
  assert.equal(messages[0].cards.length, 1);
  assert.equal(messages[0].cards[0].label, 'Platinum');
  assert.equal(messages[0].cards[0].testId, 'simple_switcher_product_option_12345');
});

class DeferredXHR {
  constructor() {
    this.status = 200;
    this.responseText = '';
    this.listeners = {};
  }

  open(_method, url) { this.url = url; }

  send() {}

  flush() {
    (this.listeners.load || []).forEach(listener => listener());
  }

  addEventListener(name, listener) {
    this.listeners[name] = this.listeners[name] || [];
    this.listeners[name].push(listener);
  }
}

test('a card click ignores offer responses that started on the previous card', async () => {
  const menu = amexMenu({ expanded: true, includeOption: true });
  const messages = [];
  const window = {
    XMLHttpRequest: DeferredXHR,
    ReactNativeWebView: {
      postMessage(raw) { messages.push(JSON.parse(raw)); },
    },
  };
  new Function('window', 'document', buildAmexJsonCaptureJs())(window, menu.document);
  window.__amexJsonCaptureArmed = true;

  const previous = new window.XMLHttpRequest();
  previous.open('GET', 'https://example.com/ReadOffersHubPresentation');
  previous.responseText = offerPayload('REPLACE', 8);
  previous.send();

  new Function('window', 'document', buildAmexSwitchCardJs(menu.testId, 20))(window, menu.document);

  const smaller = new window.XMLHttpRequest();
  smaller.open('GET', 'https://example.com/ReadOffersHubPresentation');
  smaller.responseText = offerPayload('REPLACE', 2);
  smaller.send();

  const fuller = new window.XMLHttpRequest();
  fuller.open('GET', 'https://example.com/ReadOffersHubPresentation');
  fuller.responseText = offerPayload('UPDATE', 5);
  fuller.send();

  previous.flush();
  smaller.flush();
  fuller.flush();

  await wait(950);
  const captured = messages.filter(message => message.type === 'CAPTURE_JSON');
  assert.equal(captured.length, 1);
  assert.equal(captured[0].json.recommendedOffers.offersList.page1.length, 5);
  assert.equal(captured[0].cardLabel, 'Blue Cash (...1008)');
});

test('Amex capture keeps the fullest response and posts it once', async () => {
  const display = new El({ 'data-testid': 'simple_switcher_selected_option_display' }, [
    new El({ 'data-testid': 'simple_switcher_display_name', text: 'Platinum' }),
    new El({ 'data-testid': 'simple_switcher_display_number_val', text: '2009' }),
  ]);
  const document = {
    querySelector(selector) { return display.querySelector(selector) || (matches(display, selector) ? display : null); },
    querySelectorAll() { return []; },
  };
  const { messages, window } = runScript(buildAmexJsonCaptureJs(), document, { XMLHttpRequest: FakeXHR });
  window.__amexJsonCaptureArmed = true;

  const first = new window.XMLHttpRequest();
  first.open('GET', 'https://example.com/ReadOffersHubPresentation');
  first.responseText = offerPayload('REPLACE', 2);
  first.send();

  const larger = new window.XMLHttpRequest();
  larger.open('GET', 'https://example.com/ReadOffersHubPresentation');
  larger.responseText = offerPayload('UPDATE', 5);
  larger.send();

  const smaller = new window.XMLHttpRequest();
  smaller.open('GET', 'https://example.com/ReadOffersHubPresentation');
  smaller.responseText = offerPayload('REPLACE', 1);
  smaller.send();

  const ignored = new window.XMLHttpRequest();
  ignored.open('GET', 'https://example.com/ReadOffersHubPresentation');
  ignored.responseText = offerPayload('FILTER', 9);
  ignored.send();

  await wait(950);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, 'CAPTURE_JSON');
  assert.equal(messages[0].json.recommendedOffers.offersList.page1.length, 5);
  assert.equal(messages[0].cardLabel, 'Platinum (...2009)');
  assert.equal(window.__amexJsonCaptureArmed, false);
});

test('filter refresh does not post the category page before the restoring click', async () => {
  const holder = {};
  const chip = {
    clicks: 0,
    click() {
      this.clicks += 1;
      const xhr = new holder.window.XMLHttpRequest();
      xhr.open('GET', 'https://example.com/ReadOffersHubPresentation');
      xhr.responseText = offerPayload('REPLACE', this.clicks === 1 ? 2 : 9);
      xhr.send();
      (this.clicks === 1 ? filtered : restored).push(xhr);
    },
  };
  const filtered = [];
  const restored = [];
  const document = {
    querySelector(selector) {
      const sel = String(selector);
      if (sel.includes('multiSelect') || sel.includes('selectCustom') || sel.includes('filter')) {
        return chip;
      }
      return null;
    },
    querySelectorAll() { return []; },
  };
  const { messages, window } = runScript(buildAmexJsonCaptureJs(), document, { XMLHttpRequest: DeferredXHR });
  holder.window = window;
  window.__amexJsonCaptureArmed = true;
  window.__amexCaptureGeneration = 0;

  new Function('window', 'document', buildAmexForceOffersRefreshJs())(window, document);
  assert.equal(chip.clicks, 1);
  filtered[0].flush();

  // Past the 800ms quiet timer. The category response is the only payload so
  // far; posting it would replace the card's saved offers.
  await wait(1000);
  assert.equal(messages.filter((message) => message.type === 'CAPTURE_JSON').length, 0);
  assert.equal(chip.clicks, 2);

  restored[0].flush();
  await wait(950);
  const captured = messages.filter((message) => message.type === 'CAPTURE_JSON');
  assert.equal(captured.length, 1);
  assert.equal(captured[0].json.recommendedOffers.offersList.page1.length, 9);
});

test('an unarmed Amex capture posts nothing', async () => {
  const document = { querySelector() { return null; }, querySelectorAll() { return []; } };
  const { messages, window } = runScript(buildAmexJsonCaptureJs(), document, { XMLHttpRequest: FakeXHR });
  const xhr = new window.XMLHttpRequest();
  xhr.open('GET', 'https://example.com/ReadOffersHubPresentation');
  xhr.responseText = offerPayload('REPLACE', 4);
  xhr.send();
  await wait(900);
  assert.deepEqual(messages, []);
});

test('empty AMEX_CARDS_DETECTED does not latch discovered (Chase-shaped)', () => {
  const empty = applyAmexCardsDetected({
    cards: [],
    cardsDiscovered: false,
    cardOptions: [],
  });
  assert.equal(empty.hasCards, false);
  assert.equal(empty.cardsDiscovered, false);
  assert.equal(empty.populated, false);
  assert.equal(empty.amexCardsReady, false);
  assert.deepEqual(empty.cardOptions, []);
});

test('empty then honest cards populates cardOptions for startAmexCapture', () => {
  const afterEmpty = applyAmexCardsDetected({
    cards: [],
    cardsDiscovered: false,
    cardOptions: [],
  });
  const twoCards = [
    { label: 'Blue Cash', last4: '1008', testId: 'CARD_PRODUCT_1', selected: true },
    { label: 'Gold', last4: '2009', testId: 'CARD_PRODUCT_2', selected: false },
  ];
  const afterCards = applyAmexCardsDetected({
    cards: twoCards,
    cardsDiscovered: afterEmpty.cardsDiscovered,
    cardOptions: afterEmpty.cardOptions,
  });
  assert.equal(afterCards.hasCards, true);
  assert.equal(afterCards.cardsDiscovered, true);
  assert.equal(afterCards.populated, true);
  assert.equal(afterCards.amexCardsReady, true);
  assert.equal(afterCards.cardOptions.length, 2);
  assert.equal(afterCards.selectedIndex, 0);
  // startAmexCapture requires cardOptionsRef.length > 0 once ready.
  assert.ok(afterCards.amexCardsReady && afterCards.cardOptions.length > 0);
});

test('already-populated list is not overwritten by a later detect', () => {
  const first = [
    { label: 'Blue Cash', last4: '1008', testId: 'CARD_PRODUCT_1', selected: true },
  ];
  const second = [
    { label: 'Gold', last4: '2009', testId: 'CARD_PRODUCT_2', selected: true },
    { label: 'Platinum', last4: '3001', testId: 'CARD_PRODUCT_3', selected: false },
  ];
  const seeded = applyAmexCardsDetected({
    cards: first,
    cardsDiscovered: false,
    cardOptions: [],
  });
  const again = applyAmexCardsDetected({
    cards: second,
    cardsDiscovered: seeded.cardsDiscovered,
    cardOptions: seeded.cardOptions,
  });
  assert.equal(again.populated, false);
  assert.equal(again.cardOptions.length, 1);
  assert.equal(again.cardOptions[0].testId, 'CARD_PRODUCT_1');
});

test('SyncWebView applies Amex cards via applyAmexCardsDetected (no empty latch)', () => {
  const src = readFileSync(join(HERE, '..', 'SyncWebView.js'), 'utf8');
  assert.match(src, /applyAmexCardsDetected/);
  const handler = src.match(
    /if \(data\.type === 'AMEX_CARDS_DETECTED'\) \{[\s\S]*?return;\r?\n      \}/,
  )?.[0] || '';
  assert.match(handler, /applyAmexCardsDetected/);
  assert.doesNotMatch(
    handler,
    /if \(!cardsDiscovered\.current\) cardsDiscovered\.current = true/,
  );
  assert.match(handler, /cardsDiscovered\.current = applied\.cardsDiscovered/);
});

test('resolveAmexCaptureAttribution prefers expectedTestId over lagging DOM label', () => {
  const cards = [
    { label: 'Platinum Card®', last4: '2009', testId: 'CARD_PRODUCT_PLAT' },
    { label: 'Blue Cash Preferred®', last4: '1008', testId: 'CARD_PRODUCT_BCP' },
  ];
  const attributed = resolveAmexCaptureAttribution({
    cards,
    expectedTestId: 'CARD_PRODUCT_PLAT',
    pendingCardLabel: 'Platinum Card® (...2009)',
    // DOM still showing the card we left — classic Amex lag.
    domCardLabel: 'Blue Cash Preferred® (...1008)',
  });
  assert.equal(attributed.source, 'expectedTestId');
  assert.equal(attributed.capturedTestId, 'CARD_PRODUCT_PLAT');
  assert.equal(attributed.cardLabel, 'Platinum Card® (...2009)');
  assert.equal(attributed.labelMismatch, true);
});

test('resolveAmexCaptureAttribution falls back to DOM when expected is unknown', () => {
  const cards = [
    { label: 'Blue Cash Preferred®', last4: '1008', testId: 'CARD_PRODUCT_BCP' },
  ];
  const attributed = resolveAmexCaptureAttribution({
    cards,
    expectedTestId: null,
    domCardLabel: 'Blue Cash Preferred® (...1008)',
  });
  assert.equal(attributed.source, 'domCardLabel');
  assert.equal(attributed.capturedTestId, 'CARD_PRODUCT_BCP');
  assert.equal(attributed.labelMismatch, false);
});

test('MFA resume prefers amexCycleCardRef over next unvisited (mid eligible→enrolled)', () => {
  const platinum = {
    label: 'Platinum Card®',
    last4: '2009',
    testId: 'ENROLLED_PLAT_99',
  };
  const blue = {
    label: 'Blue Cash Preferred®',
    last4: '1008',
    testId: 'ENROLLED_BCP_01',
  };
  // Enrolled list order puts Blue first — naive next-unvisited would steal the walk.
  const enrolledCards = [blue, platinum];
  const cycleCard = {
    label: 'Platinum Card®',
    last4: '2009',
    testId: 'CARD_PRODUCT_PLAT',
    coverIndex: 1,
  };
  const visitedKeys = new Set(); // Platinum cycle not complete until enrolled saves

  const resolved = resolveAmexResumeCapture({
    cards: enrolledCards,
    cycleCard,
    visitedKeys,
    eligibleOrder: [
      { label: 'Platinum Card®', last4: '2009', testId: 'CARD_PRODUCT_PLAT' },
      { label: 'Blue Cash Preferred®', last4: '1008', testId: 'CARD_PRODUCT_BCP' },
    ],
  });
  assert.equal(resolved.action, 'capture_card');
  assert.equal(resolved.reason, 'cycle');
  assert.equal(resolved.card.testId, 'ENROLLED_PLAT_99');
  assert.equal(amexCardKey(resolved.card), amexCardKey(cycleCard));

  // Without cycle, first unvisited in list order would be Blue — the bug.
  const naive = resolveAmexResumeCapture({
    cards: enrolledCards,
    cycleCard: null,
    visitedKeys,
  });
  assert.equal(naive.card.testId, 'ENROLLED_BCP_01');
  assert.notEqual(naive.card.testId, resolved.card.testId);

  assert.equal(
    matchAmexCard(enrolledCards, cycleCard)?.testId,
    'ENROLLED_PLAT_99',
  );
});

test('MFA resume with cycle but empty card list asks for redetect', () => {
  const resolved = resolveAmexResumeCapture({
    cards: [],
    cycleCard: { label: 'Platinum Card®', last4: '2009', testId: 'CARD_PRODUCT_PLAT' },
    visitedKeys: new Set(),
  });
  assert.equal(resolved.action, 'redetect');
  assert.equal(resolved.reason, 'cycle_missing');
});

test('SyncWebView pins amexExpectedRef before switch and attributes CAPTURE_JSON via helper', () => {
  const src = readFileSync(join(HERE, '..', 'SyncWebView.js'), 'utf8');
  assert.match(src, /resolveAmexCaptureAttribution/);
  assert.match(src, /amexExpectedRef\.current = card\.testId/);
  const captureHandler = src.match(
    /if \(data\.type === 'CAPTURE_JSON' && bank === 'amex'\) \{[\s\S]*?return;\r?\n      \}/,
  )?.[0] || '';
  assert.match(captureHandler, /resolveAmexCaptureAttribution/);
  assert.match(captureHandler, /\[amex-capture\]/);
  assert.match(captureHandler, /attributed\.cardLabel/);
});

test('SyncWebView never advances Amex walk on capture timeout; walks display order', () => {
  const src = readFileSync(join(HERE, '..', 'SyncWebView.js'), 'utf8');
  assert.match(src, /buildAmexNudgeRecaptureJs/);
  assert.match(src, /buildAmexForceOffersRefreshJs/);
  assert.match(src, /AMEX_CAPTURE_NUDGE_AFTER_MS/);
  assert.match(src, /AMEX_CAPTURE_READY_TIMEOUT_MS/);
  assert.match(src, /amexCoverStatusLine/);
  assert.match(src, /amexCoverDetail/);
  assert.match(src, /publishAmexCoverDetail/);
  assert.match(src, /amexCycleCardRef/);
  assert.match(src, /amexVisitedKeysRef/);
  assert.match(src, /resolveAmexResumeCapture/);
  assert.match(src, /\[amex-resume\]/);
  assert.match(src, /one capture cycle per card|One cycle per card|Keep cover on this card through enrolled/);
  assert.doesNotMatch(src, /scheduleAmexCoverReveal/);
  assert.doesNotMatch(src, /phase_to_enrolled/);
  assert.match(src, /Amex cards ready — starting sync/);
  assert.match(src, /captureNextAmexCardInOrder/);
  assert.match(src, /beginAmexCardCapture/);
  assert.doesNotMatch(src, /switchToNextAmexCard/);
  assert.match(src, /scheduleAmexCaptureWait/);
  assert.match(src, /nudge re-click/);
  assert.match(src, /timeout without CAPTURE_JSON/);
  assert.match(src, /ignore stale CARD_SWITCHED/);
  assert.match(src, /bounce via other card/);
  assert.match(src, /refreshAfterClick:\s*true/);
  assert.match(src, /buildAmexSwitchCardJs\(other\.testId, 1200\)/);
  assert.doesNotMatch(src, /advanceAmexSync\(amexExpectedRef\.current\)/);
  // Opaque cover (no WebView flash through alpha).
  assert.match(src, /backgroundColor: '#F0F7EE'/);
  // Keep cover stable through Amex save — do not blank before advance.
  assert.match(src, /Keep syncing=true through save/);
  // Cover uses expected card label, not raw DOM cardLabel on CARD_SWITCHED.
  const switched = src.match(
    /if \(data\.type === 'CARD_SWITCHED'\) \{[\s\S]*?if \(bank === 'chase'\)/,
  )?.[0] || '';
  assert.match(switched, /amexCardDisplayLabel/);
  assert.match(switched, /scheduleAmexCaptureWait/);
  assert.match(switched, /ignore stale CARD_SWITCHED/);
});
