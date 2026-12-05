import type { Context } from "hono";
import type { Sql } from "./db";

/** The signed-in user, as stored in app_user. */
export interface AppUser {
  user_id: number;
  name: string;
  email: string;
  is_invited: boolean;
  role: "inspector" | "admin";
  is_active: boolean;
}

/**
 * Works out who made a request. Returns null when nobody is signed in.
 *
 * Routes take this as a dependency instead of reading a session themselves,
 * so the real Auth0 check can be swapped in without touching them, and tests
 * can supply their own user.
 */
export type ResolveUser = (c: Context) => Promise<AppUser | null>;

export async function findUserByEmail(sql: Sql, email: string): Promise<AppUser | null> {
  const [user] = await sql<AppUser[]>`
    SELECT user_id, name, email, is_invited, role, is_active
    FROM app_user
    WHERE email = ${email}
  `;
  return user ?? null;
}

/**
 * Whether the dev login bypass is on: only under `pnpm dev` (Vite sets
 * import.meta.env.DEV) and only with VITE_SKIP_AUTH=true. Anywhere else —
 * a production build, or a script run with tsx — it is off.
 */
export function devBypassEnabled(): boolean {
  return import.meta.env?.DEV === true && process.env.VITE_SKIP_AUTH === "true";
}

/**
 * The resolver the app uses. With the dev bypass on, every request is the
 * app_user whose email is DEV_USER_EMAIL (default dev@umbc.edu; create it with
 * `pnpm seed:templates --dev-user`).
 *
 * Otherwise nobody is signed in yet: verifying the Auth0 token on the server
 * is still to be built, so every request is refused rather than trusted.
 */
export function defaultResolveUser(getSql: () => Sql): ResolveUser {
  return async () => {
    if (devBypassEnabled()) {
      return findUserByEmail(getSql(), process.env.DEV_USER_EMAIL ?? "dev@umbc.edu");
    }
    // TODO(auth): verify the Auth0 access token from the Authorization header
    // and look the user up by its email.
    return null;
  };
}
