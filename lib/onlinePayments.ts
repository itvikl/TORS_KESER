/**
 * Master switch for online payment in the public booking flow. Off while
 * PayPal isn't set up: BookingForm skips the "pay online" choice and every
 * registration is a callback request (staff arrange payment by phone), and
 * createBooking coerces any "pay_online" submission to "callback".
 *
 * Flip to true once PayPal is connected at /admin/settings/paypal — the
 * full payment flow (PayPalPaymentForm, createDepositOrder) is in place.
 */
export const ONLINE_PAYMENTS_ENABLED = false;
