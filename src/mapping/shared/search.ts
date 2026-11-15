import type { BMP } from './types'

/**
 * I narrow BMP records by the keywords people type — "1042", "culvert",
 * "pond outfall", "SF 07". I keep three rules, and together they are the whole
 * match:
 *   • every term has to land somewhere (AND), so "pond 1042" narrows the list
 *     instead of demanding an exact phrase;
 *   • I match by substring and ignore case, because a muddy keyboard rarely
 *     gives a full name;
 *   • I build the searchable text from the fields someone can read off a plan or
 *     a badge, so a tracking number, an MDE SF number or a drainage area all hit.
 */

/** I fold one BMP into a single lowercase string of everything searchable about it. */
export function bmpKeywords(b: BMP): string {
  return [
    b.bmpName,
    b.facilityType,
    b.ms4ClassType,
    b.swmTrackingNumber,
    b.mdeSFNumber,
    b.ms4BMPId,
    b.facilityNumber,
    b.umbcPRFNumber,
    b.projectName,
    b.outfallPoint,
    b.drainageArea,
    String(b.drainageAreaSF ?? ''),
  ].join(' ').toLowerCase()
}

/** I split what someone typed into separate search terms. */
export function searchTerms(query: string): string[] {
  return String(query).trim().toLowerCase().split(/\s+/).filter((t) => t.length > 0)
}

/** I ask whether this BMP answers every term; an empty query matches everything. */
export function bmpMatches(b: BMP, terms: string[]): boolean {
  if (terms.length === 0) return true
  const hay = bmpKeywords(b)
  return terms.every((t) => hay.includes(t))
}

/** I hand back the list in the same order, just narrowed to the matching BMPs. */
export function filterBmps(bmps: BMP[], query: string): BMP[] {
  const terms = searchTerms(query)
  if (terms.length === 0) return bmps
  return bmps.filter((b) => bmpMatches(b, terms))
}
