import { useMemo } from 'react'
import { BASEMAPS, getBasemap } from '../map/basemaps'
import type { Basemap } from '../map/basemaps'

/**
 * The basemap dropdown that sits over the map: "which basemap am I looking at".
 *
 * The options come from the tile registry (../map/basemaps) plus the site
 * option, which the subsystem appends only when it actually holds a landcover
 * document — the dropdown never offers something that cannot be drawn. The
 * chosen option's name is shown beside the select so the label and the map
 * agree.
 */

export default function BasemapSelector({
  basemapId,
  onChange,
  options = BASEMAPS,
  className = 'basemap-control',
  ariaLabel = 'Basemap',
  noneOption = null,
}: {
  basemapId: string
  onChange: (id: string) => void
  options?: Basemap[]
  /** Which visual slot this selector sits in (see ./map.css). */
  className?: string
  ariaLabel?: string
  /** Prepended when a choice means "nothing drawn". */
  noneOption?: Basemap | null
}) {
  const none = noneOption === null || noneOption === undefined ? null : noneOption
  const chosen = none !== null && basemapId === none.id
  const label = useMemo(() => {
    if (chosen) return none?.name ?? 'Nothing drawn'
    const found = options.find((b) => b.id === basemapId)
    return (found ?? getBasemap(basemapId)).name
  }, [basemapId, options, chosen, none])

  return (
    <div className={className} aria-label={ariaLabel}>
      <select
        value={basemapId}
        onChange={(e) => onChange(e.target.value)}
        className="basemap-select"
      >
        {none !== null ? (
          <option key={none.id} value={none.id}>
            {none.name}
          </option>
        ) : null}
        {options.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
      <span className="basemap-label">{label}</span>
    </div>
  )
}
