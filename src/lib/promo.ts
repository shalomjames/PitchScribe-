/**
 * Holiday promo configuration — the single source of truth for every promo text/date/number in
 * the UI. Change values here; no other file hardcodes promo copy.
 *
 * PROMO_CODE must match a real Whop promo code (Dashboard → Marketing → Promo codes, or
 * POST /api/v1/promo_codes with promo_type 'percentage', amount_off = PROMO_PERCENT and
 * expires_at = PROMO_END). It is appended to the Whop checkout URL as ?promoCode=… so the
 * discount is applied automatically. If PROMO_CODE and PROMO_CHECKOUT_URL are both empty,
 * all promo UI stays hidden (never advertise a discount checkout won't give).
 */
export const PROMO_PERCENT = 70;
export const PROMO_END = '2027-01-05T23:59:59+02:00';
export const PROMO_CODE = 'HOLIDAY70';
export const PROMO_CHECKOUT_URL = '';

export const PROMO_DISMISS_KEY = 'pitchscribe_promo_dismissed_until';
export const PROMO_DISMISS_MS = 24 * 60 * 60 * 1000;

export function promoEndMs(): number {
  return Date.parse(PROMO_END);
}

/** Sale is live only with a real code/link configured and before the end instant (local clock;
 *  this app has no server-time endpoint — the Whop code itself also expires at the same instant). */
export function isPromoRunning(nowMs: number = Date.now()): boolean {
  return (PROMO_CODE.length > 0 || PROMO_CHECKOUT_URL.length > 0) && nowMs < promoEndMs();
}

/** "January 5" in Kigali time, derived from PROMO_END. */
export function promoEndLabel(): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    timeZone: 'Africa/Kigali',
  }).format(new Date(promoEndMs()));
}
