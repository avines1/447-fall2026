/**
 * I cache, on the device, the three documents the map loads — the BMP master
 * list, the campus landcover, and the BMP-footprint overlay — so a reload with
 * no signal still draws. The server hands me the selected version of each;
 * historical versions live in Box and never reach me. I keep one entry per
 * document role, so I always hold only the version this device last saw and can
 * never accumulate history.
 *
 * I store GeoJSON as gzip bytes rather than a structured-cloned object, because
 * the campus landcover is ~13 MB of text and a UTF-16 IndexedDB string would
 * cost ~26 MB. I reach CompressionStream/DecompressionStream through globalThis
 * (the TS DOM lib leaves their members untyped); a browser without them keeps
 * plain text and I read either shape back.
 *
 * I stay tolerant: with no IndexedDB (private mode, an odd webview) I simply
 * read as empty, and the caller falls back to whatever it holds in memory.
 */

const DB_NAME = 'umbc-bmp-mapping-v1'
const STORE = 'cache'

interface CacheRecord {
  key: string
  json: unknown
  storedAt: string
  sizeBytes: number
}

/** I hand a null db when IndexedDB is unavailable; every helper below accepts that. */
export interface CacheHandle {
  db: IDBDatabase | null
}

export function openCache(): Promise<CacheHandle> {
  if (typeof indexedDB === 'undefined') return Promise.resolve({ db: null })
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME)
      req.onupgradeneeded = () => {
        const db = req.result
        if (typeof db === 'object' && db !== null && !db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'key' })
        }
      }
      req.onsuccess = () => {
        const db = req.result
        resolve({ db: typeof db === 'object' && db !== null ? db : null })
      }
      req.onerror = () => resolve({ db: null })
    } catch {
      resolve({ db: null })
    }
  })
}

function read(handle: CacheHandle, key: string): Promise<CacheRecord | null> {
  const db = handle.db
  if (db === null) return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly')
      const req = tx.objectStore(STORE).get(key)
      req.onsuccess = () => {
        const found = req.result
        resolve(typeof found === 'object' && found !== null ? found as CacheRecord : null)
      }
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

function write(handle: CacheHandle, record: CacheRecord, mode: IDBTransactionMode): Promise<boolean> {
  const db = handle.db
  if (db === null) return Promise.resolve(false)
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, mode)
      const req = tx.objectStore(STORE).put(record)
      req.onsuccess = () => resolve(true)
      req.onerror = () => resolve(false)
    } catch {
      resolve(false)
    }
  })
}

// ---------------------------------------------------------------------------
// I gzip documents through CompressionStream/DecompressionStream. A campus
// basemap is megabytes of GeoJSON, and a UTF-16 IndexedDB string costs double
// that — so I keep gzip bytes instead. Browsers have had these streams since
// Chrome 80 / Safari 16.4, but the TS DOM lib does not type the global
// constructors, so I look them up on globalThis; a browser without them keeps
// the plain-text form and I read either shape back.
// ---------------------------------------------------------------------------

type ByteReader = {
  read: () => Promise<{ done?: boolean; value?: Uint8Array }>
}

type BytePipeline = {
  getReader: () => ByteReader
}

type ByteSource = {
  pipeThrough: (transform: unknown) => BytePipeline
}

/** I look up the global CompressionStream/DecompressionStream constructor, or return null. */
function streamCtor(name: string): unknown {
  const found = (globalThis as Record<string, unknown>)[name]
  return typeof found === 'function' ? found : null
}

/** I pipe bytes through a (de)compression stream and collect the answer. */
async function pumpBytes(ctor: unknown, bytes: Uint8Array): Promise<Uint8Array | null> {
  try {
    // A Uint8Array<ArrayBufferLike> is not a BlobPart under the DOM lib, so I
    // hand the Blob a plain ArrayBuffer-backed view.
    const part = bytes as unknown as Uint8Array<ArrayBuffer>
    const transform = Reflect.construct(ctor as unknown as Function, ['gzip'])
    const reader = ((new Blob([part]).stream()) as unknown as ByteSource).pipeThrough(transform).getReader()
    const parts: Uint8Array[] = []
    let total = 0
    for (; ; ) {
      const next = await reader.read()
      if (next.done === true) break
      if (next.value !== undefined) {
        parts.push(next.value)
        total += next.value.length
      }
    }
    if (parts.length === 1) return parts[0]
    const joined = new Uint8Array(total)
    let at = 0
    for (const part of parts) {
      for (let i = 0; i < part.length; i += 1) joined[at + i] = part[i]
      at += part.length
    }
    return joined
  } catch {
    return null
  }
}

/** I gzip a string through CompressionStream; null when the stream is missing. */
async function gzipText(text: string): Promise<Uint8Array | null> {
  const ctor = streamCtor('CompressionStream')
  if (ctor === null) return null
  return pumpBytes(ctor, new TextEncoder().encode(text))
}

/** I read gzip bytes back through DecompressionStream; null when unavailable. */
async function gunzipText(data: Uint8Array): Promise<string | null> {
  const ctor = streamCtor('DecompressionStream')
  if (ctor === null) return null
  const bytes = await pumpBytes(ctor, data)
  if (bytes === null) return null
  return new TextDecoder().decode(bytes)
}

// ---------------------------------------------------------------------------
// I key each document by its role (bmps / landcover / overlay) and hold its
// text gzip'd. The server gives me the selected version of each role, so a
// role key always means "the version this device last saw" — history stays in
// Box, never in me.
// ---------------------------------------------------------------------------

export function putDoc(handle: CacheHandle, role: string, text: string): Promise<boolean> {
  return gzipText(text).then((data) => write(handle, {
    key: `doc:${role}`,
    json: data === null ? { text } : { data, encoding: 'gzip' },
    storedAt: new Date().toISOString(),
    sizeBytes: data === null ? text.length : data.length,
  }, 'readwrite'))
}

export function getDoc(handle: CacheHandle, role: string): Promise<string | null> {
  return read(handle, `doc:${role}`).then((rec) => {
    if (rec === null) return null
    const json = rec.json as Record<string, unknown> | null
    if (json === null) return null
    const text = json.text
    if (typeof text === 'string') return text
    const data = json.data
    if (data instanceof Uint8Array) return gunzipText(data)
    return null
  })
}
