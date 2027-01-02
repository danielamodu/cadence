# Cadence — Demo Script (`<= 3:00` for BEYONDQUANTUM.)

> **Rule:** First 15–20 seconds must hit the killer proof moment immediately. No slow intros, no login screens, no mocked transactions.

---

## Pre-Recording Checklist
- [ ] Synced Parano1d v2.1.0 node running on loopback (`127.0.0.1:9601`)
- [ ] `apps/api` running with seeded staggered mainnet showcase cohort (`T4.2`)
- [ ] `apps/web` open in clean incognito browser at `1440×900` (zero wallet connected)
- [ ] Terminal window ready with `cadence bundle verify` command and `docs/PROOF_REPORT.md`
- [ ] Backup screenshots + pre-confirmed mainnet txids ready in case a live block takes >30s

---

## Shot-by-Shot Choreography (Target: `2:45`)

### `0:00 – 0:20` — The Killer Hook (Consensus Rejection First)
- **Visual:** Terminal + `/proofs` showing a real funded `CUSTOM_ABI3` treasury commitment attempting a premature claim before its cliff block height → **rejected by Parano1d consensus**.
- **Voiceover:** *"When a token launches on Parano1d, founders say the treasury is locked—then history prunes after 42 blocks. This is Cadence: a founder just tried to claim early, and Parano1d's own consensus rejected it."*

### `0:20 – 1:05` — Beyond Templates: 9-Instruction Custom ABI 3 Builder (`/create`)
- **Visual:** Open `/create`, toggle `CUSTOM_ABI3 (9/16 OPS)` vs `STANDARD_TEMPLATE (4/16 OPS)`. Deliberately set `Recovery Deadline` too close to final unlock → show **`EARLY_RECOVERY_OVERRIDE`** fire live in-browser. Fix deadline → static audit goes green → click **Download Stage 1 Opening Pack JSON** → show zero-custody `parano1d-cli contract …` handoff unlock.
- **Voiceover:** *"Parano1d already ships a 4-instruction gradual-unlock template. Cadence goes further: a 9-instruction custom ABI 3 program adding explicit cliffs, per-call caps, forfeit-on-miss claim windows, and a distinct post-schedule recovery authority—audited statically before a single microNOID moves, with zero custody."*

### `1:05 – 1:55` — The Dual-Proof Verifier & Post-Pruning Proof (`/verify` + CLI)
- **Visual:** Open `/verify` (zero wallet connected).
  1. Click **Spliced Lineage Attack** preset → instant red `INVALID` caught offline by `verifyLineage`.
  2. Click **Tampered Receipt** preset → `INVALID` rejected by live node `paranoid_verifyObjectReceipt`.
  3. Verify the **real mainnet post-pruning bundle** (>42 blocks old, original block body pruned) → Card 1 **Historical & Lineage Proof = `VALID`**, Card 2 **Live State = `UNSPENT`** (and show closed instance flipping to `SPENT_CLOSED`).
  4. Flash terminal running `cadence bundle verify` directly against local node to prove zero trust in our backend.
- **Voiceover:** *"Because Parano1d prunes block bodies after 42 blocks, a receipt proves the past—never that funds are still unspent today. Cadence checks unbroken lineage to stop splice attacks, verifies receipts after pruning, and queries live `(slot_index, creation_id)` State on a separate card."*

### `1:55 – 2:30` — Public Launch Trust Page (`/cohort/:slug`)
- **Visual:** Open the live staggered mainnet showcase cohort `/cohort/cadence-showcase`. Highlight:
  - Confirmed-only locked NOID total (`UNFUNDED` excluded)
  - Immutable `cohort_hash` fingerprint
  - Plain-English proof translation on each independent commitment
  - Read-only Native Finance bonding-curve `C(q)` & backing floor readout (`SELF-DECLARED METADATA` badge)
  - Mention graceful offline-snapshot fallback (no HTTP 500 if the node restarts)

### `2:30 – 2:45` — Close & Verification Links (`/proofs`)
- **Visual:** Show `/proofs` Adversarial Proof Matrix + GitHub repo (`github.com/danielamodu/cadence`).
- **Voiceover:** *"Zero custody, exact bigint microNOID math, 121+ automated tests, and real mainnet receipts you can verify on your own node. That's Cadence."*
