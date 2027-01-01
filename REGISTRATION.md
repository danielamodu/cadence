# Cadence — Parano1d Global Hackathon (BEYONDQUANTUM.) Registration

- **Track (locks Dec 31, 2026 at 23:59 UTC):** Finance & Payments (`finance`)
- **Project Name:** Cadence
- **Tagline:**
  > Proof-native treasury releases for Parano1d — lock NOID on a fixed block-height schedule anyone can verify even after history prunes.

## Product Description
When a token launches or a team raises funds on Parano1d, buyers hear the same promise: "the treasury is locked." Today, that usually means trusting a screenshot, a dashboard, or a founder's word — and because Parano1d prunes old block bodies over time, historical proof disappears unless you save it yourself.

**Cadence** is a proof-native treasury release platform built for Parano1d token launches and ecosystem teams. Founders commit NOID (in exact `microNOID` units) to a strict block-height release schedule enforced directly by Parano1d's consensus rules — not by our backend or an admin key. Buyers and community members get one clean trust page showing:
1. **The locked treasury schedule** — beneficiary, fixed tranche amounts, unlock block heights, maturity boundary, and current unspent status.
2. **Protocol-enforced discipline** — early withdrawal attempts are rejected by the network itself; released tranches update on-chain commitments and counters automatically when claimed.
3. **Post-pruning receipt verification** — every lock and release exports a portable receipt and opening bundle that anyone can independently verify later, separating historical proof from live unspent State.
4. **Launch curve & DEX context** — paired live view of a token's native bonding-curve backing reserves and DEX graduation status alongside its NOID treasury commitments.

## Parano1d Integration
Cadence is built natively on Parano1d v2.1 primitives (no EVM bridges, no centralized custody, no mocked verification):
- **ABI 3 Proof-Native Contracts (`microNOID`):** Uses exact integer arithmetic, block-height conditions, immutable beneficiary/closing rules, and persistent 64-bit counters to enforce scheduled treasury releases across continuing calls. Each beneficiary commitment is an independently funded contract instance whose rules cannot be overridden by Cadence's web app.
- **Portable Receipts & Pruned-History Verification:** Because Parano1d prunes old block bodies, Cadence treats portable receipts and saved contract openings as first-class artifacts — allowing users to verify past releases independently and separately query current live State to confirm remaining locked balances are still unspent.
- **Native Finance Context:** Reads Parano1d's native bonding-curve cash/reserve state (`microNOID`) and DEX graduation status so buyers can inspect launch health and locked NOID treasury commitments in one place.

*(Note: Cadence explicitly keeps NOID-denominated ABI 3 custody separate from native token balances — no unproven cross-custody claims.)*

## What We Will Build During Jan 1–14, 2027
- **Core contract lifecycle & CLI/API integration:** Create, fund, inspect, claim, and recover scheduled NOID commitments on the live Parano1d network.
- **Adversarial verification suite:** Reproducible proof traces showing premature claim rejection, valid height-gated tranche releases, successor commitment updates, integer/height boundary tests, and post-pruning receipt verification.
- **Portable receipt exporter & verifier UI:** One-click download/import/verification of public contract openings and transaction receipts paired with live unspent State checks.
- **Web app & launch trust page:** Clean, public-facing treasury pages with bonding-curve/DEX reserve readouts and zero wallet required to verify.

## Pre-Existing Work Disclosure
New project created specifically for BEYONDQUANTUM (Parano1d Global Hackathon). Zero pre-existing application code. Any standard open-source libraries or Parano1d SDK/RPC interfaces used will be documented in the public repository.

## Registration Checklist (Completed Dec 31, 2026 — ID `#143`, `cadence-0e4b85b4`)
- [x] Primary track selected: **Finance & Payments**
- [x] Verified Parano1d wallet connected
- [x] **GitHub connected** (required to auto-mark project `Accepted`)
- [x] Contact email entered
- [x] Cover image uploaded (`1600×900` PNG)
- [x] Logo uploaded (`512×512` PNG)
- [x] Team section filled
- [x] Registration submitted and visible as `Accepted` in public catalogue
