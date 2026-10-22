import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import FieldInput from './FieldInput'
import { parseFormFields, initialFormValues, validateFormValues } from '../../shared/formFields'
import type { FieldValue, FormDefinition, FormValues } from '../../shared/formFields'
import '../inspection.css'

/**
 * Renders an inspection form from a template's form_fields.
 *
 * The template is validated first; a malformed one shows the parse error
 * instead of a partial form. Answers are kept here and handed to onSubmit only
 * once they pass validateFormValues — the same check the server repeats.
 *
 * initialValues pre-fills answers by field id (the facility pre-fill hooks in
 * here). Changing `formFields` to a different template should be paired with a
 * new React `key` so the answers reset.
 */
export default function InspectionForm({
  formFields,
  initialValues,
  submitting = false,
  submitLabel = 'Submit inspection',
  onSubmit,
  onCancel,
}: {
  /** The template's form_fields column, as received from the API. */
  formFields: unknown
  initialValues?: FormValues
  /** Disables the form while the submission is in flight. */
  submitting?: boolean
  submitLabel?: string
  /** Receives the validated answers and the parsed form they answer. */
  onSubmit: (values: FormValues, form: FormDefinition) => void
  onCancel?: () => void
}) {
  const parsed = useMemo(() => parseFormFields(formFields), [formFields])
  const [values, setValues] = useState<FormValues>(() =>
    parsed.ok ? initialFormValues(parsed.form, initialValues) : {},
  )
  const [errors, setErrors] = useState<Record<string, string>>({})

  if (!parsed.ok) {
    return (
      <div className="insp-form insp-form--broken" role="alert">
        <p><strong>This inspection template could not be loaded.</strong></p>
        <p>Ask an administrator to fix it. Details: <code>{parsed.error}</code></p>
      </div>
    )
  }

  const { form } = parsed

  const setValue = (id: string, value: FieldValue) => {
    setValues((prev) => ({ ...prev, [id]: value }))
    // Clear a field's error as soon as it is edited; it is re-checked on submit.
    if (errors[id]) setErrors(({ [id]: _cleared, ...rest }) => rest)
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    const found = validateFormValues(form, values)
    setErrors(found)
    const first = Object.keys(found)[0]
    if (first) {
      document.getElementById(`field-${first}`)?.focus()
      document.getElementById(`field-${first}-error`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      return
    }
    onSubmit(values, form)
  }

  const errorCount = Object.keys(errors).length

  return (
    <form className="insp-form" onSubmit={handleSubmit} noValidate>
      {form.title && <h2 className="insp-title">{form.title}</h2>}

      {form.sections.length === 0 && (
        <p className="insp-empty">This template has no fields yet.</p>
      )}

      {form.sections.map((section) => (
        <fieldset key={section.id} className="insp-section" disabled={submitting}>
          <legend className="insp-section-title">{section.title}</legend>
          {section.description && <p className="insp-help">{section.description}</p>}
          {section.fields.map((field) => (
            <FieldInput
              key={field.id}
              field={field}
              value={values[field.id] ?? null}
              error={errors[field.id]}
              disabled={submitting}
              onChange={(v) => setValue(field.id, v)}
            />
          ))}
        </fieldset>
      ))}

      {errorCount > 0 && (
        <p className="insp-error" role="alert">
          {errorCount === 1 ? '1 field needs' : `${errorCount} fields need`} attention before submitting.
        </p>
      )}

      <div className="insp-actions">
        {onCancel && (
          <button type="button" className="insp-button" onClick={onCancel} disabled={submitting}>Cancel</button>
        )}
        <button type="submit" className="insp-button insp-button--primary" disabled={submitting || form.sections.length === 0}>
          {submitting ? 'Submitting…' : submitLabel}
        </button>
      </div>
    </form>
  )
}
