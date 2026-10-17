import { useMemo } from 'react'
import 'leaflet/dist/leaflet.css'
import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet'
import { OfflineBasemap } from '../map/vectorBasemap'
import GeoBasemap from '../map/GeoBasemap'
import { buildVectorBasemap } from '../../shared/basemap'
import { getBasemap, DEFAULT_BASEMAP_ID, SITE_BASEMAP_ID } from '../map/basemaps'
import { Icon } from 'leaflet'
import type { BMP } from '../../shared/types'
import type { GeoDocument } from '../../shared/basemap'
const UMBC = [39.25597, -76.7121] as [number, number]

function pinIcon() {
  const svg =
    "<svg xmlns='http://www.w3.org/2000/svg' width='26' height='26' viewBox='0 0 24 24'><path fill='#fdb515' stroke='#000' stroke-width='1.5' d='M12 0C7.03 0 3 4.03 3 9c0 6.75 9 15 9 15s9-8.25 9-15c0-4.97-4.03-9-9-9z'/><circle fill='#fff' cx='12' cy='9' r='3.2'/></svg>"
  return new Icon({
    iconUrl: 'data:image/svg+xml,' + encodeURIComponent(svg),
    iconSize: [26, 26],
    iconAnchor: [13, 26],
    popupAnchor: [0, -26],
  })
}

/**
 * The map. One basemap is drawn — a tile provider, the campus landcover
 * document layer by layer, or the vector basemap built from the BMP records —
 * and one marker per BMP that carries coordinates. A second document (the
 * BMP-database footprints) can be drawn over whichever base was chosen.
 */
export default function MapView({
  bmps,
  basemapId = DEFAULT_BASEMAP_ID,
  siteDoc = null,
  hiddenLayers = [],
  overlayDoc = null,
  overlayHidden = [],
  palette = 'landcover',
  fill = 'solid',
  overlayFeatureClick,
  onSelect,
}: {
  /** The records to pin — already the merged view when the overlay is in force. */
  bmps: BMP[]
  basemapId?: string
  /** The landcover document, when the site basemap is the one drawn. */
  siteDoc?: GeoDocument | null
  /** Layer names of that document switched off. */
  hiddenLayers?: string[]
  /** The BMP-footprint document, when the overlay is drawn. */
  overlayDoc?: GeoDocument | null
  /** Layer names of the overlay switched off. */
  overlayHidden?: string[]
  /** Colour scheme and fill style, shared by both documents and the layer menu. */
  palette?: string
  fill?: string
  /** When set, a footprint becomes clickable and reports the BMP it matches. */
  overlayFeatureClick?: (properties: Record<string, unknown>) => void
  onSelect?: (b: BMP) => void
}) {
  const icon = useMemo(() => pinIcon(), [])
  const basemap = useMemo(() => getBasemap(basemapId), [basemapId])
  const site = basemapId === SITE_BASEMAP_ID
  const offline = !site && (basemapId === 'offline' || !basemap.url)
  const vector = useMemo(() => (offline ? buildVectorBasemap(bmps, 'static') : null), [bmps, offline])

  // Pins only where a real coordinate exists (18 of the 135 records have none).
  const pinned = bmps.filter((b) => Number.isFinite(b.latitude) && Number.isFinite(b.longitude) && b.latitude !== 0 && b.longitude !== 0)

  return (
    <MapContainer
      center={UMBC}
      zoom={15}
      // A map without a finite maximum zoom breaks the marker plugins, and only
      // a TileLayer supplies one by default. With the vector or landcover
      // basemaps there is no tile layer, so the map states the limit itself.
      maxZoom={19}
      scrollWheelZoom={true}
      doubleClickZoom={true}
      className="bmp-map"
    >
      {site && siteDoc !== null ? (
        <GeoBasemap doc={siteDoc} hidden={hiddenLayers} palette={palette} fill={fill} role="base" />
      ) : null}
      {site || offline ? null : <TileLayer attribution={basemap.attribution} url={basemap.url} />}
      {offline && vector !== null ? <OfflineBasemap basemap={vector} /> : null}
      {/* Last, so it sits above whichever base was chosen. Not interactive:
          a click on a footprint still reaches the pin underneath it. */}
      {overlayDoc !== null ? (
        <GeoBasemap doc={overlayDoc} hidden={overlayHidden} palette={palette} fill={fill} role="overlay" onFeatureClick={overlayFeatureClick} />
      ) : null}
      {pinned.map((b) => (
        <Marker key={b.id} position={[b.latitude, b.longitude]} icon={icon} eventHandlers={{ click: () => onSelect?.(b) }}>
          <Popup>
            <strong>{b.bmpName}</strong><br />
            {b.facilityType}<br />
            {b.swmTrackingNumber}
          </Popup>
        </Marker>
      ))}
    </MapContainer>
  )
}
