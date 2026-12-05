import { pool } from './pool.js';

/**
 * Idempotent follow-up migrations. Each statement is wrapped in
 * `IF NOT EXISTS` (where Postgres supports it) so re-running this
 * script is safe.
 *
 * New migrations should be added to the bottom of this file. They will
 * be applied in order on `npm run migrate --workspace=@lenitnes/api`.
 *
 * Note: `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` requires Postgres
 * 9.6+, which is universally available on Supabase / Railway / Azure
 * PostgreSQL Flexible Server. If you target an older Postgres, write
 * the migration in a `DO $$ BEGIN ... EXCEPTION WHEN ...` block
 * instead.
 */
const MIGRATIONS: string[] = [
  // ── 0001: Add `viewed_at` + `viewed_by` to signals ──
  // Introduced so the dashboard could distinguish a fresh, unread
  // signal from an old one the user had opened. Post-pivot (0003)
  // the users table is dropped and these columns are removed.
  //
  // Gated on `users` table existence so a fresh post-pivot DB
  // doesn't fail this migration on the FK reference. The 0003
  // migration cleans up regardless.
  `
  DO $$
  BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'users') THEN
      ALTER TABLE signals
        ADD COLUMN IF NOT EXISTS viewed_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS viewed_by UUID REFERENCES users(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_signals_unviewed
        ON signals(monitor_id, detected_at DESC)
        WHERE is_heartbeat = false AND viewed_at IS NULL;
    END IF;
  END
  $$;
  `,

  // ── 0003: Pivot to zero-headcount operator (Day 2) ──
  // Full SQL lives at db/migrations/003_pivot.sql. Inlined here
  // because the runner reads a hardcoded array (see apps/api/src/db/migrate.ts).
  //
  // Drops user-owned tables, drops user_id / hbar_balance / cost_per_check /
  // escrow_account_id from monitors, nullifies orders.rule_id FK, adds
  // agent_scores + treasury_wallets. Idempotent — safe to re-run.
  `
  DROP TABLE IF EXISTS webhook_deliveries CASCADE;
  DROP TABLE IF EXISTS signal_comments CASCADE;
  DROP TABLE IF EXISTS rules CASCADE;
  DROP TABLE IF EXISTS waitlist CASCADE;
  DROP TABLE IF EXISTS users CASCADE;
  ALTER TABLE signals DROP COLUMN IF EXISTS viewed_at;
  ALTER TABLE signals DROP COLUMN IF EXISTS viewed_by;
  ALTER TABLE audit_logs DROP COLUMN IF EXISTS user_id;
  ALTER TABLE monitors DROP COLUMN IF EXISTS user_id CASCADE;
  ALTER TABLE monitors DROP COLUMN IF EXISTS hbar_balance;
  ALTER TABLE monitors DROP COLUMN IF EXISTS cost_per_check;
  ALTER TABLE monitors DROP COLUMN IF EXISTS escrow_account_id;
  DROP INDEX IF EXISTS idx_monitors_user_id;
  DROP INDEX IF EXISTS idx_audit_logs_user_id;
  DROP INDEX IF EXISTS idx_signals_unviewed;
  ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_rule_id_fkey;
  ALTER TABLE orders ALTER COLUMN rule_id DROP NOT NULL;
  CREATE TABLE IF NOT EXISTS agent_scores (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    signal_id            UUID NOT NULL REFERENCES signals(id) ON DELETE CASCADE,
    rubric_version       TEXT NOT NULL,
    conviction           INTEGER NOT NULL CHECK (conviction BETWEEN 0 AND 100),
    thesis               TEXT NOT NULL,
    recommended_action   TEXT NOT NULL CHECK (recommended_action IN ('long', 'short', 'none')),
    confidence_band      TEXT NOT NULL CHECK (confidence_band IN ('low', 'mid', 'high')),
    raw_response         JSONB NOT NULL,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS idx_agent_scores_signal ON agent_scores(signal_id);
  CREATE INDEX IF NOT EXISTS idx_agent_scores_conviction ON agent_scores(conviction DESC);
  CREATE INDEX IF NOT EXISTS idx_agent_scores_created_at ON agent_scores(created_at DESC);
  CREATE TABLE IF NOT EXISTS treasury_wallets (
    chain      TEXT PRIMARY KEY,
    address    TEXT NOT NULL,
    label      TEXT,
    is_active  BOOLEAN NOT NULL DEFAULT true
  );
  `,

  // ── 0004: Agent rubric v2 — Hedera-aware fields ──
  // The agent now produces a tamper-evident dispatch (its own
  // first-person words, anchored on HCS) and a proof_action
  // (whether to create a dedicated topic for the highest-
  // conviction calls). Older rows keep hcs_dispatch=NULL and
  // proof_action='standard' — the application code handles
  // both shapes.
  //
  // The signals table gains hedera_dedicated_topic_id for when
  // the agent's proof_action is 'dedicated_topic' — stores the
  // newly-created topic ID so the signal page can link to it
  // alongside the main HCS message.
  `
  ALTER TABLE agent_scores
    ADD COLUMN IF NOT EXISTS hcs_dispatch TEXT,
    ADD COLUMN IF NOT EXISTS proof_action TEXT NOT NULL DEFAULT 'standard';
  ALTER TABLE signals
    ADD COLUMN IF NOT EXISTS hedera_dedicated_topic_id TEXT;
  `,

  // ── 0007: x402_payments ledger ──
  // Every settled x402 micropayment (HBAR on Hedera). The
  // payment_reference (UUID in the HBAR transfer memo) is UNIQUE →
  // replay protection. Full SQL mirrors db/migrations/007_x402_payments.sql.
  `
  CREATE TABLE IF NOT EXISTS x402_payments (
    id                   TEXT PRIMARY KEY,
    payment_reference    TEXT NOT NULL UNIQUE,
    resource             TEXT NOT NULL,
    scheme               TEXT NOT NULL DEFAULT 'exact-hedera',
    network              TEXT NOT NULL DEFAULT 'hedera:testnet',
    asset                TEXT NOT NULL DEFAULT 'HBAR',
    amount_tinybar       BIGINT NOT NULL,
    payer                TEXT NOT NULL,
    payee                TEXT NOT NULL,
    hedera_tx_id         TEXT NOT NULL,
    hcs_tx_id            TEXT,
    hashscan_url         TEXT NOT NULL,
    hcs_hashscan_url     TEXT,
    settlement_status    TEXT NOT NULL DEFAULT 'settled',
    error_reason         TEXT,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS idx_x402_payments_created_at
    ON x402_payments (created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_x402_payments_payer
    ON x402_payments (payer);
  `,

  // ── 0009: science vertical — widen agent action space + literature ──
  // LENITNES[science] adds two agent actions on top of the crypto trading
  // triplet: 'alert' (flag a validity-threatening change) and
  // 'investigate' (corroborate against literature, then decide). Widen
  // the CHECK so saveAgentScore can persist science verdicts. Also add a
  // `literature` JSONB column for the corroborating refs the rubric v6
  // agent returns (title/doi/year/source). Older rows keep
  // literature=NULL. The CHECK must be dropped + re-added; guarded by
  // a DO block so re-runs are no-ops.
  `
  DO $$
  BEGIN
    IF EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'agent_scores_recommended_action_check'
    ) THEN
      ALTER TABLE agent_scores
        DROP CONSTRAINT agent_scores_recommended_action_check;
    END IF;
    ALTER TABLE agent_scores
      ADD CONSTRAINT agent_scores_recommended_action_check
      CHECK (recommended_action IN ('long', 'short', 'none', 'alert', 'investigate'));
  END
  $$;
  ALTER TABLE agent_scores ADD COLUMN IF NOT EXISTS literature JSONB;
  `,

  // ── 0011: science evaluation cohorts + adjudicated events ──
  // Retrospective replays must never inflate the prospective live record.
  // An event only counts toward precision after explicit adjudication.
  `
  ALTER TABLE signals
    ADD COLUMN IF NOT EXISTS evaluation_mode TEXT NOT NULL DEFAULT 'live';
  ALTER TABLE signals DROP CONSTRAINT IF EXISTS signals_evaluation_mode_check;
  ALTER TABLE signals ADD CONSTRAINT signals_evaluation_mode_check
    CHECK (evaluation_mode IN ('live', 'replay'));
  ALTER TABLE signal_outcomes
    ADD COLUMN IF NOT EXISTS event_source_url TEXT,
    ADD COLUMN IF NOT EXISTS event_match_status TEXT NOT NULL DEFAULT 'unreviewed';
  ALTER TABLE signal_outcomes DROP CONSTRAINT IF EXISTS signal_outcomes_event_match_status_check;
  ALTER TABLE signal_outcomes ADD CONSTRAINT signal_outcomes_event_match_status_check
    CHECK (event_match_status IN ('unreviewed', 'candidate', 'confirmed', 'rejected'));
  CREATE INDEX IF NOT EXISTS idx_signals_evaluation_mode ON signals(evaluation_mode);
  CREATE INDEX IF NOT EXISTS idx_signal_outcomes_match_status
    ON signal_outcomes(event_match_status) WHERE event_kind IS NOT NULL;
  `,

  // ── 0012: canonical public science domain ──
  // Convert monitors created under the prototype `bio` label and
  // tighten the domain constraint. API handlers still accept bio as
  // a compatibility alias for old bookmarks and integrations.
  `
  ALTER TABLE monitors DROP CONSTRAINT IF EXISTS monitors_domain_check;
  UPDATE monitors SET domain = 'science' WHERE domain = 'bio';
  ALTER TABLE monitors ADD CONSTRAINT monitors_domain_check
    CHECK (domain IN ('code', 'science'));
  `,

  // ── 014: agentic market — seller/listing registry + market events ──
  // Mirrors db/migrations/014_agentic_market.sql. Additive and idempotent.
  `
-- 014_agentic_market.sql
-- Agentic Markets thin slice: seller registry, payable listings,
-- marketplace-hosted seller signals, and HCS-auditable market events.
-- Additive and idempotent.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- The x402 ledger originally lives in migration 007. Recreate it here
-- with IF NOT EXISTS so this migration is safe on databases where the
-- earlier manual migration was skipped; existing tables are untouched.
CREATE TABLE IF NOT EXISTS x402_payments (
  id                   TEXT PRIMARY KEY,
  payment_reference    TEXT NOT NULL UNIQUE,
  resource             TEXT NOT NULL,
  scheme               TEXT NOT NULL DEFAULT 'exact-hedera',
  network              TEXT NOT NULL DEFAULT 'hedera:testnet',
  asset                TEXT NOT NULL DEFAULT 'HBAR',
  amount_tinybar       BIGINT NOT NULL,
  payer                TEXT NOT NULL,
  payee                TEXT NOT NULL,
  hedera_tx_id         TEXT NOT NULL,
  hcs_tx_id            TEXT,
  hashscan_url         TEXT NOT NULL,
  hcs_hashscan_url     TEXT,
  settlement_status    TEXT NOT NULL DEFAULT 'settled',
  error_reason         TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS market_sellers (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug              TEXT NOT NULL UNIQUE,
  name              TEXT NOT NULL,
  description       TEXT NOT NULL DEFAULT '',
  payee_account_id  TEXT NOT NULL,
  api_key_hash      TEXT NOT NULL UNIQUE,
  hcs_topic_id      TEXT,
  homepage_url      TEXT,
  metadata          JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS market_listings (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id      UUID NOT NULL REFERENCES market_sellers(id) ON DELETE CASCADE,
  slug           TEXT NOT NULL UNIQUE,
  title          TEXT NOT NULL,
  description    TEXT NOT NULL DEFAULT '',
  -- Exact atomic price: 1 HBAR = 100,000,000 tinybar. Avoids float rounding
  -- at the payment boundary.
  price_tinybar  BIGINT NOT NULL CHECK (price_tinybar > 0),
  asset          TEXT NOT NULL DEFAULT 'HBAR' CHECK (asset = 'HBAR'),
  mime_type      TEXT NOT NULL DEFAULT 'application/json',
  output_schema  JSONB NOT NULL DEFAULT '{}'::jsonb,
  active         BOOLEAN NOT NULL DEFAULT true,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS market_seller_signals (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id      UUID NOT NULL REFERENCES market_sellers(id) ON DELETE CASCADE,
  listing_id     UUID NOT NULL REFERENCES market_listings(id) ON DELETE CASCADE,
  title          TEXT NOT NULL,
  summary        TEXT,
  payload        JSONB NOT NULL DEFAULT '{}'::jsonb,
  detected_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  hcs_tx_id      TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS market_events (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type         TEXT NOT NULL CHECK (event_type IN
                       ('seller_registered', 'listing_created', 'terms_changed',
                        'signal_published', 'trade_settled')),
  seller_id          UUID REFERENCES market_sellers(id) ON DELETE SET NULL,
  listing_id         UUID REFERENCES market_listings(id) ON DELETE SET NULL,
  seller_signal_id   UUID REFERENCES market_seller_signals(id) ON DELETE SET NULL,
  payment_reference  TEXT,
  hcs_status         TEXT NOT NULL DEFAULT 'pending'
                       CHECK (hcs_status IN ('pending', 'anchored', 'failed', 'skipped')),
  hcs_tx_id          TEXT,
  hcs_error          TEXT,
  payload            JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  notarized_at       TIMESTAMPTZ
);

ALTER TABLE x402_payments
  ADD COLUMN IF NOT EXISTS seller_id UUID REFERENCES market_sellers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS listing_id UUID REFERENCES market_listings(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_market_sellers_created ON market_sellers(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_listings_seller ON market_listings(seller_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_listings_active ON market_listings(active, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_seller_signals_seller ON market_seller_signals(seller_id, detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_seller_signals_listing ON market_seller_signals(listing_id, detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_events_type ON market_events(event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_events_seller ON market_events(seller_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_events_payment ON market_events(payment_reference) WHERE payment_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_x402_payments_seller ON x402_payments(seller_id) WHERE seller_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_x402_payments_listing ON x402_payments(listing_id) WHERE listing_id IS NOT NULL;

  `,

  // ── 015: HTS access grants + challenge staking (Agentic Markets in-window) ──
  // Mirrors db/migrations/015_market_access_challenges.sql. Additive and idempotent.
  `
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

CREATE UNIQUE INDEX IF NOT EXISTS uq_market_access_grants_token_serial
  ON market_access_grants(token_id, serial_number);
CREATE INDEX IF NOT EXISTS idx_market_access_grants_listing
  ON market_access_grants(listing_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_access_grants_buyer
  ON market_access_grants(buyer_account_id, created_at DESC);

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
  `,
];

async function migrate() {
  for (const sql of MIGRATIONS) {
    try {
      await pool.query(sql);
      // Show only the first line of each migration for readable logs.
      const summary = sql.replace(/\s+/g, ' ').slice(0, 80);
      console.log(`✓ ${summary}\u2026`);
    } catch (err) {
      console.error(`✗ Migration failed:\n  ${sql}\n  Reason:`, err);
      throw err;
    }
  }
  await pool.end();
}

migrate().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
