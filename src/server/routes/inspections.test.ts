/**
 * Integration tests for POST /api/inspections against a real PostgreSQL.
 *
 *   TEST_DATABASE_URL=postgres://... pnpm test:server
 *
 * Each run builds db/schema.sql in a throwaway schema and drops it afterwards,
 * so it never touches existing tables. Skipped when TEST_DATABASE_URL is unset.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import postgres from "postgres";
import { createInspectionRoutes } from "./inspections";
import type { ReportStorage } from "./inspections";
import { TEMPLATES_BY_TYPE } from "../../inspections/shared/templates";
import type { AppUser } from "../auth";

const url = process.env.TEST_DATABASE_URL;
const schema = `test_inspections_${Date.now()}`;
const WORK_CONTROL = "workcontrol@example.edu";

describe("POST /api/inspections", { skip: url ? false : "TEST_DATABASE_URL not set" }, () => {
  let sql: postgres.Sql;
  let app: Hono;
  const ids = { facility: 0, otherFacility: 0, template: 0 };
  const users: Record<string, AppUser> = {};
  const uploads: { data: Buffer; fileName: string }[] = [];
  // What the next upload does. Tests that change it put it back.
  let storage: () => ReportStorage;
  const workingStorage = (): ReportStorage => ({
    uploadBuffer: async (data, fileName) => {
      uploads.push({ data, fileName });
      return { id: `box-${uploads.length}` };
    },
    downloadBuffer: async (fileId) => {
      const upload = uploads[Number(fileId.replace("box-", "")) - 1];
      if (!upload) throw new Error(`Box file ${fileId} does not exist`);
      return upload.data;
    },
  });
  const boxDown = (): ReportStorage => ({
    uploadBuffer: () => Promise.reject(new Error("Box is down")),
    downloadBuffer: () => Promise.reject(new Error("Box is down")),
  });

  before(async () => {
    const admin = postgres(url!, { onnotice: () => {} });
    await admin.unsafe(`CREATE SCHEMA ${schema}`);
    await admin.end();
    sql = postgres(url!, { connection: { search_path: schema }, onnotice: () => {} });
    // schema.sql has its own BEGIN/COMMIT (for psql); postgres.js needs sql.begin instead.
    const ddl = (await readFile(new URL("../../../db/schema.sql", import.meta.url), "utf8"))
      .replace(/^\s*(BEGIN|COMMIT);\s*$/gm, "");
    await sql.begin((tx) => tx.unsafe(ddl));

    const template = TEMPLATES_BY_TYPE["Micro-Bioretention"].find((t) => t.category === "monthly")!;
    const [micro] = await sql`INSERT INTO facility_type (type_name) VALUES ('Micro-Bioretention') RETURNING type_id`;
    const [pond] = await sql`INSERT INTO facility_type (type_name) VALUES ('Wet Pond') RETURNING type_id`;
    [{ template_id: ids.template }] = await sql`
      INSERT INTO inspection_template (type_id, category, form_fields)
      VALUES (${micro.type_id}, 'monthly', ${sql.json(template.form_fields as postgres.JSONValue)}) RETURNING template_id`;
    [{ facility_id: ids.facility }] = await sql`
      INSERT INTO facility (type_id, bmp_number, bmp_name) VALUES (${micro.type_id}, 'UMBC15BMP0038', 'Test MBR') RETURNING facility_id`;
    [{ facility_id: ids.otherFacility }] = await sql`
      INSERT INTO facility (type_id, bmp_number, bmp_name) VALUES (${pond.type_id}, 'UMBC92BMP0001', 'Library Pond') RETURNING facility_id`;
    for (const [key, active] of [["active", true], ["inactive", false]] as const) {
      const [user] = await sql<AppUser[]>`
        INSERT INTO app_user (name, email, is_invited, is_active)
        VALUES (${key}, ${`${key}@umbc.edu`}, false, ${active})
        RETURNING user_id, name, email, role, is_active`;
      users[key] = user;
    }
    // Signed in, but not in app_user, so the inspection insert fails.
    users.ghost = { ...users.active, user_id: 999999 };

    storage = workingStorage;
    app = new Hono().route("/api/inspections", createInspectionRoutes({
      getSql: () => sql,
      // Tests pick the signed-in user with a header; no header = signed out.
      resolveUser: async (c) => users[c.req.header("x-test-user") ?? ""] ?? null,
      workControlEmail: WORK_CONTROL,
      getStorage: () => storage(),
      uploadTimeoutMs: 50,
    }));
  });

  after(async () => {
    await sql?.unsafe(`DROP SCHEMA ${schema} CASCADE`);
    await sql?.end();
  });

  const allPass = {
    debris_trash: "pass",
    plant_health: "pass",
    vegetative_cover: "pass",
    mulch_layer: "pass",
    bmp_present: "yes",
    verification_result: "functioning",
    notes: "All good",
  };

  const body = (overrides: Record<string, unknown> = {}) => ({
    facility_id: ids.facility,
    template_id: ids.template,
    inspection_date: new Date().toISOString().slice(0, 10),
    inspection_type: "routine",
    answers: allPass,
    ...overrides,
  });

  const post = (payload: unknown, user: string | null = "active") =>
    app.request("/api/inspections", {
      method: "POST",
      headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}) },
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    });

  test("stores a compliant inspection with its answers and no alert", async () => {
    const res = await post(body());
    assert.equal(res.status, 201);
    const json = await res.json();
    assert.equal(json.compliance_status, "compliant");
    assert.equal(json.alert_id, null);
    assert.equal(res.headers.get("location"), `/api/inspections/${json.inspection_id}`);

    const [row] = await sql`SELECT * FROM inspection WHERE inspection_id = ${json.inspection_id}`;
    assert.equal(row.inspector_id, users.active.user_id);
    assert.equal(row.notes, "All good");
    assert.equal(row.responses.debris_trash, "pass");
    assert.equal(row.responses.inspection_date, undefined, "details are columns, not responses");
    assert.equal(row.box_file_id, json.box_file_id);
  });

  test("stores the report in Box before the row, under the inspection's own id", async () => {
    const res = await post(body());
    const json = await res.json();
    const upload = uploads.at(-1)!;
    assert.equal(json.box_file_id, `box-${uploads.length}`);
    assert.match(upload.fileName, new RegExp(`^inspection-${json.inspection_id}-${body().inspection_date}-\\d{8}T\\d{6}\\.pdf$`));
    assert.equal(upload.data.subarray(0, 5).toString(), "%PDF-");
  });

  test("reserved ids keep rising, and a failed upload only leaves a gap", async () => {
    const first = (await (await post(body())).json()).inspection_id;
    storage = boxDown;
    await post(body());
    storage = workingStorage;
    const second = (await (await post(body())).json()).inspection_id;
    assert.equal(second, first + 2);
  });

  const count = async () => {
    const [row] = await sql`SELECT (SELECT count(*) FROM inspection)::int AS inspections, (SELECT count(*) FROM alert)::int AS alerts`;
    return row;
  };

  const failing = (extra: Record<string, unknown> = {}) => body({ answers: { ...allPass, mulch_layer: "fail" }, ...extra });

  for (const [name, broken] of [
    ["the upload fails", boxDown],
    ["Box is not configured", () => { throw new Error("BoxStorageService requires clientId and clientSecret"); }],
    ["the upload hangs", () => ({ ...boxDown(), uploadBuffer: () => new Promise<never>(() => {}) })],
  ] as [string, () => ReportStorage][]) {
    test(`502 and nothing stored when ${name}`, async () => {
      const before = await count();
      storage = broken;
      const res = await post(failing());
      storage = workingStorage;
      assert.equal(res.status, 502);
      assert.match((await res.json()).error, /nothing was recorded/);
      assert.deepEqual(await count(), before);
    });
  }

  test("retrying after a failed upload works", async () => {
    storage = boxDown;
    const res = await post(failing());
    storage = workingStorage;
    assert.equal(res.status, 502);
    assert.equal((await post(failing())).status, 201);
  });

  test("500 and nothing stored when the database write fails after the upload", async () => {
    const before = await count();
    const uploaded = uploads.length;
    const res = await post(failing(), "ghost");
    assert.equal(res.status, 500);
    assert.equal(uploads.length, uploaded + 1);
    assert.deepEqual(await count(), before);
  });

  test("an invalid inspection never reaches Box", async () => {
    const uploaded = uploads.length;
    assert.equal((await post(body({ answers: {} }))).status, 422);
    assert.equal(uploads.length, uploaded);
  });

  test("a Fail makes it non-compliant and creates a pending alert, whatever the client claims", async () => {
    const res = await post(body({ answers: { ...allPass, mulch_layer: "fail" }, compliance_status: "compliant" }));
    assert.equal(res.status, 201);
    const json = await res.json();
    assert.equal(json.compliance_status, "non-compliant");
    assert.deepEqual(json.failed_items, [{ id: "mulch_layer", label: "Mulch layer" }]);

    const [alert] = await sql`SELECT * FROM alert WHERE alert_id = ${json.alert_id}`;
    assert.equal(alert.inspection_id, json.inspection_id);
    assert.equal(alert.recipient_email, WORK_CONTROL);
    assert.equal(alert.status, "pending");
  });

  test("a failOn answer (needs maintenance) is non-compliant too", async () => {
    const res = await post(body({ answers: { ...allPass, verification_result: "maintenance" } }));
    assert.equal((await res.json()).compliance_status, "non-compliant");
  });

  test("ignores an inspector_id in the body", async () => {
    const res = await post(body({ inspector_id: users.inactive.user_id }));
    const [row] = await sql`SELECT inspector_id FROM inspection WHERE inspection_id = ${(await res.json()).inspection_id}`;
    assert.equal(row.inspector_id, users.active.user_id);
  });

  test("401 when signed out, 403 when deactivated", async () => {
    assert.equal((await post(body(), null)).status, 401);
    assert.equal((await post(body(), "inactive")).status, 403);
  });

  test("400 for malformed JSON and a wrong body shape", async () => {
    assert.equal((await post("{not json")).status, 400);
    const res = await post({ facility_id: "1", answers: [] });
    assert.equal(res.status, 400);
    const { fields } = await res.json();
    assert.ok(fields.facility_id && fields.template_id && fields.answers);
  });

  test("404 for an unknown facility or template", async () => {
    assert.equal((await post(body({ facility_id: 999999 }))).status, 404);
    assert.equal((await post(body({ template_id: 999999 }))).status, 404);
  });

  test("422 when the template is for another facility type", async () => {
    assert.equal((await post(body({ facility_id: ids.otherFacility }))).status, 422);
  });

  test("422 lists missing required answers, unknown fields and bad details", async () => {
    const { debris_trash: _omitted, ...missing } = allPass;
    const res = await post(body({
      answers: { ...missing, made_up: "x", inspection_date: "2020-01-01" },
      inspection_type: "weekly",
    }));
    assert.equal(res.status, 422);
    const { fields } = await res.json();
    assert.ok(fields["answers.debris_trash"], "required answer missing");
    assert.ok(fields["answers.made_up"], "unknown field");
    assert.ok(fields["answers.inspection_date"], "reserved id in answers");
    assert.ok(fields.inspection_type, "type not one of the options");
  });

  test("422 for an impossible or future date", async () => {
    assert.equal((await post(body({ inspection_date: "2026-02-30" }))).status, 422);
    assert.equal((await post(body({ inspection_date: "2999-01-01" }))).status, 422);
  });

  test("nothing is written when validation fails", async () => {
    const [{ count: before }] = await sql`SELECT count(*)::int AS count FROM inspection`;
    await post(body({ answers: {} }));
    const [{ count: afterCount }] = await sql`SELECT count(*)::int AS count FROM inspection`;
    assert.equal(afterCount, before);
  });

  describe("resending a submission", () => {
    const rows = async () => {
      const [r] = await sql`SELECT (SELECT count(*) FROM inspection)::int AS inspections, (SELECT count(*) FROM alert)::int AS alerts`;
      return r;
    };

    test("a resend gets the saved inspection back, with no second save, upload or alert", async () => {
      const submission_id = randomUUID();
      const before = await rows();
      const uploaded = uploads.length;
      const first = await post(failing({ submission_id }));
      assert.equal(first.status, 201);
      const firstJson = await first.json();
      const again = await post(failing({ submission_id }));
      assert.equal(again.status, 200);
      assert.deepEqual(await again.json(), firstJson);
      assert.equal(again.headers.get("location"), `/api/inspections/${firstJson.inspection_id}`);
      assert.deepEqual(await rows(), { inspections: before.inspections + 1, alerts: before.alerts + 1 });
      assert.equal(uploads.length, uploaded + 1);
    });

    test("two copies sent at once are saved once", async () => {
      const submission_id = randomUUID();
      const before = await rows();
      const replies = await Promise.all([post(failing({ submission_id })), post(failing({ submission_id }))]);
      assert.deepEqual(replies.map((r) => r.status).sort(), [200, 201]);
      const [a, b] = await Promise.all(replies.map((r) => r.json()));
      assert.equal(a.inspection_id, b.inspection_id);
      assert.deepEqual(await rows(), { inspections: before.inspections + 1, alerts: before.alerts + 1 });
    });

    test("409 when the id was already used for another facility", async () => {
      const submission_id = randomUUID();
      assert.equal((await post(body({ submission_id }))).status, 201);
      const res = await post(body({ submission_id, facility_id: ids.otherFacility }));
      assert.equal(res.status, 409);
    });

    test("400 for an id that is not a UUID", async () => {
      const res = await post(body({ submission_id: "not-a-uuid" }));
      assert.equal(res.status, 400);
      assert.ok((await res.json()).fields.submission_id);
    });
  });

  describe("GET /api/inspections/:id/pdf", () => {
    const pdf = (id: number | string, user: string | null = "active") =>
      app.request(`/api/inspections/${id}/pdf`, { headers: user ? { "x-test-user": user } : {} });

    test("returns the stored report as an inline PDF", async () => {
      const saved = await (await post(body())).json();
      const res = await pdf(saved.inspection_id);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("content-type"), "application/pdf");
      assert.equal(
        res.headers.get("content-disposition"),
        `inline; filename="inspection-${saved.inspection_id}-${body().inspection_date}.pdf"`,
      );
      const bytes = Buffer.from(await res.arrayBuffer());
      assert.deepEqual(bytes, uploads.at(-1)!.data);
    });

    test("404 for an unknown inspection, or one with no stored report", async () => {
      assert.equal((await pdf(999999)).status, 404);
      const [{ inspection_id }] = await sql`
        INSERT INTO inspection (facility_id, template_id, inspector_id, inspection_type, compliance_status)
        VALUES (${ids.facility}, ${ids.template}, ${users.active.user_id}, 'routine', 'compliant')
        RETURNING inspection_id`;
      const res = await pdf(inspection_id);
      assert.equal(res.status, 404);
      assert.match((await res.json()).error, /no stored report/);
    });

    test("502 when Box cannot return the file", async () => {
      const saved = await (await post(body())).json();
      storage = boxDown;
      const res = await pdf(saved.inspection_id);
      storage = workingStorage;
      assert.equal(res.status, 502);
    });

    test("400 for an id that is not a positive integer", async () => {
      for (const id of ["abc", "0", "-1", "2147483648"]) assert.equal((await pdf(id)).status, 400, id);
    });

    test("401 when signed out, 403 when deactivated", async () => {
      const saved = await (await post(body())).json();
      assert.equal((await pdf(saved.inspection_id, null)).status, 401);
      assert.equal((await pdf(saved.inspection_id, "inactive")).status, 403);
    });
  });
});
