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

/**
 * The MS4 BMP ID column is empty for every row of the campus list, but
 * facility.bmp_number must be present and unique. Until the real IDs arrive, a
 * facility is keyed by this prefix plus its map id, which keeps the map and the
 * database joined without passing a made-up value off as an MS4 ID.
 */
const UNASSIGNED_BMP_PREFIX = 'UNASSIGNED-'

/** facility.bmp_number for a record that has been through uniqueBmpIds. */
export function facilityKey(b: BMP): string {
  return b.ms4BMPId.trim() || `${UNASSIGNED_BMP_PREFIX}${b.id}`
}

export function isUnassignedBmpNumber(bmpNumber: string): boolean {
  return bmpNumber.startsWith(UNASSIGNED_BMP_PREFIX)
}

/**
 * The marker id for a facility read back from the database, chosen so that
 * `facilityKey` of the record equals the stored `bmp_number` again.
 *
 * The map used to derive ids from the file with `UNASSIGNED-` added on; reading
 * back from the database the number is already there, so the marker id drops the
 * prefix and `facilityKey` puts it back — the map's key and the database's agree.
 * A real MS4 BMP id is kept whole as both the id and the MS4 field.
 */
export function bmpIdForBmpNumber(bmpNumber: string): string {
  return bmpNumber.startsWith(UNASSIGNED_BMP_PREFIX)
    ? bmpNumber.slice(UNASSIGNED_BMP_PREFIX.length)
    : bmpNumber
}
