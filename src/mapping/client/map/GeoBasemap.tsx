import { useEffect, useMemo } from 'react'
import { Polygon, Polyline, CircleMarker, useMap } from 'react-leaflet'
import { pairOf } from './vectorBasemap'
import { layerKeyOf, layerNameOf, layersOf } from '../../shared/basemap'
import { layerColorOf, mapFillOf, paletteChoice, OVERLAY_COLOR } from './basemaps'
import type { Map as LeafletMap } from 'leaflet'
import type { GeoDocument, GeoGeometry } from '../../shared/basemap'

/**
 * The landcover document.
 *
 * An ArcGIS export is ordinary GeoJSON and Leaflet draws GeoJSON as ordinary
 * vectors, so the campus itself can be the map: the features read from the file
 * need no tiles and no tile server.
 *
 * Features are grouped into LAYERS (see ../../shared/basemap) and a layer that
 * is switched off is simply not drawn. Colours come from the palette the menu
 * uses, so a row in the menu and the shapes on the map match.
 *
 * A document plays one of two ROLES: as the BASE it is the map itself, painted
 * layer by layer in the palette; as a SECOND document on top it is one bright
 * colour, dashed, and non-interactive, so a click still reaches the BMP pin
 * underneath it.
 */

/** [lat, lon] pairs of one LineString. */
function lineOf(coordinates: unknown): [number, number][] {
  if (!Array.isArray(coordinates)) return []
  return coordinates
    .map(pairOf)
    .filter((p): boolean => p !== null) as [number, number][]
}

/** Rings of one Polygon ([ring] per the GeoJSON spec). */
function ringsOfPolygon(coordinates: unknown): [number, number][][] {
  if (!Array.isArray(coordinates)) return []
  return coordinates.map(lineOf).filter((ring) => ring.length >= 2)
}

/** Every ring of a MultiPolygon, flattened into one shape. */
function ringsOfMultiPolygon(coordinates: unknown): [number, number][][] {
  if (!Array.isArray(coordinates)) return []
  return coordinates.flatMap(ringsOfPolygon).filter((ring) => ring.length >= 2)
}

/** Every line of a MultiLineString. */
function linesOfMulti(coordinates: unknown): [number, number][][] {
  if (!Array.isArray(coordinates)) return []
  return coordinates.map(lineOf).filter((line) => line.length >= 2)
}

/** How a layer is painted. `fill` may be a colour or url(#bmp-hatch-N). */
function pathOptionsOf(fill: string, role: 'base' | 'overlay'): { [key: string]: unknown } {
  if (role === 'overlay') {
    // A document drawn on top of the basemap is ONE bright colour rather than a
    // colour per layer: its layers carry nothing to decode here, the shapes only
    // have to read apart from anything under them. A translucent fill keeps the
    // map legible through them, and non-interactive means a click reaches the
    // pin it covers (DrawGeometry re-arms the shape when a click is wanted).
    return {
      color: OVERLAY_COLOR,
      fill: true,
      fillOpacity: 0.16,
      weight: 2.5,
      opacity: 0.95,
      interactive: false,
    }
  }
  // The base: the map itself, so its layers DO carry meaning and get colours.
  // A solid fill is fainter than a hatch so overlapping layers still read.
  const hatched = fill.startsWith('url(')
  const options: { [key: string]: unknown } = {
    color: fill,
    fill: true,
    fillOpacity: hatched ? 0.55 : 0.24,
    weight: 1.6,
    opacity: 0.85,
  }
  return options
}

/*
 * Hatch patterns live in the SVG Leaflet drew its paths into. `fill="url(#id)"`
 * is an ordinary SVG paint reference, so Leaflet needs no plugin: the patterns
 * are written into a <defs> once per draw, and rewritten on every moveend
 * because Leaflet is allowed to replace its renderer when the map pans.
 */
const SVG_NS = 'http://www.w3.org/2000/svg'

function writeHatchDefs(svg: Element, colors: string[]): void {
  const stale = svg.querySelector('#bmp-basemap-defs')
  if (stale !== null && stale !== undefined) svg.removeChild(stale)

  const defs = document.createElementNS(SVG_NS, 'defs')
  defs.setAttribute('id', 'bmp-basemap-defs')
  colors.forEach((color, i) => {
    const pattern = document.createElementNS(SVG_NS, 'pattern')
    pattern.setAttribute('id', `bmp-hatch-${i}`)
    pattern.setAttribute('patternUnits', 'userSpaceOnUse')
    pattern.setAttribute('width', '7')
    pattern.setAttribute('height', '7')
    const wash = document.createElementNS(SVG_NS, 'rect')
    wash.setAttribute('width', '7')
    wash.setAttribute('height', '7')
    wash.setAttribute('fill', color)
    wash.setAttribute('fill-opacity', '0.14')
    const line = document.createElementNS(SVG_NS, 'path')
    // alternating angle, so neighbours differ by texture as well as colour
    line.setAttribute('d', i % 2 === 0 ? 'M-2,2 l4,-4 M0,7 l7,-7 M5,9 l4,-4' : 'M-2,5 l4,4 M0,-2 l7,7 M5,7 l4,4')
    line.setAttribute('stroke', color)
    line.setAttribute('stroke-width', '1.4')
    pattern.appendChild(wash)
    pattern.appendChild(line)
    defs.appendChild(pattern)
  })
  svg.appendChild(defs)
}

/** The SVG Leaflet is drawing into (one per pane; the overlay pane is ours). */
function svgOfMap(map: LeafletMap): Element | null {
  const pane = map.getPane('overlayPane')
  if (pane === null || pane === undefined) return null
  const svg = pane.querySelector('svg')
  return svg === null || svg === undefined ? null : svg
}

/**
 * A GeometryCollection is a wrapper, not something drawable: flatten it (with a
 * stack, so a deeply nested export cannot blow the call stack) before drawing.
 */
function leafGeometries(geometry: GeoGeometry): GeoGeometry[] {
  const out: GeoGeometry[] = []
  const stack: GeoGeometry[] = [geometry]
  while (stack.length) {
    const current = stack.pop() as GeoGeometry
    if (current.type === 'GeometryCollection') {
      stack.push(...current.geometries)
      continue
    }
    out.push(current)
  }
  return out
}

function DrawGeometry({
  geometry,
  options,
  key,
  onClick = null,
}: {
  geometry: GeoGeometry
  options: { [key: string]: unknown }
  key: string
  onClick?: (() => void) | null
}) {
  // A clickable feature has to be interactive: a document drawn on top is not,
  // by default, so a shape never hides the pin under it. When a click is wanted,
  // only that shape is made interactive.
  const opts = onClick ? { ...options, interactive: true } : options
  const handlers = onClick ? { click: onClick } : {}
  switch (geometry.type) {
    case 'Polygon': {
      const rings = ringsOfPolygon(geometry.coordinates)
      return rings.length ? <Polygon key={key} positions={rings} pathOptions={opts} eventHandlers={handlers} /> : null
    }
    case 'MultiPolygon': {
      const rings = ringsOfMultiPolygon(geometry.coordinates)
      return rings.length ? <Polygon key={key} positions={rings} pathOptions={opts} eventHandlers={handlers} /> : null
    }
    case 'LineString': {
      const line = lineOf(geometry.coordinates)
      return line.length >= 2 ? <Polyline key={key} positions={line} pathOptions={opts} eventHandlers={handlers} /> : null
    }
    case 'MultiLineString': {
      const lines = linesOfMulti(geometry.coordinates)
      return lines.length ? <Polyline key={key} positions={lines} pathOptions={opts} eventHandlers={handlers} /> : null
    }
    case 'Point': {
      const at = pairOf(geometry.coordinates)
      return at === null ? null : <CircleMarker key={key} center={at} radius={2.5} pathOptions={opts} eventHandlers={handlers} />
    }
    case 'MultiPoint': {
      const points = (Array.isArray(geometry.coordinates) ? geometry.coordinates : [])
        .map((p, i) => ({ at: pairOf(p), i }))
        .filter((p): boolean => p.at !== null)
      return (
        <>
          {points.map((p) => (
            <CircleMarker key={`${key}-${p.i}`} center={p.at as [number, number]} radius={2.5} pathOptions={opts} eventHandlers={handlers} />
          ))}
        </>
      )
    }
    default:
      return null
  }
}

export default function GeoBasemap({ doc, hidden, palette = 'campus', fill = 'solid', role = 'base', onFeatureClick }: {
  doc: GeoDocument
  /** Layer names switched off; everything else is drawn. */
  hidden?: string[]
  /** Colour scheme id (see ./basemaps PALETTES). */
  palette?: string
  /** 'solid' colour, or 'hatch' pattern fills. */
  fill?: string
  /** 'base' draws as the map; 'overlay' draws on top of it. */
  role?: 'base' | 'overlay'
  /** When set, a drawn feature becomes clickable and hands over its properties. */
  onFeatureClick?: (properties: Record<string, unknown>) => void
}) {
  // Layer colours for the hatch <defs>: tens of entries, memoized so the
  // moveend effect re-runs only when the file or the palette changes.
  const colors = useMemo(() => {
    const scheme = paletteChoice(palette)
    return layersOf(doc, layerKeyOf(doc)).map((l, i) => layerColorOf(l.name, i, scheme))
  }, [doc, palette])

  /*
   * The whole feature→path mapping, MEMOIZED on its inputs.
   *
   * Without the memo, any unrelated state change re-runs this component and
   * rebuilds every react-leaflet component, LatLng array and Leaflet layer of a
   * 7,806-feature document from scratch — seconds of work per change. With it,
   * identical inputs hand back identical children and React skips the subtree.
   */
  const drawn = useMemo(() => {
    const key = layerKeyOf(doc)
    const layers = layersOf(doc, key)
    const scheme = paletteChoice(palette)
    const fillOfLayer = layers.map((l, i) => mapFillOf(l.name, i, scheme, fill))
    const optionsOfLayer = layers.map((_, i) => pathOptionsOf(fillOfLayer[i], role))
    const colorIndexOf = new Map<string, number>()
    layers.forEach((layer, i) => {
      colorIndexOf.set(layer.name, i)
    })
    const off = new Set(hidden)
    const visible = doc.features.filter((f) => !off.has(layerNameOf(f, key)))
    return visible.flatMap((feature, i) => {
      const layer = layerNameOf(feature, key)
      const at = colorIndexOf.get(layer) ?? 0
      const handler = onFeatureClick ? (() => onFeatureClick(feature.properties)) : null
      return leafGeometries(feature.geometry).map((leaf, j) =>
        DrawGeometry({ geometry: leaf, options: optionsOfLayer[at], key: `${layer}-${i}-${j}`, onClick: handler })
      )
    })
  }, [doc, hidden, palette, fill, role, onFeatureClick])

  const map = useMap()
  useEffect(() => {
    if (fill !== 'hatch') return
    // Child components (the paths) have already been added, so the renderer's
    // SVG exists by the time this runs. Re-arm on every pan: Leaflet may hand
    // the pane a new renderer, which would drop our <defs>.
    const draw = () => {
      const svg = svgOfMap(map)
      if (svg !== null && svg !== undefined) writeHatchDefs(svg, colors)
    }
    draw()
    map.on('moveend', draw)
    return () => { map.off('moveend', draw) }
  }, [map, fill, colors])

  return <>{drawn}</>
}
