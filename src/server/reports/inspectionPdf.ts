import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { Color, PDFFont, PDFPage } from "pdf-lib";
import { allFields, failedFields } from "../../inspections/shared/formFields";
import type { FieldValue, FormDefinition, FormField, FormValues } from "../../inspections/shared/formFields";
import { DETAILS_SECTION_ID, INSPECTION_TYPES } from "../../inspections/shared/inspection";
import { CATEGORY_LABELS } from "../../inspections/shared/templates";
import { isUnassignedBmpNumber } from "../../mapping/shared/dataset";

/**
 * The inspection report PDF: what is stored in Box as the record of a
 * submitted inspection (UFW-46).
 *
 * Two steps, so the content can be tested without reading a PDF back:
 * buildInspectionReport decides what the report says, renderInspectionPdf
 * draws it. Everything is drawn with the PDF standard fonts, so nothing has to
 * be bundled; characters they cannot show are replaced (see sanitize).
 */

/** The facility as read from the facility and facility_type tables. */
export interface ReportFacility {
  bmp_name: string;
  bmp_number: string;
  type_name: string;
  asset_tag?: string | null;
  outfall_point?: string | null;
  drainage_area_code?: string | null;
  /** NUMERIC columns arrive from postgres.js as strings. */
  latitude?: number | string | null;
  longitude?: number | string | null;
}

export interface InspectionReportInput {
  /** The form the inspector filled in. An inspection details section, if present, is not repeated. */
  form: FormDefinition;
  /** Answers keyed by field id. */
  answers: FormValues;
  facility: ReportFacility;
  inspector: { name: string; email: string };
  /** YYYY-MM-DD. */
  inspectionDate: string;
  /** A value from INSPECTION_TYPES. */
  inspectionType: string;
  /** The template's category, e.g. monthly. */
  category: string;
  templateId: number;
  submittedAt: Date;
  /** Unknown while the PDF is made before the inspection row is written. */
  inspectionId?: number;
}

export type Tone = "pass" | "fail" | "neutral";

export interface ReportItem {
  label: string;
  /** What to check (MDE Inspection Requirements), when the template gives one. */
  requirement?: string;
  answer: string;
  /** Free text: printed under the label at full width, not in the answer column. */
  longForm: boolean;
  tone: Tone;
  /** Shown for a failed pass/fail item. */
  remedialAction?: string;
}

export interface InspectionReport {
  title: string;
  compliant: boolean;
  /** Label/value pairs for the header block. */
  details: [string, string][];
  failed: { label: string; remedialAction?: string }[];
  sections: { title: string; description?: string; items: ReportItem[] }[];
}

const NOT_ANSWERED = "Not answered";

/** Pass/Fail, Yes/No, option labels and units, as a person would write them. */
export function formatAnswer(field: FormField, value: FieldValue | undefined): string {
  if (value === null || value === undefined || value === "") return NOT_ANSWERED;
  switch (field.type) {
    case "pass_fail":
      return value === "pass" ? "Pass" : value === "fail" ? "Fail" : value === "na" ? "N/A" : String(value);
    case "yes_no":
      return value === "yes" ? "Yes" : value === "no" ? "No" : String(value);
    case "select":
      return field.options.find((o) => o.value === value)?.label ?? String(value);
    case "checklist": {
      const ticked = Array.isArray(value) ? value : [];
      if (ticked.length === 0) return "None";
      return ticked.map((v) => field.options.find((o) => o.value === v)?.label ?? v).join("; ");
    }
    case "number":
      if (!field.unit) return String(value);
      return field.unit === "%" ? `${value}%` : `${value} ${field.unit}`;
    case "date":
      return typeof value === "string" ? formatDate(value) : String(value);
    default:
      return String(value);
  }
}

/** YYYY-MM-DD as "October 26, 2026". */
function formatDate(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" });
}

/** A timestamp in campus time, e.g. "Oct 26, 2026, 10:03 AM EDT". */
function formatTimestamp(at: Date): string {
  return at.toLocaleString("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

const present = (v: string | null | undefined) => (v && v.trim() ? v.trim() : "");

/** A facility's MS4 BMP ID, or "" when bmp_number only holds a placeholder. */
const ms4Id = (bmpNumber: string) => (isUnassignedBmpNumber(bmpNumber) ? "" : bmpNumber);

/** Decide what the report says. Pure: no PDF, no I/O. */
export function buildInspectionReport(input: InspectionReportInput): InspectionReport {
  const { form, answers, facility } = input;
  const failedIds = new Set(failedFields(form, answers).map((f) => f.id));

  const lat = facility.latitude === null || facility.latitude === undefined ? NaN : Number(facility.latitude);
  const lng = facility.longitude === null || facility.longitude === undefined ? NaN : Number(facility.longitude);
  const location = Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0)
    ? `${lat.toFixed(6)}, ${lng.toFixed(6)}`
    : "";
  const outfall = [present(facility.outfall_point), present(facility.drainage_area_code)].filter(Boolean).join(" / ");

  const details: [string, string][] = [
    ["Facility", facility.bmp_name],
    ["MS4 BMP ID", ms4Id(facility.bmp_number)],
    ["Facility type", facility.type_name],
    ["Asset tag", present(facility.asset_tag)],
    ["Outfall / drainage area", outfall],
    ["Location", location],
    ["Inspection date", formatDate(input.inspectionDate)],
    ["Inspection type", INSPECTION_TYPES.find((t) => t.value === input.inspectionType)?.label ?? input.inspectionType],
    ["Inspection", CATEGORY_LABELS[input.category] ?? input.category],
    ["Inspector", input.inspector.email ? `${input.inspector.name} (${input.inspector.email})` : input.inspector.name],
    ["Submitted", formatTimestamp(input.submittedAt)],
    ["Template", `#${input.templateId}`],
  ];
  if (input.inspectionId !== undefined) details.unshift(["Inspection #", String(input.inspectionId)]);

  const sections = form.sections
    .filter((s) => s.id !== DETAILS_SECTION_ID)
    .map((section) => ({
      title: section.title,
      description: section.description,
      items: section.fields.map((field): ReportItem => {
        const answer = formatAnswer(field, answers[field.id]);
        const failing = failedIds.has(field.id);
        return {
          label: field.label,
          requirement: field.help,
          answer,
          longForm: (field.type === "text" || field.type === "textarea") && answer !== NOT_ANSWERED,
          tone: failing ? "fail" : field.type === "pass_fail" && answers[field.id] === "pass" ? "pass" : "neutral",
          remedialAction: failing && field.type === "pass_fail" ? field.remedialAction : undefined,
        };
      }),
    }));

  const failed = allFields(form)
    .filter((f) => failedIds.has(f.id))
    .map((f) => ({
      label: `${f.label}: ${formatAnswer(f, answers[f.id])}`,
      remedialAction: f.type === "pass_fail" ? f.remedialAction : undefined,
    }));

  return {
    title: form.title ?? "Inspection",
    compliant: failedIds.size === 0,
    details: details.map(([label, value]) => [label, value || "—"]),
    failed,
    sections,
  };
}

// --- Drawing -------------------------------------------------------------------

const PAGE_WIDTH = 612; // US Letter, in points
const PAGE_HEIGHT = 792;
const MARGIN = 54;
const FOOTER_SPACE = 30;
const CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN;

const COLOR = {
  black: rgb(0, 0, 0),
  gold: rgb(253 / 255, 181 / 255, 21 / 255),
  text: rgb(0.1, 0.1, 0.1),
  muted: rgb(0.38, 0.38, 0.38),
  rule: rgb(0.82, 0.82, 0.82),
  pass: rgb(0x1b / 255, 0x7f / 255, 0x3b / 255),
  fail: rgb(0xc8 / 255, 0x10 / 255, 0x2e / 255),
  failTint: rgb(1, 0.94, 0.94),
  white: rgb(1, 1, 1),
};

/** Common characters outside the standard fonts' set, mapped to ones inside it. */
const REPLACEMENTS: Record<string, string> = {
  "\t": " ",
  "→": "->",
  "←": "<-",
  "≤": "<=",
  "≥": ">=",
  " ": " ",
  "−": "-",
};

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
}

class Layout {
  private readonly doc: PDFDocument;
  private readonly fonts: Fonts;
  private readonly runningTitle: string;
  private readonly charset: Set<number>;
  page!: PDFPage;
  y = 0;

  constructor(doc: PDFDocument, fonts: Fonts, runningTitle: string) {
    this.doc = doc;
    this.fonts = fonts;
    this.runningTitle = runningTitle;
    this.charset = new Set(fonts.regular.getCharacterSet());
  }

  /** Text the standard fonts can encode; anything else becomes "?". */
  sanitize(text: string): string {
    let out = "";
    for (const ch of text.normalize("NFC")) {
      if (ch === "\n") out += ch;
      else if (REPLACEMENTS[ch] !== undefined) out += REPLACEMENTS[ch];
      else out += this.charset.has(ch.codePointAt(0)!) ? ch : "?";
    }
    return out;
  }

  /** Break text into lines that fit width, keeping the author's line breaks. */
  wrap(text: string, font: PDFFont, size: number, width: number): string[] {
    const lines: string[] = [];
    for (const paragraph of this.sanitize(text).split("\n")) {
      let line = "";
      for (const word of paragraph.split(/ +/)) {
        const candidate = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(candidate, size) <= width) {
          line = candidate;
          continue;
        }
        if (line) lines.push(line);
        line = word;
        if (font.widthOfTextAtSize(word, size) <= width) continue;
        // A single word longer than the line (a URL, say) is cut where it
        // overflows, measuring one character at a time.
        line = "";
        let lineWidth = 0;
        for (const ch of word) {
          const chWidth = font.widthOfTextAtSize(ch, size);
          if (line && lineWidth + chWidth > width) {
            lines.push(line);
            line = "";
            lineWidth = 0;
          }
          line += ch;
          lineWidth += chWidth;
        }
      }
      lines.push(line);
    }
    return lines;
  }

  newPage(): void {
    this.page = this.doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    this.y = PAGE_HEIGHT - MARGIN;
    if (this.doc.getPageCount() > 1) {
      this.draw(this.runningTitle, MARGIN, this.y, this.fonts.bold, 9, COLOR.muted);
      this.y -= 8;
      this.rule(COLOR.gold, 1.5);
      this.y -= 16;
    }
  }

  /** Start a new page unless height points still fit above the footer. */
  ensure(height: number): void {
    if (this.y - height < MARGIN + FOOTER_SPACE) this.newPage();
  }

  draw(text: string, x: number, y: number, font: PDFFont, size: number, color: Color): void {
    this.page.drawText(this.sanitize(text), { x, y, font, size, color });
  }

  rule(color: Color = COLOR.rule, thickness = 0.75): void {
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: PAGE_WIDTH - MARGIN, y: this.y },
      thickness,
      color,
    });
  }

  /** Draw wrapped lines at x, moving down. Returns nothing; y ends below the text. */
  lines(lines: string[], x: number, font: PDFFont, size: number, color: Color, leading = size * 1.3): void {
    for (const line of lines) {
      this.y -= size;
      this.draw(line, x, this.y, font, size, color);
      this.y -= leading - size;
    }
  }
}

/** Draw the report as a PDF and return its bytes. */
export async function renderInspectionPdf(input: InspectionReportInput): Promise<Uint8Array> {
  const report = buildInspectionReport(input);
  const doc = await PDFDocument.create();
  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.HelveticaOblique),
  };
  const facilityName = input.facility.bmp_name || ms4Id(input.facility.bmp_number);
  const runningTitle = `${report.title} | ${facilityName} | ${input.inspectionDate}`;

  doc.setTitle(`${report.title}: ${facilityName}, ${input.inspectionDate}`);
  doc.setSubject(`Stormwater BMP inspection of ${ms4Id(input.facility.bmp_number) || facilityName}`);
  doc.setAuthor(input.inspector.name);
  doc.setCreator("UMBC Stormwater Management Interactive Map");
  doc.setProducer("UMBC Stormwater Management Interactive Map");
  doc.setCreationDate(input.submittedAt);

  const L = new Layout(doc, fonts, runningTitle);
  L.newPage();

  // Banner: black band with the UMBC gold title.
  const bannerHeight = 52;
  L.page.drawRectangle({ x: 0, y: PAGE_HEIGHT - bannerHeight, width: PAGE_WIDTH, height: bannerHeight, color: COLOR.black });
  L.draw("UMBC Stormwater Management", MARGIN, PAGE_HEIGHT - 26, fonts.bold, 16, COLOR.gold);
  L.draw("BMP Inspection Report", MARGIN, PAGE_HEIGHT - 42, fonts.regular, 10, COLOR.white);
  L.y = PAGE_HEIGHT - bannerHeight - 24;

  // Title and status badge on one line; the title wraps before the badge.
  const status = report.compliant ? "COMPLIANT" : "NON-COMPLIANT";
  const badgeSize = 10;
  const badgeWidth = fonts.bold.widthOfTextAtSize(status, badgeSize) + 16;
  const titleLines = L.wrap(report.title, fonts.bold, 15, CONTENT_WIDTH - badgeWidth - 12);
  const titleTop = L.y;
  L.lines(titleLines, MARGIN, fonts.bold, 15, COLOR.text, 19);
  L.page.drawRectangle({
    x: PAGE_WIDTH - MARGIN - badgeWidth,
    y: titleTop - 17,
    width: badgeWidth,
    height: 19,
    color: report.compliant ? COLOR.pass : COLOR.fail,
  });
  L.draw(status, PAGE_WIDTH - MARGIN - badgeWidth + 8, titleTop - 11.5, fonts.bold, badgeSize, COLOR.white);
  L.y = Math.min(L.y, titleTop - 19) - 12;

  // Details: two columns of label/value pairs.
  const columnGap = 18;
  const columnWidth = (CONTENT_WIDTH - columnGap) / 2;
  const half = Math.ceil(report.details.length / 2);
  const columns = [report.details.slice(0, half), report.details.slice(half)];
  const detailsTop = L.y;
  let lowest = L.y;
  columns.forEach((pairs, i) => {
    L.y = detailsTop;
    const x = MARGIN + i * (columnWidth + columnGap);
    for (const [label, value] of pairs) {
      L.lines([label.toUpperCase()], x, fonts.bold, 7, COLOR.muted, 10);
      L.lines(L.wrap(value, fonts.regular, 10, columnWidth), x, fonts.regular, 10, COLOR.text, 13);
      L.y -= 5;
    }
    lowest = Math.min(lowest, L.y);
  });
  L.y = lowest - 4;
  L.rule();
  L.y -= 16;

  // Failed items, so a reader sees what needs doing without reading every row.
  if (report.failed.length > 0) {
    const text = (f: (typeof report.failed)[number]) =>
      f.remedialAction ? `${f.label}. Remedial action: ${f.remedialAction}` : f.label;
    const bodies = report.failed.map((f) => L.wrap(text(f), fonts.regular, 9.5, CONTENT_WIDTH - 28));
    const heading = `Failed items (${report.failed.length}): Work Control is notified`;
    const height = 30 + bodies.reduce((h, b) => h + b.length * 12.5 + 4, 0);
    L.ensure(Math.min(height, 200));
    const top = L.y;
    L.y -= 10;
    L.lines([heading], MARGIN + 12, fonts.bold, 10.5, COLOR.fail, 15);
    for (const body of bodies) {
      L.ensure(body.length * 12.5);
      L.draw("•", MARGIN + 12, L.y - 9.5, fonts.bold, 9.5, COLOR.fail);
      L.lines(body, MARGIN + 22, fonts.regular, 9.5, COLOR.text, 12.5);
      L.y -= 4;
    }
    // The red bar is drawn last so it spans what was written (on the first page of the box).
    if (L.y < top) L.page.drawRectangle({ x: MARGIN, y: L.y, width: 3, height: top - L.y, color: COLOR.fail });
    L.y -= 14;
  }

  // The checklist, section by section.
  const answerWidth = 120;
  const labelWidth = CONTENT_WIDTH - answerWidth - 12;
  for (const section of report.sections) {
    L.ensure(60);
    L.lines(L.wrap(section.title, fonts.bold, 12.5, CONTENT_WIDTH), MARGIN, fonts.bold, 12.5, COLOR.text, 16);
    L.rule(COLOR.gold, 1.5);
    L.y -= 6;
    if (section.description) {
      L.lines(L.wrap(section.description, fonts.italic, 8.5, CONTENT_WIDTH), MARGIN, fonts.italic, 8.5, COLOR.muted, 11);
      L.y -= 4;
    }

    for (const item of section.items) {
      const labelLines = L.wrap(item.label, fonts.bold, 10, labelWidth);
      let answerLines = L.wrap(item.answer, fonts.bold, 10, answerWidth);
      // Long answers read badly in the narrow column; print them under the label instead.
      const below = item.longForm || answerLines.length > 1;
      const belowLines = below ? L.wrap(item.answer, fonts.regular, 10, CONTENT_WIDTH) : [];
      if (below) answerLines = [];
      const requirementLines = item.requirement ? L.wrap(item.requirement, fonts.regular, 8.5, labelWidth) : [];
      const remedialLines = item.remedialAction
        ? L.wrap(`Remedial action: ${item.remedialAction}`, fonts.regular, 8.5, CONTENT_WIDTH - 16)
        : [];
      const rowHeight = Math.max(labelLines.length * 13 + requirementLines.length * 11, answerLines.length * 13)
        + belowLines.length * 13 + (belowLines.length ? 4 : 0)
        + (remedialLines.length ? remedialLines.length * 11 + 12 : 0) + 12;
      // A very long answer may run onto the next page; only keep short rows together.
      L.ensure(Math.min(rowHeight, 160));

      const top = L.y - 6;
      L.y = top;
      const answerColor = item.tone === "fail" ? COLOR.fail : item.tone === "pass" ? COLOR.pass : COLOR.text;
      const answerFont = item.answer === NOT_ANSWERED ? fonts.italic : fonts.bold;
      for (const [i, line] of answerLines.entries()) {
        const width = answerFont.widthOfTextAtSize(L.sanitize(line), 10);
        L.draw(line, PAGE_WIDTH - MARGIN - width, top - 10 - i * 13, answerFont, 10, item.answer === NOT_ANSWERED ? COLOR.muted : answerColor);
      }
      L.lines(labelLines, MARGIN, fonts.bold, 10, COLOR.text, 13);
      if (requirementLines.length) L.lines(requirementLines, MARGIN, fonts.regular, 8.5, COLOR.muted, 11);
      L.y = Math.min(L.y, top - answerLines.length * 13);
      if (belowLines.length) {
        L.y -= 4;
        for (const line of belowLines) {
          L.ensure(13);
          L.lines([line], MARGIN, fonts.regular, 10, item.tone === "fail" ? COLOR.fail : COLOR.text, 13);
        }
      }

      if (remedialLines.length) {
        L.y -= 4;
        const boxHeight = remedialLines.length * 11 + 8;
        L.page.drawRectangle({ x: MARGIN, y: L.y - boxHeight, width: CONTENT_WIDTH, height: boxHeight, color: COLOR.failTint });
        L.page.drawRectangle({ x: MARGIN, y: L.y - boxHeight, width: 2.5, height: boxHeight, color: COLOR.fail });
        L.y -= 4;
        L.lines(remedialLines, MARGIN + 10, fonts.regular, 8.5, COLOR.text, 11);
        L.y -= 4;
      }
      L.y -= 6;
      L.rule();
    }
    L.y -= 18;
  }

  // Footer on every page, now that the page count is known.
  const pages = doc.getPages();
  const reference = input.inspectionId !== undefined ? `Inspection #${input.inspectionId}` : `Submitted ${formatTimestamp(input.submittedAt)}`;
  pages.forEach((page, i) => {
    const pageLabel = `Page ${i + 1} of ${pages.length}`;
    page.drawText(L.sanitize(`${facilityName} | ${reference}`), { x: MARGIN, y: MARGIN - 14, size: 8, font: fonts.regular, color: COLOR.muted });
    page.drawText(pageLabel, {
      x: PAGE_WIDTH - MARGIN - fonts.regular.widthOfTextAtSize(pageLabel, 8),
      y: MARGIN - 14,
      size: 8,
      font: fonts.regular,
      color: COLOR.muted,
    });
  });

  return doc.save();
}
