-- Apply with a privileged migration identity. Runtime role: SELECT and INSERT only.
CREATE TABLE IF NOT EXISTS samurai_checkpoint_authority_records (
  ledger_id TEXT NOT NULL CHECK (length(ledger_id) BETWEEN 1 AND 128),
  authority_sequence BIGINT NOT NULL CHECK (authority_sequence > 0),
  ledger_sequence BIGINT NOT NULL CHECK (ledger_sequence >= 0),
  ledger_head_hash CHAR(64) NOT NULL CHECK (ledger_head_hash ~ '^[a-f0-9]{64}$'),
  previous_checkpoint_hash CHAR(64) NOT NULL CHECK (previous_checkpoint_hash ~ '^[a-f0-9]{64}$'),
  checkpoint_hash CHAR(64) NOT NULL CHECK (checkpoint_hash ~ '^[a-f0-9]{64}$'),
  checkpoint JSONB NOT NULL CHECK (jsonb_typeof(checkpoint) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (ledger_id, authority_sequence),
  UNIQUE (ledger_id, ledger_sequence),
  UNIQUE (ledger_id, checkpoint_hash),
  CHECK ((checkpoint->>'ledgerId') = ledger_id),
  CHECK ((checkpoint->>'authoritySequence')::BIGINT = authority_sequence),
  CHECK ((checkpoint->>'ledgerSequence')::BIGINT = ledger_sequence),
  CHECK ((checkpoint->>'ledgerHeadHash') = ledger_head_hash),
  CHECK ((checkpoint->>'previousCheckpointHash') = previous_checkpoint_hash)
);
CREATE INDEX IF NOT EXISTS samurai_checkpoint_authority_created_at_idx
  ON samurai_checkpoint_authority_records (created_at);
