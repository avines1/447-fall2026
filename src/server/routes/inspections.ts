import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Context } from "hono";
import type { Sql } from "../db";
import type { ResolveUser } from "../auth";
import { parseId, problem } from "./http";
import {
  allFields,
  failedFields,
  initialFormValues,
  parseFormFields,
  validateFormValues,
} from "../../inspections/shared/formFields";
import type { FormValues } from "../../inspections/shared/formFields";
import { DETAIL_FIELD_IDS, withInspectionDetails } from "../../inspections/shared/inspection";
import { renderInspectionPdf } from "../reports/inspectionPdf";
import type { ReportFacility } from "../reports/inspectionPdf";
import type { EmailSender } from "../services/email_service";
import { sendAlert } from "../alerts/sendAlert";
import type { AlertOutcome } from "../alerts/sendAlert";

/** Where inspection reports are kept; BoxStorageService in the running app. */
export interface ReportStorage {
  uploadBuffer(data: Buffer, fileName: string): Promise<{ id: string }>;
  downloadBuffer(fileId: string): Promise<Buffer>;
}

export interface InspectionRouteDeps {
  getSql: () => Sql;
  resolveUser: ResolveUser;
  /** Where failed-inspection alerts go (Work Control). */
  workControlEmail: string | undefined;
  /** Throws when storage is not configured. */
  getStorage: () => ReportStorage;
  /** Sends the Work Control alert. Throws when email is not configured; the alert is then retried later. */
  getEmail: () => EmailSender;
  /** The app's public address (APP_URL), for the report link in alerts. Defaults to the request's own origin. */
  appUrl?: string;
  /** How long to wait for an upload or download before giving up. */
  uploadTimeoutMs?: number;
}

const DEFAULT_UPLOAD_TIMEOUT_MS = 30_000;

/** Reject if the work takes too long, so an inspector is not left waiting on Box. */
async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** The body of POST /api/inspections. */
interface SubmissionBody {
  facility_id: number;
  template_id: number;
  inspection_date: string;
  inspection_type: string;
  answers: Record<string, unknown>;
  /** Chosen by the client for this filled-in form; a resend repeats it. */
  submission_id?: string;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isId = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Check the body's shape. Field-level checks (required answers, valid choices,
 * date format) happen later against the template. Returns field → message.
 */
function checkBodyShape(body: unknown): { ok: true; body: SubmissionBody } | { ok: false; fields: Record<string, string> } {
  if (!isObject(body)) return { ok: false, fields: { body: "must be a JSON object" } };
  const fields: Record<string, string> = {};
  if (!isId(body.facility_id)) fields.facility_id = "must be a positive integer";
  if (!isId(body.template_id)) fields.template_id = "must be a positive integer";
  if (typeof body.inspection_date !== "string") fields.inspection_date = "must be a YYYY-MM-DD string";
  if (typeof body.inspection_type !== "string") fields.inspection_type = "must be a string";
  if (!isObject(body.answers)) fields.answers = "must be an object keyed by field id";
  if (body.submission_id !== undefined && (typeof body.submission_id !== "string" || !UUID.test(body.submission_id))) {
    fields.submission_id = "must be a UUID";
  }
  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return { ok: true, body: body as unknown as SubmissionBody };
}

/** A real calendar date, not later than tomorrow (UTC, to allow for time zones). */
function checkDate(date: string): string | null {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return "is not a valid date";
  const tomorrow = new Date();
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  if (date > tomorrow.toISOString().slice(0, 10)) return "cannot be in the future";
  return null;
}

/**
 * POST /api/inspections: record a submitted inspection.
 *
 * The inspector is whoever is signed in, never a field in the body. The
 * template is re-read from the database and the answers re-validated against
 * it, and compliance_status is computed here; anything the client sends for it
 * is ignored.
 *
 * The report goes to Box first, so no row ever points at a missing file: if the
 * upload fails, nothing is stored and the inspector can retry. The inspection
 * id is reserved beforehand so the PDF can print it and its file name is unique.
 * The inspection and, when it failed, its pending alert are then written in one
 * transaction, so a failed inspection is never stored without its alert.
 *
 * Once both are saved, the alert is emailed to Work Control with the report
 * attached (see alerts/sendAlert.ts). If that fails the inspection still
 * counts as saved: the alert is marked failed and the server retries it.
 */
export function createInspectionRoutes(deps: InspectionRouteDeps): Hono {
  const app = new Hono();

  app.post("/", bodyLimit({ maxSize: 256 * 1024, onError: (c) => problem(c, 400, "Request body is too large") }), async (c) => {
    const user = await deps.resolveUser(c);
    if (!user) return problem(c, 401, "Sign-in required");
    if (!user.is_active) return problem(c, 403, "This account has been deactivated");

    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return problem(c, 400, "Body must be valid JSON");
    }
    const shape = checkBodyShape(raw);
    if (!shape.ok) return problem(c, 400, "Invalid submission", shape.fields);
    const body = shape.body;

    const sql = deps.getSql();

    // A resend of a submission already saved gets the saved inspection back,
    // with no second upload or alert.
    if (body.submission_id) {
      const existing = await findSubmission(sql, body.submission_id);
      if (existing) {
        if (existing.facility_id !== body.facility_id || existing.template_id !== body.template_id) {
          return problem(c, 409, "This submission id was already used for a different inspection", {
            submission_id: "already used",
          });
        }
        return savedResponse(c, existing);
      }
    }

    const [facility] = await sql<(ReportFacility & { facility_id: number; type_id: number })[]>`
      SELECT f.facility_id, f.type_id, f.bmp_name, f.bmp_number, t.type_name, f.asset_tag,
             f.outfall_point, f.drainage_area_code, f.latitude, f.longitude
      FROM facility f
      JOIN facility_type t USING (type_id)
      WHERE f.facility_id = ${body.facility_id}
    `;
    if (!facility) return problem(c, 404, `Facility ${body.facility_id} not found`);

    const [template] = await sql<{ template_id: number; type_id: number; category: string; form_fields: unknown }[]>`
      SELECT template_id, type_id, category, form_fields FROM inspection_template WHERE template_id = ${body.template_id}
    `;
    if (!template) return problem(c, 404, `Template ${body.template_id} not found`);
    if (template.type_id !== facility.type_id) {
      return problem(c, 422, "This template is not for this facility's type", { template_id: "does not match the facility type" });
    }

    // The same form the inspector filled in: the template plus the date/type section.
    const parsed = parseFormFields(withInspectionDetails(template.form_fields));
    if (!parsed.ok) return problem(c, 500, `Template ${template.template_id} is invalid: ${parsed.error}`);
    const form = parsed.form;

    const known = new Set(allFields(form).map((f) => f.id));
    const reserved = new Set<string>(Object.values(DETAIL_FIELD_IDS));
    const fieldErrors: Record<string, string> = {};
    for (const key of Object.keys(body.answers)) {
      if (!known.has(key) || reserved.has(key)) fieldErrors[`answers.${key}`] = "is not a field of this template";
    }

    const values: FormValues = initialFormValues(form, {
      ...(body.answers as FormValues),
      [DETAIL_FIELD_IDS.date]: body.inspection_date,
      [DETAIL_FIELD_IDS.type]: body.inspection_type,
    });
    for (const [id, message] of Object.entries(validateFormValues(form, values))) {
      fieldErrors[reserved.has(id) ? id : `answers.${id}`] = message;
    }
    if (!fieldErrors[DETAIL_FIELD_IDS.date]) {
      const dateError = checkDate(body.inspection_date);
      if (dateError) fieldErrors[DETAIL_FIELD_IDS.date] = dateError;
    }
    if (Object.keys(fieldErrors).length > 0) return problem(c, 422, "The inspection has errors", fieldErrors);

    const failed = failedFields(form, values);
    const complianceStatus = failed.length > 0 ? "non-compliant" : "compliant";
    if (complianceStatus === "non-compliant" && !deps.workControlEmail) {
      // Refuse rather than store a failure nobody will be told about.
      return problem(c, 500, "WORK_CONTROL_EMAIL is not configured, so a failed inspection cannot raise its alert");
    }

    const { [DETAIL_FIELD_IDS.date]: _date, [DETAIL_FIELD_IDS.type]: _type, ...responses } = values;
    const notes = typeof responses.notes === "string" ? responses.notes : null;

    const [{ id: inspectionId }] = await sql<{ id: number }[]>`
      SELECT nextval(pg_get_serial_sequence('inspection', 'inspection_id'))::int AS id
    `;

    let boxFileId: string;
    let pdf: Uint8Array;
    const submittedAt = new Date();
    try {
      pdf = await renderInspectionPdf({
        form,
        answers: values,
        facility,
        inspector: { name: user.name, email: user.email },
        inspectionDate: body.inspection_date,
        inspectionType: body.inspection_type,
        category: template.category,
        templateId: template.template_id,
        submittedAt,
        inspectionId,
      });
      // The upload time keeps names unique in a Box folder that several
      // databases share (each developer's ids start at 1); Box refuses a
      // name that is already in the folder.
      const uploadedAt = submittedAt.toISOString().replace(/[-:]/g, "").slice(0, 15);
      const fileName = `inspection-${inspectionId}-${body.inspection_date}-${uploadedAt}.pdf`;
      const stored = await withTimeout(
        deps.getStorage().uploadBuffer(Buffer.from(pdf), fileName),
        deps.uploadTimeoutMs ?? DEFAULT_UPLOAD_TIMEOUT_MS,
      );
      boxFileId = stored.id;
    } catch (err) {
      console.error(`Inspection report upload failed for facility ${facility.facility_id}:`, err);
      return problem(c, 502, "The inspection report could not be saved to Box, so nothing was recorded. Please try again.");
    }

    let alertId: number | null = null;
    try {
      alertId = await sql.begin(async (tx) => {
        await tx`
          INSERT INTO inspection
            (inspection_id, facility_id, template_id, inspector_id, inspection_date, inspection_type,
             compliance_status, notes, responses, box_file_id, submission_id)
          OVERRIDING SYSTEM VALUE
          VALUES
            (${inspectionId}, ${facility.facility_id}, ${template.template_id}, ${user.user_id}, ${body.inspection_date},
             ${body.inspection_type}, ${complianceStatus}, ${notes}, ${tx.json(responses as postgresJson)}, ${boxFileId},
             ${body.submission_id ?? null})
        `;
        if (complianceStatus !== "non-compliant") return null;
        const [alert] = await tx<{ alert_id: number }[]>`
          INSERT INTO alert (inspection_id, recipient_email)
          VALUES (${inspectionId}, ${deps.workControlEmail!})
          RETURNING alert_id
        `;
        return alert.alert_id;
      });
    } catch (err) {
      // The file is in Box with no row pointing at it, so say which one.
      console.error(`Inspection ${inspectionId} was not saved; Box file ${boxFileId} is orphaned:`, err);
      // The same submission arrived twice at once and the other copy was saved first.
      const existing = isDuplicateSubmission(err) && body.submission_id
        ? await findSubmission(sql, body.submission_id)
        : null;
      if (existing) return savedResponse(c, existing);
      return problem(c, 500, "The inspection could not be saved. Please try again.");
    }

    // The inspection is saved; the email can only change how the alert is recorded.
    let alertStatus: AlertStatus | null = null;
    if (alertId !== null) {
      const outcome = await sendAlert(
        { getSql: deps.getSql, getEmail: deps.getEmail, appUrl: deps.appUrl ?? new URL(c.req.url).origin },
        alertId,
        pdf,
      ).catch((err) => {
        console.error(`Alert ${alertId} could not be processed; it will be retried:`, err);
        return "skipped" as AlertOutcome;
      });
      if (outcome === "skipped") {
        // Already sent, or being sent right now, by the background retry.
        const [row] = await sql<{ status: AlertStatus }[]>`SELECT status FROM alert WHERE alert_id = ${alertId}`;
        alertStatus = row?.status ?? "pending";
      } else {
        alertStatus = outcome;
      }
    }

    c.header("Location", `/api/inspections/${inspectionId}`);
    return c.json(
      {
        inspection_id: inspectionId,
        compliance_status: complianceStatus,
        failed_items: failed.map((f) => ({ id: f.id, label: f.label })),
        alert_id: alertId,
        alert_status: alertStatus,
        box_file_id: boxFileId,
      },
      201,
    );
  });

  /**
   * GET /api/inspections/:id/pdf: the stored report, fetched from Box. It is
   * shown in the browser (inline) and named as it is in Box.
   */
  app.get("/:id/pdf", async (c) => {
    const user = await deps.resolveUser(c);
    if (!user) return problem(c, 401, "Sign-in required");
    if (!user.is_active) return problem(c, 403, "This account has been deactivated");

    const id = parseId(c.req.param("id"));
    if (id === null) return problem(c, 400, "Inspection id must be a positive integer");

    const [inspection] = await deps.getSql()<{ box_file_id: string | null; inspection_date: string }[]>`
      SELECT box_file_id, inspection_date::text AS inspection_date FROM inspection WHERE inspection_id = ${id}
    `;
    if (!inspection) return problem(c, 404, `Inspection ${id} not found`);
    if (!inspection.box_file_id) return problem(c, 404, `Inspection ${id} has no stored report`);

    let pdf: Buffer;
    try {
      pdf = await withTimeout(
        deps.getStorage().downloadBuffer(inspection.box_file_id),
        deps.uploadTimeoutMs ?? DEFAULT_UPLOAD_TIMEOUT_MS,
      );
    } catch (err) {
      console.error(`Report download failed for inspection ${id} (Box file ${inspection.box_file_id}):`, err);
      return problem(c, 502, "The inspection report could not be fetched from Box. Please try again.");
    }

    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="inspection-${id}-${inspection.inspection_date}.pdf"`,
      },
    });
  });

  return app;
}

/** A saved inspection, as a resend of its submission is answered. */
interface SavedSubmission {
  inspection_id: number;
  facility_id: number;
  template_id: number;
  compliance_status: string;
  box_file_id: string | null;
  responses: FormValues;
  form_fields: unknown;
  alert_id: number | null;
  alert_status: AlertStatus | null;
}

/** Where a failed inspection's Work Control email stands: sent, waiting, or failed and to be retried. */
type AlertStatus = "pending" | "sent" | "failed";

function findSubmission(sql: Sql, submissionId: string): Promise<SavedSubmission | undefined> {
  return sql<SavedSubmission[]>`
    SELECT i.inspection_id, i.facility_id, i.template_id, i.compliance_status, i.box_file_id,
           i.responses, t.form_fields,
           a.alert_id, a.status AS alert_status
    FROM inspection i
    JOIN inspection_template t USING (template_id)
    LEFT JOIN LATERAL (
      SELECT alert_id, status FROM alert WHERE alert.inspection_id = i.inspection_id ORDER BY alert_id LIMIT 1
    ) a ON true
    WHERE i.submission_id = ${submissionId}
  `.then(([row]) => row);
}

/** 200 with the same body the first, successful submission got. */
function savedResponse(c: Context, saved: SavedSubmission) {
  const parsed = parseFormFields(saved.form_fields);
  const failed = parsed.ok ? failedFields(parsed.form, saved.responses) : [];
  c.header("Location", `/api/inspections/${saved.inspection_id}`);
  return c.json({
    inspection_id: saved.inspection_id,
    compliance_status: saved.compliance_status,
    failed_items: failed.map((f) => ({ id: f.id, label: f.label })),
    alert_id: saved.alert_id,
    alert_status: saved.alert_status,
    box_file_id: saved.box_file_id,
  }, 200);
}

const isDuplicateSubmission = (err: unknown) =>
  (err as { code?: string; constraint_name?: string })?.code === "23505" &&
  (err as { constraint_name?: string }).constraint_name === "inspection_submission_id_key";

/** The JSON type postgres.js accepts for sql.json(). */
type postgresJson = Parameters<Sql["json"]>[0];
