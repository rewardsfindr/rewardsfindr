// ─────────────────────────────────────────────
// CAPITAL ONE SYNC — JS injection strings
//
// Offers feed on capitaloneoffers.com loads { cursor, data[] }.
// The hook stores offer fields from the page's natural /feed/<token>
// response (stash-first). Sync then paces same-origin GETs to that
// observed list URL with Cap One's own `cursor` query param — no
// "View More" click spam. Empty / 429 never wipes a good stash.
// Activate APIs are never called.
// ─────────────────────────────────────────────

const stripCapitalOneOffersSource = `function stripCapitalOneOffers(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  if (!Array.isArray(parsed.data)) return null;

  function sourcesKey(list) {
    if (!Array.isArray(list)) return '';
    var cleaned = [];
    for (var i = 0; i < list.length; i++) {
      var value = list[i] == null ? '' : String(list[i]).trim().toLowerCase();
      if (!value) continue;
      if (cleaned.indexOf(value) === -1) cleaned.push(value);
    }
    cleaned.sort();
    return cleaned.join('+');
  }

  function rewardText(tile) {
    if (!tile || typeof tile !== 'object') return '';
    var button = tile.buttonText == null ? '' : String(tile.buttonText).trim();
    var rate = tile.rateText == null ? '' : String(tile.rateText).trim();
    if (/shop\\s*now|explore|learn\\s*more|see\\s*offers/i.test(button) && rate) return rate;
    if (button) return button;
    return rate;
  }

  function expiryFromProse(tile) {
    if (!tile || typeof tile !== 'object') return '';
    var blobs = [
      tile.subText, tile.headingText, tile.text, tile.buttonText, tile.rateText,
    ];
    for (var i = 0; i < blobs.length; i++) {
      var text = blobs[i] == null ? '' : String(blobs[i]);
      if (!text) continue;
      var match = text.match(/offer\\s+ends?\\s+([A-Za-z]+\\s+\\d{1,2},?\\s*\\d{4})/i)
        || text.match(/ends?\\s+([A-Za-z]+\\s+\\d{1,2},?\\s*\\d{4})/i)
        || text.match(/expires?\\s+([A-Za-z]+\\s+\\d{1,2},?\\s*\\d{4})/i);
      if (match) return String(match[1]).trim();
    }
    return '';
  }

  function stripTile(tile, sourceHint) {
    if (!tile || typeof tile !== 'object' || Array.isArray(tile)) return null;
    var tileType = tile.type == null ? '' : String(tile.type).trim();
    if (/^promotedaffiliate$/i.test(tileType)) return null;

    var merchantTLD = tile.merchantTLD == null ? '' : String(tile.merchantTLD).trim().toLowerCase();
    var merchantName = tile.merchantDisplayName == null ? '' : String(tile.merchantDisplayName).trim();
    if (!merchantTLD || !merchantName) return null;

    var source = tileType
      ? tileType.toLowerCase()
      : (sourceHint ? String(sourceHint).toLowerCase() : 'standard');
    var sources = sourcesKey(tile.offerSources);
    if (!sources) return null;

    return {
      bankOfferId: merchantTLD + '|' + source + '|' + sources,
      merchantTLD: merchantTLD,
      merchantName: merchantName,
      type: source,
      channel: tile.text == null ? '' : String(tile.text).trim(),
      rewardText: rewardText(tile),
      offerSources: Array.isArray(tile.offerSources)
        ? tile.offerSources.map(function(s) { return String(s || '').trim(); }).filter(Boolean)
        : [],
      expiryText: expiryFromProse(tile),
      isActivated: false,
    };
  }

  function collect(list, sourceHint, out) {
    if (!Array.isArray(list)) return;
    for (var i = 0; i < list.length; i++) {
      var tile = list[i];
      if (!tile || typeof tile !== 'object') continue;
      var tileType = tile.type == null ? '' : String(tile.type).trim();
      if (/^carousel$/i.test(tileType) && Array.isArray(tile.tiles)) {
        collect(tile.tiles, 'carousel', out);
        continue;
      }
      var stripped = stripTile(tile, sourceHint || tileType || 'standard');
      if (stripped) out.push(stripped);
    }
  }

  var offers = [];
  collect(parsed.data, '', offers);
  return { offers: offers };
}`;

export const stripCapitalOneOffers = new Function(`return (${stripCapitalOneOffersSource})`)();

const unwrapCapitalOnePayloadSource = `function unwrapCapitalOnePayload(parsed) {
  var skipKey = {
    document: 1, frames: 1, parent: 1, top: 1, self: 1, window: 1,
    ReactNativeWebView: 1, location: 1, navigator: 1, history: 1,
    localStorage: 1, sessionStorage: 1, cursor: 1,
  };

  function hostOf(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    if (!Array.isArray(value.data)) return null;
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
        return /offer|feed|tile|state|store|payload|data|response/i.test(key) ? 0 : 1;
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

// Installed before the offers page runs. A matching feed response is
// reduced to offer fields. The raw response never leaves the page.
// Watches Cap One's own /feed/<token> traffic and records the last list
// URL + response cursor so Sync can pace authenticated cursor pages.
export const buildCapitalOneOfferCaptureJs = () => `
  (function() {
    try {
      if (window.__capOneOfferHookVersion === 6) return;
      var stripCapitalOneOffers = ${stripCapitalOneOffersSource};
      var unwrapCapitalOnePayload = ${unwrapCapitalOnePayloadSource};

      function mergeOfferPages(existing, incoming) {
        var seen = {};
        var out = [];
        function add(list) {
          if (!Array.isArray(list)) return;
          for (var i = 0; i < list.length; i++) {
            var offer = list[i];
            if (!offer || !offer.bankOfferId) continue;
            var id = String(offer.bankOfferId);
            if (seen[id]) continue;
            seen[id] = 1;
            out.push(offer);
          }
        }
        add(existing);
        add(incoming);
        return { offers: out };
      }

      function remember(text) {
        var parsed = JSON.parse(text);
        var unwrapped = unwrapCapitalOnePayload(parsed);
        var stripped = stripCapitalOneOffers(unwrapped);
        if (!stripped) {
          window.__capOneHookError = 'unrecognized';
          return;
        }
        // Never stash/wipe on empty (rate-limit silent). Merge later
        // non-empty cursor pages by bankOfferId.
        if (!Array.isArray(stripped.offers) || stripped.offers.length === 0) {
          if (!(window.__capOneLastOffers && window.__capOneLastOffers.offers
              && window.__capOneLastOffers.offers.length > 0)) {
            window.__capOneHookError = 'empty';
          }
          return;
        }
        if (unwrapped && unwrapped.cursor != null && String(unwrapped.cursor).trim() !== '') {
          window.__capOneLastCursor = String(unwrapped.cursor);
        }
        if (window.__capOneLastOffers && Array.isArray(window.__capOneLastOffers.offers)
            && window.__capOneLastOffers.offers.length > 0) {
          window.__capOneLastOffers = mergeOfferPages(
            window.__capOneLastOffers.offers,
            stripped.offers
          );
        } else {
          window.__capOneLastOffers = stripped;
        }
        window.__capOneHookError = '';
      }

      function onOffersHost() {
        try {
          var host = String((window.location && window.location.hostname) || '').toLowerCase();
          return host.indexOf('capitaloneoffers.com') !== -1;
        } catch (e) {
          return false;
        }
      }

      function watchUrl(url) {
        var value = String(url || '').toLowerCase();
        if (!value) return false;
        // Absolute list URLs include the host; mobile SPAs often use relative /feed/<token>.
        var absolute = value.indexOf('http://') === 0 || value.indexOf('https://') === 0;
        if (absolute) {
          if (value.indexOf('capitaloneoffers.com') === -1) return false;
        } else if (!onOffersHost()) {
          return false;
        }
        // List XHR: /feed/<opaqueSessionToken>?… — not the HTML page /feed?
        try {
          var path = value.split('?')[0];
          var marker = path.indexOf('/feed/');
          if (marker === -1) return false;
          var after = path.slice(marker + '/feed/'.length).replace(/\\/+$/, '');
          return after.length > 0 && after.indexOf('/') === -1;
        } catch (e) {
          return value.indexOf('/feed/') !== -1;
        }
      }

      function maybeRemember(text, requireUrlMatch, url) {
        var body = String(text || '');
        if (!body) {
          if (requireUrlMatch) window.__capOneHookError = 'silent';
          return;
        }
        if (requireUrlMatch || body.indexOf('merchantTLD') !== -1 || body.indexOf('merchantDisplayName') !== -1) {
          try { remember(body); }
          catch (e) {
            if (requireUrlMatch || watchUrl(url)) window.__capOneHookError = 'unreadable';
          }
        }
      }

      function noteFeedRequest(url, status) {
        try { window.__capOneLastFeedStatus = status; } catch (e) {}
        if (status === 429) return;
        if (status < 200 || status >= 300) return;
        try {
          if (url) window.__capOneLastFeedUrl = String(url);
        } catch (e) {}
      }

      function watchSend(xhr, url) {
        if (!watchUrl(url)) return;
        xhr.addEventListener('load', function() {
          noteFeedRequest(url, xhr.status);
          if (xhr.status < 200 || xhr.status >= 300) return;
          maybeRemember(xhr.responseText, true, url);
        });
      }

      var OrigXHR = window.XMLHttpRequest;
      var proto = OrigXHR && OrigXHR.prototype;
      if (proto && proto.open && proto.send && !proto.__capOneOfferHooked) {
        var protoOpen = proto.open;
        var protoSend = proto.send;
        proto.open = function(method, url) {
          try { this.__capOneUrl = url || ''; } catch (e) {}
          return protoOpen.apply(this, arguments);
        };
        proto.send = function() {
          try { watchSend(this, this.__capOneUrl); } catch (e) {}
          return protoSend.apply(this, arguments);
        };
        proto.__capOneOfferHooked = true;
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
          if (!watchUrl(url)) return pending;
          return pending.then(function(response) {
            try { noteFeedRequest(url, response && response.status); } catch (e) {}
            if (response && response.ok) {
              response.clone().text().then(function(text) {
                maybeRemember(text, true, url);
              });
            }
            return response;
          });
        };
      }
      window.__capOneOfferHookVersion = 6;
    } catch (e) {
      window.__capOneHookError = 'unreadable';
    }
  })();
  true;
`;

// Pace authenticated GETs to Cap One's own /feed/<token> list URL using the
// response `cursor` as the next `cursor` query param. No View More click spam.
// Empty / 429 stop paging and keep any good stash. Light DOM scrape once at end.
export const buildCapitalOneExpandOffersJs = () => `
  (function() {
    var MAX_PAGES = 40;
    var PAGE_DELAY_MS = 1500;
    var RATE_LIMIT_BASE_MS = 4000;
    var RATE_LIMIT_MAX_MS = 20000;
    var MAX_429 = 4;
    var FIRST_PAGE_WAIT_TICKS = 24;

    function sleep(ms) {
      return new Promise(function(resolve) { setTimeout(resolve, ms); });
    }

    function stashCount() {
      return (window.__capOneLastOffers && window.__capOneLastOffers.offers
        && window.__capOneLastOffers.offers.length) || 0;
    }

    function withCursor(url, cursor) {
      var raw = String(url || '');
      var next = String(cursor || '');
      if (!raw || !next) return raw;
      try {
        var absolute = raw.indexOf('http://') === 0 || raw.indexOf('https://') === 0;
        var parsed = absolute ? new URL(raw) : new URL(raw, window.location.href);
        parsed.searchParams.set('cursor', next);
        if (absolute) return parsed.toString();
        return parsed.pathname + parsed.search + (parsed.hash || '');
      } catch (e) {
        var stripped = raw.replace(/([?&])cursor=[^&]*/i, '$1').replace(/[?&]$/, '');
        var join = stripped.indexOf('?') === -1 ? '?' : '&';
        return stripped + join + 'cursor=' + encodeURIComponent(next);
      }
    }

    function scrapeDomOffers() {
      var tiles = document.querySelectorAll('div[data-testid^="feed-tile-"]');
      var offers = [];
      for (var i = 0; i < tiles.length; i++) {
        var tile = tiles[i];
        var full = String(tile.textContent || '');
        var miles = '';
        var milesEl = tile.querySelector('.font-semibold') || tile.querySelector('.text-2xl');
        if (milesEl) miles = String(milesEl.textContent || '').trim();
        if (!miles || miles.indexOf('$') !== -1 || miles.length > 20) {
          var match = full.match(/(up to\\s*)?([\\d,]+\\.?\\d*)\\s*(%|x|miles|points)/i);
          if (match) {
            miles = ((match[1] || '') + match[2] + ' ' + match[3]).replace(/\\s+/g, ' ').trim();
          } else {
            miles = '';
          }
        }
        var merchantName = 'Unknown';
        var merchantTLD = '';
        var img = tile.querySelector('img');
        if (img) {
          var alt = img.getAttribute('alt');
          if (alt && alt.toLowerCase().indexOf('logo') === -1) merchantName = alt.trim();
          try {
            var src = img.getAttribute('src') || '';
            var domainMatch = src.match(/[?&]domain=([^&]+)/i);
            if (domainMatch) {
              merchantTLD = decodeURIComponent(domainMatch[1]).toLowerCase();
              if (merchantName === 'Unknown') {
                var parts = merchantTLD.split('.');
                var namePart = parts.length > 1 ? parts[parts.length - 2] : parts[0];
                merchantName = namePart.charAt(0).toUpperCase() + namePart.slice(1);
              }
            }
          } catch (e) {}
        }
        if (!merchantTLD && merchantName !== 'Unknown') {
          merchantTLD = merchantName.toLowerCase().replace(/[^a-z0-9]+/g, '') + '.com';
        }
        if (!merchantTLD || !miles) continue;
        var lower = full.toLowerCase();
        var channel = 'Online';
        if (lower.indexOf('in-store') !== -1) {
          channel = lower.indexOf('online') !== -1 ? 'In-Store & Online' : 'In-Store';
        } else if (lower.indexOf('in-app') !== -1) {
          channel = 'In-App';
        }
        offers.push({
          bankOfferId: merchantTLD + '|dom|' + miles.toLowerCase().replace(/\\s+/g, ''),
          merchantTLD: merchantTLD,
          merchantName: merchantName,
          type: 'dom',
          channel: channel,
          rewardText: miles,
          offerSources: ['dom'],
          expiryText: '',
          isActivated: false,
        });
      }
      return { offers: offers };
    }

    function mergeDomIntoStash() {
      var scraped = scrapeDomOffers();
      if (!scraped.offers.length) return scraped.offers.length;
      if (!window.__capOneLastOffers || !Array.isArray(window.__capOneLastOffers.offers)) {
        window.__capOneLastOffers = scraped;
        return scraped.offers.length;
      }
      var seen = {};
      var out = [];
      function add(list) {
        for (var i = 0; i < list.length; i++) {
          var o = list[i];
          if (!o || !o.bankOfferId) continue;
          var id = String(o.bankOfferId);
          if (seen[id]) continue;
          seen[id] = 1;
          out.push(o);
        }
      }
      add(window.__capOneLastOffers.offers);
      add(scraped.offers);
      window.__capOneLastOffers = { offers: out };
      return out.length;
    }

    async function pageFeed() {
      var pages = 0;
      var rateLimits = 0;
      var before = stashCount();
      var seenCursors = {};

      // Soft wait for the page's natural first /feed/<token> hit (stash-first).
      var waited = 0;
      while (waited < FIRST_PAGE_WAIT_TICKS
          && (!window.__capOneLastFeedUrl || !window.__capOneLastCursor || stashCount() === 0)) {
        await sleep(250);
        waited += 1;
      }

      while (pages < MAX_PAGES) {
        var cursor = window.__capOneLastCursor ? String(window.__capOneLastCursor) : '';
        var baseUrl = window.__capOneLastFeedUrl ? String(window.__capOneLastFeedUrl) : '';
        if (!baseUrl || !cursor) break;
        if (seenCursors[cursor]) break;
        seenCursors[cursor] = 1;

        var nextUrl = withCursor(baseUrl, cursor);
        if (!nextUrl) break;

        await sleep(PAGE_DELAY_MS);
        var countBefore = stashCount();
        var resp = null;
        try {
          // Always window.fetch so the offer hook (and WebView cookies) apply.
          resp = await window.fetch(nextUrl, {
            credentials: 'include',
            headers: { Accept: 'application/json' },
          });
        } catch (e) {
          break;
        }

        if (resp && resp.status === 429) {
          rateLimits += 1;
          if (rateLimits > MAX_429) break;
          var backoff = Math.min(RATE_LIMIT_MAX_MS, RATE_LIMIT_BASE_MS * rateLimits);
          await sleep(backoff);
          try { delete seenCursors[cursor]; } catch (e) {}
          continue;
        }

        if (!resp || !resp.ok) break;

        // Hooked fetch merges into __capOneLastOffers; give remember a tick.
        await sleep(80);
        pages += 1;
        rateLimits = 0;

        if (stashCount() <= countBefore) break;
        var nextCursor = window.__capOneLastCursor ? String(window.__capOneLastCursor) : '';
        if (!nextCursor || nextCursor === cursor) break;
      }

      // One DOM pass only — never click View More in a loop.
      try { mergeDomIntoStash(); } catch (e) {}

      var after = stashCount();
      try {
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'CAPONE_EXPAND_STATUS',
            clicks: pages,
            pages: pages,
            rateLimits: rateLimits,
            stashBefore: before,
            stashAfter: after,
            domTiles: document.querySelectorAll('div[data-testid^="feed-tile-"]').length,
          }));
        }
      } catch (e) {}
      return pages;
    }

    window.__capOneExpandOffers = pageFeed;
    window.__capOneScrapeDomOffers = scrapeDomOffers;
    window.__capOneWithCursor = withCursor;
  })();
  true;
`;

// Probe the Cap One feed chrome for a card picker / switcher and report labels.
export const buildCapitalOneDetectCardsJs = () => `
  (function() {
    try {
      var cards = [];
      var seen = {};
      function add(label, selected) {
        var name = String(label || '').replace(/\\s+/g, ' ').trim();
        if (!name || name.length < 3 || name.length > 80) return;
        if (/sign\\s*in|view more|category|filter|activate|offers for you/i.test(name)) return;
        var key = name.toLowerCase();
        if (seen[key]) return;
        seen[key] = 1;
        cards.push({ label: name, selected: !!selected });
      }
      var selects = document.querySelectorAll('select');
      for (var s = 0; s < selects.length; s++) {
        var opts = selects[s].options || [];
        for (var o = 0; o < opts.length; o++) {
          add(opts[o].text, opts[o].selected);
        }
      }
      var nodes = document.querySelectorAll(
        '[data-testid*="card"], [data-testid*="Card"], [aria-label*="card"], [aria-label*="Card"], button, [role="option"], [role="menuitem"]'
      );
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i];
        var text = String(el.getAttribute('aria-label') || el.textContent || '')
          .replace(/\\s+/g, ' ').trim();
        if (!/(\\d{4}|venture|savor|quark|spark|platinum|quicksilver|cash|miles)/i.test(text)) continue;
        var selected = el.getAttribute('aria-selected') === 'true'
          || /selected|current|active/i.test(String(el.className || ''));
        add(text, selected);
      }
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'CAPONE_CARDS',
          cards: cards,
          href: String((window.location && window.location.href) || ''),
        }));
      }
    } catch (e) {}
  })();
  true;
`;

// Pace cursor pages, then post CAPONE_OFFERS from the merged stash.
export const buildCapitalOneExpandThenReadJs = () => `
  (function() {
    try {
      try { sessionStorage.removeItem('__capOneReloadForSync'); } catch (e) {}
      ${buildCapitalOneExpandOffersJs()}
      function runRead() {
        ${buildCapitalOneReadJs()}
      }
      var expand = window.__capOneExpandOffers;
      if (typeof expand !== 'function') {
        runRead();
        return;
      }
      expand().then(function() { runRead(); }).catch(function() { runRead(); });
    } catch (e) {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'CAPONE_CAPTURE_UNAVAILABLE' }));
    }
  })();
  true;
`;

// Sync press helper: paced cursor page+read if stash already warm; otherwise
// soft-reload once (sessionStorage flag survives the reload) so the first
// feed XHR can be caught after Cloudflare. loadEnd then pages+reads.
export const buildCapitalOneSyncReadOrReloadJs = () => `
  (function() {
    try {
      var reloadKey = '__capOneReloadForSync';
      var alreadyReloaded = false;
      try { alreadyReloaded = sessionStorage.getItem(reloadKey) === '1'; } catch (e) {}
      if (alreadyReloaded) {
        try { sessionStorage.removeItem(reloadKey); } catch (e) {}
        ${buildCapitalOneExpandThenReadJs()}
        return;
      }
      var ready = window.__capOneLastOffers && Array.isArray(window.__capOneLastOffers.offers)
        && window.__capOneLastOffers.offers.length > 0;
      if (ready) {
        ${buildCapitalOneExpandThenReadJs()}
        return;
      }
      try { sessionStorage.setItem(reloadKey, '1'); } catch (e) {}
      window.location.reload();
    } catch (e) {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'CAPONE_CAPTURE_UNAVAILABLE' }));
    }
  })();
  true;
`;

// Tells the app the Capital One offers feed chrome is on screen.
export const buildCapitalOneOffersVisibleJs = () => `
  (function() {
    try {
      var href = String((window.location && window.location.href) || '').toLowerCase();
      var text = document.body ? (document.body.innerText || '') : '';
      // Feed host only — /login and /authenticate are not the offers surface.
      var onLoginWall = href.indexOf('/login') !== -1 || href.indexOf('/signin') !== -1
        || href.indexOf('/authenticate') !== -1;
      var onOffers = href.indexOf('capitaloneoffers.com') !== -1 && !onLoginWall
        && (href.indexOf('/feed') !== -1 || /additional offers for you|added to card/i.test(text));
      var markers = !onLoginWall && /additional offers for you|added to card/i.test(text);
      if ((onOffers || markers) && window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'CAPONE_ON_OFFERS',
          signedIn: onOffers || markers,
        }));
      }
    } catch (e) {}
  })();
  true;
`;

// Posts offer fields from the feed stash, or from a same-origin
// window/frame that already holds the list. Never fetches /feed again.
// Raw bank JSON never leaves the page.
export const buildCapitalOneReadJs = () => `
  (function() {
    try {
      var stripCapitalOneOffers = ${stripCapitalOneOffersSource};
      var unwrapCapitalOnePayload = ${unwrapCapitalOnePayloadSource};

      function hasOffers(payload) {
        if (!payload || !Array.isArray(payload.offers)) return false;
        for (var i = 0; i < payload.offers.length; i++) {
          var id = payload.offers[i] && payload.offers[i].bankOfferId;
          if (id != null && String(id).trim() !== '') return true;
        }
        return false;
      }

      function usable(value) {
        var stripped = stripCapitalOneOffers(unwrapCapitalOnePayload(value));
        if (!hasOffers(stripped)) return null;
        return stripped;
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
            if (found) return found;
          } catch (e) {}
        }
        return null;
      }

      var stash = null;
      if (window.__capOneLastOffers && Array.isArray(window.__capOneLastOffers.offers)
          && window.__capOneLastOffers.offers.length > 0) {
        stash = {
          offers: window.__capOneLastOffers.offers.filter(function(o) {
            return o && o.bankOfferId && o.merchantName;
          }),
        };
      }
      if (!hasOffers(stash)) {
        try { stash = usable(window); } catch (e) { stash = null; }
      }
      if (!hasOffers(stash)) {
        try { stash = fromFrames(window, document); } catch (e) { stash = null; }
      }

      if (!hasOffers(stash)) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'CAPONE_CAPTURE_UNAVAILABLE' }));
        return;
      }

      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'CAPONE_OFFERS',
        offers: stash,
      }));
    } catch (e) {
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'CAPONE_CAPTURE_UNAVAILABLE',
      }));
    }
  })();
  true;
`;

// Official Cap One Online sign-in (Sync Bank entry). Not marketing home.
export const CAPONE_SIGN_IN_URL = 'https://verified.capitalone.com/auth/signin';

// Hide / close the “Capital One Mobile” Google Play smart-app banner.
// Clicks × / Close only — never VIEW / Play Store.
export const buildCapitalOneAppPromoDismissJs = () => `
  (function() {
    try {
      if (!document.documentElement) return;

      function ensureCss() {
        if (document.getElementById('__capOneHideAppPromo')) return;
        var style = document.createElement('style');
        style.id = '__capOneHideAppPromo';
        style.textContent = [
          '[class*="smartbanner" i]',
          '[id*="smartbanner" i]',
          '[class*="app-banner" i]',
          '[id*="app-banner" i]',
          '[class*="AppBanner" i]',
          '[class*="get-app" i]',
          '[class*="GetApp" i]',
          '[data-testid*="app-banner" i]',
          '[data-testid*="smartbanner" i]'
        ].join(',') + '{display:none!important;visibility:hidden!important;height:0!important;max-height:0!important;overflow:hidden!important;pointer-events:none!important;}';
        (document.head || document.documentElement).appendChild(style);
      }

      function labelOf(el) {
        if (!el) return '';
        var parts = [];
        try {
          if (el.getAttribute) {
            parts.push(el.getAttribute('aria-label') || '');
            parts.push(el.getAttribute('title') || '');
          }
        } catch (e) {}
        try { parts.push(el.innerText || el.textContent || ''); } catch (e) {}
        return String(parts.join(' ')).replace(/\\s+/g, ' ').trim().toLowerCase();
      }

      function isPromoRoot(el) {
        if (!el) return false;
        var text = '';
        try { text = String(el.innerText || el.textContent || ''); } catch (e) { return false; }
        if (!/capital\\s*one\\s*mobile/i.test(text)) return false;
        return /(google\\s*play|in\\s*google\\s*play|\\bfree\\b.*play|\\bview\\b)/i.test(text);
      }

      function isViewOrStore(el) {
        var t = labelOf(el);
        if (/\\bview\\b/.test(t) && /play|store|app/.test(t)) return true;
        if (/google\\s*play|play\\s*store|download/.test(t)) return true;
        try {
          var href = String((el.getAttribute && el.getAttribute('href')) || '');
          if (/play\\.google\\.com|apps\\.apple\\.com/i.test(href)) return true;
        } catch (e) {}
        return false;
      }

      function isCloseControl(el) {
        if (!el || isViewOrStore(el)) return false;
        var t = labelOf(el);
        if (t === 'x' || t === '×' || t === '✕' || t === 'close' || /\\bclose\\b/.test(t)) return true;
        try {
          var aria = String((el.getAttribute && el.getAttribute('aria-label')) || '').toLowerCase();
          if ((aria === 'close' || aria === 'dismiss' || /\\bclose\\b/.test(aria)) && !/download|view|play/.test(aria)) {
            return true;
          }
        } catch (e) {}
        return false;
      }

      function dismissOnce() {
        ensureCss();
        var candidates = [];
        try {
          candidates = document.querySelectorAll('div, section, aside, header, [role="banner"], [role="dialog"]');
        } catch (e) { return; }
        for (var i = 0; i < candidates.length; i++) {
          var root = candidates[i];
          if (!isPromoRoot(root)) continue;
          var controls = [];
          try {
            controls = root.querySelectorAll('button, a, [role="button"], [aria-label], [title]');
          } catch (e) {}
          for (var c = 0; c < controls.length; c++) {
            if (isCloseControl(controls[c])) {
              try { controls[c].click(); } catch (e) {}
              break;
            }
          }
          try {
            root.style.setProperty('display', 'none', 'important');
            root.setAttribute('aria-hidden', 'true');
          } catch (e) {}
          try { root.remove(); } catch (e) {}
        }
      }

      dismissOnce();
      if (!window.__capOneAppPromoObserver && typeof MutationObserver === 'function' && document.documentElement) {
        window.__capOneAppPromoObserver = true;
        var obs = new MutationObserver(function() { dismissOnce(); });
        try {
          obs.observe(document.documentElement, { childList: true, subtree: true });
        } catch (e) {}
        setTimeout(function() { try { obs.disconnect(); } catch (e) {} }, 8000);
      }
    } catch (e) {}
  })();
  true;
`;

// ── Sync Offers chrome under Cap One iframe loadStart/loadEnd churn ──
// Cap One offers pages fire many subframe loads. Clearing chrome or requiring
// pageLoaded on every churn hides Sync Offers. Pure helpers below encode the
// retention rules so node tests can execute them (not only regex SyncWebView).

/** Cap One: Sync Offers ready when on the feed — ignore pageLoaded iframe flips. */
export function isCapitalOneSyncOffersReady({ onOffersPage, pageLoaded }) {
  void pageLoaded;
  return Boolean(onOffersPage);
}

/** Whether onLoadStart should clear offers chrome / pageLoaded. Cap One: no. */
export function shouldClearOffersChromeOnLoadStart(bank) {
  return bank !== 'capital_one';
}

/**
 * Marketing capitalone.com home or unauthenticated offers /login wall.
 * Sync should send the WebView to CAPONE_SIGN_IN_URL from here.
 */
export function shouldRedirectCapitalOneToSignIn(url) {
  const lower = String(url || '').toLowerCase();
  if (!lower) return false;
  if (lower.includes('verified.capitalone.com')) return false;
  if (lower.includes('myaccounts.capitalone.com')) return false;
  // Offers login wall (not the feed) — force Online banking Sign In.
  if (lower.includes('capitaloneoffers.com/login') || lower.includes('capitaloneoffers.com/signin')) {
    return true;
  }
  if (lower.includes('capitaloneoffers.com')) return false;
  if (lower.includes('/sign-in') || lower.includes('/signin') || lower.includes('/login') || lower.includes('/auth')) {
    return false;
  }
  return (
    lower.includes('www.capitalone.com')
    || /https?:\/\/capitalone\.com\/?([?#]|$)/i.test(lower)
  );
}

/**
 * Post-auth Cap One account hub (myaccounts) — not the offers feed and not
 * sign-in. Sync should send the WebView to offersUrl from here.
 */
export function shouldRedirectCapitalOneToOffers(url) {
  const lower = String(url || '').toLowerCase();
  if (!lower) return false;
  if (lower.includes('capitaloneoffers.com')) return false;
  if (lower.includes('verified.capitalone.com')) return false;
  if (lower.includes('/sign-in') || lower.includes('/signin') || lower.includes('/login')) {
    return false;
  }
  return lower.includes('myaccounts.capitalone.com');
}

/**
 * Cap One loadEnd chrome from a URL. Returns null for unknown/iframe URLs so
 * callers leave onOffersPage / onLoginPage unchanged (do not clear Sync Offers).
 */
export function capitalOneChromeFromLoadEndUrl(url, { loginPaths, offersPaths } = {}) {
  const lower = String(url || '').toLowerCase();
  if (!lower) return null;
  const onLogin = (loginPaths || []).some(p => lower.includes(String(p).toLowerCase()));
  const onOffers = !onLogin && (offersPaths || []).some(p => lower.includes(String(p).toLowerCase()));
  if (onOffers) return { onOffersPage: true, onLoginPage: false };
  if (onLogin) return { onOffersPage: false, onLoginPage: true };
  return null;
}
