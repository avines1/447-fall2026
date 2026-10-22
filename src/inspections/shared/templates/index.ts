/**
 * The built-in inspection templates, keyed by facility type name as it is
 * spelled in bmp_data.json. Stands in for GET /api/facilities/:id/template
 * until the API and database exist; the same drafts can seed
 * inspection_template then.
 *
 * Campus types with no MDE or CBLP form (Non-Rooftop Disconnection, Impervious
 * Area Elimination, Stream Restoration, Outfall Stabilization, the volleyball
 * Recharge Facility) have no entry and show "no template yet".
 */
import { mdeTemplates } from './common'
import * as mde from './mde'
import { GREEN_ROOF, RAINWATER_HARVESTING } from './cblp'
import type { InspectionTemplate, TemplateDraft } from './common'

export { CATEGORY_LABELS } from './common'
export type { InspectionTemplate } from './common'

const DRAFTS_BY_TYPE: Record<string, TemplateDraft[]> = {
  'Micro-Bioretention': mdeTemplates(mde.MICRO_BIORETENTION),
  'Bioretention': mdeTemplates(mde.BIORETENTION),
  'Rain Garden': mdeTemplates(mde.RAIN_GARDEN),
  'Wet Pond': mdeTemplates(mde.POND),
  'Detention Pond': mdeTemplates(mde.POND),
  'Submerged Gravel Wetland': mdeTemplates(mde.SUBMERGED_GRAVEL_WETLAND),
  'Bioswale': mdeTemplates(mde.BIO_SWALE),
  'Wet Swale': mdeTemplates(mde.WET_SWALE),
  'Grass Swale': mdeTemplates(mde.GRASS_SWALE),
  'Sand Filter': mdeTemplates(mde.SURFACE_SAND_FILTER),
  'Peat/Sand Filter': mdeTemplates(mde.SURFACE_SAND_FILTER),
  'Underground Sand Filter': mdeTemplates(mde.UNDERGROUND_SAND_FILTER),
  'Sand Filter/UG Detention': mdeTemplates(mde.UNDERGROUND_SAND_FILTER),
  'Infiltration Trench': mdeTemplates(mde.INFILTRATION_TRENCH),
  'Permeable Pavement': mdeTemplates(mde.PERMEABLE_PAVEMENT),
  'Green Roof': [GREEN_ROOF],
  'Rainwater Harvesting': [RAINWATER_HARVESTING],
}

/** Give every draft a template_id and every type a type_id, in table order. */
function numbered(drafts: Record<string, TemplateDraft[]>): Record<string, InspectionTemplate[]> {
  let templateId = 0
  return Object.fromEntries(
    Object.entries(drafts).map(([name, list], i) => [
      name,
      list.map((draft) => ({ template_id: ++templateId, type_id: i + 1, ...draft })),
    ]),
  )
}

export const TEMPLATES_BY_TYPE = numbered(DRAFTS_BY_TYPE)
