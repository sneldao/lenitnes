-- 015_market_access_challenges.sql
-- Agentic Markets in-window increment (Dec 2026): HTS access credentials
-- + challenge staking. Additive and idempotent.
-- Built during the ETHGlobal Agentic Markets hacking window; the 014
-- thin slice is pre-window continuity context.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ── HTS access credentials per listing ──
ALTER TABLE market_listings
  ADD COLUMN IF NOT EXISTS access_duration_seconds INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS access_token_id TEXT,
  ADD COLUMN IF NOT EXISTS access_token_created_tx_id TEXT;

CREATE TABLE IF NOT EXISTS market_access_grants (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id        UUID NOT NULL REFERENCES market_listings(id) ON DELETE CASCADE,
  payment_reference TEXT NOT NULL UNIQUE,
  buyer_account_id  TEXT NOT NULL,
  token_id          TEXT NOT NULL DEFAULT '',
  serial_number     BIGINT,
  status            TEXT NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending', 'issued', 'failed', 'expired', 'revoked')),
  valid_from        TIMESTAMPTZ,
  valid_until       TIMESTAMPTZ,
  mint_tx_id        TEXT,
  transfer_tx_id    TEXT,
  error_reason      TEXT,
  metadata          JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Postgres permits multiple NULLs in a UNIQUE; grants stay NULL until issued.
CREATE UNIQUE INDEX IF NOT EXISTS uq_market_access_grants_token_serial
  ON market_access_grants(token_id, serial_number);
CREATE INDEX IF NOT EXISTS idx_market_access_grants_listing
  ON market_access_grants(listing_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_access_grants_buyer
  ON market_access_grants(buyer_account_id, created_at DESC);

-- ── Challenge staking ──
CREATE TABLE IF NOT EXISTS market_challenges (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id           UUID REFERENCES market_sellers(id) ON DELETE SET NULL,
  listing_id          UUID REFERENCES market_listings(id) ON DELETE SET NULL,
  seller_signal_id    UUID REFERENCES market_seller_signals(id) ON DELETE SET NULL,
  claim_hash          TEXT NOT NULL UNIQUE,
  statement           TEXT NOT NULL,
  resolution_criteria JSONB NOT NULL DEFAULT '{}'::jsonb,
  close_time          TIMESTAMPTZ NOT NULL,
  resolution_deadline TIMESTAMPTZ NOT NULL,
  contract_id         TEXT,
  contract_address    TEXT,
  create_tx_id        TEXT,
  status              TEXT NOT NULL DEFAULT 'open'
                        CHECK (status IN ('open', 'closed', 'resolved', 'expired', 'failed')),
  outcome             TEXT CHECK (outcome IN ('yes', 'no', 'invalid')),
  evidence_hash       TEXT,
  resolve_tx_id       TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS market_challenge_positions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  challenge_id      UUID NOT NULL REFERENCES market_challenges(id) ON DELETE CASCADE,
  participant_account_id TEXT NOT NULL,
  participant_evm_address TEXT,
  side              TEXT NOT NULL CHECK (side IN ('yes', 'no')),
  amount_tinybar    BIGINT NOT NULL CHECK (amount_tinybar > 0),
  stake_tx_id       TEXT,
  status            TEXT NOT NULL DEFAULT 'reported'
                      CHECK (status IN ('reported', 'confirmed', 'claimable', 'claimed', 'refunded', 'failed')),
  payout_amount_tinybar BIGINT,
  payout_tx_id      TEXT,
  metadata          JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (challenge_id, participant_account_id, side, stake_tx_id)
);

CREATE INDEX IF NOT EXISTS idx_market_challenges_status
  ON market_challenges(status, close_time);
CREATE INDEX IF NOT EXISTS idx_market_challenge_positions_challenge
  ON market_challenge_positions(challenge_id, created_at DESC);

-- ── Widen market_events for the in-window lifecycle ──
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'market_events_event_type_check') THEN
    ALTER TABLE market_events DROP CONSTRAINT market_events_event_type_check;
  END IF;
  ALTER TABLE market_events ADD CONSTRAINT market_events_event_type_check
    CHECK (event_type IN (
      'seller_registered', 'listing_created', 'terms_changed',
      'signal_published', 'trade_settled',
      'access_token_created', 'access_granted', 'access_grant_failed',
      'buyer_manifest',
      'challenge_created', 'challenge_position_staked',
      'challenge_resolved', 'challenge_payout_claimed'
    ));
END
$$;
