# Cadence — System Architecture (`ARCHITECTURE.md`)

> **Status:** Planning Draft — awaiting approval before implementation.  
> **Guiding Principle:** Protocol guarantees live in Parano1d consensus. Cadence is a **thin, zero-custody, inspectable client + stateless verification service** that works even if our backend vanishes.

---

## 1. High-Level Component Diagram

```mermaid
flowchart LR
    subgraph User["Browser (Zero Custody)"]
        UI["Cadence Web App<br/>(Cohort Page, Builder, Verifier)"]
        VAL["Client-Side Bundle Schema,<br/>Lineage & ABI 3 Static Validator"]
        LS["Two-Stage Backup Export<br/>(JSON Recovery Pack & Bundle)"]
    end

    subgraph Backend["Cadence API (Lightweight & Stateless-First)"]
        API["REST / Hono API<br/>(Cohorts, Metadata, Cache)"]
        DB[("Persistent SQLite<br/>(Non-consensus metadata<br/>& public openings)")]
        ADAPTER["Parano1d RPC Adapter<br/>(paranoid.* JSON-RPC)"]
    end

    subgraph CLI["CLI & Proof Engine (packages/core + packages/cli)"]
        PROG["ABI 3 Program Compiler<br/>& Static Safety Analyzer"]
        SUITE["Adversarial Verification Suite<br/>(Early Claim, Boundaries, Prune)"]
    end

    subgraph Chain["Parano1d v2.1 Network"]
        NODE["Parano1d Node<br/>(JSON-RPC: paranoid namespace)"]
        STATE["Live O(1) State<br/>(Commitments, Unspentness,<br/>Native Finance Curves/DEX)"]
        PROOF["Recursive HistoryStep Proofs<br/>& Portable Receipts"]
    end

    UI --> VAL
    UI --> LS
    UI --> API
    API --> DB
    API --> ADAPTER
    ADAPTER --> NODE
    PROG --> CLI
    SUITE --> NODE
    NODE --> STATE
    NODE --> PROOF
```

**Trust Boundary Rule:**  
If `Cadence API` + `DB` are completely wiped:
- Users still hold their `JSON Recovery Pack` (openings + receipts).
- Anyone can point `packages/cli` (or the web app in direct-node mode) at their own Parano1d node RPC and verify **every** historical receipt and **every** current unspent balance without trusting Cadence.

---

## 2. Core Components & Responsibilities

### 2.1 `packages/core` — Protocol & ABI 3 Engine (Pure TypeScript, Zero Runtime Magic)
The heart of Cadence. Shared cleanly between the CLI, API, and frontend:
- **`units.ts`** — Strict `bigint` / `u64` `microNOID` (`1 NOID = 1_000_000n microNOID`) formatting, parsing, checked arithmetic (`add`, `sub`, `mul`, `div`), overflow/underflow guards, dust & fee-floor helpers.
- **`abi3/`**
  - `instructions.ts` — Typed representation of Parano1d ABI 3 bounded integer core (max 16 instructions, 2 persistent `u64` counters `state0`/`state1`, 2 scratch registers `tmp0`/`tmp1`, height checks, checked math, conditional gates).
  - `analyzer.ts` — Static verifier: rejects >16 instructions, catches intermediate `u64` multiplication overflow (`max_steps * step_amount > u64::MAX`), enforces `deadline >= final_unlock_height + MIN_CLAIM_WINDOW_BLOCKS` (flagging `EARLY_RECOVERY_OVERRIDE` if recovery can sweep before vesting finishes), rejects zero-amount churn calls, verifies fee/dust conservation & clean closing-call transition on the terminal tranche, and checks counter monotonicity.
  - `programs.ts` — Pre-built **custom** consensus-native programs (e.g., `cliff-stepped-capped-release`, `two-phase-rate-limited-drawdown` — zero off-chain oracle assumptions) plus exact descriptor mapping for Parano1d's native `tranche_vesting` (*Gradual Unlock*).
  - `openings.ts` — Two-stage serialization & schema validation: Stage 1 pre-funding Opening Pack (preimage + Poseidon2b commitment) and Stage 2 post-funding/post-claim Cohort Pack (binding consensus `creation_id` and ordered successor openings). Uses canonical Parano1d RPC/SDK commitment derivation (never an unverified custom crypto reimplementation).
- **`receipts/`**
  - `bundle.ts` — Versioned `CadenceEvidenceBundle` v1 schema (`cohort_hash` immutable fingerprint + cohort metadata + initial/successor openings + ordered portable receipts + chain height snapshot).
  - `verify.ts` — **Dual-proof + lineage orchestrator**:
    1. `verifyLineage(bundle)` → cryptographically & deterministically verifies the unbroken chain `initialOpening -> receipt_1 -> successor_1 -> ... -> latestCommitment` (preventing splice attacks pairing a valid historical receipt from Contract A with an unspent commitment from Contract B).
    2. `verifyHistory(bundle, rpc)` → verifies every portable receipt via canonical Parano1d proof verification (or official WASM/CLI verifier if confirmed in `T0.2`), returning `{ status: 'VALID' | 'INVALID' | 'ERROR', details }`.
    3. `verifyLiveState(latestCommitment, bundle, rpc)` → queries live `O(1)` node State and returns `{ status: 'UNSPENT' | 'SPENT_CLOSED' | 'SPENT_UNTRACKED' | 'UNKNOWN_OFFLINE', height, details }`.
    - Never collapses historical validity and current unspentness into one misleading green checkmark.
- **`rpc/`**
  - `client.ts` — Strictly typed Parano1d JSON-RPC client (`paranoid` namespace, positional parameter arrays, timeout/retry, request logging, canonical height/reorg tracking).
  - `finance.ts` — Native finance read-only parser (token metadata, supply, mandatory backing floor `>= 0.001 NOID`/token, bonding-curve `C(q)` reserve calculation in `microNOID`, DEX graduation state, handling `q = 0`, mid-curve, graduated DEX, and unlinked/missing token edge cases cleanly).

### 2.2 `packages/cli` — Builder, Verifier & Adversarial Proof Harness
- `cadence inspect-node` — Confirms RPC connectivity, network version, current height, and available `paranoid.*` methods.
- `cadence program check <file>` — Runs static ABI 3 analyzer on a custom program (instruction count, checked math, counter bounds).
- `cadence opening create / inspect` — Defines public contract terms, validates bounds, prints commitment address & Recovery Pack JSON.
- `cadence bundle verify <file> [--rpc <url>]` — Independent CLI dual-proof verification (history receipt + live unspentness).
- `cadence verify-suite [--rpc <url>] [--out docs/PROOF_REPORT.md]` — Runs the reproducible adversarial test matrix and emits Markdown + JSON proof artifacts.

### 2.3 `apps/api` — Lightweight Cohort Registry & Read Cache
- **Framework & Hosting Topology:** Hono on Node.js co-located with (or connected over HTTPS to) a persistent Linux-hosted Parano1d node (e.g., Ubuntu VPS with systemd + Caddy TLS). *(Note: Cloudflare Workers cannot reach a localhost-only Parano1d RPC and lacks local SQLite persistence; if no public HTTPS Parano1d RPC exists in `T0.3`, VPS deployment is primary and Cloudflare Pages/static CDN fronts `apps/web`.)*
- **Storage:** Persistent SQLite (with boot-time idempotent seeding from committed `docs/traces/showcase_cohort.bundle.json` so container restarts can never wipe the judge showcase cohort) for **non-consensus metadata only**:
  - `cohorts` (`slug`, `cohort_hash`, `name`, `description`, `token_id`, `self_declared_token`, `created_at`) — **immutable `cohort_hash`** prevents post-publish commitment swapping ("moving the goalposts").
  - `cohort_instances` (`cohort_id`, `label`, `role`, `opening_json`, `latest_opening_json`, `address`, `creation_id`, `funding_status`, `mode`) — **unique key on `(address, creation_id)`** once funded (`PENDING_FUNDING` openings excluded from locked totals until `(address, creation_id)` is confirmed on-chain; warns if multiple `creation_id`s share one `address`).
  - `cached_receipts` (`instance_id`, `seq`, `tx_id`, `height`, `successor_address`, `receipt_json`, `verified_at`)
  - `last_state_snapshots` (`instance_id`, `status`, `amount_micronoid`, `observed_height`, `observed_at`) — enables **Graceful Degraded Read Mode** (amber `NODE OFFLINE — LAST VERIFIED SNAPSHOT AT #H` banner instead of HTTP 500) if the Parano1d node restarts during Jan 15–29 voting/judging.
- **Zero private keys. Zero write authority over funds.**
- **Anti-Spam, DoS & Integrity Guards:** `POST /api/cohorts` validates opening syntax and Poseidon2b commitment against RPC, seals `cohort_hash`, deduplicates `(address, creation_id)`, applies IP rate-limiting, and marks `token_id` linkage as `self_declared: true`. `POST /api/verify-bundle` enforces strict body limits (`<= 256 KB`, `<= 64` receipts, Zod schema check before RPC calls).
- **Endpoints:**
  - `GET /api/health` — Node connectivity + current canonical height + reorg check.
  - `GET /api/cohorts` — List public launch treasury cohorts with live summarized state.
  - `GET /api/cohorts/:slug` — Full cohort payload (instances + openings + live curve/DEX backing + verified receipt timeline).
  - `POST /api/cohorts` — Register a public cohort using **already-public** openings (validated against Parano1d RPC; idempotent).
  - `POST /api/verify-bundle` — Stateless dual-proof verification endpoint (mirrors `packages/cli` for browser convenience; browser can also verify directly against user-supplied RPC).
  - `GET /api/cohorts/:slug/export` — Download full `CadenceEvidenceBundle` / Recovery Pack JSON.

### 2.4 `apps/web` — Public Trust Page, Builder & Verifier UI
- **Framework:** React + Vite + TypeScript + Tailwind CSS (fast, crisp, zero SSR bloat, works cleanly as static deploy on Cloudflare Pages / Vercel).
- **Design Language:** High-contrast dark institutional editorial aesthetic (`#090B0E` obsidian canvas, `#F4F6F8` stark type, `#34D399` emerald-mint verified accent, `#F59E0B` amber warning for offline/history-only, `#EF4444` red for rejected/invalid). Precision grid, tabular monospace numbers for all `microNOID` and block-height values.
- **Routes:**
  - `/` — Landing + live featured cohorts + 1-click "Verify a Receipt" dropzone (15-second value).
  - `/cohort/:slug` — **The hero page:** Launch Treasury summary + live bonding-curve/DEX backing strip + per-instance release timelines + receipt download/verify modal.
  - `/create` — Step-by-step Cohort & ABI 3 Builder (Custom vs Standard Template mode, live instruction counter `X/16`, fee/dust simulator, Recovery Pack download).
  - `/verify` — Standalone drag-and-drop **Dual-Proof Verifier** (no wallet required; includes **1-click preset test bundles** for `Valid + Unspent`, `Valid + Closed/Spent`, and `Tampered/Spliced Rejected` so judges can test in 5 seconds without local files; shows separate *Historical & Lineage Validity* and *Live Unspent State* verdicts).
  - `/proofs` — Live/reproducible **Adversarial Proof Matrix** showing real consensus rejections, boundary traces, and pruning verification results.

---

## 3. Data Flow (Key Workflows)

### 3.1 Create & Fund a Treasury Commitment
1. Founder configures cohort + 1..N beneficiary instances in `/create` (or CLI).
2. `packages/core/abi3/analyzer.ts` validates program (≤16 instructions, intermediate `u64` math safety, `deadline >= final_unlock + window`, zero-churn rejection, terminal closing-call fee/dust safety).
3. Opening is computed via Parano1d node RPC (or deterministic official builder) → returns Poseidon2b commitment address.
4. Founder **must** download their **Stage 1 Opening Recovery Pack JSON** before funding instructions unlock (explicit pruning/loss safety gate).
5. Founder funds each independent instance in exact `microNOID` using their own wallet / CLI signing flow (Cadence never handles master secrets).
6. Once confirmed on-chain as `(amount, commitment, creation_id)`, Cadence binds `creation_id`, transitions the instance from `UNFUNDED` → `CONFIRMED_LOCKED`, seals `cohort_hash`, and prompts download of the **Stage 2 Funded Cohort Bundle**.

### 3.2 Execute a Release & Capture Portable Proof
1. User opens `/cohort/:slug` → sees current height `h`, confirmed locked balances, claimable tranches, next unlock height (`~ETA` clearly marked as estimate), and deadline audit badge.
2. If `h < next_unlock` → UI clearly shows **LOCKED** (and in Demo/Adversarial mode, lets user inspect real protocol rejection traces).
3. At `h >= next_unlock` (and `h < deadline`) → authorized caller executes continuing call (or terminal closing call on final tranche) via wallet/CLI.
4. Node produces canonical tx in block's contract prefix → returns successor commitment (output 0), payment (output 1), and **portable receipt**.
5. Cadence validates lineage from previous commitment → successor commitment, appends the receipt + updated successor opening to the cohort timeline, and prompts re-export of `CadenceEvidenceBundle`.

### 3.3 Post-Pruning Independent Verification
1. Buyer clicks a 1-click preset or drops a `CadenceEvidenceBundle` JSON into `/verify` (or runs `cadence bundle verify`).
2. `verifyLineage` confirms unbroken opening-to-successor continuity across all transitions; `verifyHistory` verifies every receipt mathematically against Parano1d verification RPC/CLI **without needing the original block body**.
3. `verifyLiveState` separately queries live `O(1)` State for `latestCommitment`.
4. UI renders two side-by-side verdict cards:
   - Card 1: **Historical & Lineage Proof (Receipts)** — `VERIFIED` / `INVALID (TAMPERED OR SPLICED)`
   - Card 2: **Live Unspentness (State)** — `UNSPENT` / `SPENT (CLOSED)` / `SPENT (UNTRACKED TRANSITION)` / `UNKNOWN (OFFLINE)`

---

## 4. Tech Choices & Rationale

| Choice | Reason |
|---|---|
| **TypeScript monorepo (`pnpm` workspaces)** | Shares exact `bigint` / `u64` math, ABI 3 types, and bundle schemas across CLI, API, and Web — zero schema drift. |
| **Pure `bigint` for all `microNOID` & heights** | Prevents IEEE-754 floating-point precision loss (JS `Number` breaks above `2^53`). |
| **Hono + persistent SQLite (Linux VPS)** | Tiny, fast, zero-bloat API co-located with Parano1d node RPC over loopback/HTTPS; boot-seeded volume survives restarts across Jan 13–29. |
| **React + Vite + Tailwind** | Instant builds, crisp institutional UI, static hosting reliability, no unnecessary Next.js complexity. |
| **Vitest** | Fast unit + adversarial boundary testing with clean reproducible output. |
| **Stateless-first verification** | Satisfies Parano1d's core ethos: *"don't trust our server — verify the proof yourself."* |

---

## 5. Folder Structure

```text
paranoid/
├── SPEC.md
├── ARCHITECTURE.md
├── TASKS.md
├── DEPENDENCIES.md
├── RISKS.md
├── DECISIONS.md
├── GEMINI.md
├── REGISTRATION.md
├── package.json                  # pnpm workspace root
├── pnpm-workspace.yaml
├── .env.example                  # safe placeholder RPC/API URLs only
├── LICENSE                       # MIT
├── packages/
│   ├── core/                     # Shared protocol engine (zero UI deps)
│   │   ├── src/
│   │   │   ├── units.ts
│   │   │   ├── abi3/             # instructions, analyzer, programs, openings
│   │   │   ├── receipts/         # bundle schema, dual-proof verifier
│   │   │   ├── rpc/              # paranoid.* client, native finance reader
│   │   │   └── index.ts
│   │   └── test/                 # unit + boundary tests
│   └── cli/                      # cadence CLI + adversarial verify-suite
│       └── src/
├── apps/
│   ├── api/                      # Hono registry + stateless verifier API
│   │   └── src/
│   └── web/                      # React + Vite + Tailwind frontend
│       └── src/
└── docs/
    ├── PROOF_REPORT.md           # Generated reproducible test evidence
    ├── traces/                   # Raw JSON consensus/rejection traces
    └── DEMO_SCRIPT.md            # 2-minute + 15-second demo choreography
```
