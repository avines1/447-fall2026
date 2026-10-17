import type { BMP } from './types'

/**
 * Marker keys come from the campus list as it is, and the list is not clean:
 * 40 of its 135 rows carry no id value and one id (`3`) repeats, so React would
 * warn on duplicate marker keys and two pins would answer to one selection. An
 * id is derived once, in ROW ORDER, from id → ms4BMPId → swmTrackingNumber →
 * bmpName → row-<n>, and a repeat gets a #2, #3 suffix. Row order is what keeps
 * the ids stable from one parse to the next.
 */
export function uniqueBmpIds(records: BMP[]): BMP[] {
  const used = new Set<string>()
  return records.map((b, i) => {
    const base = b.id || b.ms4BMPId || b.swmTrackingNumber || b.bmpName || `row-${i}`
    let id = base
    for (let n = 2; used.has(id); n++) id = `${base}#${n}`
    used.add(id)
    return id === b.id ? b : { ...b, id }
  })
}
