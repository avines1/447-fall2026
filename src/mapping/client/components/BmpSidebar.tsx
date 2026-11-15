import { useMemo } from 'react'
import { searchTerms } from '../../shared/search'
import type { BMP } from '../../shared/types'

/**
 * I am the BMP picker: a searchable list that floats over the map.
 *
 * I keep the list a filter rather than a scroll, so typing a keyword drops every
 * BMP that cannot be it. The search box is a real `<input>`; React hands me its
 * `change` events, so typing pushes the value up to the subsystem, which narrows
 * both the map's pins and this list from one query — no submit button, no server
 * round trip.
 *
 * I reach the matching rules through `../../shared/search` so a results table can
 * lean on the same rules later.
 */

export default function BmpSidebar({ bmps, total, query, onSetQuery, selectedId, onSelect }: {
  bmps: BMP[]
  total: number
  query: string
  onSetQuery: (value: string) => void
  selectedId: string | null
  onSelect: (b: BMP) => void
}) {
  // The subsystem already narrowed `bmps` to the search results — the map draws
  // from the same list, so a keyword hides the off-map points too. I only keep
  // the BMP in hand pinned at the top so clearing a keyword never loses it.
  const matches = useMemo(() => {
    const picked = bmps.find((b) => b.id === selectedId)
    return picked ? [picked, ...bmps.filter((b) => b.id !== selectedId)] : bmps
  }, [bmps, selectedId])

  const searching = searchTerms(query).length > 0
  const countLabel = searching ? `${matches.length} of ${total}` : `${total}`

  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <h2>
          BMPs ({countLabel})
          {searching && <span className="sidebar-matched">for “{query.trim()}”</span>}
        </h2>
        <input
          className="search-input"
          placeholder="Name, type, or number…"
          value={query}
          onChange={(e) => onSetQuery(e.target.value)}
        />
      </div>

      {matches.length === 0 ? (
        <ul className="bmp-list">
          <li className="bmp-empty">Nothing matches “{query.trim()}” — try a shorter word.</li>
        </ul>
      ) : (
        <ul className="bmp-list">
          {matches.map((b) => (
            <li
              key={b.id}
              className={`bmp-item${selectedId === b.id ? ' active' : ''}`}
              onClick={() => onSelect(b)}
            >
              <span className="bmp-item-name">{b.bmpName}</span>
              <span className="bmp-item-type">{b.facilityType}</span>
            </li>
          ))}
        </ul>
      )}
    </aside>
  )
}
