/**
 * What surrounds a template's checklist: the facility being inspected, the
 * inspection-row fields every form carries (date and type), and the record
 * the form produces on submit.
 */
import type { FormValues } from './formFields'

/**
 * The facility the form is filled in for, as the inspections subsystem needs
 * it. Kept separate from the map's BMP record so this module does not reach
 * into the mapping subsystem; the app converts one into the other.
 */
export interface InspectedFacility {
  /** The map's id for the BMP (see uniqueBmpIds), not the database's. */
  id: string
  bmpName: string
  facilityType: string
  /** MS4 BMP ID (facility.bmp_number), e.g. UMBC92BMP0001; may be empty. */
  bmpNumber: string
  swmTrackingNumber: string
  outfallPoint: string
  drainageArea: string
  latitude: number | null
  longitude: number | null
}

/**
 * Field ids reserved for the inspection details section. A template must not
 * use them; parseFormFields rejects the form as a duplicate if one does.
 */
export const DETAIL_FIELD_IDS = {
  date: 'inspection_date',
  type: 'inspection_type',
} as const

/** Id of the section withInspectionDetails puts in front of every template. */
export const DETAILS_SECTION_ID = 'inspection_details'

export const INSPECTION_TYPES = [
  { value: 'routine', label: 'Routine' },
  { value: 'follow-up', label: 'Follow-up' },
  { value: 'after-storm', label: 'After a major storm' },
]

/** Today's date as YYYY-MM-DD in the device's own time zone (not UTC). */
export function todayISO(): string {
  return new Date().toLocaleDateString('en-CA')
}

/**
 * The template's form_fields with an "Inspection details" section in front,
 * holding the inspection row's own date and type. Anything that is not an
 * object is passed through untouched so parseFormFields reports it.
 */
export function withInspectionDetails(formFields: unknown): unknown {
  if (typeof formFields !== 'object' || formFields === null || Array.isArray(formFields)) return formFields
  const raw = formFields as Record<string, unknown>
  const sections = Array.isArray(raw.sections) ? raw.sections : []
  return {
    ...raw,
    sections: [
      {
        id: DETAILS_SECTION_ID,
        title: 'Inspection details',
        fields: [
          { id: DETAIL_FIELD_IDS.date, type: 'date', label: 'Inspection date', required: true },
          { id: DETAIL_FIELD_IDS.type, type: 'select', label: 'Inspection type', required: true, options: INSPECTION_TYPES },
        ],
      },
      ...sections,
    ],
  }
}

/** Pre-filled answers: today's date and a routine inspection. */
export function detailDefaults(): FormValues {
  return { [DETAIL_FIELD_IDS.date]: todayISO(), [DETAIL_FIELD_IDS.type]: 'routine' }
}

/**
 * The record a completed form produces: the body of POST /api/inspections.
 * inspector_id and compliance_status are deliberately absent: the server takes
 * the inspector from the session and decides compliance itself.
 */
export interface InspectionSubmission {
  /** The database's facility_id. */
  facility_id: number
  template_id: number
  inspection_date: string
  inspection_type: string
  /** The checklist answers, keyed by field id (details excluded). */
  answers: FormValues
  /** Names this filled-in form; resending it repeats the id, so it is saved once. */
  submission_id: string
}

/**
 * A new random UUID for a submission. randomUUID needs a secure page (HTTPS
 * or localhost); a tablet reaching the dev server over plain HTTP gets one
 * built from getRandomValues, which works anywhere.
 */
export function newSubmissionId(): string {
  if (typeof crypto.randomUUID === 'function' && globalThis.isSecureContext) return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40 // version 4
  b[8] = (b[8] & 0x3f) | 0x80 // RFC 4122 variant
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Split validated form values into the inspection row and its answers. */
export function buildSubmission(
  values: FormValues,
  facilityId: number,
  templateId: number,
  submissionId: string,
): InspectionSubmission {
  const { [DETAIL_FIELD_IDS.date]: date, [DETAIL_FIELD_IDS.type]: type, ...answers } = values
  return {
    facility_id: facilityId,
    template_id: templateId,
    inspection_date: String(date),
    inspection_type: String(type),
    answers,
    submission_id: submissionId,
  }
}
