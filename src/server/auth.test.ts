/**
 * Tests for the Auth0 token check and first-sign-in activation, against a real
 * PostgreSQL and with keys made here (no call to Auth0).
 *
 *   TEST_DATABASE_URL=postgres://... pnpm test:server
 *
 * Builds db/schema.sql in a throwaway schema and drops it afterwards.
 * Skipped when TEST_DATABASE_URL is unset.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { Context } from "hono";
import postgres from "postgres";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { CryptoKey, JWTPayload } from "jose";
import { createTokenResolver } from "./auth";
import type { ResolveUser } from "./auth";
import { EMAIL_CLAIM } from "../auth0Config";

const url = process.env.TEST_DATABASE_URL;
const schema = `test_auth_${Date.now()}`;
const ISSUER = "https://tenant.example.auth0.com/";
const AUDIENCE = "https://umbc-bmp-api";

/** A stand-in for a Hono context: only the request header is read. */
const request = (authorization?: string) =>
  ({ req: { header: (name: string) => (name === "Authorization" ? authorization : undefined) } }) as unknown as Context;

describe("Auth0 token check", { skip: url ? false : "TEST_DATABASE_URL not set" }, () => {
  let sql: postgres.Sql;
  let resolve: ResolveUser;
  let key: CryptoKey;
  let otherKey: CryptoKey;

  const token = (claims: JWTPayload = {}, opts: { key?: CryptoKey; issuer?: string; audience?: string; expires?: string | number; kid?: string } = {}) =>
    new SignJWT({ [EMAIL_CLAIM]: "active@umbc.edu", ...claims })
      .setProtectedHeader({ alg: "RS256", kid: opts.kid ?? "test-key" })
      .setIssuer(opts.issuer ?? ISSUER)
      .setAudience(opts.audience ?? AUDIENCE)
      .setSubject("google-oauth2|123")
      .setIssuedAt()
      .setExpirationTime(opts.expires ?? "1h")
      .sign(opts.key ?? key);

  const as = async (claims?: JWTPayload, opts?: Parameters<typeof token>[1]) =>
    resolve(request(`Bearer ${await token(claims, opts)}`));

  const addUser = async (email: string, active: boolean, role = "inspector") => {
    const [{ user_id }] = await sql`
      INSERT INTO app_user (name, email, role, is_active) VALUES (${email.split("@")[0]}, ${email}, ${role}, ${active})
      RETURNING user_id`;
    return user_id as number;
  };

  before(async () => {
    const admin = postgres(url!, { onnotice: () => {} });
    await admin.unsafe(`CREATE SCHEMA ${schema}`);
    await admin.end();
    sql = postgres(url!, { connection: { search_path: schema }, onnotice: () => {} });
    const ddl = (await readFile(new URL("../../db/schema.sql", import.meta.url), "utf8"))
      .replace(/^\s*(BEGIN|COMMIT);\s*$/gm, "");
    await sql.begin((tx) => tx.unsafe(ddl));

    const pair = await generateKeyPair("RS256");
    key = pair.privateKey;
    otherKey = (await generateKeyPair("RS256")).privateKey;
    const jwk = { ...(await exportJWK(pair.publicKey)), kid: "test-key", alg: "RS256", use: "sig" };

    await addUser("active@umbc.edu", true, "admin");
    await addUser("removed@umbc.edu", false);
    const invited = await addUser("contractor@gmail.com", false);
    await sql`INSERT INTO invitations (user_id, token_hash) VALUES (${invited}, ${"a".repeat(64)})`;

    resolve = createTokenResolver({
      getSql: () => sql,
      keys: createLocalJWKSet({ keys: [jwk] }),
      issuer: ISSUER,
      audience: AUDIENCE,
    });
  });

  after(async () => {
    await sql?.unsafe(`DROP SCHEMA ${schema} CASCADE`);
    await sql?.end();
  });

  test("a valid token signs in the user with that email", async () => {
    const user = await as();
    assert.equal(user?.email, "active@umbc.edu");
    assert.equal(user?.role, "admin");
    assert.equal(user?.is_active, true);
    const [{ last_login_at }] = await sql`SELECT last_login_at FROM app_user WHERE email = 'active@umbc.edu'`;
    assert.ok(last_login_at, "last_login_at is recorded");
  });

  test("the email is matched without regard to case or spaces", async () => {
    assert.equal((await as({ [EMAIL_CLAIM]: "  Active@UMBC.edu " }))?.email, "active@umbc.edu");
  });

  test("no header, or not a Bearer token, is nobody", async () => {
    assert.equal(await resolve(request()), null);
    assert.equal(await resolve(request("Basic dXNlcjpwYXNz")), null);
    assert.equal(await resolve(request("Bearer not-a-jwt")), null);
  });

  test("a token signed by another key is refused", async () => {
    assert.equal(await as({}, { key: otherKey }), null);
  });

  test("a token for another API or from another tenant is refused", async () => {
    assert.equal(await as({}, { audience: "https://some-other-api" }), null);
    assert.equal(await as({}, { issuer: "https://evil.example.com/" }), null);
  });

  test("an expired token is refused", async () => {
    assert.equal(await as({}, { expires: Math.floor(Date.now() / 1000) - 60 }), null);
  });

  test("a token without the email claim is refused", async () => {
    assert.equal(await as({ [EMAIL_CLAIM]: undefined }), null);
    assert.equal(await as({ [EMAIL_CLAIM]: "not an email" }), null);
  });

  test("an email nobody invited gets no user", async () => {
    assert.equal(await as({ [EMAIL_CLAIM]: "stranger@gmail.com" }), null);
  });

  test("a removed user is found but stays inactive, so routes answer 403", async () => {
    const user = await as({ [EMAIL_CLAIM]: "removed@umbc.edu" });
    assert.equal(user?.email, "removed@umbc.edu");
    assert.equal(user?.is_active, false);
  });

  test("the first sign-in of an invited person accepts the invitation and activates them", async () => {
    const user = await as({ [EMAIL_CLAIM]: "contractor@gmail.com" });
    assert.equal(user?.is_active, true);
    const [inv] = await sql`
      SELECT i.accepted_at FROM invitations i JOIN app_user u USING (user_id) WHERE u.email = 'contractor@gmail.com'`;
    assert.ok(inv.accepted_at, "the invitation is marked accepted");
  });

  test("two first sign-ins at once both get the activated account", async () => {
    const id = await addUser("racer@umbc.edu", false);
    await sql`INSERT INTO invitations (user_id, token_hash) VALUES (${id}, ${"b".repeat(64)})`;
    const [a, b] = await Promise.all([as({ [EMAIL_CLAIM]: "racer@umbc.edu" }), as({ [EMAIL_CLAIM]: "racer@umbc.edu" })]);
    assert.equal(a?.is_active, true);
    assert.equal(b?.is_active, true);
  });
});
