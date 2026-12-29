/* Crapplet — Google Ads conversion tracking (website, order pages and the invoice page).
 *  - Loads the Google tag, which remembers the ad click.
 *  - Counts a paid new order with its amount: window.crappletTrackPurchase(), called by the panel's invoice page.
 *  - Counts taps on a phone number (the "Website phone tap" action).
 * Only the page address without its query string is sent, so tokens and invoice return codes never leave the site. */
(function () {
  'use strict';
  if (window.crappletTrackPurchase) return;
  var AW = 'AW-641395315';
  var PURCHASE_LABEL = 'VuH5CMa0uOIcEPPU67EC';
  var PHONE_LABEL = 'f8g1CNOs69cdEPPU67EC';

  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  window.gtag = window.gtag || gtag;

  function cleanUrl() {
    var keep = [];
    try {
      new URLSearchParams(location.search).forEach(function (v, k) {
        if (/^(gclid|gbraid|wbraid|gad_source|gad_campaignid|utm_[a-z]+)$/.test(k)) keep.push(k + '=' + encodeURIComponent(v));
      });
    } catch (e) { /* very old browser */ }
    return location.origin + location.pathname + (keep.length ? '?' + keep.join('&') : '');
  }
  function cleanRef() { return document.referrer ? document.referrer.split(/[?#]/)[0] : ''; }

  window.gtag('js', new Date());
  window.gtag('set', { page_location: cleanUrl(), page_referrer: cleanRef() });
  window.gtag('config', AW);

  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://www.googletagmanager.com/gtag/js?id=' + AW;
  document.head.appendChild(s);

  /** value in rupees / dollars (not paise). Google ignores a repeated id, so a reload never counts twice. */
  window.crappletTrackPurchase = function (id, value, currency) {
    window.gtag('event', 'conversion', {
      send_to: AW + '/' + PURCHASE_LABEL, value: value, currency: currency || 'INR', transaction_id: String(id),
      page_location: cleanUrl(), page_referrer: cleanRef()
    });
  };

  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href^="tel:"]') : null;
    if (a && PHONE_LABEL) window.gtag('event', 'conversion', { send_to: AW + '/' + PHONE_LABEL });
  }, true);
})();
