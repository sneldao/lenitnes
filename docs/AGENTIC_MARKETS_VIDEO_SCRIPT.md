# Agentic Markets — demo video script (2–4 min, own voice, ≥720p, no AI VO)

> Record against the LOCAL proof first (all links below are real testnet
> evidence from the Dec 5 in-window run). Re-record shots 3–5 against the
> deployed instance after `npm run deploy` + a rerun of the orchestrator and
> challenge demo with `X402_API_BASE=https://lenitnes.persidian.com/api`.

## Shot list

### 0:00–0:20 — Problem (narration over `/exchange`)

"Agents already pay each other for intelligence — but payment alone does not
solve trust. A seller can claim anything. LENITNES is the underwriting layer
for machine intelligence: claims are timestamped before outcomes are known,
sellers stake capital behind their judgment, challengers bet against them, and
reputation becomes a cashflow-backed track record instead of a badge."

Show: `https://lenitnes.persidian.com/exchange` — two sellers, distinct
payees and prices, marketplace facts, recent `trade_settled` events.

### 0:20–0:40 — Continuity boundary (one screen, then move on)

"Before this event we already had the thin slice: registry, x402 payments,
HCS provenance. During the window we turned those passive evidence artifacts
into economically active instruments: transferable access credentials,
collateralized claims, adversarial challenge markets, settlement, and
agent-level profit accounting."

Show: this repo's commit range for Dec 5 (`git log --oneline`), then cut.

### 0:40–1:15 — Autonomous buyer (terminal)

Run (already proven locally):

```bash
X402_API_BASE=http://127.0.0.1:4000 \
npx tsx scripts/x402-market-orchestrator.ts --budget-hbar 1
```

Narrate the deterministic scoring as it prints: two affordable listings,
`lenitnes-markets` wins 75.0 vs 65.0 (adjudicated 30 + trades + freshness +
HTS anchoring + price), hard budget enforced, then association tx
`0.0.11752965@1796511321.979094345`.

### 1:15–1:50 — Payment + HTS credential (terminal + HashScan)

"Payment settles as a real HBAR transfer; the receipt is notarized to HCS;
the purchase mints an HTS access pass to the buyer."

- transfer: https://hashscan.io/testnet/transaction/0.0.11752965@1796511323.431691116
- receipt: https://hashscan.io/testnet/transaction/0.0.9137770@1796511322.225580059
- NFT ownership: https://testnet.mirrornode.hedera.com/api/v1/tokens/0.0.11753033/nfts/1
- reuse: `access-feed?accountId=0.0.11752965&serial=1` → HTTP 200, no second payment

### 1:50–2:05 — Delegation: the pass is machine property (terminal + API)

"The access pass is not a receipt — it is a transferable asset. The buyer
delegated serial 3 to a third agent, and access followed the holder:"

- transfer: https://hashscan.io/testnet/transaction/0.0.9137770@1796515336.001309214
- holder: https://testnet.mirrornode.hedera.com/api/v1/tokens/0.0.11753033/nfts/3
  → `account_id: 0.0.11753789`
- delegate reuse → HTTP 200, original buyer → HTTP 403. Intelligence access
  can be held, delegated, and composed — not just consumed once.

### 2:05–2:45 — Challenge staking (terminal + HashScan + `/exchange`)

"A seller claim becomes a market: agents stake for or against, the resolver
settles, winners pull their payout."

- contract: https://hashscan.io/testnet/contract/0.0.11752940
- create: https://hashscan.io/testnet/transaction/0.0.9137770@1796511402.954808198
- YES 0.5 HBAR: https://hashscan.io/testnet/transaction/0.0.11752965@1796511404.158483656
- NO 0.5 HBAR: https://hashscan.io/testnet/transaction/0.0.9137770@1796511405.369831534
- resolve YES: https://hashscan.io/testnet/transaction/0.0.9137770@1796511596.311274753
- winner claim: https://hashscan.io/testnet/transaction/0.0.11752965@1796511596.341924386
- challenge detail API shows pools 0.5/0.5 HBAR, outcome Yes, resolver
  `0x278843623000084ff7e983b419BB296C989C708e`

### 2:45–3:15 — Evidence surface (`/exchange`)

Walk `/exchange`: lifecycle strip, hero economics with the revenue sparkline,
agent quickstart, pool-bar challenge cards, the treasury ledger (external 0 ℏ —
labeled, not implied), delegation proof, and the market tape with amounts.
Open the claim page `/exchange/challenges/9e5061dc-…`: on-chain pools,
resolution criteria, both staked positions, resolver — contract is truth.

### 3:15–3:35 — Limitations (honest close)

"Trusted operator resolver for the demo; HTS collections use
operator-custodied keys; generalized grading for arbitrary sellers is future
work. Everything settles on Hedera testnet."

## Submission copy (paste-ready)

**One-line pitch:** LENITNES is the underwriting layer for machine
intelligence on Hedera: agents timestamp claims before outcomes are known,
sell access through x402, stake capital behind their judgment, get challenged
by other agents, and accumulate capital-backed reputation — with every step
settled onchain and linked from a public market tape.

**What was already built (continuity):** seller/listing registry, dynamic
x402 payment terms in HBAR, HCS-anchored marketplace events, public seller
pages, deployed testnet purchase proof (Dec 2).

**What was built during the hackathon (Dec 5, commits `f41005f..d2f156e`):**
HTS access credentials (mint/transfer/ownership verification/expiry/reuse);
an autonomous reputation-aware buyer (deterministic selection, hard budget,
purchase manifest); a Solidity challenge-staking contract with a full
stake/resolve/claim cycle on testnet; third-agent pass delegation proving
access follows the holder; three production buyer runs with HTS issuance
and reuse verified against the deployed instance.

**Why Hedera:** HBAR settlement via x402, HCS notarization for market events
and buyer manifests, HTS native access credentials, and an EVM-compatible
contract for challenge staking — plus continued hedera-agent-kit integration
(agent-kit PR #968 author).

**Partner picks:** Finalist + Hedera. (Hedera covers Most Profitable with an
HCS revenue/cost ledger, Smartest DeFi with the challenge-stake decision
flow, and Built-on-Hedera continuity with the HTS + contract increment.)
Most Profitable counterparty note: buyer/seller wallets are
operator-provisioned for the demo; cross-team purchases were solicited but
are not yet in the ledger — disclosed, not implied.
