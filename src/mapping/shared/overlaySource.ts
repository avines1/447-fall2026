import type { BMP } from './types'
import type { GeoDocument, GeoFeature, GeoGeometry } from './basemap'

/**
/**
 * The overlay as a second source of BMP truth.
 *
 * The master list says what a BMP *is*, but it is not clean about where a BMP
 * *is*: some rows carry no lat/long at all, so their pins land at 0,0 (off
 * campus) and can never be clicked. The BMP-database overlay (a GeoJSON of
 * footprints, one feature per facility) carries both a location and
 * identification properties, including the SWM tracking number.
 *
 * This module reads the overlay as a VIEW over the records: for each BMP whose
 * join value matches a feature, it can fill a missing coordinate from the
 * footprint's centroid and fill an empty field from the feature's properties.
 * It NEVER rewrites the records it was given — the merged list is what the map
 * draws, and the records it came from stay exactly as they are.
 *
 * Two questions drive it, both answered by scoring the file rather than trusting
 * a column name:
 *   · which feature property joins to which BMP field? (the tracking number,
 *     usually)
 *   · which property fills which BMP field?            (matched by column name)
 */

// ---------------------------------------------------------------------------
// A feature's representative point, in Leaflet's [lat, lon] order.
// ---------------------------------------------------------------------------

/** One [lon, lat] position, or null when the pair is not finite numbers. */
function positionOf(pair: unknown): [number, number] | null {
  if (!Array.isArray(pair) || pair.length < 2) return null
  const lon = pair[0]
  const lat = pair[1]
  if (typeof lon !== 'number' || typeof lat !== 'number') return null
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null
  return [lon, lat]
}

/** Area-weighted centroid of a closed ring of [lon, lat] positions (shoelace). */
function ringCentroid(ring: unknown): [number, number] | null {
  if (!Array.isArray(ring)) return null
  const pts = ring.map(positionOf).filter((p): boolean => p !== null) as [number, number][]
  if (!pts.length) return null
  // Translate near the first vertex before the shoelace. A footprint is only
  // ~0.0002 deg wide but sits at lon ~ -76, lat ~ 39, so in absolute coordinates
  // each cross product is ~3000 and they cancel down to an area of ~1e-8 — the
  // centroid ratio then loses every significant digit and the marker lands miles
  // from the shape. Near a local origin the terms are small and it is stable.
  const [ox, oy] = pts[0]
  let area2 = 0
  let cx = 0
  let cy = 0
  for (let i = 0; i < pts.length; i++) {
    const x1 = pts[i][0] - ox
    const y1 = pts[i][1] - oy
    const x2 = pts[(i + 1) % pts.length][0] - ox
    const y2 = pts[(i + 1) % pts.length][1] - oy
    const cross = x1 * y2 - x2 * y1
    area2 += cross
    cx += (x1 + x2) * cross
    cy += (y1 + y2) * cross
  }
  if (area2 !== 0) return [ox + cx / (3 * area2), oy + cy / (3 * area2)]
  // A degenerate (collinear) ring: fall back to the vertex average.
  const sum = pts.reduce((acc, [x, y]) => [acc[0] + x, acc[1] + y], [0, 0])
  return [sum[0] / pts.length, sum[1] / pts.length]
}

/** Midpoint of a LineString's positions. */
function lineMidpoint(line: unknown): [number, number] | null {
  if (!Array.isArray(line)) return null
  const pts = line.map(positionOf).filter((p): boolean => p !== null) as [number, number][]
  if (!pts.length) return null
  const mid = pts[Math.floor(pts.length / 2)]
  return mid
}

/** Average of a set of positions. */
function averagePosition(positions: unknown): [number, number] | null {
  if (!Array.isArray(positions)) return null
  const pts = positions.map(positionOf).filter((p): boolean => p !== null) as [number, number][]
  if (!pts.length) return null
  const sum = pts.reduce((acc, [x, y]) => [acc[0] + x, acc[1] + y], [0, 0])
  return [sum[0] / pts.length, sum[1] / pts.length]
}

/** Representative [lat, lon] of one geometry, or null when it has none. */
function centroidOf(geometry: GeoGeometry): [number, number] | null {
  if (geometry.type === 'GeometryCollection') {
    for (const inner of geometry.geometries) {
      const at = centroidOf(inner)
      if (at !== null) return at
    }
    return null
  }
  const coords = geometry.coordinates
  switch (geometry.type) {
    case 'Point': {
      const at = positionOf(coords)
      return at === null ? null : [at[1], at[0]]
    }
    case 'MultiPoint': {
      const at = averagePosition(coords)
      return at === null ? null : [at[1], at[0]]
    }
    case 'LineString': {
      const at = lineMidpoint(coords)
      return at === null ? null : [at[1], at[0]]
    }
    case 'MultiLineString': {
      const lines = Array.isArray(coords) ? coords : []
      for (const line of lines) {
        const at = lineMidpoint(line)
        if (at !== null) return [at[1], at[0]]
      }
      return null
    }
    case 'Polygon': {
      const rings = Array.isArray(coords) ? coords : []
      const at = ringCentroid(rings[0])
      return at === null ? null : [at[1], at[0]]
    }
    case 'MultiPolygon': {
      const polys = Array.isArray(coords) ? coords : []
      // Area-weighted across the outer rings so the marker sits on the biggest
      // piece, not the average of every vertex.
      let totalArea = 0
      let cx = 0
      let cy = 0
      for (const poly of polys) {
        const rings = Array.isArray(poly) ? poly : []
        const at = ringCentroid(rings[0])
        if (at === null) continue
        const area = ringArea(rings[0])
        totalArea += area
        cx += at[0] * area
        cy += at[1] * area
      }
      if (totalArea !== 0) return [cy / totalArea, cx / totalArea]
      const at = ringCentroid(polys[0]?.[0])
      return at === null ? null : [at[1], at[0]]
    }
    default:
      return null
  }
}

/** Absolute shoelace area of a ring (for MultiPolygon weighting). */
function ringArea(ring: unknown): number {
  if (!Array.isArray(ring)) return 0
  const pts = ring.map(positionOf).filter((p): boolean => p !== null) as [number, number][]
  if (pts.length < 3) return 0
  // Same local-origin translation as ringCentroid: absolute cross products cancel.
  const [ox, oy] = pts[0]
  let sum = 0
  for (let i = 0; i < pts.length; i++) {
    const x1 = pts[i][0] - ox
    const y1 = pts[i][1] - oy
    const x2 = pts[(i + 1) % pts.length][0] - ox
    const y2 = pts[(i + 1) % pts.length][1] - oy
    sum += x1 * y2 - x2 * y1
  }
  return Math.abs(sum) / 2
}

/** A property value as comparable text ('' when missing/blank/complex). */
function valueText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'boolean') return String(value)
  return ''
}

/** Read a property by (case-insensitive) name; '' when absent. */
export function propertyValue(properties: Record<string, unknown>, key: string): string {
  if (key === '') return ''
  const lower = key.toLowerCase()
  for (const [name, value] of Object.entries(properties)) {
    if (name.toLowerCase() === lower) return valueText(value)
  }
  return ''
}

/** The join value a feature carries, given the chosen join property. */
export function joinValueOf(feature: GeoFeature, joinProperty: string): string {
  return propertyValue(feature.properties, joinProperty)
}

/** Distinct property names a document uses, in first-seen order. */
export function overlayPropertyNames(doc: GeoDocument): string[] {
  const seen = new Map<string, string>()
  for (const feature of doc.features) {
    for (const name of Object.keys(feature.properties)) {
      const lower = name.toLowerCase()
      if (!seen.has(lower)) seen.set(lower, name)
    }
  }
  return Array.from(seen.values())
}

/**
/**
 * The BMP field a CHOSEN join column matches, scored by value agreement. Used
 * when the join column is picked by hand but the BMP field it lines up with
 * still has to be found (auto mode gets both halves from detectOverlayMapping).
 */
export function detectJoinField(doc: GeoDocument, bmps: BMP[], joinProperty: string): string {
  if (joinProperty === '' || !doc.features.length) return ''
  const values = new Set<string>()
  for (const feature of doc.features) {
    const v = propertyValue(feature.properties, joinProperty)
    if (v !== '') values.add(v)
  }
  if (!values.size) return ''
  let best = ''
  let bestScore = 0
  for (const field of JOIN_FIELDS) {
    let overlap = 0
    for (const b of bmps) {
      const v = String((b as unknown as Record<string, unknown>)[field] ?? '').trim()
      if (v !== '' && values.has(v)) overlap += 1
    }
    if (overlap > bestScore) {
      bestScore = overlap
      best = field
    }
  }
  return best
}

// ---------------------------------------------------------------------------
// Detecting the mapping (auto; the join column can still be picked by hand)
// ---------------------------------------------------------------------------

/** BMP fields that can serve as the join, most specific first. */
const JOIN_FIELDS = ['mdeSFNumber', 'facilityNumber', 'umbcPRFNumber', 'swmTrackingNumber', 'ms4BMPId', 'id']

/**
/**
 * BMP fields an overlay column can fill, keyed by BMP field, matched by column
 * name. Deliberately narrow: a column has to *say* what it holds, so a
 * measurement or an OBJECTID never hijacks a field. Tolerant of ArcGIS's
 * 10-character column truncation (`Facility_T`, `Facility_N`, `Drainage_A`,
 * `Drainage_1`, `Model_Type`); two traps this guards against in the campus
 * export:
 *   · `facilityType` must not fall through to `Model_Type` (a treatment method,
 *     not a facility type) — the bare `type` rule is gone and the truncated
 *     `Facility_T` is matched by the `facility…t` prefix.
 *   · `drainageArea` is the sub-basin LABEL (A1, B5), not the numeric acreage,
 *     so it picks `Drainage_1`, not `Drainage_A`.
 */
const FIELD_PATTERNS: Array<[field: string, test: RegExp]> = [
  ['bmpName', /(^|[^a-z])bmp[_ ]?name|facility[_ ]?name|site[_ ]?name|^name$|name[_ ]?(of[_ ])?bmp/],
  ['facilityType', /facility[_ ]?t|bmp[_ ]?type/],
  ['ms4ClassType', /ms4[_ ]?class|class[_ ]?type/],
  ['swmTrackingNumber', /swm[_ ]?track|track[_ ]?number|plan[_ ]?(bmp)?[_ ]?#|bmp[_ ]?plan/],
  ['ms4BMPId', /ms4[_ ]?bmp[_ ]?id|^ms4$/],
  ['facilityNumber', /facility[_ ]?num|fac[_ ]?num/],
  ['umbcPRFNumber', /prf/],
  ['projectName', /project/],
  ['outfallPoint', /outfall/],
  ['drainageArea', /drainage[_ ]?1|sub[_ ]?basin|sub[_ ]?drain|drainage[_ ]?(area)?[_ ]?(label|code|id)/],
]

/**
 * Score every (property, BMP-field) pair by how many of the field's values the
 * property also carries. The pair with the strongest agreement is the join —
 * which is why an SF-number column joins to mdeSFNumber without anyone naming
 * it. Ties break toward the more-specific field in JOIN_FIELDS order.
 */
export function detectOverlayMapping(doc: GeoDocument, bmps: BMP[]): {
  joinProperty: string
  joinField: string
  fields: Record<string, string>
} {
  // property name (canonical spelling) -> the set of values it holds
  const propertyValues = new Map<string, Set<string>>()
  for (const feature of doc.features) {
    for (const [name, value] of Object.entries(feature.properties)) {
      const text = valueText(value)
      if (text === '') continue
      const set = propertyValues.get(name) ?? new Set<string>()
      set.add(text)
      propertyValues.set(name, set)
    }
  }

  let joinProperty = ''
  let joinField = ''
  let bestScore = 0
  for (const field of JOIN_FIELDS) {
    const fieldValues = new Set<string>()
    for (const b of bmps) {
      const v = String((b as unknown as Record<string, unknown>)[field] ?? '').trim()
      if (v !== '') fieldValues.add(v)
    }
    if (!fieldValues.size) continue
    for (const [name, values] of propertyValues) {
      let overlap = 0
      for (const v of fieldValues) if (values.has(v)) overlap += 1
      if (overlap > bestScore) {
        bestScore = overlap
        joinProperty = name
        joinField = field
      }
    }
  }

  // Field fill map: a column whose NAME promises a BMP field, that is not
  // the join column, and that actually varies across features.
  const fields: Record<string, string> = {}
  for (const [patternField, test] of FIELD_PATTERNS) {
    for (const name of propertyValues.keys()) {
      if (name === joinProperty) continue
      if (test.test(name.toLowerCase())) {
        fields[patternField] = name
        break
      }
    }
  }

  return { joinProperty, joinField, fields }
}

// ---------------------------------------------------------------------------
// The merged view the map draws
// ---------------------------------------------------------------------------

/** The lat/lon extent of the overlay's footprints (by representative point),
 * or null when it has none. Used to reject implausible master-list coordinates. */
function featureBounds(doc: GeoDocument | null): { minLat: number; maxLat: number; minLon: number; maxLon: number } | null {
  if (doc === null) return null
  let minLat = Infinity
  let maxLat = -Infinity
  let minLon = Infinity
  let maxLon = -Infinity
  let n = 0
  for (const f of doc.features) {
    const at = centroidOf(f.geometry)
    if (at === null) continue
    const [lat, lon] = at
    if (lat < minLat) minLat = lat
    if (lat > maxLat) maxLat = lat
    if (lon < minLon) minLon = lon
    if (lon > maxLon) maxLon = lon
    n += 1
  }
  return n ? { minLat, maxLat, minLon, maxLon } : null
}

/**
/**
 * True when a record's coordinates are usable. Not usable means: not finite,
 * the 0,0 default, or — when the overlay gives an extent — a point far outside
 * that extent. The last rule is what catches a malformed coordinate like a
 * longitude typed `-76,7147` (comma as the decimal separator), which parses to
 * a bare `-76` and would otherwise pin a BMP miles off campus. A coordinate
 * outside the overlay extent counts as "no coordinates", so the matched
 * footprint's centroid places it instead.
 */
function hasCoordinates(b: BMP, bounds: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null = null): boolean {
  const lat = Number(b.latitude)
  const lon = Number(b.longitude)
  if (!(Number.isFinite(lat) && Number.isFinite(lon))) return false
  if (lat === 0 && lon === 0) return false
  if (bounds) {
    const m = 0.03 // ~2 mi margin so a legitimate edge BMP is never rejected
    if (lat < bounds.minLat - m || lat > bounds.maxLat + m || lon < bounds.minLon - m || lon > bounds.maxLon + m) return false
  }
  return true
}

/**
/**
 * Merge the overlay into a display copy of the records:
 *   · a BMP with no coordinates gets the matched footprint's centroid,
 *   · an empty field gets the matched feature's mapped property.
 * Only BMPs whose join value matches a feature are touched; unmatched
 * footprints are ignored. Returns the SAME array when nothing was filled,
 * so callers can compare identity to skip work.
 */
export function applyOverlayToBmps(
  bmps: BMP[],
  doc: GeoDocument | null,
  joinProperty: string,
  joinField: string,
  fields: Record<string, string>,
): BMP[] {
  if (doc === null || joinProperty === '' || joinField === '' || !bmps.length) return bmps

  // index features by join value (first feature wins for a repeated value)
  const featureByJoin = new Map<string, GeoFeature>()
  for (const feature of doc.features) {
    const key = joinValueOf(feature, joinProperty)
    if (key !== '' && !featureByJoin.has(key)) featureByJoin.set(key, feature)
  }
  if (!featureByJoin.size) return bmps
  const bounds = featureBounds(doc)

  const fieldEntries = Object.entries(fields)
  let changed = false
  const out = bmps.map((b) => {
    const join = String((b as unknown as Record<string, unknown>)[joinField] ?? '').trim()
    const feature = join === '' ? null : (featureByJoin.get(join) ?? null)
    if (feature === null) return b

    let merged: BMP | null = null
    const ensure = () => (merged ??= { ...b })

    if (!hasCoordinates(b, bounds)) {
      const at = centroidOf(feature.geometry)
      if (at !== null) {
        const m = ensure()
        m.latitude = at[0]
        m.longitude = at[1]
      }
    }
    for (const [bmpField, property] of fieldEntries) {
      const original = (b as unknown as Record<string, unknown>)[bmpField]
      if (typeof original !== 'string') continue
      if (original.trim() !== '') continue
      const value = propertyValue(feature.properties, property)
      if (value === '') continue
      const m = ensure()
      ;(m as unknown as Record<string, unknown>)[bmpField] = value
    }

    if (merged === null) return b
    changed = true
    return merged
  })

  return changed ? out : bmps
}
