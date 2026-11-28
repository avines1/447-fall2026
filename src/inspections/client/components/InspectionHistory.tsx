import { useEffect, useState } from 'react'
import { INSPECTION_TYPES } from '../../shared/inspection'
import { CATEGORY_LABELS } from '../../shared/templates/common'
import { fetchInspectionHistory, fetchInspectionReport } from '../api'
import { deleteDraft, formatSavedAt, listDrafts, onDraftsChanged } from '../offline'
import type { Draft } from '../offline'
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
 * Open an inspection's stored report in a new tab. The tab is opened before the
 * download starts, while the browser still counts it as the user's click, so a
 * pop-up blocker allows it; the PDF is fetched here rather than linked so the
 * request can carry the user's sign-in.
 */
async function openReport(inspectionId: number): Promise<void> {
  const tab = window.open('', '_blank')
  if (!tab) throw new Error('The browser blocked the new tab. Allow pop-ups for this site and try again.')
  tab.document.title = 'Loading report…'
  try {
    const url = URL.createObjectURL(await fetchInspectionReport(inspectionId))
    tab.location.href = url
    // The tab has its own copy once it loads; free ours after that.
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  } catch (err) {
    tab.close()
    throw err
  }
}

/**
 * A facility's past inspections, newest first, each with its date, category,
 * type, inspector and result. Tapping one with a stored report opens its PDF
 * in a new tab. Changing `version` reloads the list, so the panel can show an
 * inspection it has just saved.
 *
 * Inspections saved on the device come first. One the server refused shows
 * why, with Fix and resend (handed to the panel, which owns the form) and
 * Discard.
 */
export default function InspectionHistory({ facilityId, version, onFix }: {
  facilityId: number
  version: number
  onFix: (draft: Draft) => void
}) {
  const [attempt, setAttempt] = useState(0)
  const [history, setHistory] = useState<History>({ status: 'loading' })
  // This BMP's inspections saved on the device and not yet sent. Read from the
  // device, so they show even when the server's list cannot load.
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [opening, setOpening] = useState<number | null>(null)
  const [openError, setOpenError] = useState<string | null>(null)

  const open = async (inspectionId: number) => {
    setOpening(inspectionId)
    setOpenError(null)
    try {
      await openReport(inspectionId)
    } catch (err) {
      setOpenError(`The report could not be opened. ${(err as Error).message}`)
    } finally {
      setOpening(null)
    }
  }

  useEffect(() => {
    let current = true
    fetchInspectionHistory(facilityId).then(
      (inspections) => current && setHistory({ status: 'ready', inspections }),
      (err: ApiError) => current && setHistory({ status: 'error', message: err.message }),
    )
    listDrafts(facilityId).then((list) => current && setDrafts(list))
    // A draft sent in the background becomes a saved inspection: show it.
    const unsubscribe = onDraftsChanged(() => setAttempt((n) => n + 1))
    return () => {
      current = false
      unsubscribe()
    }
  }, [facilityId, version, attempt])

  return (
    <section className="insp-form insp-history" aria-labelledby="insp-history-title">
      <span id="insp-history-title" className="insp-section-title">Past inspections</span>
      {drafts.length > 0 && (
        <ol className="insp-history-list" aria-label="Waiting to send">
          {drafts.map((d) => (
            <li key={d.submission.submission_id}>
              <div className={`insp-history-item insp-history-item--${d.refusal ? 'refused' : 'waiting'}`}>
                <span className="insp-history-date">{formatDate(d.submission.inspection_date)}</span>
                <span className="insp-history-meta">
                  {CATEGORY_LABELS[d.category] ?? d.category} · {typeLabel(d.submission.inspection_type)} · saved on this device {formatSavedAt(d.savedAt)}
                </span>
                {d.refusal
                  ? <span className="insp-status insp-status--refused">not accepted</span>
                  : <span className="insp-status insp-status--waiting">waiting to send</span>}
                {d.refusal && (
                  <div className="insp-history-refusal">
                    <p>{d.refusal.message}</p>
                    <div className="insp-history-refusal-actions">
                      <button type="button" className="insp-button" onClick={() => onFix(d)}>Fix and resend</button>
                      <button type="button" className="insp-button" onClick={() => {
                        if (window.confirm('Discard this inspection? Its answers will be deleted from this device.')) {
                          void deleteDraft(d.submission.submission_id)
                        }
                      }}>Discard</button>
                    </div>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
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
      {history.status === 'ready' && history.inspections.length === 0 && drafts.length === 0 && (
        <p className="insp-empty">No inspections have been recorded for this BMP yet.</p>
      )}
      {history.status === 'ready' && history.inspections.length > 0 && (
        <ol className="insp-history-list">
          {history.inspections.map((i) => {
            const date = formatDate(i.inspection_date)
            const row = (
              <>
                <span className="insp-history-date">{date}</span>
                <span className="insp-history-meta">
                  {CATEGORY_LABELS[i.category] ?? i.category} · {typeLabel(i.inspection_type)} · {i.inspector_name}
                </span>
                <span className={`insp-status insp-status--${i.compliance_status}`}>{i.compliance_status}</span>
              </>
            )
            return (
              <li key={i.inspection_id}>
                {i.has_report ? (
                  <button
                    type="button"
                    className="insp-history-item insp-history-open"
                    aria-label={`Open the report for the ${date} inspection`}
                    disabled={opening !== null}
                    onClick={() => open(i.inspection_id)}
                  >
                    {row}
                    <span className="insp-history-action">{opening === i.inspection_id ? 'Opening…' : 'View PDF'}</span>
                  </button>
                ) : (
                  <div className="insp-history-item">
                    {row}
                    <span className="insp-history-action insp-history-action--none">No report stored</span>
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      )}
      {openError && <p className="insp-error" role="alert">{openError}</p>}
    </section>
  )
}
