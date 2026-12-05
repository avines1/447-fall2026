import { INSPECTION_TYPES } from "../../inspections/shared/inspection";
import { CATEGORY_LABELS } from "../../inspections/shared/templates";
import { isUnassignedBmpNumber } from "../../mapping/shared/dataset";
import { buildInspectionReport } from "../reports/inspectionPdf";
import type { InspectionReportInput } from "../reports/inspectionPdf";

/**
 * The email Work Control gets when an inspection fails (UFW-72): which BMP,
 * where it is, who inspected it, every failed item with its MDE remedial
 * action, and a link to the report. The report PDF itself is attached by the
 * sender. Pure: no I/O, so tests check the wording directly.
 *
 * The failed items come from buildInspectionReport, so the email and the PDF
 * always agree on what failed.
 */
export interface AlertEmailInput extends InspectionReportInput {
  inspectionId: number;
  /** Link to the report in the app (GET /api/inspections/:id/pdf). Left out when unknown. */
  reportUrl?: string;
}

export interface AlertEmail {
  subject: string;
  text: string;
  html: string;
}

const present = (v: string | number | null | undefined) =>
  v === null || v === undefined ? "" : String(v).trim();

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** "December 5, 2026" from YYYY-MM-DD, without time zone drift. */
function formatDate(date: string): string {
  const parsed = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}

export function buildAlertEmail(input: AlertEmailInput): AlertEmail {
  const { facility } = input;
  const report = buildInspectionReport(input);
  const failed = report.failed;

  const name = present(facility.bmp_name) || "Unnamed BMP";
  const ms4Id = isUnassignedBmpNumber(facility.bmp_number) ? "" : present(facility.bmp_number);
  const lat = present(facility.latitude);
  const lng = present(facility.longitude);
  const location = lat && lng ? `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}` : "";
  const mapUrl = location ? `https://www.google.com/maps?q=${Number(lat)},${Number(lng)}` : "";
  const inspectionType = INSPECTION_TYPES.find((t) => t.value === input.inspectionType)?.label ?? input.inspectionType;
  const category = CATEGORY_LABELS[input.category] ?? input.category;
  const notes = typeof input.answers.notes === "string" ? input.answers.notes.trim() : "";

  const details: [string, string][] = [
    ["BMP", name],
    ["MS4 BMP ID", ms4Id],
    ["Facility type", present(facility.type_name)],
    ["Location", location],
    ["Outfall point", present(facility.outfall_point)],
    ["Drainage area", present(facility.drainage_area_code)],
    ["Inspection", `#${input.inspectionId}, ${category}, ${inspectionType}, on ${formatDate(input.inspectionDate)}`],
    ["Inspector", input.inspector.email ? `${input.inspector.name} (${input.inspector.email})` : input.inspector.name],
  ].filter(([, value]) => value) as [string, string][];

  const subject = `Failed BMP inspection: ${name}${ms4Id ? ` (${ms4Id})` : ""}, ${formatDate(input.inspectionDate)}`;
  const itemCount = `${failed.length} failed ${failed.length === 1 ? "item" : "items"}`;
  const reportLine = input.reportUrl
    ? `The full report is attached as a PDF, and in the app (sign-in required): ${input.reportUrl}`
    : "The full report is attached as a PDF.";

  const text = [
    `A stormwater BMP failed its inspection and needs repair. ${itemCount}.`,
    "",
    ...details.map(([label, value]) => `${label}: ${value}`),
    ...(mapUrl ? [`Map: ${mapUrl}`] : []),
    "",
    "Failed items:",
    ...failed.flatMap((item, i) => [
      `${i + 1}. ${item.label}`,
      ...(item.remedialAction ? [`   Remedial action: ${item.remedialAction}`] : []),
    ]),
    ...(notes ? ["", `Inspector's notes: ${notes}`] : []),
    "",
    reportLine,
    "",
    "Sent automatically by the UMBC Stormwater Management Interactive Map.",
  ].join("\n");

  const e = escapeHtml;
  const html = `<!doctype html>
<html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1a1a1a;line-height:1.45">
<p style="margin:0 0 12px"><strong style="color:#b00020">A stormwater BMP failed its inspection and needs repair.</strong> ${e(itemCount)}.</p>
<table style="border-collapse:collapse;margin:0 0 16px">
${details.map(([label, value]) => `<tr><td style="padding:2px 12px 2px 0;color:#555;vertical-align:top">${e(label)}</td><td style="padding:2px 0">${
    label === "Location" && mapUrl ? `<a href="${e(mapUrl)}">${e(value)}</a>` : e(value)
  }</td></tr>`).join("\n")}
</table>
<p style="margin:0 0 6px"><strong>Failed items</strong></p>
<ol style="margin:0 0 16px;padding-left:20px">
${failed.map((item) => `<li style="margin:0 0 8px">${e(item.label)}${
    item.remedialAction ? `<br><span style="color:#555">Remedial action: ${e(item.remedialAction)}</span>` : ""
  }</li>`).join("\n")}
</ol>
${notes ? `<p style="margin:0 0 16px"><strong>Inspector's notes:</strong> ${e(notes)}</p>\n` : ""}<p style="margin:0 0 16px">The full report is attached as a PDF${
    input.reportUrl ? `, and <a href="${e(input.reportUrl)}">in the app</a> (sign-in required)` : ""
  }.</p>
<p style="margin:0;color:#777;font-size:12px">Sent automatically by the UMBC Stormwater Management Interactive Map.</p>
</body></html>`;

  return { subject, text, html };
}
