# Cadence — External Dependencies (`DEPENDENCIES.md`)

> **Status:** Planning Draft — awaiting approval before implementation.  
> Every external tool, credential, API, fund requirement, or runtime dependency is tracked here with the exact task(s) it blocks.

| # | Dependency | Type | Needed For | Blocks Task(s) | Status |
|---|---|---|---|---|---|
| 1 | **Verified Parano1d wallet** (master secret kept local only) | Account / Key | Registered `#143` on `hackathon.parano1d.org`; also needed for signing real mainnet showcase transactions & receiving prizes | `T3.2`, `T4.2`, `T6.4` | Registered (`T0.1` done); local signing ready |
| 2 | **GitHub account + public repo** | Account | Connected for `Accepted` status (`2026-12-31`); public repo needed for final source submission | `T6.2`, `T6.4` | GitHub connected; public repo pending `T6.2` |
| 3 | **Own X (Twitter) account URL** | Account | Mandatory final submission link per Rules v1.4 (cannot be organizer's X) | `T6.4` | User action before Jan 14 |
| 4 | **Contact email** | Info | Required private field on hackathon registration | `T0.1` | Completed (`2026-12-31`) |
| 5 | **Cover (`1600×900`) & Logo (`512×512`) PNGs** | Brand Assets | Required for Dec 31 registration | `T0.1` | Completed (`2026-12-31`) |
| 6 | **Parano1d v2.1 docs & exact `paranoid_*` JSON-RPC / ABI 3 spec** | Documentation / Spec | Exact RPC method names, positional param arrays, `creation_id` timing, fee/dust conservation rules, ABI 3 opcodes, pruning flags, receipt verification & native finance endpoints | `T0.2`, `T1.3`, `T1.4`, `T2.1`, `T3.1` | Completed (`T0.2`, 2027-01-01) → `docs/RPC_REFERENCE.md` |
| 7 | **Parano1d node & CLI binaries + Linux/WSL2 runtime** (`parano1d`, `parano1d-cli`) | Binary / OS Runtime | Dev machine is Windows with WSL2 Ubuntu; v2.1.0 ships Windows + Linux x86_64/aarch64 builds | `T0.3`, `T3.2`, `T3.3`, `T3.4` | Verified (`T0.3`): `NODE READY` on Windows + WSL2; WSL2 mainnet node synced to tip |
| 8 | **Controllable local devnet / testbed node** (on-demand block production) | Test Infrastructure | Deterministically advancing block heights for `h-1`, `h`, `h+1`, `h == deadline`, and post-pruning tests in `cadence verify-suite` | `T0.3b`, `T3.3`, `T3.4` | Blocked on isolated source+bank build — see `T0.3b` (release binary is mainnet-only) |
| 9 | **Mainnet Parano1d node RPC + small NOID balance (`microNOID`)** | Infra / Funds | Funding staggered live showcase cohort (1 claimed tranche + 1 unspent locked past Jan 29, 2027 + 1 closed instance) & reading live v2.1 native tokens | `T0.3`, `T3.2`, `T4.2` | Probe in `T0.3` |
| 10 | **Node.js `>=20` + `pnpm >=9`** | Local Toolchain | Monorepo build, TypeScript, Vitest, Hono API, Vite web app | `T1.1+` | Verify installed |
| 11 | **Always-on Linux VPS + TLS domain (e.g., Ubuntu EC2 + Caddy + systemd) & Static CDN** | Production Hosting | Persistent hosting for Parano1d RPC + `apps/api` (SQLite volume + boot seed) and `apps/web` across the **entire Jan 13 – Jan 29, 2027** submission, voting, and judging window | `T6.1`, `T6.4` | Pending `T6.1` |
| 12 | **Video hosting (YouTube / Loom / X native, public no-login)** | Media | Mandatory ≤3-minute demo link for final submission (must play in incognito without sign-in) | `T6.3`, `T6.4` | Pending `T6.3` |
| 13 | **Stage 1 voter distribution (`#beyondquantum` X + Parano1d Discord)** | Distribution | Stage 1 community voting (Jan 15–21) requires NOID holders to understand & vote for Cadence | Post-`T6.4` | Ongoing (Jan 5–21) |

## Explicit Secret Hygiene Rules
- **NEVER** commit wallet master secrets, recovery phrases, private keys, or API tokens to git.
- Store local test environment variables in `.env.local` (gitignored).
- Provide `.env.example` with safe placeholder URLs only.
