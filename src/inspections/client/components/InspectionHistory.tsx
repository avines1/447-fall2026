import { useEffect, useState } from 'react'
import { INSPECTION_TYPES } from '../../shared/inspection'
import { CATEGORY_LABELS } from '../../shared/templates/common'
import { fetchInspectionHistory } from '../api'
import type { ApiError, PastInspection } from '../api'
import '../inspection.css'

type History =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; inspections: PastInspection[] }

/** "2026-11-03" → "Nov 3, 2026", read as a calendar date so no time zone shifts it. */
function formatDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

const typeLabel = (value: string) => INSPECTION_TYPES.find((t) => t.value === value)?.label ?? value

/**
 * A facility's past inspections, newest first, each with its date, category,
 * type, inspector and result. Changing `version` reloads the list, so the
 * panel can show an inspection it has just saved.
 */
export default function InspectionHistory({ facilityId, version }: { facilityId: number; version: number }) {
  const [attempt, setAttempt] = useState(0)
  const [history, setHistory] = useState<History>({ status: 'loading' })

  useEffect(() => {
    let current = true
    fetchInspectionHistory(facilityId).then(
      (inspections) => current && setHistory({ status: 'ready', inspections }),
      (err: ApiError) => current && setHistory({ status: 'error', message: err.message }),
    )
    return () => { current = false }
  }, [facilityId, version, attempt])

  return (
    <section className="insp-form insp-history" aria-labelledby="insp-history-title">
      <span id="insp-history-title" className="insp-section-title">Past inspections</span>
      {history.status === 'loading' && <p className="insp-empty">Loading past inspections…</p>}
      {history.status === 'error' && (
        <div role="alert">
          <p>{history.message}</p>
          <button type="button" className="insp-button" onClick={() => {
            setHistory({ status: 'loading' })
            setAttempt((n) => n + 1)
          }}>Try again</button>
        </div>
      )}
      {history.status === 'ready' && history.inspections.length === 0 && (
        <p className="insp-empty">No inspections have been recorded for this BMP yet.</p>
      )}
      {history.status === 'ready' && history.inspections.length > 0 && (
        <ol className="insp-history-list">
          {history.inspections.map((i) => (
            <li key={i.inspection_id} className="insp-history-item">
              <span className="insp-history-date">{formatDate(i.inspection_date)}</span>
              <span className="insp-history-meta">
                {CATEGORY_LABELS[i.category] ?? i.category} · {typeLabel(i.inspection_type)} · {i.inspector_name}
              </span>
              <span className={`insp-status insp-status--${i.compliance_status}`}>{i.compliance_status}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
