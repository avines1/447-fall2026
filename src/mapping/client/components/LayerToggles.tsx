import { useMemo } from 'react'
import { PALETTES, paletteChoice, swatchBackgroundOf, OVERLAY_COLOR } from '../map/basemaps'
import type { BasemapLayer } from '../../shared/basemap'

/**
 * The layer menu.
 *
 * It exists only while a GeoJSON document is being drawn, because the switches
 * mean nothing for a tile provider: a tile layer is one flat picture, a
 * document read from a file is a set of named layers you can read individually.
 * There can be TWO documents on the map at once — the base the map is drawn
 * from and the overlay drawn on top — so the menu takes a list of sections and
 * each gets its own heading.
 *
 * Each row shows the layer's colour and texture as the map paints it, how many
 * features it holds, and a button that switches it. The colour scheme and the
 * fill style live here too, because they decide what every row means; the state
 * itself lives in the subsystem, so a choice survives a reload.
 *
 * The overlay's rows all carry the same swatch: a document drawn on top is one
 * bright colour, not a colour per layer (see ../map/basemaps OVERLAY_COLOR).
 */

export interface LayerSection {
  /** 'base' or 'overlay' — how a toggle routes back to the subsystem's state. */
  key: string
  title: string
  layers: BasemapLayer[]
  hidden: string[]
}

export default function LayerToggles({ sections, palette = 'landcover', fill = 'solid', onToggle, onStyle }: {
  sections: LayerSection[]
  /** Colour scheme id (see ../map/basemaps PALETTES). */
  palette?: string
  /** 'solid' colour or 'hatch' pattern fill. */
  fill?: string
  onToggle: (section: string, name: string) => void
  onStyle: (palette: string, fill: string) => void
}) {
  const scheme = useMemo(() => paletteChoice(palette), [palette])
  const total = sections.reduce((sum, s) => sum + s.layers.length, 0)

  return (
    <div className="layer-control" aria-label="Layers drawn">
      <div className="layer-head">
        <h2>Layers drawn</h2>
        <span className="layer-summary">
          {total} layers, {sections.reduce((sum, s) => sum + s.layers.reduce((n, l) => n + l.count, 0), 0)} features
        </span>
      </div>

      <div className="layer-style">
        <span className="layer-style-label">Colours</span>
        {PALETTES.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`layer-style-toggle${p.id === palette ? ' active' : ''}`}
            onClick={() => onStyle(p.id, fill)}
            aria-label={`Use the ${p.name} colours`}
          >
            {p.name}
          </button>
        ))}
        <span className="layer-style-label">Fill</span>
        {(['solid', 'hatch'] as string[]).map((f) => (
          <button
            key={f}
            type="button"
            className={`layer-style-toggle${f === fill ? ' active' : ''}`}
            onClick={() => onStyle(palette, f)}
            aria-label={`Fill layers ${f === 'hatch' ? 'with a texture' : 'solid'}`}
          >
            {f}
          </button>
        ))}
      </div>

      {sections.map((section) => (
        <div key={section.key} className="layer-section">
          <h3 className="layer-section-title">{section.title}</h3>
          <ul className="layer-list">
            {section.layers.map((layer, i) => {
              const switched = section.hidden.includes(layer.name)
              return (
                <li key={layer.name} className={`layer-item${switched ? ' off' : ''}`}>
                  <span
                    className="layer-swatch"
                    style={{
                      background:
                        section.key === 'overlay'
                          ? OVERLAY_COLOR
                          : swatchBackgroundOf(layer.name, i, scheme, fill),
                    }}
                  />
                  <span className="layer-name">{layer.name}</span>
                  <span className="layer-count">{layer.count}</span>
                  <button
                    type="button"
                    className="layer-toggle"
                    onClick={() => onToggle(section.key, layer.name)}
                    aria-label={`${switched ? 'Show' : 'Hide'} ${layer.name} in ${section.title}`}
                  >
                    {switched ? 'show' : 'hide'}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </div>
  )
}
