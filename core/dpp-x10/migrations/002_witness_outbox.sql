BEGIN;

CREATE TABLE IF NOT EXISTS samurai_dpp.witness_outbox (
  event_id text PRIMARY KEY,
  passport_id text NOT NULL,
  passport_version integer NOT NULL CHECK (passport_version >= 1),
  content_hash char(64) NOT NULL CHECK (content_hash ~ '^[a-f0-9]{64}$'),
  previous_content_hash char(64) NOT NULL CHECK (previous_content_hash ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'PROCESSING', 'ANCHORED', 'CONFLICT', 'ROLLBACK_DETECTED')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  witness_receipt jsonb,
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (passport_id, passport_version),
  FOREIGN KEY (passport_id, passport_version)
    REFERENCES samurai_dpp.passport_versions(passport_id, version)
);

CREATE INDEX IF NOT EXISTS witness_outbox_dispatch_idx
  ON samurai_dpp.witness_outbox (available_at, created_at)
  WHERE status IN ('PENDING', 'PROCESSING');

CREATE OR REPLACE FUNCTION samurai_dpp.reject_witness_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'DPP_WITNESS_OUTBOX_EVENT_IMMUTABLE';
  END IF;
  IF NEW.event_id IS DISTINCT FROM OLD.event_id
     OR NEW.passport_id IS DISTINCT FROM OLD.passport_id
     OR NEW.passport_version IS DISTINCT FROM OLD.passport_version
     OR NEW.content_hash IS DISTINCT FROM OLD.content_hash
     OR NEW.previous_content_hash IS DISTINCT FROM OLD.previous_content_hash
     OR NEW.payload IS DISTINCT FROM OLD.payload
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'DPP_WITNESS_OUTBOX_EVENT_IMMUTABLE';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS witness_outbox_event_immutable ON samurai_dpp.witness_outbox;
CREATE TRIGGER witness_outbox_event_immutable
  BEFORE UPDATE OR DELETE ON samurai_dpp.witness_outbox
  FOR EACH ROW EXECUTE FUNCTION samurai_dpp.reject_witness_event_mutation();

COMMIT;
