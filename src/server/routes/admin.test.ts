/**
 * Integration tests for the administrator routes against a real PostgreSQL.
 *
 *   TEST_DATABASE_URL=postgres://... pnpm test:server
 *
 * Builds db/schema.sql in a throwaway schema and drops it afterwards.
 * Skipped when TEST_DATABASE_URL is unset.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Hono } from "hono";
import postgres from "postgres";
import { createAdminRoutes } from "./admin";
import { signIn } from "../auth";
import type { AppUser } from "../auth";
import type { EmailMessage } from "../services/email_service";

const url = process.env.TEST_DATABASE_URL;
const schema = `test_admin_${Date.now()}`;

describe("/api/admin", { skip: url ? false : "TEST_DATABASE_URL not set" }, () => {
  let sql: postgres.Sql;
  let app: Hono;
  const users: Record<string, AppUser> = {};
  const sent: EmailMessage[] = [];
  let emailFails = false;

  before(async () => {
    const owner = postgres(url!, { onnotice: () => {} });
    await owner.unsafe(`CREATE SCHEMA ${schema}`);
    await owner.end();
    sql = postgres(url!, { connection: { search_path: schema }, onnotice: () => {} });
    const ddl = (await readFile(new URL("../../../db/schema.sql", import.meta.url), "utf8"))
      .replace(/^\s*(BEGIN|COMMIT);\s*$/gm, "");
    await sql.begin((tx) => tx.unsafe(ddl));

    for (const [key, role, active] of [["admin", "admin", true], ["inspector", "inspector", true], ["gone", "admin", false]] as const) {
      const [user] = await sql<AppUser[]>`
        INSERT INTO app_user (name, email, role, is_invited, is_active)
        VALUES (${key}, ${`${key}@umbc.edu`}, ${role}, false, ${active})
        RETURNING user_id, name, email, is_invited, role, is_active`;
      users[key] = user;
    }

    app = new Hono().route("/api/admin", createAdminRoutes({
      getSql: () => sql,
      // Tests pick the signed-in user with a header; no header = signed out.
      resolveUser: async (c) => users[c.req.header("x-test-user") ?? ""] ?? null,
      getEmail: () => ({
        send: async (m) => {
          if (emailFails) throw new Error("SMTP login failed");
          sent.push(m);
          return { messageId: "test", accepted: [String(m.to)], rejected: [] };
        },
      }),
      appUrl: "https://map.example.edu",
    }));
  });

  after(async () => {
    await sql?.unsafe(`DROP SCHEMA ${schema} CASCADE`);
    await sql?.end();
  });

  const call = (method: string, path: string, body?: unknown, user: string | null = "admin") =>
    app.request(`/api/admin${path}`, {
      method,
      headers: { ...(user ? { "x-test-user": user } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
  const invite = (body: unknown, user?: string | null) => call("POST", "/invitations", body, user);
  const list = async () => (await (await call("GET", "/users")).json()).users as { email: string; status: string; role: string; user_id: number }[];

  test("only an active administrator gets in", async () => {
    assert.equal((await call("GET", "/users", undefined, null)).status, 401);
    assert.equal((await call("GET", "/users", undefined, "inspector")).status, 403);
    assert.equal((await call("GET", "/users", undefined, "gone")).status, 403);
    assert.equal((await call("POST", "/users/2/deactivate", undefined, "inspector")).status, 403);
  });

  test("lists everyone with their status", async () => {
    const res = await call("GET", "/users");
    assert.equal(res.status, 200);
    const byEmail = Object.fromEntries((await list()).map((u) => [u.email, u.status]));
    assert.deepEqual(byEmail, { "admin@umbc.edu": "active", "gone@umbc.edu": "removed", "inspector@umbc.edu": "active" });
  });

  test("inviting a new person adds them as invited, with an open invitation", async () => {
    const res = await invite({ name: "  Casey Contractor ", email: " Casey@Gmail.com ", role: "inspector" });
    assert.equal(res.status, 201);
    const { user } = await res.json();
    assert.equal(user.name, "Casey Contractor");
    assert.equal(user.email, "casey@gmail.com");
    assert.equal(user.status, "invited");
    assert.equal(user.last_login_at, null);
    const [inv] = await sql`SELECT token_hash, accepted_at FROM invitations WHERE user_id = ${user.user_id}`;
    assert.match(inv.token_hash, /^[0-9a-f]{64}$/);
    assert.equal(inv.accepted_at, null);
  });

  test("inviting someone emails them who added them and how to sign in", async () => {
    sent.length = 0;
    const res = await invite({ name: "Dana <b>Doe</b>", email: "dana@gmail.com", role: "admin" });
    assert.equal((await res.json()).emailed, true);
    assert.equal(sent.length, 1);
    const [mail] = sent;
    assert.equal(mail.to, "dana@gmail.com");
    assert.match(mail.text, /admin added you .* as an administrator/);
    assert.match(mail.text, /https:\/\/map\.example\.edu/);
    assert.match(mail.text, /dana@gmail\.com/);
    assert.ok(mail.html?.includes("Dana &lt;b&gt;Doe&lt;/b&gt;"), "names typed by an admin are escaped in the HTML");
  });

  test("when the email can't be sent, the person is still added and the reply says so", async () => {
    emailFails = true;
    try {
      const res = await invite({ name: "No Mail", email: "nomail@umbc.edu", role: "inspector" });
      assert.equal(res.status, 201);
      const body = await res.json();
      assert.equal(body.emailed, false);
      assert.match(body.emailError, /SMTP login failed/);
      assert.equal(body.user.status, "invited");
    } finally {
      emailFails = false;
    }
  });

  test("the invited person's first sign-in makes them active on the list", async () => {
    await signIn(sql as never, "casey@gmail.com");
    assert.equal((await list()).find((u) => u.email === "casey@gmail.com")?.status, "active");
  });

  test("an email that already has access, or an open invitation, is refused with 409", async () => {
    assert.equal((await invite({ name: "Again", email: "INSPECTOR@umbc.edu", role: "inspector" })).status, 409);
    await invite({ name: "Pending", email: "pending@umbc.edu", role: "admin" });
    assert.equal((await invite({ name: "Pending", email: "pending@umbc.edu", role: "admin" })).status, 409);
  });

  test("a removed person can be invited again, with the new name and role", async () => {
    const res = await invite({ name: "Back Again", email: "gone@umbc.edu", role: "inspector" });
    assert.equal(res.status, 201);
    const { user } = await res.json();
    assert.equal(user.user_id, users.gone.user_id);
    assert.equal(user.status, "invited");
    assert.equal(user.role, "inspector");
    assert.equal(user.name, "Back Again");
  });

  test("a bad invitation lists every problem", async () => {
    assert.equal((await invite("{not json")).status, 400);
    const res = await invite({ name: " ", email: "nope", role: "boss" });
    assert.equal(res.status, 422);
    const { fields } = await res.json();
    assert.deepEqual(Object.keys(fields).sort(), ["email", "name", "role"]);
  });

  test("removing an active person deactivates them and keeps the row", async () => {
    const res = await call("POST", `/users/${users.inspector.user_id}/deactivate`);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).user.status, "removed");
    const [row] = await sql`SELECT is_active FROM app_user WHERE user_id = ${users.inspector.user_id}`;
    assert.equal(row.is_active, false);
    assert.equal((await signIn(sql as never, "inspector@umbc.edu"))?.is_active, false, "they cannot sign back in");
  });

  test("removing an invited person cancels the invitation, so signing in does not let them in", async () => {
    const { user } = await (await invite({ name: "Never Mind", email: "nevermind@umbc.edu", role: "inspector" })).json();
    const res = await call("POST", `/users/${user.user_id}/deactivate`);
    assert.equal((await res.json()).user.status, "removed");
    assert.equal((await signIn(sql as never, "nevermind@umbc.edu"))?.is_active, false);
  });

  test("an administrator cannot remove themselves", async () => {
    assert.equal((await call("POST", `/users/${users.admin.user_id}/deactivate`)).status, 409);
  });

  test("an unknown or malformed user id is 404 / 400", async () => {
    assert.equal((await call("POST", "/users/999999/deactivate")).status, 404);
    assert.equal((await call("POST", "/users/abc/deactivate")).status, 400);
  });
});
