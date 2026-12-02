# Agentic Markets — in-window implementation plan

> **Timing boundary:** this is pre-window preparation written on Dec 2.
> It is not hackathon feature work and must not be represented as such.
> The implementation below should start only after the official hacking
> window opens at **Dec 3, 12:00pm ET**. The already-committed market
> registry/listings/x402 thin slice is also pre-window continuity work.
> During the window we must build clearly substantive new functionality,
> not merely polish or rename that thin slice.

## Chosen in-window scope

The user selected the ambitious combined increment:

1. **HTS access credentials** — paid listings can issue Hedera Token
   Service NFT access passes after x402 settlement.
2. **Autonomous reputation-aware buyer agent** — a buyer discovers
   sellers, compares terms and evidence, pays, verifies the resulting
   access credential, uses it, and emits a machine-readable purchase
   manifest.
3. **Challenge staking** — agents can stake HBAR for or against a
   challengeable seller claim through a Hedera smart contract, with a
   transparent resolver and winner payout path.

The combined product story is coherent:

> The pre-window marketplace lets agents buy intelligence. The in-window
> increment makes that access durable and verifiable, makes the buyer
> genuinely autonomous, and gives seller claims economic consequences.

## Demo success path

The target end-to-end video path is:

1. `/exchange` shows the pre-window marketplace boundary and live seller
   evidence.
2. A seller publishes a challengeable claim with explicit resolution
   criteria.
3. An autonomous buyer scans seller/listing discovery data, explains its
   deterministic selection rationale, pays the chosen listing through
   x402, and receives an HTS access NFT.
4. The buyer reuses the NFT on an access-gated endpoint without making a
   second x402 payment.
5. The buyer or a second agent stakes HBAR against/for the claim through
   the challenge contract.
6. After the short demo resolution window, the resolver resolves the
   claim, the winner claims payout, and the UI links the HBAR transfer,
   contract transaction, HCS events, NFT, and purchase manifest.

The video should emphasize the new in-window pieces. Do not present the
pre-existing x402 payment rail or the already-built registry as new.

## Hard scope controls

This is a 72-hour hackathon increment, not a production protocol launch.
Keep these constraints unless the critical path lands early:

- one binary parimutuel challenge contract, not a general prediction-market framework;
- trusted operator resolver for the demo, disclosed plainly;
- no protocol fee, treasury fee, or secondary market;
- no generalized adjudication for arbitrary seller claims;
- no permissionless oracle system;
- no complex NFT revocation or compliance model;
- no broad redesign of existing x402, scorecard, or web shell;
- no mainnet claims — everything is Hedera testnet.

### Descope ladder

If time compresses, cut in this order:

1. challenge UI polish beyond a readable table/cards;
2. automatic challenge resolution — keep a scripted resolver using a
   clearly logged public data source;
3. multi-position indexing beyond the demo transactions;
4. generalized seller-created access collections — keep collections for
   the two seeded listings;
5. independent external seller onboarding.

Do **not** cut the core proof that the in-window work is substantive:
NFT issuance + NFT reuse, autonomous buyer decision/manifest, and at
least one real contract stake/resolve/claim path.

## Existing foundation verified before the window

These are environment facts, not implementation work:

- `@hashgraph/sdk` 2.80.0 already includes HTS token creation/minting,
  NFT transfer, contract creation/execution, and contract query support.
- `ethers` 6.16.0 is already an API dependency and can encode/decode
  calldata and interact with the JSON-RPC relay.
- `hedera-agent-kit` already exposes `coreHTSPlugin` /
  `coreTokenPlugin` methods including NFT creation, minting,
  association, and transfer. Use direct SDK control where transactional
  correctness matters, but cite/continue the agent-kit integration in
  the prize justification.
- `solc` is not installed. Install a pinned version **during the
  window**; current candidate is `solc@0.8.30` because it is mature and
  targets the Prague EVM. Avoid Hardhat unless a concrete failure makes
  it necessary.
- Hedera runs the Prague EVM and supports Solidity contracts compiled
  for it.
- Inside Solidity on Hedera, `msg.value` and `address.balance` are in
  **tinybar (8 decimals)**, not wei. JSON-RPC tooling sees weibars
  (18 decimals) and the relay converts. Never use Ethereum `ether`
  literals inside the contract for HBAR business logic.
- Hashio testnet RPC is reachable at `https://testnet.hashio.io/api`
  with chain ID `296` / `0x128`. It is rate-limited and intended for
  development/testing only.
- Operator account `0.0.9137770` is ECDSA and already has a public-key
  EVM alias. It is suitable for deployment/resolution. Mirror balance at
  preparation time was about 964 HBAR testnet.
- Existing payer `0.0.9832906` and seeded seller accounts
  `0.0.11699784` / `0.0.11699785` work for HAPI/x402 flows, but they
  were created **without** `setECDSAKeyWithAlias`; mirror node shows
  long-zero EVM addresses rather than key-derived aliases. They should
  not be assumed to work as standard JSON-RPC/contract wallets.
- Existing payer `0.0.9832906` has `max_automatic_token_associations=0`,
  so it cannot receive an HTS NFT without explicit association. New
  in-window demo agents should either explicitly associate or be
  created with deliberate auto-association settings.
- The stored Hedera private keys are DER-encoded strings. For ethers,
  convert through the SDK (`PrivateKey.fromString(...).toStringRaw()`)
  rather than passing the stored string directly to `ethers.Wallet`.

## Boundary artifacts

Pre-window and disclosed:

- market seller/listing registry, discovery, seeded sellers;
- dynamic x402 listing payment terms;
- marketplace HCS events;
- `/exchange` thin-slice UI;
- the existing `x402-agent-payer.ts` payment mechanics;
- this plan.

New in-window work to implement and claim:

- HTS token lifecycle, access-grant ledger, NFT ownership verification,
  access-gated feed reuse;
- autonomous buyer policy/orchestration/manifests beyond the existing
  single-purpose payer script;
- Solidity challenge contract, deployment, stake/resolve/claim flow,
  contract-state reads, and challenge market events;
- UI/evidence surfaces specific to those features;
- tests, deployment evidence, video, and submission text.

## Feature 1 — HTS access credentials

### Semantics

A purchase of an access-enabled listing produces a time-limited HTS NFT
credential. The NFT is a bearer access pass until its expiry. If the
buyer transfers it, the new owner can use it until expiry; do not call
it non-transferable. A future secondary market can build on that, but
secondary transfer is out of scope for the hackathon.

### Schema — migration `015_market_access_challenges.sql`

Add to `market_listings`:

- `access_duration_seconds INTEGER NOT NULL DEFAULT 0`
- `access_token_id TEXT`
- `access_token_created_tx_id TEXT`

Add `market_access_grants`:

- `id UUID PRIMARY KEY`
- `listing_id UUID NOT NULL REFERENCES market_listings(id)`
- `payment_reference TEXT NOT NULL UNIQUE`
- `buyer_account_id TEXT NOT NULL`
- `token_id TEXT NOT NULL`
- `serial_number BIGINT`
- `status TEXT` — `pending`, `issued`, `failed`, `expired`, `revoked`
- `valid_from TIMESTAMPTZ`
- `valid_until TIMESTAMPTZ`
- `mint_tx_id TEXT`
- `transfer_tx_id TEXT`
- `error_reason TEXT`
- `metadata JSONB NOT NULL DEFAULT '{}'`
- timestamps

Indexes:

- `(listing_id, created_at DESC)`
- `(buyer_account_id, created_at DESC)`
- unique `(token_id, serial_number)` — Postgres permits multiple NULLs
  while grants are pending.

`access_duration_seconds=0` means the listing does not issue an access
pass and remains purely per-request x402.

### Token lifecycle

1. Creating or seeding an access-enabled listing ensures one NFT
   collection exists for that listing.
2. Collection treasury/supply/admin keys initially belong to the market
   operator. This is centralized but appropriate for the hackathon; say
   so. Seller-controlled collections are future work.
3. NFT metadata must fit HTS's small metadata limit. Use a compact
   deterministic string or hash, not a large JSON document. Full data
   belongs in Postgres/HCS.
4. On successful x402 settlement, the post-settlement hook:
   - inserts a `pending` grant keyed by `payment_reference`;
   - mints one serial;
   - transfers it to the buyer;
   - marks it `issued` with mint/transfer tx ids and validity window;
   - anchors an `access_granted` market event.
5. Issuance failure after payment must be visible and retryable. Never
   silently drop the entitlement.

### Buyer association

The buyer agent is responsible for associating with the collection
before paying unless its account has automatic associations. The buyer
script should:

1. query token info / account associations;
2. execute `TokenAssociateTransaction` with the buyer key when needed;
3. include the association transaction in the purchase manifest;
4. only then pay.

For the in-window demo wallet, provision a fresh account using
`setECDSAKeyWithAlias`. Keep max automatic associations at `0` if we
want to demonstrate explicit agent-controlled association. Use `-1`
only as a fallback if association friction threatens the demo.

### Access verification endpoint

Add a route along the lines of:

```text
GET /market/listings/:slug/access-feed?accountId=0.0.x&serial=N
```

Verification must require all of:

1. listing has an access token;
2. grant exists for `(token_id, serial)` and is `issued`;
3. `valid_until` is in the future;
4. mirror node reports the requested `accountId` as current owner;
5. NFT is not deleted.

Mirror endpoint:

```text
GET https://testnet.mirrornode.hedera.com/api/v1/tokens/{tokenId}/nfts/{serialNumber}
```

Fail closed with 503 if mirror verification is unavailable. Do not use
a permissive cache that survives transfer or expiry. A few seconds of
negative caching is acceptable for rate control, but positive ownership
should be revalidated in the demo path.

### Tests

- collection creation is idempotent per listing;
- repeated payment reference cannot mint two grants;
- mint success + transfer failure leaves visible retryable state;
- expired grant rejected;
- wrong serial/account rejected;
- deleted/transferred NFT rejected or accepted according to explicit
  bearer semantics;
- mirror failure fails closed;
- paid route still works for listings with access disabled.

## Feature 2 — autonomous reputation-aware buyer

### Why this is new

The existing `x402-agent-payer.ts` only executes a payment for a path it
was given. The new buyer must make and document a market decision. Do
not simply rename the existing script.

### Agent flow

Implement `scripts/x402-market-orchestrator.ts`:

1. load the in-window buyer wallet;
2. fetch `/market/sellers`, `/market/listings`, and seller profiles;
3. compute a deterministic, transparent score for each active listing;
4. select the best affordable listing under explicit constraints;
5. associate with its access token if needed;
6. execute the x402 payment using the existing exact-hedera mechanics;
7. validate settlement amount/payee/reference;
8. poll/read the issued access grant;
9. verify NFT ownership through the mirror node;
10. call the access-gated endpoint without a second payment;
11. produce a machine-readable purchase manifest;
12. optionally post the manifest hash to the marketplace so it becomes
    an HCS-anchored `buyer_manifest` event.

### Selection policy

Keep the scoring legible; the point is evidence-based autonomy, not a
black-box model. Suggested inputs:

- adjudicated performance availability and quality;
- settled trade count;
- signal count and freshness;
- settled HBAR volume;
- price relative to budget;
- HCS anchoring state;
- whether the seller has insufficient graded history.

Expose the score components in the manifest. A simple weighted sum is
fine. The policy should explicitly penalize sellers with no provenance
or inactive/invalid payment terms. Budget constraints must be hard, not
soft.

### Manifest schema

Include at least:

- manifest version and created timestamp;
- buyer account id and EVM address where applicable;
- seller/listing ids and slugs;
- decision inputs hash plus human-readable score components;
- budget and selection rationale;
- x402 payment reference;
- HBAR transfer tx id and HCS receipt tx id;
- access token id, serial, association tx id, mint/transfer tx ids,
  validity window;
- content hash of the delivered payload;
- verification URLs for HashScan and mirror-node reads.

Store local secrets out of git as before. A sanitized manifest can be
written to docs/evidence only after reviewing it for secrets.

### Tests

- deterministic ranking fixture;
- budget exclusion;
- insufficient-history treatment;
- tie-breaking;
- manifest hash stability;
- no purchase when payment terms are invalid;
- no secret material appears in emitted manifests.

## Feature 3 — challenge staking contract

### Product semantics

A seller signal may opt into becoming a **challengeable claim**. It must
carry explicit resolution criteria. Agents stake HBAR on `YES` or `NO`.
After the close time, the resolver resolves the claim and winners split
the losing pool pro rata. This is intentionally simple parimutuel
staking.

The trusted resolver is a centralization trade-off for the hackathon.
It must be disclosed in the UI and video. Future work can replace it
with a decentralized oracle/optimistic dispute process.

### Claim format

Extend challengeable seller-signal payloads with structured data:

```json
{
  "challengeable": true,
  "statement": "HBAR/USD at resolution will be >= the creation baseline",
  "resolution": {
    "kind": "hbar_price_nondecreasing",
    "asset": "HBAR",
    "baseline_price_usd": "captured at creation",
    "close_time": "ISO timestamp",
    "resolution_deadline": "ISO timestamp",
    "source": "documented public price source"
  }
}
```

For the hackathon, use one objective price-based claim type so resolver
logic is small and honest. Do not invent generalized adjudication.

### Contract design

File: `apps/api/contracts/SignalChallengeMarket.sol` (to be created in
the window).

Core shape:

- `Outcome`: `Unresolved`, `Yes`, `No`, `Invalid`
- market keyed by `bytes32 claimHash`
- `closeTime` and `resolutionDeadline`
- yes/no pools and per-participant stakes
- owner/deployer initially resolver; owner can rotate resolver
- non-reentrant `claim`
- events for create/stake/resolve/claim/cancel

Functions:

- `createMarket(bytes32 claimHash, uint64 closeTime, uint64 resolutionDeadline)`
- `backYes(bytes32 claimHash) payable`
- `backNo(bytes32 claimHash) payable`
- `resolve(bytes32 claimHash, uint8 outcome, bytes32 evidenceHash)` — resolver only
- `expireUnresolved(bytes32 claimHash)` — mark invalid after deadline
- `claim(bytes32 claimHash)` — winner payout or invalid refund
- view helpers for market and participant positions

Important implementation details:

- Solidity values are tinybar. `100_000_000` is 1 HBAR.
- Never compare against `1 ether` inside the contract.
- Use pull payments, not automatic distribution loops.
- Zero winner/edge cases resolve as invalid/refund.
- Do not implement fees.
- Keep events indexable even though the hackathon indexer can be thin.

### Contract interaction strategy

Canonical path: direct `@hashgraph/sdk` contract transactions from the
agent scripts. This preserves native Hedera transaction ids and avoids
depending on the public relay for writes.

- compile with pinned `solc` in the window;
- deploy with `ContractCreateFlow`;
- encode calldata using `ethers.Interface`;
- pass the complete calldata to `ContractExecuteTransaction.setFunctionParameters`;
- use `setPayableAmount(Hbar.fromTinybars(...))` for stakes.

Use Hashio/ethers JSON-RPC primarily for read-only views and debugging.
Hashio chain ID is 296. If direct HAPI contract interaction reveals a
fundamental `msg.sender` or payable-value issue, fallback is to use
JSON-RPC writes, but then document transaction-id/link differences and
use alias-enabled accounts.

First contract smoke test must explicitly verify:

1. what `msg.sender` looks like for direct HAPI calls;
2. payable value reaching the contract matches expected tinybar units;
3. a contract-created payout can reach the participant account.

### Database/indexing model

Add `market_challenges`:

- ids plus seller/listing/signal references;
- `claim_hash` unique;
- statement and resolution criteria JSON/text;
- close/resolution timestamps;
- contract id/address;
- native transaction ids for create/resolve;
- status: `open`, `closed`, `resolved`, `expired`, `failed`;
- outcome and evidence hash/tx id.

Add `market_challenge_positions`:

- challenge reference;
- participant account id and EVM/long-zero address;
- side `yes`/`no`;
- amount tinybar;
- stake tx id;
- status: `reported`, `confirmed`, `claimable`, `claimed`, `refunded`, `failed`;
- payout amount/tx id;
- verification metadata.

Because full event indexing is out of scope, positions may initially be
agent-reported. Label them as such until verified. The API should read
contract pool state where possible and avoid presenting unverified user
input as chain truth.

Extend `market_events.event_type` with at least:

- `access_token_created`
- `access_granted`
- `access_grant_failed`
- `buyer_manifest`
- `challenge_created`
- `challenge_position_staked`
- `challenge_resolved`
- `challenge_payout_claimed`

### API endpoints

Keep them thin:

- `POST /market/challenges` — seller-authenticated challenge creation
  from a challengeable seller signal;
- `GET /market/challenges` / `GET /market/challenges/:id` — discovery
  and detail with chain/db state clearly separated;
- `POST /market/challenges/:id/positions` — record an agent-submitted
  stake transaction for indexing;
- `POST /market/challenges/:id/positions/:positionId/claim` — record a
  claim transaction after the agent executes it;
- resolver execution can remain a script rather than a public endpoint
  for the hackathon.

### Tests

- claim hash canonicalization;
- close/deadline validation;
- API rejects non-challengeable signals;
- duplicate positions rejected;
- db status transitions;
- contract bytecode compiles with pinned compiler settings;
- integration script records create/stake/resolve/claim transaction ids;
- payout math checks in a small pure TypeScript mirror of the Solidity
  formula.

## Web/evidence surfaces

Update `/exchange` only where it supports the proof:

- listings show whether they issue HTS access passes;
- recent events include access grants, buyer manifests, and challenge
  lifecycle events;
- seller pages show challengeable claims and open/resolved challenge
  state;
- add a compact challenge section/table with yes/no pools, close time,
  outcome, evidence links, and contract HashScan link;
- expose a buyer manifest evidence block or link after the autonomous
  run.

Do not invest in broad visual redesign. Evidence clarity beats polish.

## Environment variables to add during implementation

Use documented, validated config; do not commit secrets:

- `MARKET_ACCESS_ENABLED`
- `MARKET_ACCESS_MIRROR_URL` — default testnet mirror URL
- `HEDERA_EVM_RPC_URL` — default Hashio testnet endpoint
- `CHALLENGE_CONTRACT_ID`
- `CHALLENGE_CONTRACT_ADDRESS`
- `CHALLENGE_MIN_STAKE_TINYBAR`
- `CHALLENGE_RESOLVER_ACCOUNT_ID`

## File map for the in-window implementation

Expected new/changed files:

- `db/migrations/015_market_access_challenges.sql`
- `apps/api/src/services/market-access.ts`
- `apps/api/src/services/market-challenges.ts`
- `apps/api/src/services/hedera-mirror.ts`
- `apps/api/src/routes/market.ts` and/or split route modules
- `apps/api/src/validation/market.schema.ts`
- `apps/api/contracts/SignalChallengeMarket.sol`
- `apps/api/scripts/challenge-compile.ts`
- `apps/api/scripts/challenge-deploy.ts`
- `apps/api/scripts/challenge-demo.ts`
- `apps/api/scripts/market-setup-buyer.ts`
- `apps/api/scripts/x402-market-orchestrator.ts`
- `apps/api/tests/market-access.test.ts`
- `apps/api/tests/market-buyer-policy.test.ts`
- `apps/api/tests/market-challenges.test.ts`
- `apps/web/src/app/exchange/*`
- `apps/web/src/lib/api.ts`

Do not create these implementation files before the window opens.

## 72-hour execution schedule

### Dec 3, hour 0–6 — prove riskiest primitives

- install pinned `solc` dependency;
- write and compile the challenge contract;
- deploy one smoke contract on testnet;
- verify direct HAPI payable contract call semantics;
- provision alias-enabled buyer/challenger accounts;
- create the migration skeleton and config schema entries.

Stop-and-reassess gate: if payable contract calls are not working by
hour 6, simplify challenge scope immediately rather than losing both
other features.

### Dec 3 evening / hour 6–20 — HTS access path

- migration and access-grant service;
- collection creation for the two seeded listings;
- issuance in post-settlement hook;
- mirror-node ownership verification;
- access-feed endpoint;
- focused unit tests.

### Dec 4 / hour 20–36 — autonomous buyer

- buyer provisioning;
- deterministic selection policy;
- token association;
- purchase/orchestration/manifest flow;
- manifest HCS event;
- fixture tests and a real testnet purchase.

### Dec 5 / hour 36–56 — challenge market end-to-end

- challenge creation from a seller signal;
- contract market creation;
- two-sided small testnet stakes;
- resolver script;
- winner claim;
- DB/HCS event recording;
- read-only exchange UI.

### Dec 5 evening / hour 56–64 — integration and evidence

- deploy to the remote instance;
- run the full public demo path once;
- collect HashScan/mirror links;
- update `AGENTIC_MARKETS.md` boundary/evidence;
- draft submission text and video script.

### Dec 6 morning / final hours — submission only

- final smoke verification;
- record 2–4 minute video focused on in-window functionality;
- submit before 12:00pm ET;
- do not start new features.

## Operational preparation before the window

Submission logistics, evidence capture slots, account readiness, and the
copy-ready continuity-eligibility question live in
[`AGENTIC_MARKETS_SUBMISSION_PREP.md`](AGENTIC_MARKETS_SUBMISSION_PREP.md).

Allowed and useful now:

- keep this plan and the pre-window boundary committed;
- keep the working tree clean so in-window commits are easy to audit;
- do not implement feature code before the opening timestamp;
- confirm accounts have enough testnet HBAR;
- confirm credentials are gitignored;
- prepare video/storyboard notes, clearly marked as planning;
- read Hedera docs and record exact uncertainty questions.

Avoid now:

- writing the migration, services, contract, buyer orchestrator, or UI;
- creating challenge/access collections or contract deployments;
- backdating or obscuring the Dec 2 marketplace commits;
- presenting environment setup as substantive hackathon work.

## Submission framing

Recommended concise framing:

> Before the event, LENITNES already had a disclosed marketplace thin
> slice: seller registry, payable listings, x402-over-Hedera settlement,
> HCS provenance, and a public exchange page. During the Agentic Markets
> window, we turned that marketplace into an economically meaningful
> agent market: purchases now issue verifiable HTS access credentials;
> a buyer agent autonomously selects, pays, verifies, and reuses access;
> and agents can stake HBAR through a smart contract for or against
> challengeable seller claims. Every step leaves testnet HBAR/HCS/HTS or
> contract evidence.

That framing is honest and gives judges a clear diff between continuity
work and in-window work.
