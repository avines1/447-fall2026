/**
 * The MDE Technical Memorandum No. 9 maintenance schedules (June 1, 2018) for
 * the BMP types on campus, as data. Wording is the memo's; an item that
 * appears word-for-word in several schedules is one constant below.
 */
import type { MdeItem, MdeSchedule } from './common'

const REPAIR_TO_PLAN = 'Repair to good condition according to specifications on the approved plans.'
const CLEAR_BLOCKAGES = 'Clear out any blockages.'
const REPAIR_PIPING = 'Repair any broken or faulty piping. Clear out any blockages.'
const EROSION_FIX = 'Re-grade if concentrated flow is causing rills or gullying through the facility. Grade, vegetate, and/or armor to provide stable conveyance in accordance with approved plans.'
const DEWATER_INDICATORS = 'Noticeable odors, stained water on the filter surface or at the outlet, or the presence of algae or aquatic vegetation are indicators of anaerobic conditions and inadequate dewatering of the facility.'
const CONTACT_MDE_TREES = 'Contact MDE Sediment, Stormwater, and Dam Safety Plan Review Division regarding removal of trees larger than 4 inch diameter.'

// --- Items shared by several schedules ---------------------------------------

const DEBRIS: MdeItem = ['debris_trash', 'Debris and trash',
  'Check for trash and debris in facility including inlets, outlets, conveyance systems, and area around facility.',
  'Remove all trash and debris and dispose in an acceptable manner. Unclog all openings.']

const PLANTS: MdeItem = ['plant_health', 'Plant composition and health',
  'Compare plant composition with approved plans. Check for invasive species or weeds. Check for dead or dying vegetation.',
  'Remove invasive species and weeds. Replace dead plants in accordance with approved landscaping plan.']

const MULCH: MdeItem = ['mulch_layer', 'Mulch layer',
  'Check mulch for adequate cover, sediment accumulation, or discoloration.',
  'Replace and remove old mulch and excess sediment. Provide adequate mulch cover according to approved design.']

const BLOCKAGES: MdeItem = ['blockages', 'Blockages',
  'Check overflow inlet (riser), piping, and underdrain for blockages. Check observation wells for water level.',
  CLEAR_BLOCKAGES]

const ACCESS: MdeItem = ['maintenance_access', 'Maintenance access',
  'Check for accessibility to facility.',
  'Prevent excessive vegetative growth, erosion, and obstructions on access way.']

const FLOW_CONVEYANCE: MdeItem = ['flow_conveyance', 'Flow conveyance system',
  'Check overflow inlet, piping, and bypass for misalignments, breakage, and blockage.',
  REPAIR_PIPING]

const STRUCTURAL: MdeItem = ['structural_components', 'Structural components',
  'Check for evidence of structural deterioration, spalling, or cracking. Inlet and outlet structures as well as riprap outfalls must be in good condition.',
  REPAIR_TO_PLAN]

const OVERALL: MdeItem = ['overall_function', 'Overall function of facility',
  'Check that practice is functioning as designed.',
  REPAIR_TO_PLAN]

const CHECK_DAMS: MdeItem = ['check_dams', 'Check dams',
  'Check for evidence of flow cutting around edges of structure and evidence of erosion at the downstream toe.',
  'Re-grade and repair with topsoil, seed and matting. Provide stone at downstream toe.']

const SEDIMENT_FOREBAY: MdeItem = ['sediment', 'Sediment accumulation',
  'Check for accumulated sediment in conveyance systems and forebay. Check for accumulated sediment on the filter bed or basin surface. Check for clogged openings.',
  'When the forebay depth is less than half the approved design, remove sediment. When sediment accumulation on the filter bed or basin surface exceeds 1 inch, remove sediment. Remove sediment from clogged openings. Dispose of all sediment in an acceptable location.']

const SEDIMENT_FILTER_BED: MdeItem = ['sediment', 'Sediment accumulation',
  'Check for accumulated sediment in conveyance systems and on filter bed. Check for clogged openings.',
  'When sediment accumulates to 1 inch depth, remove sediment. Remove sediment from clogged openings. Dispose of all sediment in an acceptable location.']

const DEWATERING_48H: MdeItem = ['dewatering', 'Dewatering',
  `Check ponding level. Surface storage must dewater within 48 hours of rainfall. ${DEWATER_INDICATORS}`,
  'Remove and replace top few inches of media. Confirm adequate dewatering with follow up inspections. If the facility does not function as intended after the above action, the entire system including the underdrain may need refurbishing.']

const DEWATERING_FOREBAY: MdeItem = ['dewatering', 'Dewatering',
  `Check ponding levels. Forebay must dewater within 36 hours. Surface storage above filter bed must dewater within 72 hours of rainfall. Check observation wells for water level. ${DEWATER_INDICATORS}`,
  'Clean sediment from forebay and wash/replace drawdown device. Remove and replace top few inches of media on filter bed. Confirm adequate dewatering with follow up inspections. If the facility does not function as intended after the above action, the entire system including the underdrain may need refurbishing.']

const erosion = (where: string): MdeItem => ['erosion', 'Erosion',
  `Check ${where} for erosion, rills, gullies, and runoff channelization.`,
  EROSION_FIX]

const vegetativeCover = (blocking: string, mowing: string): MdeItem => ['vegetative_cover', 'Vegetative cover',
  `Check for channelizing, erosion, and bare spots. Check for vegetation blocking ${blocking}.`,
  `Remove or cut back vegetation around inlet and outlet structures. ${mowing} Remove grass clippings. Re-seed or re-plant in accordance with approved landscaping plans.`]

/** Vegetative cover for practices with an embankment (bioretention, pond). */
const VEGETATIVE_COVER_EMBANKMENT: MdeItem = ['vegetative_cover', 'Vegetative cover',
  'Check for channelizing, erosion, and bare spots. Check for vegetation blocking inlets and outlet. Check for woody growth on embankment.',
  `Remove or cut back vegetation around inlet and outlet structures. Mow side slopes when grass exceeds 12 inches in height. Remove grass clippings. Cut trees with 4 inch or smaller diameter flush to ground. Re-seed or re-plant bare areas in accordance with approved landscaping plans. ${CONTACT_MDE_TREES}`]

/** The annual items for practices with a riser and embankment, in memo order. */
const EMBANKMENT_ANNUAL = {
  access: ['maintenance_access', 'Maintenance access',
    'Check for accessibility to facility including riser and spillways.',
    'Remove excessive vegetative growth and obstructions. Repair access way or road to stable condition.'] as MdeItem,
  woody: ['woody_vegetation', 'Woody vegetation',
    'Check for woody vegetation on zones of concern: the embankment, within 15 feet of the toe of embankment, within a 25 foot radius of the control structure (riser or weir), and within 15 feet of principal spillway pipe.',
    `Mow down woody vegetation within zones of concern. Cut trees with 4 inch or smaller diameter flush to ground. Re-seed bare areas according to plan stabilization requirements. ${CONTACT_MDE_TREES}`] as MdeItem,
  inlets: ['inlets', 'Inlets',
    'Check for flow blockages, erosion, rills, gullies, and displaced riprap.',
    'Restore grades and re-seed or armor bare areas to provide stable conveyance in accordance with the approved plans.'] as MdeItem,
  cleanouts: ['cleanouts', 'Cleanouts / observation wells',
    'Check for misaligned, broken, or uncapped cleanouts/observation wells.',
    'Repair or replace to good working condition in accordance with the approved plans. Replace missing caps.'] as MdeItem,
  trashRack: ['trash_rack', 'Trash rack',
    'Check that trash rack is clear of blockages and in good condition.',
    'Remove any blockages. Repair or replace to good working condition in accordance with the approved plans.'] as MdeItem,
  riser: ['riser_barrel', 'Riser and barrel',
    'Check for evidence of cracks, spalling, and joint failures. Check connection between riser and barrel for water tightness. Check spillway pipe for water tight joints. Check for seepage around and along spillway pipe.',
    'Repair or replace to good working condition in accordance with the approved plans.'] as MdeItem,
  structural: ['structural_components', 'Structural components: endwalls, headwalls, weirs and abutments',
    'Check for evidence of structural deterioration, spalling, or cracking. Check for seepage. Check for missing manhole covers or inlet grates.',
    REPAIR_TO_PLAN] as MdeItem,
  outfall: ['outfall', 'Outfall',
    'Check for displaced riprap, blow outs, unstable conveyance, and erosion below the outlet.',
    'Repair and restore function in accordance with the approved plans and to achieve stable conveyance.'] as MdeItem,
  embankment: ['embankment_integrity', 'Embankment integrity',
    'Check upstream face and downstream face for soft spots and boggy areas, boils at the toe, settlements, depressions and bulges, signs of erosion, animal burrows, slope failures, and seepage. Check that ground cover is in good condition. Check for wetland type vegetation.',
    'Repair and stabilize in accordance with the approved plans. Presence of wetland vegetation on embankment may indicate seepage and structural integrity concerns. Contact MDE Sediment, Stormwater, and Dam Safety Plan Review Division before performing major pond repairs.'] as MdeItem,
  spillway: ['emergency_spillway', 'Emergency spillway channel',
    'Check for evidence of erosion, soft or wet areas, or obstructions. Check for woody vegetation. Check for displaced riprap.',
    `Remove any obstructions. Mow and cut flush trees with 4 inch or smaller diameter. Re-seed or armor bare areas to provide stable conveyance in accordance with the approved plans. ${CONTACT_MDE_TREES}`] as MdeItem,
}

// --- Schedules --------------------------------------------------------------

export const MICRO_BIORETENTION: MdeSchedule = {
  name: 'Micro-Bioretention',
  items: {
    monthly: [DEBRIS, PLANTS,
      vegetativeCover('inlet and outlet', 'Mow side slopes when grass exceeds 12 inches in height, but do not mow filter bed.'),
      MULCH],
    seasonal: [DEWATERING_48H, erosion('inlets, filter bed, outlets, and side slopes'), SEDIMENT_FILTER_BED, BLOCKAGES],
    annual: [ACCESS, FLOW_CONVEYANCE, STRUCTURAL, OVERALL],
  },
}

export const RAIN_GARDEN: MdeSchedule = {
  name: 'Rain Garden',
  items: {
    monthly: [DEBRIS, PLANTS,
      vegetativeCover('overflow device', 'Mow side slopes when grass exceeds 12 inches in height, but do not mow garden bed.'),
      MULCH],
    seasonal: [
      ['dewatering', 'Dewatering',
        'Check ponding level. Surface storage must dewater within 48 hours of rainfall. Noticeable odors, stained water on the garden surface or at the outlet, or the presence of algae or aquatic vegetation are indicators of anaerobic conditions and inadequate dewatering of the facility.',
        'Remove and replace top few inches of media. Confirm dewatering with follow up inspections. If the facility does not function as intended after the above action, the entire system may need refurbishing.'],
      erosion('inflow, garden bed, outflow, and side slopes'),
      ['sediment', 'Sediment accumulation',
        'Check for accumulated sediment in conveyance systems and on garden bed. Check for clogged openings.',
        'When sediment accumulates to 1 inch, remove sediment. Remove sediment from clogged openings. Dispose of all sediment in an acceptable location.'],
      ['blockages', 'Blockages', 'Check overflow inlet (riser) and piping for blockages.', CLEAR_BLOCKAGES],
    ],
    annual: [ACCESS, FLOW_CONVEYANCE, STRUCTURAL, OVERALL],
  },
}

export const BIORETENTION: MdeSchedule = {
  name: 'Bioretention',
  items: {
    monthly: [
      ['debris_trash', 'Debris and trash',
        'Check for trash and debris in facility including inlets, gravel diaphragm, forebay, outlets, conveyance systems, and area around facility.',
        DEBRIS[3]],
      PLANTS,
      ['vegetative_cover', 'Vegetative cover', VEGETATIVE_COVER_EMBANKMENT[2],
        `Remove or cut back vegetation around inlet and outlet structures. Mow side slopes when grass exceeds 12 inches in height, but do not mow filter bed. Remove grass clippings. Cut trees with 4 inch or smaller diameter flush to ground. Re-seed or re-plant bare areas in accordance with approved landscaping plans. ${CONTACT_MDE_TREES}`],
      MULCH,
    ],
    seasonal: [
      DEWATERING_FOREBAY,
      erosion('inlets, gravel diaphragm, forebay, filter bed, outlets, and side slopes'),
      ['sediment', 'Sediment accumulation',
        'Check for accumulated sediment in conveyance systems, gravel diaphragm, and forebay. Check for accumulated sediment on filter bed. Check for clogged openings.',
        SEDIMENT_FOREBAY[3]],
      BLOCKAGES,
    ],
    annual: [EMBANKMENT_ANNUAL.access, EMBANKMENT_ANNUAL.woody, EMBANKMENT_ANNUAL.inlets, EMBANKMENT_ANNUAL.cleanouts,
      EMBANKMENT_ANNUAL.trashRack, EMBANKMENT_ANNUAL.riser, EMBANKMENT_ANNUAL.structural, EMBANKMENT_ANNUAL.outfall,
      EMBANKMENT_ANNUAL.embankment, EMBANKMENT_ANNUAL.spillway, OVERALL],
  },
}

export const POND: MdeSchedule = {
  name: 'Pond',
  items: {
    monthly: [
      ['debris_trash', 'Debris and trash',
        'Check for trash and debris in facility including inlets, forebay, riser, weirs, outlets, conveyance systems, and area around facility.',
        DEBRIS[3]],
      ['vegetative_cover', 'Vegetative cover', VEGETATIVE_COVER_EMBANKMENT[2],
        `Remove or cut back vegetation around inlet and outlet structures. Mow side slopes and basin surface when grass exceeds 12 inches in height. Remove grass clippings. Cut trees with 4 inch or smaller diameter flush to ground. Re-seed or re-plant bare areas in accordance with approved landscaping plans. ${CONTACT_MDE_TREES}`],
    ],
    seasonal: [
      ['dewatering', 'Ponding level / dewatering',
        'Check ponding levels. The dry storage volume should dewater within 24 hours of rainfall (12 hours for Use III and IV watersheds). Check low flow device for clogging.',
        'Refurbish low flow device if clogged. Confirm adequate dewatering with follow up inspections.'],
      erosion('inlets, gravel diaphragm, forebay, filter bed, outlets, and side slopes'),
      SEDIMENT_FOREBAY,
      ['blockages', 'Blockages', 'Check overflow inlet (riser) and piping for blockages. Check observation wells for water level.', CLEAR_BLOCKAGES],
    ],
    annual: [EMBANKMENT_ANNUAL.access, EMBANKMENT_ANNUAL.woody, EMBANKMENT_ANNUAL.inlets, EMBANKMENT_ANNUAL.trashRack,
      ['pond_drain', 'Pond drain', 'Check operation. Keep drain chained and locked.', 'Repair in accordance with approved plans.'],
      EMBANKMENT_ANNUAL.riser, EMBANKMENT_ANNUAL.structural, EMBANKMENT_ANNUAL.outfall,
      EMBANKMENT_ANNUAL.embankment, EMBANKMENT_ANNUAL.spillway, OVERALL],
  },
}

export const SUBMERGED_GRAVEL_WETLAND: MdeSchedule = {
  name: 'Submerged Gravel Wetland',
  items: {
    monthly: [DEBRIS, PLANTS,
      vegetativeCover('inlets and outlet', 'Mow side slopes when grass exceeds 12 inches in height.'),
      ['pea_gravel', 'Pea gravel chimney',
        'Check pea gravel for sediment accumulation and evidence of erosion.',
        'Stabilize or replace pea gravel according to plan specifications.']],
    seasonal: [
      ['dewatering', 'Dewatering', DEWATERING_48H[2],
        'Remove and replace top six inches of pea gravel in pea gravel chimney. Confirm adequate dewatering with follow up inspections. If the facility does not function as intended after the above action, the entire system including underdrain may need refurbishing.'],
      erosion('inlets, wetland, outlets, and side slopes'),
      ['sediment', 'Sediment accumulation',
        'Check for accumulated sediment in forebay. Check for accumulated sediment in gravel chimneys and wetland area. Check for clogged openings.',
        'When sediment in forebay accumulates to 6 inches in depth, clean out sediment. When sediment in gravel chimney or wetland area accumulates to 1 inch in depth, remove sediment. Remove sediment from clogged openings. Discharge any sediment-laden water through a filter bag or other dewatering device. Dispose of all sediment in an acceptable location.'],
      BLOCKAGES,
    ],
    annual: [ACCESS, FLOW_CONVEYANCE, STRUCTURAL, OVERALL],
  },
}

export const BIO_SWALE: MdeSchedule = {
  name: 'Bio-Swale',
  items: {
    monthly: [DEBRIS, PLANTS,
      ['vegetative_cover', 'Vegetative cover',
        'Check for channelizing, erosion, and bare spots. Check for vegetation blocking inlets, weirs, and outlet.',
        'Remove or cut back vegetation around inlet, weirs, and outlet structures. Mow side slopes when grass exceeds 12 inches in height, but do not mow filter bed. Remove grass clippings. Re-seed or re-plant in accordance with approved landscaping plans.']],
    seasonal: [DEWATERING_48H, erosion('inlets, filter bed, outlets, and side slopes'), CHECK_DAMS, SEDIMENT_FILTER_BED, BLOCKAGES],
    annual: [ACCESS, FLOW_CONVEYANCE, STRUCTURAL, OVERALL],
  },
}

export const WET_SWALE: MdeSchedule = {
  name: 'Wet Swale',
  items: {
    monthly: [DEBRIS,
      ['vegetative_cover', 'Vegetative cover',
        'Check grass on side slopes. Check for channelizing, erosion, and bare spots. Check for vegetation blocking inlets, weirs, and outlet.',
        'Mow grass to maintain a height of 4 to 6 inches. Remove grass clippings. Re-seed or re-plant in accordance with approved landscaping plans. Remove or cut back vegetation around inlets, weirs, and outlet structure.']],
    seasonal: [
      erosion('inlets, channel, outlets, and side slopes'),
      ['check_dams', 'Check dams',
        'Check for evidence of flow cutting around edges of structure and evidence of erosion at the downstream toe. Check for blockages in weir.',
        'Re-grade and repair with topsoil, seed and matting. Provide stone at downstream toe. Clear out any blockages.'],
      ['sediment', 'Sediment accumulation',
        'Check for accumulated sediment in conveyance systems and in swale.',
        'Clean out sediment before depth reaches 50% of design depth. Discharge any sediment-laden water through a filter bag or other dewater device. Dispose of sediment in an acceptable location.'],
      ['blockages', 'Blockages', 'Check overflow structure, check dams, and weirs for blockages.', CLEAR_BLOCKAGES],
    ],
    annual: [ACCESS,
      ['flow_conveyance', 'Flow conveyance system',
        'Check bypass, overflow structure and check dams for misalignments, breakage, and blockage.',
        'Repair any broken or faulty elements. Clear out any blockages.'],
      STRUCTURAL, OVERALL],
  },
}

export const GRASS_SWALE: MdeSchedule = {
  name: 'Grass Swale',
  items: {
    monthly: [
      ['debris_trash', 'Debris and trash',
        'Check for trash and debris in channel including inlets, outlets, and area around facility.',
        DEBRIS[3]],
      ['grass_cover', 'Grass cover',
        'Grass in swale must be maintained at a height of 4 to 6 inches. Check for channelizing and bare spots.',
        'Mow side slopes when grass exceeds 12 inches in height. Mow channel at least bi-annually. Remove grass clippings. Re-plant with topsoil, seed, and matting.'],
    ],
    seasonal: [
      ['sediment', 'Sediment accumulation',
        'Check for accumulated sediment and clogged openings.',
        'When sediment accumulates to 2 inches in depth, remove sediment. Remove sediment from any clogged openings. Dispose of all sediment in an acceptable location.'],
      ['erosion', 'Erosion',
        'Check inflow, channel, outfall, and side slopes for evidence of erosion, rills, gullies, and runoff channelization.',
        'Re-plant with topsoil, seed, and matting. Re-grade if concentrated runoff to the facility is causing rills or gullying. Grade, vegetate, and/or armor to provide stable conveyance in accordance with approved plans.'],
    ],
    annual: [ACCESS,
      ['overall_function', 'Overall function of facility', 'Check that flow conveyance is operating as designed.', REPAIR_TO_PLAN]],
  },
}

export const SURFACE_SAND_FILTER: MdeSchedule = {
  name: 'Surface Sand Filter',
  items: {
    monthly: [
      ['debris_trash', 'Debris and trash',
        'Check for trash and debris in facility including inlets, forebay, outlets, conveyance systems, and area around facility.',
        DEBRIS[3]],
      vegetativeCover('inlets and outlet', 'Mow grass on filter and side slopes when grass exceeds 12 inches in height.'),
    ],
    seasonal: [
      ['dewatering', 'Dewatering', DEWATERING_FOREBAY[2],
        'Clean sediment from forebay and wash/replace drawdown device. Remove and replace grass/stone and top few inches of sand on filter bed. Confirm adequate dewatering with follow up inspections. If the facility does not function as intended after the above action, the entire system including the underdrain may need refurbishing.'],
      erosion('inlets, forebay, filter bed, outlets, and side slopes'),
      SEDIMENT_FOREBAY,
      BLOCKAGES,
    ],
    annual: [ACCESS, FLOW_CONVEYANCE, STRUCTURAL, OVERALL],
  },
}

export const UNDERGROUND_SAND_FILTER: MdeSchedule = {
  name: 'Underground Sand Filter',
  items: {
    monthly: [
      ['debris_trash', 'Debris and trash',
        'Check for trash and debris in facility including inlets, sedimentation chamber, outlets, conveyance systems, and area around facility.',
        DEBRIS[3]],
    ],
    seasonal: [
      ['dewatering', 'Dewatering',
        `Check ponding level. Surface storage must dewater within 72 hours of rainfall. ${DEWATER_INDICATORS}`,
        'Remove and replace top three inches of sand. Follow up inspections must confirm adequate dewatering. If the facility does not function as intended after the above action, the entire system including the underdrain may need refurbishing.'],
      ['sediment', 'Sediment accumulation',
        'Check for accumulated sediment in conveyance systems and sedimentation chamber. Check for accumulated sediment on filter bed. Check for clogged openings.',
        'When sediment depth exceeds 6 inches in sedimentation chamber, remove sediment. When sediment accumulation on filter bed exceeds 1 inch, remove sediment. Remove sediment from clogged openings. Dispose of all sediment in an acceptable location.'],
      ['blockages', 'Blockages', 'Check inlet grates, weirs, underdrain and piping for blockages.', CLEAR_BLOCKAGES],
    ],
    annual: [
      ['underdrain_overflow', 'Underdrain and overflow structures',
        'Check for misalignments, broken pipes, and blockages. Check observation well for water levels.',
        REPAIR_PIPING],
      ['flow_conveyance', 'Flow conveyance system',
        'Check piping for misalignments, breakage, and blockage. Check that bypass and flow splitters are operating as designed.',
        REPAIR_PIPING],
      ['structural_components', 'Structural components',
        'Check for evidence of structural deterioration, spalling, or cracking. Check for missing manhole covers or inlet grates. Check chambers for evidence of leakage or seepage; chambers should be holding water at normal pool elevation. Inlet and outlet structures must be in good condition.',
        REPAIR_TO_PLAN],
      OVERALL,
    ],
  },
}

export const INFILTRATION_TRENCH: MdeSchedule = {
  name: 'Infiltration Trench',
  items: {
    monthly: [
      ['debris_trash', 'Debris and trash',
        'Check for trash and debris in facility including inlets, forebay, outlets, conveyance systems, and area around facility.',
        DEBRIS[3]],
    ],
    seasonal: [
      ['dewatering', 'Dewatering',
        `Check ponding level. Surface storage must dewater within 48 hours of rainfall. Check observation wells for water level. ${DEWATER_INDICATORS}`,
        'Remove and replace top few inches of media. Confirm adequate dewatering with follow up inspections. If the facility does not function as intended after the above action, the entire system may need refurbishing.'],
      ['erosion', 'Erosion',
        'Check that sheet flow is being maintained into and out of practice. Check inlets, forebay, trench surface, outlets, and side slopes for erosion, rills, gullies, and runoff channelization.',
        EROSION_FIX],
      ['sediment', 'Sediment accumulation',
        'Check for accumulated sediment in conveyance systems and forebay. Check for accumulated sediment on trench surface. Check for clogged openings.',
        'When the forebay depth is less than half the approved design, remove sediment. When sediment accumulation on trench surface exceeds 1 inch, remove sediment. Remove sediment from clogged openings. Dispose of all sediment in an acceptable location.'],
      ['blockages', 'Blockages', 'Check overflow inlet (riser) and piping for blockages. Check observation wells for water level.', CLEAR_BLOCKAGES],
    ],
    annual: [ACCESS, FLOW_CONVEYANCE, STRUCTURAL, OVERALL],
  },
}

/**
 * Porous bituminous/pervious concrete and permeable pavers share one schedule
 * in the memo apart from replacing lost aggregate between pavers, which is
 * folded into the dewatering remedial action.
 */
export const PERMEABLE_PAVEMENT: MdeSchedule = {
  name: 'Permeable Pavement',
  note: 'MDE TM No. 9 minimum requirements. On-going: keep heavy vehicles off; use only non-toxic, organic deicers in moderation; plow with blades set one inch higher than normal; never place soil piles on the pavement; vacuum and power wash the entire surface annually.',
  items: {
    monthly: [
      ['debris_trash', 'Debris and trash',
        'Check for trash and debris on surface, in conveyance system, and in surrounding area.',
        DEBRIS[3]],
    ],
    seasonal: [
      ['sediment', 'Sediment accumulation',
        'Check for clogged openings. Check for accumulated sediment on surface.',
        'Remove sediment from any clogged openings and dispose of in an acceptable location. Sweep and vacuum to reduce sediment accumulation and ensure surface porosity. Do not use compressed air units for surface cleaning.'],
      ['dewatering', 'Dewatering',
        'Check surface for ponding. Facility must dewater within 48 hours of rainfall. Water on the surface more than 6 hours after a rainfall is an indication of inadequate dewatering of the facility.',
        'Vacuum and power wash entire surface area (power wash after vacuuming; do not use compressed air units). For pavers, replace lost aggregate between pavers. Clear drainage system. Confirm adequate dewatering with follow up inspections. If the facility does not function as intended after the above action, the entire pavement and drain system needs to be removed and replaced.'],
      ['blockages', 'Blockages', 'Check overdrain, underdrain, and distribution piping for blockages.', CLEAR_BLOCKAGES],
    ],
    annual: [
      ['flow_conveyance', 'Flow conveyance system',
        'Check overdrain, underdrain, distribution piping, and bypasses for misalignments, breakage, and blockage.',
        REPAIR_PIPING],
      ['overall_function', 'Overall function of facility',
        'Check surface for deterioration or spalling.',
        'Repair to good condition according to specifications on the approved plans. If the facility does not function as intended after the above action, the entire surface needs to be removed and replaced.'],
    ],
  },
}
