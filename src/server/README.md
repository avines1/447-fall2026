# The API server

Hono, run inside the Vite dev server for every path under `/api/`
(`vite.config.ts`). It is the only part of the app that talks to PostgreSQL
and Box.

## Layout

| path | what is in it |
| --- | --- |
| `index.ts` | The Hono app: mounts each route group under `/api/` and builds the shared services. |
| `db.ts`, `auth.ts` | The database connection, and who is signed in. |
| `routes/` | One file per route group (`facilities.ts`, `inspections.ts`) with its tests, plus `http.ts`, helpers they share. New routes (admin, invitations) go here. |
| `services/` | Connections to outside services: Box (`box_storage_service.ts`) and email (`email_service.ts`). |
| `alerts/` | The Work Control email for a failed inspection: what it says (`alertEmail.ts`), and sending, recording and retrying it (`sendAlert.ts`). |
| `reports/` | The inspection report PDF. |
| `scripts/` | Scripts run by hand: `sample-pdf.ts`, `upload-demo.ts`, `send-test-email.ts`. |

Seeds and the schema live in `db/` at the repository root.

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
   [Storing reports in Box](#storing-reports-in-box). For email, set
   `EMAIL_TRANSPORT=log` or a Gmail account; see [Sending email](#sending-email).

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
- **Otherwise** the request must carry an Auth0 access token as
  `Authorization: Bearer …` (the browser adds it to every API call after
  sign-in). `auth.ts` checks it was signed by the tenant's key (RS256), issued
  by the tenant, for the API in `src/auth0Config.ts`, and not expired, then
  looks the user up by the email the post-login Action puts in the token
  (`https://umbc-bmp/email`). No token, a bad one, or an email that was never
  added gets `401`; only people added to `app_user` get in.
- **First sign-in.** An invited person (inactive, with an open row in
  `invitations`) is activated and the invitation marked accepted. Someone an
  administrator removed has no open invitation, so they stay inactive and get
  `403`.

Auth0 setup the server relies on (see `src/auth0Config.ts`): an API with the
identifier `https://umbc-bmp-api`, and a post-login Action that runs
`api.accessToken.setCustomClaim('https://umbc-bmp/email', event.user.email)`.

## Managing inspectors (`/api/admin`)

The routes behind the admin's Inspectors screen (`routes/admin.ts`). Every one
needs a signed-in, active administrator: `401` when signed out, `403` otherwise.

| Route | Does |
|---|---|
| `GET /api/admin/users` | Everyone in `app_user`, with `status`: `active`, `invited` (open invitation), or `removed` |
| `POST /api/admin/invitations` `{ name, email, role }` | Adds the person as inactive with an open invitation and emails them how to sign in (`201`, with `emailed: true`, or `emailed: false` and `emailError` if the email failed; they are added either way). The email is stored lowercase. `422` lists bad fields; `409` if the email is already active or invited. Someone removed earlier is invited again with the new name and role. |
| `POST /api/admin/users/:userId/deactivate` | Sets `is_active = false` and cancels any open invitation, so their next sign-in gets `403`. The row stays, so their inspections keep their inspector. `409` for your own account, `404` for an unknown id. |

The email names who added them and links to the app (`APP_URL`, or the
request's origin) with "sign in with Google using this address". Their first
sign-in activates them.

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
7. If the inspection failed, the alert is emailed to Work Control
   ([Work Control alerts](#work-control-alerts)). The inspection is already
   saved, so a failed email does not fail the request.

| status | when |
| --- | --- |
| `201` | Saved. Body: `inspection_id`, `compliance_status`, `failed_items`, `alert_id` and `alert_status` (`sent`, or `failed` / `pending` when the email has not gone yet; both null when compliant), `box_file_id`. `Location: /api/inspections/:id`. |
| `200` | This `submission_id` was already saved. Same body and `Location` as its `201`. |
| `400` | Not JSON, over 256 KB, or the wrong shape (including a `submission_id` that is not a UUID). `fields` says which. |
| `401` / `403` | Not signed in / account deactivated. |
| `404` | Facility or template does not exist. |
| `409` | This `submission_id` was already used for a different facility or template. |
| `422` | The template is for another facility type, or the answers fail validation. `fields` maps each problem to a message, e.g. `"answers.debris_trash": "This field is required."` |
| `500` | The stored template is invalid, a failed inspection arrives while `WORK_CONTROL_EMAIL` is unset (it is refused rather than saved without its alert), or the database write failed after the upload. |
| `502` | The report could not be stored in Box: the upload failed, took over 30 seconds, or Box is not configured. Nothing is saved, so the inspector can retry. The cause is in the server log. |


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

## Sending email

`services/email_service.ts` is the server's one way to send email, through
[nodemailer](https://nodemailer.com/). Failed-inspection alerts to Work Control
and the administrator's invitations both go through it, so they share one
sender address and one set of settings. Don't create a second nodemailer
transport anywhere else.

What was added:

| file | what it is |
| --- | --- |
| `src/server/services/email_service.ts` | `EmailService` (sends), `EmailSender` (the interface routes depend on), `getEmailService()` (the one shared instance, built from `.env` on first use). |
| `src/server/services/email_service.test.ts` | Tests for the settings and for sending. |
| `src/server/scripts/send-test-email.ts` | `pnpm email:test <address>`: logs in and sends one test email. |
| `.env.example` | The email settings, under "Email". |

### Setting up your `.env`

Pick one.

**Print emails instead of sending them** (no account needed). Every email shows
up in the `pnpm dev` console, so you can work on email features without one.

```
EMAIL_TRANSPORT=log
```

**Send real email from a Gmail account.** Each developer uses their own Gmail
and app password. Never share the password or commit it; `.env` is git-ignored.

1. Turn on 2-Step Verification for the Gmail account
   (myaccount.google.com/signinoptions/two-step-verification). App passwords
   need it.
2. Create an app password at **myaccount.google.com/apppasswords** (it is no
   longer listed in the Security menu, so use the link). Name it anything, e.g.
   "Stormwater Map", and copy the 16 characters it shows once.
3. In `.env`:

   ```
   EMAIL_TRANSPORT=smtp
   EMAIL_FROM=UMBC Stormwater Map <you@gmail.com>
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=587
   SMTP_USER=you@gmail.com
   SMTP_PASS=the16characterapppassword
   ```

   `EMAIL_FROM` must be the same Gmail address as `SMTP_USER`; Gmail replaces
   any other address. The name before it is what recipients see.
4. Check it, sending to an address you can read:

   ```sh
   pnpm email:test you@umbc.edu
   ```

   It logs in first, so a wrong password fails before anything is sent. The
   first email may land in spam. Restart `pnpm dev` after changing `.env`.

All the settings:

| variable | use |
| --- | --- |
| `EMAIL_TRANSPORT` | `smtp` to send, or `log` to print each email in the console instead. |
| `EMAIL_FROM` | The sender, e.g. `UMBC Stormwater Map <you@gmail.com>`. Required for `smtp`. |
| `SMTP_HOST`, `SMTP_PORT` | The SMTP server. Gmail: `smtp.gmail.com`, `587`. The port defaults to 587 (STARTTLS). |
| `SMTP_SECURE` | `true` for implicit TLS. Defaults to true only on port 465, so leave it out for Gmail. |
| `SMTP_USER`, `SMTP_PASS` | The account's login. For Gmail this is the app password, not the account password. |

Missing or wrong settings don't stop the app from starting. The error appears
when something tries to send, and it names what is missing.

### Sending an email from a route (invitations, alerts)

Take an `EmailSender` as a route dependency, the way routes take Box storage,
and pass `getEmailService` in `index.ts`. Tests then pass a fake that records
what would have been sent.

```ts
// your route file, in src/server/routes/
import type { EmailSender } from "../services/email_service";

export function createAdminRoutes(deps: {
  getSql: () => Sql;
  resolveUser: ResolveUser;
  getEmail: () => EmailSender;
}) {
  // in a handler:
  await deps.getEmail().send({
    to: invitee.email,
    subject: "You're invited to the UMBC Stormwater Map",
    text: `Hi ${invitee.name},\n\nSign in here: ${link}`, // always give plain text
    html: "…", // optional; escape anything a user typed
  });
}
```

```ts
// index.ts
import { getEmailService } from "./services/email_service";

app.route("/api/admin", createAdminRoutes({ getSql, resolveUser: defaultResolveUser(getSql), getEmail: getEmailService }));
```

```ts
// in a test: nothing is sent
const sent: EmailMessage[] = [];
const getEmail = () => ({
  send: async (m: EmailMessage) => { sent.push(m); return { messageId: "test", accepted: [String(m.to)], rejected: [] }; },
});
```

`send` resolves with the message id and the accepted and rejected addresses.
It throws when the email can't be sent (bad login, server unreachable, no
recipient), and the error never includes the password or the server's reply.
Each send gives up after 30 seconds. Decide what your route does on failure:
for example, keep the invitation row and let the admin resend, rather than
failing the whole request.

## Work Control alerts

When an inspection fails, Work Control gets an email (`alerts/`):

- **What it says:** the BMP's name, MS4 BMP ID, facility type, location (with
  a map link), outfall and drainage area; the inspection number, category,
  type and date; the inspector; every failed item with its MDE remedial
  action; and the inspector's notes. The subject is
  `Failed BMP inspection: <BMP> (<MS4 id>), <date>`. The failed items come from
  the same code as the PDF, so the two always agree.
- **The report:** the PDF is attached. The email also links to
  `<APP_URL>/api/inspections/:id/pdf`, which needs a signed-in user.
- **Who gets it:** the `recipient_email` stored on the alert, which is
  `WORK_CONTROL_EMAIL` when the inspection was saved.

Each alert's row records what happened:

| `status` | meaning |
| --- | --- |
| `pending` | Saved, not emailed yet. |
| `sent` | Emailed; `sent_date` is when. Never sent again. |
| `failed` | The email could not be sent (server down, wrong login, email not configured). Retried. |

**Retries.** The server retries every `pending` and `failed` alert a minute
after it starts and then every 10 minutes, oldest first, 25 per run. A retry
fetches the PDF back from Box; if Box can't return it, the email goes without
the attachment. Each alert row is locked while it is being sent, so the
submission and a retry, or two server processes, never email the same alert
twice. Retries are off, with a warning in the console, when `DATABASE_URL` or
the email settings are missing.

Settings in `.env`:

| variable | use |
| --- | --- |
| `WORK_CONTROL_EMAIL` | Where alerts go. A failed inspection is refused without it. For testing, use your own address. |
| `APP_URL` | The app's address, e.g. `https://stormwater.umbc.edu`, for the report link. Without it the submission uses the address it was sent to, and a retry leaves the link out (the PDF is still attached). |

Plus the email settings in [Sending email](#sending-email).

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
