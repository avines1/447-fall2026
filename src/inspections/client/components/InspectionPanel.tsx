import { useEffect, useRef, useState } from 'react'
import InspectionForm from './InspectionForm'
import InspectionHistory from './InspectionHistory'
import { DETAIL_FIELD_IDS, buildSubmission, detailDefaults, newSubmissionId, withInspectionDetails } from '../../shared/inspection'
import { allFields, parseFormFields } from '../../shared/formFields'
import type { InspectedFacility } from '../../shared/inspection'
import { CATEGORY_LABELS } from '../../shared/templates/common'
import { ApiError, submitInspection } from '../api'
import type { ApiTemplate, SavedInspection } from '../api'
import { deleteDraft, formatSavedAt, loadTemplates, saveDraft } from '../offline'
import type { Draft } from '../offline'
import '../inspection.css'

/** Where the facility's database id stands: still loading, failed, or known. */
export type FacilityLookup =
  | { status: 'loading' }
  | { status: 'error'; message: string; retry: () => void }
  /** facilityId is null when the BMP is on the map but not in the database. */
  | { status: 'ready'; facilityId: number | null }

type Templates =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  /** savedAt is set when the forms came from the device, not the server. */
  | { status: 'ready'; templates: ApiTemplate[]; savedAt: string | null }

/**
 * The inspection screen for one facility: the facility's details, read-only
 * and filled in from its record, its past inspections, then the template's form with the inspection
 * details (date, type) pre-filled in front of the checklist. When the type has
 * several templates (MDE monthly, seasonal, annual), the inspector picks one;
 * switching starts that template's form fresh.
 *
 * The templates come from the API, and the finished form is sent to POST
 * /api/inspections. If saving fails the form stays as it was, answers and all,
 * so the inspector can try again.
 *
 * Mount it with `key={facility.id}` so choosing another facility starts a
 * fresh form.
 */
export default function InspectionPanel({
  facility,
  lookup,
  inspectorName,
  onClose,
}: {
  facility: InspectedFacility
  lookup: FacilityLookup
  /** Shown for reference; the server takes the inspector from the session. */
  inspectorName?: string
  onClose: () => void
}) {
  const ref = useRef<HTMLElement>(null)
  const facilityId = lookup.status === 'ready' ? lookup.facilityId : null
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [templates, setTemplates] = useState<Templates>({ status: 'loading' })
  const [templateId, setTemplateId] = useState<number>()
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<{ title?: string; message: string; details: string[] } | null>(null)
  // A draft the server refused, reopened in the form for the inspector to fix.
  const [fixing, setFixing] = useState<Draft | null>(null)
  const [saved, setSaved] = useState<SavedInspection | null>(null)
  // Set when the inspection was kept on the device because there was no connection.
  const [draftSavedAt, setDraftSavedAt] = useState<string | null>(null)
  // One id per filled-in form: pressing Submit again after a failure resends
  // the same id, so the server saves the inspection at most once. A new form
  // (another category, or New inspection) gets a new id.
  const [submissionId, setSubmissionId] = useState(newSubmissionId)
  // Bumped after each save so the history list shows the new inspection.
  const [historyVersion, setHistoryVersion] = useState(0)

  // Bring the panel into view when it opens below the map.
  useEffect(() => {
    ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [])

  useEffect(() => {
    if (facilityId === null) return
    let current = true
    loadTemplates(facilityId).then(
      ({ value: list, savedAt }) => {
        if (!current) return
        setTemplates({ status: 'ready', templates: list, savedAt })
        setTemplateId(list[0]?.template_id)
      },
      (err: ApiError) => current && setTemplates({ status: 'error', message: err.message }),
    )
    return () => { current = false }
  }, [facilityId, loadAttempt])

  const list = templates.status === 'ready' ? templates.templates : []

  /** Reopen a refused draft in its form, with its answers and the server's reasons. */
  const fix = (draft: Draft) => {
    setSaved(null)
    setDraftSavedAt(null)
    const draftTemplate = list.find((t) => t.template_id === draft.submission.template_id)
    if (!draftTemplate) {
      setFixing(null)
      setSubmitError({ message: "This inspection's form is no longer available here, so it cannot be fixed. Discard it instead.", details: [] })
      return
    }
    const parsed = parseFormFields(withInspectionDetails(draftTemplate.form_fields))
    const label = (key: string) => {
      const id = key.replace(/^answers\./, '')
      return (parsed.ok && allFields(parsed.form).find((f) => f.id === id)?.label) || key
    }
    const refusal = draft.refusal
    setTemplateId(draftTemplate.template_id)
    // A 409 means the id was used for another inspection, so the fix needs a new one.
    setSubmissionId(refusal?.status === 409 ? newSubmissionId() : draft.submission.submission_id)
    setFixing(draft)
    setSubmitError({
      title: 'Fix this inspection, then resend it.',
      message: refusal?.message ?? '',
      details: Object.entries(refusal?.fields ?? {}).map(([key, problem]) => `${label(key)}: ${problem}`),
    })
    requestAnimationFrame(() => document.getElementById('insp-submit-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
  }
  const template = list.find((t) => t.template_id === templateId) ?? null

  const location = facility.latitude !== null && facility.longitude !== null
    ? `${facility.latitude.toFixed(5)}, ${facility.longitude.toFixed(5)}`
    : ''
  const details: [string, string][] = [
    ['MS4 BMP ID', facility.bmpNumber],
    ['SWM tracking #', facility.swmTrackingNumber],
    ['Facility type', facility.facilityType],
    ['Outfall point', facility.outfallPoint],
    ['Drainage area', facility.drainageArea],
    ['Location', location],
    ['Inspector', inspectorName ?? ''],
  ]

  const body = () => {
    if (lookup.status === 'loading') return <p className="insp-form insp-empty">Loading…</p>
    if (lookup.status === 'error') {
      return (
        <div className="insp-form insp-form--broken" role="alert">
          <p>{lookup.message}</p>
          <div className="insp-actions">
            <button type="button" className="insp-button" onClick={lookup.retry}>Try again</button>
          </div>
        </div>
      )
    }
    if (facilityId === null) {
      return <p className="insp-form insp-empty">This BMP is not in the database yet, so it cannot be inspected.</p>
    }
    if (templates.status === 'loading') return <p className="insp-form insp-empty">Loading the inspection form…</p>
    if (templates.status === 'error') {
      return (
        <div className="insp-form insp-form--broken" role="alert">
          <p>{templates.message}</p>
          <div className="insp-actions">
            <button type="button" className="insp-button" onClick={() => {
              setTemplates({ status: 'loading' })
              setLoadAttempt((n) => n + 1)
            }}>Try again</button>
          </div>
        </div>
      )
    }
    if (draftSavedAt) {
      return (
        <div className="insp-form insp-result" role="status">
          <p>
            <strong>Saved on this device</strong> on {formatSavedAt(draftSavedAt)}{' '}
            <span className="insp-status insp-status--waiting">waiting to send</span>
          </p>
          <p>There is no connection, so the inspection has not reached the server yet. It is kept on this device until it is sent.</p>
          <div className="insp-actions">
            <button type="button" className="insp-button" onClick={() => {
              setDraftSavedAt(null)
              setSubmissionId(newSubmissionId())
            }}>New inspection</button>
          </div>
        </div>
      )
    }
    if (saved) {
      return (
        <div className="insp-form insp-result" role="status">
          <p>
            <strong>Inspection #{saved.inspection_id} saved</strong> as{' '}
            <span className={`insp-status insp-status--${saved.compliance_status}`}>{saved.compliance_status}</span>.
          </p>
          {saved.failed_items.length > 0 && (
            <p>Failed items: {saved.failed_items.map((f) => f.label).join(', ')}</p>
          )}
          {saved.alert_id !== null && (
            <p>
              {saved.alert_status === 'sent'
                ? 'Work Control has been emailed about the failed items.'
                : 'Work Control could not be emailed yet. The server will keep trying, so there is nothing more to do.'}
            </p>
          )}
          <p className="insp-help">The report was stored in Box.</p>
          <div className="insp-actions">
            <button type="button" className="insp-button" onClick={() => {
              setSaved(null)
              setSubmissionId(newSubmissionId())
            }}>New inspection</button>
          </div>
        </div>
      )
    }
    if (template === null) {
      return (
        <p className="insp-form insp-empty">
          There is no inspection template for {facility.facilityType || 'this facility type'} yet.
        </p>
      )
    }
    return (
      <>
        {templates.savedAt && (
          <p className="insp-form insp-offline" role="status">
            No connection. This form was saved on this device on {formatSavedAt(templates.savedAt)}.
          </p>
        )}
        {submitError && (
          <div id="insp-submit-error" className="insp-form insp-form--broken" role="alert">
            <p><strong>{submitError.title ?? 'The inspection was not saved.'}</strong> {submitError.message}</p>
            {submitError.details.length > 0 && (
              <ul>{submitError.details.map((d) => <li key={d}>{d}</li>)}</ul>
            )}
          </div>
        )}
        <InspectionForm
          key={`${template.template_id}:${submissionId}`}
          formFields={withInspectionDetails(template.form_fields)}
          initialValues={fixing && fixing.submission.template_id === template.template_id
            ? {
              ...fixing.submission.answers,
              [DETAIL_FIELD_IDS.date]: fixing.submission.inspection_date,
              [DETAIL_FIELD_IDS.type]: fixing.submission.inspection_type,
            }
            : detailDefaults()}
          submitting={submitting}
          onCancel={onClose}
          onSubmit={async (values, form) => {
            setSubmitting(true)
            setSubmitError(null)
            const submission = buildSubmission(values, facilityId, template.template_id, submissionId)
            // The refused draft this form is fixing, replaced once the fix is sent or saved.
            const fixedId = fixing?.submission.submission_id
            try {
              setSaved(await submitInspection(submission))
              if (fixedId) await deleteDraft(fixedId)
              setFixing(null)
              setHistoryVersion((n) => n + 1)
            } catch (err) {
              // No connection: keep it on the device to send later. Any other
              // failure is shown, since sending it again would not help.
              if (err instanceof ApiError && err.status === 0 && await saveDraft(submission, template.category)) {
                if (fixedId && fixedId !== submission.submission_id) await deleteDraft(fixedId)
                setFixing(null)
                setDraftSavedAt(new Date().toISOString())
                setHistoryVersion((n) => n + 1)
                return
              }
              const { message, fields } = err as ApiError
              const label = (key: string) =>
                allFields(form).find((f) => f.id === key.replace(/^answers\./, ''))?.label ?? key
              setSubmitError({
                message,
                details: Object.entries(fields ?? {}).map(([key, problem]) => `${label(key)}: ${problem}`),
              })
            } finally {
              setSubmitting(false)
            }
          }}
        />
      </>
    )
  }

  return (
    <section ref={ref} className="insp-panel" aria-labelledby="insp-panel-title">
      <header className="insp-panel-header">
        <h2 id="insp-panel-title">{facility.bmpName || 'Unnamed BMP'}</h2>
        <button type="button" className="insp-button" onClick={onClose}>Close</button>
      </header>

      <dl className="insp-facility">
        {details.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value.trim() || '—'}</dd>
          </div>
        ))}
      </dl>

      {facilityId !== null && <InspectionHistory facilityId={facilityId} version={historyVersion} onFix={fix} />}

      {list.length > 1 && !saved && !draftSavedAt && (
        <div className="insp-categories">
          <span className="insp-label" id="insp-category-label">Inspection</span>
          <div className="insp-choices" role="group" aria-labelledby="insp-category-label">
            {list.map((t) => (
              <button
                key={t.template_id}
                type="button"
                className="insp-choice"
                aria-pressed={t.template_id === templateId}
                disabled={submitting}
                onClick={() => {
                  setTemplateId(t.template_id)
                  setSubmitError(null)
                  setFixing(null)
                  setSubmissionId(newSubmissionId())
                }}
              >
                {CATEGORY_LABELS[t.category] ?? t.category}
              </button>
            ))}
          </div>
        </div>
      )}

      {body()}
    </section>
  )
}
