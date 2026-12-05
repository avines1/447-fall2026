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
import type { EmailMessage, EmailSender } from "../services/email_service";
import { retryAlerts, startAlertRetries } from "../alerts/sendAlert";
import type { AlertDeps } from "../alerts/sendAlert";

const url = process.env.TEST_DATABASE_URL;
const schema = `test_inspections_${Date.now()}`;
const WORK_CONTROL = "workcontrol@example.edu";
const APP_URL = "https://stormwater.example.edu";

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
  // Every email the app sends, instead of sending it. Tests that break email put it back.
  const emails: EmailMessage[] = [];
  let email: () => EmailSender;
  const workingEmail = (): EmailSender => ({
    send: async (message) => {
      emails.push(message);
      return { messageId: `message-${emails.length}`, accepted: [String(message.to)], rejected: [] };
    },
  });
  const emailDown = (): EmailSender => ({ send: () => Promise.reject(new Error("SMTP server unreachable")) });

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
    email = workingEmail;
    app = new Hono().route("/api/inspections", createInspectionRoutes({
      getSql: () => sql,
      // Tests pick the signed-in user with a header; no header = signed out.
      resolveUser: async (c) => users[c.req.header("x-test-user") ?? ""] ?? null,
      workControlEmail: WORK_CONTROL,
      getStorage: () => storage(),
      getEmail: () => email(),
      appUrl: APP_URL,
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

  test("a Fail makes it non-compliant and creates an alert, whatever the client claims", async () => {
    const res = await post(body({ answers: { ...allPass, mulch_layer: "fail" }, compliance_status: "compliant" }));
    assert.equal(res.status, 201);
    const json = await res.json();
    assert.equal(json.compliance_status, "non-compliant");
    assert.deepEqual(json.failed_items, [{ id: "mulch_layer", label: "Mulch layer" }]);

    const [alert] = await sql`SELECT * FROM alert WHERE alert_id = ${json.alert_id}`;
    assert.equal(alert.inspection_id, json.inspection_id);
    assert.equal(alert.recipient_email, WORK_CONTROL);
  });

  describe("emailing Work Control (UFW-72, UFW-73)", () => {
    test("a failed inspection is emailed with the BMP, the failed items, the report link and the PDF", async () => {
      const before = emails.length;
      const json = await (await post(failing())).json();
      assert.equal(emails.length, before + 1);
      const sent = emails.at(-1)!;

      assert.equal(sent.to, WORK_CONTROL);
      assert.equal(sent.subject, `Failed BMP inspection: Test MBR (UMBC15BMP0038), ${new Date(`${body().inspection_date}T12:00:00Z`).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" })}`);
      assert.match(sent.text, /^1\. Mulch layer: Fail$/m);
      assert.match(sent.text, /^ {3}Remedial action: \S/m);
      assert.match(sent.text, /^Inspector: active \(active@umbc\.edu\)$/m);
      assert.ok(sent.text.includes(`${APP_URL}/api/inspections/${json.inspection_id}/pdf`));
      assert.ok(sent.html?.includes("Mulch layer: Fail"));

      assert.equal(sent.attachments?.length, 1);
      const [pdf] = sent.attachments!;
      assert.equal(pdf.filename, `inspection-${json.inspection_id}-${body().inspection_date}.pdf`);
      assert.equal(pdf.contentType, "application/pdf");
      assert.deepEqual(Buffer.from(pdf.content), uploads.at(-1)!.data, "the same PDF that was stored in Box");
    });

    test("a sent alert is marked sent with its sent_date, and the reply says so", async () => {
      const startedAt = new Date();
      const json = await (await post(failing())).json();
      assert.equal(json.alert_status, "sent");
      const [alert] = await sql`SELECT status, sent_date FROM alert WHERE alert_id = ${json.alert_id}`;
      assert.equal(alert.status, "sent");
      assert.ok(alert.sent_date instanceof Date);
      assert.ok(alert.sent_date.getTime() >= startedAt.getTime() - 1000);
    });

    test("a compliant inspection sends nothing", async () => {
      const before = emails.length;
      const json = await (await post(body())).json();
      assert.equal(json.alert_status, null);
      assert.equal(emails.length, before);
    });

    for (const [name, broken] of [
      ["the email cannot be sent", emailDown],
      ["email is not configured", () => { throw new Error("Email is not configured: set EMAIL_TRANSPORT (smtp or log) and EMAIL_FROM"); }],
    ] as [string, () => EmailSender][]) {
      test(`when ${name}, the inspection is still saved and the alert is marked failed`, async () => {
        email = broken;
        const res = await post(failing());
        email = workingEmail;
        assert.equal(res.status, 201);
        const json = await res.json();
        assert.equal(json.alert_status, "failed");
        const [alert] = await sql`SELECT status, sent_date FROM alert WHERE alert_id = ${json.alert_id}`;
        assert.equal(alert.status, "failed");
        assert.equal(alert.sent_date, null);
        const [row] = await sql`SELECT count(*)::int AS n FROM inspection WHERE inspection_id = ${json.inspection_id}`;
        assert.equal(row.n, 1);
      });
    }

    test("a resent submission sends no second email", async () => {
      const submission_id = randomUUID();
      const before = emails.length;
      const first = await (await post(failing({ submission_id }))).json();
      const again = await (await post(failing({ submission_id }))).json();
      assert.equal(emails.length, before + 1);
      assert.equal(again.alert_status, "sent");
      assert.deepEqual(again, first);
    });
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

  describe("retrying alerts (UFW-74)", () => {
    const deps = (): AlertDeps => ({
      getSql: () => sql,
      getEmail: () => email(),
      getStorage: () => storage(),
      appUrl: APP_URL,
      downloadTimeoutMs: 50,
    });
    // Leave only the alerts a test makes itself due for a retry.
    const settleOthers = () => sql`UPDATE alert SET status = 'sent', sent_date = now() WHERE status <> 'sent'`;
    /** A failed inspection whose email did not go out. */
    const unsent = async () => {
      email = emailDown;
      const json = await (await post(failing())).json();
      email = workingEmail;
      return json as { inspection_id: number; alert_id: number };
    };
    const statusOf = async (alertId: number) =>
      (await sql`SELECT status, sent_date FROM alert WHERE alert_id = ${alertId}`)[0];

    test("sends failed and pending alerts with the PDF from Box, then marks them sent", async () => {
      await settleOthers();
      const failed = await unsent();
      const pending = await unsent();
      await sql`UPDATE alert SET status = 'pending' WHERE alert_id = ${pending.alert_id}`;
      const before = emails.length;

      assert.deepEqual(await retryAlerts(deps()), { sent: 2, failed: 0, skipped: 0 });
      const sent = emails.slice(before);
      assert.equal(sent.length, 2);
      assert.ok(sent.every((m) => m.to === WORK_CONTROL && m.attachments?.length === 1));
      assert.ok(sent[0].text.includes(`/api/inspections/${failed.inspection_id}/pdf`), "oldest first");
      const [boxFile] = await sql`SELECT box_file_id FROM inspection WHERE inspection_id = ${failed.inspection_id}`;
      assert.deepEqual(Buffer.from(sent[0].attachments![0].content), uploads[Number(boxFile.box_file_id.replace("box-", "")) - 1].data);
      for (const { alert_id } of [failed, pending]) {
        const alert = await statusOf(alert_id);
        assert.equal(alert.status, "sent");
        assert.ok(alert.sent_date instanceof Date);
      }
    });

    test("never sends an alert twice", async () => {
      await settleOthers();
      await unsent();
      const before = emails.length;
      await retryAlerts(deps());
      assert.deepEqual(await retryAlerts(deps()), { sent: 0, failed: 0, skipped: 0 });
      assert.equal(emails.length, before + 1);
    });

    test("an alert that still cannot be sent stays failed for the next retry", async () => {
      await settleOthers();
      const { alert_id } = await unsent();
      email = emailDown;
      assert.deepEqual(await retryAlerts(deps()), { sent: 0, failed: 1, skipped: 0 });
      email = workingEmail;
      assert.equal((await statusOf(alert_id)).status, "failed");
      assert.deepEqual(await retryAlerts(deps()), { sent: 1, failed: 0, skipped: 0 });
      assert.equal((await statusOf(alert_id)).status, "sent");
    });

    test("when Box cannot return the PDF, the alert goes without it", async () => {
      await settleOthers();
      const { alert_id } = await unsent();
      storage = boxDown;
      const result = await retryAlerts(deps());
      storage = workingStorage;
      assert.deepEqual(result, { sent: 1, failed: 0, skipped: 0 });
      assert.equal(emails.at(-1)!.attachments, undefined);
      assert.match(emails.at(-1)!.text, /Failed items:/);
      assert.equal((await statusOf(alert_id)).status, "sent");
    });

    test("two retries at once send each alert once", async () => {
      await settleOthers();
      const made = [await unsent(), await unsent(), await unsent()];
      const before = emails.length;
      // A slow server, so both retries are working at the same time.
      email = () => ({
        send: async (message) => {
          await new Promise((resolve) => setTimeout(resolve, 30));
          return workingEmail().send(message);
        },
      });
      const results = await Promise.all([retryAlerts(deps()), retryAlerts(deps())]);
      email = workingEmail;
      assert.equal(results[0].sent + results[1].sent, 3);
      assert.equal(emails.length, before + 3);
      const inspections = emails.slice(before).map((m) => m.attachments![0].filename).sort();
      assert.deepEqual(inspections, made.map((m) => `inspection-${m.inspection_id}-${body().inspection_date}.pdf`).sort());
    });

    test("the background retry sends unsent alerts by itself", async () => {
      await settleOthers();
      const { alert_id } = await unsent();
      const stop = startAlertRetries(deps(), 60_000, 0);
      try {
        const deadline = Date.now() + 5000;
        while ((await statusOf(alert_id)).status !== "sent" && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      } finally {
        stop();
      }
      assert.equal((await statusOf(alert_id)).status, "sent");
    });
  });
});
