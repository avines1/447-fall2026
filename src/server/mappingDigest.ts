import { sha256Hex } from "../mapping/shared/hash";

/**
 * The content digest of a facility set — the identity of a mapping version.
 *
 * Two master lists that hold the same facilities hash the same even if the
 * columns were reordered or the rows arrived in a different order, so a re-upload
 * that changes nothing collapses onto the version we already have, and a changed
 * set gets a new one. The digest is what the map endpoint serves as its ETag, so
 * a device that already holds a version can ask "has it changed?" for 0 bytes.
 *
 * Coordinates are folded to their plain decimal text (empty when absent) so the
 * same place written as 39.25597 or 39.255970 hashes alike.
 */

/** A facility row, as the endpoint reads it. Only these fields take part in the digest. */
export interface MappingRow {
  bmp_number: string;
  bmp_name: string;
  type_name: string;
  swm_tracking_number: string | null;
  outfall_point: string | null;
  drainage_area_code: string | null;
  mde_sf_number: string | null;
  latitude: number | null;
  longitude: number | null;
}

/** Deterministic text for a facility set: rows sorted, fields in a fixed order. */
export function canonicalMappingRows(rows: MappingRow[]): string {
  const field = (v: unknown): string => {
    if (v === null || v === undefined) return "";
    if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
    return String(v).trim();
  };
  const cells = rows.map((r) => [r.bmp_number, r.bmp_name, r.type_name, r.swm_tracking_number,
    r.outfall_point, r.drainage_area_code, r.mde_sf_number, r.latitude, r.longitude] as unknown[]);
  cells.sort((a, b) => field(a[0] as unknown) < field(b[0] as unknown) ? -1
    : field(a[0] as unknown) > field(b[0] as unknown) ? 1 : 0);
  return JSON.stringify(cells.map((row) => row.map(field)));
}

/** The single dedupe key for a facility set. */
export function mappingHash(rows: MappingRow[]): string {
  return sha256Hex(canonicalMappingRows(rows));
}
