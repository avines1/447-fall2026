/**
 * The shape of `inspection_template.form_fields`, and the functions that read
 * it.
 *
 * A template is admin-entered JSONB, so nothing about it is trusted: the
 * renderer only ever draws a FormDefinition that parseFormFields accepted.
 * A bad template is rejected as a whole, with the path of the first problem,
 * rather than drawn with fields silently missing — an inspection form that
 * quietly drops a required check is worse than one that refuses to open.
 *
 * The layout follows the MDE maintenance schedules (TM No. 9) and the CBLP
 * verification checklists: a form is a list of sections (an inspection item or
 * a checklist component), each holding fields. See ../README.md for examples.
 */

/** Every field kind the renderer knows how to draw. */
export const FIELD_TYPES = [
  'pass_fail',
  'yes_no',
  'select',
  'checklist',
  'text',
  'textarea',
  'number',
  'date',
] as const

export type FieldType = (typeof FIELD_TYPES)[number]

export interface FieldOption {
  value: string
  label: string
}

interface BaseField {
  /** Key of the answer in the submitted values; unique across the whole form. */
  id: string
  label: string
  /** What to check, shown under the label (MDE "Inspection Requirements"). */
  help?: string
  required?: boolean
}

export interface PassFailField extends BaseField {
  type: 'pass_fail'
  /** What to do on a fail (MDE "Remedial Action"); shown once Fail is picked. */
  remedialAction?: string
  /** Whether "N/A" is offered. */
  allowNA?: boolean
}

/**
 * Answers that make the inspection fail, for fields other than pass_fail —
 * e.g. "No" to "conforms to plan?". For a checklist, ticking any listed
 * option counts.
 */
interface FailOn {
  failOn?: string[]
}

export interface YesNoField extends BaseField, FailOn {
  type: 'yes_no'
}

export interface SelectField extends BaseField, FailOn {
  type: 'select'
  options: FieldOption[]
}

/** Several boxes may be ticked, e.g. CBLP "Check For" lists. */
export interface ChecklistField extends BaseField, FailOn {
  type: 'checklist'
  options: FieldOption[]
}

export interface TextField extends BaseField {
  type: 'text' | 'textarea'
  placeholder?: string
  maxLength?: number
}

export interface NumberField extends BaseField {
  type: 'number'
  min?: number
  max?: number
  /** Shown after the input, e.g. "in" or "%". */
  unit?: string
}

export interface DateField extends BaseField {
  type: 'date'
}

export type FormField =
  | PassFailField
  | YesNoField
  | SelectField
  | ChecklistField
  | TextField
  | NumberField
  | DateField

export interface FormSection {
  id: string
  title: string
  description?: string
  fields: FormField[]
}

export interface FormDefinition {
  title?: string
  sections: FormSection[]
}

/** pass_fail answers. */
export type PassFailValue = 'pass' | 'fail' | 'na'

/**
 * One answer. pass_fail → PassFailValue, yes_no → 'yes' | 'no',
 * checklist → string[], number → number, everything else → string.
 * null means unanswered.
 */
export type FieldValue = string | string[] | number | null

export type FormValues = Record<string, FieldValue>

export type ParseResult =
  | { ok: true, form: FormDefinition }
  | { ok: false, error: string }

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const isNonEmptyString = (v: unknown): v is string =>
  typeof v === 'string' && v.trim() !== ''

class FormFieldsError extends Error {}

/** Throw with the JSON path of the offending value. */
function fail(path: string, message: string): never {
  throw new FormFieldsError(`${path}: ${message}`)
}

function optionalString(raw: Record<string, unknown>, key: string, path: string): string | undefined {
  const v = raw[key]
  if (v === undefined) return undefined
  if (typeof v !== 'string') fail(`${path}.${key}`, 'must be a string')
  return v
}

function optionalNumber(raw: Record<string, unknown>, key: string, path: string): number | undefined {
  const v = raw[key]
  if (v === undefined) return undefined
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${path}.${key}`, 'must be a number')
  return v
}

function optionalBoolean(raw: Record<string, unknown>, key: string, path: string): boolean | undefined {
  const v = raw[key]
  if (v === undefined) return undefined
  if (typeof v !== 'boolean') fail(`${path}.${key}`, 'must be true or false')
  return v
}

function parseOptions(raw: unknown, path: string): FieldOption[] {
  if (!Array.isArray(raw) || raw.length === 0) fail(path, 'must be a non-empty array')
  const seen = new Set<string>()
  return raw.map((o, i) => {
    const p = `${path}[${i}]`
    // A bare string is shorthand for { value: s, label: s }.
    if (isNonEmptyString(o)) o = { value: o, label: o }
    if (!isObject(o) || !isNonEmptyString(o.value) || !isNonEmptyString(o.label)) {
      fail(p, 'must be a string or { value, label }')
    }
    if (seen.has(o.value)) fail(p, `duplicate option value "${o.value}"`)
    seen.add(o.value)
    return { value: o.value, label: o.label }
  })
}

/** failOn, checked against the answers the field can take. */
function parseFailOn(raw: Record<string, unknown>, allowed: string[], path: string): string[] | undefined {
  const v = raw.failOn
  if (v === undefined) return undefined
  if (!Array.isArray(v)) fail(`${path}.failOn`, 'must be an array of option values')
  return v.map((x, i) => {
    if (typeof x !== 'string' || !allowed.includes(x)) fail(`${path}.failOn[${i}]`, `must be one of ${allowed.join(', ')}`)
    return x
  })
}

function parseField(raw: unknown, path: string): FormField {
  if (!isObject(raw)) fail(path, 'must be an object')
  if (!isNonEmptyString(raw.id)) fail(`${path}.id`, 'must be a non-empty string')
  if (!isNonEmptyString(raw.label)) fail(`${path}.label`, 'must be a non-empty string')
  const type = raw.type
  if (typeof type !== 'string' || !(FIELD_TYPES as readonly string[]).includes(type)) {
    fail(`${path}.type`, `must be one of ${FIELD_TYPES.join(', ')}`)
  }

  const base = {
    id: raw.id,
    label: raw.label,
    help: optionalString(raw, 'help', path),
    required: optionalBoolean(raw, 'required', path),
  }

  switch (type as FieldType) {
    case 'pass_fail':
      return {
        ...base,
        type: 'pass_fail',
        remedialAction: optionalString(raw, 'remedialAction', path),
        allowNA: optionalBoolean(raw, 'allowNA', path),
      }
    case 'yes_no':
      return { ...base, type: 'yes_no', failOn: parseFailOn(raw, ['yes', 'no'], path) }
    case 'select':
    case 'checklist': {
      const options = parseOptions(raw.options, `${path}.options`)
      const failOn = parseFailOn(raw, options.map((o) => o.value), path)
      return { ...base, type: type as 'select' | 'checklist', options, failOn }
    }
    case 'text':
    case 'textarea':
      return {
        ...base,
        type: type as 'text' | 'textarea',
        placeholder: optionalString(raw, 'placeholder', path),
        maxLength: optionalNumber(raw, 'maxLength', path),
      }
    case 'number': {
      const min = optionalNumber(raw, 'min', path)
      const max = optionalNumber(raw, 'max', path)
      if (min !== undefined && max !== undefined && min > max) fail(path, 'min is greater than max')
      return { ...base, type: 'number', min, max, unit: optionalString(raw, 'unit', path) }
    }
    case 'date':
      return { ...base, type: 'date' }
  }
}

/**
 * Validate a template's form_fields and return it as a FormDefinition.
 *
 * Accepts the column's default `{}` as a form with no sections, so a template
 * that has not been filled in yet still opens (and shows that it is empty).
 */
export function parseFormFields(raw: unknown): ParseResult {
  try {
    if (!isObject(raw)) fail('form_fields', 'must be a JSON object')
    if (raw.sections === undefined) {
      return { ok: true, form: { title: optionalString(raw, 'title', 'form_fields'), sections: [] } }
    }
    if (!Array.isArray(raw.sections)) fail('form_fields.sections', 'must be an array')

    const sectionIds = new Set<string>()
    const fieldIds = new Set<string>()
    const sections = raw.sections.map((s, i): FormSection => {
      const path = `form_fields.sections[${i}]`
      if (!isObject(s)) fail(path, 'must be an object')
      if (!isNonEmptyString(s.id)) fail(`${path}.id`, 'must be a non-empty string')
      if (!isNonEmptyString(s.title)) fail(`${path}.title`, 'must be a non-empty string')
      if (sectionIds.has(s.id)) fail(`${path}.id`, `duplicate section id "${s.id}"`)
      sectionIds.add(s.id)
      if (!Array.isArray(s.fields)) fail(`${path}.fields`, 'must be an array')

      const fields = s.fields.map((f, j) => {
        const field = parseField(f, `${path}.fields[${j}]`)
        if (fieldIds.has(field.id)) fail(`${path}.fields[${j}].id`, `duplicate field id "${field.id}"`)
        fieldIds.add(field.id)
        return field
      })
      return { id: s.id, title: s.title, description: optionalString(s, 'description', path), fields }
    })

    return { ok: true, form: { title: optionalString(raw, 'title', 'form_fields'), sections } }
  } catch (e) {
    if (e instanceof FormFieldsError) return { ok: false, error: e.message }
    throw e
  }
}

/** Every field in form order. */
export function allFields(form: FormDefinition): FormField[] {
  return form.sections.flatMap((s) => s.fields)
}

/** An unanswered value for every field, overlaid with any initial values. */
export function initialFormValues(form: FormDefinition, initial: FormValues = {}): FormValues {
  const values: FormValues = {}
  for (const field of allFields(form)) {
    values[field.id] = initial[field.id] ?? (field.type === 'checklist' ? [] : null)
  }
  return values
}

const isEmpty = (v: FieldValue | undefined) =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)

/**
 * Check answers against the form. Returns field id → message for every
 * problem; an empty object means the values can be submitted. Runs on both
 * sides: the client to show errors, the server so it never trusts the client.
 */
export function validateFormValues(form: FormDefinition, values: FormValues): Record<string, string> {
  const errors: Record<string, string> = {}
  for (const field of allFields(form)) {
    const v = values[field.id]
    if (isEmpty(v)) {
      if (field.required) errors[field.id] = 'This field is required.'
      continue
    }
    switch (field.type) {
      case 'pass_fail':
        if (v !== 'pass' && v !== 'fail' && !(v === 'na' && field.allowNA)) errors[field.id] = 'Choose Pass or Fail.'
        break
      case 'yes_no':
        if (v !== 'yes' && v !== 'no') errors[field.id] = 'Choose Yes or No.'
        break
      case 'select':
        if (typeof v !== 'string' || !field.options.some((o) => o.value === v)) errors[field.id] = 'Choose one of the options.'
        break
      case 'checklist':
        if (!Array.isArray(v) || v.some((x) => !field.options.some((o) => o.value === x))) errors[field.id] = 'Unknown option ticked.'
        break
      case 'number':
        if (typeof v !== 'number' || !Number.isFinite(v)) errors[field.id] = 'Enter a number.'
        else if (field.min !== undefined && v < field.min) errors[field.id] = `Must be at least ${field.min}.`
        else if (field.max !== undefined && v > field.max) errors[field.id] = `Must be at most ${field.max}.`
        break
      case 'date':
        if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) errors[field.id] = 'Enter a date.'
        break
      case 'text':
      case 'textarea':
        if (typeof v !== 'string') errors[field.id] = 'Enter text.'
        else if (field.maxLength !== undefined && v.length > field.maxLength) errors[field.id] = `At most ${field.maxLength} characters.`
        break
    }
  }
  return errors
}

/** Whether one answer fails the inspection. */
function isFailing(field: FormField, value: FieldValue | undefined): boolean {
  if (field.type === 'pass_fail') return value === 'fail'
  if (field.type !== 'yes_no' && field.type !== 'select' && field.type !== 'checklist') return false
  const failOn = field.failOn ?? []
  if (Array.isArray(value)) return value.some((v) => failOn.includes(v))
  return typeof value === 'string' && failOn.includes(value)
}

/**
 * The fields whose answer fails the inspection: pass_fail marked Fail, or an
 * answer listed in the field's failOn. The basis of compliance_status.
 */
export function failedFields(form: FormDefinition, values: FormValues): FormField[] {
  return allFields(form).filter((f) => isFailing(f, values[f.id]))
}
