import { Polygon, Polyline } from 'react-leaflet'
import type { Basemap, BasemapFeature } from '../../shared/basemap'

/**
 * The offline vector basemap, drawn.
 *
 * Tiles need a network; this does not. The features come from ../../shared/basemap,
 * which derives them from the BMP records themselves — the outfalls' convex hull,
 * the bounding box, and a coordinate graticule. On paper that is what a site map
 * is: a boundary, a grid you can read distances off, and the points of interest.
 */

/** GeoJSON stores [lon, lat]; Leaflet wants [lat, lon]. */
function ringOf(coordinates: unknown): [number, number][] {
  if (!Array.isArray(coordinates)) return []
  const first = coordinates[0]
  if (Array.isArray(first)) {
    const ring = first as unknown[]
    return ring.map((pair) => pairOf(pair)).filter((p): boolean => p !== null) as [number, number][]
  }
  return coordinates.map((pair) => pairOf(pair)).filter((p): boolean => p !== null) as [number, number][]
}

/** GeoJSON stores [lon, lat]; Leaflet wants [lat, lon]. */
export function pairOf(pair: unknown): [number, number] | null {
  if (!Array.isArray(pair) || pair.length < 2) return null
  const lon = Number(pair[0])
  const lat = Number(pair[1])
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null
  return [lat, lon]
}

/** A single ring (Polygon in our shared shape stores one ring). */
function ringsOf(feature: BasemapFeature): [number, number][][] {
  const raw = feature.coordinates
  if (!Array.isArray(raw)) return []
  const first = raw[0]
  if (Array.isArray(first)) {
    const rings = (raw as unknown[]).map((ring) => ringOf(ring))
    return rings.filter((ring) => ring.length >= 2)
  }
  const ring = ringOf(raw)
  return ring.length >= 2 ? [ring] : []
}

export function OfflineBasemap({ basemap }: { basemap: Basemap }) {
  const features = basemap.features

  return (
    <>
      {features
        .filter((f) => f.geometryType === 'Polygon')
        .map((f, i) => (
          <Polygon
            key={`hull-${i}`}
            positions={ringsOf(f)}
            pathOptions={{ color: '#4b6cb7', weight: 1, fillOpacity: 0.04, dashArray: '4 4' }}
          />
        ))}
      {features
        .filter((f) => f.geometryType === 'LineString')
        .map((f, i) => (
          <Polyline
            key={`grid-${i}`}
            positions={ringOf(f)}
            pathOptions={{ color: '#8a8a8a', weight: 0.6, opacity: 0.5 }}
          />
        ))}
    </>
  )
}

/** The basemap id that asks for the vector draw. */
export const OFFLINE_BASEMAP_ID = 'offline'
