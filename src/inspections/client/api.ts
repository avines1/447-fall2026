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
  /** The Work Control email for a failed inspection: sent, or still to go (the server keeps retrying). */
  alert_status: 'pending' | 'sent' | 'failed' | null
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

/** Send a request and return the response, or throw an ApiError if it failed.
 * A deadline (AbortController) means a stalled upload or a captive portal never
 * hangs the UI. Callers pass a timeout: reads 6s, a workbook upload 20s. */
// TODO(auth): send the Auth0 access token once the server checks it (UFW-30).
async function send(path: string, init?: RequestInit, timeoutMs = 0): Promise<Response> {
  let res: Response
  const controller = timeoutMs > 0 ? new AbortController() : null
  const timer = timeoutMs > 0 ? setTimeout(() => controller?.abort(), timeoutMs) : null
  try {
    res = await fetch(path, controller ? { ...(init ?? {}), signal: controller.signal } : init)
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your connection and try again.')
  } finally {
    if (timer) clearTimeout(timer)
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw new ApiError(res.status, body?.error ?? `The server returned an error (HTTP ${res.status}).`, body?.fields)
  }
  return res
}

export async function request<T>(path: string, init?: RequestInit, timeoutMs = 0): Promise<T> {
  return (await send(path, init, timeoutMs)).json() as Promise<T>
}

export async function fetchFacilities(): Promise<FacilitySummary[]> {
  return (await request<{ facilities: FacilitySummary[] }>('/api/facilities')).facilities
}

export async function fetchInspectionHistory(facilityId: number): Promise<PastInspection[]> {
  return (await request<{ inspections: PastInspection[] }>(`/api/facilities/${facilityId}`)).inspections
}

/** An inspection's stored PDF report, fetched from Box by the server. */
export async function fetchInspectionReport(inspectionId: number): Promise<Blob> {
  return (await send(`/api/inspections/${inspectionId}/pdf`)).blob()
}

export async function fetchTemplates(facilityId: number): Promise<ApiTemplate[]> {
  return (await request<{ templates: ApiTemplate[] }>(`/api/facilities/${facilityId}/template`)).templates
}

/** The body of POST /api/mapping/bmps: what the new active version holds. */
export interface UploadResult {
  version: string
  recordCount: number
  /** Rows the workbook had no coordinates for, or no name/type (kept count). */
  skipped: number
  /** True when the uploaded list is already the active version (nothing changed). */
  unchanged?: boolean
  /** True when the active list was replaced by this upload. */
  replaced?: boolean
  /** The raw file's id in Box, kept as history. */
  boxFileId?: string | null
}

/** Replace the BMP master list with an uploaded workbook (admin only). */
export function uploadMasterList(file: File): Promise<UploadResult> {
  return request<UploadResult>('/api/mapping/bmps', { method: 'POST', body: file }, 20_000)
}

/** The body of POST /api/geo/upload: what the new active document holds. */
export interface GeoUploadResult {
  kind: 'landcover' | 'overlay'
  hash: string
  featureCount: number
  unchanged?: boolean
  replaced?: boolean
  boxFileId?: string | null
}

/** Replace a map document (landcover or overlay) with an uploaded GeoJSON file. */
export async function uploadGeoDocument(file: File, kind: 'landcover' | 'overlay'): Promise<GeoUploadResult> {
  const geojson = await file.text()
  return request<GeoUploadResult>('/api/geo/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, geojson }) }, 15_000)
}

export function submitInspection(submission: InspectionSubmission): Promise<SavedInspection> {
  return request<SavedInspection>('/api/inspections', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(submission),
  })
}
