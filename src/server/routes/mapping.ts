import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Sql } from "../../db";
import type { ResolveUser } from "../../auth";
import { problem } from "./http";
import { mappingHash } from "../mappingDigest";
import type { MappingRow } from "../mappingDigest";
import { parseWorkbookBytes } from "../workbook";
import { facilitySeedRows } from "../../../db/seeds/facilitySeed";

export interface MappingRouteDeps {
  getSql: () => Sql;
  resolveUser: ResolveUser;
  /** Where an uploaded master list is stored as history (Box). Throws if unset. */
  getStorage: () => ReportStorageLike;
}

/** The subset of the storage service the upload needs. */
interface ReportStorageLike {
  uploadBuffer(data: Buffer, fileName: string): Promise<{ id: string }>;
}

/**
 * GET /api/mapping/bmps: the facility set the map draws, for the active version.
 *
 * The map reads its BMP master list from here rather than from a bundled file, so
 * an admin can change the facilities (upload a new version, or edit rows) without
 * rebuilding the client. The body carries the fields the map, its search, and the
 * footprint overlay need — the SWM tracking number is what joins a pin to its
 * footprint. Historical versions live in Box and never reach this response.
 *
 * The response is stamped with a content digest (the version) and served with an
 * ETag, so a device that already holds a version can send If-None-Match and get a
 * 304 for 0 bytes when nothing changed. Coordinates are cast in SQL so postgres.js
 * hands back numbers, not strings.
 */
export function createMappingRoutes(deps: MappingRouteDeps): Hono {
  const app = new Hono();

  app.use("*", async (c, next) => {
    const user = await deps.resolveUser(c);
    if (!user) return problem(c, 401, "Sign-in required");
    if (!user.is_active) return problem(c, 403, "This account has been deactivated");
    await next();
  });

  app.get("/bmps", async (c) => {
    const sql = deps.getSql()
    const rows = await sql<MappingRow[]>`
      SELECT f.bmp_number, f.bmp_name, t.type_name,
             f.swm_tracking_number, f.outfall_point, f.drainage_area_code, f.mde_sf_number,
             f.latitude::float8 AS latitude, f.longitude::float8 AS longitude
      FROM facility f
      JOIN facility_type t USING (type_id)
      ORDER BY f.bmp_number
    `

    const version = mappingHash(rows);
    const etag = `"${version}"`;
    const match = c.req.header("if-none-match");
    if (match === etag || match === `W/"${version}"` || match === "*") {
      return c.body(null, 304, { etag });
    }
    return c.json({ version, recordCount: rows.length, facilities: rows }, 200, { etag });
  });

  // An admin replaces the BMP master list with an uploaded workbook. The raw file
  // is kept in Box as history (its id is the version's source_box_file_id), and the
  // version's content digest dedupes a re-upload. Exactly one version is active; the
  // facility rows above are that version's records, so a swap replaces them.
  app.post("/bmps", bodyLimit({ maxSize: 5 * 1024 * 1024, onError: (c) => problem(c, 400, "Upload is too large") }), async (c) => {
    const user = await deps.resolveUser(c);
    if (!user) return problem(c, 401, "Sign-in required");
    if (!user.is_active) return problem(c, 403, "This account has been deactivated");
    if (user.role !== "admin") return problem(c, 403, "Only administrators can upload the BMP master list");

    const bytes = await c.req.bytes();
    if (bytes.length === 0) return problem(c, 400, "No file was uploaded");

    let parsed;
    try {
      parsed = parseWorkbookBytes(bytes);
    } catch (err) {
      return problem(c, 400, `Could not read the workbook: ${err instanceof Error ? err.message : String(err)}`);
    }
    const noCoord = parsed.skipped;
    const seeded = facilitySeedRows(parsed.records);
    const rows = seeded.rows;
    if (rows.length === 0) return problem(c, 400, "No facilities were found in the workbook");
    const skippedTotal = noCoord + seeded.skipped.length;

    const sql = deps.getSql();

    // A full replace moves facility_id values, so it would orphan any inspection
    // that already points at a facility. Refuse rather than break the reference.
    const [{ inspections }] = await sql<{ inspections: number }[]>`SELECT (SELECT COUNT(*) FROM inspection)::int AS inspections`;
    if (inspections > 0) {
      return problem(c, 409, "The BMP list already has inspections against it; replacing it would orphan them");
    }

    const version = mappingHash(rows as unknown as MappingRow[]);

    // Already the active version? Nothing to change — answer without touching the DB.
    const activeRow = await sql<{ hash: string }[]>`SELECT hash FROM mapping_version WHERE active = true`;
    if (activeRow.length === 1 && activeRow[0].hash === version) {
      return c.json({ version, recordCount: rows.length, skipped: skippedTotal, unchanged: true }, 200, { etag: `"${version}"` });
    }

    // Reuse an existing version's Box file (dedupe by content); upload only a new one.
    const [existing] = await sql<{ source_box_file_id: string | null }[]>`SELECT source_box_file_id FROM mapping_version WHERE hash = ${version}`;
    let boxFileId: string | null = existing?.source_box_file_id ?? null;
    if (!existing) {
      const fileName = `bmp-master_${version.slice(0, 8)}_${rows.length}recs.xlsx`;
      try {
        const up = await deps.getStorage().uploadBuffer(Buffer.from(bytes), fileName);
        boxFileId = up.id;
      } catch (err) {
        return problem(c, 502, `Could not store the upload: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    await sql.begin(async (tx) => {
      await tx`DELETE FROM facility`;
      const typeIds = new Map<string, number>();
      for (const seed of rows) {
        let typeId = typeIds.get(seed.type_name);
        if (typeId === undefined) {
          const [inserted] = await tx<{ type_id: number }[]>`
            INSERT INTO facility_type (type_name) VALUES (${seed.type_name})
            ON CONFLICT (type_name) DO NOTHING RETURNING type_id`;
          const [{ type_id }] = inserted ? [inserted]
            : await tx<{ type_id: number }[]>`SELECT type_id FROM facility_type WHERE type_name = ${seed.type_name}`;
          typeId = type_id;
          typeIds.set(seed.type_name, typeId);
        }
        await tx`
          INSERT INTO facility (type_id, bmp_number, bmp_name, outfall_point, drainage_area_code, swm_tracking_number, mde_sf_number, latitude, longitude)
          VALUES (${typeId}, ${seed.bmp_number}, ${seed.bmp_name}, ${seed.outfall_point}, ${seed.drainage_area_code},
                  ${seed.swm_tracking_number}, ${seed.mde_sf_number}, ${seed.latitude}, ${seed.longitude})`;
      }
      await tx`
        INSERT INTO mapping_version (hash, record_count, source_box_file_id, active)
        VALUES (${version}, ${rows.length}, ${boxFileId}, true)
        ON CONFLICT (hash) DO NOTHING`;
      await tx`UPDATE mapping_version SET active = false WHERE hash <> ${version}`;
      await tx`UPDATE mapping_version SET active = true WHERE hash = ${version}`;
    });

    return c.json({ version, recordCount: rows.length, skipped: skippedTotal, replaced: true, boxFileId }, 201, { etag: `"${version}"` });
  });

  return app;
}
