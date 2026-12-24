import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { adminDb } from "@/lib/firebase/admin";

export type PayPalEnvironment = "live" | "sandbox";

export interface PayPalCredentials {
  environment: PayPalEnvironment;
  clientId: string;
  clientSecret: string;
}

export interface PayPalConfig extends PayPalCredentials {
  webhookId: string;
}

/** Firestore privateSettings/paypal — entered at /admin/settings/paypal. */
interface StoredPayPalConfig {
  environment: PayPalEnvironment;
  clientId: string;
  encryptedSecret: string;
  webhookId: string;
  webhookUrl: string;
  connectedAt: string;
  connectedBy: string | null;
}

/** What the setup page may show — never includes the secret. */
export type PayPalConnection = Omit<StoredPayPalConfig, "encryptedSecret" | "webhookId">;

const configRef = () => adminDb().collection("privateSettings").doc("paypal");

/**
 * Derived from the Admin SDK key (already a secret) so no extra secret needs
 * managing — same approach as lib/auth/secondFactor.ts. If that key is ever
 * replaced, PayPal has to be connected again.
 */
function encryptionKey(): Buffer {
  const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY;
  if (!privateKey) throw new Error("FIREBASE_ADMIN_PRIVATE_KEY is not set.");
  // Same key whether the env var holds real newlines or "\n" escapes.
  return createHash("sha256")
    .update(`paypal-secret\0${privateKey.replace(/\\n/g, "\n").trim()}`)
    .digest();
}

function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

function decrypt(stored: string): string {
  const bytes = Buffer.from(stored, "base64");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), bytes.subarray(0, 12), {
    authTagLength: 16,
  });
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
}

/** null = PayPal isn't connected (or the saved secret can't be read any more). */
export async function getPayPalConfig(): Promise<PayPalConfig | null> {
  const stored = (await configRef().get()).data() as StoredPayPalConfig | undefined;
  if (!stored) return null;
  try {
    return {
      environment: stored.environment,
      clientId: stored.clientId,
      clientSecret: decrypt(stored.encryptedSecret),
      webhookId: stored.webhookId,
    };
  } catch (err) {
    console.error("Saved PayPal secret can't be decrypted — reconnect PayPal in admin:", err);
    return null;
  }
}

export async function getPayPalConnection(): Promise<PayPalConnection | null> {
  const stored = (await configRef().get()).data() as StoredPayPalConfig | undefined;
  if (!stored) return null;
  const { environment, clientId, webhookUrl, connectedAt, connectedBy } = stored;
  return { environment, clientId, webhookUrl, connectedAt, connectedBy };
}

export async function savePayPalConfig(
  config: PayPalConfig,
  webhookUrl: string,
  connectedBy: string | null
): Promise<void> {
  const stored: StoredPayPalConfig = {
    environment: config.environment,
    clientId: config.clientId,
    encryptedSecret: encrypt(config.clientSecret),
    webhookId: config.webhookId,
    webhookUrl,
    connectedAt: new Date().toISOString(),
    connectedBy,
  };
  await configRef().set(stored);
}

export async function deletePayPalConfig(): Promise<void> {
  await configRef().delete();
}
