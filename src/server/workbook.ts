import * as XLSX from "xlsx";
import type { BMP } from "../mapping/shared/types";
import { uniqueBmpIds } from "../mapping/shared/dataset";

/**
 * Read an uploaded .xlsx master list into BMP records.
 *
 * The campus spreadsheet is the master list's original form; this turns its first
 * worksheet into the records the facility seed understands, so an admin's upload
 * lands in the same shape the bundled baseline was converted from. The header row
 * is located by content (a leading title row is tolerated), columns are read by
 * name (so a reordered sheet still parses), and coordinates fall back from a
 * combined "Longitude, Latitude" column to separate ones.
 *
 * Ingestion hardening: a crafted .xlsx is a zip bomb (a tiny file that expands to
 * millions of cells) and can smuggle a `__proto__` cell. sanitizeRows caps the
 * expansion and keeps only scalar cells; sanitizeBmpRecords strips prototype-polluting
 * keys and forces coordinates to finite numbers before a record is handed to a route.
 */

interface ParseResult {
  records: BMP[];
  skipped: number;
  sheetName: string;
}

function cell(row: unknown[], i: number): string {
  const v = row[i];
  if (v === undefined || v === null || v === "") return "";
  return String(v).trim();
}

/** Extract two numbers from a "x, y" string. Returns [a, b] or [null, null]. */
function parseTwoNumbers(s: string): [number | null, number | null] {
  const m = s.match(/([-+]?[0-9]*\.?[0-9]+)\s*,\s*([-+]?[0-9]*\.?[0-9]+)/);
  if (!m) return [null, null];
  const a = Number(m[1]);
  const b = Number(m[2]);
  return [Number.isNaN(a) ? null : a, Number.isNaN(b) ? null : b];
}

function toNum(s: string): number | null {
  const n = Number(String(s).replace(/,/g, "").trim());
  return s === "" || Number.isNaN(n) ? null : n;
}

type RawRow = unknown[];

/** Build BMP records from raw worksheet rows (header row is rows[0]). */
function buildRecords(rows: RawRow[]): { records: BMP[]; skipped: number } {
  if (!rows.length) return { records: [], skipped: 0 };

  const KNOWN = ["bmp name", "facility type", "ms4 bmp id", "swm tracking number"];
  let headerIdx = 0;
  for (let i = 0; i < rows.length; i++) {
    const cells = (rows[i] ?? []).map((c) => String(c ?? "").toLowerCase());
    if (cells.some((c) => KNOWN.some((k) => c.includes(k))) ) {
      headerIdx = i;
      break;
    }
  }

  const header = rows[headerIdx] ?? [];
  const byKey: Record<string, number> = {};
  for (let i = 0; i < header.length; i++) {
    const name = String(header[i] ?? "").trim();
    if (!name) continue;
    if (!(name in byKey)) byKey[name] = i;
  }

  const g = (row: RawRow, name: string): string => {
    const idx = byKey[name];
    if (idx === undefined) return "";
    return cell(row, idx);
  };

  const records: BMP[] = [];
  let skipped = 0;
  for (let ri = headerIdx + 1; ri < rows.length; ri++) {
    const r = rows[ri] ?? [];
    const name = g(r, "BMP Name") || g(r, "MS4 BMP ID");
    const track = g(r, "SWM Tracking Number");
    if (!name && !track) continue; // blank / section row, not a BMP

    let lat: number | null = null;
    let lon: number | null = null;
    const combined = g(r, "Longitude, Latitude");
    if (combined) {
      [lat, lon] = parseTwoNumbers(combined);
    } else {
      const la = toNum(g(r, "Latitude"));
      const lo = toNum(g(r, "Longitude"));
      if (la !== null && lo !== null) {
        lat = la;
        lon = lo;
      }
    }

    if (lat === null && lon === null) {
      // Keep the BMP with no coordinates (0,0); the overlay can place it from a
      // footprint centroid, and the count is reported so the admin sees the gap.
      lat = 0;
      lon = 0;
      skipped++;
    }

    records.push({
      id: g(r, "UMBC Unique ID") || g(r, "MS4 BMP ID"),
      bmpName: name,
      facilityType: g(r, "Facility Type"),
      ms4ClassType: g(r, "MS4 BMP Class/Type"),
      swmTrackingNumber: g(r, "SWM Tracking Number"),
      mdeSFNumber: g(r, "MDE SF Number"),
      ms4BMPId: g(r, "MS4 BMP ID"),
      facilityNumber: g(r, "Facility Number"),
      umbcPRFNumber: g(r, "UMBC PRF Number"),
      projectName: g(r, "Project Name"),
      outfallPoint: g(r, "Outfall Point"),
      drainageArea: g(r, "Drainage Area"),
      drainageAreaSF: toNum(g(r, "Drainage Area (SF)")),
      wqvOrEsdv: g(r, "ESDv (CF) / WQv (CF)"),
      iPercent: toNum(g(r, "I (%)")),
      rv: toNum(g(r, "Rv")),
      achievedPe: toNum(g(r, "Achieved Pe")),
      iatSF: toNum(g(r, "IAT (SF)")),
      modelType: g(r, "Model Type"),
      newOrRedevelopment: g(r, "New or Redevelopment"),
      esdDesignation: g(r, "MDE ESD Designation"),
      latitude: lat as number,
      longitude: lon as number,
    });
  }
  return { records: uniqueBmpIds(records), skipped };
}

const MAX_ROWS = 5000;
const MAX_COLS = 200;

/** Cap the sheet and drop any non-scalar cell (where a __proto__ value would hide). */
function sanitizeRows(rows: unknown[]): unknown[][] {
  const out: unknown[][] = [];
  for (let r = 0; r < rows.length && r < MAX_ROWS; r++) {
    const raw = rows[r];
    if (!Array.isArray(raw)) continue;
    const row: unknown[] = [];
    for (let c = 0; c < raw.length && c < MAX_COLS; c++) {
      const v = raw[c];
      row.push(v === null || v === undefined || typeof v === "object" ? "" : v);
    }
    out.push(row);
  }
  return out;
}

/** Drop prototype-polluting keys, trim text, and force coordinates to finite numbers. */
function sanitizeBmpRecords(records: unknown[]): BMP[] {
  const POLLUTORS = new Set(["__proto__", "constructor", "prototype"]);
  const out: BMP[] = [];
  for (const raw of records) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (POLLUTORS.has(k)) continue;
      clean[k] = typeof v === "string" ? v.replace(/\u0000/g, "").trim() : v;
    }
    for (const numKey of ["latitude", "longitude"]) {
      const n = Number(clean[numKey]);
      clean[numKey] = Number.isFinite(n) ? n : 0;
    }
    out.push(clean as unknown as BMP);
  }
  return out;
}

/** Read the first worksheet of raw .xlsx/.xls bytes into BMP records. */
export function parseWorkbookBytes(bytes: Uint8Array): ParseResult {
  const wb = XLSX.read(bytes, { type: "buffer" });
  if (!wb.SheetNames.length) throw new Error("The workbook has no worksheets.");
  const sheetName = wb.SheetNames[0];
  const sheet = wb.Sheets[sheetName];

  const rows = sanitizeRows(XLSX.utils.sheet_to_json(sheet, { header: 1 }));
  if (!rows.length) throw new Error("The worksheet appears to be empty.");

  const { records, skipped } = buildRecords(rows as unknown as RawRow[]);
  if (!records.length) {
    throw new Error("No BMP records were found. Check that the sheet has a header row.");
  }
  return { records: sanitizeBmpRecords(records), skipped, sheetName };
}
