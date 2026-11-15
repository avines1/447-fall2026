import { useState } from 'react'
import BasemapSelector from './BasemapSelector'
import LayerToggles from './LayerToggles'
import type { Basemap } from '../map/basemaps'
import type { BasemapLayer } from '../../shared/basemap'

/**
 * The map's control dock: three buttons at the map's lower-left, and the panel
 * each one opens.
 *
 * Only the buttons live on the map permanently; a panel appears for as long as
 * its button is open, so the map is never ringed by controls the reader is not
 * using. The base and the overlay panels are mutually exclusive — opening one
 * closes the other — so they cannot stack over each other.
 *
 *   Basemap        opens that document's dropdown (which base is drawn) and its
 *                  layer switches.
 *   Overlay        a plain toggle: it flips the overlay document on the map on
 *                  or off. It opens no panel — the join is detected automatically
 *                  and every overlay layer is drawn.
 *   Overlay data   flips whether the overlay is read as a source of BMP truth:
 *                  off, pins come only from the master list's own coordinates;
 *                  on, a BMP with no usable coordinate is placed at its
 *                  footprint's centroid and an empty field takes the footprint's
 *                  value (see ../../shared/overlaySource).
 */

interface BaseSlot {
  id: string
  onChange: (id: string) => void
  options: Basemap[]
  /** The document's layers on screen, and the ones switched off. */
  layers: BasemapLayer[]
  hidden: string[]
  onToggle: (name: string) => void
}

interface OverlaySlot {
  /** Whether the overlay is drawn. */
  on: boolean
  /** Flip it; the button's press is the action. */
  onToggle: () => void
  layers: BasemapLayer[]
  hidden: string[]
  onToggleLayer: (name: string) => void
  /** The join column in use ('' = detected by value agreement). */
  join: string
  /** Columns the overlay can join on, offered beside the auto choice. */
  joinOptions: JoinOption[]
  /** Choose the join column ('' to go back to detecting it). */
  onSetJoin: (key: string) => void
}

interface JoinOption {
  key: string
  label: string
}

export default function MapDock({
  base = null,
  overlay = null,
  palette = 'landcover',
  fill = 'solid',
  onStyle,
  overlayDataOn = false,
  onToggleOverlayData,
}: {
  base?: BaseSlot | null
  overlay?: OverlaySlot | null
  palette?: string
  fill?: string
  onStyle: (palette: string, fill: string) => void
  /** Whether the overlay is being read as a source of BMP truth. */
  overlayDataOn?: boolean
  /** Flip that mode. */
  onToggleOverlayData?: () => void
}) {
  const [open, setOpen] = useState<'base' | 'overlay' | null>(null)
  const hasOverlay = overlay !== null && overlay !== undefined

  return (
    <>
      <div className="map-dock">
        <button
          type="button"
          className="dock-btn"
          data-open={open === 'base' ? '' : undefined}
          onClick={() => setOpen(open === 'base' ? null : 'base')}
        >
          Basemap
        </button>
        {hasOverlay ? (
          <button
            type="button"
            className="dock-btn"
            data-open={overlay?.on ? '' : undefined}
            onClick={() => {
              if (overlay === null || overlay === undefined) return
              overlay.onToggle()
            }}
          >
            Overlay
          </button>
        ) : null}
        {onToggleOverlayData !== undefined && onToggleOverlayData !== null ? (
          <button
            type="button"
            className="dock-btn"
            data-open={overlayDataOn ? '' : undefined}
            onClick={() => onToggleOverlayData?.()}
          >
            Overlay data
          </button>
        ) : null}
      </div>

      {open === 'base' && base !== null && base !== undefined ? (
        <div className="dock-popup">
          <BasemapSelector
            className="dock-select"
            ariaLabel="Basemap"
            basemapId={base.id}
            onChange={base.onChange}
            options={base.options}
          />
          {base.layers.length > 0 ? (
            <LayerToggles
              sections={[{ key: 'base', title: 'Base map layers', layers: base.layers, hidden: base.hidden }]}
              palette={palette}
              fill={fill}
              onToggle={(_, name) => base.onToggle(name)}
              onStyle={onStyle}
            />
          ) : null}
        </div>
      ) : null}

    </>
  )
}
