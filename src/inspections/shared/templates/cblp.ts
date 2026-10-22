/**
 * The CBLP BMP Verification Checklists (v7, Feb 2023) for the campus BMP types
 * the MDE memo has no schedule for. Each checklist component is a section:
 * "Check For" is a checklist, "Observations" a textarea, and each shaded
 * VERIFICATION cell a yes/no that fails the inspection on "No".
 */
import { VERIFICATION_SECTION } from './common'
import type { TemplateDraft } from './common'

const conforms = (id: string, label: string) =>
  ({ id, type: 'yes_no', label, required: true, failOn: ['no'] })

const observations = (id: string) =>
  ({ id, type: 'textarea', label: 'Observations' })

export const GREEN_ROOF: TemplateDraft = {
  category: 'verification',
  form_fields: {
    title: 'Vegetated Roof: Verification Inspection',
    sections: [
      {
        id: 'roof_type',
        title: 'Type',
        fields: [
          { id: 'roof_type', type: 'select', label: 'Roof type', options: ['Intensive', 'Extensive', 'Not sure'] },
          conforms('roof_functioning', 'Vegetated roof present and functioning?'),
        ],
      },
      {
        id: 'vegetation',
        title: 'Vegetation',
        fields: [
          { id: 'vegetation_issues', type: 'checklist', label: 'Check for', options: ['Bare areas', 'Dead/diseased/poor health', 'Weeds/invasives', 'Moss'] },
          { id: 'vegetation_coverage', type: 'number', label: 'Coverage', min: 0, max: 100, unit: '%' },
          observations('vegetation_observations'),
          conforms('vegetation_conforms', 'Vegetation generally conforms to plan OR vegetative cover is adequate?'),
        ],
      },
      {
        id: 'structural',
        title: 'Structural components',
        description: 'Roof drains/scuppers, rock drainage area, pavement.',
        fields: [
          {
            id: 'structural_issues',
            type: 'checklist',
            label: 'Check for',
            options: ['Obstructed, clogged drains', 'Erosion or loss of soil media', 'Suspected leaks', 'Standing water', 'Damage to flashing', 'Broken components'],
          },
          observations('structural_observations'),
          conforms('structural_intact', 'Structural components are intact and functioning properly?'),
        ],
      },
      {
        id: 'irrigation',
        title: 'Irrigation system',
        fields: [
          { id: 'irrigation_type', type: 'checklist', label: 'System', options: ['Sprinkler', 'Hose', 'Temporary', 'Permanent', 'Timers', 'Sensors', 'None'] },
          observations('irrigation_observations'),
          { id: 'irrigation_ok', type: 'yes_no', label: 'Irrigation system intact and functioning properly?', failOn: ['no'] },
        ],
      },
      VERIFICATION_SECTION,
    ],
  },
}

export const RAINWATER_HARVESTING: TemplateDraft = {
  category: 'verification',
  form_fields: {
    title: 'Rainwater Harvesting: Verification Inspection',
    sections: [
      {
        id: 'roof_area',
        title: 'Roof area / gutters',
        fields: [
          { id: 'roof_issues', type: 'checklist', label: 'Check for', options: ['Overhanging branches', 'Excessive debris'] },
          observations('roof_observations'),
          conforms('roof_conforms', 'Contributing roof area conforms to plan?'),
        ],
      },
      {
        id: 'pretreatment',
        title: 'Pre-treatment filter',
        fields: [
          { id: 'pretreatment_type', type: 'select', label: 'Filter', options: ['Vortex', 'Roof washer', 'Other', 'None'] },
          { id: 'pretreatment_issues', type: 'checklist', label: 'Check for', options: ['Flow by-passes pre-treatment', 'Needs maintenance', 'Structural problem'] },
          observations('pretreatment_observations'),
          conforms('pretreatment_ok', 'Pre-treatment present and functioning?'),
        ],
      },
      {
        id: 'tank',
        title: 'Tank / cistern',
        fields: [
          { id: 'tank_type', type: 'select', label: 'Location', options: ['Above ground', 'Underground'] },
          {
            id: 'tank_issues',
            type: 'checklist',
            label: 'Check for',
            options: ['Sediment accumulation', 'Structural problem/leaning', 'Inadequate foundation', 'Excessive algae growth', 'Missing lids, screens', 'Broken components', 'Mosquito breeding'],
          },
          observations('tank_observations'),
          conforms('tank_ok', 'Tank/cistern present, collecting water, and functioning properly?'),
        ],
      },
      {
        id: 'plumbing',
        title: 'Plumbing components',
        description: 'Pumps, backflow preventer, covers, outlets/spigots.',
        fields: [
          { id: 'plumbing_issues', type: 'checklist', label: 'Check for', options: ['Missing pieces', 'Damaged or non-functional components'] },
          observations('plumbing_observations'),
        ],
      },
      {
        id: 'overflow',
        title: 'Overflow',
        fields: [
          { id: 'overflow_type', type: 'select', label: 'Overflow to', options: ['Downstream practice', 'Vegetated area', 'None', 'Other'] },
          { id: 'overflow_issues', type: 'checklist', label: 'Check for', options: ['Erosion', 'Obstructed or clogged'] },
          observations('overflow_observations'),
          conforms('overflow_stable', 'Overflow stable?'),
        ],
      },
      {
        id: 'structural',
        title: 'Structural',
        description: 'Roof drains/scuppers.',
        fields: [
          { id: 'structural_issues', type: 'checklist', label: 'Check for', options: ['Obstructed, clogged', 'Suspect leaks', 'Broken components'] },
          observations('structural_observations'),
        ],
      },
      VERIFICATION_SECTION,
    ],
  },
}
