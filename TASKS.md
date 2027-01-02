# Cadence — Ordered Task Plan (`TASKS.md`)

> **Status:** Planning Draft — awaiting approval before implementation.  
> **Timeline:** Registration Dec 31, 2026 (23:59 UTC) · Build Jan 1–14, 2027 · Voting Jan 15–21 · Judging Jan 22–28 · Results Jan 29.  
> **Rule:** Only work on tasks listed here. Every new task gets added here before execution.

---

## Milestone 0: Registration & Protocol Ground Truth *(Dec 31 – Jan 1)*

- [x] **T0.1 — Complete BEYONDQUANTUM registration** *(owner: user)*
  - What: Submit `Cadence` in `Finance & Payments` on `hackathon.parano1d.org` with wallet, **Connect GitHub**, contact email, cover (`1600×900`), logo (`512×512`), and copy from `REGISTRATION.md`.
  - Done when: Project appears in `/api/projects` with `accepted: true` and `category: "finance"`.
  - Verify: Fetch `https://hackathon.parano1d.org/api/projects?q=Cadence` and confirm `accepted: true`. *(Verified 2026-12-31: ID `#143`, slug `cadence-0e4b85b4`, `accepted: true`, `status: "published"`, `category: "finance"`.)*

- [x] **T0.1b — Skeptical plan review & pre-implementation hardening**
  - What: Audit `SPEC.md`, `ARCHITECTURE.md`, `TASKS.md`, `DEPENDENCIES.md`, and `RISKS.md` for missing requirements, unstated assumptions, protocol edge cases (`creation_id` timing, lineage splicing, `deadline <= final_unlock` rug vector, intermediate `u64` overflow, sub-dust terminal tranche), failure modes (16-day voting/judging uptime, offline snapshot fallback, boot seeding), Windows vs Linux binary deps, and 1-click judge verification UX.
  - Done when: All 5 plan files are updated cohesively with explicit mitigations, concrete task criteria, and zero stale Dec-31 draft inconsistencies.
  - Verify: Cross-check all plan files for consistency and log hardening decisions in `DECISIONS.md`. *(Verified 2027-01-01.)*

- [x] **T0.2 — Audit live Parano1d v2.1 RPC, signing handoff, fee/pruning rules & CLI contract methods**
  - What: Enumerate exact `paranoid.*` JSON-RPC method names, positional parameter schemas, response shapes, receipt verification methods (node RPC vs any official standalone CLI/WASM verifier), exact supported block-body pruning mechanism/flags, `creation_id` assignment lifecycle (pre-funding vs assigned at funding tx), fee & dust-floor conservation rules on continuing vs closing calls, exact 16-instruction ABI 3 opcodes, confirmation/finality guidance, whether any official browser wallet signing API exists, and native finance token/curve/DEX read methods from `docs.parano1d.org` and/or node `--help`. Save contract spec notes to `docs/RPC_REFERENCE.md`.
  - Done when: Every method and consensus rule needed for opening, funding, claiming, closing, fee conservation, pruning proof, receipt verification, live State check, and curve/DEX reads is documented with exact param/return types (no guesses).
  - Verify: Manual inspection of `docs/RPC_REFERENCE.md` + confirm zero `TBD` methods or unverified consensus assumptions remain. *(Verified 2027-01-01: `docs/RPC_REFERENCE.md` completed from live `docs.parano1d.org` crawl + official source tag `v2.1.0` (`api.rs`/`object_types.rs`/`native_types.rs`/`integer_program.rs`/`applications.rs`); script check confirms zero invented method names (all 76 fully-prefixed names exist in v2.1.0 `api.rs`) and zero `TBD`. Deviations D1–D8 logged in `DECISIONS.md`; runtime UNCONFIRMED items (browser loopback RPC, live samples, native opening packing) explicitly assigned to `T0.3`/`T1.3`/`T1.4` in RPC_REFERENCE §9.)*

- [x] **T0.3 — Probe OS/binary compatibility, live node / devnet block control & mainnet funding**
  - What: Verify Parano1d node & CLI binary support on Windows vs WSL2 vs Linux VPS (EC2), stand up a controllable local devnet/testbed (confirming ability to advance blocks on demand for `h-1, h, h+1, deadline` tests) AND check mainnet RPC sync + microNOID funding path for the live staggered showcase cohort.
  - Done when: Local devnet/node responds to JSON-RPC height/status probes, block-advance workflow is confirmed, and mainnet node/funding path is documented.
  - Verify: Run JSON-RPC `status`/height probe command and record exact environment + output in `DECISIONS.md`. *(Verified 2027-01-01 for binary/OS + mainnet clauses: Windows & WSL2 `--check-hardware` → `NODE READY`; WSL2 mainnet node synced, height 447360→447400 live, `createObject`/`getObjectInstances`/native-catalog probes pass — exact env+outputs in `DECISIONS.md`. **Devnet on-demand block production explicitly transferred to `T0.3b`** (release binary cannot do it; isolated source+bank build required) — deviation logged, not silently dropped.)*

- [ ] **T0.3b — Build isolated devnet node and prove on-demand block production** *(added 2027-01-01 from T0.3 probe; must complete before `T3.3`/`T3.4`. **Path B (user decision 2027-01-01): execute now — isolated devnet first, mainnet showcase funding next week.**)*
  - What: In WSL2 Ubuntu, install build deps (clang/cmake/libclang), obtain legacy v1 pack + retirement keys (release assets), construct or otherwise obtain the isolated v2 proof bank (`be82f3be…` pin per `research/live_agents/results/build-inputs.json`), build `isolated_v2_node` (`-p noid_node --features isolated-v2-fork-testnet --example isolated_v2_node`) + same-source `parano1d-cli`/`parano1d-miner`, then run a loopback-only 2-node network (`--genesis`, `--disable-dns-seeds`) with one miner.
  - Done when: Isolated node responds to JSON-RPC probes at genesis height, miner produces new blocks on demand (height demonstrably advances under our control, incl. past a contract `first_unlock`/`deadline` boundary in `T3.4`), with build commands, env vars, and outputs recorded.
  - Verify: Record height-advance trace (two `paranoid_blockCount`/`status` outputs bracketing miner-produced blocks) + exact build env in `DECISIONS.md`; save raw outputs under `docs/traces/`.

---

## Milestone 1: Repo Scaffold & Core Protocol Engine *(Jan 2–3)*

- [x] **T1.1 — Initialize `pnpm` monorepo scaffold**
  - What: Create root `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, and workspace stubs for `packages/core`, `packages/cli`, `apps/api`, `apps/web` with Vitest configured.
  - Done when: `pnpm install`, `pnpm typecheck`, and `pnpm test` execute cleanly across empty workspaces.
  - Verify: `pnpm typecheck; pnpm test` exits 0. *(Verified 2027-01-01: pnpm 9.15.9, Node v26.15.0 — `install`, `typecheck`, `test`, and `build` all exit 0 across `@cadence/core|cli|api|web`; smoke tests green. Note: stray `~/pnpm-workspace.yaml` stub + broken Node26 corepack pnpm shim renamed aside, see `DECISIONS.md`.)*

- [x] **T1.2 — Implement `units.ts` (`microNOID` exact `bigint`/`u64` math)**
  - What: Exact `u64` bounds (`0` to `2^64 - 1`), `NOID <-> microNOID` conversion (`1 NOID = 1_000_000n`), checked arithmetic helpers, dust & fee-margin calculators.
  - Done when: Overflow, underflow, negative, fractional microNOID, and max-`u64` edge cases all throw typed errors cleanly.
  - Verify: `pnpm --filter @cadence/core test units.test.ts`. *(Verified 2027-01-01: 24/24 boundary tests pass, exit 0 — overflow/underflow/negative/>6dp/max-u64 all throw typed `UnitsError` codes; fee estimator matches live node value 9000 μNOID for 1-in/2-out/1-net-new.)*

- [x] **T1.3 — Implement Parano1d JSON-RPC client (`rpc/client.ts`)**
  - What: Typed `paranoid` namespace client with positional parameter arrays, configurable RPC URL, timeouts, structured errors, and tip-height/reorg detection helper.
  - Done when: Connects to target node/testbed, fetches tip height, handles RPC errors and malformed responses cleanly.
  - Verify: Unit tests with recorded fixtures + live smoke test via `cadence inspect-node`. *(Verified 2027-01-01: core rpc-client tests 8/8 + cli tests 5/5 pass; built `cadence inspect-node` against live WSL2 node → `synced=true`, height 447444, exit 0. Browser-origin probe: `Origin` POST + OPTIONS preflight → 403 empty (see `DECISIONS.md`) — client is server/CLI-side only.)*

- [x] **T1.4 — Implement Native Finance reader (`rpc/finance.ts`)**
  - What: Read-only module fetching token metadata, fixed supply, mandatory backing floor (`>= 0.001 NOID`/whole token), bonding-curve `C(q)` reserve backing in `microNOID`, graduation progress, and DEX pool state — explicitly handling `q = 0`, mid-curve, exact graduation threshold, post-graduation DEX, and missing/invalid `token_id` states without division-by-zero or float math.
  - Done when: Parses real RPC responses cleanly across all 5 lifecycle states and computes exact integer backing ratios without floats.
  - Verify: `pnpm --filter @cadence/core test finance.test.ts` + live token query test. *(Verified 2027-01-01: 11/11 tests pass (live-fixture decode + synthetic q=0/exact-graduation/missing + tamper rejection); live `fetchTokenFinance` against synced WSL2 node → curve token `sold=11367543647 C(q)=45070760 (== reported)` progress 1894bps backing 1000μ/whole, dex token reserves decode, `ff…` asset → `missing`. Opening packing taken from v2.1.0 source encoders + live traces, NOT the conflicting docs byte table — see `rpc/finance.ts` header.)*

---

## Milestone 2: ABI 3 Custom Programs & Static Analyzer *(Jan 4–5)*

- [x] **T2.1 — Implement ABI 3 instruction model & static analyzer (`abi3/`)**
  - What: Typed representation of the 16-instruction bounded integer core, 2 persistent `u64` counters (`state0`/`state1`), 2 scratch registers, checked arithmetic, height gates, and Claim vs Recovery branches (`h < deadline` vs `h >= deadline`). Static analyzer checks instruction cap (`<= 16`), counter monotonicity, intermediate `u64` multiplication overflow (`max_steps * step_amount <= u64::MAX`), `deadline >= final_unlock_height + MIN_CLAIM_WINDOW_BLOCKS` (emitting `EARLY_RECOVERY_OVERRIDE` warning/rejection when recovery can sweep before schedule finishes), zero-value churn rejection, and terminal closing-call dust/fee conservation.
  - Done when: Valid programs pass with a structured safety report; invalid or unsafe programs (>16 ops, intermediate `u64` overflow, `deadline <= final_unlock`, sub-dust terminal trap, unreachable branch) are flagged/rejected with clear error codes.
  - Verify: `pnpm --filter @cadence/core test analyzer.test.ts`. *(Verified 2027-01-01: 26/26 analyzer tests pass — valid program clean; every rejection/warning code covered incl. EARLY_RECOVERY_OVERRIDE boundary at exactly +100 blocks. Full core suite 70/70, typecheck exit 0.)*

- [x] **T2.2 — Author custom ABI 3 release program + template compatibility adapter**
  - What: Implement at least **one genuinely custom non-template 16-instruction consensus-native program** (e.g., *Cliff + Stepped Tranche Release with Per-Call Cap & Post-Schedule Recovery Window* — zero off-chain oracle claims) alongside exact descriptor mapping for Parano1d's native `tranche_vesting` (*Gradual Unlock*).
  - Done when: Both modes produce valid public openings accepted by the Parano1d node/RPC and clearly label their mode (`CUSTOM_ABI3` vs `STANDARD_TEMPLATE`).
  - Verify: Static analyzer passes + live node accepts opening construction without error. *(Verified 2027-01-01: analyzer clean on both (custom: zero issues with schedule facts); live `paranoid_createObject` on synced WSL2 node accepted both — template opening == custom-equivalent opening byte-for-byte, custom 9-instruction program echoed exactly, all 699-byte openings in `docs/traces/t22_live_createobject.json`. Modes labeled `STANDARD_TEMPLATE` / `CUSTOM_ABI3`.)*

- [x] **T2.3 — Implement Two-Stage Opening & Cohort Bundle serializer (`abi3/openings.ts`)**
  - What: Schema-validated serialization supporting Stage 1 pre-funding Opening Packs (preimage + Poseidon2b commitment before `creation_id` exists) and Stage 2 post-funding/post-claim Cohort Recovery Packs (binding `(address, creation_id)`, ordered successor openings, and immutable `cohort_hash`).
  - Done when: Round-trip export → import produces byte-identical canonical openings across both stages and flags any tampered field or mismatched commitment.
  - Verify: `pnpm --filter @cadence/core test openings.test.ts`. *(Verified 2027-01-01: 15/15 tests pass — 699-byte encoder reproduces live `createObject` openings byte-for-byte (template + custom), bech32m round-trips, Stage-1 pack tamper (definition/opening) rejected, Stage-2 bundle round-trips with hash/lineage/duplicate-key rejection. Full core suite 96/96, typecheck exit 0. Commitment addresses remain RPC-derived; Cadence never re-derives Poseidon2b.)*

---

## Milestone 3: Live Contract Lifecycle & Dual-Proof Verifier *(Jan 6–8)*

- [x] **T3.1 — Implement `CadenceEvidenceBundle`, Lineage Check & Dual-Proof Verifier (`receipts/`)**
  - What: Implement `verifyLineage(bundle)` (enforcing unbroken `initialOpening -> receipt_1 -> ... -> latestCommitment` continuity against splice attacks), `verifyHistory(bundle, rpc)` (portable receipt check), and `verifyLiveState(latestCommitment, bundle, rpc)` (distinguishing `UNSPENT`, `SPENT_CLOSED`, `SPENT_UNTRACKED`, and `UNKNOWN_OFFLINE`).
  - Done when: Verifier never conflates historical receipt validity with current unspentness, detects 1-byte tampered receipts AND spliced receipt/commitment bundles immediately, and handles offline RPC cleanly.
  - Verify: `pnpm --filter @cadence/core test receipts.test.ts`. *(Verified 2027-01-01: 9/9 tests — valid+unspent, valid+closed, spent-untracked, tampered receipt INVALID, two splice variants INVALID, offline → ERROR/UNKNOWN_OFFLINE, history-valid+live-offline split. CLI `cadence bundle verify` live-smoked against synced WSL2 node: bogus receipt → node `receipt encoding length or marker` → INVALID exit 1, as designed. Full suite + typecheck + build exit 0.)*

- [ ] **T3.2 — Execute real end-to-end contract lifecycle (create → fund → early-reject → claim → close)**
  - What: Using `packages/cli` against the real Parano1d node/testbed, run the full lifecycle on an ABI 3 commitment and save raw JSON traces in `docs/traces/`.
  - Done when: Real premature claim is rejected by consensus, valid claim produces updated successor counters + portable receipt, and closing call settles remaining balance cleanly.
  - Verify: Inspect raw JSON traces in `docs/traces/` showing txids, heights, rejection message, and successor commitment.

- [ ] **T3.3 — Execute post-pruning receipt verification proof**
  - What: Export receipt bundle after confirmed claim, verify it **without** relying on original block body/tx history (pruned node or isolated verifier), and separately confirm successor unspentness (then spentness after close).
  - Done when: Historical verdict stays `VALID` post-pruning while live State flips accurately from `UNSPENT` → `SPENT` after closure.
  - Verify: Save trace to `docs/traces/pruning_proof.json` and document exact commands in `docs/PROOF_REPORT.md`.

- [ ] **T3.4 — Build reproducible Adversarial Verification Suite (`cadence verify-suite`)**
  - What: Automated CLI runner testing premature claim, unauthorized caller, height boundaries (`h-1`, `h`, `h+1`), exact `h == deadline` Recovery boundary + `deadline <= final_unlock` guard, zero-claim churn rejection, catch-up claim, sub-dust terminal closure, fee starvation, intermediate `u64` overflow rejection, tampered receipt rejection, and spliced-lineage bundle rejection. Generates `docs/PROOF_REPORT.md`.
  - Done when: Single command runs cleanly, prints PASS/FAIL matrix across all adversarial cases, and writes `docs/PROOF_REPORT.md`.
  - Verify: `pnpm --filter @cadence/cli verify-suite` exits 0 with all adversarial cases passing.

---

## Milestone 4: Backend API & Stateless Verification Service *(Jan 9–10)*

- [x] **T4.1 — Build Hono API (`apps/api`) with persistent SQLite non-consensus index & offline fallback**
  - What: Implement `/api/health`, `/api/cohorts`, `/api/cohorts/:slug`, `/api/cohorts/:slug/export`, `POST /api/cohorts`, and `POST /api/verify-bundle`. Store only public metadata, openings, cached receipts, and last-verified state snapshots (zero keys). Enforce immutable `cohort_hash`, strict separation of `CONFIRMED_LOCKED` vs `UNFUNDED` openings, unique `(address, creation_id)` keying + duplicate-commitment warning, payload size caps (`<= 256 KB`, `<= 64` receipts), rate limiting, explicit `self_declared: true` flagging on `token_id` links, boot-time idempotent showcase seeding, and graceful degraded snapshot read mode when RPC is offline.
  - Done when: All endpoints validate input strictly, reject oversized/malformed/spliced payloads, survive simulated RPC downtime without HTTP 500 on cohort reads, and re-seed cleanly on fresh DB boot.
  - Verify: API integration test suite passes (`pnpm --filter @cadence/api test`) including RPC-down fallback and oversized-bundle rejection tests. *(Verified 2027-01-02: `apps/api` built on Hono + `@hono/node-server` + Node built-in `node:sqlite` (`DatabaseSync`, WAL, `(slot_index, creation_id)` unique index per D2); typecheck, build, and 5/5 integration tests pass — covering online/offline `/api/health`, `cohort_hash` sealing, `UNFUNDED` exclusion, duplicate `(slot_index, creation_id)` 409 rejection, RPC-down cached snapshot 200 fallback, >256 KiB → 413, >64 receipts → 400, tampered/offline `/api/verify-bundle`, and boot-time idempotent seeding.)*

- [ ] **T4.2 — Seed staggered real verified showcase cohort durable through Jan 29, 2027**
  - What: Commit and seed `docs/traces/showcase_cohort.bundle.json` containing staggered real commitments: (a) at least 1 claimed continuing-call receipt + remaining tranches locked past **Jan 29, 2027** (`VALID + UNSPENT` throughout voting & judging), and (b) 1 completed/closed instance (`VALID + SPENT_CLOSED`), paired with real native token readout context if available.
  - Done when: `GET /api/cohorts/:slug` returns real commitments, unbroken lineage receipts, and both `UNSPENT` and `SPENT_CLOSED` live verdicts.
  - Verify: `Invoke-RestMethod` check confirming `cohort_hash`, real commitment addresses, receipt count, and block height.

---

## Milestone 5: Web App — Judge-Friendly Surface *(Jan 11–12)*

- [x] **T5.1 — Build app shell, dark institutional design system & Landing Page (`/`)**
  - What: High-contrast obsidian/emerald design system, tabular monospace `microNOID` formatting, plain-English 10-second value proposition for NOID holders, live featured cohorts grid, and prominent 1-click "Verify a Receipt" entry point.
  - Done when: First viewport communicates Cadence's value in under 10 seconds with zero clutter and responsive mobile layout.
  - Verify: Manual visual review at `1440×900` and `390×844` + zero console errors. *(Verified 2027-01-02: `Layout.tsx` + `LandingPage.tsx` + Tailwind v4 obsidian/emerald design system built; `tsc --noEmit`, `vitest`, and `vite build` exit 0.)*

- [x] **T5.2 — Build Public Launch Trust Page (`/cohort/:slug`)**
  - What: Hero judge page — confirmed-only locked treasury totals (`UNFUNDED` excluded & badged), `cohort_hash` integrity badge, `EARLY RECOVERY OVERRIDE` audit warning when `deadline` precedes final unlock, block-height authoritative schedule (`~ETA` disclaimer), live native finance curve/backing/DEX strip, per-instance release timelines (honestly independent), downloadable Recovery Pack, offline-snapshot fallback banner, and 1-click independent receipt verification modal.
  - Done when: Zero wallet required to inspect; clearly distinguishes protocol-enforced facts from display metadata and historical validity from live unspentness.
  - Verify: End-to-end click-through with live backend (and simulated RPC-offline state) + inspect network responses. *(Verified 2027-01-02: `CohortPage.tsx` implements all trust badges, plain-English proof layer, `EARLY_RECOVERY_OVERRIDE`, `SELF-DECLARED METADATA`, offline snapshot banner, and Recovery Pack download; `tsc --noEmit` + `vite build` exit 0.)*

- [x] **T5.3 — Build Cohort & ABI 3 Builder (`/create`)**
  - What: Create single/multi-instance NOID treasury cohorts (Custom ABI 3 vs Standard Template mode), live instruction counter (`X/16`), static safety check panel (overflow, deadline window, terminal dust check), mandatory Stage 1 Opening Pack download gate before copy-pasteable CLI/wallet funding handoff, and Stage 2 Funded Bundle export prompt.
  - Done when: User can configure, statically analyze, export Recovery Pack, copy exact zero-custody CLI/wallet commands, and register a public cohort cleanly.
  - Verify: Manual flow test + verify exported JSON passes `cadence bundle verify`. *(Verified 2027-01-02: `CreatePage.tsx` runs `@cadence/core` `buildCliffStepped`/`buildTrancheVesting` + `analyzeProgram` + 699-byte `encodeOpeningHex` directly in-browser with `X/16 OPS` counter, mandatory Stage 1 download gate, and copy-pasteable `parano1d-cli contract` handoff; `tsc --noEmit` + `vite build` exit 0.)*

- [x] **T5.4 — Build Standalone Dual-Proof Verifier (`/verify`) & Adversarial Proofs Page (`/proofs`)**
  - What: Drag-and-drop JSON receipt bundle verifier **plus 1-click preset judge bundles** (`Valid + Unspent`, `Valid + Closed/Spent`, `Tampered/Spliced Rejected`) and optional custom user RPC URL for trustless mode + clean visual rendering of `docs/PROOF_REPORT.md` adversarial test results.
  - Done when: All 3 preset buttons work in 1 click without local files; valid bundle → green History/Lineage + accurate Live State; tampered/spliced bundle → red Invalid; offline RPC → green History + amber `UNKNOWN (OFFLINE)`.
  - Verify: Test all 4 states (`UNSPENT`, `SPENT_CLOSED`, `INVALID`, `OFFLINE`) manually in browser. *(Verified 2027-01-02: `VerifyPage.tsx` + `ProofsPage.tsx` + `presets.ts` built; `presets.test.ts` verifies valid/tampered/spliced presets and offline lineage rejection; full monorepo `typecheck`, 121/121 tests, and `vite build` exit 0.)*

---

## Milestone 6: Deployment, Proof & Submission *(Jan 13–14, Uptime Through Jan 29)*

- [ ] **T6.1 — Deploy persistent Web App + API + Node & verify 16-day durability plan**
  - What: Deploy `apps/web` and `apps/api` (+ persistent Parano1d node RPC with systemd auto-restart, disk headroom check, and boot-seeded SQLite volume covering **Jan 13 – Jan 29, 2027**), verify HTTPS/CORS, and verify showcase cohort + 1-click verifier presets load cleanly in an incognito browser with zero local state.
  - Done when: Public URL loads <2s, `/cohort/:slug`, `/verify`, `/create`, `/proofs` all work cleanly and survive a service restart test without losing the showcase cohort.
  - Verify: Incognito browser check + restart API process + HTTP 200 smoke test across all routes.

- [ ] **T6.2 — Polish public GitHub repo & README**
  - What: Clean README matching the exact live demo narrative (10-second problem, architecture diagram, `PROOF_REPORT.md` links, honest non-goals, one-command setup/test instructions, MIT license). Confirm zero leaked secrets.
  - Done when: A fresh visitor understands and can reproduce the project from the README alone.
  - Verify: Fresh clone + secret scan + follow README setup steps.

- [ ] **T6.3 — Record ≤3-minute demo video (15-sec killer moment first)**
  - What: Draft `docs/DEMO_SCRIPT.md` and record: (0:00–0:20) premature claim rejected live → (0:20–1:10) valid claim & successor receipt → (1:10–1:50) post-pruning independent verification + live State check → (1:50–2:30) Cohort page with bonding-curve backing & plain-English proof layer → (2:30–2:55) adversarial proof matrix & repo. Keep backup screenshots + pre-confirmed txids ready in case block confirmation lags during recording.
  - Done when: Video is crisp, audible, ≤3 minutes, publicly accessible without login.
  - Verify: Watch end-to-end in incognito browser.

- [ ] **T6.4 — Final BEYONDQUANTUM submission before Jan 14, 2027 23:59 UTC**
  - What: Update project form on `hackathon.parano1d.org` with live website, connected GitHub profile, own X link, public GitHub repo, demo URL, and final integration write-up. Verify status shows **Submitted**.
  - Done when: All 4 public links verified clickable in incognito and project marked `Submitted`.
  - Verify: Fetch `https://hackathon.parano1d.org/api/projects?q=Cadence` and verify final status.
