import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Sql } from "../../db";
import type { ResolveUser } from "../../auth";
import { problem } from "./http";
import { parseGeoDocument, hashGeoDocument, basemapFileName } from "../../mapping/shared/basemap";

/** The subset of the storage service an upload needs. */
interface ReportStorageLike {
  uploadBuffer(data: Buffer, fileName: string): Promise<{ id: string }>;
}

export interface GeoRouteDeps {
  getSql: () => Sql;
  resolveUser: ResolveUser;
  /** Where an uploaded GeoJSON file is stored as history (Box). Throws if unset. */
  getStorage: () => ReportStorageLike;
}

/**
 * The two GeoJSON documents the map draws, for their active version:
 *   · landcover — the campus base map (buildings, lawn, water, parking).
 *   · overlay   — the BMP-footprint layer, drawn on top and joined to BMPs.
 *
 * Like the BMP master list, identity is the CONTENT hash of the parsed document
 * (never the filename), so a re-upload is a no-op, and the active document is
 * served with an ETag so a repeat visit costs 0 bytes. The raw GeoJSON lives in
 * the db so serving works even when Box is down; the uploaded file is archived
 * in Box as history (source_box_file_id). Exactly one document per kind is active.
 */
export function createGeoRoutes(deps: GeoRouteDeps): Hono {
  const app = new Hono();

  app.use("*", async (c, next) => {
    const user = await deps.resolveUser(c);
    if (!user) return problem(c, 401, "Sign-in required");
    if (!user.is_active) return problem(c, 403, "This account has been deactivated");
    await next();
  });

  const serve = (kind: "landcover" | "overlay") =>
    app.get(`/${kind}`, async (c) => {
      const sql = deps.getSql();
      const rows = await sql<{ hash: string; feature_count: number; bytes: number; document: string }[]>`
        SELECT hash, feature_count, bytes, document
        FROM geo_document WHERE kind = ${kind} AND active = true
        LIMIT 1
      `;
      const row = rows[0];
      if (row === undefined) return problem(c, 404, `No ${kind} document has been set yet`);

      const etag = `"${row.hash}"`;
      const match = c.req.header("if-none-match");
      if (match === etag || match === `W/"${row.hash}"` || match === "*") {
        return c.body(null, 304, { etag });
      }
      const doc = JSON.parse(row.document);
      return c.json({ kind, hash: row.hash, featureCount: row.feature_count, bytes: row.bytes, doc }, 200, { etag });
    });

  serve("landcover");
  serve("overlay");

  // An admin replaces one document. The raw file is archived in Box as history;
  // the parsed document's content digest dedupes a re-upload.
  app.post("/upload", bodyLimit({ maxSize: 25 * 1024 * 1024, onError: (c) => problem(c, 400, "Upload is too large") }), async (c) => {
    const user = await deps.resolveUser(c);
    if (!user) return problem(c, 401, "Sign-in required");
    if (!user.is_active) return problem(c, 403, "This account has been deactivated");
    if (user.role !== "admin") return problem(c, 403, "Only administrators can upload a map document");

    let body: unknown;
    try {
      body = JSON.parse(await c.req.text());
    } catch (e) {
      return problem(c, 400, `Expected a JSON body { "kind", "geojson" }: ${e instanceof Error ? e.message : String(e)}`);
    }
    const kind = typeof body === "object" && body !== null ? String((body as Record<string, unknown>).kind ?? "") : "";
    if (kind !== "landcover" && kind !== "overlay") return problem(c, 400, `"kind" must be "landcover" or "overlay" (got "${kind}")`);
    const geojson = typeof body === "object" && body !== null ? (body as Record<string, unknown>).geojson : undefined;
    const text = typeof geojson === "string" ? geojson : geojson === undefined ? "" : JSON.stringify(geojson);
    if (!text) return problem(c, 400, "No GeoJSON was uploaded");

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      return problem(c, 400, `That GeoJSON is not JSON: ${e instanceof Error ? e.message : String(e)}`);
    }
    const read = parseGeoDocument(parsed);
    if (read.error !== null) return problem(c, 400, `Could not read the GeoJSON: ${read.error}`);
    const doc = read.doc;
    const hash = hashGeoDocument(doc);

    const sql = deps.getSql();

    // Already the active document for this kind? Nothing to change.
    const active = await sql<{ hash: string }[]>`SELECT hash FROM geo_document WHERE kind = ${kind} AND active = true LIMIT 1`;
    if (active.length === 1 && active[0].hash === hash) {
      return c.json({ kind, hash, featureCount: doc.features.length, unchanged: true }, 200, { etag: `"${hash}"` });
    }

    // Reuse an existing document's Box file (dedupe by content); upload only a new one.
    const [existing] = await sql<{ source_box_file_id: string | null }[]>`SELECT source_box_file_id FROM geo_document WHERE kind = ${kind} AND hash = ${hash}`;
    let boxFileId: string | null = existing?.source_box_file_id ?? null;
    if (!existing) {
      const fileName = basemapFileName(hash, doc.features.length, kind === "overlay" ? "overlay" : "base");
      try {
        const up = await deps.getStorage().uploadBuffer(Buffer.from(text, "utf8"), fileName);
        boxFileId = up.id;
      } catch (err) {
        return problem(c, 502, `Could not store the upload: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    await sql.begin(async (tx) => {
      await tx`
        INSERT INTO geo_document (kind, hash, feature_count, bytes, document, source_box_file_id, active)
        VALUES (${kind}, ${hash}, ${doc.features.length}, ${Buffer.byteLength(text, "utf8")}, ${text}, ${boxFileId}, true)
        ON CONFLICT (kind, hash) DO NOTHING
      `;
      await tx`UPDATE geo_document SET active = false WHERE kind = ${kind} AND hash <> ${hash}`;
      await tx`UPDATE geo_document SET active = true WHERE kind = ${kind} AND hash = ${hash}`;
    });

    return c.json({ kind, hash, featureCount: doc.features.length, replaced: true, boxFileId }, 201, { etag: `"${hash}"` });
  });

  return app;
}
