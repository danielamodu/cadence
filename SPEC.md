# Cadence — Product Specification (`SPEC.md`)

> **Status:** Planning Draft — awaiting approval before implementation.  
> **Event:** BEYONDQUANTUM. (Parano1d Global Hackathon, `hackathon.parano1d.org`)  
> **Track:** Finance & Payments (`finance`)  
> **Tagline:** *Proof-native treasury releases for Parano1d — lock NOID on a fixed block-height schedule anyone can verify even after history prunes.*

---

## 1. Problem Statement

**10-second pitch:**  
When a token launches or a team raises NOID on Parano1d, founders promise *"the treasury is locked."* Today, buyers can only trust screenshots, Discord announcements, or centralized dashboards — and because Parano1d **prunes old block bodies over time**, historical proof of what was promised and released disappears unless independently preserved.

Meanwhile, most existing hackathon projects either wrap one of Parano1d's 6 built-in templates as a thin UI, or make unproven claims (such as holding arbitrary native tokens inside ABI 3 contract commitments).

**Why this matters on Parano1d specifically:**
1. **Pruned history breaks "trust me" audits:** A balance snapshot alone cannot tell a buyer what schedule was promised or what tranches were already released.
2. **Contract commitments ≠ native token balances:** Ordinary wallet views omit ABI 3 contract outputs; users need a clear, honest view separating **historical transition receipts** from **current unspent live State**.
3. **Token-launch trust gap:** Parano1d v2.1 ships native token launches with bonding curves, mandatory backing (`>= 0.001 NOID` per whole token), and permanent DEX graduation — yet no product unifies **launch backing health** with **verifiable NOID treasury commitments**.

---

## 2. Target Users

| User | Primary Goal | Trust Requirement |
|---|---|---|
| **NOID Holders & Token Buyers** *(Primary — Stage 1 voters)* | Verify in <30 seconds whether a project's NOID treasury is truly locked, what schedule governs it, and whether the token's curve backing is healthy. | **Zero wallet connection required.** Client-side / local-node-verifiable proofs. |
| **Token Founders & Ecosystem Teams** | Commit NOID treasury allocations (team, ops, grants, marketing) to immutable block-height schedules and share one clean, tamper-proof public trust page. | Self-custody. Cadence cannot redirect, pause, or override funds. |
| **Technical Reviewers & Auditors** *(Stage 2 judge: Ignotus Nemo)* | Inspect exact ABI 3 instructions, Poseidon2b commitment terms, adversarial boundary rejections, and post-pruning receipt verification. | Reproducible CLI tests, real consensus rejections, zero mocks. |

---

## 3. Core Features (In Scope)

### F1. Proof-Native Treasury Cohort Builder (NOID / `microNOID`)
- Create one or more **independently funded** single-beneficiary ABI 3 contract instances grouped into a logical **Launch Treasury Cohort** (e.g., *Core Team*, *Operations*, *Ecosystem Grants*).
- **Explicitly honest modeling:** Each beneficiary instance has its own Poseidon2b commitment address, `creation_id`, two persistent `u64` counters, funding output, and closing recipient. Cadence never claims independent instances share one pooled UTXO.
- Supports **two modes** clearly labeled in the UI and exported bundle:
  - **Custom ABI 3 Program Mode** *(differentiator)*: Author/configure custom bounded-integer programs (≤16 instructions, checked `u64` arithmetic, 2 persistent counters, 2 scratch registers) — shipping **Cliff + Stepped Tranche Release with Per-Call Cap** as the primary consensus-tested program *(with Two-Phase Cliff + Rate-Limited Drawdown as an optional stretch goal if ahead of schedule)*, strictly using consensus-native inputs with static safety inspection before funding.
  - **Standard Template Mode:** Direct compatibility with Parano1d's native `tranche_vesting` (*Gradual Unlock*) template for teams wanting canonical simplicity.

### F2. Consensus-Enforced Lifecycle Console
- **Define Opening (free, off-chain):** Compute & inspect the Poseidon2b commitment address, immutable authority branches (**Claim branch** when `h < deadline`, **Recovery branch** when `h >= deadline`), recipients, and `microNOID` limits.
- **Deadline & Terminal-Tranche Safety Checks:** Static pre-flight validation ensures `deadline >= final_unlock_height + MIN_CLAIM_WINDOW_BLOCKS` (preventing `h == deadline` lockout or hidden early-recovery rug rules), rejects zero-value churn calls, checks intermediate `u64` multiplication bounds (`max_steps * step_amount <= u64::MAX`), and enforces clean terminal transition to a **closing call** so penultimate claims never strand sub-dust or fee-starved remainders.
- **Fund Instance:** Create a funded contract output in exact `microNOID` (`1 NOID = 1,000,000 microNOID`) with its consensus `creation_id`.
- **Claim / Catch-up / Close:** Execute authorized continuing calls (output 0 = updated successor contract, output 1 = single payment) or closing calls (remaining balance → committed closing recipient). Every continuing call updates and prompts re-export of the **Cohort Recovery Pack** so intermediate successor openings are never lost.
- **Zero-Custody Signing Handoff:** Because Cadence never touches master secrets, funding and claim actions generate ready-to-sign Parano1d CLI / desktop-wallet commands & payloads (with exact commitment, `creation_id`, and fee model verified in `T0.2`) — plus optional wallet-extension integration only if an official browser wallet API exists.
- **Duplicate Deposit Detection & Protection:** Each deposit creates a distinct `(amount, commitment, creation_id)` output that does not merge and runs independent counters. Cadence keys every live instance by `(address, creation_id)`, warns founders against funding an existing commitment twice, and flags `DUPLICATE_COMMITMENT_WARNING` if multiple live `creation_id` outputs share one commitment address.
- **Canonical Prefix & Reorg Awareness:** Track confirmation depth, display pending vs. confirmed transitions, handle canonical block-prefix contention cleanly, and surface canonical block height `h` alongside any detected tip reorg.

### F3. Dual-Proof Verifier (The Killer Primitive)
Every confirmed contract transition produces a **Portable Evidence Bundle** (JSON) containing:
- Public initial contract opening (terms, program bytecode/instructions, initial counters, branches, closing recipient, `creation_id`) and ordered successor openings/states
- Transaction portable receipt(s) proving each historical transition in sequence
- Immutable `cohort_hash` fingerprint + display metadata (clearly marked as non-consensus display metadata)

When anyone verifies a bundle (no wallet required — with **1-click preset bundles** for instant judge testing alongside drag-and-drop upload), Cadence checks **unbroken cryptographic lineage** (`initialOpening -> receipt_1 -> ... -> latestCommitment`, preventing receipt/state splice attacks) and displays **two strictly separate verdicts**:
1. **Historical & Lineage Validity Verdict (from receipts + openings):** *"VALID / INVALID — this initial commitment existed and every transition in the chain to the latest successor commitment was validly included in consensus proof."* (Survives block-body pruning.)
2. **Current Unspentness Verdict (from live State):** *"UNSPENT / SPENT (CLOSED) / SPENT (UNTRACKED TRANSITION) / UNKNOWN (OFFLINE)"* — queried against live node State for `latestCommitment`. Distinguishes clean terminal closure from an unrecorded out-of-band continuing call, and explicitly warns that a valid historical receipt **does not** prove funds remain unspent today.

### F4. Public Launch Trust Page (`/cohort/:slug`)
One clean, shareable, **read-only** URL per token/project combining:
- **Treasury Lock Summary (Confirmed On-Chain Only):** Sums **only confirmed, live on-chain commitments** for Total Locked NOID (any declared-but-unfunded openings are excluded from totals and badged `UNFUNDED`). Displays total released, currently claimable at height `h`, locked remaining, next unlock height (`h` authoritative, `~ETA` explicitly labeled as a non-consensus block-time estimate), and deadline/recovery height.
- **Recovery Deadline Audit Badge:** Explicitly inspects who controls the `h >= deadline` Recovery branch and when it activates. If `deadline <= final_unlock_height` (allowing early recovery before the vesting schedule finishes), renders a prominent **`EARLY RECOVERY OVERRIDE` warning** and surfaces `min(next_unlock, deadline)` as the true earliest unlock horizon.
- **Immutable Cohort Fingerprint (`cohort_hash`):** Content-addressed digest over all registered instance openings so a shared `/cohort/:slug` link cannot silently swap or drop commitments ("move the goalposts") after publication.
- **Live Native Finance Context (read-only):** Linked Parano1d native token ID, fixed supply, mandatory backing floor (`>= 0.001 NOID` per whole token), live bonding-curve `C(q)` reserve backing in `microNOID`, graduation threshold progress, and DEX pool status (handling pre-launch `q=0`, active curve, graduated DEX, and unlinked states cleanly).
- **Per-Instance Audit Timeline:** Every confirmed transition with downloadable receipt bundles and one-click **"Verify independently"** modal. Survives temporary node RPC restarts via cached last-verified snapshot mode (explicitly badged with snapshot height and timestamp).
- **No-Trust-Required Badge:** Explicit distinction between *protocol-enforced facts* and *off-chain display labels* (including flagging any `cohort <-> token_id` link as **self-declared metadata** until proven otherwise).
- **Plain-English Proof Layer:** Every raw Poseidon2b hash, `microNOID` amount, block height, and ABI 3 instruction renders alongside a 1-sentence human explanation so non-technical NOID holders (Stage 1) and protocol engineers (Stage 2) read the same page effortlessly.

### F5. Adversarial Verification Suite (Proof Artifacts)
A reproducible CLI command (`cadence verify-suite`) and published report proving against a real Parano1d node/testbed:
- Premature claim attempt (`h < next_unlock`) → **rejected by consensus**
- Unauthorized caller / wrong branch attempt → **rejected by consensus**
- Exact height boundary behavior (`h - 1`, `h`, `h + 1`)
- Deadline boundary & off-by-one check (`h == deadline - 1` Claim branch vs. `h == deadline` Recovery branch, plus `deadline <= final_unlock` static rejection)
- Zero-claim churn attempt (`claimable == 0`) → **rejected**
- Catch-up claim after missed tranches + fee/dust conservation across continuing calls
- Final closing call releasing remaining value cleanly (preventing sub-dust stranded UTXOs)
- Intermediate `u64` multiplication overflow / underflow / fee-starvation guardrails
- **Lineage splice attack** (valid receipt for Contract A paired with live unspent Commitment B) → **rejected by bundle verifier**
- **Post-pruning receipt verification** (export → prune/omit original block body per verified Parano1d pruning mechanism → re-verify receipt → separately query live State)
- Confirmation/reorg handling behavior

### F6. Two-Stage Opening Vault Backup & Export (Safety Against Pruning)
- **Stage 1 (Pre-Funding Gate):** Mandatory download of the initial **Opening Recovery Pack** (all opening preimages + Poseidon2b commitment addresses) before funding instructions unlock.
- **Stage 2 (Post-Funding & Post-Claim Continuity):** One-click export of the full **Cohort Evidence Bundle** (binding consensus `creation_id`s, ordered successor openings, and portable receipts after funding and after each continuing call) so teams never lose funds or lineage after block bodies prune.
- Drag-and-drop re-import to reconstruct live status directly from node State without trusting Cadence's database.

---

## 4. Explicit Non-Goals

To keep execution ruthlessly focused and 100% honest:
- **NO native-token custody inside ABI 3 contracts.** Parano1d's native finance token balances and ABI 3 `microNOID` contract outputs are distinct state systems; Cadence locks **NOID** (`microNOID`) and reads native token/curve metrics **read-only**.
- **NO automatic curve-graduation trigger.** Parano1d has no documented consensus hook routing bonding-curve graduation proceeds into an ABI 3 contract. We will never claim or mock one.
- **NO single shared multi-beneficiary vault.** Multiple beneficiaries = multiple independent contract instances aggregated in the Cohort view.
- **NO continuous per-second streaming.** Releases are discrete block-height tranches driven by authorized calls (no on-chain timers or keepers).
- **NO custodian / admin key / server-held private keys.** Cadence never stores user master secrets, passwords, or signing keys.
- **NO AI chatbot / "AI-powered tokenomics" bloat.** Zero foundation-model cosplay.
- **NO bridge, wrapped token, lending pool, or duplicate payment-link builder.**
- **NO simulated/mocked transactions in the final demo.** Any local testbed runs must be clearly distinguished from live mainnet proof traces.

---

## 5. Acceptance Criteria (Project-Wide Definition of Done)

The project is complete **only when all of these pass independently**:
1. **End-to-End Live Lifecycle:** A real `microNOID` ABI 3 commitment (created, funded, early-claim rejected, validly claimed with successor update, closed) executes against a real Parano1d node (mainnet or documented official local node if mainnet funding is constrained — mainnet preferred for final demo proofs).
2. **Custom ABI 3 Differentiation:** At least one **non-template** custom 16-instruction ABI 3 program passes static verification, consensus execution, and adversarial boundary tests.
3. **Dual-Proof & Lineage Separation:** Portable receipt verification validates unbroken opening-to-successor lineage, succeeds **without** the original block body, AND clearly separates *historical validity* from *current unspent live State* (tested on `UNSPENT`, `SPENT (CLOSED)`, tampered, and spliced bundles — all one-click testable in `/verify`).
4. **Staggered Showcase Durability (Jan 13–29, 2027):** Public showcase cohort includes at least one confirmed claimed tranche receipt, at least one live `UNSPENT` commitment remaining locked past **Jan 29, 2027** (end of judging), and one closed instance — hosted persistently with graceful RPC-offline snapshot fallback so judges never hit HTTP 500 or empty states.
5. **Native Finance Readout:** Public Cohort page displays accurate, live `microNOID` bonding-curve / backing / graduation metrics fetched directly from Parano1d RPC (with verifiable block height & timestamp).
6. **Reproducible Adversarial Report:** Running one documented command reproduces the adversarial test matrix (including `u64` intermediate overflow, `h == deadline` boundary, sub-dust closure, and lineage splice rejection) and generates `docs/PROOF_REPORT.md` + raw JSON traces.
7. **Clean Public Submission:**
   - Live deployed web app (zero broken links, mobile-responsive, zero console errors, persistent uptime through **Jan 29, 2027**)
   - Public GitHub repo with clean README, setup instructions, architecture diagram, and zero secrets
   - Working demo video (≤ 3 minutes) hitting the 15-second killer moment first
   - Every claim in the UI, README, and demo matches verified repository code and traces
   - All BEYONDQUANTUM Rules v1.4 links complete (website, GitHub profile, public repo, own X link, demo) before **Jan 14, 2027 at 23:59 UTC**.
