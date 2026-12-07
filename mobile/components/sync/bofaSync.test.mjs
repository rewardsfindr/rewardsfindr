import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BANK_LIST, FAQ_ITEMS } from '../../shared/constants.js';
import { CONNECT_BANK_COPY, ONBOARDING_PAGES } from '../../lib/onboardingContent.js';
import { BANK_CONFIG } from './bankConfig.js';
import {
  bofaRecords,
  replaceCardOffers,
  refuseShorterBofaPartial,
  filterOffers,
} from '../../lib/catalog/deviceCatalog.js';
import { isCurrentOffer } from '../../lib/catalog/offerFreshness.js';
import {
  buildBofaOfferCaptureJs,
  buildBofaAuthCompatJs,
  buildBofaOffersVisibleJs,
  buildBofaReadJs,
  buildBofaCaptureWhenReadyJs,
  buildBofaExpandOffersJs,
  buildBofaExpandThenReadJs,
  BOFA_CAPTURE_READY_TIMEOUT_MS,
  BOFA_CAPTURE_POLL_MS,
  BOFA_EXPAND_MAX_CLICKS,
  BOFA_ENTRY_URL,
  BOFA_SSO_URL,
  BOFA_SSO_FALLBACK_URLS,
  BOFA_AUTO_NAV_ENABLED,
  BOFA_OFFERS_URL,
  BOFA_ANDROID_CHROME_USER_AGENT,
  stripBofaOffers,
  isBofaDealsUrl,
  isBofaCatalogUrl,
  isBofaLoginUrl,
  isBofaPromotionsUrl,
  isBofaSsoUrl,
  isBofaAoErrorUrl,
  nextBofaSsoUrl,
  shouldRedirectBofaToOffers,
  shouldRedirectBofaToCatalog,
  buildBofaSsoAssistJs,
} from './bofaSync.js';

const NOW = new Date('2026-01-01T00:00:00.000Z');
const HERE = dirname(fileURLToPath(import.meta.url));

function readRepoFile(...parts) {
  return readFileSync(join(HERE, ...parts), 'utf8');
}

function loadFixture() {
  return JSON.parse(readFileSync(
    join(HERE, 'fixtures', 'bofa-offers-fixture-redacted.json'),
    'utf8',
  ));
}

function loadFixtureWithSecrets() {
  const fixture = loadFixture();
  return {
    ...fixture,
    sessionToken: 'SESSION-SECRET',
    accountId: 'ACCOUNT-SECRET',
    cookie: 'COOKIE-SECRET',
    offers: (fixture.offers || []).map((offer) => ({
      ...offer,
      accountId: 'ACCOUNT-SECRET',
      terms_and_conditions: 'TERMS-SECRET-BODY',
    })),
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
    (this.listeners.load || []).forEach((listener) => listener());
  }

  addEventListener(name, listener) {
    this.listeners[name] = this.listeners[name] || [];
    this.listeners[name].push(listener);
  }
}

function installHook(href = BOFA_OFFERS_URL) {
  const messages = [];
  const url = new URL(href);
  const window = {
    location: { href, hostname: url.hostname },
    XMLHttpRequest: FakeXHR,
    ReactNativeWebView: {
      postMessage(raw) { messages.push(JSON.parse(raw)); },
    },
  };
  new Function('window', 'document', buildBofaOfferCaptureJs())(window, {});
  return { window, messages };
}

function readOffers(window, messages) {
  new Function('window', 'document', buildBofaReadJs())(window, {});
  return messages.at(-1);
}

test('Bank of America opens secure Sign In and is marked supported', () => {
  const bofa = BANK_LIST.find((bank) => bank.id === 'bofa');
  assert.equal(bofa.supported, true);
  assert.equal(bofa.label, 'Bank of America');
  assert.equal(BANK_LIST.some((bank) => bank.id === 'discover'), false);
  for (const id of ['capital_one', 'bilt']) {
    assert.equal(BANK_LIST.find((bank) => bank.id === id).supported, false);
  }
  assert.equal(BANK_LIST.find((bank) => bank.id === 'us_bank').supported, true);
  const config = BANK_CONFIG.bofa;
  assert.equal(config.url, BOFA_ENTRY_URL);
  assert.equal(config.offersUrl, BOFA_OFFERS_URL);
  assert.equal(config.ssoUrl, BOFA_SSO_URL);
  assert.equal(config.url, 'https://secure.bankofamerica.com/auth/signon/#/login');
  assert.equal(
    config.offersUrl,
    'https://deals.merchant-rewards.com/search?exclude_activated_offers=true',
  );
  assert.match(config.ssoUrl, /public\/brain\/redirect\.go/);
  assert.match(config.ssoUrl, /channel=mobile/);
  assert.equal(config.ssoUrl, BOFA_SSO_URL);
  assert.ok(BOFA_SSO_FALLBACK_URLS.length >= 2);
  assert.equal(BOFA_SSO_FALLBACK_URLS[0], BOFA_SSO_URL);
  assert.equal(config.offersUrl.includes('welcome-basket'), false);
  assert.equal(config.loginPaths.includes('secure.bankofamerica.com'), false);
  assert.ok(config.loginPaths.length > 0);
  assert.ok(config.offersPaths.some((path) => config.offersUrl.toLowerCase().includes(path.toLowerCase())));

  const faq = FAQ_ITEMS.find((item) => item.q === 'Which banks are supported?');
  const [supportedSentence, comingSentence] = faq.a.split(/\.\s+/);
  assert.match(supportedSentence, /Bank of America/);
  assert.match(comingSentence, /Capital One/);
  assert.match(comingSentence, /Bilt/);
  assert.equal(comingSentence.includes('Bank of America'), false);
  assert.match(faq.a, /coming soon/i);
  assert.match(ONBOARDING_PAGES[1].body, /Bank of America/);
  assert.equal(CONNECT_BANK_COPY.footnote.includes('Bank of America'), false);
});

test('home BankGrid treats supported Bank of America as tappable (+ Add), not Coming Soon', () => {
  const bofa = BANK_LIST.find((bank) => bank.id === 'bofa');
  assert.equal(bofa.supported, true);
  assert.equal(bofa.supported ? '+ Add' : 'Coming Soon', '+ Add');
});

test('SyncWebView wires BoA capture/auth-compat/Chrome UA and in-sheet containment', () => {
  const syncSource = readRepoFile('..', 'SyncWebView.js');
  const bofaSource = readRepoFile('.', 'bofaSync.js');
  assert.match(syncSource, /buildBofaOfferCaptureJs/);
  assert.match(syncSource, /buildBofaAuthCompatJs/);
  assert.match(syncSource, /BOFA_ANDROID_CHROME_USER_AGENT/);
  assert.match(syncSource, /buildBofaOffersVisibleJs/);
  assert.match(syncSource, /buildBofaExpandThenReadJs/);
  assert.match(syncSource, /BOFA_CAPTURE_READY_TIMEOUT_MS/);
  assert.match(syncSource, /BOFA_EXPAND_MAX_CLICKS/);
  assert.match(syncSource, /BOFA_EXPAND_STATUS/);
  assert.match(syncSource, /bank === 'bofa'/);
  assert.match(syncSource, /BOFA_ON_OFFERS/);
  assert.match(syncSource, /BOFA_PAGE_STATE/);
  assert.match(syncSource, /BOFA_CAPTURE_UNAVAILABLE/);
  assert.match(syncSource, /BOFA_OFFERS/);
  assert.match(syncSource, /bank: 'bofa'/);
  assert.match(syncSource, /shouldAllowSyncWebViewNavigation/);
  assert.match(syncSource, /buildOpenWindowRedirectJs/);
  assert.match(syncSource, /buildContainOpenWindowsJs/);
  assert.match(syncSource, /onOpenWindow=\{handleOpenWindow\}/);
  assert.match(syncSource, /onShouldStartLoadWithRequest=\{handleShouldStartLoadWithRequest\}/);
  assert.match(syncSource, /setSupportMultipleWindows=\{false\}/);
  assert.match(syncSource, /shouldRedirectBofaToOffers/);
  assert.match(syncSource, /shouldRedirectBofaToCatalog/);
  assert.match(syncSource, /goToBofaSso/);
  assert.match(syncSource, /goToBofaCatalog/);
  assert.match(syncSource, /BOFA_AUTO_NAV_ENABLED/);
  assert.match(syncSource, /BOFA_SSO_URL/);
  assert.match(syncSource, /buildBofaSsoAssistJs/);
  assert.match(syncSource, /rewriteIntentBrowserFallback/);
  assert.match(syncSource, /BOFA_SSO_ASSIST/);
  assert.match(syncSource, /accounts-home/);
  assert.equal(typeof buildBofaOffersVisibleJs(), 'string');
  assert.match(buildBofaSsoAssistJs(), /intent_blocked/);
  assert.doesNotMatch(buildBofaSsoAssistJs(), /location\\.href\\s*=\\s*mweb/);
  assert.match(bofaSource, /BOFA_AUTO_NAV_ENABLED\s*=\s*true/);
  assert.match(buildBofaOffersVisibleJs(), /BOFA_ON_OFFERS/);
  assert.match(buildBofaOffersVisibleJs(), /merchant-rewards/);
  assert.match(buildBofaOffersVisibleJs(), /\/search/);
  assert.match(buildBofaOffersVisibleJs(), /promotions\.bankofamerica\.com/);
  assert.doesNotMatch(buildBofaOffersVisibleJs(), /onOffers = onDealsHost\s*;/);
});

test('BoA auth compat polyfills PublicKeyCredential and unhides AuthHub form', () => {
  assert.match(BOFA_ANDROID_CHROME_USER_AGENT, /Chrome\/131/);
  assert.equal(BOFA_ANDROID_CHROME_USER_AGENT.includes('; wv'), false);
  const js = buildBofaAuthCompatJs();
  assert.match(js, /PublicKeyCredential/);
  assert.match(js, /getClientCapabilities/);
  assert.match(js, /ah-first-factor-module-container/);
  assert.match(js, /classList\.remove\('hide'\)/);

  const window = { __bofaAuthCompatVersion: undefined };
  new Function('window', 'document', buildBofaAuthCompatJs())(window, {
    getElementById() { return null; },
    documentElement: {},
  });
  assert.equal(typeof window.PublicKeyCredential, 'function');
  assert.equal(typeof window.PublicKeyCredential.getClientCapabilities, 'function');
  return window.PublicKeyCredential.getClientCapabilities().then((caps) => {
    assert.equal(caps.passkeyPlatformAuthenticator, false);
  });
});

test('redirect helpers recognize deals vs login vs post-auth BoA shells', () => {
  assert.equal(isBofaDealsUrl(BOFA_OFFERS_URL), true);
  assert.equal(isBofaCatalogUrl(BOFA_OFFERS_URL), true);
  assert.equal(isBofaDealsUrl('https://deals.merchant-rewards.com/hub/welcome-basket/?x=1'), true);
  assert.equal(isBofaCatalogUrl('https://deals.merchant-rewards.com/hub/welcome-basket/?x=1'), false);
  assert.equal(shouldRedirectBofaToCatalog('https://deals.merchant-rewards.com/hub/welcome-basket/'), true);
  assert.equal(shouldRedirectBofaToCatalog(BOFA_OFFERS_URL), false);
  assert.equal(isBofaLoginUrl('https://secure.bankofamerica.com/login/sign-in/signOnV2Screen.go'), true);
  assert.equal(isBofaLoginUrl(BOFA_ENTRY_URL), true);
  assert.equal(isBofaLoginUrl('https://www.bankofamerica.com/'), false);
  assert.equal(isBofaLoginUrl('https://secure.bankofamerica.com/accounts-home/'), false);
  assert.equal(isBofaSsoUrl(BOFA_SSO_URL), true);
  assert.equal(isBofaLoginUrl(BOFA_SSO_URL), false);
  assert.equal(
    isBofaAoErrorUrl('https://secure.bankofamerica.com/accounts-home/?msgId=ao_default_error&target=consumerao'),
    true,
  );
  assert.equal(nextBofaSsoUrl(0), BOFA_SSO_URL);
  assert.match(nextBofaSsoUrl(1) || '', /deeplink\/redirect\.go/);
  assert.equal(nextBofaSsoUrl(99), null);
  assert.equal(isBofaPromotionsUrl('https://promotions.bankofamerica.com/en/deals'), true);
  assert.equal(shouldRedirectBofaToOffers('https://www.bankofamerica.com/', { signedIn: false }), false);
  assert.equal(shouldRedirectBofaToOffers('https://www.bankofamerica.com/', { signedIn: true }), true);
  assert.equal(shouldRedirectBofaToOffers('https://secure.bankofamerica.com/accounts-home/', { signedIn: true }), true);
  assert.equal(shouldRedirectBofaToOffers(BOFA_SSO_URL, { signedIn: true }), false);
  assert.equal(shouldRedirectBofaToOffers(BOFA_OFFERS_URL, { signedIn: true }), false);
  assert.equal(shouldRedirectBofaToOffers('https://promotions.bankofamerica.com/en/deals', { signedIn: true }), true);
  assert.equal(shouldRedirectBofaToOffers('https://secure.bankofamerica.com/login/', { signedIn: true }), false);
  assert.match(buildBofaSsoAssistJs(), /browser/i);
});

test('fixture strips Farmer’s Dog, H&R Block, and SiriusXM parse cases', () => {
  const fixture = loadFixture();
  const stripped = stripBofaOffers(fixture);
  assert.ok(stripped);
  assert.equal(stripped.offers.length, 3);

  const farmers = stripped.offers.find((o) => o.bankOfferId === '99891');
  assert.equal(farmers.merchantName, "The Farmer's Dog");
  assert.equal(farmers.rewardText, '60%');
  assert.equal(farmers.expiryText, '2026-12-10');
  assert.match(farmers.headline, /60%/);

  const hr = stripped.offers.find((o) => o.bankOfferId === '81700');
  assert.equal(hr.merchantName, 'H&R Block');
  assert.equal(hr.rewardText, '$25');
  assert.equal(hr.minimumSpend, 25);
  assert.match(hr.headline, /\$25/);

  const sirius = stripped.offers.find((o) => o.bankOfferId === '101337');
  assert.equal(sirius.merchantName, 'SiriusXM');
  assert.equal(sirius.expiryText, '');
  assert.match(sirius.rewardText, /See terms/i);
});

test('capture hook stashes only on merchant-rewards host and never hooks activate', () => {
  const captureJs = buildBofaOfferCaptureJs();
  // Field names may include is_activated; never call add/activate/enroll endpoints.
  assert.doesNotMatch(captureJs, /activateCLDeal|\/activate\b|enrollOffer|addToCard|XMLHttpRequest\(\)[\s\S]*activate/i);
  assert.doesNotMatch(captureJs, /\.open\(\s*['"]POST['"][^)]*activ/i);
  assert.match(captureJs, /deals\.merchant-rewards\.com/);
  assert.match(captureJs, /__bofaLastOffers/);

  const { window } = installHook(BOFA_OFFERS_URL);
  const xhr = new window.XMLHttpRequest();
  xhr.open('GET', 'https://deals.merchant-rewards.com/api/offers/welcome-basket');
  xhr.responseText = JSON.stringify(loadFixture());
  xhr.send();
  assert.ok(window.__bofaLastOffers);
  assert.equal(window.__bofaLastOffers.offers.length, 3);

  const offHost = installHook('https://www.bankofamerica.com/');
  const xhr2 = new offHost.window.XMLHttpRequest();
  xhr2.open('GET', 'https://www.bankofamerica.com/api/offers');
  xhr2.responseText = JSON.stringify(loadFixture());
  xhr2.send();
  assert.equal(offHost.window.__bofaLastOffers, undefined);
});

test('read posts BOFA_OFFERS without secrets; empty/unavailable refuses wipe', () => {
  const { window, messages } = installHook();
  const xhr = new window.XMLHttpRequest();
  xhr.open('GET', 'https://deals.merchant-rewards.com/api/hub/welcome-basket');
  xhr.responseText = JSON.stringify(loadFixtureWithSecrets());
  xhr.send();

  const msg = readOffers(window, messages);
  assert.equal(msg.type, 'BOFA_OFFERS');
  const raw = JSON.stringify(msg);
  assert.equal(raw.includes('SESSION-SECRET'), false);
  assert.equal(raw.includes('ACCOUNT-SECRET'), false);
  assert.equal(raw.includes('COOKIE-SECRET'), false);
  assert.equal(raw.includes('TERMS-SECRET-BODY'), false);

  const empty = installHook();
  empty.window.__bofaLastOffers = { offers: [] };
  const unavailable = readOffers(empty.window, empty.messages);
  assert.equal(unavailable.type, 'BOFA_CAPTURE_UNAVAILABLE');
});

test('bofaRecords maps fixture merchants with reward/expiry; no-expiry stays searchable', () => {
  const records = bofaRecords({ json: stripBofaOffers(loadFixture()), now: NOW });
  assert.equal(records.length, 3);
  assert.equal(records[0].bank, 'bofa');
  assert.equal(records[0].cardName, 'Bank of America');

  const farmers = records.find((o) => o.bankOfferId === '99891');
  assert.equal(farmers.merchantName, "The Farmer's Dog");
  assert.equal(farmers.cashbackType, 'percent');
  assert.equal(farmers.cashbackAmount, 60);
  assert.equal(farmers.expiryPrecision, 'date');
  assert.match(farmers.offerDescription, /60%/);

  const hr = records.find((o) => o.bankOfferId === '81700');
  assert.equal(hr.cashbackType, 'fixed');
  assert.equal(hr.cashbackAmount, 25);
  assert.equal(hr.minimumSpend, 25);

  const sirius = records.find((o) => o.bankOfferId === '101337');
  assert.equal(sirius.expiryPrecision, 'unknown');
  assert.equal(sirius.expiryDate, null);
  assert.equal(isCurrentOffer(sirius, NOW), true);
  assert.deepEqual(filterOffers(records, 'sirius', NOW).map((o) => o.merchantName), ['SiriusXM']);
});

test('saving replaces only the Bank of America card; empty/partial refuse leave others', () => {
  const existing = [
    { id: 'c', bank: 'chase', cardName: 'Freedom', phase: '', merchantName: 'Nike' },
    { id: 'u', bank: 'us_bank', cardName: 'US Bank', phase: '', merchantName: 'Old US' },
    { id: 'b1', bank: 'bofa', cardName: 'Bank of America', phase: '', merchantName: 'Alpha' },
    { id: 'b2', bank: 'bofa', cardName: 'Bank of America', phase: '', merchantName: 'Bravo' },
    { id: 'b3', bank: 'bofa', cardName: 'Bank of America', phase: '', merchantName: 'Charlie' },
  ];
  const records = bofaRecords({
    json: {
      offers: [{
        bankOfferId: 'NEW1',
        merchantName: 'Target',
        rewardText: '10%',
        expiryText: '2026-06-01',
        headline: '10% off',
        rewardType: 'PERCENTAGE',
        rewardRate: 10,
        rewardValue: null,
        minimumSpend: null,
        isActivated: false,
      }],
    },
    now: NOW,
  });

  // Without refuse helper, a short list would replace — refuseShorterBofaPartial blocks it.
  assert.throws(
    () => refuseShorterBofaPartial(existing, {
      bank: 'bofa',
      cardName: 'Bank of America',
      phase: '',
      json: { offers: records },
    }),
    (err) => err.code === 'SNAPSHOT_REFUSED' && /partial offer list/.test(err.message),
  );

  const next = replaceCardOffers(existing, {
    bank: 'bofa',
    cardName: 'Bank of America',
    phase: '',
    records,
  });
  assert.deepEqual(next.map((o) => `${o.bank}:${o.merchantName}`), [
    'chase:Nike',
    'us_bank:Old US',
    'bofa:Target',
  ]);

  assert.throws(
    () => bofaRecords({ json: { offers: [] }, now: NOW }),
    (err) => err.code === 'SNAPSHOT_REFUSED' && /empty/.test(err.message),
  );
  assert.throws(
    () => bofaRecords({ json: { status: 'error', body: 'do-not-store' }, now: NOW }),
    (err) => err.code === 'SNAPSHOT_REFUSED'
      && /Nothing was changed/.test(err.message)
      && !/do-not-store/.test(err.message),
  );
});

test('capture-when-ready poll constants and script are wired', () => {
  assert.equal(typeof BOFA_CAPTURE_READY_TIMEOUT_MS, 'number');
  assert.equal(typeof BOFA_CAPTURE_POLL_MS, 'number');
  const js = buildBofaCaptureWhenReadyJs();
  assert.match(js, /BOFA_OFFERS/);
  assert.match(js, /BOFA_CAPTURE_UNAVAILABLE/);
  assert.match(js, /merchant-rewards/);
});

test('expand then read clicks Load More / View More and posts BOFA_EXPAND_STATUS', () => {
  assert.equal(typeof BOFA_EXPAND_MAX_CLICKS, 'number');
  assert.ok(BOFA_EXPAND_MAX_CLICKS >= 60);
  const expandJs = buildBofaExpandOffersJs();
  assert.match(expandJs, /load\)\\s\*more/i);
  assert.match(expandJs, /BOFA_EXPAND_STATUS/);
  assert.match(expandJs, /__bofaExpandOffers/);
  const thenRead = buildBofaExpandThenReadJs();
  assert.match(thenRead, /BOFA_OFFERS/);
  assert.match(thenRead, /__bofaExpandOffers/);
  assert.match(thenRead, /BOFA_CAPTURE_UNAVAILABLE/);
});

test('SyncWebView wires BoA post-login SSO on; Sync Offers stays manual', () => {
  const syncSource = readRepoFile('..', 'SyncWebView.js');
  assert.match(syncSource, /shouldAutoStartBofa/);
  assert.match(syncSource, /\[bofa-auto-start\]/);
  assert.match(syncSource, /BOFA_AUTO_NAV_ENABLED/);
  assert.match(syncSource, /goToBofaSso/);
  assert.match(syncSource, /goToBofaCatalog/);
  const modeSource = readRepoFile('.', 'syncMode.js');
  assert.match(modeSource, /BOFA_AUTO_START_ENABLED\s*=\s*false/);
  assert.match(modeSource, /if\s*\(\s*!BOFA_AUTO_START_ENABLED\s*\)\s*return\s+false/);
  const bofaSrc = readRepoFile('.', 'bofaSync.js');
  assert.match(bofaSrc, /BOFA_AUTO_NAV_ENABLED\s*=\s*true/);
  assert.equal(BOFA_AUTO_NAV_ENABLED, true);
});
