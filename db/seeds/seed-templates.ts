/**
 * Load the built-in inspection templates into the database.
 *
 *   pnpm seed:templates               facility types + templates
 *   pnpm seed:templates --dev-user    also the dev-bypass user (DEV_USER_EMAIL)
 *
 * Safe to re-run: a facility type that exists is reused, and a template that
 * exists for the same type and category is left alone, because submitted
 * inspections point at it. To change a template that is already in use, add a
 * new row instead.
 */
import { getSql } from "../../src/server/db";
import { TEMPLATES_BY_TYPE } from "../../src/inspections/shared/templates";

const sql = getSql();
const counts = { types: 0, added: 0, kept: 0 };

try {
  await sql.begin(async (tx) => {
    for (const [typeName, templates] of Object.entries(TEMPLATES_BY_TYPE)) {
      const [inserted] = await tx<{ type_id: number }[]>`
        INSERT INTO facility_type (type_name) VALUES (${typeName})
        ON CONFLICT (type_name) DO NOTHING
        RETURNING type_id
      `;
      if (inserted) counts.types++;
      const [{ type_id }] = inserted
        ? [inserted]
        : await tx<{ type_id: number }[]>`SELECT type_id FROM facility_type WHERE type_name = ${typeName}`;

      for (const template of templates) {
        const [existing] = await tx`
          SELECT 1 FROM inspection_template WHERE type_id = ${type_id} AND category = ${template.category}
        `;
        if (existing) {
          counts.kept++;
          continue;
        }
        await tx`
          INSERT INTO inspection_template (type_id, category, form_fields)
          VALUES (${type_id}, ${template.category}, ${tx.json(template.form_fields as Parameters<typeof tx.json>[0])})
        `;
        counts.added++;
      }
    }

    if (process.argv.includes("--dev-user")) {
      const email = process.env.DEV_USER_EMAIL ?? "dev@umbc.edu";
      // Never signs in: the dev bypass looks the user up by email, so it is
      // created as an existing user rather than a pending invitation.
      await tx`
        INSERT INTO app_user (name, email, is_invited, role, is_active)
        VALUES ('Dev User', ${email}, false, 'inspector', true)
        ON CONFLICT (email) DO UPDATE SET is_active = true
      `;
      console.log(`Dev user: ${email}`);
    }
  });
  console.log(`Facility types added: ${counts.types}. Templates added: ${counts.added}, already present: ${counts.kept}.`);
} finally {
  await sql.end();
}
