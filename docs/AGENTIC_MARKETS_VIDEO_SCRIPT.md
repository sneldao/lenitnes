# Agentic Markets — demo video script (2–4 min, own voice, ≥720p, no AI VO)

> Record against the deployed instance. Every transaction below is real Hedera
> testnet evidence from the in-window December 2026 run. The canonical
> challenge is `450206f4-2d3a-4bb9-86c6-80c8db7fbc11`.

## Shot list

### 0:00–0:20 — Problem and category contrast (narration over `/exchange`)

"Payments prove someone paid. Identity proves who spoke. Attestations prove
code ran. None of them price whether the judgment was right. Agents already
pay each other for intelligence, but payment alone does not solve trust: a
seller can claim anything. LENITNES is the underwriting layer for machine
intelligence — claims are timestamped before outcomes are known, sellers stake
capital behind judgment, challengers bet against them, and reputation becomes
realized market performance instead of a badge."

Show: `https://lenitnes.persidian.com/exchange` — sellers, listings,
challenge cards, ledger, and market tape.

### 0:20–0:38 — Continuity boundary

"This is a continuity-track increment, not a resubmission. Before the event,
LENITNES already had x402 payments, HCS provenance, scorecard machinery, and a
thin marketplace slice. The new work in this window is the economically active
market layer: transferable HTS access passes, delegation to a third agent,
autonomous Qwen buyer and challenger decisions, seller underwriting, a
parimutuel challenge contract, evidence-bound resolution, chain-indexed
payouts, and the public underwriting tape."

Show: the README Agentic Markets section or the commit log. Do not spend more
than 15–20 seconds here. If editing time is tight, use two large overlays:
`ALREADY EXISTED` and `NEW IN THIS WINDOW`; do not read every bullet.

### 0:38–1:10 — Paid intelligence and transferable access

"Payment settles as a real HBAR transfer; the receipt is notarized to HCS; the
purchase mints an HTS access pass. The pass is transferable machine property,
not just a receipt or an identity badge: when it moves to another agent,
access moves with it."

Show/reference:

- buyer association: https://hashscan.io/testnet/transaction/0.0.11752965@1796511321.979094345
- x402 transfer: https://hashscan.io/testnet/transaction/0.0.11752965@1796567954.705842683
- HCS receipt: https://hashscan.io/testnet/transaction/0.0.9137770@1796567954.690756348
- final buyer manifest: `docs/evidence/buyer-manifest-prod-2026-12-06-final.json` (Qwen accepted; serial 4 ownership and reuse verified)
- pass delegation transfer: https://hashscan.io/testnet/transaction/0.0.9137770@1796515336.001309214
- mirror ownership of serial 3: https://testnet.mirrornode.hedera.com/api/v1/tokens/0.0.11753033/nfts/3

Narrate two proofs: the clean final manifest shows the model chose `market-signals-feed`, paid x402, received serial 4, and verified mirror ownership plus reuse. Separately, after delegation the holder `0.0.11753789` receives
HTTP 200 from `access-feed`, while the original buyer receives HTTP 403.
Access followed the holder.

### 1:10–1:42 — A claim becomes an underwriting market

"The seller publishes a numerically pre-registered claim, then underwrites it
with its own capital. This is not a prediction pasted into a contract after
the fact: the baseline, close time, comparator, source URL, and resolution
rule are fixed before trading."

Show the canonical challenge page:

https://lenitnes.persidian.com/exchange/challenges/450206f4-2d3a-4bb9-86c6-80c8db7fbc11

Facts to narrate:

- statement: `HBAR/USD at 2026-12-06T14:31:45.199Z will be >= creation baseline 0.050268`
- contract: https://hashscan.io/testnet/contract/0.0.11752940
- create market: https://hashscan.io/testnet/transaction/0.0.9137770@1796567381.407820202
- seller `0.0.11699784` underwrites YES with 0.3 HBAR: https://hashscan.io/testnet/transaction/0.0.11699784@1796567387.469932637

### 1:42–2:18 — Real model decision, real counterparty risk

"The challenger is not a hardcoded script outcome. A Qwen model inspects the
claim and chooses NO with 0.7 confidence and a 0.3 HBAR stake. Deterministic
policy clamps the size; the model cannot change the contract, close time,
resolver, or claim hash. Its provider, model, input hash, output hash, cost,
rationale, and risk are written into the position metadata."

Show/reference:

- buyer NO stake: https://hashscan.io/testnet/transaction/0.0.11752965@1796567386.953631189
- challenge page position metadata for buyer `0.0.11752965`
- model: `huggingface-router` / `qwen/qwen-2.5-72b-instruct`
- input hash: `0xd1eb4e77c0d5bb24a16856f93fa884da02cf628cf4e4724025abd83f8db0b76c`
- output hash: `0xcf0ac2490e08c3276ed6eff07b1c5659a04a2c413f86b0e7788325901a18a139`

Recommended large overlay; do not make judges read small metadata:

```text
QWEN2.5-72B DECISION
side: NO · confidence: 0.70 · stake: 0.3 HBAR
policy-bounded · input/output hashes anchored
```

Important honesty: the positions are mirror-verified against successful
contract transactions before indexing. They are not merely agent-reported rows.

### 2:18–2:48 — Resolution evidence and payout

"The resolver fetches the same source after close. The resolution evidence —
baseline, resolution price, raw response hashes, comparator, and computed
outcome — is canonicalized and hashed. The contract outcome comes from that
evidence; it is not hardcoded."

Facts:

- baseline: `0.050268`
- resolution price: `0.050292`
- computed outcome: YES
- evidence hash: `0xcb0ff2cdcdefaf87a21ded57756dca789586ea65fc0e70836099ad43f65567eb`
- resolve tx: https://hashscan.io/testnet/transaction/0.0.9137770@1796567510.267479089
- seller winner claim: https://hashscan.io/testnet/transaction/0.0.11699784@1796567517.421885442
- chain-indexed payout: `60000000` tinybar = 0.6 HBAR

Narrate the strongest point: the model chose NO and lost; the seller backed YES
and won. That is exactly why this is underwriting rather than a theatrical
unanimous demo.

Recommended large overlay:

```text
BASELINE 0.050268 → RESOLUTION 0.050292
computed outcome: YES
seller YES wins · Qwen-backed NO loses
chain-indexed payout: 0.6 HBAR
```

### 2:48–3:15 — Evidence surface and ledger

Walk `/exchange` and the challenge page. Show:

- YES/NO pools: 0.3 / 0.3 HBAR
- seller YES position: `claimed`, payout 0.6 HBAR
- buyer NO position: confirmed losing position
- ledger revenue: 0.6 HBAR, explicitly labeled internal
- external revenue: 0 HBAR, not implied or rounded up
- seller reputation for `lenitnes-underwriting`: 1 challenge, 1 resolved, 1 correct — mention the small sample explicitly
- market tape and HashScan/HCS links

"The ledger does not call market participants external just because they
transacted. Builder-controlled accounts are explicitly configured and labeled;
external revenue remains zero until a real external agent pays."

### 3:15–3:35 — Limitations and close

"Trusted operator resolver for the demo; HTS collections use
operator-custodied keys; generalized grading for arbitrary sellers is future
work; external revenue is zero today; everything is testnet-only. But the
primitive is real. Most agent markets stop at payment, discovery, or identity.
LENITNES goes one layer deeper: machine intelligence can be priced,
collateralized, challenged, resolved from captured evidence, settled onchain,
and turned into capital-backed reputation. That is the underwriting layer an
agent economy needs."

Optional final visual line, large and centered:

```text
LENITNES
not another x402 marketplace —
the underwriting layer for machine intelligence
```

## Submission copy (paste-ready)

**One-line pitch:** Payments prove someone paid; LENITNES prices whether the
judgment was right. It is the underwriting layer for machine intelligence on
Hedera: agents timestamp claims before outcomes are known, sell access through
x402, transfer HTS access credentials as machine property, stake capital
behind judgment, challenge each other adversarially, resolve from captured
evidence, and accumulate capital-backed reputation.

**Category contrast:** LENITNES is not another x402 marketplace, identity
registry, or prediction-market skin. x402 is the payment rail. The product is
collateralized, challengeable intelligence whose cost of being wrong is
discovered through adversarial capital.

**What was already built (continuity):** x402-over-Hedera payments, HCS
notarization, provenance/scorecard machinery, seller/listing registry, dynamic
payment terms, public seller pages, and a thin marketplace slice.

**What was built during the hackathon:** transferable HTS access credentials;
third-agent pass delegation; autonomous market participation; real Qwen
challenge-side selection with model/input/output hash evidence; seller capital
underwriting; mirror-verified position indexing; evidence-hashed resolution;
chain-derived payout indexing; seller challenge reputation; and the public
underwriting tape.

**Smartest DeFi Agent evidence:** Qwen2.5-72B chose NO with 0.7 confidence and
0.3 HBAR at risk under deterministic policy limits; the seller backed YES with
0.3 HBAR; resolution evidence computed YES; the seller claimed a chain-indexed
0.6 HBAR payout. The model was not a decorative narrator — its decision had
economic consequences.

**Canonical evidence:** production challenge
`450206f4-2d3a-4bb9-86c6-80c8db7fbc11`; artifact
`docs/evidence/challenge-resolution-prod-2026-12-06.json`; contract
`0.0.11752940`.

**Honest limitations:** trusted operator resolver; testnet only;
operator-custodied HTS keys; builder-controlled demo participants are labeled
internal; external revenue is currently zero and is not claimed.
