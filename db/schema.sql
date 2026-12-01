BEGIN;

-- ---------------------------------------------------------------
-- Facility type: category of BMP (determines which templates apply)
-- ---------------------------------------------------------------
CREATE TABLE facility_type (
    type_id    INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    type_name  TEXT NOT NULL UNIQUE
);

-- ---------------------------------------------------------------
-- Facility: one row per BMP
-- ---------------------------------------------------------------
CREATE TABLE facility (
    facility_id         INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    type_id             INTEGER NOT NULL REFERENCES facility_type (type_id),
    bmp_number          TEXT NOT NULL UNIQUE,   -- MS4 BMP ID, e.g. UMBC92BMP0001
    bmp_name            TEXT NOT NULL,          -- label on the map, e.g. Library Pond
    asset_tag           TEXT,                   -- may not exist for every facility
    description         TEXT,                   -- location details, notable features
    outfall_point       TEXT,                   -- e.g. A
    drainage_area_code  TEXT,                   -- e.g. A1
    latitude            NUMERIC(9,6) CHECK (latitude  BETWEEN -90  AND 90),
    longitude           NUMERIC(9,6) CHECK (longitude BETWEEN -180 AND 180)
);
CREATE INDEX idx_facility_type ON facility (type_id);

-- ---------------------------------------------------------------
-- Inspection template: defines the dynamic form per facility type
-- ---------------------------------------------------------------
CREATE TABLE inspection_template (
    template_id  INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    type_id      INTEGER NOT NULL REFERENCES facility_type (type_id),
    category     TEXT NOT NULL,
    form_fields  JSONB NOT NULL DEFAULT '{}'::jsonb  -- renders the form dynamically
);
CREATE INDEX idx_template_type ON inspection_template (type_id);

-- ---------------------------------------------------------------
-- Users ("user" is a reserved word in Postgres, so the table is app_user)
-- ---------------------------------------------------------------
CREATE TABLE app_user (
    user_id        INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name           TEXT NOT NULL,
    email          TEXT NOT NULL UNIQUE,
    is_invited     BOOLEAN NOT NULL DEFAULT TRUE, -- if the user is invited, they are initialized in the table when they are invited
    role           TEXT NOT NULL DEFAULT 'inspector'
                   CHECK (role IN ('inspector', 'admin')),
    is_active      BOOLEAN NOT NULL DEFAULT FALSE,  -- deactivate, don't delete
    last_login_at  TIMESTAMPTZ
);

-- ---------------------------------------------------------------
-- Invitations: one invitation sent to a new inspector or administrator
-- ---------------------------------------------------------------
CREATE TABLE invitations (
    invitation_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id       INTEGER NOT NULL REFERENCES app_user(user_id), -- connects the invitation with the user for authentication
    token_hash    VARCHAR(64) NOT NULL UNIQUE, -- Never store plaintext login tokens
    accepted_at   TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------
-- Inspection: one submitted inspection of one facility
-- ---------------------------------------------------------------
CREATE TABLE inspection (
    inspection_id      INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    facility_id        INTEGER NOT NULL REFERENCES facility (facility_id),
    template_id        INTEGER NOT NULL REFERENCES inspection_template (template_id),
    inspector_id       INTEGER NOT NULL REFERENCES app_user (user_id),
    inspection_date    DATE NOT NULL DEFAULT CURRENT_DATE,
    inspection_type    TEXT NOT NULL,             -- e.g. routine, follow-up
    compliance_status  TEXT NOT NULL
                       CHECK (compliance_status IN ('compliant', 'non-compliant')),
    notes              TEXT,
    responses          JSONB NOT NULL DEFAULT '{}'::jsonb,  -- checklist answers keyed by form field id
    box_file_id        TEXT,                      -- reference only; PDF lives in Box
    submission_id      UUID UNIQUE                -- chosen by the app; a resent submission is saved once
);
CREATE INDEX idx_inspection_facility  ON inspection (facility_id, inspection_date DESC);
CREATE INDEX idx_inspection_inspector ON inspection (inspector_id);

-- ---------------------------------------------------------------
-- Login session
-- ---------------------------------------------------------------
CREATE TABLE login_session (
    session_id   INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id      INTEGER NOT NULL REFERENCES app_user (user_id),
    login_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    logout_at    TIMESTAMPTZ,                      -- NULL while session is active
    device_type  TEXT                              -- e.g. desktop, tablet
);
CREATE INDEX idx_session_user ON login_session (user_id);

-- ---------------------------------------------------------------
-- Attachment: photos/PDFs belonging to an inspection (stored in Box)
-- ---------------------------------------------------------------
CREATE TABLE attachment (
    attachment_id    INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    inspection_id    INTEGER NOT NULL REFERENCES inspection (inspection_id),
    box_file_id      TEXT NOT NULL,
    attachment_type  TEXT NOT NULL                 -- e.g. photo, pdf
);
CREATE INDEX idx_attachment_inspection ON attachment (inspection_id);

-- ---------------------------------------------------------------
-- Alert: email sent to Work Control when an inspection fails
-- ---------------------------------------------------------------
CREATE TABLE alert (
    alert_id         INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    inspection_id    INTEGER NOT NULL REFERENCES inspection (inspection_id),
    recipient_email  TEXT NOT NULL,
    sent_date        TIMESTAMPTZ,                  -- NULL until sent
    status           TEXT NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'sent', 'failed'))
);
CREATE INDEX idx_alert_inspection ON alert (inspection_id);
CREATE INDEX idx_alert_status ON alert (status);

COMMIT;
