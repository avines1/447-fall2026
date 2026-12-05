import type { Sql } from "../db";
import type { EmailSender } from "../services/email_service";
import { parseFormFields } from "../../inspections/shared/formFields";
import type { FormValues } from "../../inspections/shared/formFields";
import { DETAIL_FIELD_IDS, withInspectionDetails } from "../../inspections/shared/inspection";
import { buildAlertEmail } from "./alertEmail";

/** Where reports are read back from (Box in the running app), to attach to a retried alert. */
export interface AlertReportSource {
  downloadBuffer(fileId: string): Promise<Buffer>;
}

export interface AlertDeps {
  getSql: () => Sql;
  /** Throws when email is not configured; the alert is then marked failed and retried later. */
  getEmail: () => EmailSender;
  /** Throws when storage is not configured; the alert is then sent without its PDF. */
  getStorage?: () => AlertReportSource;
  /** The app's address, e.g. https://stormwater.umbc.edu, for the report link. No link when unset. */
  appUrl?: string;
  /** How long to wait for the PDF from Box before sending without it. */
  downloadTimeoutMs?: number;
}

export type AlertOutcome = "sent" | "failed" | "skipped";

/** The alert row and everything the email needs, read in one query. */
interface AlertRow {
  alert_id: number;
  status: string;
  recipient_email: string;
  inspection_id: number;
  inspection_date: string;
  inspection_type: string;
  responses: FormValues;
  box_file_id: string | null;
  category: string;
  template_id: number;
  form_fields: unknown;
  inspector_name: string;
  inspector_email: string;
  bmp_name: string;
  bmp_number: string;
  type_name: string;
  asset_tag: string | null;
  outfall_point: string | null;
  drainage_area_code: string | null;
  latitude: string | null;
  longitude: string | null;
}

/** The link to a report in the app, or undefined when the app's address is unknown. */
export const reportUrl = (appUrl: string | undefined, inspectionId: number) =>
  appUrl ? `${appUrl.replace(/\/+$/, "")}/api/inspections/${inspectionId}/pdf` : undefined;

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Emails one alert to its recipient and records the outcome (UFW-73):
 * 'sent' with sent_date, or 'failed' so the retry picks it up.
 *
 * The alert row is locked while it is sent, so the submission and a retry, or
 * two retries, can never send the same alert twice. One that is already sent,
 * or being sent by someone else right now, is 'skipped'.
 *
 * `pdf` is the report when the caller still has it (just after submitting);
 * otherwise it is fetched from Box. If that fails the email goes without it:
 * telling Work Control matters more than the attachment.
 */
export async function sendAlert(deps: AlertDeps, alertId: number, pdf?: Uint8Array): Promise<AlertOutcome> {
  return deps.getSql().begin(async (tx) => {
    const [row] = await tx<AlertRow[]>`
      SELECT a.alert_id, a.status, a.recipient_email,
             i.inspection_id, i.inspection_date::text AS inspection_date, i.inspection_type, i.responses, i.box_file_id,
             t.category, t.template_id, t.form_fields,
             u.name AS inspector_name, u.email AS inspector_email,
             f.bmp_name, f.bmp_number, ft.type_name, f.asset_tag, f.outfall_point, f.drainage_area_code,
             f.latitude, f.longitude
      FROM alert a
      JOIN inspection i USING (inspection_id)
      JOIN inspection_template t ON t.template_id = i.template_id
      JOIN app_user u ON u.user_id = i.inspector_id
      JOIN facility f ON f.facility_id = i.facility_id
      JOIN facility_type ft ON ft.type_id = f.type_id
      WHERE a.alert_id = ${alertId} AND a.status <> 'sent'
      FOR UPDATE OF a SKIP LOCKED
    `;
    if (!row) return "skipped";

    try {
      const parsed = parseFormFields(withInspectionDetails(row.form_fields));
      if (!parsed.ok) throw new Error(`Template ${row.template_id} is invalid: ${parsed.error}`);
      const email = buildAlertEmail({
        form: parsed.form,
        answers: {
          ...row.responses,
          [DETAIL_FIELD_IDS.date]: row.inspection_date,
          [DETAIL_FIELD_IDS.type]: row.inspection_type,
        },
        facility: row,
        inspector: { name: row.inspector_name, email: row.inspector_email },
        inspectionDate: row.inspection_date,
        inspectionType: row.inspection_type,
        category: row.category,
        templateId: row.template_id,
        submittedAt: new Date(),
        inspectionId: row.inspection_id,
        reportUrl: reportUrl(deps.appUrl, row.inspection_id),
      });

      let report = pdf;
      if (!report && row.box_file_id && deps.getStorage) {
        try {
          report = await withTimeout(deps.getStorage().downloadBuffer(row.box_file_id), deps.downloadTimeoutMs ?? 30_000);
        } catch (err) {
          console.error(`Alert ${alertId}: report ${row.box_file_id} could not be fetched from Box, sending without it:`, err);
        }
      }

      await deps.getEmail().send({
        to: row.recipient_email,
        ...email,
        attachments: report
          ? [{ filename: `inspection-${row.inspection_id}-${row.inspection_date}.pdf`, content: report, contentType: "application/pdf" }]
          : undefined,
      });
    } catch (err) {
      console.error(`Alert ${alertId} for inspection ${row.inspection_id} was not sent; it will be retried:`, err);
      await tx`UPDATE alert SET status = 'failed' WHERE alert_id = ${alertId}`;
      return "failed";
    }

    await tx`UPDATE alert SET status = 'sent', sent_date = now() WHERE alert_id = ${alertId}`;
    return "sent";
  });
}

/**
 * Sends every alert still 'pending' or 'failed' (UFW-74), oldest first, one at
 * a time. Alerts being sent elsewhere at that moment are skipped, not doubled.
 */
export async function retryAlerts(deps: AlertDeps, limit = 25): Promise<Record<AlertOutcome, number>> {
  const due = await deps.getSql()<{ alert_id: number }[]>`
    SELECT alert_id FROM alert WHERE status IN ('pending', 'failed') ORDER BY alert_id LIMIT ${limit}
  `;
  const counts: Record<AlertOutcome, number> = { sent: 0, failed: 0, skipped: 0 };
  for (const { alert_id } of due) counts[await sendAlert(deps, alert_id)]++;
  return counts;
}

/** How often the server retries alerts that are still pending or failed. */
export const ALERT_RETRY_INTERVAL_MS = 10 * 60_000;

// One retry timer per server process, even when the dev server reloads this module.
const TIMER_KEY = Symbol.for("umbc-stormwater.alertRetryTimer");
type TimerHolder = { [TIMER_KEY]?: () => void };

/**
 * Retries unsent alerts a minute after the server starts, then every
 * ALERT_RETRY_INTERVAL_MS. Runs never overlap. Returns a function that stops it.
 */
export function startAlertRetries(deps: AlertDeps, intervalMs = ALERT_RETRY_INTERVAL_MS, firstRunMs = 60_000): () => void {
  const holder = globalThis as TimerHolder;
  holder[TIMER_KEY]?.();

  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const { sent, failed } = await retryAlerts(deps);
      if (sent || failed) console.log(`Alert retry: ${sent} sent, ${failed} still failing`);
    } catch (err) {
      console.error("Alert retry could not run:", err);
    } finally {
      running = false;
    }
  };

  const first = setTimeout(run, firstRunMs);
  const timer = setInterval(run, intervalMs);
  // Don't keep a script or test process alive just for retries.
  first.unref?.();
  timer.unref?.();
  const stop = () => {
    clearTimeout(first);
    clearInterval(timer);
    if (holder[TIMER_KEY] === stop) delete holder[TIMER_KEY];
  };
  holder[TIMER_KEY] = stop;
  return stop;
}
