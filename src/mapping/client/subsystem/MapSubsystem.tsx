import { useEffect, useMemo, useState } from 'react'
import MapView from '../components/MapView'
import MapDock from '../components/MapDock'
import { BASEMAPS, DEFAULT_BASEMAP_ID, siteOption } from '../map/basemaps'
import { parseGeoDocument, layersOf, layerKeyOf, hashGeoDocument } from '../../shared/basemap'
import { uniqueBmpIds } from '../../shared/dataset'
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
 * The mount point of the mapping subsystem. It loads the BMP master list, the
 * campus landcover document and the BMP-footprint overlay, keeps what the
 * reader chose (localStorage), and puts the map and its control dock on the
 * page. The app that mounts it never reaches inside.
 *
 * onSelect fires when a pin is clicked and receives that BMP record. A
 * footprint click reaches the same seam when the overlay is being read as a
 * source of BMP truth and the footprint matches a record.
 */
export default function MapSubsystem({
  onSelect,
}: {
  onSelect?: (bmp: BMP) => void
} = {}) {
  const [bmps, setBmps] = useState<BMP[]>([])
  const [siteDoc, setSiteDoc] = useState<GeoDocument | null>(null)
  const [overlayDoc, setOverlayDoc] = useState<GeoDocument | null>(null)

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

  // The overlay is drawn on top of whichever base was chosen; the merge that
  // places a coordinate-less BMP at its footprint's centroid starts switched on,
  // because with the shipped files it only ever adds pins that the master list
  // left unpinnable.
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

  // '' means "detect the join column by value agreement"; a name means the
  // reader picked that column and wants the merge keyed on it.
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

  // Layer switches are remembered per document, keyed by the document's digest,
  // so a reloaded page keeps the layers that were set — and a document that
  // changed since then starts clean rather than hiding layers by name that no
  // longer mean the same shapes.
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

  useEffect(() => {
    fetch('/mapping/bmp_data.json')
      .then((r) => r.json())
      .then((d) => setBmps(uniqueBmpIds(d as BMP[])))
      .catch(() => {})
  }, [])

  useEffect(() => {
    fetch('/mapping/campus-landcover.geojson')
      .then((r) => r.json())
      .then((raw) => {
        const parsed = parseGeoDocument(raw)
        if (parsed.error === null) setSiteDoc(parsed.doc)
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    fetch('/mapping/bmp-overlay.geojson')
      .then((r) => r.json())
      .then((raw) => {
        const parsed = parseGeoDocument(raw)
        if (parsed.error === null) setOverlayDoc(parsed.doc)
      })
      .catch(() => {})
  }, [])

  // A document's digest is its identity: it is the key for the layer switches,
  // and two exports that differ only in whitespace or key order keep the same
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

  // Which feature column joins to which BMP field, and which columns fill which
  // fields — scored from the file rather than assumed from a column name.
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

  // The merged records the map pins. The list loaded from the file is untouched
  // either way; this is only what gets drawn.
  const displayBmps = useMemo(() => {
    if (!overlayDataOn || overlayDoc === null || effectiveJoin.joinProperty === '' || effectiveJoin.joinField === '') {
      return bmps
    }
    return applyOverlayToBmps(bmps, overlayDoc, effectiveJoin.joinProperty, effectiveJoin.joinField, overlayMapping.fields)
  }, [overlayDataOn, overlayDoc, bmps, effectiveJoin, overlayMapping])

  const overlayJoinOptions = useMemo(
    () => (overlayDoc === null ? [] : overlayPropertyNames(overlayDoc).map((name) => ({ key: name, label: name }))),
    [overlayDoc],
  )

  // A footprint that matches a record opens the same seam a pin does.
  const onOverlayFeatureClick = useMemo<(properties: Record<string, unknown>) => void>(() => {
    if (!overlayDataOn || overlayDoc === null || onSelect === undefined) return () => {}
    return (properties: Record<string, unknown>) => {
      const joinValue = propertyValue(properties, effectiveJoin.joinProperty)
      if (joinValue === '') return
      const field = effectiveJoin.joinField
      const hit = displayBmps.find((b) => String((b as unknown as Record<string, unknown>)[field] ?? '').trim() === joinValue)
      if (hit !== undefined) onSelect?.(hit)
    }
  }, [overlayDataOn, overlayDoc, bmps, displayBmps, effectiveJoin, onSelect])

  return (
    <div className="map-shell">
      <MapView
        bmps={displayBmps}
        basemapId={basemapId}
        siteDoc={siteDoc}
        hiddenLayers={hiddenLayers}
        overlayDoc={overlayOn ? overlayDoc : null}
        overlayHidden={overlayHidden}
        palette={style.palette}
        fill={style.fill}
        overlayFeatureClick={overlayDataOn ? onOverlayFeatureClick : undefined}
        onSelect={onSelect}
      />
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
