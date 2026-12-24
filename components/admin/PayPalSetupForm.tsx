"use client";

import { useState } from "react";
import { connectPayPal, disconnectPayPal } from "@/lib/actions/paypalSetup";
import { useConfirm, useToast } from "@/components/admin/feedback/AdminFeedbackProvider";
import type { PayPalConnection } from "@/lib/paypal/config";

const INPUT = "mt-1 block w-full rounded-lg border border-line bg-white px-3 py-2 font-mono text-sm text-ink";
const PRIMARY =
  "rounded-lg bg-navy px-4 py-2 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-60";

export default function PayPalSetupForm({ connection }: { connection: PayPalConnection | null }) {
  const [editing, setEditing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const toast = useToast();
  const confirm = useConfirm();

  if (!connection || editing) {
    return (
      <ConnectForm
        onConnected={() => setEditing(false)}
        onCancel={connection ? () => setEditing(false) : undefined}
      />
    );
  }

  async function handleDisconnect() {
    const agreed = await confirm({
      title: "Disconnect PayPal?",
      description:
        "Nobody will be able to pay on the website until PayPal is connected again. A payment made in the last few minutes may not be recorded on its booking.",
      confirmLabel: "Disconnect",
      tone: "danger",
    });
    if (!agreed) return;
    setDisconnecting(true);
    try {
      await disconnectPayPal();
      toast.success("PayPal disconnected");
    } catch {
      toast.error("Couldn't disconnect PayPal. Please try again.");
    } finally {
      setDisconnecting(false);
    }
  }

  const live = connection.environment === "live";
  return (
    <section className="rounded-xl border border-line bg-white p-5">
      <h2 className="font-semibold text-olive">✓ PayPal is connected</h2>
      <p className="mt-1 text-sm text-ink-muted">
        {live
          ? "Live — customers are charged real money."
          : "Test mode — no real money is charged. Connect the Live details when you're ready to take payments."}
      </p>
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
        <dt className="text-ink-muted">Client ID</dt>
        <dd className="font-mono text-ink">
          {connection.clientId.slice(0, 6)}…{connection.clientId.slice(-4)}
        </dd>
        <dt className="text-ink-muted">Connected</dt>
        <dd className="text-ink">
          {connection.connectedAt.slice(0, 10)}
          {connection.connectedBy && ` by ${connection.connectedBy}`}
        </dd>
        <dt className="text-ink-muted">Payment updates sent to</dt>
        <dd className="break-all text-ink">{connection.webhookUrl}</dd>
      </dl>
      <div className="mt-5 flex items-center gap-5">
        <button type="button" onClick={() => setEditing(true)} className={PRIMARY}>
          Change details
        </button>
        <button
          type="button"
          disabled={disconnecting}
          onClick={handleDisconnect}
          className="text-sm font-semibold text-terracotta-dark hover:underline disabled:opacity-60"
        >
          Disconnect
        </button>
      </div>
    </section>
  );
}

function ConnectForm({ onConnected, onCancel }: { onConnected: () => void; onCancel?: () => void }) {
  const [environment, setEnvironment] = useState<"live" | "sandbox">("live");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const tab = environment === "live" ? "Live" : "Sandbox";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const result = await connectPayPal({ environment, clientId, clientSecret });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      toast.success("PayPal connected");
      onConnected();
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <Step number={1} title="Choose real or test payments">
        <div className="flex flex-wrap gap-5 text-sm text-ink">
          <label className="flex items-center gap-2">
            <input type="radio" name="environment" checked={environment === "live"} onChange={() => setEnvironment("live")} />
            Live (real money)
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="environment" checked={environment === "sandbox"} onChange={() => setEnvironment("sandbox")} />
            Sandbox (testing, no real money)
          </label>
        </div>
      </Step>

      <Step number={2} title="Get the details from PayPal">
        <ol className="list-decimal space-y-1.5 ps-5 text-sm text-ink">
          <li>
            Open{" "}
            <a
              href="https://developer.paypal.com/dashboard/applications"
              target="_blank"
              rel="noreferrer"
              className="font-medium text-navy underline"
            >
              developer.paypal.com
            </a>{" "}
            and log in with the company&apos;s PayPal <strong>Business</strong> account.
          </li>
          <li>
            Go to <strong>Apps &amp; Credentials</strong> and switch to <strong>{tab}</strong>.
          </li>
          <li>
            Click <strong>Create App</strong>, name it &ldquo;Kesher Tours website&rdquo;, and create it. If it
            already exists, open it.
          </li>
          <li>
            Copy the <strong>Client ID</strong> and the <strong>Secret</strong> into the boxes below.
          </li>
        </ol>
      </Step>

      <Step number={3} title="Paste them here">
        <label className="block text-sm text-ink-muted">
          Client ID
          <input
            required
            autoComplete="off"
            spellCheck={false}
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            className={INPUT}
          />
        </label>
        <label className="mt-4 block text-sm text-ink-muted">
          Secret
          <input
            required
            type="password"
            autoComplete="new-password"
            value={clientSecret}
            onChange={(e) => setClientSecret(e.target.value)}
            className={INPUT}
          />
        </label>
        <p className="mt-2 text-xs text-ink-muted">
          The secret is stored encrypted and never shown again. Don&apos;t send it to anyone by email or chat.
        </p>
      </Step>

      {error && (
        <p role="alert" className="text-sm font-medium text-terracotta-dark">
          {error}
        </p>
      )}
      <div className="flex items-center gap-5">
        <button type="submit" disabled={saving} className={PRIMARY}>
          {saving ? "Checking with PayPal…" : "Connect PayPal"}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="text-sm font-semibold text-ink-muted hover:underline">
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

function Step({ number, title, children }: { number: number; title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-white p-5">
      <h2 className="mb-3 font-semibold text-ink">
        {number}. {title}
      </h2>
      {children}
    </section>
  );
}
