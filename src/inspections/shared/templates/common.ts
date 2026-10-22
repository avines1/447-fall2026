/**
 * Building blocks shared by the built-in templates.
 */

/** Shaped like an `inspection_template` row. */
export interface InspectionTemplate {
  template_id: number
  type_id: number
  category: string
  form_fields: unknown
}

/** A template before it is given ids (see ./index). */
export type TemplateDraft = Pick<InspectionTemplate, 'category' | 'form_fields'>

/** The MDE TM No. 9 inspection frequencies, in the order they are offered. */
export const MDE_CATEGORIES = ['monthly', 'seasonal', 'annual'] as const
export type MdeCategory = (typeof MDE_CATEGORIES)[number]

export const CATEGORY_LABELS: Record<string, string> = {
  monthly: 'Monthly',
  seasonal: 'Seasonal / after a major storm',
  annual: 'Annual',
  verification: 'Verification',
}

/**
 * One MDE inspection item: [id, Inspection Item, Inspection Requirements,
 * Remedial Action]. It becomes a required pass_fail field.
 */
export type MdeItem = readonly [id: string, label: string, check: string, remedial: string]

/** A schedule: the items for each frequency, plus an optional note per form. */
export interface MdeSchedule {
  /** Display name, e.g. "Micro-Bioretention". */
  name: string
  items: Record<MdeCategory, MdeItem[]>
  /** Shown under the items' heading, e.g. on-going preventive maintenance. */
  note?: string
}

/** The CBLP verification summary closing every form. */
export const VERIFICATION_SECTION = {
  id: 'verification',
  title: 'Verification',
  fields: [
    { id: 'bmp_present', type: 'yes_no', label: 'Is the BMP still present?', required: true, failOn: ['no'] },
    {
      id: 'verification_result',
      type: 'select',
      label: 'Result',
      required: true,
      options: [
        { value: 'functioning', label: 'Functioning properly and as designed' },
        { value: 'maintenance', label: 'Requires corrective or preventative maintenance' },
        { value: 'downgrade', label: 'Recommended to be downgraded' },
      ],
      failOn: ['maintenance', 'downgrade'],
    },
    { id: 'notes', type: 'textarea', label: 'Notes', placeholder: 'Issues to refer to a higher authority, actions to complete…' },
  ],
}

/** One draft per frequency, each holding that frequency's items. */
export function mdeTemplates(schedule: MdeSchedule): TemplateDraft[] {
  return MDE_CATEGORIES.map((category) => ({
    category,
    form_fields: {
      title: `${schedule.name}: ${CATEGORY_LABELS[category]} Inspection`,
      sections: [
        {
          id: 'items',
          title: 'Inspection items',
          description: schedule.note ?? 'MDE Technical Memorandum No. 9 minimum requirements.',
          fields: schedule.items[category].map(([id, label, check, remedial]) => ({
            id,
            type: 'pass_fail',
            label,
            help: check,
            remedialAction: remedial,
            required: true,
          })),
        },
        VERIFICATION_SECTION,
      ],
    },
  }))
}
