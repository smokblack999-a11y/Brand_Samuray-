BEGIN;

CREATE SCHEMA IF NOT EXISTS samurai_dpp;

CREATE TABLE IF NOT EXISTS samurai_dpp.passports (
  passport_id text PRIMARY KEY,
  schema_version text NOT NULL CHECK (schema_version = 'samurai-dpp-passport/v1'),
  created_at timestamptz NOT NULL,
  current_version integer NOT NULL CHECK (current_version >= 1),
  content_hash char(64) NOT NULL CHECK (content_hash ~ '^[a-f0-9]{64}$')
);

CREATE TABLE IF NOT EXISTS samurai_dpp.passport_versions (
  passport_id text NOT NULL REFERENCES samurai_dpp.passports(passport_id),
  version integer NOT NULL CHECK (version >= 1),
  previous_version_hash char(64) NOT NULL CHECK (previous_version_hash ~ '^[a-f0-9]{64}$'),
  content_hash char(64) NOT NULL CHECK (content_hash ~ '^[a-f0-9]{64}$'),
  actor_id varchar(128) NOT NULL CHECK (length(btrim(actor_id)) > 0),
  created_at timestamptz NOT NULL,
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  PRIMARY KEY (passport_id, version),
  UNIQUE (passport_id, content_hash)
);

CREATE INDEX IF NOT EXISTS passport_versions_created_at_idx
  ON samurai_dpp.passport_versions (passport_id, created_at DESC);

CREATE OR REPLACE FUNCTION samurai_dpp.reject_version_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'DPP_PASSPORT_VERSIONS_APPEND_ONLY';
END;
$$;

DROP TRIGGER IF EXISTS passport_versions_no_update ON samurai_dpp.passport_versions;
CREATE TRIGGER passport_versions_no_update
  BEFORE UPDATE OR DELETE ON samurai_dpp.passport_versions
  FOR EACH ROW EXECUTE FUNCTION samurai_dpp.reject_version_mutation();

COMMIT;
