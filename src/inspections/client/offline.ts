/**
 * Keeps the facility list and the inspection forms on the device, so an
 * inspector who loses signal can still open a form. Each successful load is
 * saved; when the server cannot be reached, the saved copy is used instead.
 * Only a missing connection falls back: an error from the server itself is
 * still shown as one.
 *
 * Forms are saved by facility type, since every facility of a type shares
 * them. After the facility list loads, cacheAllTemplates fetches each type's
 * forms once, so a form opens offline even for a BMP never opened before.
 *
 * It also keeps drafts: inspections finished while offline, waiting to be
 * sent. A draft is the exact body POST /api/inspections will receive, so its
 * submission id makes a resend safe (the server saves it once).
 *
 * Without IndexedDB (private browsing, some webviews) nothing is saved and
 * every load behaves as it would without this module.
 */
import { ApiError, fetchFacilities, fetchTemplates, submitInspection } from './api'
import type { ApiTemplate, FacilitySummary } from './api'
import type { InspectionSubmission } from '../shared/inspection'

const DB_NAME = 'umbc-bmp-inspections-v1'
const STORE = 'cache'
const DRAFTS = 'drafts'

interface Saved<T> {
  key: string
  value: T
  /** When it was saved, as an ISO timestamp. */
  savedAt: string
}

/** A load's result, and when it was saved if it came from the device. */
export interface Loaded<T> {
  value: T
  /** Null when it came from the server just now. */
  savedAt: string | null
}

let dbPromise: Promise<IDBDatabase | null> | undefined

function openDb(): Promise<IDBDatabase | null> {
  dbPromise ??= new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null)
    try {
      // Version 2 added the drafts store; a version 1 database keeps its cache.
      const req = indexedDB.open(DB_NAME, 2)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'key' })
        if (!db.objectStoreNames.contains(DRAFTS)) db.createObjectStore(DRAFTS, { keyPath: 'submission.submission_id' })
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

async function get<T>(key: string): Promise<Saved<T> | null> {
  const db = await openDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE).objectStore(STORE).get(key)
      req.onsuccess = () => resolve((req.result as Saved<T> | undefined) ?? null)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function put<T>(key: string, value: T): Promise<void> {
  const db = await openDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put({ key, value, savedAt: new Date().toISOString() } satisfies Saved<T>)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

const isOffline = (err: unknown) => err instanceof ApiError && err.status === 0
const templatesKey = (typeName: string) => `templates:${typeName}`

/** Load from the server and save the result, or use the saved copy when offline. */
async function loadOrSaved<T>(key: string, load: () => Promise<T>): Promise<Loaded<T>> {
  try {
    const value = await load()
    // Saving can queue behind other writes to the device; nothing waits for it.
    void put(key, value)
    return { value, savedAt: null }
  } catch (err) {
    const saved = isOffline(err) ? await get<T>(key) : null
    if (saved) return { value: saved.value, savedAt: saved.savedAt }
    throw err
  }
}

export function loadFacilities(): Promise<Loaded<FacilitySummary[]>> {
  return loadOrSaved('facilities', fetchFacilities)
}

/** The facility's type, from the saved facility list. */
async function typeOf(facilityId: number): Promise<string | null> {
  const facilities = await get<FacilitySummary[]>('facilities')
  return facilities?.value.find((f) => f.facility_id === facilityId)?.type_name ?? null
}

export async function loadTemplates(facilityId: number): Promise<Loaded<ApiTemplate[]>> {
  const typeName = await typeOf(facilityId)
  if (typeName === null) return { value: await fetchTemplates(facilityId), savedAt: null }
  return loadOrSaved(templatesKey(typeName), () => fetchTemplates(facilityId))
}

/**
 * Save every facility type's forms, one request per type, all at once so the
 * device is covered as soon as possible. Runs in the background after the
 * facility list loads; a type that fails is skipped and keeps any copy saved
 * earlier.
 */
export async function cacheAllTemplates(facilities: FacilitySummary[]): Promise<void> {
  const oneOfEach = new Map<string, number>()
  for (const f of facilities) if (!oneOfEach.has(f.type_name)) oneOfEach.set(f.type_name, f.facility_id)
  await Promise.all([...oneOfEach].map(async ([typeName, facilityId]) => {
    try {
      await put(templatesKey(typeName), await fetchTemplates(facilityId))
    } catch {
      // Offline or refused: keep what is saved.
    }
  }))
}

/** An inspection finished offline, waiting to be sent. */
export interface Draft {
  /** The body POST /api/inspections will receive. */
  submission: InspectionSubmission
  /** The template's category, for listing the draft. */
  category: string
  /** When it was saved on the device, as an ISO timestamp. */
  savedAt: string
  /**
   * Set when the server refused it (a 4xx): sending it unchanged would fail
   * again, so it is not sent until the inspector fixes or discards it.
   */
  refusal?: Refusal
}

/** Why the server refused a draft. */
export interface Refusal {
  status: number
  message: string
  /** Field id → problem, when the server rejected individual answers. */
  fields: Record<string, string>
  /** When it was refused, as an ISO timestamp. */
  at: string
}

/** Run one request on the drafts store; resolves with fallback if the device has no store. */
async function inDrafts<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest, fallback: T): Promise<T> {
  const db = await openDb()
  if (!db) return fallback
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(DRAFTS, mode)
      const req = run(tx.objectStore(DRAFTS))
      tx.oncomplete = () => resolve(req.result as T)
      tx.onerror = () => resolve(fallback)
    } catch {
      resolve(fallback)
    }
  })
}

const DRAFTS_CHANGED = 'umbc-inspection-drafts-changed'

/** Call back whenever drafts are added or sent. Returns the unsubscribe. */
export function onDraftsChanged(callback: () => void): () => void {
  window.addEventListener(DRAFTS_CHANGED, callback)
  return () => window.removeEventListener(DRAFTS_CHANGED, callback)
}

const draftsChanged = () => window.dispatchEvent(new Event(DRAFTS_CHANGED))

async function putDraft(draft: Draft): Promise<boolean> {
  const key = await inDrafts<IDBValidKey | null>('readwrite', (s) => s.put(draft), null)
  if (key !== null) draftsChanged()
  return key !== null
}

/**
 * Keep an inspection on the device to send later. Saving the same submission
 * again replaces it, and clears any refusal. Resolves false when the device
 * cannot store it.
 */
export function saveDraft(submission: InspectionSubmission, category: string): Promise<boolean> {
  return putDraft({ submission, category, savedAt: new Date().toISOString() })
}

/** Every draft on the device, oldest first; only one facility's when facilityId is given. */
export async function listDrafts(facilityId?: number): Promise<Draft[]> {
  const all = await inDrafts<Draft[]>('readonly', (s) => s.getAll(), [])
  return all
    .filter((d) => facilityId === undefined || d.submission.facility_id === facilityId)
    .sort((a, b) => a.savedAt.localeCompare(b.savedAt))
}

/** Remove a draft once it has been sent. */
export async function deleteDraft(submissionId: string): Promise<void> {
  await inDrafts('readwrite', (s) => s.delete(submissionId), undefined)
  draftsChanged()
}

export interface SendResult {
  /** Drafts the server now has, and that were removed from the device. */
  sent: number
  /** Drafts still on the device and still to be sent. */
  waiting: number
  /** Drafts the server refused, kept for the inspector to fix or discard. */
  refused: number
  /** Whether sending stopped because there is no connection. */
  offline: boolean
}

let sending: Promise<SendResult> | null = null

/**
 * Send the waiting drafts, oldest first. A draft the server accepts, or
 * already has (a 200 for its submission id), is removed. Sending stops at
 * the first one that cannot reach the server, to try again later. One the
 * server refuses (a 4xx) is kept, marked with the reason, and skipped from
 * then on; a server failure (a 5xx, such as Box being down) is retried next
 * time. A 401 (the sign-in expired while the draft waited) is not the draft's
 * fault, so sending stops and every draft keeps waiting until the inspector is
 * signed in again. Calls made while sending is under way share that run, so a
 * draft is never sent twice at once.
 */
export function sendDrafts(): Promise<SendResult> {
  sending ??= (async () => {
    let sent = 0
    let offline = false
    for (const draft of await listDrafts()) {
      if (draft.refusal) continue
      try {
        await submitInspection(draft.submission)
        await deleteDraft(draft.submission.submission_id)
        sent++
      } catch (err) {
        if (isOffline(err)) {
          offline = true
          break
        }
        if (err instanceof ApiError && err.status === 401) break
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
          await putDraft({ ...draft, refusal: { status: err.status, message: err.message, fields: err.fields, at: new Date().toISOString() } })
        }
      }
    }
    const left = await listDrafts()
    const refused = left.filter((d) => d.refusal).length
    return { sent, waiting: left.length - refused, refused, offline }
  })().finally(() => { sending = null })
  return sending
}

/** "Nov 18, 2026, 2:05 PM", for telling the inspector how old a saved copy is. */
export function formatSavedAt(savedAt: string): string {
  return new Date(savedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
}
