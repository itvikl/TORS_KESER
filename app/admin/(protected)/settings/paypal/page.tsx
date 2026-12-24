import type { Metadata } from "next";
import { requireAccountManager } from "@/lib/auth/dal";
import { getPayPalConnection } from "@/lib/paypal/config";
import PayPalSetupForm from "@/components/admin/PayPalSetupForm";

export const metadata: Metadata = { title: "PayPal" };

export default async function PayPalSettingsPage() {
  await requireAccountManager();
  const connection = await getPayPalConnection();

  return (
    <div className="max-w-2xl">
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink">PayPal</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Connect the company&apos;s PayPal account so the website can take payments. Only
          developers and super admins see this page.
        </p>
      </div>
      <PayPalSetupForm connection={connection} />
    </div>
  );
}
