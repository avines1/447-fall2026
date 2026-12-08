import type { Context } from "hono";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { JWTVerifyGetKey } from "jose";
import type { Sql } from "./db";
import { AUTH0_AUDIENCE, AUTH0_DOMAIN, EMAIL_CLAIM } from "../auth0Config";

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

const USER_COLUMNS = "user_id, name, email, is_invited, role, is_active";

export async function findUserByEmail(sql: Sql, email: string): Promise<AppUser | null> {
  const [user] = await sql<AppUser[]>`
    SELECT ${sql.unsafe(USER_COLUMNS)}
    FROM app_user
    WHERE lower(email) = ${email.trim().toLowerCase()}
  `;
  return user ?? null;
}

/**
 * The app_user a verified sign-in belongs to, or null if that email was never
 * added (only invited people get in).
 *
 * The first sign-in after an invitation accepts it: the invitation gets its
 * accepted_at and the account becomes active. Someone an administrator removed
 * has no open invitation, so they stay inactive and the routes answer 403.
 * last_login_at is refreshed at most every 15 minutes, not on every request.
 */
export async function signIn(sql: Sql, email: string): Promise<AppUser | null> {
  const user = await findUserByEmail(sql, email);
  if (!user) return null;

  if (!user.is_active) {
    // One statement, so two requests racing on a first sign-in cannot both
    // accept the invitation; the loser simply reads the activated account below.
    await sql`
      WITH accepted AS (
        UPDATE invitations SET accepted_at = NOW()
        WHERE user_id = ${user.user_id} AND accepted_at IS NULL
        RETURNING user_id
      )
      UPDATE app_user SET is_active = true, last_login_at = NOW()
      WHERE user_id IN (SELECT user_id FROM accepted)
    `;
    return findUserByEmail(sql, email);
  }

  await sql`
    UPDATE app_user SET last_login_at = NOW()
    WHERE user_id = ${user.user_id}
      AND (last_login_at IS NULL OR last_login_at < NOW() - INTERVAL '15 minutes')
  `;
  return user;
}

export interface TokenResolverOptions {
  getSql: () => Sql;
  /** The keys tokens must be signed with: Auth0's published keys, or a test's own. */
  keys: JWTVerifyGetKey;
  issuer: string;
  audience: string;
}

/**
 * Checks the Auth0 access token in `Authorization: Bearer …`: signed by the
 * tenant's key (RS256), issued by the tenant, for this API, and not expired.
 * Then finds the user by the email the post-login Action put in the token.
 * Anything missing or wrong means nobody is signed in (null → 401).
 */
export function createTokenResolver(options: TokenResolverOptions): ResolveUser {
  return async (c) => {
    const match = /^Bearer\s+(\S+)$/i.exec(c.req.header("Authorization") ?? "");
    if (!match) return null;

    let email: unknown;
    try {
      const { payload } = await jwtVerify(match[1], options.keys, {
        issuer: options.issuer,
        audience: options.audience,
        algorithms: ["RS256"],
      });
      email = payload[EMAIL_CLAIM];
    } catch {
      return null;
    }
    if (typeof email !== "string" || !email.includes("@")) return null;
    return signIn(options.getSql(), email);
  };
}

/**
 * Whether the dev login bypass is on: only under `pnpm dev` (Vite sets
 * import.meta.env.DEV) and only with VITE_SKIP_AUTH=true. Anywhere else —
 * a production build, or a script run with tsx — it is off.
 */
export function devBypassEnabled(): boolean {
  return import.meta.env?.DEV === true && process.env.VITE_SKIP_AUTH === "true";
}

// One copy of the tenant's public keys for the whole server: jose fetches them
// on first use and caches them, refetching only when a token names a new key.
let auth0Keys: JWTVerifyGetKey | undefined;
const getAuth0Keys = () =>
  (auth0Keys ??= createRemoteJWKSet(new URL(`https://${AUTH0_DOMAIN}/.well-known/jwks.json`)));

/**
 * The resolver the app uses. With the dev bypass on, every request is the
 * app_user whose email is DEV_USER_EMAIL (default dev@umbc.edu; create it with
 * `pnpm seed:templates --dev-user`). Otherwise the request must carry a valid
 * Auth0 access token for an invited user.
 */
export function defaultResolveUser(getSql: () => Sql): ResolveUser {
  let tokens: ResolveUser | undefined;
  return async (c) => {
    if (devBypassEnabled()) {
      return findUserByEmail(getSql(), process.env.DEV_USER_EMAIL ?? "dev@umbc.edu");
    }
    tokens ??= createTokenResolver({
      getSql,
      keys: getAuth0Keys(),
      issuer: `https://${AUTH0_DOMAIN}/`,
      audience: AUTH0_AUDIENCE,
    });
    return tokens(c);
  };
}
