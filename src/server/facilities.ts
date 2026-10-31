import { Hono } from "hono";
import type { Sql } from "./db";
import type { ResolveUser } from "./auth";
import { problem } from "./inspections";

export interface FacilityRouteDeps {
  getSql: () => Sql;
  resolveUser: ResolveUser;
}

/** A positive value that fits the INTEGER id columns. */
function parseId(raw: string): number | null {
  if (!/^[1-9]\d*$/.test(raw)) return null;
  const id = Number(raw);
  return id <= 2147483647 ? id : null;
}

/**
 * GET /api/facilities: every facility, for the map.
 * GET /api/facilities/:id: one facility and its past inspections.
 * GET /api/facilities/:id/template: the templates for its facility type.
 *
 * Dates and coordinates are cast in SQL: postgres.js would otherwise return a
 * DATE as a local-time Date and a NUMERIC as a string.
 */
export function createFacilityRoutes(deps: FacilityRouteDeps): Hono {
  const app = new Hono();

  app.use("*", async (c, next) => {
    const user = await deps.resolveUser(c);
    if (!user) return problem(c, 401, "Sign-in required");
    if (!user.is_active) return problem(c, 403, "This account has been deactivated");
    await next();
  });

  app.get("/", async (c) => {
    const facilities = await deps.getSql()`
      SELECT f.facility_id, f.bmp_number, f.bmp_name, t.type_name,
             f.latitude::float8 AS latitude, f.longitude::float8 AS longitude
      FROM facility f
      JOIN facility_type t USING (type_id)
      ORDER BY f.facility_id
    `;
    return c.json({ facilities });
  });

  app.get("/:id", async (c) => {
    const id = parseId(c.req.param("id"));
    if (id === null) return problem(c, 400, "Facility id must be a positive integer");

    const sql = deps.getSql();
    const [facility] = await sql`
      SELECT f.facility_id, f.bmp_number, f.bmp_name, t.type_name, f.asset_tag, f.description,
             f.outfall_point, f.drainage_area_code,
             f.latitude::float8 AS latitude, f.longitude::float8 AS longitude
      FROM facility f
      JOIN facility_type t USING (type_id)
      WHERE f.facility_id = ${id}
    `;
    if (!facility) return problem(c, 404, `Facility ${id} not found`);

    const inspections = await sql`
      SELECT i.inspection_id, i.inspection_date::text AS inspection_date, i.inspection_type,
             i.compliance_status, t.category, u.name AS inspector_name,
             i.box_file_id IS NOT NULL AS has_report
      FROM inspection i
      JOIN inspection_template t USING (template_id)
      JOIN app_user u ON u.user_id = i.inspector_id
      WHERE i.facility_id = ${id}
      ORDER BY i.inspection_date DESC, i.inspection_id DESC
    `;
    return c.json({ ...facility, inspections });
  });

  app.get("/:id/template", async (c) => {
    const id = parseId(c.req.param("id"));
    if (id === null) return problem(c, 400, "Facility id must be a positive integer");

    const sql = deps.getSql();
    const [facility] = await sql<{ type_id: number }[]>`SELECT type_id FROM facility WHERE facility_id = ${id}`;
    if (!facility) return problem(c, 404, `Facility ${id} not found`);

    const templates = await sql`
      SELECT template_id, category, form_fields
      FROM inspection_template
      WHERE type_id = ${facility.type_id}
      ORDER BY template_id
    `;
    return c.json({ facility_id: id, templates });
  });

  return app;
}
