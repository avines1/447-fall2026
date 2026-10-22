import { useEffect, useRef, useState } from 'react'
import InspectionForm from './InspectionForm'
import { buildSubmission, detailDefaults, withInspectionDetails } from '../../shared/inspection'
import { failedFields } from '../../shared/formFields'
import type { InspectedFacility, InspectionSubmission } from '../../shared/inspection'
import { CATEGORY_LABELS } from '../../shared/templates'
import type { InspectionTemplate } from '../../shared/templates'
import '../inspection.css'

/**
 * The inspection screen for one facility: the facility's details, read-only
 * and filled in from its record, then the template's form with the inspection
 * details (date, type) pre-filled in front of the checklist. When the type has
 * several templates (MDE monthly, seasonal, annual), the inspector picks one;
 * switching starts that template's form fresh.
 *
 * Mount it with `key={facility.id}` so choosing another facility starts a
 * fresh form. onSubmit receives the finished record; until POST
 * /api/inspections exists the caller decides what to do with it.
 */
export default function InspectionPanel({
  facility,
  templates,
  inspectorName,
  onSubmit,
  onClose,
}: {
  facility: InspectedFacility
  /** The facility type's templates, first one shown; empty when it has none yet. */
  templates: InspectionTemplate[]
  /** Shown for reference; the server takes the inspector from the session. */
  inspectorName?: string
  onSubmit: (submission: InspectionSubmission) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLElement>(null)
  const [templateId, setTemplateId] = useState(templates[0]?.template_id)
  const template = templates.find((t) => t.template_id === templateId) ?? null
  const [submitted, setSubmitted] = useState<{ submission: InspectionSubmission, failed: string[] } | null>(null)

  // Bring the panel into view when it opens below the map.
  useEffect(() => {
    ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [])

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

      {templates.length > 1 && !submitted && (
        <div className="insp-categories">
          <span className="insp-label" id="insp-category-label">Inspection</span>
          <div className="insp-choices" role="group" aria-labelledby="insp-category-label">
            {templates.map((t) => (
              <button
                key={t.template_id}
                type="button"
                className="insp-choice"
                aria-pressed={t.template_id === templateId}
                onClick={() => setTemplateId(t.template_id)}
              >
                {CATEGORY_LABELS[t.category] ?? t.category}
              </button>
            ))}
          </div>
        </div>
      )}

      {submitted ? (
        <div className="insp-form insp-result" role="status">
          <p>
            <strong>Inspection recorded</strong> as{' '}
            <span className={`insp-status insp-status--${submitted.submission.compliance_status}`}>
              {submitted.submission.compliance_status}
            </span>.
          </p>
          {submitted.failed.length > 0 && (
            <p>Failed items: {submitted.failed.join(', ')}</p>
          )}
          <p className="insp-help">Not saved to the server yet; the record was written to the browser console.</p>
          <div className="insp-actions">
            <button type="button" className="insp-button" onClick={() => setSubmitted(null)}>New inspection</button>
          </div>
        </div>
      ) : template === null ? (
        <p className="insp-form insp-empty">
          There is no inspection template for {facility.facilityType || 'this facility type'} yet.
        </p>
      ) : (
        <InspectionForm
          key={template.template_id}
          formFields={withInspectionDetails(template.form_fields)}
          initialValues={detailDefaults()}
          onCancel={onClose}
          onSubmit={(values, form) => {
            const submission = buildSubmission(form, values, facility, template.template_id)
            const failed = failedFields(form, values).map((f) => f.label)
            onSubmit(submission)
            setSubmitted({ submission, failed })
          }}
        />
      )}
    </section>
  )
}
