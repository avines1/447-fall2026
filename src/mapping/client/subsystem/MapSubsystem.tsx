import { useCallback, useEffect, useMemo, useState } from 'react'
import MapView from '../components/MapView'
import MapDock from '../components/MapDock'
import BmpSidebar from '../components/BmpSidebar'
import { BASEMAPS, DEFAULT_BASEMAP_ID, siteOption, SITE_BASEMAP_ID } from '../map/basemaps'
import { getDoc, openCache, putDoc } from '../store/offlineCache'
import type { CacheHandle } from '../store/offlineCache'
import { parseGeoDocument, layersOf, layerKeyOf, hashGeoDocument } from '../../shared/basemap'
import { uniqueBmpIds, bmpIdForBmpNumber, isUnassignedBmpNumber } from '../../shared/dataset'
import { filterBmps } from '../../shared/search'
import { detectOverlayMapping, detectJoinField, applyOverlayToBmps, overlayPropertyNames, propertyValue } from '../../shared/overlaySource'
import type { BMP } from '../../shared/types'
import type { Basemap } from '../map/basemaps'
import type { GeoDocument } from '../../shared/basemap'
import { authHeaders } from '../../../inspections/client/api'
import '../map.css'

const BASEMAP_KEY = 'umbc-bmp-basemap-v1'
const OVERLAY_KEY = 'umbc-bmp-overlay-v1'
const OVERLAY_DATA_KEY = 'umbc-bmp-overlay-data-v1'
const OVERLAY_JOIN_KEY = 'umbc-bmp-overlay-join-v1'
const STYLE_KEY = 'umbc-bmp-geo-style-v1'
const LAYERS_KEY = 'umbc-bmp-layer-choices-v1'

/** One facility row of GET /api/mapping/bmps (the DB's own field names). */
interface FacilityRow {
  bmp_number: string
  bmp_name: string
  type_name: string
  swm_tracking_number: string | null
  outfall_point: string | null
  drainage_area_code: string | null
  mde_sf_number: string | null
  latitude: number | null
  longitude: number | null
}

/**
 * Fold the database's facility rows into the map's BMP records. The names differ
 * (the DB spells them bmp_name / type_name / drainage_area_code), and a facility
 * carries only the fields we store — the rest of the BMP shape stays empty so one
 * shape travels wherever a record is passed around. The marker id is chosen so
 * facilityKey of the record returns the stored bmp_number again, which keeps the
 * map's pin joined to the inspection side's facility_id.
 */
function toBmpRecords(payload: unknown): BMP[] {
  const facilities = (payload as { facilities?: FacilityRow[] }).facilities ?? []
  return facilities.map((row): BMP => {
    const bmpNumber = String(row.bmp_number ?? '')
    const unassigned = isUnassignedBmpNumber(bmpNumber)
    return {
      id: bmpIdForBmpNumber(bmpNumber),
      bmpName: String(row.bmp_name ?? ''),
      facilityType: String(row.type_name ?? ''),
      ms4ClassType: '',
      swmTrackingNumber: String(row.swm_tracking_number ?? ''),
      mdeSFNumber: String(row.mde_sf_number ?? ''),
      ms4BMPId: unassigned ? '' : bmpNumber,
      facilityNumber: '',
      umbcPRFNumber: '',
      projectName: '',
      outfallPoint: String(row.outfall_point ?? ''),
      drainageArea: String(row.drainage_area_code ?? ''),
      drainageAreaSF: null,
      wqvOrEsdv: '',
      iPercent: null,
      rv: null,
      achievedPe: null,
      iatSF: null,
      modelType: '',
      newOrRedevelopment: '',
      esdDesignation: '',
      latitude: Number(row.latitude ?? 0),
      longitude: Number(row.longitude ?? 0),
    }
  })
}

/**
 * I am the mount point of the mapping subsystem. I load the BMP master list, the
 * campus landcover document and the BMP-footprint overlay, keep what the reader
 * chose (localStorage), and put the map and its control dock on the page. The
 * app that mounts me never reaches inside.
 *
 * I fire onSelect when a pin is clicked and hand it that BMP record. A footprint
 * click reaches the same seam when I read the overlay as a source of BMP truth
 * and the footprint matches a record. The app hands me `online` — its own live
 * connectivity reading — so I can drop to a no-tile basemap the moment signal
 * fails, rather than only at first load.
 */
export default function MapSubsystem({
  onSelect,
  online,
}: {
  onSelect?: (bmp: BMP) => void
  /** The app's live connection reading; undefined = not yet known. */
  online?: boolean
} = {}) {
  const [bmps, setBmps] = useState<BMP[]>([])
  const [siteDoc, setSiteDoc] = useState<GeoDocument | null>(null)
  const [overlayDoc, setOverlayDoc] = useState<GeoDocument | null>(null)

  // I remember the BMP the reader is looking at, however they reached it — a pin,
  // a footprint, or a sidebar row. I keep it pinned at the top of the sidebar so
  // clearing or mistyping a keyword never hides the one in hand.
  const [selectedId, setSelectedId] = useState<string | null>(null)

  // I remember whether the last load reached the wire. When it did not, I draw
  // from the copy cached on the device and fall back to a basemap that needs no
  // tiles — that is offline mode. The live `online` prop (below) also drops me to
  // a no-tile basemap once the heartbeat reports the signal has failed.
  const [loadReachedWire, setLoadReachedWire] = useState(false)

  // I hold the search box's query here (not in the sidebar) so the map's pins and
  // the sidebar's list filter from one value and can never disagree.
  const [query, setQuery] = useState('')

  const [basemapId, setBasemapId] = useState<string>(() => {
    try {
      return localStorage.getItem(BASEMAP_KEY) || DEFAULT_BASEMAP_ID
    } catch {
      return DEFAULT_BASEMAP_ID
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(BASEMAP_KEY, basemapId)
    } catch {
      /* ignore */
    }
  }, [basemapId])

  // I draw the overlay on top of whichever base was chosen. I start the merge
  // that places a coordinate-less BMP at its footprint's centroid switched on,
  // because with the shipped files it only ever adds pins the master list left
  // unpinnable.
  const [overlayOn, setOverlayOn] = useState<boolean>(() => {
    try {
      return localStorage.getItem(OVERLAY_KEY) !== 'false'
    } catch {
      return true
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(OVERLAY_KEY, overlayOn ? 'true' : 'false')
    } catch {
      /* ignore */
    }
  }, [overlayOn])

  const [overlayDataOn, setOverlayDataOn] = useState<boolean>(() => {
    try {
      return localStorage.getItem(OVERLAY_DATA_KEY) !== 'false'
    } catch {
      return true
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(OVERLAY_DATA_KEY, overlayDataOn ? 'true' : 'false')
    } catch {
      /* ignore */
    }
  }, [overlayDataOn])

  // I read '' as "detect the join column by value agreement"; a name means the
  // reader picked that column and I key the merge on it.
  const [overlayJoin, setOverlayJoin] = useState<string>(() => {
    try {
      return localStorage.getItem(OVERLAY_JOIN_KEY) || ''
    } catch {
      return ''
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(OVERLAY_JOIN_KEY, overlayJoin)
    } catch {
      /* ignore */
    }
  }, [overlayJoin])

  const [style, setStyle] = useState<{ palette: string; fill: string }>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STYLE_KEY) || '') as { palette?: string; fill?: string }
      return { palette: saved.palette || 'landcover', fill: saved.fill || 'solid' }
    } catch {
      return { palette: 'landcover', fill: 'solid' }
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(STYLE_KEY, JSON.stringify(style))
    } catch {
      /* ignore */
    }
  }, [style])

  // I remember layer switches per document, keyed by the document's digest, so a
  // reloaded page keeps the layers that were set — and a document that changed
  // since then starts clean rather than hiding layers by a name that no longer
  // means the same shapes.
  const [layers, setLayers] = useState<Record<string, string[]>>(() => {
    try {
      return JSON.parse(localStorage.getItem(LAYERS_KEY) || '{}') as Record<string, string[]>
    } catch {
      return {}
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(LAYERS_KEY, JSON.stringify(layers))
    } catch {
      /* ignore */
    }
  }, [layers])

  // I load the three documents the map needs. The server gives me the selected
  // version of each; I cache that version on the device so a reload with no signal
  // still draws. When a fetch fails (deadline or no DNS) I am offline and read
  // back the copy already on the device. The master list is my signal.
  useEffect(() => {
    const load = async () => {
      const handle: CacheHandle = await openCache()

      // The BMP master list from the API, with a conditional GET (If-None-Match on
      // the cached version hash → 304, 0 bytes when unchanged) and a device-cache
      // fallback when the wire is dead.
      const loadBmps = async (): Promise<string | null> => {
        const cached = await getDoc(handle, 'bmps')
        let version: string | null = null
        if (cached !== null) {
          try {
            version = (JSON.parse(cached) as { version?: string }).version ?? null
          } catch {
            /* a cached payload we cannot read: fetch without a condition */
          }
        }
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 6000)
        try {
          const res = await fetch('/api/mapping/bmps', {
            signal: ctrl.signal,
            headers: { ...(await authHeaders()), ...(version !== null ? { 'if-none-match': `"${version}"` } : {}) },
          })
          if (res.status === 304) return cached
          // An error reply (e.g. 401 when the sign-in expired) must not replace the cached list.
          if (!res.ok) return cached
          const text = await res.text()
          await putDoc(handle, 'bmps', text)
          return text
        } catch {
          return cached
        } finally {
          clearTimeout(timer)
        }
      }

      // The campus landcover and the BMP-footprint overlay now come from the API too,
      // not a bundled file. Same conditional-GET as the master list: a device that
      // holds a document sends If-None-Match with its content hash and gets a 304
      // (0 bytes) when unchanged; when the wire is dead the copy already cached on
      // the device is read back. The payload is { hash, doc }; the doc is stored so
      // a dead-zone reload still draws. The deadline is long — landcover is ~13 MB.
      const loadGeo = async (kind: string): Promise<string | null> => {
        const cached = await getDoc(handle, kind)
        let hash: string | null = null
        if (cached !== null) {
          try {
            hash = (JSON.parse(cached) as { hash?: string }).hash ?? null
          } catch {
            /* a cached payload we cannot read: fetch without a condition */
          }
        }
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 15000)
        try {
          const res = await fetch(`/api/geo/${kind}`, {
            signal: ctrl.signal,
            headers: { ...(await authHeaders()), ...(hash !== null ? { 'if-none-match': `"${hash}"` } : {}) },
          })
          if (res.status === 304) return cached
          // An error reply (e.g. 401 when the sign-in expired) must not replace the cached map.
          if (!res.ok) return cached
          const text = await res.text()
          await putDoc(handle, kind, text)
          return text
        } catch {
          return cached
        } finally {
          clearTimeout(timer)
        }
      }

      const [bmpText, landPayload, ovPayload] = await Promise.all([
        loadBmps(),
        loadGeo('landcover'),
        loadGeo('overlay'),
      ])

      setLoadReachedWire(bmpText !== null)

      if (bmpText !== null) setBmps(uniqueBmpIds(toBmpRecords(JSON.parse(bmpText))))
      if (landPayload !== null) {
        const parsed = parseGeoDocument((JSON.parse(landPayload) as { doc: unknown }).doc)
        if (parsed.error === null) setSiteDoc(parsed.doc)
      }
      if (ovPayload !== null) {
        const parsed = parseGeoDocument((JSON.parse(ovPayload) as { doc: unknown }).doc)
        if (parsed.error === null) setOverlayDoc(parsed.doc)
      }
    }
    void load()
  }, [])

  // I treat a document's digest as its identity — the key for its layer switches
  // — so two exports that differ only in whitespace or key order keep the same
  // settings.
  const siteHash = useMemo(() => (siteDoc === null ? '' : hashGeoDocument(siteDoc)), [siteDoc])
  const overlayHash = useMemo(() => (overlayDoc === null ? '' : hashGeoDocument(overlayDoc)), [overlayDoc])

  const hiddenOf = (hash: string) => (hash === '' ? [] : layers[hash] ?? []) as string[]
  const toggleLayer = (hash: string, name: string) => {
    if (hash === '') return
    setLayers((prev) => {
      const current = prev[hash] ?? []
      const next = current.includes(name) ? current.filter((n) => n !== name) : [...current, name]
      return { ...prev, [hash]: next }
    })
  }

  const hiddenLayers = useMemo(() => hiddenOf(siteHash), [layers, siteHash])
  const overlayHidden = useMemo(() => hiddenOf(overlayHash), [layers, overlayHash])

  const siteLayers = useMemo(
    () => (siteDoc === null ? [] : layersOf(siteDoc, layerKeyOf(siteDoc))),
    [siteDoc],
  )
  const overlayLayers = useMemo(
    () => (overlayDoc === null ? [] : layersOf(overlayDoc, layerKeyOf(overlayDoc))),
    [overlayDoc],
  )

  const options: Basemap[] = siteDoc === null ? BASEMAPS : [...BASEMAPS, siteOption(siteDoc.features.length)]

  // No signal means no tiles. I fall back to the cached landcover when I have it,
  // else the vector basemap I build from the BMP records — neither asks the
  // network. I react to the app's live `online` reading (or to my own load having
  // reached no wire) so tiles are never attempted on a dead connection.
  const drawnBasemapId = useMemo(() => {
    if (online === false || !loadReachedWire) return siteDoc !== null ? SITE_BASEMAP_ID : 'offline'
    return basemapId
  }, [online, loadReachedWire, basemapId, siteDoc])

  // I work out which feature column joins to which BMP field, and which columns
  // fill which fields — scored from the file rather than assumed from a column
  // name.
  const overlayMapping = useMemo(
    () => (
      overlayDoc === null
        ? { joinProperty: '', joinField: '', fields: {} as Record<string, string> }
        : detectOverlayMapping(overlayDoc, bmps)
    ),
    [overlayDoc, bmps],
  )
  const effectiveJoin = useMemo(() => {
    if (overlayDoc === null) return { joinProperty: '', joinField: '' }
    if (overlayJoin !== '') {
      return { joinProperty: overlayJoin, joinField: detectJoinField(overlayDoc, bmps, overlayJoin) }
    }
    return { joinProperty: overlayMapping.joinProperty, joinField: overlayMapping.joinField }
  }, [overlayDoc, overlayJoin, bmps, overlayMapping])

  // I hold the merged records the map pins. I never touch the list loaded from the
  // file either way; this is only what I draw.
  const displayBmps = useMemo(() => {
    if (!overlayDataOn || overlayDoc === null || effectiveJoin.joinProperty === '' || effectiveJoin.joinField === '') {
      return bmps
    }
    return applyOverlayToBmps(bmps, overlayDoc, effectiveJoin.joinProperty, effectiveJoin.joinField, overlayMapping.fields)
  }, [overlayDataOn, overlayDoc, bmps, effectiveJoin, overlayMapping])

  // I narrow the records to the search box's query — the map's pins and the
  // sidebar's list read from this one list. An empty query keeps every BMP.
  const searched = useMemo(() => filterBmps(displayBmps, query), [displayBmps, query])

  const overlayJoinOptions = useMemo(
    () => (overlayDoc === null ? [] : overlayPropertyNames(overlayDoc).map((name) => ({ key: name, label: name }))),
    [overlayDoc],
  )

  // I fire one seam for every way a BMP is chosen — a pin, a footprint, or a
  // sidebar row all mark it selected and hand it to the driver's onSelect. A
  // footprint that matches a record reaches the same seam.
  const selectBmp = useCallback((bmp: BMP) => {
    setSelectedId(bmp.id)
    onSelect?.(bmp)
  }, [onSelect])

  const onOverlayFeatureClick = useMemo<(properties: Record<string, unknown>) => void>(() => {
    if (!overlayDataOn || overlayDoc === null) return () => {}
    return (properties: Record<string, unknown>) => {
      const joinValue = propertyValue(properties, effectiveJoin.joinProperty)
      if (joinValue === '') return
      const field = effectiveJoin.joinField
      const hit = displayBmps.find((b) => String((b as unknown as Record<string, unknown>)[field] ?? '').trim() === joinValue)
      if (hit !== undefined) selectBmp(hit)
    }
  }, [overlayDataOn, overlayDoc, bmps, displayBmps, effectiveJoin, selectBmp])

  return (
    <div className="map-shell">
      <MapView
        bmps={searched}
        basemapId={drawnBasemapId}
        siteDoc={siteDoc}
        hiddenLayers={hiddenLayers}
        overlayDoc={overlayOn ? overlayDoc : null}
        overlayHidden={overlayHidden}
        palette={style.palette}
        fill={style.fill}
        overlayFeatureClick={overlayDataOn ? onOverlayFeatureClick : undefined}
        onSelect={selectBmp}
      />
      <BmpSidebar bmps={searched} total={displayBmps.length} query={query} onSetQuery={setQuery} selectedId={selectedId} onSelect={selectBmp} />
      <MapDock
        base={{
          id: basemapId,
          onChange: setBasemapId,
          options,
          layers: siteLayers,
          hidden: hiddenLayers,
          onToggle: (name) => toggleLayer(siteHash, name),
        }}
        overlay={
          overlayDoc === null
            ? null
            : {
                on: overlayOn,
                onToggle: () => setOverlayOn((v) => !v),
                layers: overlayLayers,
                hidden: overlayHidden,
                onToggleLayer: (name) => toggleLayer(overlayHash, name),
                join: effectiveJoin.joinProperty,
                joinOptions: overlayJoinOptions,
                onSetJoin: (key) => setOverlayJoin(key),
              }
        }
        palette={style.palette}
        fill={style.fill}
        onStyle={(palette, fill) => setStyle({ palette, fill })}
        overlayDataOn={overlayDataOn}
        onToggleOverlayData={() => setOverlayDataOn((v) => !v)}
      />
    </div>
  )
}
