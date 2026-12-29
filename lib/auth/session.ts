import "server-only";
import { cookies } from "next/headers";
import { adminAuth } from "@/lib/firebase/admin";
import { SESSION_COOKIE_NAME, SESSION_MAX_AGE_SECONDS } from "@/lib/auth/constants";
import { TRUSTED_DEVICE_DAYS } from "@/lib/auth/mfa";
import {
  createEmailMfaToken,
  createTrustedDeviceToken,
  EMAIL_MFA_COOKIE_NAME,
  TRUSTED_DEVICE_COOKIE_NAME,
  verifyTrustedDeviceToken,
} from "@/lib/auth/secondFactor";

/**
 * Firebase session cookie management (PRD section 9: "middleware מאמת
 * session cookie"). A session cookie (not the short-lived ID token) is what
 * gets stored in the browser — it's verified server-side on every admin
 * request via lib/auth/dal.ts and proxy.ts.
 */
export async function createSessionCookie(idToken: string): Promise<string> {
  return adminAuth().createSessionCookie(idToken, {
    expiresIn: SESSION_MAX_AGE_SECONDS * 1000,
  });
}

export async function setSessionCookie(sessionCookie: string) {
  const store = await cookies();
  store.set(SESSION_COOKIE_NAME, sessionCookie, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

/** Proof that this sign-in passed an emailed code (see lib/auth/secondFactor.ts); lives as long as the session. */
export async function setEmailMfaCookie(uid: string, authTime: number) {
  const store = await cookies();
  store.set(EMAIL_MFA_COOKIE_NAME, createEmailMfaToken(uid, authTime, SESSION_MAX_AGE_SECONDS), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

/** "Remember this device" — only call right after a correct emailed code. */
export async function setTrustedDeviceCookie(uid: string) {
  const store = await cookies();
  store.set(TRUSTED_DEVICE_COOKIE_NAME, createTrustedDeviceToken(uid), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/auth/session",
    maxAge: TRUSTED_DEVICE_DAYS * 24 * 60 * 60,
  });
}

export async function isTrustedDevice(uid: string): Promise<boolean> {
  const token = (await cookies()).get(TRUSTED_DEVICE_COOKIE_NAME)?.value;
  if (!token) return false;
  const user = await adminAuth().getUser(uid);
  return verifyTrustedDeviceToken(token, uid, user.tokensValidAfterTime);
}

/** Sign-out. The trusted-device cookie stays, so signing back in needs only the password. */
export async function clearSessionCookie() {
  const store = await cookies();
  store.delete(SESSION_COOKIE_NAME);
  store.delete(EMAIL_MFA_COOKIE_NAME);
}
