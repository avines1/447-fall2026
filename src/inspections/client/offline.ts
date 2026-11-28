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
import { ApiError, fetchFacilities, fetchTemplates } from './api'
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

/**
 * Keep an inspection on the device to send later. Saving the same submission
 * again replaces it. Resolves false when the device cannot store it.
 */
export async function saveDraft(submission: InspectionSubmission, category: string): Promise<boolean> {
  const draft: Draft = { submission, category, savedAt: new Date().toISOString() }
  const key = await inDrafts<IDBValidKey | null>('readwrite', (s) => s.put(draft), null)
  return key !== null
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
}

/** "Nov 18, 2026, 2:05 PM", for telling the inspector how old a saved copy is. */
export function formatSavedAt(savedAt: string): string {
  return new Date(savedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
}
