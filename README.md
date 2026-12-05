# UMBC Stormwater Management Interactive Map

## Getting started

You need Node.js (tested with 24), pnpm, and Docker (for PostgreSQL).

```sh
pnpm install
cp .env.example .env
pnpm dev
```

The app opens at the address Vite prints. The map works with no further setup,
because it reads `public/mapping`. To skip the Auth0 login screen while
developing, put `VITE_SKIP_AUTH=true` in `.env.local`. Production builds ignore
it.

The API needs PostgreSQL and the seed data: follow
[the server's local setup](src/server/README.md#local-setup).

| command | use |
| --- | --- |
| `pnpm dev` | Run the app and API together. |
| `pnpm build` | Type-check and build for production. |
| `pnpm lint` | Run oxlint. |
| `pnpm test:server` | Run the server tests (see [Tests](src/server/README.md#tests)). |
| `pnpm seed:templates`, `pnpm seed:facilities` | Load the seed data. Safe to re-run. |
| `pnpm pdf:sample` | Write sample inspection PDFs to `sample-reports/`. |

## Architecture

How the pieces fit together and how data moves between them.

## Architecture at a glance

```mermaid
flowchart LR
    subgraph Client["Browser (tablet or desktop)"]
        UI["React app<br/>Vite + react-router"]
        MAP["Map view"]
    end

    OSM["OpenStreetMap<br/>tile servers"]
    AUTH["UMBC SSO or<br/>Google OAuth"]
    API["Hono REST API"]
    DB[("PostgreSQL")]
    BOX["Box<br/>PDFs and photos"]
    MAIL["Email to<br/>Work Control"]

    UI --> MAP
    MAP -- "map tiles" --> OSM
    UI -- "sign in" --> AUTH
    UI -- "HTTPS + JSON" --> API
    API -- "verify identity" --> AUTH
    API -- "SQL" --> DB
    API -- "Box REST SDK" --> BOX
    API -- "failure alerts" --> MAIL
```

| Component | Responsibility |
| --- | --- |
| **React app** | Renders the map, BMP menu, inspection form, and admin screens. Never talks to the database or Box directly. |
| **OpenStreetMap** | Supplies background map tiles only. BMP locations come from our database. |
| **Hono API** | The only component that reads or writes PostgreSQL and Box. Enforces roles and business rules. |
| **PostgreSQL** | Source of truth for facilities, templates, users, inspections, attachments, and alerts. |
| **Box** | Stores the generated inspection PDFs and photos. The database only keeps their `box_file_id`. |
| **Email** | Notifies Work Control when an inspection fails so a work order can be submitted. |

## Data flows

### 1. Loading the map and browsing a BMP

```mermaid
sequenceDiagram
    actor User
    participant UI as React app
    participant OSM as OpenStreetMap
    participant API as Hono API
    participant DB as PostgreSQL
    participant Storage as Box

    User->>UI: Open the app and sign in
    UI->>API: GET /api/mapping/bmps
    API->>DB: Select facilities that have coordinates
    DB-->>API: Facility rows
    API-->>UI: JSON list for the pins
    UI->>OSM: Request map tiles
    OSM-->>UI: Tiles
    UI-->>User: Map with one pin per facility

    User->>UI: Tap a pin
    UI->>API: GET /api/facilities/:id
    API->>DB: Facility details and past inspections
    DB-->>API: Rows
    API-->>UI: Data for the BMP menu

    User->>UI: Tap a past inspection
    UI->>API: GET /api/inspections/:id/pdf
    API->>Storage: Fetch the PDF by box_file_id
    Storage-->>API: PDF
    API-->>UI: PDF to display
```

Facilities with no coordinates are stored but have no pin, so the frontend only draws facilities where `latitude` and `longitude` are present.

### 2. Submitting an inspection

```mermaid
sequenceDiagram
    autonumber
    actor Inspector
    participant UI as React app
    participant API as Hono API
    participant DB as PostgreSQL
    participant Storage as Box
    participant Mail as Email service

    Inspector->>UI: Tap a pin, press Submit inspection
    UI->>API: GET /api/facilities/:id/template
    API->>DB: Select the template for the facility type
    DB-->>API: form_fields (JSONB)
    API-->>UI: Template, so the form renders pre-filled
    Inspector->>UI: Complete the checklist, add notes and photos
    UI->>API: POST /api/inspections (form data and photos)
    API->>API: Check session and role, take inspector_id from session
    API->>API: Generate a PDF of the completed form
    API->>Storage: Upload the PDF and photos
    Storage-->>API: box_file_id for each file
    API->>DB: BEGIN, insert inspection and attachments
    alt compliance_status is non-compliant
        API->>DB: Insert alert with status pending
    end
    API->>DB: COMMIT
    opt an alert was created
        API->>Mail: Email Work Control about the failure
        API->>DB: Update alert to sent or failed, set sent_date
    end
    API-->>UI: 201 Created
```

Why it is ordered this way:

- **Box first, database second.** The inspection row is only written once the PDF is safely in Box, so no row ever points at a missing file. If the upload fails, nothing is inserted and the inspector can retry.
- **One transaction.** The inspection, its attachments, and the alert are written together, so a failed inspection can never be saved without its alert.
- **Email after commit.** The alert row exists before the email is sent. If sending fails, the alert stays `pending` or `failed` and a retry job can pick it up. This is how we meet the "100% delivery" reliability requirement.

### 3. Administrator actions

- **Edit a BMP.** The admin taps a pin, presses Edit asset, and the UI calls `PATCH /api/facilities/:id`. The API checks the admin role, updates `facility`, and every other user sees the change the next time they load that facility.
- **Upload the BMP master list.** The admin presses Upload BMP master list, picks an `.xlsx`, and the UI calls `POST /api/mapping/bmps`. The API checks the admin role, parses the workbook, keeps the raw file in Box as a version's history, and swaps the active facility set. A re-upload of the same content is a no-op; a list that already has inspections is refused (409).
- **Upload a map document.** The admin opens the upload menu (a hamburger, top-right) and picks the **landcover** or **overlay** zone, supplies a `.geojson`, and the UI calls `POST /api/geo/upload` with that `kind`. The API archives it in Box and makes it the active document for that kind. The map reads both from `GET /api/geo/landcover` and `GET /api/geo/overlay` (ETag / `304`), so a new export draws on the next load.
- **Manage inspectors.** Adding an inspector inserts an `app_user` row. Removing one sets `is_active = false` instead of deleting the row, which revokes access immediately while preserving the inspections they submitted.
- **Annual report.** A query over `inspection` grouped by facility and year. There is no separate reports table.

### 4. Loading the initial BMP data

Seeding is done by the scripts in `db/seeds`, and both are safe to re-run because they leave existing rows alone.

- **`pnpm seed:templates`** loads the facility types that have a form, and their inspection templates.
- **`pnpm seed:facilities`** loads `public/mapping/bmp_data.json` into `facility_type` and `facility`.

What the facility seed does:

- **`bmp_number` is the MS4 BMP ID when there is one.** The file has none today, so each facility gets a marked `UNASSIGNED-<map id>` value, which also joins it to its map pin.
- **BMPs with no coordinates are still added**, with NULL latitude and longitude.
- **A row with no name or facility type is skipped** and listed in the output.

UMBC's original spreadsheet has the real MS4 BMP IDs, but it is not in this repository. See `src/server/README.md` for details.

## Where data lives

| Data | Stored in | Notes |
| --- | --- | --- |
| BMP details (name, type, outfall, drainage area, location) | PostgreSQL `facility`, `facility_type` | Seeded from `bmp_data.json`, edited by admins through the API; served to the map via `GET /api/mapping/bmps` (active version) |
| Inspection record (who, when, status, notes, checklist answers) | PostgreSQL `inspection` | Answers are in `responses` (JSONB, keyed by form field id). Never edited or deleted after submission |
| Completed inspection form | Box (PDF) | Referenced by `inspection.box_file_id` |
| Photos | Box | Referenced by `attachment.box_file_id` |
| Form definitions | PostgreSQL `inspection_template.form_fields` | JSONB, used to render forms dynamically |
| Failure alerts | PostgreSQL `alert` | Tracks pending, sent, or failed delivery |
| Users and roles | PostgreSQL `app_user` | `inspector` or `admin`, deactivated rather than deleted |
| Map background | OpenStreetMap tile servers | Not stored by us |

## Data model

```mermaid
erDiagram
    FACILITY_TYPE ||--o{ FACILITY : classifies
    FACILITY_TYPE ||--o{ INSPECTION_TEMPLATE : "has templates"
    FACILITY ||--o{ INSPECTION : "is inspected in"
    INSPECTION_TEMPLATE ||--o{ INSPECTION : "is used by"
    APP_USER ||--o{ INSPECTION : performs
    APP_USER ||--o{ LOGIN_SESSION : has
    INSPECTION ||--o{ ATTACHMENT : has
    INSPECTION ||--o{ ALERT : triggers

    FACILITY {
        int facility_id PK
        int type_id FK
        text bmp_number UK
        text bmp_name
        text asset_tag
        text description
        text outfall_point
        text drainage_area_code
        numeric latitude
        numeric longitude
    }
    INSPECTION {
        int inspection_id PK
        int facility_id FK
        int template_id FK
        int inspector_id FK
        date inspection_date
        text inspection_type
        text compliance_status
        text notes
        jsonb responses
        text box_file_id
    }
    ALERT {
        int alert_id PK
        int inspection_id FK
        text recipient_email
        timestamptz sent_date
        text status
    }
```

The full definition is in `db/schema.sql`.

## Design rules

1. **One source of truth.** All users read and write the same PostgreSQL database through the API. Browsers do not keep their own copy of facility data.
2. **The API is the only door.** The frontend never connects to PostgreSQL or Box directly.
3. **Submitted inspections are immutable.** This is enforced in the API by not exposing edit or delete routes for them.
4. **The server decides who the inspector is.** `inspector_id` is taken from the authenticated session, never from the request body.
5. **Roles are enforced on the server.** Only admins can edit facilities, manage users, or run reports.
6. **Users are deactivated, not deleted.** This keeps inspection history intact.
7. **Secrets stay out of git.** Database URL and Box credentials go in `.env`, which is git-ignored.
