/**
 * Load the campus BMP list into the database.
 *
 *   pnpm seed:facilities
 *
 * Safe to re-run: a facility type that exists is reused, and a facility that
 * exists with the same bmp_number is left alone, so edits made since the last
 * run are not overwritten.
 */
import { readFile } from "node:fs/promises";
import { getSql } from "../../src/server/db";
import { facilitySeedRows } from "./facilitySeed";
import { mappingHash } from "../../src/server/mappingDigest";
import type { BMP } from "../../src/mapping/shared/types";

const records = JSON.parse(
  await readFile(new URL("../../public/mapping/bmp_data.json", import.meta.url), "utf8"),
) as BMP[];
const { rows, skipped } = facilitySeedRows(records);

const sql = getSql();
const counts = { types: 0, added: 0, kept: 0 };

try {
  await sql.begin(async (tx) => {
    const typeIds = new Map<string, number>();
    for (const row of rows) {
      let typeId = typeIds.get(row.type_name);
      if (typeId === undefined) {
        const [inserted] = await tx<{ type_id: number }[]>`
          INSERT INTO facility_type (type_name) VALUES (${row.type_name})
          ON CONFLICT (type_name) DO NOTHING
          RETURNING type_id
        `;
        if (inserted) counts.types++;
        const [{ type_id }] = inserted
          ? [inserted]
          : await tx<{ type_id: number }[]>`SELECT type_id FROM facility_type WHERE type_name = ${row.type_name}`;
        typeId = type_id;
        typeIds.set(row.type_name, typeId);
      }

      const [added] = await tx`
        INSERT INTO facility (type_id, bmp_number, bmp_name, outfall_point, drainage_area_code, latitude, longitude)
        VALUES (${typeId}, ${row.bmp_number}, ${row.bmp_name}, ${row.outfall_point}, ${row.drainage_area_code},
                ${row.latitude}, ${row.longitude})
        ON CONFLICT (bmp_number) DO NOTHING
        RETURNING facility_id
      `;
      if (added) counts.added++;
      else counts.kept++;
    }

    // Stamp the version this file describes as the active one. The digest is the
    // content identity, so a re-run against the same list reuses the version row
    // rather than piling up duplicates; the raw file that produced a version is
    // what a later upload will keep in Box as history (source_box_file_id).
    const versionHash = mappingHash(rows);
    await tx`
      INSERT INTO mapping_version (hash, record_count, source_box_file_id, active)
      VALUES (${versionHash}, ${rows.length}, NULL, true)
      ON CONFLICT (hash) DO NOTHING
    `;
    await tx`UPDATE mapping_version SET active = false WHERE hash <> ${versionHash}`;
    await tx`UPDATE mapping_version SET active = true WHERE hash = ${versionHash}`;
  });
  console.log(`Facility types added: ${counts.types}. Facilities added: ${counts.added}, already present: ${counts.kept}.`);
  if (skipped.length > 0) console.log(`Skipped, no name or facility type: ${skipped.join(", ")}`);
} finally {
  await sql.end();
}
