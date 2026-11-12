# The inspections subsystem

Inspection forms built from `inspection_template.form_fields`. A template is
data, not code: an admin adds or changes a checklist by editing the JSONB, and
the renderer draws whatever the template describes.

| file | role |
| --- | --- |
| `shared/formFields.ts` | The `form_fields` format, `parseFormFields` (validates a template), `validateFormValues` (checks answers; usable by the API too) and `failedFields` (the answers that make the inspection non-compliant) |
| `shared/inspection.ts` | The facility the form is for, the date/type details section in front of every checklist, and the submission record |
| `shared/templates/` | The built-in templates (see below), keyed by facility type in `index.ts` |
| `client/api.ts` | The panel's calls to the API: facilities, a facility's templates, and submitting an inspection |
| `client/components/InspectionPanel.tsx` | The inspection screen for one facility: its details, the template choice, the form, and the saved result |
| `client/components/InspectionForm.tsx` | Renders a template and collects the answers |
| `client/components/FieldInput.tsx` | One field, drawn by its type |

## Mounting it

```tsx
import InspectionForm from './inspections/client/components/InspectionForm'

<InspectionForm
  key={template.template_id}          // new template → fresh answers
  formFields={template.form_fields}   // straight from the API, unvalidated
  initialValues={{ notes: '' }}       // optional pre-fill, keyed by field id
  onSubmit={(values) => { /* POST /api/inspections */ }}
/>
```

A template that fails validation is not drawn at all. The form shows the
error and where it is (e.g. `form_fields.sections[0].fields[2].type`).

## The `form_fields` format

```json
{
  "title": "Micro-Bioretention: Monthly Inspection",
  "sections": [
    {
      "id": "items",
      "title": "Inspection items",
      "description": "optional",
      "fields": [
        {
          "id": "debris_trash",
          "type": "pass_fail",
          "label": "Debris and trash",
          "help": "Check for trash and debris in facility…",
          "remedialAction": "Remove all trash and debris…",
          "required": true
        }
      ]
    }
  ]
}
```

Every field has `id` (unique in the whole form; it is the answer's key),
`label`, `type`, and optionally `help` and `required`.

| type | answer | extra keys |
| --- | --- | --- |
| `pass_fail` | `"pass"`, `"fail"` or `"na"` | `remedialAction` (shown once Fail is chosen), `allowNA` |
| `yes_no` | `"yes"` or `"no"` | `failOn` |
| `select` | one option `value` | `options`, `failOn` |
| `checklist` | array of option `value`s | `options`, `failOn` |
| `text`, `textarea` | string | `placeholder`, `maxLength` |
| `number` | number | `min`, `max`, `unit` |
| `date` | `"YYYY-MM-DD"` | |

`options` entries are `{ "value": "...", "label": "..." }`, or a plain string
when the value and label are the same.

An unanswered field is `null` (an empty array for `checklist`). The column's
default `{}` is a valid, empty form.

The inspection is **non-compliant** when any `pass_fail` is answered Fail, or
any answer is listed in its field's `failOn` (e.g. `"failOn": ["no"]` on a
"conforms to plan?" question; for a checklist, ticking any listed option).

`inspection_date` and `inspection_type` are reserved field ids: the panel adds
them in an "Inspection details" section in front of every template.

## Built-in templates

`shared/templates/` holds the forms as data. `pnpm seed:templates` loads them
into `inspection_template`, and the panel reads them from there through
`GET /api/facilities/:id/template`. The app itself does not bundle them.

| source | campus types | categories |
| --- | --- | --- |
| MDE TM No. 9 (`mde.ts`) | Micro-Bioretention, Bioretention, Rain Garden, Wet/Detention Pond (Pond), Submerged Gravel Wetland, Bioswale, Wet Swale, Grass Swale, Sand Filter and Peat/Sand Filter (Surface Sand Filter), Underground Sand Filter and Sand Filter/UG Detention, Infiltration Trench, Permeable Pavement | `monthly`, `seasonal` (and after a major storm), `annual` |
| CBLP checklists (`cblp.ts`) | Green Roof, Rainwater Harvesting | `verification` |

Every template ends with the CBLP verification summary (BMP still present?
and the functioning / maintenance / downgrade result).

No form exists yet for Non-Rooftop Disconnection, Impervious Area
Elimination, Stream Restoration, Outfall Stabilization or the volleyball
Recharge Facility; neither source covers them.

### Mapping the source forms

- **MDE TM No. 9 maintenance schedules.** Use one template per facility type
  and per `category` (`monthly`, `seasonal`, `annual`). Each "Inspection Item"
  becomes a `pass_fail` field, with "Inspection Requirements" as `help` and
  "Remedial Action" as `remedialAction`.
- **CBLP verification checklists.** Each "Component" becomes a section. "Check
  For" becomes a `checklist`, "Observations" a `textarea`, and each shaded
  "conforms to plan?" cell a `yes_no`. The final verification is a `select`.
