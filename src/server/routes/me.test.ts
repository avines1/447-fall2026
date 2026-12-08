import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { createMeRoutes } from "./me";
import type { AppUser } from "../auth";

const user = (role: AppUser["role"], is_active = true): AppUser => ({
  user_id: role === "admin" ? 1 : 2,
  name: role === "admin" ? "Ada Admin" : "Ian Inspector",
  email: `${role}@umbc.edu`,
  is_invited: false,
  role,
  is_active,
});

const users: Record<string, AppUser> = {
  admin: user("admin"),
  inspector: user("inspector"),
  removed: user("admin", false),
};

// Tests pick the signed-in user with a header; no header = signed out.
const app = new Hono().route("/api/me", createMeRoutes({
  resolveUser: async (c) => users[c.req.header("x-test-user") ?? ""] ?? null,
}));

const get = (who: string | null) =>
  app.request("/api/me", { headers: who ? { "x-test-user": who } : {} });

describe("GET /api/me", () => {
  test("returns the signed-in administrator with their role", async () => {
    const res = await get("admin");
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      user: { user_id: 1, name: "Ada Admin", email: "admin@umbc.edu", role: "admin" },
    });
  });

  test("returns an inspector's role as inspector", async () => {
    const res = await get("inspector");
    assert.equal(res.status, 200);
    assert.equal((await res.json()).user.role, "inspector");
  });

  test("401 when signed out", async () => {
    assert.equal((await get(null)).status, 401);
  });

  test("403 for a deactivated account, even an administrator", async () => {
    assert.equal((await get("removed")).status, 403);
  });
});
