"use client";

import { useEffect, useState } from "react";
import {
  FUNDING,
  PayPalButtons,
  PayPalScriptProvider,
  usePayPalScriptReducer,
} from "@paypal/react-paypal-js/sdk-v5";
import {
  capturePaymentOrder,
  getPayPalClientId,
  type CreatePaymentOrderResult,
} from "@/lib/actions/payments";

const GENERIC_ERROR = "Payment could not be completed. Please try again.";

interface PayPalPaymentFormProps {
  /** Server Action call that creates the order — runs when a button is clicked. */
  createOrder: () => Promise<CreatePaymentOrderResult>;
  onSuccess: () => void;
  /** Only the card form, no PayPal/Venmo login — for staff paying with a customer's card. */
  cardOnly?: boolean;
}

/** PayPal's own buttons (PayPal, Venmo, and debit/credit card without a PayPal account). */
export default function PayPalPaymentForm(props: PayPalPaymentFormProps) {
  /** undefined = still loading, null = PayPal isn't connected. */
  const [clientId, setClientId] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    let active = true;
    getPayPalClientId()
      .catch(() => null)
      .then((id) => {
        if (active) setClientId(id);
      });
    return () => {
      active = false;
    };
  }, []);

  if (clientId === undefined) {
    return <p className="text-sm text-[var(--color-slate)]">Loading payment options…</p>;
  }
  if (clientId === null) {
    return <ErrorBox>Online payment isn&apos;t available right now. Please call us to pay.</ErrorBox>;
  }

  return (
    <PayPalScriptProvider
      options={{
        clientId,
        currency: "USD",
        intent: "capture",
        enableFunding: "venmo",
        disableFunding: "paylater",
      }}
    >
      <PaymentButtons {...props} />
    </PayPalScriptProvider>
  );
}

function PaymentButtons({ createOrder, onSuccess, cardOnly = false }: PayPalPaymentFormProps) {
  const [{ isPending, isRejected }] = usePayPalScriptReducer();
  const [error, setError] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);

  if (isRejected) {
    return (
      <ErrorBox>
        The payment form couldn&apos;t load. Please turn off any ad blocker and refresh the page.
      </ErrorBox>
    );
  }

  return (
    <div className="space-y-5">
      {isPending && <p className="text-sm text-[var(--color-slate)]">Loading payment options…</p>}
      {/* White panel in both themes: PayPal's inline card form has dark text and no dark mode. */}
      <div className="rounded-xl bg-white p-4 [color-scheme:light]">
        <PayPalButtons
          fundingSource={cardOnly ? FUNDING.CARD : undefined}
          style={{ layout: "vertical", shape: "pill" }}
          onClick={() => setError(null)}
          createOrder={async () => {
            const result = await createOrder();
            if (!result.ok) {
              setError(result.error);
              throw new Error(result.error);
            }
            return result.orderId;
          }}
          onApprove={async (data, actions) => {
            setCapturing(true);
            const result = await capturePaymentOrder(data.orderID);
            if (result.ok) {
              onSuccess();
              return;
            }
            setCapturing(false);
            setError(result.error);
            // Reopens PayPal so the payer can pick another card or account.
            if (result.retry) actions.restart();
          }}
          onError={(err) => {
            console.error("PayPal error:", err);
            setCapturing(false);
            // Keep a specific message (e.g. from createOrder) if one is already showing.
            setError((current) => current ?? GENERIC_ERROR);
          }}
        />
      </div>
      {capturing && <p className="text-sm text-[var(--color-slate)]">Processing…</p>}
      {error && <ErrorBox>{error}</ErrorBox>}
    </div>
  );
}

function ErrorBox({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">
      {children}
    </div>
  );
}
