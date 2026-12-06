// ─────────────────────────────────────────────
// BANK CONFIG
// Add a new entry here to support a new bank.
//
// useCardsDetectedAsOffersSignal: true
//   → Chase-style SPA. Use JS CARDS_DETECTED message
//     to know we're on the offers page (not URL).
//
// useAmexCardSwitcher: true
//   → Amex-style combobox. Use AMEX_CARDS_DETECTED
//     and buildAmexSwitchCardJs to switch cards.
//
// Neither flag (default)
//   → URL-based offers detection (future banks).
// ─────────────────────────────────────────────

export const BANK_CONFIG = {
  chase: {
    url: 'https://secure.chase.com/web/auth/dashboard#/dashboard/merchantOffers/offer-hub',
    offersUrl: 'https://secure.chase.com/web/auth/dashboard#/dashboard/merchantOffers/offer-hub',
    label: 'Chase Offers',
    color: '#1a3a6b',
    // merchantOffers / cardmember-offers = classic hash hub.
    // chaseOffers / offerHub / offer-hub = live CPO hub
    // (/cpo/offerAndShopping/chaseOffers/offerHub).
    offersPaths: [
      '/cardmember-offers',
      'merchantOffers',
      'chaseOffers',
      'offerHub',
      'offer-hub',
    ],
    loginPaths: ['/sign-in', '/logon', '/login', '/sso', '/identify', '/challenge'],
    useCardsDetectedAsOffersSignal: true,
  },
  amex: {
    // Entry URL — redirects to login if not authenticated
    url: 'https://www.americanexpress.com/en-us/benefits/offers/',
    // After login Amex lands on global.americanexpress.com/offers (with query params)
    // We navigate here to ensure we're on the eligible offers tab
    offersUrl: 'https://global.americanexpress.com/offers',
    // Activated/enrolled offers page
    enrolledUrl: 'https://global.americanexpress.com/offers/enrolled',
    label: 'Amex Offers',
    color: '#007ac1',
    // eligiblePath: matches global.americanexpress.com/offers (with or without query params)
    // MUST NOT match enrolledPath — check enrolled first in amexHandleLoadEnd
    // MUST NOT match americanexpress.com/en-us/benefits/offers (marketing page)
    eligiblePath: 'global.americanexpress.com/offers',
    enrolledPath: 'global.americanexpress.com/offers/enrolled',
    offersPaths: ['global.americanexpress.com/offers'],
    loginPaths: ['/account/login', '/login', '/sign-in', '/identity', '/auth', '/challenge', 'two-step-verification'],
    useAmexCardSwitcher: true,
  },
  wells_fargo: {
    // Wells Fargo's deals sign-on. serviceType sends the customer to deals
    // after login. Do not replace that with the desktop deals-portal URL.
    url: 'https://connect.secure.wellsfargo.com/auth/login/ulink?serviceType=dealsportal',
    offersUrl: 'https://connect.secure.wellsfargo.com/auth/login/ulink?serviceType=dealsportal',
    label: 'Wells Fargo Offers',
    color: '#c0392b',
    offersPaths: ['/auth/deals-portal', 'dealsportal'],
    loginPaths: ['/auth/login'],
  },
  citi: {
    // Merchant Offers entry — warm sessions stay here. Expired/stale cookies can
    // paint pageNotFound or a signed-out shell instead of login; SyncWebView
    // then forces loginUrl and returns to offersUrl after sign-on.
    url: 'https://online.citi.com/US/nga/products-offers/merchantoffers',
    offersUrl: 'https://online.citi.com/US/nga/products-offers/merchantoffers',
    loginUrl: 'https://online.citi.com/US/ag/signon',
    label: 'Citi Offers',
    color: '#003b8e',
    offersPaths: ['/nga/products-offers/merchantoffers', 'merchantoffers'],
    loginPaths: ['/login', '/signon', '/sign-on', 'parent-interstitial', 'pageNotFound', 'www.citi.com'],
  },
  us_bank: {
    // Open Account login first — cashback-deals / stale cookies bounce signed-out
    // users to www.usbank.com marketing. After sign-on, SyncWebView goToOffers →
    // offersUrl (Cash Back Deals). Force-login also recovers marketing/home shells.
    url: 'https://onlinebanking.usbank.com/auth/login/?channel=mobileweb',
    offersUrl: 'https://onlinebanking.usbank.com/digital/servicing/dominjection/cashback-deals',
    loginUrl: 'https://onlinebanking.usbank.com/auth/login/?channel=mobileweb',
    label: 'US Bank Offers',
    color: '#0c2074',
    offersPaths: ['cashback-deals', 'dominjection/cashback-deals'],
    loginPaths: ['/auth/login', 'www.usbank.com'],
  },
  bofa: {
    // Secure AuthHub Sign In → public mobile brain SSO → /search catalog.
    // Private deals_newest → ao_default_error in SyncWebView; bare /search → promotions.
    url: 'https://secure.bankofamerica.com/auth/signon/#/login',
    ssoUrl:
      'https://secure.bankofamerica.com/myaccounts/public/brain/redirect.go'
      + '?target=deals_newest&screen=Deals:Entry&SortedBy=Newest&version=7.1.0&channel=mobile',
    // Full catalog search (welcome-basket is a public teaser ~17 only).
    offersUrl: 'https://deals.merchant-rewards.com/search?exclude_activated_offers=true',
    label: 'Bank of America Offers',
    color: '#e31837',
    offersPaths: [
      'deals.merchant-rewards.com',
      'merchant-rewards.com',
      '/search',
      'exclude_activated',
    ],
    loginPaths: [
      '/auth/signon',
      '/login/sign-in',
      '/sign-in',
      '/signin',
      '/signon',
      'auth.bankofamerica.com',
    ],
  },
};
