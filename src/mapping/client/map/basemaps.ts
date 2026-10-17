/**
 * Basemap registry. Adding or swapping a tile provider is now a data change —
 * append an entry here (and, if you build a selector UI, reference its id) —
 * not a code change to MapView.
 *
 * `darkUrl` is optional: when it is omitted the same tiles are used in dark mode
 * and the darkening comes from a CSS filter on `.leaflet-tile` (see ./map.css).
 * Fill it in when a provider offers genuine dark tiles.
 */
export interface Basemap {
  id: string
  name: string
  url: string
  darkUrl?: string
  attribution: string
}

const OSM_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
const OSM_ATTR =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'

// OpenTopoMap (light topo). Subdomains are p, n, m, o.
const OPENTOMO_URL = 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png'
const OPENTOMO_ATTR =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, <a href="https://opentopomap.org">OpenTopoMap</a>'

// CARTO Dark Matter. Subdomains are p, n, m, a. Requires API key
const CARTO_DARK_URL = 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png'
const CARTO_DARK_ATTR =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/">CARTO</a>'

export const BASEMAPS: Basemap[] = [
  {
    // No tiles: the map is drawn from the BMP records themselves (see
    // ./vectorBasemap). It needs no tiles and no network at all.
    id: 'offline',
    name: 'Offline (vector, from BMP data)',
    url: '',
    attribution: 'Derived from BMP records — no network required',
  },
  { id: 'openstreetmap', name: 'OpenStreetMap (Light)', url: OSM_URL, attribution: OSM_ATTR },
  { id: 'opentomemap', name: 'OpenTopoMap (Light topo)', url: OPENTOMO_URL, attribution: OPENTOMO_ATTR },
  {
    id: 'carto-dark',
    name: 'CARTO Dark Matter',
    url: CARTO_DARK_URL,
    darkUrl: CARTO_DARK_URL, // used in dark mode
    attribution: CARTO_DARK_ATTR,
  },
]

/** The basemap selected by default. */
export const DEFAULT_BASEMAP_ID = 'openstreetmap'

// ---------------------------------------------------------------------------
// The campus landcover document (an ArcGIS GeoJSON export)
//
// It is not in BASEMAPS because it only exists once the file has loaded: the
// selector offers it when the subsystem holds a document, and its name comes
// from what the file contains. It draws from the parsed features, so it needs
// no tiles of its own.
// ---------------------------------------------------------------------------

export const SITE_BASEMAP_ID = 'site'

const SITE_ATTRIBUTION = 'Campus landcover — drawn from the GeoJSON file, no tiles required'

/** The option offered for the landcover document, sized by what is in it. */
export function siteOption(featureCount: number): Basemap {
  return {
    id: SITE_BASEMAP_ID,
    name: `Site basemap (${featureCount} features)`,
    url: '',
    attribution: SITE_ATTRIBUTION,
  }
}

/** The site option, whatever its name — for getBasemap and dark-mode lookups. */
const SITE_BASEMAP: Basemap = { id: SITE_BASEMAP_ID, name: 'Site basemap', url: '', attribution: SITE_ATTRIBUTION }

/** Colours layers are drawn in, shared with the toggle menu so the two agree. */
export const LAYER_COLORS = [
  '#4b6cb7', '#c46f2c', '#007176', '#8b5cf6', '#b23a48',
  '#557a25', '#a67a05', '#2f6b8f', '#7a4b8c', '#666666',
]

/**
 * The one colour a document drawn ON TOP of the basemap uses. Unlike the base,
 * whose layers are told apart by colour, the shapes on top carry no meaning to
 * decode here — they only have to read apart from anything under them — so they
 * share a single bright hue instead of a palette.
 */
export const OVERLAY_COLOR = '#ff2d95'

/**
 * Colour schemes. The campus export arrives in whatever colours ArcGIS picked,
 * which are fine on screen but muddy when twenty layers sit next to each other
 * or when the phone is in sunlight; `contrast` is for reading the map, `muted`
 * is for printing it, `terrain` is for telling land from water. Every scheme
 * still keys layer → colour by POSITION, so the menu and the map agree.
 */
export interface PaletteChoice {
  id: string
  name: string
  colors: string[]
  /** saturation/lightness (%) used once the curated colours run out */
  walk: [number, number]
  /** when true, a layer's NAME picks its colour (campus landcover), not its position */
  landcover?: boolean
}

export const PALETTES: PaletteChoice[] = [
  {
    id: 'campus',
    name: 'As exported',
    colors: LAYER_COLORS,
    walk: [52, 45],
  },
  {
    id: 'muted',
    name: 'Muted (prints well)',
    colors: [
      '#5b6b7a', '#8a7b62', '#6b7f6e', '#7d6a86', '#9a8b7c',
      '#4f5f6f', '#7a7566', '#5f7077', '#6e6275', '#7f8a7a',
    ],
    walk: [28, 46],
  },
  {
    id: 'contrast',
    name: 'High contrast',
    colors: [
      '#005ad2', '#ff7f00', '#009e73', '#d62728', '#f7b300',
      '#7c3bff', '#00d2ab', '#c82423', '#8172b3', '#525455',
    ],
    walk: [85, 45],
  },
  {
    id: 'terrain',
    name: 'Terrain (land & water)',
    colors: [
      '#3f7f3f', '#7a9c6b', '#b7c99a', '#5a7d9c', '#8fb2c9',
      '#2f5a2f', '#9c8f6b', '#d8c8a0', '#4a6f8f', '#6b8f5a',
    ],
    walk: [40, 42],
  },
  {
    id: 'landcover',
    name: 'Campus landcover',
    colors: LAYER_COLORS,
    walk: [45, 40],
    landcover: true,
  },
]

export function paletteChoice(id: string): PaletteChoice {
  const found = PALETTES.find((p) => p.id === id)
  return found ?? PALETTES[0]
}

/**
 * The colour of a layer by its position. The curated palette covers the first
 * ten; past that the hue walks the wheel in uneven steps (47° so neighbours are
 * never the same colour, and the lightness alternates so two wraps still
 * separate) — an ArcGIS export of a campus comes with twenty named layers, and
 * a palette that simply wrapped would give layer 1 and layer 11 the same fill.
 */
export function colorForIndex(index: number, colors: string[] = LAYER_COLORS, walk: [number, number] = [52, 45]): string {
  if (index < colors.length) return colors[index]
  const over = index - colors.length
  const hue = (over * 47 + 21) % 360
  const light = over % 2 === 0 ? walk[1] + 11 : walk[1] - 11
  return `hsl(${hue}, ${walk[0]}%, ${light}%)`
}

/**
 * A semantic palette for a campus LANDCOVER export: the layer's NAME decides
 * its colour, not its position. Trees read dark green, lawn and turf light
 * green, walkways tan, roads and parking grey, water blue — and NOTHING here
 * is purple or pink, so a footprint drawn on top in OVERLAY_COLOR always stands
 * out over the land it covers. An unknown layer name falls back to a neutral grey.
 */
const LANDCOVER_RULES: { match: RegExp; color: string }[] = [
  { match: /forest/i, color: '#2f6b3a' },
  { match: /green roof/i, color: '#4a7c3f' },
  { match: /lawn|turf|grass|athletic/i, color: '#a9c978' },
  { match: /landscap/i, color: '#6a9c5a' },
  { match: /pond|pool|water|lake/i, color: '#5b93c4' },
  { match: /walk|crosswalk|sidewalk|path/i, color: '#d9cdb6' },
  { match: /asphalt/i, color: '#5c5c5c' },
  { match: /parking/i, color: '#8b8b8b' },
  { match: /concrete|pad|slab/i, color: '#c8c6bf' },
  { match: /road/i, color: '#6e6e6e' },
  { match: /gravel|paving|paver/i, color: '#c4bda2' },
  { match: /building|wall|structure|roof/i, color: '#9b9188' },
]

/** The colour a landcover layer name maps to (neutral grey when unknown). */
export function landcoverColorOf(name: string): string {
  for (const rule of LANDCOVER_RULES) {
    if (rule.match.test(name)) return rule.color
  }
  return '#8f8a80'
}

/**
 * The colour of a layer, by name when the palette is semantic (landcover) and
 * by position otherwise. Both the map and the menu call this so they agree.
 */
export function layerColorOf(name: string, index: number, palette: PaletteChoice = PALETTES[0]): string {
  if (palette.landcover) return landcoverColorOf(name)
  return colorForIndex(index, palette.colors, palette.walk)
}

/**
 * What a layer is FILLED with on the map. Solid colour is the default; `hatch`
 * returns a reference to a pattern Leaflet will paint (see ./GeoBasemap, which
 * writes the <defs> into its SVG) so two layers that share a colour still read
 * apart. A landcover palette stays solid — its colour already carries the meaning.
 */
export function mapFillOf(name: string, index: number, palette: PaletteChoice, style = 'solid'): string {
  if (style !== 'hatch' || palette.landcover) return layerColorOf(name, index, palette)
  return `url(#bmp-hatch-${index})`
}

/** The same decision as a CSS background, for the swatch in the layer menu. */
export function swatchBackgroundOf(name: string, index: number, palette: PaletteChoice, style = 'solid'): string {
  const color = layerColorOf(name, index, palette)
  if (style !== 'hatch' || palette.landcover) return color
  const angle = index % 2 === 0 ? 45 : -45
  return `repeating-linear-gradient(${angle}deg, ${color} 0 2px, transparent 2px 6px)`
}

export function getBasemap(id: string): Basemap {
  const found = BASEMAPS.find((b) => b.id === id)
  if (found !== undefined) return found
  return id === SITE_BASEMAP_ID ? SITE_BASEMAP : BASEMAPS[0]
}
