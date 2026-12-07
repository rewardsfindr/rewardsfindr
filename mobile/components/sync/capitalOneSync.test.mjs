import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { BANK_LIST, FAQ_ITEMS } from '../../shared/constants.js';
import { BANK_CONFIG } from './bankConfig.js';
import { CONNECT_BANK_COPY, ONBOARDING_PAGES } from '../../lib/onboardingContent.js';
import { formatOfferExpiry } from '../../lib/savedOffers.js';
import { capitalOneRecords, replaceCardOffers } from '../../lib/catalog/deviceCatalog.js';
import {
  buildCapitalOneOfferCaptureJs,
  buildCapitalOneOffersVisibleJs,
  buildCapitalOneReadJs,
  buildCapitalOneExpandOffersJs,
  buildCapitalOneExpandThenReadJs,
  buildCapitalOneDetectCardsJs,
  buildCapitalOneSyncReadOrReloadJs,
  buildCapitalOneAppPromoDismissJs,
  CAPONE_SIGN_IN_URL,
  capitalOneChromeFromLoadEndUrl,
  isCapitalOneSyncOffersReady,
  shouldClearOffersChromeOnLoadStart,
  shouldRedirectCapitalOneToSignIn,
  shouldRedirectCapitalOneToOffers,
  stripCapitalOneOffers,
} from './capitalOneSync.js';

const NOW = new Date('2026-01-01T00:00:00.000Z');
const HERE = dirname(fileURLToPath(import.meta.url));
const STORE_FIXTURE_PATHS = [
  '/cursor/stores/self/docs/capital-one-offers-fixture-redacted.json',
  '/cursor/stores/bc-d795c680-e7e9-489b-996e-4127198403b2/docs/capital-one-offers-fixture-redacted.json',
  join(
    process.env.USERPROFILE || '',
    'AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-d795c680-e7e9-489b-996e-4127198403b2/files/docs/capital-one-offers-fixture-redacted.json'
  ),
];

function readRepoFile(...parts) {
  return readFileSync(join(HERE, ...parts), 'utf8');
}

function baseFixture() {
  return {
    cursor: '<REDACTED_PAGINATION_CURSOR>',
    data: [
      {
        merchantTLD: 'adidas.com',
        merchantDisplayName: 'adidas',
        type: 'Standard',
        id: '<REDACTED_SESSION_BOUND_TILE_ID>',
        text: 'Online',
        buttonText: 'Up to 15X miles',
        offerSources: ['affiliate'],
      },
      {
        merchantTLD: 'puma.com',
        merchantDisplayName: 'PUMA',
        type: 'Standard',
        id: '<REDACTED_SESSION_BOUND_TILE_ID>',
        text: 'In-Store & Online',
        buttonText: 'Up to 18X miles',
        offerSources: ['affiliate', 'cardLinked'],
      },
      {
        merchantTLD: 'panerabread.com',
        merchantDisplayName: 'Panera Bread',
        type: 'Standard',
        id: '<REDACTED_SESSION_BOUND_TILE_ID>',
        text: 'In-Store & In-App',
        buttonText: '12X miles',
        offerSources: ['cardLinked'],
      },
      {
        merchantTLD: 'expedia.com',
        merchantDisplayName: 'Expedia',
        type: 'Showcase',
        id: '<REDACTED_SESSION_BOUND_TILE_ID>',
        text: 'Online',
        buttonText: 'Shop Now',
        rateText: 'Up to 5X miles',
        headingText: 'Save 25% or more off your dream stay! ',
        offerSources: ['affiliate'],
      },
      {
        type: 'Carousel',
        tiles: [
          {
            merchantTLD: 'hubspot.com',
            merchantDisplayName: 'HubSpot',
            id: '<REDACTED_SESSION_BOUND_TILE_ID>',
            buttonText: '30X miles',
            offerSources: ['affiliate'],
          },
        ],
      },
      {
        merchantTLD: 'capitaloneoffers.com',
        merchantDisplayName: 'Capital One Luxury Offers',
        type: 'PromotedAffiliate',
        text: 'Venture X Exclusive: earn up to 6X miles at luxury brands this holiday season',
        buttonText: 'Explore Luxury Offers',
        redirectUrl: '/feed/luxury',
        linkType: 'internal',
      },
    ],
  };
}

function loadFixture() {
  for (const path of STORE_FIXTURE_PATHS) {
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8'));
      if (parsed && Array.isArray(parsed.data)) return parsed;
    } catch {
      // try next path
    }
  }
  return baseFixture();
}

function loadFixtureWithSecrets() {
  const fixture = loadFixture();
  return {
    ...fixture,
    sessionToken: 'SESSION-SECRET',
    viewInstanceId: 'VIEW-SECRET',
    data: (fixture.data || []).map(tile => {
      if (tile && Array.isArray(tile.tiles)) {
        return {
          ...tile,
          tiles: tile.tiles.map(child => ({
            ...child,
            id: child.id || 'SESSION-BOUND-ID',
            accountId: 'ACCOUNT-SECRET',
          })),
        };
      }
      return {
        ...tile,
        id: tile.id || 'SESSION-BOUND-ID',
        accountId: 'ACCOUNT-SECRET',
      };
    }),
  };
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

function okFetchResponse(body, status = 200) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const response = {
    ok: status >= 200 && status < 300,
    status,
    clone() { return okFetchResponse(text, status); },
    text: async () => text,
    json: async () => JSON.parse(text),
  };
  return response;
}

function installHook(locationHost = 'capitaloneoffers.com', { fetchImpl } = {}) {
  const messages = [];
  const window = {
    location: { hostname: locationHost, href: `https://${locationHost}/feed` },
    XMLHttpRequest: FakeXHR,
    fetch: fetchImpl || (async () => okFetchResponse({ cursor: '', data: [] }, 500)),
    ReactNativeWebView: {
      postMessage(raw) { messages.push(JSON.parse(raw)); },
    },
  };
  new Function('window', 'document', buildCapitalOneOfferCaptureJs())(window, {});
  return { window, messages };
}

function readOffers(window, messages) {
  new Function('window', 'document', buildCapitalOneReadJs())(window, {});
  return messages.at(-1);
}

const FEED_LIST_URL = 'https://capitaloneoffers.com/feed/opaqueSessionToken?numberOfColumnsInGrid=2&viewInstanceId=VIEW&contentSlug=ease-web-l1';

test('Capital One opens captured entry URL and is marked supported', () => {
  const capOne = BANK_LIST.find(bank => bank.id === 'capital_one');
  assert.equal(capOne.supported, true);
  assert.equal(capOne.label, 'Capital One');
  assert.equal(BANK_LIST.some(bank => bank.id === 'discover'), false);
  for (const id of ['bofa', 'bilt']) {
    assert.equal(BANK_LIST.find(bank => bank.id === id).supported, false);
  }
  assert.equal(BANK_LIST.find(bank => bank.id === 'us_bank').supported, true);
  const config = BANK_CONFIG.capital_one;
  assert.equal(config.url, CAPONE_SIGN_IN_URL);
  assert.equal(config.loginUrl, CAPONE_SIGN_IN_URL);
  assert.equal(config.url, 'https://verified.capitalone.com/auth/signin');
  assert.equal(config.offersUrl, 'https://capitaloneoffers.com/feed');
  assert.equal(config.url.includes('card-benefits/offers'), false);
  assert.equal(config.url.includes('www.capitalone.com'), false);
  assert.ok(config.loginPaths.length > 0);
  assert.equal(
    config.offersPaths.some(path => config.offersUrl.toLowerCase().includes(path.toLowerCase())),
    true
  );

  const faq = FAQ_ITEMS.find(item => item.q === 'Which banks are supported?');
  const [supported, comingSoon] = faq.a.split('coming soon');
  assert.match(supported, /Capital One/);
  assert.equal(comingSoon.includes('Capital One'), false);
  assert.equal(faq.a.includes('Discover'), false);
  assert.match(ONBOARDING_PAGES[1].body, /Capital One/);
  assert.equal(CONNECT_BANK_COPY.footnote.includes('Capital One'), false);
});

test('home BankGrid treats supported Capital One as tappable (+ Add), not Coming Soon', () => {
  const capOne = BANK_LIST.find(bank => bank.id === 'capital_one');
  assert.equal(capOne.supported, true);
  const syncingBank = null;
  const disabled = !capOne.supported || syncingBank === capOne.id;
  assert.equal(disabled, false);
  assert.equal(capOne.supported ? '+ Add' : 'Coming Soon', '+ Add');
});

test('SyncWebView wires Capital One capture/read/save stash-first like Citi', () => {
  const syncSource = readRepoFile('..', 'SyncWebView.js');
  assert.match(syncSource, /buildCapitalOneOfferCaptureJs/);
  assert.match(syncSource, /buildCapitalOneOffersVisibleJs/);
  assert.match(syncSource, /buildCapitalOneReadJs/);
  assert.match(syncSource, /bank === 'capital_one'/);
  assert.match(syncSource, /CAPONE_ON_OFFERS/);
  assert.match(syncSource, /CAPONE_CAPTURE_UNAVAILABLE/);
  assert.match(syncSource, /CAPONE_OFFERS/);
  assert.match(syncSource, /bank: 'capital_one'/);
  // Iframe load churn retention uses pure helpers (executed below), not inline rules alone.
  assert.match(syncSource, /isCapitalOneSyncOffersReady/);
  assert.match(syncSource, /shouldClearOffersChromeOnLoadStart/);
  assert.match(syncSource, /capitalOneChromeFromLoadEndUrl/);
  assert.equal(typeof buildCapitalOneOffersVisibleJs(), 'string');
  assert.match(buildCapitalOneOffersVisibleJs(), /CAPONE_ON_OFFERS/);
  assert.match(buildCapitalOneOffersVisibleJs(), /capitaloneoffers\.com/);
  assert.equal(BANK_CONFIG.capital_one.url, CAPONE_SIGN_IN_URL);
  assert.match(syncSource, /buildCapitalOneAppPromoDismissJs/);
  assert.match(syncSource, /goToCapOneSignIn/);
  assert.match(syncSource, /shouldRedirectCapitalOneToSignIn/);

  const captureJs = buildCapitalOneOfferCaptureJs();
  // No activate/enroll API hooks or Activate clicks — isActivated field is fine.
  assert.equal(/activatecl|\/activate|enrolloffer|\.click\(\)/i.test(captureJs), false);
  assert.match(buildCapitalOneReadJs(), /CAPONE_CAPTURE_UNAVAILABLE/);
  // Read path must not issue a new list GET / cursor page.
  const readJs = buildCapitalOneReadJs();
  assert.equal(readJs.includes('new XMLHttpRequest'), false);
  assert.equal(readJs.includes('XMLHttpRequest('), false);
  assert.equal(/numberOfColumnsInGrid|contentSlug=ease-web-l1/.test(readJs), false);
});

test('Cap One Sync Offers stays ready when pageLoaded flips false under iframe churn', () => {
  // pageLoaded goes false on every subframe loadStart; Cap One must still show Sync Offers.
  assert.equal(isCapitalOneSyncOffersReady({ onOffersPage: true, pageLoaded: false }), true);
  assert.equal(isCapitalOneSyncOffersReady({ onOffersPage: true, pageLoaded: true }), true);
  assert.equal(isCapitalOneSyncOffersReady({ onOffersPage: false, pageLoaded: false }), false);
  assert.equal(isCapitalOneSyncOffersReady({ onOffersPage: false, pageLoaded: true }), false);
});

test('Cap One loadStart must not clear offers chrome; other banks still clear', () => {
  assert.equal(shouldClearOffersChromeOnLoadStart('capital_one'), false);
  assert.equal(shouldClearOffersChromeOnLoadStart('citi'), true);
  assert.equal(shouldClearOffersChromeOnLoadStart('wells_fargo'), true);
  assert.equal(shouldClearOffersChromeOnLoadStart('chase'), true);
  assert.equal(shouldClearOffersChromeOnLoadStart('amex'), true);
});

test('Cap One loadEnd ignores unknown iframe URLs and does not clear Sync Offers chrome', () => {
  const paths = {
    loginPaths: BANK_CONFIG.capital_one.loginPaths,
    offersPaths: BANK_CONFIG.capital_one.offersPaths,
  };
  // Ads/analytics iframe loadEnd → null → leave onOffersPage as-is.
  assert.equal(capitalOneChromeFromLoadEndUrl('https://ads.example/pixel.gif', paths), null);
  assert.equal(capitalOneChromeFromLoadEndUrl('about:blank', paths), null);
  assert.equal(capitalOneChromeFromLoadEndUrl('', paths), null);
  assert.deepEqual(
    capitalOneChromeFromLoadEndUrl('https://capitaloneoffers.com/feed/opaque-token', paths),
    { onOffersPage: true, onLoginPage: false }
  );
  // Host root / login wall are not the feed — loginPaths cover /login.
  assert.equal(capitalOneChromeFromLoadEndUrl('https://capitaloneoffers.com/', paths), null);
  assert.deepEqual(
    capitalOneChromeFromLoadEndUrl('https://capitaloneoffers.com/login', paths),
    { onOffersPage: false, onLoginPage: true }
  );
  assert.deepEqual(
    capitalOneChromeFromLoadEndUrl('https://verified.capitalone.com/auth', paths),
    { onOffersPage: false, onLoginPage: true }
  );
  assert.deepEqual(
    capitalOneChromeFromLoadEndUrl('https://www.capitalone.com/sign-in', paths),
    { onOffersPage: false, onLoginPage: true }
  );
  // myaccounts is post-auth hub — not login chrome (redirect helper sends to feed).
  assert.equal(
    capitalOneChromeFromLoadEndUrl('https://myaccounts.capitalone.com/welcome', paths),
    null
  );
  assert.equal(BANK_CONFIG.capital_one.loginPaths.includes('myaccounts'), false);
});

test('Cap One post-auth myaccounts welcome redirects to offers feed', () => {
  assert.equal(
    shouldRedirectCapitalOneToOffers('https://myaccounts.capitalone.com/welcome'),
    true
  );
  assert.equal(
    shouldRedirectCapitalOneToOffers('https://capitaloneoffers.com/feed'),
    false
  );
  assert.equal(
    shouldRedirectCapitalOneToOffers('https://verified.capitalone.com/auth/signin'),
    false
  );
  const syncSource = readRepoFile('..', 'SyncWebView.js');
  assert.match(syncSource, /shouldRedirectCapitalOneToOffers/);
  assert.match(syncSource, /shouldRedirectCapitalOneToOffers\(url\)[\s\S]{0,80}goToOffers\(\)/);
});

test('Cap One Sync entry is Sign In URL and marketing home redirects to Sign In', () => {
  assert.equal(CAPONE_SIGN_IN_URL, 'https://verified.capitalone.com/auth/signin');
  assert.equal(BANK_CONFIG.capital_one.url, CAPONE_SIGN_IN_URL);
  assert.equal(shouldRedirectCapitalOneToSignIn('https://www.capitalone.com/'), true);
  assert.equal(shouldRedirectCapitalOneToSignIn('https://capitalone.com/'), true);
  assert.equal(shouldRedirectCapitalOneToSignIn('https://capitaloneoffers.com/login'), true);
  assert.equal(shouldRedirectCapitalOneToSignIn(CAPONE_SIGN_IN_URL), false);
  assert.equal(shouldRedirectCapitalOneToSignIn('https://capitaloneoffers.com/feed'), false);
  assert.equal(shouldRedirectCapitalOneToSignIn('https://myaccounts.capitalone.com/welcome'), false);
  assert.equal(
    BANK_CONFIG.capital_one.offersPaths.some((p) => p.includes('/feed')),
    true,
  );
  assert.equal(
    BANK_CONFIG.capital_one.offersPaths.some((p) => p === 'capitaloneoffers.com'),
    false,
  );
  const syncSource = readRepoFile('..', 'SyncWebView.js');
  assert.match(syncSource, /shouldRedirectCapitalOneToSignIn\(url\)[\s\S]{0,80}goToCapOneSignIn\(\)/);
});

test('Cap One app promo dismiss hides Play banner and never taps VIEW/Download', () => {
  const dismissJs = buildCapitalOneAppPromoDismissJs();
  assert.match(dismissJs, /capital\\s\*one\\s\*mobile/i);
  assert.match(dismissJs, /google\\s\*play/i);
  assert.match(dismissJs, /__capOneHideAppPromo/);
  assert.match(dismissJs, /\.click\(\)/);
  assert.match(dismissJs, /isViewOrStore|play\\.google\\.com/);
  // Must not navigate to the Play Store as the primary action.
  assert.doesNotMatch(dismissJs, /location\.(href|assign|replace)\s*=\s*['"]https:\/\/play\.google/);

  const messages = [];
  const removed = [];
  const closeBtn = {
    getAttribute(name) { return name === 'aria-label' ? 'Close' : ''; },
    innerText: '×',
    textContent: '×',
    click() { this.clicked = true; },
  };
  const viewBtn = {
    getAttribute(name) { return name === 'href' ? 'https://play.google.com/store/apps/details?id=com.konylabs.capitalone' : ''; },
    innerText: 'VIEW',
    textContent: 'VIEW',
    click() { this.clicked = true; },
  };
  const promo = {
    innerText: 'Capital One Mobile\nCapital One Service LLC\nFREE - In Google Play\nVIEW',
    textContent: 'Capital One Mobile\nCapital One Service LLC\nFREE - In Google Play\nVIEW',
    style: { setProperty() { this.hidden = true; } },
    setAttribute() {},
    querySelectorAll() { return [closeBtn, viewBtn]; },
    remove() { removed.push(this); },
  };
  const headKids = [];
  const document = {
    documentElement: { appendChild() {} },
    head: {
      appendChild(node) { headKids.push(node); },
    },
    getElementById() { return null; },
    createElement(tag) {
      return { tagName: tag, id: '', textContent: '', style: {} };
    },
    querySelectorAll(sel) {
      if (String(sel).includes('div')) return [promo];
      return [];
    },
    body: promo,
  };
  new Function('window', 'document', 'MutationObserver', dismissJs)(
    { ReactNativeWebView: { postMessage(raw) { messages.push(raw); } } },
    document,
    function MutationObserver() { this.observe = function() {}; this.disconnect = function() {}; },
  );
  assert.equal(closeBtn.clicked, true);
  assert.equal(viewBtn.clicked, undefined);
  assert.equal(removed.length, 1);
  assert.equal(headKids.some((n) => n.id === '__capOneHideAppPromo'), true);
});

test('stripCapitalOneOffers builds stable bankOfferIds and skips PromotedAffiliate', () => {
  const fixture = loadFixtureWithSecrets();
  const stripped = stripCapitalOneOffers(fixture);
  assert.ok(stripped.offers.length >= 5);
  assert.equal(stripped.offers.some(o => /luxury/i.test(o.merchantName)), false);
  assert.equal(stripped.offers[0].bankOfferId, 'adidas.com|standard|affiliate');
  assert.equal(
    stripped.offers.find(o => o.merchantName === 'PUMA').bankOfferId,
    'puma.com|standard|affiliate+cardlinked'
  );
  assert.equal(
    stripped.offers.find(o => o.merchantName === 'Expedia').bankOfferId,
    'expedia.com|showcase|affiliate'
  );
  assert.equal(
    stripped.offers.find(o => o.merchantName === 'HubSpot').bankOfferId,
    'hubspot.com|carousel|affiliate'
  );
  const posted = JSON.stringify(stripped);
  for (const secret of ['SESSION-SECRET', 'VIEW-SECRET', 'ACCOUNT-SECRET', 'SESSION-BOUND']) {
    assert.equal(posted.includes(secret), false);
  }
  assert.equal(posted.includes('cursor'), false);
  assert.equal(stripped.offers.every(o => o.isActivated === false), true);
});

test('a missing Capital One end date is not labeled expiring soon', () => {
  const [offer] = capitalOneRecords({
    json: {
      offers: [{
        bankOfferId: 'uber.com|standard|affiliate',
        merchantName: 'Uber',
        rewardText: '5X miles',
        offerSources: ['affiliate'],
        isActivated: false,
      }],
    },
    now: NOW,
  });
  assert.equal(offer.expiryPrecision, 'unknown');
  assert.equal(formatOfferExpiry(offer), '');
});

test('hooks capitaloneoffers feed XHR and posts fields without secrets', () => {
  const { window, messages } = installHook();
  const fixture = loadFixtureWithSecrets();
  const xhr = new window.XMLHttpRequest();
  xhr.open('GET', FEED_LIST_URL);
  xhr.responseText = JSON.stringify(fixture);
  xhr.send();

  const message = readOffers(window, messages);
  assert.equal(message.type, 'CAPONE_OFFERS');
  assert.equal(message.offers.offers[0].bankOfferId, 'adidas.com|standard|affiliate');
  assert.equal(message.offers.offers[0].merchantName, 'adidas');
  const posted = JSON.stringify(message);
  for (const secret of ['SESSION-SECRET', 'VIEW-SECRET', 'ACCOUNT-SECRET']) {
    assert.equal(posted.includes(secret), false);
  }
});

test('does not capture a failed response, unrecognized body, or silent empty feed', () => {
  const { window, messages } = installHook();

  const failed = new window.XMLHttpRequest();
  failed.open('GET', FEED_LIST_URL);
  failed.status = 500;
  failed.responseText = JSON.stringify({ body: 'SECRET-BODY', data: [] });
  failed.send();
  const afterFailure = readOffers(window, messages);
  assert.equal(afterFailure.type, 'CAPONE_CAPTURE_UNAVAILABLE');
  assert.equal(JSON.stringify(afterFailure).includes('SECRET'), false);

  const unrecognized = new window.XMLHttpRequest();
  unrecognized.open('GET', FEED_LIST_URL);
  unrecognized.responseText = JSON.stringify({ foo: 'SECRET-BODY' });
  unrecognized.send();
  const afterUnrecognized = readOffers(window, messages);
  assert.equal(afterUnrecognized.type, 'CAPONE_CAPTURE_UNAVAILABLE');
  assert.equal(JSON.stringify(afterUnrecognized).includes('SECRET-BODY'), false);

  const silent = new window.XMLHttpRequest();
  silent.open('GET', FEED_LIST_URL);
  silent.responseText = '';
  silent.send();
  const afterSilent = readOffers(window, messages);
  assert.equal(afterSilent.type, 'CAPONE_CAPTURE_UNAVAILABLE');
});

test('an empty data list posts capture unavailable and does not look like a wipe', () => {
  const { window, messages } = installHook();
  const xhr = new window.XMLHttpRequest();
  xhr.open('GET', FEED_LIST_URL);
  xhr.responseText = JSON.stringify({ cursor: 'x', data: [] });
  xhr.send();
  const empty = readOffers(window, messages);
  assert.equal(empty.type, 'CAPONE_CAPTURE_UNAVAILABLE');

  assert.throws(
    () => capitalOneRecords({ json: { offers: [] }, now: NOW }),
    /empty|Nothing was changed/
  );
});

test('keeps a good stash when a later empty feed arrives (rate-limit silent)', () => {
  const { window, messages } = installHook();
  const good = new window.XMLHttpRequest();
  good.open('GET', FEED_LIST_URL);
  good.responseText = JSON.stringify(loadFixture());
  good.send();

  const empty = new window.XMLHttpRequest();
  empty.open('GET', FEED_LIST_URL);
  empty.responseText = JSON.stringify({ cursor: 'x', data: [] });
  empty.send();

  const message = readOffers(window, messages);
  assert.equal(message.type, 'CAPONE_OFFERS');
  assert.ok(message.offers.offers.length >= 5);
});

test('merges later non-empty View More / cursor pages by bankOfferId', () => {
  const { window, messages } = installHook();
  const page1 = new window.XMLHttpRequest();
  page1.open('GET', FEED_LIST_URL);
  page1.responseText = JSON.stringify(loadFixture());
  page1.send();

  const page2 = new window.XMLHttpRequest();
  page2.open('GET', FEED_LIST_URL);
  page2.responseText = JSON.stringify({
    cursor: 'page2',
    data: [
      {
        merchantTLD: 'nike.com',
        merchantDisplayName: 'Nike',
        type: 'Standard',
        id: '<REDACTED_SESSION_BOUND_TILE_ID>',
        text: 'Online',
        buttonText: 'Up to 10X miles',
        offerSources: ['affiliate'],
      },
    ],
  });
  page2.send();

  const message = readOffers(window, messages);
  assert.equal(message.type, 'CAPONE_OFFERS');
  const names = message.offers.offers.map(o => o.merchantName);
  assert.equal(names.includes('adidas'), true);
  assert.equal(names.includes('Nike'), true);
  assert.ok(message.offers.offers.length >= 6);
});

test('ignores non-feed URLs and does not hook page HTML /feed without opaque segment', () => {
  const { window, messages } = installHook();
  const page = new window.XMLHttpRequest();
  page.open('GET', 'https://capitaloneoffers.com/feed?viewInstanceId=VIEW&initialContentSlug=ease-web-l1');
  page.responseText = JSON.stringify(loadFixture());
  page.send();
  assert.equal(window.__capOneLastOffers, undefined);

  const other = new window.XMLHttpRequest();
  other.open('GET', 'https://www.capitalone.com/api/something');
  other.responseText = JSON.stringify(loadFixture());
  other.send();
  assert.equal(window.__capOneLastOffers, undefined);

  const after = readOffers(window, messages);
  assert.equal(after.type, 'CAPONE_CAPTURE_UNAVAILABLE');
});

test('hooks relative /feed/<token> XHRs on the capitaloneoffers host', () => {
  const { window, messages } = installHook('capitaloneoffers.com');
  const xhr = new window.XMLHttpRequest();
  xhr.open('GET', '/feed/opaqueSessionToken?numberOfColumnsInGrid=2&contentSlug=ease-web-l1');
  xhr.responseText = JSON.stringify(loadFixture());
  xhr.send();

  const message = readOffers(window, messages);
  assert.equal(message.type, 'CAPONE_OFFERS');
  assert.equal(message.offers.offers[0].merchantName, 'adidas');
});

test('hooks /feed/<token>/ with a trailing slash', () => {
  const { window, messages } = installHook();
  const xhr = new window.XMLHttpRequest();
  xhr.open('GET', 'https://capitaloneoffers.com/feed/opaqueSessionToken/?numberOfColumnsInGrid=2');
  xhr.responseText = JSON.stringify(loadFixture());
  xhr.send();
  assert.equal(readOffers(window, messages).type, 'CAPONE_OFFERS');
});

test('relative feed URLs are ignored off the capitaloneoffers host', () => {
  const { window, messages } = installHook('www.capitalone.com');
  const xhr = new window.XMLHttpRequest();
  xhr.open('GET', '/feed/opaqueSessionToken');
  xhr.responseText = JSON.stringify(loadFixture());
  xhr.send();
  assert.equal(window.__capOneLastOffers, undefined);
  assert.equal(readOffers(window, messages).type, 'CAPONE_CAPTURE_UNAVAILABLE');
});

test('SyncWebView Cap One sync paces feed cursor pages then reads the merged stash', () => {
  const syncSource = readRepoFile('..', 'SyncWebView.js');
  assert.match(syncSource, /buildCapitalOneSyncReadOrReloadJs/);
  assert.match(syncSource, /buildCapitalOneExpandThenReadJs/);
  assert.match(buildCapitalOneExpandThenReadJs(), /__capOneExpandOffers/);
  assert.match(buildCapitalOneSyncReadOrReloadJs(), /__capOneReloadForSync/);
  assert.match(buildCapitalOneSyncReadOrReloadJs(), /location\.reload/);
  assert.match(buildCapitalOneOfferCaptureJs(), /__capOneOfferHookVersion === 6/);
  assert.match(buildCapitalOneOfferCaptureJs(), /mergeOfferPages/);
  assert.match(buildCapitalOneOfferCaptureJs(), /__capOneLastFeedUrl/);
  assert.match(buildCapitalOneOfferCaptureJs(), /__capOneLastCursor/);
  const expandJs = buildCapitalOneExpandOffersJs();
  assert.match(expandJs, /searchParams\.set\('cursor'/);
  assert.match(expandJs, /credentials:\s*'include'/);
  assert.match(expandJs, /PAGE_DELAY_MS/);
  assert.match(expandJs, /status === 429/);
  assert.equal(/view\\s\*more/i.test(expandJs), false);
  assert.equal(/MAX_CLICKS/.test(expandJs), false);
  assert.match(expandJs, /feed-tile-/);
  assert.match(buildCapitalOneDetectCardsJs(), /CAPONE_CARDS/);
});

test('hook records last feed URL and response cursor from Cap One list XHR', () => {
  const { window } = installHook();
  const xhr = new window.XMLHttpRequest();
  xhr.open('GET', FEED_LIST_URL);
  xhr.responseText = JSON.stringify(loadFixture());
  xhr.send();
  assert.equal(window.__capOneLastFeedUrl, FEED_LIST_URL);
  assert.equal(String(window.__capOneLastCursor || '').length > 0, true);
  assert.equal(window.__capOneLastFeedStatus, 200);
});

test('paced expand GETs observed /feed url with cursor and merges without wiping on 429', async () => {
  const page2 = {
    cursor: 'PAGE-2-CURSOR',
    data: [
      {
        merchantTLD: 'nike.com',
        merchantDisplayName: 'Nike',
        type: 'Standard',
        id: '<REDACTED_SESSION_BOUND_TILE_ID>',
        text: 'Online',
        buttonText: 'Up to 10X miles',
        offerSources: ['affiliate'],
      },
    ],
  };
  let fetchUrls = [];
  let hits = 0;
  const { window, messages } = installHook('capitaloneoffers.com', {
    fetchImpl: async (url) => {
      fetchUrls.push(String(url));
      hits += 1;
      if (hits === 1) return okFetchResponse(page2, 200);
      return okFetchResponse({ cursor: 'x', data: [] }, 429);
    },
  });

  const first = new window.XMLHttpRequest();
  first.open('GET', FEED_LIST_URL);
  first.responseText = JSON.stringify(loadFixture());
  first.send();
  const before = window.__capOneLastOffers.offers.length;
  assert.ok(before >= 5);

  // Speed up sleeps in the expand script for the unit test.
  const expandSource = buildCapitalOneExpandOffersJs()
    .replace(/var PAGE_DELAY_MS = 1500;/, 'var PAGE_DELAY_MS = 0;')
    .replace(/var RATE_LIMIT_BASE_MS = 4000;/, 'var RATE_LIMIT_BASE_MS = 0;')
    .replace(/var RATE_LIMIT_MAX_MS = 20000;/, 'var RATE_LIMIT_MAX_MS = 0;')
    .replace(/var FIRST_PAGE_WAIT_TICKS = 24;/, 'var FIRST_PAGE_WAIT_TICKS = 0;')
    .replace(/var MAX_429 = 4;/, 'var MAX_429 = 1;');
  new Function('window', 'document', expandSource)(window, {
    querySelectorAll: () => [],
  });

  const pages = await window.__capOneExpandOffers();
  assert.ok(pages >= 1);
  assert.ok(fetchUrls.some((u) => /cursor=/.test(u)));
  assert.ok(window.__capOneLastOffers.offers.some((o) => o.merchantName === 'Nike'));
  assert.ok(window.__capOneLastOffers.offers.length > before);

  // A later 429 must not clear the merged stash.
  assert.ok(window.__capOneLastOffers.offers.length >= before + 1);
  const status = messages.find((m) => m.type === 'CAPONE_EXPAND_STATUS');
  assert.equal(status.type, 'CAPONE_EXPAND_STATUS');
  assert.ok((status.pages ?? status.clicks) >= 1);
});

test('SyncWebView Cap One Sync Offers arms syncStarted before expand/read inject', () => {
  const syncSource = readRepoFile('..', 'SyncWebView.js');
  const capOnePress = syncSource.match(
    /if \(bank === 'capital_one'\) \{[\s\S]*?buildCapitalOneSyncReadOrReloadJs\(\)[\s\S]*?return;\s*\}/,
  )?.[0] || '';
  assert.match(capOnePress, /enterCapturing\(\)/);
  assert.match(capOnePress, /setSyncing\(true\)/);
  assert.match(capOnePress, /if \(syncStartedRef\.current\) return/);
  const enterIdx = capOnePress.indexOf('enterCapturing()');
  const injectIdx = capOnePress.indexOf('buildCapitalOneSyncReadOrReloadJs()');
  assert.ok(enterIdx >= 0 && injectIdx > enterIdx, 'enterCapturing must run before SyncReadOrReload inject');
});

test('maps the redacted fixture into capital_one catalog rows with stable ids', () => {
  const stripped = stripCapitalOneOffers(loadFixture());
  const records = capitalOneRecords({ json: stripped, now: NOW });
  assert.ok(records.length >= 5);
  assert.equal(records.every(o => o.bank === 'capital_one'), true);
  assert.equal(records.every(o => o.cardName === 'Capital One'), true);
  assert.equal(records.every(o => o.isActivated === false), true);
  const adidas = records.find(o => o.merchantName === 'adidas');
  assert.equal(adidas.bankOfferId, 'adidas.com|standard|affiliate');
  assert.equal(adidas.cashbackAmount, 15);
  assert.equal(adidas.cashbackType, 'points');
  assert.match(adidas.offerDescription, /15X miles/i);
  const expedia = records.find(o => o.merchantName === 'Expedia');
  assert.equal(expedia.cashbackAmount, 5);
  assert.match(expedia.offerDescription, /5X miles/i);
  // Session-bound raw tile ids must never become bankOfferId.
  assert.equal(records.some(o => o.bankOfferId.includes('REDACTED_SESSION')), false);
});

test('hooks feed on fetch and ignores a non-2xx response', async () => {
  const messages = [];
  let ok = false;
  const fixture = loadFixtureWithSecrets();
  const window = {
    location: { hostname: 'capitaloneoffers.com', href: 'https://capitaloneoffers.com/feed' },
    XMLHttpRequest: FakeXHR,
    fetch() {
      return Promise.resolve({
        ok,
        clone() { return this; },
        text() { return Promise.resolve(JSON.stringify(fixture)); },
      });
    },
    ReactNativeWebView: {
      postMessage(raw) { messages.push(JSON.parse(raw)); },
    },
  };
  new Function('window', 'document', buildCapitalOneOfferCaptureJs())(window, {});

  await window.fetch(FEED_LIST_URL);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(readOffers(window, messages).type, 'CAPONE_CAPTURE_UNAVAILABLE');

  ok = true;
  await window.fetch(FEED_LIST_URL);
  await new Promise(resolve => setTimeout(resolve, 0));
  const message = readOffers(window, messages);
  assert.equal(message.type, 'CAPONE_OFFERS');
  assert.equal(message.offers.offers[0].merchantName, 'adidas');
  assert.equal(JSON.stringify(message).includes('SESSION-SECRET'), false);
});

test('replaceCardOffers for Capital One replaces one card and leaves other banks', () => {
  const existing = [
    { id: 'c', bank: 'chase', cardName: 'Freedom', phase: '', merchantName: 'Nike' },
    { id: 'w', bank: 'wells_fargo', cardName: 'Wells Fargo', phase: '', merchantName: 'Old Shop' },
    { id: 'ci', bank: 'citi', cardName: 'Citi Strata® Card', phase: '', merchantName: 'Old Citi' },
    { id: 'co', bank: 'capital_one', cardName: 'Capital One', phase: '', merchantName: 'Old Cap One' },
  ];
  const records = capitalOneRecords({
    json: stripCapitalOneOffers(loadFixture()),
    now: NOW,
  });
  const next = replaceCardOffers(existing, {
    bank: 'capital_one',
    cardName: 'Capital One',
    phase: '',
    records,
  });
  assert.equal(next.some(offer => offer.bank === 'chase' && offer.merchantName === 'Nike'), true);
  assert.equal(next.some(offer => offer.bank === 'wells_fargo' && offer.merchantName === 'Old Shop'), true);
  assert.equal(next.some(offer => offer.bank === 'citi' && offer.merchantName === 'Old Citi'), true);
  assert.equal(next.some(offer => offer.bank === 'capital_one' && offer.merchantName === 'Old Cap One'), false);
  assert.equal(next.filter(offer => offer.bank === 'capital_one').length, records.length);
  assert.equal(next.some(offer => offer.bank === 'capital_one' && offer.merchantName === 'adidas'), true);
});

test('capitalOneRecords refuses unrecognized and incomplete payloads', () => {
  assert.throws(
    () => capitalOneRecords({ json: { foo: 1 }, now: NOW }),
    /not recognized|Nothing was changed/
  );
  assert.throws(
    () => capitalOneRecords({
      json: { offers: [{ bankOfferId: '', merchantName: 'X', rewardText: '1X' }] },
      now: NOW,
    }),
    /no offer id|Nothing was changed/
  );
});
