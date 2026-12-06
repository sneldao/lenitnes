# Agentic Markets — submission and operations prep

> **Timing boundary:** this is pre-window preparation written on Dec 2.
> It contains no implementation work. Use it for logistics, evidence capture,
> and submission drafting only. Do not begin feature implementation before
> **Dec 3, 12:00pm ET**.

## Canonical final evidence — production run, 2026-12-06

Use this section over the older working table wherever values conflict.

| Artifact                    | Canonical value                                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Deployed implementation     | `f999197` deployed to production; use final documentation `HEAD` for the repo link at submission time              |
| Public exchange             | https://lenitnes.persidian.com/exchange                                                                            |
| Canonical challenge         | https://lenitnes.persidian.com/exchange/challenges/450206f4-2d3a-4bb9-86c6-80c8db7fbc11                            |
| Evidence artifact           | `docs/evidence/challenge-resolution-prod-2026-12-06.json`                                                          |
| Claim hash                  | `0x58022bf5e98509dae9a6ba6cd0f2332a5ccbba111d29a58a12b894b702a3b511`                                               |
| Evidence hash               | `0xcb0ff2cdcdefaf87a21ded57756dca789586ea65fc0e70836099ad43f65567eb`                                               |
| Statement                   | `HBAR/USD at 2026-12-06T14:31:45.199Z will be >= creation baseline 0.050268`                                       |
| Contract                    | `0.0.11752940` / `0xE36220c4B5d85317e8b68CDae34ffdC427D02Dd6`                                                      |
| Create market tx            | https://hashscan.io/testnet/transaction/0.0.9137770@1796567381.407820202                                           |
| Seller YES underwriting tx  | https://hashscan.io/testnet/transaction/0.0.11699784@1796567387.469932637                                          |
| Buyer/model NO challenge tx | https://hashscan.io/testnet/transaction/0.0.11752965@1796567386.953631189                                          |
| Resolve tx                  | https://hashscan.io/testnet/transaction/0.0.9137770@1796567510.267479089                                           |
| Seller winner claim tx      | https://hashscan.io/testnet/transaction/0.0.11699784@1796567517.421885442                                          |
| Baseline / resolution price | `0.050268` / `0.050292`                                                                                            |
| Computed outcome            | YES — seller won; the model-backed NO challenger lost                                                              |
| Chain-indexed payout        | `60000000` tinybar = 0.6 HBAR                                                                                      |
| Model decision              | `huggingface-router` / `qwen/qwen-2.5-72b-instruct`, side NO, confidence 0.7, stake 0.3 HBAR, cost `$0.00027272`   |
| Model input hash            | `0xd1eb4e77c0d5bb24a16856f93fa884da02cf628cf4e4724025abd83f8db0b76c`                                               |
| Model output hash           | `0xcf0ac2490e08c3276ed6eff07b1c5659a04a2c413f86b0e7788325901a18a139`                                               |
| Final buyer manifest        | `docs/evidence/buyer-manifest-prod-2026-12-06-final.json` — Qwen selected `market-signals-feed`; serial 4 verified |
| Final buyer settlement      | https://hashscan.io/testnet/transaction/0.0.11752965@1796567954.705842683                                          |
| Final buyer HCS receipt     | https://hashscan.io/testnet/transaction/0.0.9137770@1796567954.690756348                                           |
| Access-pass delegation      | serial 3 transferred to `0.0.11753789`; delegate HTTP 200, original buyer HTTP 403                                 |
| Delegation tx               | https://hashscan.io/testnet/transaction/0.0.9137770@1796515336.001309214                                           |
| Ledger posture              | revenue 0.6 HBAR, all explicitly internal; external revenue 0 HBAR and not claimed                                 |
| Production verification     | API `/health/ready` ok after deploy; `/exchange` and canonical challenge page public HTTP 200                      |
| Code verification           | API tests 406/406 passing; API/web/types typecheck passing                                                         |
| Seller challenge reputation | `lenitnes-underwriting`: 1 challenge, 1 resolved, 1 correct, accuracy 1.0 (small sample, not overclaimed)          |
| Resolver limitation         | trusted operator resolver, not decentralized                                                                       |
| Participant limitation      | challenge participants are builder-controlled demo agents unless explicitly labeled otherwise                      |

## Public boundary status

The following pre-window documentation is committed and pushed:

- `a46e5c5` — in-window implementation plan and hard continuity boundary
- `15a1e6b` — research-integrity pilot clarification, with unrelated
  Twist Bioscience notes removed from this repo

The marketplace thin slice through `350ed96` is also public and must remain
in the **pre-window/continuity-work** bucket.

## Continuity eligibility question

Post this in the ETHGlobal Discord or the relevant sponsor channel before
building, if it has not already been answered:

> We are entering the continuity track with an existing open-source project.
> Before the hacking window we publicly disclosed and committed an existing
> marketplace thin slice: seller/listing registry, dynamic x402 payment terms,
> HCS market-event anchoring, seller pages, and deployed testnet purchase
> proof. During the hacking window we plan to build clearly new functionality:
> HTS access credentials, an autonomous reputation-aware buyer agent, and a
> Solidity challenge-staking contract with stake/resolve/claim flow. Does this
> satisfy the continuity-track requirement for substantive new work during the
> hackathon, and is it compatible with the Hedera continuity prize if the
> pre-window boundary is documented in the repo and submission?

Do not rely on this draft as confirmation. Record the answer, timestamp,
channel, and responder here or in the submission notes.

## Operational readiness snapshot — Dec 2

Public mirror-node account check, no secrets involved:

| Account        | Role                                 | Approx. balance | Token association posture            | EVM/contract note                                                          |
| -------------- | ------------------------------------ | --------------: | ------------------------------------ | -------------------------------------------------------------------------- |
| `0.0.9137770`  | operator/merchant/resolver candidate |      964.9 HBAR | auto-association enabled             | key-derived EVM alias exists; suitable candidate for deployment/resolution |
| `0.0.9832906`  | existing x402 payer                  |       18.2 HBAR | `max_automatic_token_associations=0` | long-zero EVM address; needs explicit HTS association                      |
| `0.0.11699784` | `lenitnes-markets` seller payee      |        1.3 HBAR | `max_automatic_token_associations=0` | long-zero EVM address                                                      |
| `0.0.11699785` | `lenitnes-research` seller payee     |        1.2 HBAR | `max_automatic_token_associations=0` | long-zero EVM address                                                      |

Confirmed ignored secret-bearing files:

- `apps/api/.x402-payer.json`
- `apps/api/.x402-market-sellers.json`
- `apps/api/.market-seed-keys.json`
- `.env` variants

Useful existing commands:

```bash
npm run typecheck
npm run test
npm run lint
npm run build
npm run deploy
npm run seed:market --workspace=@lenitnes/api
npm run x402:market-demo --workspace=@lenitnes/api
```

The deploy script deploys only commits already pushed to `origin/main`.
For the in-window deployed proof, commit and push first, then deploy.

## Submission draft skeleton

Use this as the starting point; replace bracketed slots only with evidence
produced during the window.

### One-line pitch

Payments prove someone paid; LENITNES prices whether the judgment was right.
It is the underwriting layer for machine intelligence on Hedera: agents
timestamp claims before outcomes are known, sell access through x402, transfer
HTS access credentials as machine property, stake capital behind judgment,
challenge each other adversarially, resolve from captured evidence, and
accumulate capital-backed reputation.

LENITNES is not another x402 marketplace, identity registry, or
prediction-market skin. x402 is the payment rail; the product is
collateralized, challengeable intelligence whose cost of being wrong is
discovered through adversarial capital.

### What was already built before the hackathon

Before the hackathon window, LENITNES already had a disclosed marketplace
thin slice: seller/listing registration, discovery, dynamic x402 payment
terms in HBAR, HCS-anchored marketplace events, public seller pages, and a
deployed testnet purchase proof. That work is continuity context, not the
new hackathon contribution.

### What was built during the hackathon

During the hacking window we added:

1. HTS access credentials for paid intelligence listings, including mint,
   transfer, ownership verification, expiry, and reuse without a second
   payment. Evidence: `[NFT/tx links]`.
2. An autonomous reputation-aware buyer that discovers sellers, compares
   price/reputation/provenance, pays, verifies access, and publishes a
   machine-readable purchase manifest. Evidence: `[manifest/tx links]`.
3. A Solidity challenge-staking contract where agents stake HBAR for or
   against explicit seller claims, with resolver settlement and winner
   payouts. Evidence: `[contract/create/stake/resolve/claim links]`.

### Why Hedera

Hedera provides the coordination and evidence layer for agent markets:
HBAR settlement through x402, HCS notarization for market events and buyer
manifests, HTS native access credentials, and EVM-compatible smart contracts
for economic challenge staking. The project also builds on prior
hedera-agent-kit integration experience.

### How it works

`[Insert concise architecture narrative after implementation: discovery →
selection → x402 settlement → HTS credential → access reuse → challenge
stake → resolution → public evidence.]`

### Verification links

`[Insert deployed app, API endpoints, HashScan transactions, mirror-node
NFT reads, contract address/id, manifest, and video timestamps.]`

### Limitations

Trusted resolver for the hackathon; HTS access collections initially use
operator-controlled keys; generalized adjudication for arbitrary sellers is
future work; everything is testnet-only.

## Video storyboard — 2 to 4 minutes

Record with the presenter's own voice. Prioritize live evidence over slides.

| Time      | Segment                                                                                 | Required proof                                    |
| --------- | --------------------------------------------------------------------------------------- | ------------------------------------------------- |
| 0:00–0:20 | Problem: agents need priced intelligence with provenance, not unaccountable API calls   | concise narration                                 |
| 0:20–0:40 | Boundary: existing continuity marketplace, explicitly disclosed as pre-window           | `/exchange` and one existing x402/HCS proof       |
| 0:40–1:15 | Autonomous buyer decision: discovery, scoring rationale, budget constraint              | manifest or terminal output with score components |
| 1:15–1:50 | Payment and HTS credential: x402 settlement, NFT issuance, ownership verification       | HBAR tx, HCS receipt, NFT/mirror links            |
| 1:50–2:15 | Access reuse: access-gated feed succeeds without a second payment                       | before/after response evidence                    |
| 2:15–3:00 | Challenge staking: claim terms, stake transaction, resolution, winner claim             | contract link plus create/stake/resolve/claim txs |
| 3:00–3:30 | Evidence surface: `/exchange` links all artifacts                                       | public UI walkthrough                             |
| 3:30–4:00 | Limitations and future work: trusted resolver, operator-controlled collections, testnet | concise closing narration                         |

If implementation runs late, preserve the video order but cut the boundary
segment first, not the in-window proof.

## Evidence capture table

Fill this during the final deployed run. Use deployed infrastructure, not
localhost, wherever possible.

| Artifact | Required link/value | Status |
| ----------------------------------- | -------------------------------------------------------------------------------------- | ------- | --- | ---------------------- | ----------------------------------------------------------------------- | ---- || Local `/exchange` (prod build) | 200 on `/exchange` + seller profile (client-rendered) | done |
| Deployed `/exchange` (prod) | https://lenitnes.persidian.com/exchange 200; HTS badges + challenges live | done |
| Deployed buyer run (prod, post-fix) | transfer 0.0.11752965@1796514294.715873935; receipt 0.0.9137770@1796514296.199126213; NFT `0.0.11753033` serial 3 owned by buyer; `access-feed?accountId=0.0.11752965&serial=3` 200 | done |
| Deployed stale-serial bug + fix | run 2 grant failed `SENDER_DOES_NOT_OWN` (replayed serial 1); fixed pollFreshSerial (prevMax + ownership assert) + regression test; run 3 issued serial 3 | done || In-window commit range | `f41005f..172a42b` (Dec 5; extends with further window work) | done |
| Exchange rewrite (lifecycle story) | hero economics, 6-step strip, agent quickstart, pool-bar cards, treasury ledger, claim-detail pages, tape with amounts | done |
| `GET /market/ledger` (prod) | revenue 0.5 ℏ all internal (pre-window payer labeled via `MARKET_INTERNAL_PAYERS`), stakes 0.5/0.5, 1 payout, sparkline series | done |
| Claim page (prod) | `/exchange/challenges/9e5061dc-…` live: on-chain pools, criteria, positions, resolver | done |
| Prod challenge mirror | challenge + 2 positions + 5 anchored events indexed from real testnet txs (read-only SQL, no new writes) | done |
| Pass delegation (prod) | buyer serial 3 → delegate 0.0.11753789, tx 0.0.9137770@1796515336.001309214; delegate reuse 200, buyer 403 | done |
| SaucerSwap decision | skipped: no existing infra, multi-hour build; challenge stake is the financial action | done |
| HTS collection creation tx | markets `0.0.9137770@1796511288.912776074`; research `...@1796511293.919905974` | done |
| Buyer token association tx | `0.0.11752965@1796511321.979094345` | done |
| x402 HBAR settlement tx | https://hashscan.io/testnet/transaction/0.0.11752965@1796511323.431691116 | done |
| x402 HCS receipt tx | https://hashscan.io/testnet/transaction/0.0.9137770@1796511322.225580059 | done |
| NFT mint tx | recorded in `market_access_grants` (grant `issued`) | done |
| NFT transfer tx | recorded in `market_access_grants` (grant `issued`) | done |
| Mirror-node NFT ownership read | https://testnet.mirrornode.hedera.com/api/v1/tokens/0.0.11753033/nfts/1 | done |
| Access-feed reuse response/evidence | HTTP 200, `access_ownership_verified` + `access_reuse_verified` in manifest | done |
| Buyer manifest hash/event | `docs/evidence/buyer-manifest-local-2026-12-05.json` + anchored `buyer_manifest` event | done |
| Challenge contract id/address | `0.0.11752940` / `0xE36220c4B5d85317e8b68CDae34ffdC427D02Dd6` | done |
| Challenge market creation tx | https://hashscan.io/testnet/transaction/0.0.9137770@1796511402.954808198 | done |
| YES stake tx | https://hashscan.io/testnet/transaction/0.0.11752965@1796511404.158483656 | done |
| NO stake tx | https://hashscan.io/testnet/transaction/0.0.9137770@1796511405.369831534 | done |
| Resolution tx + evidence hash | https://hashscan.io/testnet/transaction/0.0.9137770@1796511596.311274753 | done |
| Winner claim/payout tx | https://hashscan.io/testnet/transaction/0.0.11752965@1796511596.341924386 | done || Deployed proof (remote instance) | buyer E2E + HTS issuance + reuse verified on prod (see rows above); prod challenge write skipped (prod seller keys unavailable, contract path already proven on same testnet contract) | done |
| Final submission link | `[url]` | pending |

## Window-opening checklist

At or after **Dec 3, 12:00pm ET**:

1. Record the exact start time in the working notes or first in-window commit.
2. Install pinned `solc@0.8.30`.
3. Write and compile the minimal challenge contract.
4. Deploy a smoke contract on testnet.
5. Verify direct HAPI payable contract-call semantics before building UI or
   indexing around it.
6. Provision the alias-enabled in-window buyer/challenger accounts.
7. Only then proceed down the implementation plan.

Do not treat a successful smoke contract as permission to slip the descope
discipline. The substantive proof remains NFT issuance/reuse + autonomous
buyer decision/manifest + real challenge stake/resolve/claim.
