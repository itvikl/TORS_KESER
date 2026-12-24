"use server";

import {
  captureOrder,
  createOrder,
  getOrder,
  parseCustomId,
  PayPalApiError,
  type PaymentKind,
} from "@/lib/paypal/server";
import { getPayPalConfig } from "@/lib/paypal/config";
import { adminDb } from "@/lib/firebase/admin";
import { requireAdminSession } from "@/lib/auth/dal";
import type { Booking } from "@/lib/types";

export type CreatePaymentOrderResult =
  | { ok: true; orderId: string }
  | { ok: false; error: string };

export type CapturePaymentResult =
  | { ok: true }
  /** `retry`: the card/account was declined, but the same order can be paid another way. */
  | { ok: false; error: string; retry?: boolean };

/**
 * The connected PayPal app's client ID, which the browser needs to show the
 * payment buttons — public by design. null when PayPal isn't connected.
 */
export async function getPayPalClientId(): Promise<string | null> {
  return (await getPayPalConfig())?.clientId ?? null;
}

/**
 * Creates a PayPal order for the given amount, when the customer clicks a
 * PayPal button. Booking status only ever changes via the webhook (PRD FR-17)
 * — this just gives the browser an order to approve.
 */
async function createOrderForAmount(
  bookingRef: FirebaseFirestore.DocumentReference,
  booking: Booking,
  amount: number,
  kind: PaymentKind
): Promise<CreatePaymentOrderResult> {
  // A tour with no deposit can be reserved for $0 — there is nothing to charge.
  if (amount <= 0) {
    return { ok: false, error: "There's no payment due for this booking." };
  }

  try {
    const order = await createOrder({ bookingId: booking.bookingId, kind, amount });
    await bookingRef.update({
      paymentProvider: "paypal",
      paypalOrderId: order.id,
      updatedAt: new Date().toISOString(),
    });
    return { ok: true, orderId: order.id };
  } catch (err) {
    console.error("PayPal order creation failed:", err);
    return { ok: false, error: "Could not start payment. Please try again." };
  }
}

/**
 * Charges an order the payer has just approved. Public: the amount and booking
 * come from the order itself, and PayPal refuses to capture an order nobody
 * approved. The booking is re-checked first because it may have been paid or
 * cancelled (e.g. in another tab) since the order was created.
 */
export async function capturePaymentOrder(orderId: string): Promise<CapturePaymentResult> {
  if (typeof orderId !== "string" || !/^[A-Za-z0-9]{1,36}$/.test(orderId)) {
    return { ok: false, error: "Payment could not be completed. Please try again." };
  }

  try {
    const [unit] = (await getOrder(orderId)).purchase_units;
    const target = parseCustomId(unit?.custom_id);
    if (!target) {
      return { ok: false, error: "Payment could not be completed. Please try again." };
    }

    const snap = await adminDb().collection("bookings").doc(target.bookingId).get();
    const booking = snap.data() as Booking | undefined;
    if (!booking || booking.status === "cancelled" || booking.status === "refunded") {
      return { ok: false, error: "This booking is no longer active. You have not been charged." };
    }
    if (Number(unit.amount?.value) > booking.balanceAmount) {
      return {
        ok: false,
        error: "This is more than the balance still due on the booking. You have not been charged.",
      };
    }

    const captured = await captureOrder(orderId);
    const status = captured.purchase_units[0]?.payments?.captures?.[0]?.status;
    // PENDING (e.g. an eCheck) is accepted; the webhook records it once it clears.
    if (status === "COMPLETED" || status === "PENDING") return { ok: true };

    console.error(`PayPal order ${orderId}: capture ended as ${status}`);
    return {
      ok: false,
      error: "Payment could not be completed. Please try a different payment method.",
    };
  } catch (err) {
    if (err instanceof PayPalApiError) {
      // A repeated call for an order that already went through.
      if (err.issue === "ORDER_ALREADY_CAPTURED") return { ok: true };
      if (err.issue === "INSTRUMENT_DECLINED") {
        return {
          ok: false,
          retry: true,
          error: "That payment method was declined. Please try a different one.",
        };
      }
    }
    console.error(`PayPal capture failed for order ${orderId}:`, err);
    // The charge may have gone through (e.g. a timeout), so don't invite a second one.
    return {
      ok: false,
      error:
        "We couldn't confirm your payment. Before trying again, please check your email for a receipt or call us.",
    };
  }
}

/**
 * Creates the PayPal order for a booking's first payment — the
 * amount is whatever the customer chose (or was forced into, for a
 * guaranteed departure) at booking time, per booking.initialPaymentAmount.
 */
export async function createDepositOrder(
  bookingId: string
): Promise<CreatePaymentOrderResult> {
  const bookingRef = adminDb().collection("bookings").doc(bookingId);
  const snap = await bookingRef.get();
  if (!snap.exists) {
    return { ok: false, error: "Booking not found." };
  }

  const booking = snap.data() as Booking;
  if (booking.status !== "pending_payment") {
    return { ok: false, error: "This booking is no longer awaiting payment." };
  }

  return createOrderForAmount(bookingRef, booking, booking.initialPaymentAmount, "initial");
}

/**
 * Admin-only: starts a PayPal order so staff can key in the customer's card
 * (e.g. after a "call me back" booking) in PayPal's card form. Any amount up to
 * the remaining balance is allowed. Status still changes only via the webhook.
 */
export async function createAdminOrder(
  bookingId: string,
  amount: number
): Promise<CreatePaymentOrderResult> {
  await requireAdminSession();

  const bookingRef = adminDb().collection("bookings").doc(bookingId);
  const snap = await bookingRef.get();
  if (!snap.exists) {
    return { ok: false, error: "Booking not found." };
  }

  const booking = snap.data() as Booking;
  if (booking.status === "cancelled" || booking.status === "refunded") {
    return { ok: false, error: "This booking is no longer active." };
  }
  if (booking.balanceAmount <= 0) {
    return { ok: false, error: "This booking is already paid in full." };
  }
  if (!Number.isFinite(amount) || amount < 1 || amount > booking.balanceAmount) {
    return {
      ok: false,
      error: `Amount must be between $1 and the remaining balance ($${booking.balanceAmount}).`,
    };
  }

  return createOrderForAmount(
    bookingRef,
    booking,
    amount,
    booking.status === "pending_payment" ? "initial" : "balance"
  );
}

/**
 * Token-gated counterpart for /pay/[bookingId] — creates a PayPal order for
 * whatever balance remains. The token is re-verified here (never trusts
 * that the caller already checked it).
 */
export async function createBalanceOrder(
  bookingId: string,
  token: string
): Promise<CreatePaymentOrderResult> {
  const bookingRef = adminDb().collection("bookings").doc(bookingId);
  const snap = await bookingRef.get();
  if (!snap.exists) {
    return { ok: false, error: "This payment link is invalid or has expired." };
  }

  const booking = snap.data() as Booking;
  if (booking.paymentLinkToken !== token) {
    return { ok: false, error: "This payment link is invalid or has expired." };
  }
  if (booking.status === "cancelled" || booking.status === "refunded") {
    return { ok: false, error: "This booking is no longer active." };
  }
  if (booking.balanceAmount <= 0) {
    return { ok: false, error: "This booking is already paid in full." };
  }

  return createOrderForAmount(bookingRef, booking, booking.balanceAmount, "balance");
}
