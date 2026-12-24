"use client";

import { useState } from "react";
import PayPalPaymentForm from "@/components/marketing/PayPalPaymentForm";
import { createBalanceOrder } from "@/lib/actions/payments";

/** Client wrapper around the embedded PayPal buttons for a balance top-up on /pay/[bookingId]. */
export default function PayBalanceButton({
  bookingId,
  token,
}: {
  bookingId: string;
  token: string;
}) {
  const [paid, setPaid] = useState(false);

  if (paid) {
    return (
      <p className="text-sm font-semibold text-[var(--color-success)]">
        Payment received — thank you! Your balance is now paid in full.
      </p>
    );
  }

  return (
    <div className="text-left">
      <PayPalPaymentForm
        createOrder={() => createBalanceOrder(bookingId, token)}
        onSuccess={() => setPaid(true)}
      />
    </div>
  );
}
