/**
 * Seed the map's two GeoJSON documents — the campus landcover and the BMP-footprint
 * overlay — as the active document of each kind.
 *
 *   pnpm seed:geo
 *
 * Safe to re-run: identity is the CONTENT hash of the parsed document, so a re-run
 * against the same file reuses the row rather than piling up duplicates. The raw
 * file is kept in the db (so GET serves it without Box); an admin's later upload
 * archives the new file in Box as history (source_box_file_id).
 */
import { readFile } from "node:fs/promises";
import { getSql } from "../../src/server/db";
import { parseGeoDocument, hashGeoDocument } from "../../src/mapping/shared/basemap";
import type { GeoDocument } from "../../src/mapping/shared/basemap";

const sources = [
  { kind: "landcover", file: "campus-landcover.geojson" },
  { kind: "overlay", file: "bmp-overlay.geojson" },
];

const sql = getSql();
const counts = { added: 0, kept: 0 };

try {
  await sql.begin(async (tx) => {
    for (const { kind, file } of sources) {
      const text = await readFile(new URL(`../../public/mapping/${file}`, import.meta.url), "utf8");
      const { doc, error } = parseGeoDocument(JSON.parse(text));
      if (error !== null) throw new Error(`${file}: ${error}`);
      const hash = hashGeoDocument(doc as GeoDocument);

      await tx`
        INSERT INTO geo_document (kind, hash, feature_count, bytes, document, source_box_file_id, active)
        VALUES (${kind}, ${hash}, ${doc.features.length}, ${Buffer.byteLength(text, "utf8")}, ${text}, NULL, true)
        ON CONFLICT (kind, hash) DO NOTHING
      `;
      // Exactly one active document per kind.
      await tx`UPDATE geo_document SET active = false WHERE kind = ${kind} AND hash <> ${hash}`;
      await tx`UPDATE geo_document SET active = true WHERE kind = ${kind} AND hash = ${hash}`;

      const [{ n }] = await tx<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM geo_document WHERE kind = ${kind} AND hash = ${hash} AND active = true`;
      void n;
      counts.added++;
    }
  });
  console.log(`GeoJSON documents seeded: ${counts.added} (landcover + overlay).`);
} finally {
  await sql.end();
}
