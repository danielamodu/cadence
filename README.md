# Cadence

**Proof-native treasury releases for Parano1d — lock NOID on a fixed block-height schedule anyone can verify even after history prunes.**

> Built for **BEYONDQUANTUM. (Parano1d Global Hackathon)** · Track: **Finance & Payments** (`#143` · `cadence-0e4b85b4`)

---

## 10-Second Problem

When a token launches or a team raises NOID on Parano1d, founders promise *"the treasury is locked."* Today, buyers can only trust screenshots or Discord posts—and because Parano1d **prunes block bodies after 42 blocks**, historical proof disappears unless independently preserved. Ordinary wallet views also omit ABI 3 contract outputs, and a valid past receipt alone never proves remaining funds are still unspent today.

## What Cadence Does

Cadence locks **NOID (`microNOID`)** into immutable **Parano1d v2.1 ABI 3** block-height schedules enforced by consensus—not by our backend or an admin key—and gives anyone a zero-wallet, tamper-proof way to verify them:

1. **Beyond Built-In Templates (`CUSTOM_ABI3` — 9/16 instructions):** Alongside exact compatibility with Parano1d's native 4-instruction `tranche_vesting` (*Gradual Unlock*) template, Cadence ships a custom **Cliff + Stepped Tranche Release with Per-Call Cap & Post-Schedule Recovery Window** enforcing explicit cliffs, per-call caps, total vesting ceilings, forfeit-on-miss claim windows, and a distinct post-schedule recovery authority—all statically checked before funding.
2. **Dual-Proof Verifier (History ≠ Live State):** Checks unbroken `initialOpening → receipt_1 → … → latestCommitment` lineage (blocking receipt/state splice attacks) and reports **Historical Validity** (survives 42-block pruning via `paranoid_verifyObjectReceipt`) separately from **Live Unspentness** (`UNSPENT` / `SPENT_CLOSED` / `SPENT_UNTRACKED` / `UNKNOWN_OFFLINE` via live `(slot_index, creation_id)` State).
3. **Public Launch Trust Page (`/cohort/:slug`):** Confirmed-only locked totals (`UNFUNDED` excluded & badged), immutable `cohort_hash`, `EARLY_RECOVERY_OVERRIDE` rug-vector warnings when recovery precedes final unlock, plain-English proof translations, read-only native bonding-curve `C(q)` & DEX backing context (`self_declared` metadata badge), and graceful cached-snapshot fallback if the node restarts.
4. **Zero-Custody & Pruning-Safe Backups:** Cadence never touches master secrets or signing keys. Founders download a mandatory Stage 1 Opening Pack before funding via `parano1d-cli contract …` and export Stage 2 Cohort Recovery Packs after funding/claims.

---

## Architecture

```mermaid
flowchart LR
    WEB["apps/web<br/>(React + Vite + Tailwind)<br/>Cohort Page · ABI 3 Builder · 1-Click Verifier"]
    API["apps/api<br/>(Hono + node:sqlite)<br/>Non-Consensus Index · Snapshot Fallback"]
    CORE["packages/core<br/>(Pure TypeScript · bigint/u64)<br/>ABI 3 Analyzer · 699B Codec · Dual-Proof Verifier · Finance C(q)"]
    CLI["packages/cli<br/>(cadence CLI)<br/>inspect-node · bundle verify"]
    NODE["Parano1d v2.1.0 Node<br/>(Loopback JSON-RPC: paranoid_*)"]

    WEB --> CORE
    WEB --> API
    API --> CORE
    API --> NODE
    CLI --> CORE
    CLI --> NODE
```

- **Protocol Ground Truth:** Audited directly against `docs.parano1d.org` and official `v2.1.0` source (`848209d…`) in [docs/RPC_REFERENCE.md](docs/RPC_REFERENCE.md).
- **Explicit Non-Goals (Honest Boundaries):**
  - No native-token custody inside ABI 3 contracts (ABI 3 holds `microNOID`; native token bonding curves & DEX pools are read-only context).
  - No automatic curve-graduation trigger (not a documented v2.1.0 consensus hook).
  - No single shared multi-beneficiary UTXO (cohorts aggregate independent `(slot_index, creation_id)` instances).
  - No browser-wallet signing API in v2.1.0 (zero-custody `parano1d-cli contract …` handoff).

---

## Quick Start & Reproducible Verification

**Prerequisites:** Node.js `>= 22.5` (for built-in `node:sqlite`), `pnpm >= 9`, and an optional local Parano1d v2.1.0 node on `http://127.0.0.1:9601`.

```bash
# 1. Install dependencies
pnpm install

# 2. Typecheck all 4 workspaces (core, cli, api, web)
pnpm typecheck

# 3. Run full test suite (121 tests: units, rpc, finance C(q), ABI 3 analyzer, 699B openings, dual-proof receipts, CLI, API, web presets)
pnpm test

# 4. Build all packages
pnpm build
```

### Run Locally (API + Web)

```bash
cp .env.example .env.local
# Terminal 1: Start co-located Hono API (http://127.0.0.1:8787)
pnpm --filter @cadence/api start

# Terminal 2: Start Vite web app (http://localhost:5173, proxies /api -> :8787)
pnpm --filter @cadence/web dev
```

### Independent CLI Verification (Zero Trust in Cadence Server)

```bash
# Inspect live Parano1d node status, ABI 3 protocol, and native finance activation
pnpm --filter @cadence/cli exec node dist/cli.js inspect-node

# Independently verify a portable CadenceEvidenceBundle JSON against your own node
pnpm --filter @cadence/cli exec node dist/cli.js bundle verify <bundle.json> --rpc http://127.0.0.1:9601
```

---

## Proof Artifacts & Repository Map

| Path | Purpose |
|---|---|
| [SPEC.md](SPEC.md) | Product spec, load-bearing guarantees, explicit non-goals, acceptance criteria |
| [ARCHITECTURE.md](ARCHITECTURE.md) | System architecture, trust boundaries, data flows, folder map |
| [docs/RPC_REFERENCE.md](docs/RPC_REFERENCE.md) | Audited Parano1d v2.1.0 `paranoid_*` RPC, ABI 3 opcodes, receipt & native-finance spec |
| [docs/traces/t03_fullprobe.json](docs/traces/t03_fullprobe.json) | Live synced mainnet probe (`h = 447,360 → 447,400`, fee `9,000 μNOID`, native catalog) |
| [docs/traces/t22_live_createobject.json](docs/traces/t22_live_createobject.json) | Live `paranoid_createObject` validation of both `STANDARD_TEMPLATE` and 9-op `CUSTOM_ABI3` 699-byte openings |
| [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) | 2-minute judge demo choreography (leading with the 15-second killer moment) |
| [DECISIONS.md](DECISIONS.md) | Architectural & protocol deviation log (D1–D8+) |

## License

[MIT](LICENSE)
