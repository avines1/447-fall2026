/**
 * The BMP record, as the map reads it.
 *
 * The shape is name-compatible with `public/mapping/bmp_data.json`, so the
 * parsed file casts straight into it. The map reads six fields — id, latitude,
 * longitude, bmpName, facilityType, swmTrackingNumber — and keys them by name:
 * a rename in the data file silently drops pins and empties the popups, so the
 * names are the contract and the field count is not. The rest are carried so
 * one shape travels wherever a record is passed around.
 *
 * `documents` is not part of this shape.
 */
export interface BMP {
  id: string
  bmpName: string
  facilityType: string
  ms4ClassType: string
  swmTrackingNumber: string
  mdeSFNumber: string
  ms4BMPId: string
  facilityNumber: string
  umbcPRFNumber: string
  projectName: string
  outfallPoint: string
  drainageArea: string
  drainageAreaSF: number | null
  wqvOrEsdv: string
  iPercent: number | null
  rv: number | null
  achievedPe: number | null
  iatSF: number | null
  modelType: string
  newOrRedevelopment: string
  esdDesignation: string
  latitude: number
  longitude: number
}
