# Cadence — Agent Standing Rules (`GEMINI.md`)

These rules apply at the start of **every** working session in this repository.

## 1. Mandatory Session Startup
Before proposing changes, writing code, or running build commands:
1. Read `SPEC.md`, `ARCHITECTURE.md`, and `TASKS.md`.
2. Check the latest entries in `DECISIONS.md` and relevant risks in `RISKS.md`.
3. State clearly which single task ID from `TASKS.md` you are executing.

## 2. Task Discipline
- **Only work on tasks listed in `TASKS.md`.**
- If new work, bug fixes, refactors, or discoveries emerge, **add them to `TASKS.md` first** (with clear *done when* + *verification step*) before implementing.
- Tick tasks off (`[x]`) immediately after their verification step actually passes — never before.
- Log every deviation, scope change, or architectural trade-off in `DECISIONS.md` (date, decision, reason).

## 3. Spec & Truthfulness Rules
- **If code and `SPEC.md` (or `ARCHITECTURE.md`) disagree, STOP and ask the user.** Do not silently bend the spec or improvise workarounds.
- Never claim Parano1d protocol capabilities that are not confirmed in `docs/RPC_REFERENCE.md` or live RPC tests.
- Never fake, mock, or simulate on-chain transactions, receipts, or curve data while presenting them as live. Label local testbed traces vs. mainnet traces explicitly.
- Keep `microNOID` and block heights strictly in `bigint` / `u64` integer math — never JS floats.

## 4. Security & Custody Rules
- Never ask for, log, store, or commit wallet master secrets, recovery phrases, private keys, or API tokens.
- Keep `.env.local` gitignored and `.env.example` placeholder-only.
- Every contract creation flow must encourage/gate public `Recovery Pack JSON` backup before funding.

## 5. Verification Before Claims
- Every technical claim in docs, UI, README, or demo must be backed by a reproducible command, unit/adversarial test, or saved trace in `docs/traces/`.
- Keep changes minimal, cohesive, and aligned with `ARCHITECTURE.md`'s folder structure.
