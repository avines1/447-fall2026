/**
 * Tests for the inspection report PDF. No database needed:
 *
 *   pnpm test:server
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { parseFormFields } from "../../inspections/shared/formFields";
import type { FormDefinition, FormValues } from "../../inspections/shared/formFields";
import { withInspectionDetails } from "../../inspections/shared/inspection";
import { TEMPLATES_BY_TYPE } from "../../inspections/shared/templates";
import { buildInspectionReport, formatAnswer, renderInspectionPdf } from "./inspectionPdf";
import type { InspectionReportInput } from "./inspectionPdf";

function templateForm(type: string, category: string, withDetails = false): { form: FormDefinition; templateId: number } {
  const template = TEMPLATES_BY_TYPE[type].find((t) => t.category === category)!;
  const parsed = parseFormFields(withDetails ? withInspectionDetails(template.form_fields) : template.form_fields);
  if (!parsed.ok) throw new Error(parsed.error);
  return { form: parsed.form, templateId: template.template_id };
}

const micro = templateForm("Micro-Bioretention", "monthly");
const allPass: FormValues = {
  debris_trash: "pass",
  plant_health: "pass",
  vegetative_cover: "pass",
  mulch_layer: "pass",
  bmp_present: "yes",
  verification_result: "functioning",
  notes: null,
};

const input = (overrides: Partial<InspectionReportInput> = {}): InspectionReportInput => ({
  form: micro.form,
  answers: allPass,
  facility: { bmp_name: "Test MBR", bmp_number: "UMBC15BMP0038", type_name: "Micro-Bioretention", latitude: "39.255970", longitude: "-76.712100" },
  inspector: { name: "Dev User", email: "dev@umbc.edu" },
  inspectionDate: "2026-10-26",
  inspectionType: "routine",
  category: "monthly",
  templateId: micro.templateId,
  submittedAt: new Date("2026-10-26T14:03:00Z"),
  ...overrides,
});

const detail = (report: ReturnType<typeof buildInspectionReport>, label: string) =>
  report.details.find(([l]) => l === label)?.[1];

describe("buildInspectionReport", () => {
  test("a passing inspection is compliant with nothing failed", () => {
    const report = buildInspectionReport(input());
    assert.equal(report.compliant, true);
    assert.deepEqual(report.failed, []);
    assert.equal(report.title, "Micro-Bioretention: Monthly Inspection");
    assert.equal(report.sections[0].items[0].tone, "pass");
  });

  test("the header block carries the facility, inspection and inspector", () => {
    const report = buildInspectionReport(input());
    assert.equal(detail(report, "Facility"), "Test MBR");
    assert.equal(detail(report, "MS4 BMP ID"), "UMBC15BMP0038");
    assert.equal(detail(report, "Inspection date"), "October 26, 2026");
    assert.equal(detail(report, "Inspection type"), "Routine");
    assert.equal(detail(report, "Inspection"), "Monthly");
    assert.equal(detail(report, "Inspector"), "Dev User (dev@umbc.edu)");
    assert.equal(detail(report, "Location"), "39.255970, -76.712100");
    assert.equal(detail(report, "Submitted"), "Oct 26, 2026, 10:03 AM EDT");
    assert.equal(detail(report, "Asset tag"), "—", "missing values show a dash");
    assert.equal(detail(report, "Inspection #"), undefined, "no number before the row exists");
    assert.equal(detail(buildInspectionReport(input({ inspectionId: 7 })), "Inspection #"), "7");
  });

  test("a placeholder bmp_number is not printed as an MS4 ID", () => {
    const report = buildInspectionReport(input({ facility: { bmp_name: "X", bmp_number: "UNASSIGNED-3#2", type_name: "T" } }));
    assert.equal(detail(report, "MS4 BMP ID"), "—");
  });

  test("0,0 or missing coordinates are not a location", () => {
    const report = buildInspectionReport(input({ facility: { bmp_name: "X", bmp_number: "", type_name: "T", latitude: 0, longitude: 0 } }));
    assert.equal(detail(report, "Location"), "—");
  });

  test("a failed item is non-compliant and carries its remedial action", () => {
    const report = buildInspectionReport(input({ answers: { ...allPass, mulch_layer: "fail" } }));
    assert.equal(report.compliant, false);
    assert.equal(report.failed.length, 1);
    assert.match(report.failed[0].label, /^Mulch layer: Fail$/);
    assert.match(report.failed[0].remedialAction!, /Replace and remove old mulch/);
    const item = report.sections[0].items.find((i) => i.label === "Mulch layer")!;
    assert.equal(item.tone, "fail");
    assert.ok(item.remedialAction);
    assert.match(item.requirement!, /Check mulch/);
  });

  test("a failOn answer is listed as failed, without a remedial action", () => {
    const report = buildInspectionReport(input({ answers: { ...allPass, verification_result: "downgrade" } }));
    assert.equal(report.compliant, false);
    assert.deepEqual(report.failed, [{ label: "Result: Recommended to be downgraded", remedialAction: undefined }]);
  });

  test("the inspection details section is not repeated in the body", () => {
    const withDetails = templateForm("Micro-Bioretention", "monthly", true);
    const report = buildInspectionReport(input({ form: withDetails.form }));
    assert.deepEqual(report.sections.map((s) => s.title), ["Inspection items", "Verification"]);
  });

  test("free-text answers are long-form; unanswered ones are not", () => {
    const report = buildInspectionReport(input({ answers: { ...allPass, notes: "Trash in inlet" } }));
    const notes = report.sections[1].items.find((i) => i.label === "Notes")!;
    assert.equal(notes.longForm, true);
    const blank = buildInspectionReport(input()).sections[1].items.find((i) => i.label === "Notes")!;
    assert.equal(blank.answer, "Not answered");
    assert.equal(blank.longForm, false);
  });
});

describe("formatAnswer", () => {
  const { form } = templateForm("Green Roof", "verification");
  const field = (id: string) => form.sections.flatMap((s) => s.fields).find((f) => f.id === id)!;

  test("formats each field type the way a person would write it", () => {
    assert.equal(formatAnswer(field("roof_functioning"), "no"), "No");
    assert.equal(formatAnswer(field("roof_type"), "Extensive"), "Extensive");
    assert.equal(formatAnswer(field("vegetation_issues"), ["Moss", "Bare areas"]), "Moss; Bare areas");
    assert.equal(formatAnswer(field("vegetation_issues"), []), "None");
    assert.equal(formatAnswer(field("vegetation_coverage"), 85), "85%");
    assert.equal(formatAnswer(field("vegetation_coverage"), null), "Not answered");
    assert.equal(formatAnswer(field("verification_result"), "maintenance"), "Requires corrective or preventative maintenance");
    assert.equal(formatAnswer({ id: "d", type: "date", label: "D" }, "2026-01-05"), "January 5, 2026");
    assert.equal(formatAnswer({ id: "n", type: "number", label: "N", unit: "in" }, 2), "2 in");
    assert.equal(formatAnswer({ id: "p", type: "pass_fail", label: "P", allowNA: true }, "na"), "N/A");
  });
});

describe("renderInspectionPdf", () => {
  const load = async (bytes: Uint8Array) => {
    assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), "%PDF-");
    return PDFDocument.load(bytes);
  };

  test("produces a readable PDF with a title", async () => {
    const pdf = await load(await renderInspectionPdf(input()));
    assert.equal(pdf.getPageCount(), 1);
    assert.equal(pdf.getTitle(), "Micro-Bioretention: Monthly Inspection: Test MBR, 2026-10-26");
    assert.equal(pdf.getAuthor(), "Dev User");
  });

  test("a long inspection runs onto more pages", async () => {
    const pond = templateForm("Wet Pond", "annual");
    const answers: FormValues = { bmp_present: "yes", verification_result: "maintenance" };
    for (const f of pond.form.sections[0].fields) answers[f.id] = "fail";
    const pdf = await load(await renderInspectionPdf(input({ form: pond.form, answers, category: "annual" })));
    assert.ok(pdf.getPageCount() >= 2, `expected 2+ pages, got ${pdf.getPageCount()}`);
  });

  test("survives characters the PDF fonts lack, and very long words", async () => {
    const notes = `Emoji 🌧️🦆, Chinese 雨水, arrows → ←, tab\there.\n${"x".repeat(2000)}`;
    const pdf = await load(await renderInspectionPdf(input({
      answers: { ...allPass, notes },
      facility: { bmp_name: "Ünïcödé Pond ✓", bmp_number: "", type_name: "Pond" },
      inspector: { name: "Zoë O’Brien", email: "" },
    })));
    assert.ok(pdf.getPageCount() >= 1);
  });

  test("every built-in template renders, all failed and all passed", async () => {
    for (const [type, templates] of Object.entries(TEMPLATES_BY_TYPE)) {
      for (const template of templates) {
        const parsed = parseFormFields(template.form_fields);
        if (!parsed.ok) throw new Error(parsed.error);
        for (const outcome of ["pass", "fail"]) {
          const answers: FormValues = {};
          for (const f of parsed.form.sections.flatMap((s) => s.fields)) {
            if (f.type === "pass_fail") answers[f.id] = outcome;
            if (f.type === "yes_no") answers[f.id] = outcome === "pass" ? "yes" : "no";
          }
          const bytes = await renderInspectionPdf(input({ form: parsed.form, answers, category: template.category, templateId: template.template_id }));
          assert.ok(bytes.length > 1000, `${type} ${template.category} ${outcome}`);
        }
      }
    }
  });
});
