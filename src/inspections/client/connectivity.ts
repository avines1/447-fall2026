/**
 * Connection state, kept current for the field.
 *
 * An inspector walks out of signal range, does an inspection, and walks back, so
 * "offline" is a normal state, not an error one — and the header pill must say
 * which. One cheap probe (`GET /api/health`, which reads no DB and no Box) answers
 * it, and `watchConnection` keeps re-asking on a heartbeat so the pill flips when
 * the signal drops or returns. The page and the API share one origin (vite dev, or
 * a deployed page served by the API itself), so the probe is same-origin.
 */

const HEALTH_PATH = '/api/health'

/** The page's own origin; empty when there is no `location` (tests, odd webviews). */
function sameOrigin(): string {
  try {
    return typeof location === 'object' ? String(location.origin) : ''
  } catch {
    return ''
  }
}

/**
 * Ask the server once whether it is reachable. A hard deadline (AbortController)
 * means a captive portal or a dead network never hangs the UI; a non-2xx or a
 * missing health payload counts as offline.
 */
async function probeOnce(timeoutMs: number): Promise<boolean> {
  const origin = sameOrigin()
  if (!origin) return false
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(`${origin}${HEALTH_PATH}`, {
      signal: controller.signal,
      cache: 'no-store',
      credentials: 'omit',
    })
    if (!res.ok) return false
    const json = await res.json()
    return typeof json === 'object' && (json as { ok?: boolean }).ok === true
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

/** One connectivity probe, for callers that want the answer now (e.g. a retry). */
export async function probe(timeoutMs = 2500): Promise<boolean> {
  return probeOnce(timeoutMs)
}

/**
 * Keep the UI told. Probes quickly while online, then backs off to a slow
 * heartbeat while offline, so a phone parked in a quad is not hammered all day —
 * but a field signal that opens for ten seconds is still noticed within ~5s.
 *
 * `onChange` fires on the first probe (so the pill leaves "Checking…" even when
 * offline) and on every flip afterwards. Call `stop()` on unload.
 */
export function watchConnection(onChange: (online: boolean) => void): { stop: () => void } {
  let alive = true
  let online = false
  let first = true
  let offlineProbes = 0

  const step = (fast: boolean) => {
    if (!alive) return
    void probeOnce(fast ? 2500 : 1200).then((isOnline) => {
      if (!alive) return
      if (first || isOnline !== online) {
        first = false
        online = isOnline
        if (online) offlineProbes = 0
        onChange(online)
      }
      if (!online) offlineProbes += 1
      const next = online ? 30_000 : offlineProbes <= 4 ? 2_000 : 5_000
      setTimeout(step, next)
    })
  }

  step(true)
  return { stop: () => { alive = false } }
}
