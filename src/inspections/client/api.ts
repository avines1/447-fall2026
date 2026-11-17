/**
 * The inspection screens' calls to the API (src/server/README.md). Every
 * call throws ApiError on failure, with a message fit to show the inspector.
 */
import type { InspectionTemplate } from '../shared/templates/common'
import type { InspectionSubmission } from '../shared/inspection'

/** A row of GET /api/facilities. */
export interface FacilitySummary {
  facility_id: number
  bmp_number: string
  bmp_name: string
  type_name: string
  latitude: number | null
  longitude: number | null
}

export type ApiTemplate = Pick<InspectionTemplate, 'template_id' | 'category' | 'form_fields'>

/** One row of a facility's inspection history, newest first. */
export interface PastInspection {
  inspection_id: number
  /** YYYY-MM-DD. */
  inspection_date: string
  inspection_type: string
  compliance_status: 'compliant' | 'non-compliant'
  category: string
  inspector_name: string
  /** Whether a PDF report is stored for it. */
  has_report: boolean
}

/** The 201 body of POST /api/inspections. */
export interface SavedInspection {
  inspection_id: number
  compliance_status: 'compliant' | 'non-compliant'
  failed_items: { id: string; label: string }[]
  alert_id: number | null
  box_file_id: string
}

export class ApiError extends Error {
  readonly status: number
  /** Field id → problem, when the server rejected individual answers. */
  readonly fields: Record<string, string>

  constructor(status: number, message: string, fields: Record<string, string> = {}) {
    super(message)
    this.status = status
    this.fields = fields
  }
}

// TODO(auth): send the Auth0 access token once the server checks it (UFW-30).
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, init)
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your connection and try again.')
  }
  const body = await res.json().catch(() => null)
  if (!res.ok) {
    throw new ApiError(res.status, body?.error ?? `The server returned an error (HTTP ${res.status}).`, body?.fields)
  }
  return body as T
}

export async function fetchFacilities(): Promise<FacilitySummary[]> {
  return (await request<{ facilities: FacilitySummary[] }>('/api/facilities')).facilities
}

export async function fetchInspectionHistory(facilityId: number): Promise<PastInspection[]> {
  return (await request<{ inspections: PastInspection[] }>(`/api/facilities/${facilityId}`)).inspections
}

export async function fetchTemplates(facilityId: number): Promise<ApiTemplate[]> {
  return (await request<{ templates: ApiTemplate[] }>(`/api/facilities/${facilityId}/template`)).templates
}

export function submitInspection(submission: InspectionSubmission): Promise<SavedInspection> {
  return request<SavedInspection>('/api/inspections', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(submission),
  })
}
