import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { parseFormFields } from "../../inspections/shared/formFields";
import type { FormValues } from "../../inspections/shared/formFields";
import { DETAIL_FIELD_IDS, withInspectionDetails } from "../../inspections/shared/inspection";
import { TEMPLATES_BY_TYPE } from "../../inspections/shared/templates";
import { buildAlertEmail } from "./alertEmail";
import type { AlertEmailInput } from "./alertEmail";

const template = TEMPLATES_BY_TYPE["Micro-Bioretention"].find((t) => t.category === "monthly")!;
const parsed = parseFormFields(withInspectionDetails(template.form_fields));
if (!parsed.ok) throw new Error(parsed.error);
const form = parsed.form;

const answers: FormValues = {
  [DETAIL_FIELD_IDS.date]: "2026-12-05",
  [DETAIL_FIELD_IDS.type]: "after-storm",
  debris_trash: "fail",
  plant_health: "pass",
  vegetative_cover: "pass",
  mulch_layer: "fail",
  bmp_present: "yes",
  verification_result: "functioning",
  notes: "Inlet blocked <again> & overflowing",
};

const input = (overrides: Partial<AlertEmailInput> = {}): AlertEmailInput => ({
  form,
  answers,
  facility: {
    bmp_name: "True Grit's Micro-Bioretention 1C",
    bmp_number: "UMBC15BMP0038",
    type_name: "Micro-Bioretention",
    outfall_point: "B",
    drainage_area_code: "B2",
    latitude: "39.255970",
    longitude: "-76.711200",
  },
  inspector: { name: "Pat Inspector", email: "pat@umbc.edu" },
  inspectionDate: "2026-12-05",
  inspectionType: "after-storm",
  category: "monthly",
  templateId: 4,
  submittedAt: new Date("2026-12-05T15:00:00Z"),
  inspectionId: 42,
  reportUrl: "https://stormwater.example.edu/api/inspections/42/pdf",
  ...overrides,
});

describe("buildAlertEmail", () => {
  test("the subject names the BMP, its MS4 id and the date", () => {
    assert.equal(
      buildAlertEmail(input()).subject,
      "Failed BMP inspection: True Grit's Micro-Bioretention 1C (UMBC15BMP0038), December 5, 2026",
    );
  });

  test("the text gives the BMP, where it is, the inspection and the inspector", () => {
    const { text } = buildAlertEmail(input());
    assert.match(text, /^A stormwater BMP failed its inspection and needs repair\. 2 failed items\./);
    assert.match(text, /^BMP: True Grit's Micro-Bioretention 1C$/m);
    assert.match(text, /^MS4 BMP ID: UMBC15BMP0038$/m);
    assert.match(text, /^Facility type: Micro-Bioretention$/m);
    assert.match(text, /^Location: 39\.25597, -76\.71120$/m);
    assert.match(text, /^Map: https:\/\/www\.google\.com\/maps\?q=39\.25597,-76\.7112$/m);
    assert.match(text, /^Outfall point: B$/m);
    assert.match(text, /^Drainage area: B2$/m);
    assert.match(text, /^Inspection: #42, Monthly, After a major storm, on December 5, 2026$/m);
    assert.match(text, /^Inspector: Pat Inspector \(pat@umbc\.edu\)$/m);
  });

  test("lists every failed item with its MDE remedial action, in form order", () => {
    const { text } = buildAlertEmail(input());
    const items = text.split("Failed items:\n")[1].split("\n\n")[0].split("\n");
    assert.match(items[0], /^1\. Debris and trash: Fail$/);
    assert.match(items[1], /^ {3}Remedial action: \S/);
    assert.match(items[2], /^2\. Mulch layer: Fail$/);
    assert.match(items[3], /^ {3}Remedial action: \S/);
    assert.equal(items.length, 4, "passing items are not listed");
  });

  test("a failOn answer is listed without a remedial action", () => {
    const { text } = buildAlertEmail(input({ answers: { ...answers, debris_trash: "pass", mulch_layer: "pass", verification_result: "maintenance" } }));
    assert.match(text, /1 failed item\./);
    assert.match(text, /^1\. .+: .+$/m);
    assert.doesNotMatch(text, /Remedial action/);
  });

  test("links to the report in the app and says the PDF is attached", () => {
    const { text, html } = buildAlertEmail(input());
    assert.match(text, /attached as a PDF, and in the app \(sign-in required\): https:\/\/stormwater\.example\.edu\/api\/inspections\/42\/pdf$/m);
    assert.match(html, /<a href="https:\/\/stormwater\.example\.edu\/api\/inspections\/42\/pdf">in the app<\/a>/);
  });

  test("without the app's address it only mentions the attachment", () => {
    const { text, html } = buildAlertEmail(input({ reportUrl: undefined }));
    assert.match(text, /^The full report is attached as a PDF\.$/m);
    assert.doesNotMatch(html, /in the app/);
  });

  test("includes the inspector's notes, escaped in the HTML", () => {
    const { text, html } = buildAlertEmail(input());
    assert.match(text, /^Inspector's notes: Inlet blocked <again> & overflowing$/m);
    assert.match(html, /Inlet blocked &lt;again&gt; &amp; overflowing/);
    assert.match(html, /True Grit&#39;s Micro-Bioretention 1C/);
    assert.doesNotMatch(html, /<again>/);
  });

  test("leaves out what the facility record lacks", () => {
    const { subject, text } = buildAlertEmail(input({
      facility: { bmp_name: "Library Pond", bmp_number: "UNASSIGNED-0007", type_name: "Wet Pond", latitude: null, longitude: null },
    }));
    assert.equal(subject, "Failed BMP inspection: Library Pond, December 5, 2026");
    assert.doesNotMatch(text, /MS4 BMP ID|Location|Map:|Outfall|Drainage/);
  });
});
