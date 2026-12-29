/**
 * Shared between proxy.ts (Node.js runtime, reads request.cookies directly)
 * and lib/auth/session.ts (Server Components/Route Handlers, uses
 * next/headers). Kept dependency-free so both can import it.
 */
export const SESSION_COOKIE_NAME = "session";

// 14 days is the longest Firebase allows for a session cookie.
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 14;

export { ADMIN_ROLES } from "@/lib/auth/roles";
