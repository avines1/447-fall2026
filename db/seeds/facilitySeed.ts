import { facilityKey, uniqueBmpIds } from "../../src/mapping/shared/dataset";
import type { BMP } from "../../src/mapping/shared/types";

/** One row for the facility table, plus the name of its facility type. */
export interface FacilitySeedRow {
  type_name: string;
  bmp_number: string;
  bmp_name: string;
  outfall_point: string | null;
  drainage_area_code: string | null;
  swm_tracking_number: string | null;
  mde_sf_number: string | null;
  latitude: number | null;
  longitude: number | null;
}

/** The campus list spells this one type three ways. */
const TYPE_NAMES: Record<string, string> = {
  "NonRooftop Disconnection": "Non-Rooftop Disconnection",
  "Non-Rooftop Disconnect": "Non-Rooftop Disconnection",
};

const text = (v: string): string | null => {
  const trimmed = v.trim();
  return trimmed === "" || trimmed === "N/A" ? null : trimmed;
};

// A missing coordinate arrives as 0 or NaN; neither is a place.
const coordinate = (v: number, limit: number): number | null =>
  Number.isFinite(v) && v !== 0 && Math.abs(v) <= limit ? v : null;

/**
 * Turn the map's BMP list into facility rows. Ids are derived before anything
 * is dropped, so a row keeps the id the map gives it. A record with no name or
 * type cannot be stored; it is returned in `skipped`, described by whatever it
 * does have.
 */
export function facilitySeedRows(records: BMP[]): { rows: FacilitySeedRow[]; skipped: string[] } {
  const rows: FacilitySeedRow[] = [];
  const skipped: string[] = [];
  for (const bmp of uniqueBmpIds(records)) {
    const name = bmp.bmpName.trim();
    const type = bmp.facilityType.trim();
    if (!name || !type) {
      skipped.push(bmp.id);
      continue;
    }
    rows.push({
      type_name: TYPE_NAMES[type] ?? type,
      bmp_number: facilityKey(bmp),
      bmp_name: name,
      outfall_point: text(bmp.outfallPoint),
      drainage_area_code: text(bmp.drainageArea),
      swm_tracking_number: text(bmp.swmTrackingNumber),
      mde_sf_number: text(bmp.mdeSFNumber),
      latitude: coordinate(bmp.latitude, 90),
      longitude: coordinate(bmp.longitude, 180),
    });
  }
  return { rows, skipped };
}
