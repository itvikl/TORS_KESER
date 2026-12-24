"use server";

import { revalidatePath } from "next/cache";
import * as z from "zod";
import { requireAccountManager } from "@/lib/auth/dal";
import { deletePayPalConfig, savePayPalConfig } from "@/lib/paypal/config";
import { ensureWebhook, PayPalApiError } from "@/lib/paypal/server";
import { SITE_URL } from "@/lib/siteUrl";

const ConnectSchema = z.object({
  environment: z.enum(["live", "sandbox"]),
  clientId: z.string().trim().min(20).max(200).regex(/^[\w-]+$/),
  clientSecret: z.string().trim().min(20).max(200).regex(/^[\w-]+$/),
});

export type PayPalSetupResult = { ok: true } | { ok: false; error: string };

/**
 * Developer / super admin only — whoever can change this decides which PayPal
 * account customers' money goes to. Nothing is saved unless PayPal accepts the
 * credentials and the webhook is in place: without it, payments would be
 * charged but never show up on bookings.
 */
export async function connectPayPal(input: unknown): Promise<PayPalSetupResult> {
  const session = await requireAccountManager();

  const parsed = ConnectSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "The client ID or secret doesn't look right. Copy each one again using PayPal's copy button.",
    };
  }

  if (!SITE_URL.startsWith("https://")) {
    return { ok: false, error: `PayPal can only be connected on the live website, not on ${SITE_URL}.` };
  }
  const webhookUrl = `${SITE_URL}/api/webhooks/paypal`;

  try {
    const webhookId = await ensureWebhook(parsed.data, webhookUrl);
    await savePayPalConfig({ ...parsed.data, webhookId }, webhookUrl, session.email);
  } catch (err) {
    console.error("Connecting PayPal failed:", err);
    if (err instanceof PayPalApiError && err.status === 401) {
      const tab = parsed.data.environment === "live" ? "Live" : "Sandbox";
      return {
        ok: false,
        error: `PayPal didn't accept this client ID and secret. Check that both were copied from the ${tab} tab of the same app.`,
      };
    }
    return {
      ok: false,
      error: "PayPal couldn't finish the setup. Nothing was changed. Please try again in a few minutes.",
    };
  }

  revalidatePath("/admin/settings/paypal");
  return { ok: true };
}

/** Stops all online payments on the site. The PayPal account itself isn't touched. */
export async function disconnectPayPal(): Promise<void> {
  await requireAccountManager();
  await deletePayPalConfig();
  revalidatePath("/admin/settings/paypal");
}
