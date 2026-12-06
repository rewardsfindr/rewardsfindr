// ─────────────────────────────────────────────
// BANK OF AMERICA SYNC — JS injection strings
//
// Deals host deals.merchant-rewards.com loads { offers: [...] }.
// The hook stores offer fields only while on that host. Activate / add
// APIs are never called or hooked. Bank of America site is sign-in only.
// ─────────────────────────────────────────────

const stripBofaOffersSource = `function stripBofaOffers(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  if (!Array.isArray(parsed.offers)) return null;

  function rewardText(item) {
    if (!item || typeof item !== 'object') return '';
    var type = item.reward_type == null ? '' : String(item.reward_type).trim().toUpperCase();
    var rate = typeof item.reward_rate === 'number' ? item.reward_rate : null;
    var value = typeof item.reward_value === 'number' ? item.reward_value : null;
    var headline = item.headline == null ? '' : String(item.headline).trim();
    if (type === 'PERCENTAGE' && rate != null && rate > 0) {
      return String(rate).replace(/\\.0+$/, '') + '%';
    }
    if ((type === 'FIXED' || type === 'FIXED_AMOUNT') && value != null && value > 0) {
      return '$' + String(value).replace(/\\.0+$/, '');
    }
    if (rate != null && rate > 0) {
      return String(rate).replace(/\\.0+$/, '') + '%';
    }
    if (value != null && value > 0) {
      return '$' + String(value).replace(/\\.0+$/, '');
    }
    return headline;
  }

  function stripOffer(item) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    var id = item.id != null ? String(item.id).trim()
      : (item.external_id != null ? String(item.external_id).trim()
        : (item.bankOfferId != null ? String(item.bankOfferId).trim() : ''));
    if (!id) return null;
    var merchantName = item.merchant_name == null
      ? (item.merchantName == null ? '' : String(item.merchantName).trim())
      : String(item.merchant_name).trim();
    if (!merchantName) return null;

    // Already flattened (stash / re-strip on read).
    if (item.bankOfferId != null && item.rewardText != null) {
      return {
        bankOfferId: String(item.bankOfferId).trim(),
        merchantName: merchantName,
        rewardText: item.rewardText == null ? '' : String(item.rewardText).trim(),
        expiryText: item.expiryText == null ? '' : String(item.expiryText).trim(),
        headline: item.headline == null ? '' : String(item.headline).trim(),
        rewardType: item.rewardType == null ? '' : String(item.rewardType).trim(),
        rewardRate: typeof item.rewardRate === 'number' ? item.rewardRate : null,
        rewardValue: typeof item.rewardValue === 'number' ? item.rewardValue : null,
        minimumSpend: typeof item.minimumSpend === 'number' ? item.minimumSpend : null,
        isActivated: item.isActivated === true,
      };
    }

    var expiry = item.expiration_date == null
      ? (item.expiryText == null ? '' : String(item.expiryText).trim())
      : String(item.expiration_date).trim();
    if (expiry === 'null') expiry = '';

    return {
      bankOfferId: id,
      merchantName: merchantName,
      rewardText: rewardText(item),
      expiryText: expiry,
      headline: item.headline == null ? '' : String(item.headline).trim(),
      rewardType: item.reward_type == null ? '' : String(item.reward_type).trim(),
      rewardRate: typeof item.reward_rate === 'number' ? item.reward_rate : null,
      rewardValue: typeof item.reward_value === 'number' ? item.reward_value : null,
      minimumSpend: typeof item.minimum_spend === 'number' ? item.minimum_spend : null,
      isActivated: item.is_activated === true,
    };
  }

  var offers = [];
  for (var i = 0; i < parsed.offers.length; i++) {
    var stripped = stripOffer(parsed.offers[i]);
    if (stripped) offers.push(stripped);
  }
  return { offers: offers };
}`;

export const stripBofaOffers = new Function(`return (${stripBofaOffersSource})`)();

const unwrapBofaPayloadSource = `function unwrapBofaPayload(parsed) {
  var skipKey = {
    accountId: 1, sessionToken: 1, cookie: 1, document: 1, frames: 1,
    parent: 1, top: 1, self: 1, window: 1, ReactNativeWebView: 1,
    location: 1, navigator: 1, history: 1, localStorage: 1, sessionStorage: 1,
  };

  function hostOf(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    if (!Array.isArray(value.offers)) return null;
    return value;
  }

  function walk(value, depth, seen) {
    if (!value || typeof value !== 'object') return null;
    if (typeof Node === 'function' && value instanceof Node) return null;
    if (seen.indexOf(value) !== -1) return null;
    seen.push(value);
    if (seen.length > 2500) return null;
    var host = hostOf(value);
    if (host) return host;
    if (depth > 7) return null;
    var keys = [];
    try { keys = Object.keys(value); } catch (e) { return null; }
    keys.sort(function(a, b) {
      function rank(key) {
        return /offer|merchant|deal|hub|welcome|basket|payload|data|response/i.test(key) ? 0 : 1;
      }
      return rank(a) - rank(b);
    });
    for (var i = 0; i < keys.length; i++) {
      if (seen.length > 2500) break;
      var key = keys[i];
      if (skipKey[key]) continue;
      var child;
      try { child = value[key]; } catch (e) { continue; }
      if (!child || typeof child !== 'object') continue;
      var found = walk(child, depth + 1, seen);
      if (found) return found;
    }
    return null;
  }

  return walk(parsed, 0, []);
}`;

// Installed before the deals page runs. Matching responses are reduced to
// offer fields only while on deals.merchant-rewards.com. Raw JSON never leaves.
export const buildBofaOfferCaptureJs = () => `
  (function() {
    try {
      if (window.__bofaOfferHookVersion === 2) return;
      var stripBofaOffers = ${stripBofaOffersSource};
      var unwrapBofaPayload = ${unwrapBofaPayloadSource};

      function onDealsHost() {
        try {
          var host = String((window.location && window.location.hostname) || '').toLowerCase();
          return host.indexOf('deals.merchant-rewards.com') !== -1
            || host.indexOf('merchant-rewards.com') !== -1;
        } catch (e) {
          return false;
        }
      }

      function remember(text) {
        if (!onDealsHost()) return;
        var parsed = JSON.parse(text);
        var unwrapped = unwrapBofaPayload(parsed);
        var stripped = stripBofaOffers(unwrapped);
        if (!stripped) {
          if (!window.__bofaLastOffers) window.__bofaHookError = 'unrecognized';
          return;
        }
        if (!Array.isArray(stripped.offers) || stripped.offers.length === 0) {
          if (!(window.__bofaLastOffers && window.__bofaLastOffers.offers
              && window.__bofaLastOffers.offers.length > 0)) {
            window.__bofaHookError = 'empty';
          }
          return;
        }
        // Merge later pages by bankOfferId so a short follow-up cannot drop ids.
        var prev = window.__bofaLastOffers && Array.isArray(window.__bofaLastOffers.offers)
          ? window.__bofaLastOffers.offers
          : [];
        var map = {};
        var order = [];
        function take(list) {
          for (var i = 0; i < list.length; i++) {
            var offer = list[i];
            var id = offer && offer.bankOfferId != null ? String(offer.bankOfferId).trim() : '';
            if (!id) continue;
            if (!map[id]) order.push(id);
            map[id] = offer;
          }
        }
        take(prev);
        take(stripped.offers);
        var offers = [];
        for (var j = 0; j < order.length; j++) offers.push(map[order[j]]);
        window.__bofaLastOffers = { offers: offers };
        window.__bofaHookError = '';
      }

      function watchUrl(url) {
        var value = String(url || '').toLowerCase();
        if (!value) return false;
        var absolute = value.indexOf('http://') === 0 || value.indexOf('https://') === 0;
        if (absolute) {
          if (value.indexOf('merchant-rewards.com') === -1) return false;
        } else if (!onDealsHost()) {
          return false;
        }
        return value.indexOf('offer') !== -1
          || value.indexOf('welcome-basket') !== -1
          || value.indexOf('/search') !== -1
          || value.indexOf('exclude_activated') !== -1
          || value.indexOf('hub') !== -1
          || value.indexOf('deal') !== -1;
      }

      function maybeRemember(text, requireUrlMatch, url) {
        var body = String(text || '');
        if (!body) {
          if (requireUrlMatch) window.__bofaHookError = 'silent';
          return;
        }
        if (requireUrlMatch
            || body.indexOf('"offers"') !== -1
            || body.indexOf('merchant_name') !== -1
            || body.indexOf('merchantName') !== -1) {
          try { remember(body); }
          catch (e) {
            if (requireUrlMatch || watchUrl(url)) window.__bofaHookError = 'unreadable';
          }
        }
      }

      function watchSend(xhr, url) {
        if (!watchUrl(url) && !onDealsHost()) return;
        xhr.addEventListener('load', function() {
          if (xhr.status < 200 || xhr.status >= 300) return;
          maybeRemember(xhr.responseText, watchUrl(url), url);
        });
      }

      var OrigXHR = window.XMLHttpRequest;
      var proto = OrigXHR && OrigXHR.prototype;
      if (proto && proto.open && proto.send && !proto.__bofaOfferHooked) {
        var protoOpen = proto.open;
        var protoSend = proto.send;
        proto.open = function(method, url) {
          try { this.__bofaUrl = url || ''; } catch (e) {}
          return protoOpen.apply(this, arguments);
        };
        proto.send = function() {
          try { watchSend(this, this.__bofaUrl); } catch (e) {}
          return protoSend.apply(this, arguments);
        };
        proto.__bofaOfferHooked = true;
      }

      function PatchedXHR() {
        var xhr = new OrigXHR();
        var url = '';
        var origOpen = xhr.open;
        var origSend = xhr.send;
        if (origOpen) {
          xhr.open = function(method, nextUrl) {
            url = nextUrl || '';
            return origOpen.apply(xhr, arguments);
          };
        }
        if (origSend) {
          xhr.send = function() {
            try { watchSend(xhr, url); } catch (e) {}
            return origSend.apply(xhr, arguments);
          };
        }
        return xhr;
      }
      if (OrigXHR) {
        PatchedXHR.prototype = OrigXHR.prototype;
        window.XMLHttpRequest = PatchedXHR;
      }

      if (window.fetch) {
        var origFetch = window.fetch;
        window.fetch = function(input, init) {
          var url = (typeof input === 'string' ? input : (input && input.url)) || '';
          var pending = origFetch.apply(window, arguments);
          return pending.then(function(response) {
            if (response.ok) {
              response.clone().text().then(function(text) {
                maybeRemember(text, watchUrl(url), url);
              });
            }
            return response;
          });
        };
      }
      window.__bofaOfferHookVersion = 2;
    } catch (e) {
      window.__bofaHookError = 'unreadable';
    }
  })();
  true;
`;

// Secure AuthHub Sign In — marketing homepage often paints blank / hides the
// SPA form in Android WebView; dogfood uses this URL for password login.
export const BOFA_ENTRY_URL = 'https://secure.bankofamerica.com/auth/signon/#/login';
// Manual dogfood path (2026-12-06): AuthHub Sign In → Rakesh navigates → Sync Offers.
// Auto goToOffers / brain SSO / INTENT is off until a WebView-safe token path exists.
export const BOFA_AUTO_NAV_ENABLED = false;
// Post-AuthHub SSO — public mobile brain path (Studio/Cap One-style channel=mobile).
// Private `…/brain/redirect.go?target=deals_newest` → accounts-home?msgId=ao_default_error
// in SyncWebView (shots 118–119). Bare /search → promotions (no token). Kept for later.
export const BOFA_SSO_URL =
  'https://secure.bankofamerica.com/myaccounts/public/brain/redirect.go'
  + '?target=deals_newest&screen=Deals:Entry&SortedBy=Newest&version=7.1.0&channel=mobile';
export const BOFA_SSO_FALLBACK_URLS = [
  BOFA_SSO_URL,
  'https://www.bankofamerica.com/deeplink/redirect.go'
    + '?target=deals_newest&screen=Deals:Entry&SortedBy=Newest&version=7.1.0',
];
// Full catalog (Rakesh 2026-12-06). Only after SSO. welcome-basket is teaser (~17).
export const BOFA_OFFERS_URL =
  'https://deals.merchant-rewards.com/search?exclude_activated_offers=true';

/**
 * Chrome Android UA without the WebView "; wv" marker. BoA AuthHub treats the
 * stock WebView UA as unsupported for passkey capability probes and then fails
 * password encryption init (processEncryption reading undefined.algo).
 */
export const BOFA_ANDROID_CHROME_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 6a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

/**
 * Before AuthHub runs: stub missing PublicKeyCredential so getPasskeyCapabilities
 * does not throw, and unhide #ah-first-factor-module-container (class "hide") so
 * User ID / Password paint without CDP. Password login only — no fake WebAuthn
 * create/get (those stay unsupported).
 */
export const buildBofaAuthCompatJs = () => `
  (function() {
    try {
      if (window.__bofaAuthCompatVersion === 1) return;
      window.__bofaAuthCompatVersion = 1;

      function emptyCapabilities() {
        return Promise.resolve({
          conditionalCreate: false,
          conditionalGet: false,
          hybridTransport: false,
          passkeyPlatformAuthenticator: false,
          userVerifyingPlatformAuthenticator: false,
        });
      }

      if (typeof window.PublicKeyCredential === 'undefined') {
        function PublicKeyCredential() {}
        PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = function() {
          return Promise.resolve(false);
        };
        PublicKeyCredential.isConditionalMediationAvailable = function() {
          return Promise.resolve(false);
        };
        PublicKeyCredential.getClientCapabilities = emptyCapabilities;
        window.PublicKeyCredential = PublicKeyCredential;
      } else if (typeof window.PublicKeyCredential.getClientCapabilities !== 'function') {
        window.PublicKeyCredential.getClientCapabilities = emptyCapabilities;
      }

      function unhideSignOn() {
        try {
          var node = document.getElementById('ah-first-factor-module-container');
          if (!node) return;
          if (node.classList && node.classList.contains('hide')) {
            node.classList.remove('hide');
          }
          if (node.style && (node.style.display === 'none' || node.getAttribute('hidden') != null)) {
            node.style.display = '';
            node.removeAttribute('hidden');
          }
        } catch (e) {}
      }

      unhideSignOn();
      if (typeof MutationObserver === 'function' && document.documentElement) {
        var obs = new MutationObserver(function() { unhideSignOn(); });
        obs.observe(document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['class', 'style', 'hidden'],
        });
        setTimeout(function() { try { obs.disconnect(); } catch (e) {} }, 20000);
      }
    } catch (e) {}
  })();
  true;
`;

/** True when the WebView URL is the merchant-rewards deals surface. */
export function isBofaDealsUrl(url) {
  const value = String(url || '').toLowerCase();
  if (!value) return false;
  return value.includes('deals.merchant-rewards.com')
    || value.includes('merchant-rewards.com');
}

/** Full search catalog (not welcome-basket teaser). Safe for auto-start / sync. */
export function isBofaCatalogUrl(url) {
  const value = String(url || '').toLowerCase();
  if (!value || !isBofaDealsUrl(value)) return false;
  return value.includes('/search');
}

/** Public promotions teaser — no cardholder token / no Load More. */
export function isBofaPromotionsUrl(url) {
  const value = String(url || '').toLowerCase();
  if (!value) return false;
  return value.includes('promotions.bankofamerica.com');
}

/** Brain / deeplink SSO bridge that should mint the merchant-rewards session. */
export function isBofaSsoUrl(url) {
  const value = String(url || '').toLowerCase();
  if (!value) return false;
  return value.includes('brain/redirect.go')
    || value.includes('deeplink/redirect.go')
    || value.includes('target=deals_newest')
    || value.includes('source=deals')
    || value.includes('source=offers');
}

/** AO dashboard hard-fail after private brain redirect (no merchant-rewards). */
export function isBofaAoErrorUrl(url) {
  const value = String(url || '').toLowerCase();
  if (!value) return false;
  return value.includes('ao_default_error')
    || value.includes('msgid=ao_default_error');
}

/** Mobile web deals shell — separate login jar; not AuthHub session SSO. */
export function isBofaMwebDealsUrl(url) {
  const value = String(url || '').toLowerCase();
  if (!value) return false;
  return value.includes('cavmwebbactouch')
    || value.includes('staticweb.bankofamerica.com');
}

/** Pick next SSO URL by attempt index; null when fallbacks exhausted. */
export function nextBofaSsoUrl(attemptIndex = 0, urls = BOFA_SSO_FALLBACK_URLS) {
  const list = Array.isArray(urls) && urls.length ? urls : BOFA_SSO_FALLBACK_URLS;
  const idx = Number(attemptIndex) || 0;
  if (idx < 0 || idx >= list.length) return null;
  return list[idx] || null;
}

/**
 * AuthHub / classic sign-on only — not accounts-home, brain SSO, or promotions.
 */
export function isBofaLoginUrl(url) {
  const value = String(url || '').toLowerCase();
  if (!value) return false;
  if (isBofaDealsUrl(value)) return false;
  if (isBofaSsoUrl(value)) return false;
  if (isBofaPromotionsUrl(value)) return false;
  if (value.includes('accounts-home')) return false;
  return value.includes('/auth/signon')
    || value.includes('/login/sign-in')
    || value.includes('/sign-in')
    || value.includes('/signin')
    || value.includes('/signon')
    || (value.includes('secure.bankofamerica.com')
      && (value.includes('/login') || value.includes('/signon') || value.includes('/auth/')))
    || value.includes('auth.bankofamerica.com');
}

/**
 * After AuthHub, send the session through BoA SSO (not bare /search).
 * Also recover from promotions bounce (unauthed catalog).
 */
export function shouldRedirectBofaToOffers(url, { signedIn = false } = {}) {
  const value = String(url || '').toLowerCase();
  if (!value) return false;
  if (!signedIn) return false;
  if (isBofaDealsUrl(value)) return false;
  if (isBofaLoginUrl(value)) return false;
  if (isBofaSsoUrl(value)) return false;
  if (isBofaPromotionsUrl(value)) return true;
  return value.includes('bankofamerica.com')
    || value.includes('accounts-home');
}

/** On merchant-rewards with a session, hop teaser/hub → /search catalog. */
export function shouldRedirectBofaToCatalog(url) {
  const value = String(url || '').toLowerCase();
  if (!value) return false;
  if (!isBofaDealsUrl(value)) return false;
  if (isBofaCatalogUrl(value)) return false;
  return true;
}

// Page probe: /search catalog vs teaser vs AuthHub vs promotions.
export const buildBofaOffersVisibleJs = () => `
  (function() {
    try {
      var href = String((window.location && window.location.href) || '').toLowerCase();
      var host = String((window.location && window.location.hostname) || '').toLowerCase();
      var text = document.body ? (document.body.innerText || '') : '';
      var onDealsHost = host.indexOf('deals.merchant-rewards.com') !== -1
        || host.indexOf('merchant-rewards.com') !== -1;
      var onPromotions = host.indexOf('promotions.bankofamerica.com') !== -1;
      var onSso = href.indexOf('brain/redirect.go') !== -1
        || href.indexOf('deeplink/redirect.go') !== -1
        || href.indexOf('target=deals_newest') !== -1
        || href.indexOf('source=deals') !== -1;
      // Gate sync/auto-start to the full search catalog only — not welcome-basket.
      var onOffers = onDealsHost && href.indexOf('/search') !== -1;
      // AuthHub / password form only — not accounts-home or brain SSO.
      var onLoginForm = !onDealsHost && !onPromotions && !onSso && (
        href.indexOf('/auth/signon') !== -1
        || href.indexOf('/login/sign-in') !== -1
        || href.indexOf('/sign-in') !== -1
        || href.indexOf('/signin') !== -1
        || href.indexOf('/signon') !== -1
        || host.indexOf('auth.bankofamerica.com') !== -1
        || ((/user\\s*id/i.test(text) || /online\\s*id/i.test(text)) && /password/i.test(text))
      );
      var signedIn = (/log\\s*out/i.test(text) || /sign\\s*off/i.test(text) || /sign\\s*out/i.test(text))
        && !onLoginForm;
      // Deals host without a login prompt ≈ cardholder session for catalog hop.
      if (!signedIn && onDealsHost && !onLoginForm) signedIn = true;
      // accounts-home / post-MFA shells without password fields.
      if (!signedIn && !onLoginForm && !onPromotions
          && (href.indexOf('accounts-home') !== -1 || href.indexOf('bankofamerica.com') !== -1)
          && !((/user\\s*id/i.test(text) || /online\\s*id/i.test(text)) && /password/i.test(text))) {
        if (/accounts|overview|dashboard|sign\\s*off|log\\s*out/i.test(text)) signedIn = true;
      }
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'BOFA_PAGE_STATE',
          onOffers: !!onOffers,
          signedIn: !!signedIn,
          onLoginForm: !!onLoginForm,
          onPromotions: !!onPromotions,
          onSso: !!onSso,
        }));
        if (onOffers) {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'BOFA_ON_OFFERS',
            signedIn: !!signedIn,
          }));
        }
      }
    } catch (e) {}
  })();
  true;
`;

// Prefer in-sheet browser continue on Brain INTENT interstitial.
// Never hop to defaultMwebURL (staticweb cavmwebbactouch) — separate cookie jar.
export const buildBofaSsoAssistJs = () => `
  (function() {
    try {
      var href = String((window.location && window.location.href) || '').toLowerCase();
      var html = '';
      try { html = String((document.documentElement && document.documentElement.outerHTML) || ''); } catch (e) {}
      var assist = href.indexOf('brain/redirect') !== -1
        || href.indexOf('deeplink') !== -1
        || href.indexOf('deeplinkingsolution') !== -1
        || /deepLinkingSolution\\s*=\\s*'INTENT'|brainAppSolnInt_ftl/i.test(html);
      if (!assist) return;
      // Click Continue / Open in browser if the interstitial exposes it.
      var nodes = document.querySelectorAll('a, button, [role="button"], input[type="button"], input[type="submit"]');
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i];
        var t = String(el.textContent || el.value || el.getAttribute('aria-label') || '')
          .replace(/\\s+/g, ' ').trim();
        var link = String(el.href || '');
        if (/intent:/i.test(link)) continue;
        if (/continue\\s*(in\\s*)?(browser|web|online)|use\\s*(the\\s*)?browser|open\\s*in\\s*browser|proceed\\s*(online|here)|continue\\s*here|skip\\s*to\\s*web/i.test(t)) {
          try { el.click(); } catch (e) {}
          if (window.ReactNativeWebView) {
            window.ReactNativeWebView.postMessage(JSON.stringify({
              type: 'BOFA_SSO_ASSIST',
              action: 'click_continue',
              label: t.slice(0, 80),
            }));
          }
          return;
        }
      }
      // Parse defaultMwebURL only to report — do not navigate there (loses AuthHub).
      var m = html.match(/defaultMwebURL\\s*=\\s*'([^']+)'/);
      var mweb = m && m[1] ? m[1] : '';
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'BOFA_SSO_ASSIST',
          action: 'intent_blocked',
          mweb: String(mweb).slice(0, 180),
          hasIntent: true,
        }));
      }
    } catch (e) {}
  })();
  true;
`;

export const BOFA_CAPTURE_READY_TIMEOUT_MS = 8000;
export const BOFA_CAPTURE_POLL_MS = 150;
export const BOFA_EXPAND_MAX_CLICKS = 80;

const bofaCaptureBodySource = `
      var stripBofaOffers = ${stripBofaOffersSource};
      var unwrapBofaPayload = ${unwrapBofaPayloadSource};

      function onDealsHost() {
        try {
          var host = String((window.location && window.location.hostname) || '').toLowerCase();
          var href = String((window.location && window.location.href) || '').toLowerCase();
          return host.indexOf('deals.merchant-rewards.com') !== -1
            || host.indexOf('merchant-rewards.com') !== -1
            || href.indexOf('welcome-basket') !== -1;
        } catch (e) {
          return false;
        }
      }

      function usable(value) {
        return stripBofaOffers(unwrapBofaPayload(value));
      }

      function hasOffers(payload) {
        if (!payload || !Array.isArray(payload.offers)) return false;
        for (var i = 0; i < payload.offers.length; i++) {
          var id = payload.offers[i] && payload.offers[i].bankOfferId;
          if (id != null && String(id).trim() !== '') return true;
        }
        return false;
      }

      function fromFrames(win, doc) {
        var frameList = [];
        try {
          var framed = win.frames;
          var count = framed && framed.length || 0;
          for (var i = 0; i < count; i++) {
            try { frameList.push(framed[i]); } catch (e) {}
          }
        } catch (e) {}
        if (doc && typeof doc.querySelectorAll === 'function') {
          try {
            var iframes = doc.querySelectorAll('iframe');
            for (var j = 0; j < iframes.length; j++) {
              try { if (iframes[j].contentWindow) frameList.push(iframes[j].contentWindow); } catch (e) {}
            }
          } catch (e) {}
        }
        for (var f = 0; f < frameList.length; f++) {
          try {
            var found = usable(frameList[f]);
            if (found && hasOffers(found)) return found;
          } catch (e) {}
        }
        return null;
      }

      function resolveStash() {
        if (!onDealsHost()) return null;
        var stash = window.__bofaLastOffers && Array.isArray(window.__bofaLastOffers.offers)
          ? stripBofaOffers(window.__bofaLastOffers)
          : null;
        if (!stash || !hasOffers(stash)) {
          try { stash = usable(window); } catch (e) { stash = null; }
        }
        if (!stash || !hasOffers(stash)) {
          try { stash = fromFrames(window, document); } catch (e) { stash = null; }
        }
        return stash && hasOffers(stash) ? stash : null;
      }

      function bofaCaptureReady() {
        return onDealsHost() && !!resolveStash();
      }

      function runBofaCapture() {
        if (!onDealsHost()) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'BOFA_CAPTURE_UNAVAILABLE' }));
          return;
        }
        var stash = resolveStash();
        if (!stash) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'BOFA_CAPTURE_UNAVAILABLE' }));
          return;
        }
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'BOFA_OFFERS',
          offers: stash,
        }));
      }
`;

export const buildBofaReadJs = () => `
  (function() {
    try {
      ${bofaCaptureBodySource}
      runBofaCapture();
    } catch (e) {
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'BOFA_CAPTURE_UNAVAILABLE',
      }));
    }
  })();
  true;
`;

export const buildBofaCaptureWhenReadyJs = (
  timeoutMs = BOFA_CAPTURE_READY_TIMEOUT_MS,
  intervalMs = BOFA_CAPTURE_POLL_MS,
) => `
  (async function() {
    try {
      ${bofaCaptureBodySource}
      if (!onDealsHost()) {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'BOFA_CAPTURE_UNAVAILABLE',
        }));
        return;
      }
      var started = Date.now();
      while (Date.now() - started < ${timeoutMs}) {
        if (bofaCaptureReady()) {
          runBofaCapture();
          return;
        }
        await new Promise(function(resolve) { setTimeout(resolve, ${intervalMs}); });
      }
      if (bofaCaptureReady()) {
        runBofaCapture();
        return;
      }
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'BOFA_CAPTURE_UNAVAILABLE',
      }));
    } catch (e) {
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'BOFA_CAPTURE_UNAVAILABLE',
      }));
    }
  })();
  true;
`;

// Cap One pattern: click Load More / View More until gone; XHR hook merges pages.
export const buildBofaExpandOffersJs = (maxClicks = BOFA_EXPAND_MAX_CLICKS) => `
  (function() {
    var MAX_CLICKS = ${maxClicks};
    function sleep(ms) {
      return new Promise(function(resolve) { setTimeout(resolve, ${'ms'}); });
    }
    function findMoreButton() {
      var nodes = document.querySelectorAll('button, a, [role="button"], div, span');
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i];
        var text = String(el.textContent || '').replace(/\\s+/g, ' ').trim();
        var label = String(el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim();
        var hay = text || label;
        if (/^(view|load)\\s*more(\\s+(offers|results|deals))?$/i.test(hay)) return el;
        if (/^(view|load)\\s*more(\\s+(offers|results|deals))?$/i.test(label)) return el;
      }
      return null;
    }
    function clickLikeBookmarklet(el) {
      if (!el) return;
      try {
        el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      } catch (e) {}
      var clicked = false;
      try {
        for (var key in el) {
          if (!key || key.indexOf('__react') !== 0) continue;
          var props = el[key];
          var handler = props && (props.onClick
            || (props.memoizedProps && props.memoizedProps.onClick));
          if (typeof handler === 'function') {
            handler({ preventDefault: function() {}, stopPropagation: function() {} });
            clicked = true;
            break;
          }
        }
      } catch (e) {}
      if (!clicked) {
        try { el.click(); } catch (e) {}
      }
    }
    function stashCount() {
      return (window.__bofaLastOffers && window.__bofaLastOffers.offers
        && window.__bofaLastOffers.offers.length) || 0;
    }
    async function expand() {
      var clicks = 0;
      var before = stashCount();
      var stagnant = 0;
      while (clicks < MAX_CLICKS) {
        try { window.scrollTo(0, document.body.scrollHeight); } catch (e) {}
        var button = findMoreButton();
        if (!button) break;
        clicks += 1;
        var countBeforeClick = stashCount();
        try { button.scrollIntoView({ block: 'center' }); } catch (e) {}
        await sleep(400);
        clickLikeBookmarklet(button);
        var waited = 0;
        while (waited < 16) {
          await sleep(350);
          waited += 1;
          if (stashCount() > countBeforeClick) break;
          if (findMoreButton() && findMoreButton() !== button) break;
        }
        if (stashCount() <= countBeforeClick) {
          stagnant += 1;
          if (stagnant >= 3 && !findMoreButton()) break;
          if (stagnant >= 6) break;
        } else {
          stagnant = 0;
        }
      }
      var after = stashCount();
      try {
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'BOFA_EXPAND_STATUS',
            clicks: clicks,
            stashBefore: before,
            stashAfter: after,
          }));
        }
      } catch (e) {}
      return clicks;
    }
    window.__bofaExpandOffers = expand;
  })();
  true;
`;

// Wait for first stash page, expand Load More / View More, then post merged BOFA_OFFERS.
export const buildBofaExpandThenReadJs = (
  timeoutMs = BOFA_CAPTURE_READY_TIMEOUT_MS,
  intervalMs = BOFA_CAPTURE_POLL_MS,
  maxClicks = BOFA_EXPAND_MAX_CLICKS,
) => `
  (async function() {
    try {
      ${bofaCaptureBodySource}
      if (!onDealsHost()) {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'BOFA_CAPTURE_UNAVAILABLE',
        }));
        return;
      }
      var started = Date.now();
      while (Date.now() - started < ${timeoutMs}) {
        if (bofaCaptureReady()) break;
        await new Promise(function(resolve) { setTimeout(resolve, ${intervalMs}); });
      }
      ${buildBofaExpandOffersJs(maxClicks)}
      var expand = window.__bofaExpandOffers;
      if (typeof expand === 'function') {
        try { await expand(); } catch (e) {}
      }
      if (bofaCaptureReady()) {
        runBofaCapture();
        return;
      }
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'BOFA_CAPTURE_UNAVAILABLE',
      }));
    } catch (e) {
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'BOFA_CAPTURE_UNAVAILABLE',
      }));
    }
  })();
  true;
`;
