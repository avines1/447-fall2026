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

2. Copy `.env.example` to `.env` (git-ignored) and fill it in. `DATABASE_URL`
   is already right for the container above. Saving an inspection also needs
   `WORK_CONTROL_EMAIL` and the Box settings; see
   [Storing reports in Box](#storing-reports-in-box).

3. Load the inspection templates, the dev user and the facilities:

   ```sh
   pnpm seed:templates --dev-user
   pnpm seed:facilities
   ```

4. `pnpm dev`. `.env` and `.env.local` are passed to the API at startup, so
   restart it after changing them.

`db/schema.sql` only creates tables, so it does not change a database built
from an older copy. To bring one up to date, either drop and recreate the
database and repeat steps 1 and 3, or apply each change by hand:

```sh
# app_user lost username and password_hash, and gained is_invited and the invitations table:
# recreate the database for this one.
# inspection gained submission_id:
docker exec stormwater-pg psql -U postgres -d stormwater -c "ALTER TABLE inspection ADD COLUMN submission_id UUID UNIQUE"
```

`seed:facilities` loads `public/mapping/bmp_data.json` and is safe to re-run:
a facility that already exists is left alone, so edits are not overwritten.

- `bmp_number` must be unique, but the MS4 BMP ID is empty on every row of that
  file. Those facilities get `UNASSIGNED-<map id>`, which also joins them to the
  map (`facilityKey` in `src/mapping/shared/dataset.ts`). The report leaves such
  a value out instead of printing it as an MS4 ID.
- A row with no name or facility type cannot be stored. It is skipped and
  listed in the output (today, one row: `02-SF-0009-01`).
- The file spells Non-Rooftop Disconnection three ways; they share one
  `facility_type`.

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

## Facilities

All three routes need a signed-in, active user (`401` / `403`, as below). An id
that is not a positive integer gets `400`; an unknown one gets `404`.

| route | returns |
| --- | --- |
| `GET /api/facilities` | `facilities`: every facility with `facility_id`, `bmp_number`, `bmp_name`, `type_name`, `latitude`, `longitude`. Coordinates are null when unknown, so the map draws no pin for those. |
| `GET /api/facilities/:id` | The facility's details, plus `inspections`, newest first: `inspection_id`, `inspection_date`, `inspection_type`, `compliance_status`, `category`, `inspector_name`, `has_report`. |
| `GET /api/facilities/:id/template` | `templates` for the facility's type: `template_id`, `category`, `form_fields`. Empty when the type has no form. |

## POST /api/inspections

Records a submitted inspection.

```json
{
  "facility_id": 1,
  "template_id": 1,
  "inspection_date": "2026-10-26",
  "inspection_type": "routine",
  "answers": { "debris_trash": "fail", "plant_health": "pass", "notes": "Trash in inlet" },
  "submission_id": "0b8f4c1e-6a2d-4e5f-9a7b-3c1d2e4f5a6b"
}
```

`answers` is keyed by the template's field ids (see
`src/inspections/README.md`). `inspection_type` is one of `routine`,
`follow-up`, `after-storm`.

`submission_id` is a UUID the app picks for each filled-in form, and repeats
whenever it resends that form. It is optional, but without it a resend after a
lost reply would be saved twice. A submission whose id is already saved gets
the saved inspection back with `200`, and nothing is uploaded or alerted
again. Two copies that arrive at the same moment are saved once, because the
column is unique.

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
5. Reserves the inspection id, renders the report PDF, and uploads it to Box as
   `inspection-<id>-<date>-<upload time>.pdf`, for example
   `inspection-12-2026-11-17-20261117T143005.pdf`. The upload time keeps names
   unique when developers' local databases share one Box folder. If the upload
   fails, it stops here.
6. In one transaction, inserts the inspection with its `box_file_id` (answers go
   in `inspection.responses`, and the `notes` answer also goes in
   `inspection.notes`). When the inspection is non-compliant, it also inserts a
   `pending` alert to `WORK_CONTROL_EMAIL`.

| status | when |
| --- | --- |
| `201` | Saved. Body: `inspection_id`, `compliance_status`, `failed_items`, `alert_id` (null when compliant), `box_file_id`. `Location: /api/inspections/:id`. |
| `200` | This `submission_id` was already saved. Same body and `Location` as its `201`. |
| `400` | Not JSON, over 256 KB, or the wrong shape (including a `submission_id` that is not a UUID). `fields` says which. |
| `401` / `403` | Not signed in / account deactivated. |
| `404` | Facility or template does not exist. |
| `409` | This `submission_id` was already used for a different facility or template. |
| `422` | The template is for another facility type, or the answers fail validation. `fields` maps each problem to a message, e.g. `"answers.debris_trash": "This field is required."` |
| `500` | The stored template is invalid, a failed inspection arrives while `WORK_CONTROL_EMAIL` is unset (it is refused rather than saved without its alert), or the database write failed after the upload. |
| `502` | The report could not be stored in Box: the upload failed, took over 30 seconds, or Box is not configured. Nothing is saved, so the inspector can retry. The cause is in the server log. |

Not done yet: sending the Work Control email, so alerts stay `pending`.

## GET /api/inspections/:id/pdf

Returns an inspection's stored report, fetched from Box, as
`application/pdf` shown inline in the browser and named
`inspection-<id>-<date>.pdf`.

| status | when |
| --- | --- |
| `200` | The PDF. |
| `400` | The id is not a positive integer. |
| `401` / `403` | Not signed in / account deactivated. |
| `404` | No such inspection, or it has no stored report. |
| `502` | Box did not return the file within 30 seconds, refused it, or is not configured. The cause is in the server log. |

## Storing reports in Box

The report is uploaded before the inspection row is written, so a row never
points at a missing file, and a failed upload leaves nothing behind but a gap in
the inspection ids. If the database write fails after the upload, the file stays
in Box with no row. The server logs its Box file id as `orphaned`, and it can be
deleted by hand.

Set these in `.env`:

| variable | use |
| --- | --- |
| `BOX_FOLDER_ID` | Folder the reports go in. |
| `BOX_CLIENT_ID`, `BOX_CLIENT_SECRET` | The Box app, for server authentication. |
| `BOX_USER_ID` or `BOX_ENTERPRISE_ID` | Who the app acts as. |
| `BOX_DEVELOPER_TOKEN` | For local testing only. It lasts 60 minutes and **overrides the client settings** while set, so delete it or replace it when it expires, or every upload fails with a 401 in the server log. |

Restart `pnpm dev` after changing these. To check them without submitting an
inspection (this leaves the file in the Box folder):

```sh
pnpm exec tsx --env-file=.env src/server/scripts/upload-demo.ts <path-to-file>
```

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

The input has no inspection number unless one is passed. The endpoint reserves
the id before making the PDF, so the stored report always shows it.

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

## Mapping and GeoJSON documents

The map reads its BMP master list and its two GeoJSON documents (landcover +
overlay) from the API rather than from bundled files, so an admin can change
them without rebuilding the client. Each is served with an ETag (its content
digest) and a conditional GET answers 304 when nothing changed; an admin upload
replaces the active version and keeps the raw file in Box as history.

| route | returns |
| --- | --- |
| `GET /api/mapping/bmps` | the active BMP master list (content digest, count, facilities) |
| `POST /api/mapping/bmps` | admin: upload a new `.xlsx` master list |
| `GET /api/geo/landcover` · `GET /api/geo/overlay` | the active GeoJSON document |
| `POST /api/geo/upload` | admin: upload a new landcover or overlay GeoJSON |
| `GET /api/health` | `{ ok: true }` — a connectivity probe that reads no DB or Box |
