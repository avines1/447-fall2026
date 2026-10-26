/**
 * Write sample inspection report PDFs to look at, without a database.
 *
 *   pnpm pdf:sample [out-dir]     (default: sample-reports/, git-ignored)
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseFormFields } from "../../inspections/shared/formFields";
import type { FormValues } from "../../inspections/shared/formFields";
import { TEMPLATES_BY_TYPE } from "../../inspections/shared/templates";
import { renderInspectionPdf } from "../reports/inspectionPdf";
import type { InspectionReportInput } from "../reports/inspectionPdf";

const outDir = process.argv[2] ?? "sample-reports";

function form(type: string, category: string) {
  const template = TEMPLATES_BY_TYPE[type].find((t) => t.category === category)!;
  const parsed = parseFormFields(template.form_fields);
  if (!parsed.ok) throw new Error(parsed.error);
  return { template, form: parsed.form };
}

/** Every pass/fail item passed, then the given answers on top. */
function answers(f: ReturnType<typeof form>["form"], overrides: FormValues): FormValues {
  const values: FormValues = {};
  for (const section of f.sections) {
    for (const field of section.fields) if (field.type === "pass_fail") values[field.id] = "pass";
  }
  return { ...values, ...overrides };
}

const pond = form("Wet Pond", "annual");
const rainwater = form("Rainwater Harvesting", "verification");

const samples: [string, InspectionReportInput][] = [
  ["pond-annual-non-compliant.pdf", {
    form: pond.form,
    answers: answers(pond.form, {
      trash_rack: "fail",
      embankment_integrity: "fail",
      bmp_present: "yes",
      verification_result: "maintenance",
      notes: "Trash rack half blocked with leaves and a shopping cart.\nAnimal burrows on the downstream face near the toe — photos attached. Re-inspect after repair.",
    }),
    facility: {
      bmp_name: "Library Pond",
      bmp_number: "UMBC92BMP0001",
      type_name: "Wet Pond",
      outfall_point: "A",
      drainage_area_code: "A1",
      latitude: "39.255970",
      longitude: "-76.712100",
    },
    inspector: { name: "Dev User", email: "dev@umbc.edu" },
    inspectionDate: "2026-10-26",
    inspectionType: "routine",
    category: pond.template.category,
    templateId: pond.template.template_id,
    submittedAt: new Date(),
  }],
  ["rainwater-verification-compliant.pdf", {
    form: rainwater.form,
    answers: {
      roof_issues: [],
      roof_conforms: "yes",
      pretreatment_type: "Vortex",
      pretreatment_issues: [],
      pretreatment_ok: "yes",
      tank_type: "Above ground",
      tank_issues: ["Excessive algae growth"],
      tank_observations: "Light algae at the inlet screen; cleaned on site.",
      tank_ok: "yes",
      plumbing_issues: [],
      overflow_type: "Vegetated area",
      overflow_issues: [],
      overflow_stable: "yes",
      structural_issues: [],
      bmp_present: "yes",
      verification_result: "functioning",
    },
    facility: { bmp_name: "Rainwater Harvesting Cistern", bmp_number: "", type_name: "Rainwater Harvesting" },
    inspector: { name: "Dev User", email: "dev@umbc.edu" },
    inspectionDate: "2026-10-26",
    inspectionType: "follow-up",
    category: rainwater.template.category,
    templateId: rainwater.template.template_id,
    submittedAt: new Date(),
    inspectionId: 42,
  }],
];

await mkdir(outDir, { recursive: true });
for (const [name, input] of samples) {
  const path = join(outDir, name);
  await writeFile(path, await renderInspectionPdf(input));
  console.log(`Wrote ${path}`);
}
