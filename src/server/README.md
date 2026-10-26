# The API server

Hono, run inside the Vite dev server for every path under `/api/`
(`vite.config.ts`). It is the only part of the app that talks to PostgreSQL
and Box.

## Local setup

1. Start PostgreSQL. With Docker:

   ```sh
   docker run -d --name stormwater-pg -e POSTGRES_PASSWORD=dev -p 127.0.0.1:5433:5432 postgres:16-alpine
   docker exec stormwater-pg psql -U postgres -c "CREATE DATABASE stormwater"
   docker exec -i stormwater-pg psql -U postgres -d stormwater -v ON_ERROR_STOP=1 < db/schema.sql
   ```

2. Add to `.env` (git-ignored):

   ```sh
   DATABASE_URL=postgres://postgres:dev@127.0.0.1:5433/stormwater
   WORK_CONTROL_EMAIL=workcontrol@example.edu   # who failed-inspection alerts go to
   ```

3. Load the inspection templates and the dev user:

   ```sh
   pnpm seed:templates --dev-user
   ```

4. `pnpm dev`. `.env` and `.env.local` are passed to the API at startup, so
   restart it after changing them.

Facilities are not seeded yet (the spreadsheet generator in the main README
does not exist yet). Insert one by hand to try the endpoint:

```sql
INSERT INTO facility (type_id, bmp_number, bmp_name)
SELECT type_id, 'UMBC15BMP0038', 'Test MBR' FROM facility_type WHERE type_name = 'Micro-Bioretention';
```

## Who is signed in

Routes get the user from a `ResolveUser` (`auth.ts`) instead of reading a
session themselves.

- **Dev bypass.** Under `pnpm dev` with `VITE_SKIP_AUTH=true` (the same flag
  that skips the login screen), every request is the `app_user` whose email is
  `DEV_USER_EMAIL` (default `dev@umbc.edu`). Production builds and tsx scripts
  ignore the flag.
- **Otherwise** nobody is signed in and every request gets `401`. Checking the
  Auth0 token on the server is not built yet; it plugs in at the `TODO(auth)`
  in `auth.ts`. The browser will need to request an Auth0 access token for an
  API audience and send it as `Authorization: Bearer …`.

## POST /api/inspections

Records a submitted inspection.

```json
{
  "facility_id": 1,
  "template_id": 1,
  "inspection_date": "2026-10-26",
  "inspection_type": "routine",
  "answers": { "debris_trash": "fail", "plant_health": "pass", "notes": "Trash in inlet" }
}
```

`answers` is keyed by the template's field ids (see
`src/inspections/README.md`). `inspection_type` is one of `routine`,
`follow-up`, `after-storm`.

What the server does:

1. Takes the inspector from the signed-in user. An `inspector_id` in the body
   is ignored.
2. Loads the facility and template, and checks that the template is for the
   facility's type.
3. Validates the answers against the template, with the same rules as the
   form: required fields, valid choices, number ranges, a real date that is not
   in the future, and no unknown fields.
4. Computes `compliance_status`. Any `compliance_status` the client sends is
   ignored.
5. In one transaction, inserts the inspection (answers go in
   `inspection.responses`, and the `notes` answer also goes in
   `inspection.notes`). When the inspection is non-compliant, it also inserts a
   `pending` alert to `WORK_CONTROL_EMAIL`.

| status | when |
| --- | --- |
| `201` | Saved. Body: `inspection_id`, `compliance_status`, `failed_items`, `alert_id` (null when compliant). `Location: /api/inspections/:id`. |
| `400` | Not JSON, over 256 KB, or the wrong shape. `fields` says which. |
| `401` / `403` | Not signed in / account deactivated. |
| `404` | Facility or template does not exist. |
| `422` | The template is for another facility type, or the answers fail validation. `fields` maps each problem to a message, e.g. `"answers.debris_trash": "This field is required."` |
| `500` | The stored template is invalid, or a failed inspection arrives while `WORK_CONTROL_EMAIL` is unset (it is refused rather than saved without its alert). |

Not done yet: generating the PDF and uploading it to Box (UFW-45 to 49), so
`box_file_id` stays NULL. Sending the Work Control email is also not done, so
alerts stay `pending`.

## Inspection report PDF

`reports/inspectionPdf.ts` turns a completed inspection into the PDF that will
be stored in Box (UFW-46). It has two steps:

- `buildInspectionReport(input)` decides what the report says. It is pure, so
  tests check the content directly.
- `renderInspectionPdf(input)` draws it and returns the PDF bytes.

The report has a header with the facility, inspection date, type and
frequency, inspector, and submission time, plus a compliant/non-compliant
badge. If anything failed, a "Failed items" box with remedial actions follows.
Then each section is listed with its items, what was checked, and the answer
(Pass in green, Fail in red, with the MDE remedial action). Every page has a
footer with page numbers.

It uses the PDF standard fonts, so nothing is bundled. Characters those fonts
cannot draw (emoji, most non-Latin scripts) print as `?`; accented Latin
letters are fine.

The input has no inspection number unless one is passed. The PDF is made
before the inspection row is written (Box first, then the database), so the
upload step (UFW-47) has to reserve the id first if the PDF should show it.

To look at sample output without a database:

```sh
pnpm pdf:sample            # writes sample-reports/*.pdf (git-ignored)
```

## Tests

```sh
TEST_DATABASE_URL=postgres://postgres:dev@127.0.0.1:5433/postgres pnpm test:server
```

The endpoint tests build the schema in a throwaway Postgres schema and drop it
afterwards; without `TEST_DATABASE_URL` they are skipped. The PDF tests need
no database and always run.
