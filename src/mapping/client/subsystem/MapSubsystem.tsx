import { useCallback, useEffect, useMemo, useState } from 'react'
import MapView from '../components/MapView'
import MapDock from '../components/MapDock'
import BmpSidebar from '../components/BmpSidebar'
import { BASEMAPS, DEFAULT_BASEMAP_ID, siteOption, SITE_BASEMAP_ID } from '../map/basemaps'
import { getDoc, openCache, putDoc } from '../store/offlineCache'
import type { CacheHandle } from '../store/offlineCache'
import { parseGeoDocument, layersOf, layerKeyOf, hashGeoDocument } from '../../shared/basemap'
import { uniqueBmpIds } from '../../shared/dataset'
import { filterBmps } from '../../shared/search'
import { detectOverlayMapping, detectJoinField, applyOverlayToBmps, overlayPropertyNames, propertyValue } from '../../shared/overlaySource'
import type { BMP } from '../../shared/types'
import type { Basemap } from '../map/basemaps'
import type { GeoDocument } from '../../shared/basemap'
import '../map.css'

const BASEMAP_KEY = 'umbc-bmp-basemap-v1'
const OVERLAY_KEY = 'umbc-bmp-overlay-v1'
const OVERLAY_DATA_KEY = 'umbc-bmp-overlay-data-v1'
const OVERLAY_JOIN_KEY = 'umbc-bmp-overlay-join-v1'
const STYLE_KEY = 'umbc-bmp-geo-style-v1'
const LAYERS_KEY = 'umbc-bmp-layer-choices-v1'

/**
 * I am the mount point of the mapping subsystem. I load the BMP master list, the
 * campus landcover document and the BMP-footprint overlay, keep what the reader
 * chose (localStorage), and put the map and its control dock on the page. The
 * app that mounts me never reaches inside.
 *
 * I fire onSelect when a pin is clicked and hand it that BMP record. A footprint
 * click reaches the same seam when I read the overlay as a source of BMP truth
 * and the footprint matches a record. I also call onStatus(online) once after
 * each load, so the page that mounts me can show a live/offline pill.
 */
export default function MapSubsystem({
  onSelect,
  onStatus,
}: {
  onSelect?: (bmp: BMP) => void
  onStatus?: (online: boolean) => void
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
  // tiles — that is offline mode.
  const [offline, setOffline] = useState(false)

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

      const fetchWithDeadline = async (url: string): Promise<string | null> => {
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 6000)
        try {
          const res = await fetch(url, { signal: ctrl.signal })
          return await res.text()
        } catch {
          return null
        } finally {
          clearTimeout(timer)
        }
      }

      const loadDoc = async (role: string, url: string): Promise<string | null> => {
        const text = await fetchWithDeadline(url)
        if (text !== null) {
          await putDoc(handle, role, text)
          return text
        }
        return await getDoc(handle, role)
      }

      const [bmpText, landText, ovText] = await Promise.all([
        loadDoc('bmps', '/mapping/bmp_data.json'),
        loadDoc('landcover', '/mapping/campus-landcover.geojson'),
        loadDoc('overlay', '/mapping/bmp-overlay.geojson'),
      ])

      setOffline(bmpText === null)
      // I report the outcome to whoever mounted me so the page header can show a
      // live/offline pill. The master list is my signal.
      onStatus?.(bmpText !== null)

      if (bmpText !== null) setBmps(uniqueBmpIds(JSON.parse(bmpText) as BMP[]))
      if (landText !== null) {
        const parsed = parseGeoDocument(JSON.parse(landText))
        if (parsed.error === null) setSiteDoc(parsed.doc)
      }
      if (ovText !== null) {
        const parsed = parseGeoDocument(JSON.parse(ovText))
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

  // No signal means no tiles. When the last load reached no wire, I draw the
  // cached landcover if it is on the device, else the vector basemap I build from
  // the BMP records — neither asks the network. Otherwise I keep the reader's
  // choice.
  const drawnBasemapId = useMemo(() => {
    if (offline) return siteDoc !== null ? SITE_BASEMAP_ID : 'offline'
    return basemapId
  }, [offline, basemapId, siteDoc])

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
