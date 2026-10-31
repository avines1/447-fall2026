import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Context } from "hono";
import type { Sql } from "./db";
import type { ResolveUser } from "./auth";
import {
  allFields,
  failedFields,
  initialFormValues,
  parseFormFields,
  validateFormValues,
} from "../inspections/shared/formFields";
import type { FormValues } from "../inspections/shared/formFields";
import { DETAIL_FIELD_IDS, withInspectionDetails } from "../inspections/shared/inspection";

export interface InspectionRouteDeps {
  getSql: () => Sql;
  resolveUser: ResolveUser;
  /** Where failed-inspection alerts go (Work Control). */
  workControlEmail: string | undefined;
}

/** The body of POST /api/inspections. */
interface SubmissionBody {
  facility_id: number;
  template_id: number;
  inspection_date: string;
  inspection_type: string;
  answers: Record<string, unknown>;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isId = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;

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

export const problem = (c: Context, status: 400 | 401 | 403 | 404 | 422 | 500, error: string, fields?: Record<string, string>) =>
  c.json(fields ? { error, fields } : { error }, status);

/**
 * POST /api/inspections: record a submitted inspection.
 *
 * The inspector is whoever is signed in, never a field in the body. The
 * template is re-read from the database and the answers re-validated against
 * it, and compliance_status is computed here; anything the client sends for it
 * is ignored. The inspection and, when it failed, its pending alert are written
 * in one transaction, so a failed inspection is never stored without its alert.
 *
 * Not yet: the PDF and its Box upload (UFW-45..49) and the Work Control email.
 * box_file_id stays NULL and the alert stays 'pending' until those exist.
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

    const [facility] = await sql<{ facility_id: number; type_id: number }[]>`
      SELECT facility_id, type_id FROM facility WHERE facility_id = ${body.facility_id}
    `;
    if (!facility) return problem(c, 404, `Facility ${body.facility_id} not found`);

    const [template] = await sql<{ template_id: number; type_id: number; form_fields: unknown }[]>`
      SELECT template_id, type_id, form_fields FROM inspection_template WHERE template_id = ${body.template_id}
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

    const saved = await sql.begin(async (tx) => {
      const [inspection] = await tx<{ inspection_id: number }[]>`
        INSERT INTO inspection
          (facility_id, template_id, inspector_id, inspection_date, inspection_type, compliance_status, notes, responses)
        VALUES
          (${facility.facility_id}, ${template.template_id}, ${user.user_id}, ${body.inspection_date},
           ${body.inspection_type}, ${complianceStatus}, ${notes}, ${tx.json(responses as postgresJson)})
        RETURNING inspection_id
      `;
      let alertId: number | null = null;
      if (complianceStatus === "non-compliant") {
        const [alert] = await tx<{ alert_id: number }[]>`
          INSERT INTO alert (inspection_id, recipient_email)
          VALUES (${inspection.inspection_id}, ${deps.workControlEmail!})
          RETURNING alert_id
        `;
        alertId = alert.alert_id;
      }
      return { inspectionId: inspection.inspection_id, alertId };
    });

    c.header("Location", `/api/inspections/${saved.inspectionId}`);
    return c.json(
      {
        inspection_id: saved.inspectionId,
        compliance_status: complianceStatus,
        failed_items: failed.map((f) => ({ id: f.id, label: f.label })),
        alert_id: saved.alertId,
      },
      201,
    );
  });

  return app;
}

/** The JSON type postgres.js accepts for sql.json(). */
type postgresJson = Parameters<Sql["json"]>[0];
