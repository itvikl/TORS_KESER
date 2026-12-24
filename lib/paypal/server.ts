import "server-only";
import {
  getPayPalConfig,
  type PayPalConfig,
  type PayPalCredentials,
} from "@/lib/paypal/config";

/**
 * PayPal REST client — server-only. Used by the Server Actions that create and
 * capture orders, by the webhook route handler that is the single source of
 * truth for "payment received" (PRD FR-17), and by the PayPal setup page.
 * The account to use comes from that page (lib/paypal/config.ts).
 */
const API_BASE = {
  live: "https://api-m.paypal.com",
  sandbox: "https://api-m.sandbox.paypal.com",
};

const PAYMENT_EVENT = "PAYMENT.CAPTURE.COMPLETED";

const TIMEOUT_MS = 20_000;

export type PaymentKind = "initial" | "balance";

interface Money {
  currency_code: string;
  value: string;
}

export interface PayPalCapture {
  id: string;
  status: string;
  amount: Money;
  custom_id?: string;
}

export interface PayPalOrder {
  id: string;
  status: string;
  purchase_units: {
    custom_id?: string;
    amount?: Money;
    payments?: { captures?: PayPalCapture[] };
  }[];
}

export interface PayPalWebhookEvent {
  id: string;
  event_type: string;
  resource: unknown;
}

export class PayPalApiError extends Error {
  constructor(
    public status: number,
    /** PayPal's machine-readable reason, e.g. "INSTRUMENT_DECLINED". */
    public issue: string | undefined,
    body: string
  ) {
    super(`PayPal API ${status}: ${body}`);
  }
}

async function requireConfig(): Promise<PayPalConfig> {
  const config = await getPayPalConfig();
  if (!config) throw new Error("PayPal is not connected.");
  return config;
}

let cachedToken: { key: string; value: string; expiresAt: number } | null = null;

async function accessToken(credentials: PayPalCredentials): Promise<string> {
  const { environment, clientId, clientSecret } = credentials;
  // The secret is part of the key so changed credentials are always checked with PayPal.
  const key = `${environment}:${clientId}:${clientSecret}`;
  if (cachedToken?.key === key && cachedToken.expiresAt > Date.now()) return cachedToken.value;

  const res = await fetch(`${API_BASE[environment]}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new PayPalApiError(res.status, undefined, await res.text());

  const token = (await res.json()) as { access_token: string; expires_in: number };
  // Renew a minute early so a token can't expire mid-request.
  cachedToken = {
    key,
    value: token.access_token,
    expiresAt: Date.now() + (token.expires_in - 60) * 1000,
  };
  return cachedToken.value;
}

async function paypalRequest<T>(
  credentials: PayPalCredentials,
  method: "GET" | "POST" | "PATCH",
  path: string,
  body?: string
): Promise<T> {
  const res = await fetch(`${API_BASE[credentials.environment]}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${await accessToken(credentials)}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body,
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  const text = await res.text();
  if (!res.ok) {
    let issue: string | undefined;
    try {
      issue = JSON.parse(text).details?.[0]?.issue;
    } catch {
      // Not JSON (e.g. a gateway error page) — the raw text is in the message.
    }
    throw new PayPalApiError(res.status, issue, text);
  }
  return JSON.parse(text) as T;
}

/** custom_id travels from the order to its capture, so the webhook can tell which booking was paid. */
function encodeCustomId(bookingId: string, kind: PaymentKind): string {
  return `${bookingId}:${kind}`;
}

export function parseCustomId(
  customId: string | undefined
): { bookingId: string; kind: PaymentKind } | null {
  const match = /^([A-Za-z0-9_-]+):(initial|balance)$/.exec(customId ?? "");
  return match ? { bookingId: match[1], kind: match[2] as PaymentKind } : null;
}

export async function createOrder(input: {
  bookingId: string;
  kind: PaymentKind;
  amount: number;
}): Promise<PayPalOrder> {
  return paypalRequest<PayPalOrder>(
    await requireConfig(),
    "POST",
    "/v2/checkout/orders",
    JSON.stringify({
      intent: "CAPTURE",
      purchase_units: [
        {
          custom_id: encodeCustomId(input.bookingId, input.kind),
          description: `Kesher Tours booking ${input.bookingId}`,
          amount: { currency_code: "USD", value: input.amount.toFixed(2) },
        },
      ],
      application_context: {
        brand_name: "Kesher Tours",
        shipping_preference: "NO_SHIPPING",
        user_action: "PAY_NOW",
      },
    })
  );
}

export async function getOrder(orderId: string): Promise<PayPalOrder> {
  return paypalRequest<PayPalOrder>(
    await requireConfig(),
    "GET",
    `/v2/checkout/orders/${encodeURIComponent(orderId)}`
  );
}

export async function captureOrder(orderId: string): Promise<PayPalOrder> {
  return paypalRequest<PayPalOrder>(
    await requireConfig(),
    "POST",
    `/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`,
    "{}"
  );
}

/**
 * Asks PayPal whether a webhook delivery is genuine. The raw body is spliced
 * in untouched: PayPal checks a checksum of the exact bytes it sent, so
 * parsing and re-serializing the event could make a real one fail.
 */
export async function verifyWebhook(headers: Headers, rawBody: string): Promise<boolean> {
  const config = await requireConfig();
  const fields = JSON.stringify({
    auth_algo: headers.get("paypal-auth-algo"),
    cert_url: headers.get("paypal-cert-url"),
    transmission_id: headers.get("paypal-transmission-id"),
    transmission_sig: headers.get("paypal-transmission-sig"),
    transmission_time: headers.get("paypal-transmission-time"),
    webhook_id: config.webhookId,
  });
  const result = await paypalRequest<{ verification_status: string }>(
    config,
    "POST",
    "/v1/notifications/verify-webhook-signature",
    `${fields.slice(0, -1)},"webhook_event":${rawBody}}`
  );
  return result.verification_status === "SUCCESS";
}

interface PayPalWebhook {
  id: string;
  url: string;
  event_types: { name: string }[];
}

/**
 * Checks new credentials against PayPal and makes sure their app notifies
 * `url` about completed payments, reusing a webhook that is already there.
 * Returns the webhook's ID.
 */
export async function ensureWebhook(credentials: PayPalCredentials, url: string): Promise<string> {
  const { webhooks } = await paypalRequest<{ webhooks: PayPalWebhook[] }>(
    credentials,
    "GET",
    "/v1/notifications/webhooks"
  );
  const existing = webhooks.find((hook) => hook.url === url);

  if (!existing) {
    const created = await paypalRequest<PayPalWebhook>(
      credentials,
      "POST",
      "/v1/notifications/webhooks",
      JSON.stringify({ url, event_types: [{ name: PAYMENT_EVENT }] })
    );
    return created.id;
  }

  const names = existing.event_types.map((type) => type.name);
  if (!names.includes(PAYMENT_EVENT) && !names.includes("*")) {
    await paypalRequest(
      credentials,
      "PATCH",
      `/v1/notifications/webhooks/${encodeURIComponent(existing.id)}`,
      JSON.stringify([
        {
          op: "replace",
          path: "/event_types",
          value: [...names, PAYMENT_EVENT].map((name) => ({ name })),
        },
      ])
    );
  }
  return existing.id;
}
