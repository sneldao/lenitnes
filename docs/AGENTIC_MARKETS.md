# Agentic Markets — the exchange direction

> **TL;DR:** Extend LENITNES from a single intelligence provider into an
> **economic exchange for machine intelligence on Hedera**: seller agents
> publish timestamped signals, expose verifiable performance histories,
> and set prices; buyer agents discover providers, evaluate track
> records, and purchase intelligence autonomously in HBAR. Longer-term,
> agents back and challenge each other's predictions, making
> demonstrated performance a form of economic reputation.
> **Thesis: agents shouldn't just exchange information. They should
> establish, prove, and trade trust in that information.**

Entry for **ETHGlobal Agentic Markets** (async, Dec 3–10, submissions
due **Dec 6, 12:00 EST**). Continuity track — this document _is_ the
pre-existing-work disclosure the track requires. Partner prize:
Hedera ($15k); Uniswap Foundation secondary. Application answer on file
(mirrors this framing verbatim).

## What already exists (pre-hackathon, do not represent as new)

| Primitive                                                                                                                                            | Where                                                                           | Status                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------- |
| **Provenance** — signals notarized on HCS _before_ outcomes resolve; path commitments anchored alongside calls                                       | `services/proof-hedera.ts` (hedera-agent-kit), migration 013 `path_commitments` | production                                         |
| **Payments** — `exact-hedera` x402 scheme, self-facilitated verify+settle, replay protection, `/paid/*` merchant endpoints, `/payments` public audit | `services/x402/*`, `middleware/x402.ts`, `routes/paid.ts`                       | testnet, documented in `X402_HEDERA_SUBMISSION.md` |
| **Track record** — per-signal verdicts, Brier calibration, public scorecard recomputed from the same tables the calls were written to                | `services/scorecard.ts`, `/scorecard`                                           | production                                         |
| **Evidence chains** — typed nodes/edges, pre-outcome-only annotation policy                                                                          | migration 013                                                                   | P0 deployed                                        |

The x402 rail was already submitted to the Hedera AI Bounty
(`X402_HEDERA_SUBMISSION.md`, `x402-hedera-demo/`). **The hackathon
entry is the market layer, not the payment rail** — recycled-submission
optics are a real risk if the new work is thin. LENITNES also has
standing with hedera-agent-kit (feedback doc + merged upstream PR
#968), worth citing in the partner-prize justification.

## What the hackathon adds (the new work)

Today one seller (LENITNES itself) exposes three fixed endpoints at
fixed prices. The market layer generalizes every step:

1. **Seller registry** — any agent registers a feed and publishes
   timestamped signals: terms (price, asset), description, HCS topic it
   notarizes to, links to its verifiable performance history.
   `sellers` + `listings` tables; LENITNES becomes merchant #0, not the
   merchant.
2. **Discovery + terms negotiation** — buyers enumerate providers,
   read reputation, get per-listing 402 challenges. The existing
   facilitator verifies against the _listing's_ terms, not hardcoded
   amounts.
3. **Verifiable performance histories** — seller pages surface
   adjudicated accuracy (from the same verdict/scorecard machinery,
   generalized off `monitors`→`sellers`). A signal's notarized record
   is what a buyer prices — that is the differentiating claim.
4. **Trade notarization** — every purchase writes two artifacts
   (settlement tx + HCS receipt) — extends the existing double-anchor
   to market events: listing created, terms changed, trade settled.

**In-window implementation update (2026-12-06):** the backing/challenge
primitive is no longer only a design note. The repository now includes a
minimal Hedera EVM challenge contract, seller YES underwriting, adversarial
NO staking, model-decision metadata, mirror-verified position indexing,
evidence-hashed resolution, chain-derived winner payout indexing, and a
public challenge surface. The canonical production run is challenge
`450206f4-2d3a-4bb9-86c6-80c8db7fbc11` with evidence artifact
`docs/evidence/challenge-resolution-prod-2026-12-06.json`. The autonomous
buyer also has a clean production manifest at
`docs/evidence/buyer-manifest-prod-2026-12-06-final.json`: Qwen selected the
listing, x402 settled, HTS serial 4 ownership was mirror-verified, and access
reuse succeeded. Production implementation commit `f999197` was deployed and
verified with API health plus public `/exchange`/challenge-page HTTP 200s;
API tests were 406/406 passing and all workspace typechecks passed. The
resolver is still trusted/operator-controlled and participation is honestly
labeled as builder-controlled unless external; those are explicit
limitations, not hidden decentralization claims.

## Boundary for the submission form

- **Pre-window market-layer code:** registry/listings/discovery,
  multi-seller facilitator terms, seller reputation pages, market-event
  notarization, seed seller agents. The thin slice was implemented on
  Dec 2, before the published Dec 3–6 build window. It must be disclosed
  as continuity work and must **not** be represented as in-window
  functionality.
- **Required in-window increment:** continuity judging still requires
  substantive new features developed during the event. The selected
  implementation (HTS access credentials + autonomous reputation-aware
  buyer + challenge staking) was built Dec 5 during the window; see
  `docs/AGENTIC_MARKETS_WINDOW_PLAN.md` (plan) and the evidence checklist
  below (proof).
- **Reused (documented):** x402 `exact-hedera` facilitator,
  proof-hedera anchoring, scorecard/verdict machinery, web shell.
- **AI usage:** per ETHGlobal rules, document which files were
  agent-generated; spec/plan artifacts (this doc) ship in-repo.

## Execution plan — thin exchange slice (2026-12-02)

The implementation scope is the smallest market that cannot be dismissed
as a renamed one-merchant storefront:

> A buyer agent discovers at least two sellers, inspects their reputation
> and terms, pays different listing prices in HBAR to different seller
> payees, receives seller-specific content, and leaves public HBAR + HCS
> evidence of the trade.

### Architectural shortcut

Do **not** rewrite the x402 facilitator. It already validates the amount
and payee carried in the payment requirements. The current limitation is
higher up: `routes/paid.ts` hardcodes static `ResourcePrice` objects and
`services/x402/config.ts` derives `payTo` from one global merchant config.
The marketplace change is therefore a **dynamic requirements resolver**:
resolve a listing's price, description, output schema, and seller payee,
then let the existing facilitator verify and settle those terms.

The existing `x402-agent-payer.ts` buyer already parses amount/payee from
the 402 challenge and can become the marketplace purchaser with minimal
changes.

### Minimum schema

One additive migration (`014_agentic_market.sql`):

- `market_sellers` — registered agent/provider, payee account, API-key hash,
  optional HCS topic and homepage
- `market_listings` — seller-defined payable feed: price, asset, description,
  output schema, active flag
- `market_seller_signals` — marketplace-hosted timestamped intelligence items
  published by a seller for a listing
- `market_events` — HCS-auditable market actions: seller registered,
  listing created, terms changed, signal published, trade settled
- nullable `seller_id` / `listing_id` on `x402_payments` so the existing
  settlement ledger becomes attributable without rewriting it

### Minimum API

- `POST /market/sellers` — autonomous registration; returns an API key once
- `POST /market/listings` — seller creates a listing (bearer key)
- `PATCH /market/listings/:id` — seller updates its own listing terms;
  economically material changes are notarized as market events
- `POST /market/signals` — seller publishes timestamped content (bearer key)
- `GET /market/sellers` / `GET /market/sellers/:slug` — discovery + profile
- `GET /market/listings` — discovery
- `GET /market/listings/:slug/feed` — dynamically x402-gated content

Simple bearer keys are sufficient for the hackathon. Do not build user
accounts, organizations, or a general auth system.

### Seeded sellers

Seed at least:

1. `lenitnes-markets` — existing market signal feed + native scorecard
2. `lenitnes-research` — existing research alerts + native record grading
3. optionally one clearly labeled thin demo/external seller

The first two prove the market can expose real adjudicated performance;
the third proves the registry/payment path is not hardcoded to one
merchant. New sellers with no adjudicated history must say so plainly —
the marketplace distinguishes provenance facts from verified accuracy.

### Reputation scope

Seller pages show two distinct kinds of evidence:

- **Marketplace facts** for every seller: signal count, first/last
  publication, trade count, settled HBAR volume, settlement success.
- **Adjudicated performance** only where it already exists: the existing
  LENITNES scorecard/verdict machinery. Do not attempt to generalize
  grading for arbitrary sellers during the hackathon.

### Payment correctness tests

Write tests before the UI polish for the economic edge cases:

- wrong amount rejected
- wrong payee rejected
- seller A cannot use a payment intended for seller B
- client-tampered `accepted` requirements cannot lower the price
- replayed `paymentReference` rejected
- inactive listings cannot be purchased
- successful settlement attaches seller/listing metadata and emits a
  `trade_settled` market event
- HCS notarization failure is visible rather than silently corrupting
  state

### Explicitly deferred

- staking/challenge contracts
- real negotiation beyond static listing terms
- protocol fees or split payments
- generalized grading for arbitrary sellers
- enterprise private repos, tenancy, or packaging
- P2 chain-scored rubric changes
- broad UX/SSR refactors
- Uniswap-specific work unless it falls out naturally

### Four-day schedule

- **Dec 2 (before the window):** commit this disclosure and freeze scope;
  confirm continuity eligibility; create schema/API contract.
- **Dec 3:** migration, seller/listing registration, seed sellers,
  discovery endpoints, first unit tests.
- **Dec 4:** dynamic per-listing x402 flow, seller-specific payees,
  purchase path end-to-end, market-event HCS notarization.
- **Dec 5:** `/exchange` UI, seller reputation pages, deployed testnet
  purchase proof with HashScan links, submission draft + video script.
- **Dec 6 morning:** final deployment verification, 2–4 minute video,
  submit before 12:00 EST.

## Why this is credible in 3.5 days

Every hard primitive is already proven in production/testnet — the
facilitator is ~350 lines of verified verify+settle, HCS anchoring is
a solved call site, scoring/calibration is table-driven. The new work
is ordinary web engineering (tables, routes, pages) plus seed data;
the risk is surface area, not feasibility. If the market lands early,
the challenge primitive gets a contract; if it doesn't, the scope was
honest and the submission still stands.

## Risks

- **Continuity eligibility** — partner prizes "may vary by event" for
  continuity entries; confirm in ETHGlobal Discord / Hedera channel
  before locking the track choice.
- **Recycled optics** — reviewers who saw the AI-bounty x402
  submission must see clearly new surface: the repo README and this
  doc both date the boundary.
- **Testnet economics** — everything settles on `hedera:testnet`;
  say so plainly, don't imply mainnet volume.
- **Seller-side trust bootstrapping** — a market needs >1 seller.
  Plan: LENITNES itself plus 1–2 seeded seller agents (a science
  feed, a thin external signal source) so the exchange is a real
  exchange in the demo, not a one-merchant storefront renamed.

## Status

- [ ] Confirm continuity → partner-prize eligibility
- [x] Migration 014: `market_sellers`/`market_listings`/`market_seller_signals`/`market_events` + seller/listing attribution on `x402_payments`
- [x] Seller registration + bearer-key listing/signal publication API
- [x] Discovery/profile/listing read APIs
- [x] Dynamic per-listing 402 terms (exact tinybar price + seller payee)
      using the existing facilitator
- [x] Seller reputation page: marketplace facts for all sellers;
      adjudicated performance only where already available
- [x] Market-event HCS notarization with visible `pending/anchored/failed/skipped` state
- [x] Seed seller agents ×2 (`lenitnes-markets`, `lenitnes-research`) — seeded locally and on the deployed instance
- [x] `/exchange` public discovery/reputation surface — browser-smoke-tested
      against the production build locally
- [x] Payment correctness tests — exact amount/payee acceptance, wrong amount,
      wrong payee, memo mismatch, replay, server-derived anti-tampering,
      inactive listings, and exact tinybar conversion covered
- [x] Local autonomous purchase proof — both seeded listings settled on Hedera
      testnet to distinct seller payees and wrote HCS receipts/market events
- [x] Deployed testnet purchase proof — public deployed instance at
      `https://lenitnes.persidian.com` settled the market feed purchase- [x] In-window HTS access credentials — built Dec 5 during the window:
      `market-access.ts` (agent-kit create/mint/transfer), `hedera-mirror.ts`
      fail-closed verification, `GET /market/listings/:slug/access-feed`,
      post-settlement issuance hook with retryable `access_granted/failed` events
- [x] In-window autonomous reputation-aware buyer — built Dec 5:
      `scripts/x402-market-orchestrator.ts` (discover → deterministic score →
      hard budget → associate → pay → verify → reuse → manifest) plus
      `POST /market/manifests` HCS-anchored `buyer_manifest` events
- [x] In-window challenge staking contract path — built Dec 5:
      `contracts/SignalChallengeMarket.sol` (solc 0.8.30, cancun), deployed to
      testnet `0.0.11752940` (`0xE36220c4B5d85317e8b68CDae34ffdC427D02Dd6`),
      full create/stake×2/resolve/claim cycle proven with pull-payout math mirror tests
- [ ] Submission: repo link, 2–4 min video (own voice, ≥720p, no AI
      VO), partner-prize justification citing agent-kit PR #968

### Implemented demo commands

```bash
# one-time local database bootstrap
npm run migrate --workspace=@lenitnes/api
npm run migrate:followup --workspace=@lenitnes/api

# optional but recommended for the demo: provision distinct seller payees
npm run x402:setup-market-sellers --workspace=@lenitnes/api

npm run seed:market --workspace=@lenitnes/api
npm run dev:api
npm run x402:market-demo --workspace=@lenitnes/api
```

`x402:setup-market-sellers` writes distinct seller account credentials to
`apps/.x402-market-sellers.json` (gitignored, mode 0600). The seed reads that
file automatically; `MARKET_MARKETS_PAYEE` / `MARKET_RESEARCH_PAYEE` remain
explicit overrides. Seller API keys are written once to
`apps/api/.market-seed-keys.json` (also gitignored).

`npm run migrate --workspace=@lenitnes/api` applies both `db/schema.sql` and
`db/seed/positions.sql`; the positions table is required by the scorecard and
seller-reputation paths on a fresh local database.

The purchase command reuses the existing autonomous payer against
`/market/listings/market-signals-feed/feed`; because the payer already parses
amount/payee/paymentReference from the 402 challenge, the same client can buy
any active listing without seller-specific code.

### Demo evidence checklist

In-window proof (built and settled Dec 5, during the hacking window):

- Challenge contract: `0.0.11752940` / `0xE36220c4B5d85317e8b68CDae34ffdC427D02Dd6`
  - `createMarket`: https://hashscan.io/testnet/transaction/0.0.9137770@1796511402.954808198
  - `backYes` 0.5 HBAR (buyer `0.0.11752965`): https://hashscan.io/testnet/transaction/0.0.11752965@1796511404.158483656
  - `backNo` 0.5 HBAR (operator `0.0.9137770`): https://hashscan.io/testnet/transaction/0.0.9137770@1796511405.369831534
  - `resolve` (YES, evidence hash anchored): https://hashscan.io/testnet/transaction/0.0.9137770@1796511596.311274753
  - winner `claim`: https://hashscan.io/testnet/transaction/0.0.11752965@1796511596.341924386
  - challenge detail with contract pools + outcome: `GET /market/challenges/9e5061dc-50b9-4987-b5f2-2dd10bbc4dd3`
- HTS access collections (agent-kit, operator-custodied demo keys):
  - markets collection `0.0.11753033`: create https://hashscan.io/testnet/transaction/0.0.9137770@1796511288.912776074
  - research collection `0.0.11753034`: create https://hashscan.io/testnet/transaction/0.0.9137770@1796511293.919905974
- Autonomous buyer run (budget 1 HBAR, selected `lenitnes-markets`, score 75.0):
  - association: `0.0.11752965@1796511321.979094345`
  - HBAR transfer 0.1 HBAR: https://hashscan.io/testnet/transaction/0.0.11752965@1796511323.431691116
  - HCS receipt: https://hashscan.io/testnet/transaction/0.0.9137770@1796511322.225580059
  - NFT `0.0.11753033` serial 1 owned by buyer, `access-feed` reuse 200 without second payment
  - manifest: `docs/evidence/buyer-manifest-local-2026-12-05.json`; `buyer_manifest` event anchored
- API test suite: 54 files / 394 tests passed (incl. 22 new in-window tests).
  Typecheck (API + web) passed. ESLint: 0 errors. Web production build passed;
  `/exchange` + seller profile returned 200 against that build.
- Deployed proof (Dec 5, `https://lenitnes.persidian.com`, through `c0e9e81`):
  three autonomous-buyer runs against production, all settled in HBAR with
  HCS receipts + anchored `buyer_manifest` events
  (`docs/evidence/buyer-manifest-prod-2026-12-05-run{1,2,3}*.json`). Run 2
  exposed a real bug — stale-serial replay on the reused HTS collection
  (`SENDER_DOES_NOT_OWN_NFT_SERIAL_NO`); fixed in-window (pre-mint max +
  treasury-ownership assert + regression test). Run 3 issued serial 3 of
  `0.0.11753033`, mirror-verified buyer-owned, `access-feed` reuse 200.
  Deploy note: the post-deploy public smoke probe 403s from server egress
  (Cloudflare vs Vultr) while the same URLs return 200 externally;
  containers healthy, migration 015 applied remotely.
- Direct-HAPI payable contract calls were fee-rejected by testnet on this
  build path; deploy + stakes + resolve/claim executed through the documented
  JSON-RPC fallback (operator `0x278843623000084ff7e983b419BB296C989C708e` has a
  key-derived alias). Contract reads are served via `eth_call` on the same relay.

Pre-window thin-slice proof (continuity context, Dec 2) completed on Hedera testnet:

- `lenitnes-markets` payee `0.0.11699784`; `lenitnes-research` payee
  `0.0.11699785`
- market feed purchase: payer `0.0.9832906` paid 0.1 HBAR to
  `0.0.11699784`
  - HBAR transfer: https://hashscan.io/testnet/transaction/0.0.9832906@1796208584.335003866
  - HCS receipt: https://hashscan.io/testnet/transaction/0.0.9137770@1796208581.632928264
- research feed purchase: payer `0.0.9832906` paid 0.2 HBAR to
  `0.0.11699785`
  - HBAR transfer: https://hashscan.io/testnet/transaction/0.0.9832906@1796208656.597208539
  - HCS receipt: https://hashscan.io/testnet/transaction/0.0.9137770@1796208657.175794472

Deployed proof completed on Hedera testnet against
`https://lenitnes.persidian.com`:

- market feed purchase #1: payer `0.0.9832906` paid 0.1 HBAR to
  `0.0.11699784`
  - HBAR transfer: https://hashscan.io/testnet/transaction/0.0.9832906@1796211873.062947979
  - HCS receipt: https://hashscan.io/testnet/transaction/0.0.9137770@1796211874.090015741
  - `trade_settled` market event: https://hashscan.io/testnet/transaction/0.0.9137770@1796211877.140836863
- market feed purchase #2 after the public-resource-url deployment fix:
  payer `0.0.9832906` paid 0.1 HBAR to `0.0.11699784`
  - HBAR transfer: https://hashscan.io/testnet/transaction/0.0.9832906@1796214991.868097316
  - HCS receipt: https://hashscan.io/testnet/transaction/0.0.9137770@1796214991.195177766
  - `trade_settled` market event: https://hashscan.io/testnet/transaction/0.0.9137770@1796214990.718327464
- the second deployed 402 challenge advertised the public resource URL
  `https://lenitnes.persidian.com/api/market/listings/market-signals-feed/feed`,
  amount `10000000` tinybar, and payee `0.0.11699784`
- the deployed ledger rows store the canonical listing resource plus seller
  and listing attribution; both market events are HCS-anchored
- `/exchange`, `/api/market/sellers`, and `/api/market/events` return 200
  publicly

Reviewer path to capture for submission:

1. `/exchange` shows two sellers, distinct payees, prices, marketplace facts,
   and recent `trade_settled` events.
2. seller profile shows marketplace facts separately from adjudicated
   performance.
3. the deployed autonomous purchase returned 200, delivered listing content,
   and exposed the HBAR + HCS HashScan links above.
4. `docs/x402-demo-links.md` contains the deployed purchase links.
5. continuity disclosure names the pre-existing x402/HCS/scorecard layer and
   the new market-layer files explicitly.

Deployment note: the remote API must set `X402_MERCHANT_ENABLED=true`.
Marketplace routes intentionally fail closed with 503 while it is missing.
Set `X402_PUBLIC_BASE_URL=https://lenitnes.persidian.com/api` so x402
resource metadata contains the public URL rather than the internal container
hostname produced by the web rewrite. Cloudflare may return error 1010 to
some non-browser user agents; that is an edge bot-protection artifact, not
an API health failure. The autonomous buyer successfully used the public
deployed URL.

### Validation snapshot — 2026-12-02

Completed locally before the commit:

- API test suite: 51 files / 372 tests passed.
- Typecheck passed for API, web, and shared types.
- ESLint: 0 errors, 41 pre-existing warnings.
- Web production build passed; `/exchange` and a seller profile were
  browser-smoke-tested against that build.
- Two autonomous testnet purchases settled to distinct seller payees and
  produced both HBAR transfer and HCS receipt links above.
- The payment ledger stored canonical listing resource paths and seller /
  listing attribution for the post-fix purchases.
- Local Redis was unavailable, so `/health` reported Redis/DLQ degradation;
  this did not block the HTTP marketplace/x402 smoke path.

Caveats to carry into the submission:

- The localhost transactions prove repeatable autonomous purchases against
  two distinct seller payees; the deployed transactions separately prove the
  public production instance end-to-end.
- `next dev` uses webpack because the Turbopack path currently fails to
  compile the existing `next/font/google` setup; production builds already use
  webpack and pass.
