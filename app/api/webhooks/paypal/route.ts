import { NextResponse } from "next/server";
import {
  parseCustomId,
  verifyWebhook,
  type PaymentKind,
  type PayPalCapture,
  type PayPalWebhookEvent,
} from "@/lib/paypal/server";
import { adminDb } from "@/lib/firebase/admin";
import { sendPaymentReceiptEmail } from "@/lib/email/send";
import type { Booking, Payment } from "@/lib/types";

/**
 * Single source of truth for "payment received" (PRD FR-17) — the browser
 * reporting an approved PayPal payment (embedded in the booking flow or the
 * token-gated /pay/[bookingId] balance page) is never trusted to mean payment
 * succeeded; only a verified webhook event updates booking.status. Handles
 * both the customer's first payment (deposit, partial, or full — see the
 * payment slider in BookingForm) and a later balance top-up.
 *
 * Idempotent via webhookEvents/paypal-{capture.id}: PayPal retries delivery on
 * anything but a 2xx, so the same capture can be reported more than once.
 */
export async function POST(request: Request) {
  if (!request.headers.get("paypal-transmission-sig")) {
    return NextResponse.json({ error: "Missing signature" }, { status: 400 });
  }

  const rawBody = await request.text();

  let event: PayPalWebhookEvent;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  let verified: boolean;
  try {
    verified = await verifyWebhook(request.headers, rawBody);
  } catch (err) {
    // Couldn't ask PayPal (or it isn't connected) — a 5xx makes it redeliver later, so no payment is lost.
    console.error("PayPal webhook verification could not run:", err);
    return NextResponse.json({ error: "Verification unavailable" }, { status: 503 });
  }
  if (!verified) {
    console.error("PayPal webhook signature verification failed.");
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  if (event.event_type === "PAYMENT.CAPTURE.COMPLETED") {
    const capture = event.resource as PayPalCapture;
    const target = parseCustomId(capture.custom_id);

    if (!target) {
      // Expected for money the company takes through PayPal outside this site.
      console.warn(`PayPal event ${event.id}: capture ${capture.id} is not for a booking`);
    } else if (capture.amount.currency_code !== "USD") {
      console.error(
        `PayPal event ${event.id}: capture ${capture.id} for booking ${target.bookingId} is in ${capture.amount.currency_code}, not USD — not recorded`
      );
    } else {
      const result = await recordPayment(target.bookingId, capture, target.kind);
      if (result.recorded) {
        await sendPaymentReceiptEmail({
          booking: result.booking,
          amount: result.amount,
          providerRef: capture.id,
        });
      }
    }
  }

  return NextResponse.json({ received: true });
}

type RecordPaymentResult =
  | { recorded: false }
  | { recorded: true; booking: Booking; amount: number };

const roundCents = (amount: number) => Math.round(amount * 100) / 100;

async function recordPayment(
  bookingId: string,
  capture: PayPalCapture,
  kind: PaymentKind
): Promise<RecordPaymentResult> {
  const bookingRef = adminDb().collection("bookings").doc(bookingId);
  const webhookEventRef = adminDb().collection("webhookEvents").doc(`paypal-${capture.id}`);

  return adminDb().runTransaction(async (tx): Promise<RecordPaymentResult> => {
    const [eventSnap, bookingSnap] = await Promise.all([
      tx.get(webhookEventRef),
      tx.get(bookingRef),
    ]);

    // This capture was already recorded by an earlier delivery — no-op.
    if (eventSnap.exists) return { recorded: false };

    if (!bookingSnap.exists) {
      tx.set(webhookEventRef, {
        processedAt: new Date().toISOString(),
        note: `booking ${bookingId} not found`,
      });
      return { recorded: false };
    }

    const booking = bookingSnap.data() as Booking;
    const amountPaid = Number(capture.amount.value);
    const newAmountPaid = roundCents(booking.amountPaid + amountPaid);
    const newBalanceAmount = Math.max(
      0,
      roundCents(booking.priceBreakdown.grandTotal - newAmountPaid)
    );
    const status = newBalanceAmount <= 0 ? "paid_in_full" : "partial_paid";

    tx.update(bookingRef, {
      status,
      amountPaid: newAmountPaid,
      balanceAmount: newBalanceAmount,
      paymentProvider: "paypal",
      updatedAt: new Date().toISOString(),
    });

    const paymentRef = bookingRef.collection("payments").doc();
    const payment: Payment = {
      paymentId: paymentRef.id,
      bookingId,
      amount: amountPaid,
      type: kind === "balance" ? "balance" : newBalanceAmount <= 0 ? "full" : "deposit",
      providerRef: capture.id,
      createdAt: new Date().toISOString(),
    };
    tx.set(paymentRef, payment);

    tx.set(webhookEventRef, { processedAt: new Date().toISOString(), bookingId });

    return {
      recorded: true,
      booking: { ...booking, amountPaid: newAmountPaid, balanceAmount: newBalanceAmount, status },
      amount: amountPaid,
    };
  });
}
