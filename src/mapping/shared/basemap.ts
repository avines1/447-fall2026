import type { BMP } from './types'
import { sha256Hex } from './hash'

/**
 * Basemaps — two of them, in one file.
 *
 * The FIRST is the vector basemap: hull, bounds, graticule and outfall points
 * computed from the BMP records themselves. It needs no tiles and no network,
 * and it is what the map draws when the tile providers cannot be reached.
 *
 * The SECOND is the campus landcover document: an ArcGIS GeoJSON export of the
 * campus (buildings, roads, lawn, parking, water). Its features carry
 * properties, so they can be grouped into layers — which is what the layer
 * switches in the menu act on — and it is drawn by ./GeoBasemap.
 *
 * The vector basemap.
 *
 * Tiles come from the web, which is exactly what fails where there is no
 * signal. A basemap computed from the BMP records themselves needs nothing:
 * the outfalls' convex hull, a coordinate graticule and the bounding box give
 * enough geography to read a site map, and Leaflet draws it as plain GeoJSON.
 */

export interface BasemapFeature {
  type: 'Feature'
  geometryType: 'LineString' | 'Polygon' | 'MultiPoint'
  /** GeoJSON coordinates: [longitude, latitude]. */
  coordinates: unknown
  label?: string
}

export interface Basemap {
  type: 'FeatureCollection'
  features: BasemapFeature[]
  /** What the features were derived from, so the client can tell it is stale. */
  derivedFrom: { hash: string; recordCount: number; builtAt: string }
}

/** Monotone-chain convex hull of [lon, lat] pairs. */
export function convexHull(points: [number, number][]): [number, number][] {
  const pts = points.slice().sort((a, b) => a[0] === b[0] ? a[1] - b[1] : a[0] - b[0])
  if (pts.length < 3) return pts
  const cross = (o: [number, number], a: [number, number], b: [number, number]): number =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lower: [number, number][] = []
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: [number, number][] = []
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop()
    upper.push(p)
  }
  lower.pop()
  upper.pop()
  return lower.concat(upper)
}

/** Coordinate bounds of a BMP list. */
interface Bounds {
  minLon: number
  minLat: number
  maxLon: number
  maxLat: number
}

export function boundsOf(records: BMP[]): Bounds | null {
  let b: Bounds | null = null
  for (const r of records) {
    const lon = Number(r.longitude)
    const lat = Number(r.latitude)
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue
    if (b === null) {
      b = { minLon: lon, minLat: lat, maxLon: lon, maxLat: lat }
      continue
    }
    if (lon < b.minLon) b.minLon = lon
    if (lon > b.maxLon) b.maxLon = lon
    if (lat < b.minLat) b.minLat = lat
    if (lat > b.maxLat) b.maxLat = lat
  }
  return b
}

/**
 * A graticule fine enough to read a campus off: roughly 100 m cells at this
 * latitude, which is ~0.001 degrees. Rounded to a clean step so the lines land
 * on memorable coordinates.
 */
export function graticuleLines(b: Bounds, targetCells = 24): BasemapFeature[] {
  const spanLon = b.maxLon - b.minLon
  const spanLat = b.maxLat - b.minLat
  const step = niceStep(Math.max(spanLon, spanLat) / targetCells)
  if (step <= 0) return []

  const lines: BasemapFeature[] = []
  const startLon = Math.ceil(b.minLon / step) * step
  for (let lon = startLon; lon <= b.maxLon; lon += step) {
    lines.push({
      type: 'Feature',
      geometryType: 'LineString',
      coordinates: [[lon, b.minLat], [lon, b.maxLat]],
      label: `lon ${lon.toFixed(6)}`,
    })
  }
  const startLat = Math.ceil(b.minLat / step) * step
  for (let lat = startLat; lat <= b.maxLat; lat += step) {
    lines.push({
      type: 'Feature',
      geometryType: 'LineString',
      coordinates: [[b.minLon, lat], [b.maxLon, lat]],
      label: `lat ${lat.toFixed(6)}`,
    })
  }
  return lines
}

function niceStep(raw: number): number {
  const pow = 10 ** Math.floor(Math.log10(raw))
  for (const m of [1, 2, 2.5, 5, 10]) {
    if (raw <= m * pow) return m * pow
  }
  return pow
}

/** The whole basemap: hull, bbox, graticule, and the outfall points. */
export function buildVectorBasemap(records: BMP[], hash: string): Basemap {
  const b = boundsOf(records)
  const points: [number, number][] = records
    .map((r): [number, number] => [Number(r.longitude), Number(r.latitude)])
    .filter(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat))

  if (b === null || !points.length) {
    return { type: 'FeatureCollection', features: [], derivedFrom: { hash, recordCount: 0, builtAt: new Date().toISOString() } }
  }

  const hull = convexHull(points)
  // GeoJSON requires a Polygon ring to be CLOSED (first position repeated last,
  // at least four positions). Leaflet closes rings for us, but a strict GeoJSON
  // reader drops an open one, so the ring is closed here rather than relied on.
  const ring = hull.length >= 3 ? [...hull, hull[0]] : hull
  const box: [number, number][] = [
    [b.minLon, b.minLat], [b.maxLon, b.minLat], [b.maxLon, b.maxLat], [b.minLon, b.maxLat], [b.minLon, b.minLat],
  ]

  const features: BasemapFeature[] = []
  if (ring.length >= 4) {
    features.push({ type: 'Feature', geometryType: 'Polygon', coordinates: ring, label: 'BMP catchment hull' })
  }
  features.push({ type: 'Feature', geometryType: 'Polygon', coordinates: box, label: 'bounds' })
  features.push(...graticuleLines(b))
  features.push({ type: 'Feature', geometryType: 'MultiPoint', coordinates: points, label: 'outfalls' })

  return {
    type: 'FeatureCollection',
    features,
    derivedFrom: { hash, recordCount: records.length, builtAt: new Date().toISOString() },
  }
}

// ---------------------------------------------------------------------------
// The campus landcover document (ArcGIS GeoJSON)
//
// A GeoJSON file is not a small thing to trust: an ArcGIS export can carry
// thousands of features, a `layer` attribute or none at all, GeometryCollection
// wrappers, and rings missing their closing position. Everything below is
// written so a broken feature is SKIPPED rather than thrown — the parts that
// parsed still draw.
// ---------------------------------------------------------------------------

export interface GeoDocument {
  type: 'FeatureCollection'
  features: GeoFeature[]
}

export interface GeoFeature {
  type: 'Feature'
  geometry: GeoGeometry
  properties: Record<string, unknown>
}

export interface GeoGeometry {
  /** GeoJSON geometry type; kept as a string because a file may hold any of them. */
  type: string
  coordinates: unknown
  /** Only for GeometryCollection. */
  geometries: GeoGeometry[]
}

const GEOMETRY_TYPES = [
  'Point', 'MultiPoint', 'LineString', 'MultiLineString',
  'Polygon', 'MultiPolygon', 'GeometryCollection',
]

/**
 * Property keys an ArcGIS export uses to name the layer a feature belongs to.
 * Matched case-insensitively; a key on this list beats one it has never seen,
 * because a name like `Layer` says "this is the grouping" while a name like
 * `Type_` only happens to be the one column that is not per-feature noise.
 */
const LAYER_KEYS = [
  'layer', 'layername', 'layer_name', 'layerid', 'layer_id',
  'arcgis_layer', 'contour', 'group', 'category', 'symbolcode', 'codetype',
  'type', 'type_', 'item', 'feature_type', 'featuretype', 'class', 'subclass',
]

/** A menu a person can actually scan. Past this a property is per-feature noise. */
const MAX_LAYERS = 40

export interface BasemapLayer {
  name: string
  count: number
}

/** True when a value is a well-formed position: 2+ finite numbers. */
function coordinatePair(pair: unknown): boolean {
  if (!Array.isArray(pair) || pair.length < 2) return false
  for (const coord of pair) {
    if (typeof coord !== 'number' || !Number.isFinite(coord)) return false
  }
  return true
}

/** Nesting depth cap: valid GeoJSON tops out at MultiPolygon (3); deeper is malformed. */
const MAX_COORD_DEPTH = 6

/** Does this array hold finite positions at exactly `depth` levels? Iterative, so a
 * deep or adversarial nesting cannot exhaust the call stack. */
function coordinateGrid(coordinates: unknown, depth: number): boolean {
  if (depth < 0 || depth > MAX_COORD_DEPTH) return false
  const stack: Array<[unknown, number]> = [[coordinates, depth]]
  while (stack.length) {
    const node = stack.pop()
    const value = node?.[0]
    const remaining = node?.[1] ?? -1
    if (!Array.isArray(value)) return false
    if (remaining === 0) {
      if (!coordinatePair(value)) return false
      continue
    }
    if (value.length === 0) return false
    for (const child of value) stack.push([child, remaining - 1])
  }
  return true
}

/** Nesting depth of a geometry type's `coordinates`, per the GeoJSON spec. */
function depthOf(geometryType: string): number {
  switch (geometryType) {
    case 'Point': return 0
    case 'MultiPoint':
    case 'LineString': return 1
    case 'MultiLineString':
    case 'Polygon': return 2
    case 'MultiPolygon': return 3
    default: return -1
  }
}

/** One feature, or null when the piece of the file that held it is unusable. */
function normalizeFeature(candidate: unknown): GeoFeature | null {
  if (typeof candidate !== 'object' || candidate === null) return null
  const raw = candidate as Record<string, unknown>
  if (Array.isArray(raw.features)) return null // a nested collection, not a feature
  const geometry = normalizeGeometry(raw.geometry)
  if (geometry === null) return null
  const props = raw.properties
  return {
    type: 'Feature',
    geometry,
    properties: typeof props === 'object' && props !== null && !Array.isArray(props) ? props as Record<string, unknown> : {},
  }
}

function normalizeGeometry(candidate: unknown): GeoGeometry | null {
  if (typeof candidate !== 'object' || candidate === null) return null
  const raw = candidate as Record<string, unknown>
  const type = String(raw.type ?? '')
  if (type === 'GeometryCollection') {
    const inner = Array.isArray(raw.geometries) ? raw.geometries.map(normalizeGeometry) : []
    const kept = inner.filter((g): boolean => g !== null) as GeoGeometry[]
    return kept.length ? { type, coordinates: [], geometries: kept } : null
  }
  if (!GEOMETRY_TYPES.includes(type)) return null
  const depth = depthOf(type)
  if (!coordinateGrid(raw.coordinates, depth)) return null
  return { type, coordinates: raw.coordinates, geometries: [] }
}

/**
 * Read a whole file into a document. Accepts the three shapes a tool will
 * actually hand over: a FeatureCollection, a bare array of features, or one
 * bare feature. Broken features are dropped; a file with nothing usable left
 * answers an error rather than an empty map.
 */
export function parseGeoDocument(raw: unknown): { doc: GeoDocument; error: string | null } {
  const candidates: unknown[] =
    Array.isArray(raw) ? raw
      : typeof raw === 'object' && raw !== null
        ? Array.isArray((raw as Record<string, unknown>).features) ? (raw as Record<string, unknown>).features as unknown[]
        : [raw]
      : []
  if (!candidates.length) return { doc: emptyDoc(), error: 'That file held no features (expected a GeoJSON FeatureCollection).' }

  const features = candidates.map(normalizeFeature).filter((f): boolean => f !== null) as GeoFeature[]
  if (!features.length) return { doc: emptyDoc(), error: 'No usable features: every geometry was missing, malformed, or off the coordinate grid.' }
  return { doc: { type: 'FeatureCollection', features }, error: null }
}

function emptyDoc(): GeoDocument {
  return { type: 'FeatureCollection', features: [] }
}

/**
 * Which property names a layer, or null when the file does not name layers —
 * in that case layers are the geometry types, which is still worth toggling
 * (draw the polygons, hide the points).
 *
 * An ArcGIS export carries one column per feature that is unique or nearly so
 * (`OBJECTID_1`, `Shape_Area`, `Shape_Leng`) and exactly one that says what the
 * thing IS (`Type_` → Forest, Lawn, Gravel, Green Roof…). So the choice is
 * scored, not guessed: the property must be carried by at least half the
 * features, must name between two and `MAX_LAYERS` groups, and the one naming
 * the most groups wins — a near-unique column is rejected by the cap, a
 * constant one by the floor. A key on `LAYER_KEYS` beats any other, since its
 * name is a promise about what it holds.
 */
export function layerKeyOf(doc: GeoDocument): string | null {
  const total = doc.features.length
  if (total < 2) return null

  // one pass: per property name, how many features carry it, how many
  // different values it holds (values stop counting past the cap), and how
  // many of those values were words rather than numbers
  const stats = new Map<string, { name: string; count: number; textual: number; values: Set<string> }>()
  for (const feature of doc.features) {
    for (const [name, value] of Object.entries(feature.properties)) {
      const text = valueText(value)
      if (text === '') continue
      const lower = name.toLowerCase()
      const entry = stats.get(lower) ?? { name, count: 0, textual: 0, values: new Set<string>() }
      entry.count += 1
      if (typeof value === 'string') entry.textual += 1
      if (entry.values.size <= MAX_LAYERS) entry.values.add(text)
      stats.set(lower, entry)
    }
  }

  let best: string | null = null
  let bestScore = 0
  for (const [lower, entry] of stats) {
    const distinct = entry.values.size
    if (distinct < 2 || distinct > MAX_LAYERS) continue // constant, or per-feature noise
    if (entry.count < 2 || entry.count * 2 < total) continue // carried by too little of the file
    const named = LAYER_KEYS.indexOf(lower)
    // A column of nothing but numbers is a measurement (`Shape_Area`, a
    // centroid) or an id — in a small file those pass the cap, so a column
    // that never says a word is only trusted when its name promises a layer.
    if (entry.textual === 0 && named < 0) continue
    const score = (named >= 0 ? 10_000 - named : 0) + entry.count + distinct
    if (score > bestScore) {
      best = lower
      bestScore = score
    }
  }
  if (best === null) return null
  // a key the list knows is reported in its canonical spelling; anything else
  // is reported as the file spelled it, which is what layerValueOf will match.
  const known = LAYER_KEYS.find((key) => key === best)
  return known ?? (stats.get(best)?.name ?? best)
}

/** A property value as text; '' when it is missing, blank, or not a scalar. */
function valueText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value as number)) return String(value)
  if (typeof value === 'boolean') return String(value)
  return ''
}

/** The value of a layer-ish property, matched case-insensitively; '' when absent. */
function layerValueOf(properties: Record<string, unknown>, key: string): string {
  const lower = key.toLowerCase()
  for (const [name, value] of Object.entries(properties)) {
    if (name.toLowerCase() !== lower) continue
    return valueText(value)
  }
  return ''
}

/** The layer one feature belongs to, given the key the document chose. */
export function layerNameOf(feature: GeoFeature, key: string | null): string {
  if (key === null) return feature.geometry.type
  const value = layerValueOf(feature.properties, key)
  return value || '(unnamed)'
}

/** Layers in draw order: biggest first, then by name, so the menu is stable. */
export function layersOf(doc: GeoDocument, key: string | null): BasemapLayer[] {
  const counts = new Map<string, number>()
  for (const feature of doc.features) {
    const name = layerNameOf(feature, key)
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return Array.from(counts.entries())
    .map(([name, count]) => ({ name, count }) as BasemapLayer)
    .sort((a, b) => b.count !== a.count ? b.count - a.count : a.name.localeCompare(b.name))
}

/**
 * Canonical text of a document: features in file order, keys in a fixed order,
 * properties stringified. Two exports of the same campus that differ only in
 * whitespace or key order produce the same digest.
 */
export function canonicalGeo(doc: GeoDocument): string {
  return JSON.stringify(doc.features.map((f) => [f.geometry.type, JSON.stringify(f.geometry.coordinates), JSON.stringify(f.properties)]))
}

/** The content digest of a document — its dedupe key. */
export function hashGeoDocument(doc: GeoDocument): string {
  return sha256Hex(canonicalGeo(doc))
}

/**
 * Name a document after what is in it rather than whatever the file happened to
 * be called: `site-basemap_7806features_a1b2c3d4.geojson`.
 */
export function basemapFileName(hash: string, featureCount: number, kind: 'base' | 'overlay' = 'base'): string {
  const stem = kind === 'overlay' ? 'bmp-overlay' : 'site-basemap'
  return `${stem}_${featureCount}features_${hash.slice(0, 8)}.geojson`
}
