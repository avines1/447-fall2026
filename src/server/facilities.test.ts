/**
 * Integration tests for the facility routes against a real PostgreSQL.
 *
 *   TEST_DATABASE_URL=postgres://... pnpm test:server
 *
 * Each run builds db/schema.sql in a throwaway schema and drops it afterwards,
 * so it never touches existing tables. Skipped when TEST_DATABASE_URL is unset.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Hono } from "hono";
import postgres from "postgres";
import { createFacilityRoutes } from "./facilities";
import type { AppUser } from "./auth";

const url = process.env.TEST_DATABASE_URL;
const schema = `test_facilities_${Date.now()}`;

describe("GET /api/facilities", { skip: url ? false : "TEST_DATABASE_URL not set" }, () => {
  let sql: postgres.Sql;
  let app: Hono;
  const ids = { pond: 0, noLocation: 0, noTemplates: 0, annual: 0, monthly: 0 };
  const users: Record<string, AppUser> = {};

  before(async () => {
    const admin = postgres(url!, { onnotice: () => {} });
    await admin.unsafe(`CREATE SCHEMA ${schema}`);
    await admin.end();
    sql = postgres(url!, { connection: { search_path: schema }, onnotice: () => {} });
    // schema.sql has its own BEGIN/COMMIT (for psql); postgres.js needs sql.begin instead.
    const ddl = (await readFile(new URL("../../db/schema.sql", import.meta.url), "utf8"))
      .replace(/^\s*(BEGIN|COMMIT);\s*$/gm, "");
    await sql.begin((tx) => tx.unsafe(ddl));

    const [wet] = await sql`INSERT INTO facility_type (type_name) VALUES ('Wet Pond') RETURNING type_id`;
    const [nrd] = await sql`INSERT INTO facility_type (type_name) VALUES ('Non-Rooftop Disconnection') RETURNING type_id`;
    [{ template_id: ids.monthly }] = await sql`
      INSERT INTO inspection_template (type_id, category, form_fields)
      VALUES (${wet.type_id}, 'monthly', ${sql.json({ sections: [] })}) RETURNING template_id`;
    [{ template_id: ids.annual }] = await sql`
      INSERT INTO inspection_template (type_id, category) VALUES (${wet.type_id}, 'annual') RETURNING template_id`;
    [{ facility_id: ids.pond }] = await sql`
      INSERT INTO facility (type_id, bmp_number, bmp_name, outfall_point, drainage_area_code, latitude, longitude)
      VALUES (${wet.type_id}, 'UNASSIGNED-1', 'Library Pond', 'A', 'A1', 39.25597, -76.7121) RETURNING facility_id`;
    [{ facility_id: ids.noLocation }] = await sql`
      INSERT INTO facility (type_id, bmp_number, bmp_name) VALUES (${wet.type_id}, 'UNASSIGNED-2', 'Hidden Pond') RETURNING facility_id`;
    [{ facility_id: ids.noTemplates }] = await sql`
      INSERT INTO facility (type_id, bmp_number, bmp_name) VALUES (${nrd.type_id}, 'UNASSIGNED-3', 'Sidewalk') RETURNING facility_id`;

    for (const [key, active] of [["active", true], ["inactive", false]] as const) {
      const [user] = await sql<AppUser[]>`
        INSERT INTO app_user (name, email, username, password_hash, is_active)
        VALUES (${key}, ${`${key}@umbc.edu`}, ${key}, 'x', ${active})
        RETURNING user_id, name, email, role, is_active`;
      users[key] = user;
    }

    const inspect = (date: string, status: string, boxFileId: string | null) => sql`
      INSERT INTO inspection (facility_id, template_id, inspector_id, inspection_date, inspection_type, compliance_status, box_file_id)
      VALUES (${ids.pond}, ${ids.annual}, ${users.active.user_id}, ${date}, 'routine', ${status}, ${boxFileId})`;
    await inspect("2026-03-01", "compliant", "box-1");
    await inspect("2026-09-15", "non-compliant", null);

    app = new Hono().route("/api/facilities", createFacilityRoutes({
      getSql: () => sql,
      // Tests pick the signed-in user with a header; no header = signed out.
      resolveUser: async (c) => users[c.req.header("x-test-user") ?? ""] ?? null,
    }));
  });

  after(async () => {
    await sql?.unsafe(`DROP SCHEMA ${schema} CASCADE`);
    await sql?.end();
  });

  const get = (path: string, user: string | null = "active") =>
    app.request(`/api/facilities${path}`, { headers: user ? { "x-test-user": user } : {} });

  test("lists every facility, with null coordinates where unknown", async () => {
    const res = await get("");
    assert.equal(res.status, 200);
    const { facilities } = await res.json();
    assert.equal(facilities.length, 3);
    assert.deepEqual(facilities[0], {
      facility_id: ids.pond,
      bmp_number: "UNASSIGNED-1",
      bmp_name: "Library Pond",
      type_name: "Wet Pond",
      latitude: 39.25597,
      longitude: -76.7121,
    });
    assert.equal(facilities[1].latitude, null);
  });

  test("returns a facility with its inspections, newest first", async () => {
    const res = await get(`/${ids.pond}`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.type_name, "Wet Pond");
    assert.equal(json.outfall_point, "A");
    assert.equal(json.drainage_area_code, "A1");
    assert.equal(json.latitude, 39.25597);
    assert.deepEqual(json.inspections.map((i: { inspection_date: string }) => i.inspection_date), ["2026-09-15", "2026-03-01"]);
    assert.deepEqual(
      { ...json.inspections[1], inspection_id: 0 },
      {
        inspection_id: 0,
        inspection_date: "2026-03-01",
        inspection_type: "routine",
        compliance_status: "compliant",
        category: "annual",
        inspector_name: "active",
        has_report: true,
      },
    );
    assert.equal(json.inspections[0].has_report, false);
  });

  test("a facility with no inspections has an empty list", async () => {
    const json = await (await get(`/${ids.noLocation}`)).json();
    assert.deepEqual(json.inspections, []);
  });

  test("returns the templates for the facility's type", async () => {
    const res = await get(`/${ids.pond}/template`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.facility_id, ids.pond);
    assert.deepEqual(json.templates.map((t: { category: string }) => t.category), ["monthly", "annual"]);
    assert.deepEqual(json.templates[0].form_fields, { sections: [] });
  });

  test("a facility type with no form has no templates", async () => {
    const json = await (await get(`/${ids.noTemplates}/template`)).json();
    assert.deepEqual(json.templates, []);
  });

  test("an unknown facility is 404", async () => {
    assert.equal((await get("/999999")).status, 404);
    assert.equal((await get("/999999/template")).status, 404);
  });

  test("an id that is not a positive integer is 400", async () => {
    for (const id of ["abc", "0", "-1", "1.5", "2147483648"]) {
      assert.equal((await get(`/${id}`)).status, 400, id);
      assert.equal((await get(`/${id}/template`)).status, 400, id);
    }
  });

  test("needs a signed-in, active user", async () => {
    for (const path of ["", `/${ids.pond}`, `/${ids.pond}/template`]) {
      assert.equal((await get(path, null)).status, 401, path);
      assert.equal((await get(path, "inactive")).status, 403, path);
    }
  });
});
