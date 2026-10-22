import type { FieldValue, FormField } from '../../shared/formFields'

/**
 * One form field, drawn by its type. Controlled: the value lives in the form,
 * and every edit goes back through onChange.
 *
 * Choice fields are drawn as large buttons rather than small radios so they
 * are easy to hit on a tablet in the field.
 */
export default function FieldInput({
  field,
  value,
  error,
  disabled = false,
  onChange,
}: {
  field: FormField
  value: FieldValue
  error?: string
  disabled?: boolean
  onChange: (value: FieldValue) => void
}) {
  const inputId = `field-${field.id}`
  const helpId = field.help ? `${inputId}-help` : undefined
  const errorId = error ? `${inputId}-error` : undefined
  const describedBy = [helpId, errorId].filter(Boolean).join(' ') || undefined
  // Choice and checklist fields are groups; the rest label one input.
  const isGroup = ['pass_fail', 'yes_no', 'checklist'].includes(field.type)

  return (
    <div className={`insp-field${error ? ' insp-field--error' : ''}`}>
      {isGroup ? (
        <span className="insp-label" id={`${inputId}-label`}>
          {field.label}{field.required && <span className="insp-required" aria-hidden> *</span>}
        </span>
      ) : (
        <label className="insp-label" htmlFor={inputId}>
          {field.label}{field.required && <span className="insp-required" aria-hidden> *</span>}
        </label>
      )}
      {field.help && <p className="insp-help" id={helpId}>{field.help}</p>}

      <Control
        field={field}
        value={value}
        inputId={inputId}
        describedBy={describedBy}
        disabled={disabled}
        onChange={onChange}
      />

      {field.type === 'pass_fail' && value === 'fail' && field.remedialAction && (
        <p className="insp-remedial"><strong>Remedial action:</strong> {field.remedialAction}</p>
      )}
      {error && <p className="insp-error" id={errorId} role="alert">{error}</p>}
    </div>
  )
}

function Control({
  field,
  value,
  inputId,
  describedBy,
  disabled,
  onChange,
}: {
  field: FormField
  value: FieldValue
  inputId: string
  describedBy?: string
  disabled: boolean
  onChange: (value: FieldValue) => void
}) {
  switch (field.type) {
    case 'pass_fail':
      return (
        <ChoiceButtons
          labelledBy={`${inputId}-label`}
          describedBy={describedBy}
          disabled={disabled}
          value={value}
          onChange={onChange}
          choices={[
            { value: 'pass', label: 'Pass', tone: 'pass' },
            { value: 'fail', label: 'Fail', tone: 'fail' },
            ...(field.allowNA ? [{ value: 'na', label: 'N/A' }] : []),
          ]}
        />
      )
    case 'yes_no':
      return (
        <ChoiceButtons
          labelledBy={`${inputId}-label`}
          describedBy={describedBy}
          disabled={disabled}
          value={value}
          onChange={onChange}
          choices={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]}
        />
      )
    case 'select':
      return (
        <select
          id={inputId}
          className="insp-input"
          aria-describedby={describedBy}
          disabled={disabled}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
        >
          <option value="">Select…</option>
          {field.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      )
    case 'checklist': {
      const ticked = Array.isArray(value) ? value : []
      return (
        <div className="insp-checklist" role="group" aria-labelledby={`${inputId}-label`} aria-describedby={describedBy}>
          {field.options.map((o) => (
            <label key={o.value} className="insp-check">
              <input
                type="checkbox"
                disabled={disabled}
                checked={ticked.includes(o.value)}
                onChange={(e) => onChange(
                  e.target.checked ? [...ticked, o.value] : ticked.filter((x) => x !== o.value),
                )}
              />
              {o.label}
            </label>
          ))}
        </div>
      )
    }
    case 'text':
      return (
        <input
          id={inputId}
          className="insp-input"
          type="text"
          aria-describedby={describedBy}
          disabled={disabled}
          placeholder={field.placeholder}
          maxLength={field.maxLength}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
        />
      )
    case 'textarea':
      return (
        <textarea
          id={inputId}
          className="insp-input insp-textarea"
          aria-describedby={describedBy}
          disabled={disabled}
          placeholder={field.placeholder}
          maxLength={field.maxLength}
          rows={4}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
        />
      )
    case 'number':
      return (
        <span className="insp-number">
          <input
            id={inputId}
            className="insp-input"
            type="number"
            inputMode="decimal"
            aria-describedby={describedBy}
            disabled={disabled}
            min={field.min}
            max={field.max}
            value={typeof value === 'number' ? value : ''}
            onChange={(e) => onChange(e.target.value === '' ? null : e.target.valueAsNumber)}
          />
          {field.unit && <span className="insp-unit">{field.unit}</span>}
        </span>
      )
    case 'date':
      return (
        <input
          id={inputId}
          className="insp-input"
          type="date"
          aria-describedby={describedBy}
          disabled={disabled}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
        />
      )
  }
}

interface Choice {
  value: string
  label: string
  tone?: 'pass' | 'fail'
}

/** A row of toggle buttons; pressing the chosen one again clears it. */
function ChoiceButtons({
  choices,
  value,
  labelledBy,
  describedBy,
  disabled,
  onChange,
}: {
  choices: Choice[]
  value: FieldValue
  labelledBy: string
  describedBy?: string
  disabled: boolean
  onChange: (value: FieldValue) => void
}) {
  return (
    <div className="insp-choices" role="group" aria-labelledby={labelledBy} aria-describedby={describedBy}>
      {choices.map((c) => {
        const chosen = value === c.value
        return (
          <button
            key={c.value}
            type="button"
            className={`insp-choice${c.tone ? ` insp-choice--${c.tone}` : ''}`}
            aria-pressed={chosen}
            disabled={disabled}
            onClick={() => onChange(chosen ? null : c.value)}
          >
            {c.label}
          </button>
        )
      })}
    </div>
  )
}
