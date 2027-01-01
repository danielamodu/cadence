# Cadence — Parano1d v2.1 RPC / ABI 3 / Receipt / Native-Finance Reference (`T0.2`)

> **Audit date:** 2027-01-01 · **Task:** `T0.2` (`TASKS.md`)
> **Provenance (verified, not guessed):**
> 1. Live documentation at `https://docs.parano1d.org` — pages crawled 2027-01-01:
>    `/reference/rpc`, `/reference/native-rpc`, `/reference/client-native-rpc`, `/reference/cli`,
>    `/reference/contracts`, `/contracts/{api,core,lifecycle,templates,native-templates,receipts-and-recovery,gui,pruv}`,
>    `/concepts/{proof-native-contracts,receipts,signatureless-ownership}`,
>    `/protocol/{native-finance,parameters,transactions,blocks,economics,native-wire,invariants}`,
>    `/wallet/{contracts,tokens,receipts,send,scope,defi-walkthrough,backup-recovery}`,
>    `/operate/{node,configuration,maintenance}`,
>    `/developers/{build,testing,workspace}`,
>    `/architecture/{transactions,state,synchronization,overview}`,
>    `/getting-started/{core,wallet}`, `/reference/{files-and-ports,parameters,glossary}`.
> 2. Official source at tag **`v2.1.0`** (commit `848209d5db75137483cb41a94b310ad11463473f`,
>    `git.parano1d.org/ignotusnemo/parano1d`): `noid_rpc/src/api.rs` (complete method dispatch),
>    `noid_rpc/src/object_types.rs`, `noid_rpc/src/native_types.rs`, `noid_rpc/src/client_types.rs`,
>    `noid_tx/src/experimental_object/integer_program.rs`,
>    `noid_tx/src/experimental_object/applications.rs`,
>    `noid_tx/src/native_assets.rs`, `noid_tx/src/native_assets/{market,launch}.rs`.
>    Tag docs (`docs/reference/rpc.md` @ `v2.1.0`) match the live site.
> 3. Cadence registration probe: `GET https://hackathon.parano1d.org/api/projects?q=Cadence`
>    → `id:143, accepted:true, category:"finance"` (re-confirmed during this audit).
>
> **Status tags:** `CONFIRMED` = in docs and/or v2.1.0 source. `UNCONFIRMED` = explicitly
> **not** established by those sources; never build on it without a live test (assigned to
> `T0.3`/`T1.x`). There are **zero guessed method names** in this file: every `paranoid_*`
> name below traces to `api.rs` or the docs method tables.
>
> **Naming correction:** the wire prefix is **`paranoid_` (underscore)**, not `paranoid.`.
> The RPC trait namespace is `"paranoid"` (`api.rs:17`, jsonrpsee joins namespace + method
> with `_`). Amount unit word in protocol types is **`micronoid`** (μNOID); Cadence's
> `microNOID` is the same unit (`1 NOID = 1,000,000 μNOID`).

---

## 1. Wire conventions & authentication

| Item | Value (CONFIRMED) |
|---|---|
| Endpoint (default) | `http://127.0.0.1:9601` (HTTP only; WebSocket upgrades rejected) |
| Protocol | JSON-RPC 2.0; parameters are **positional JSON arrays**; batches supported |
| Request body cap | 2,237,632 bytes (batches share the cap) |
| Integer money fields | μNOID (`*_micronoid`); decimal strings where aggregates may exceed JSON-number range |
| `*_noid` float fields | Display convenience only — accounting must use `*_micronoid` integers |
| Hashes | Lowercase hex, no `0x`; addresses bech32m `o1…` unless a field says hex |
| Unknown permanent objects | `null` (not an error) |
| Old block bodies | `null` after the 42-block retention window; headers stay queryable |
| Application errors | JSON-RPC code `-32000` with human-readable message; one stable exception: `-32011 InputLimitExceeded` (wallet planning, `data.max_inputs = 504`); native-plan parent mismatch: `-32041` with current height/`block_hash` |
| Client guidance | Check HTTP status → JSON-RPC `error` object → branch only on documented stable codes; never parse prose messages |

### 1.1 Auth scopes (this drives Cadence's deployment topology)

| Scope | Who gets it | Can call |
|---|---|---|
| **Local owner** | Originless connection from the actual TCP loopback address (no `Authorization` header needed, even when tokens are configured). If an `Authorization` header *is* sent it is always validated and restricts to that credential. `Host`/`Forwarded`/`X-Forwarded-For` cannot claim local access. | Everything, incl. all contract methods (`createObject`, `walletFundObject`, `walletCallObject`, `verifyObjectReceipt`, …), wallet methods, `stop`. |
| **Mining token** (`--mining-key[-file]`) | External miners | Only `paranoid_getBlockTemplate`, `paranoid_submitBlock` |
| **Operator token** (`--operator-key[-file]`, must differ from mining token) | Pool/exchange host | Exactly this fixed list and nothing else (now or in future methods): `walletMinedBlocks`, `walletGetBalance`, `walletStatus`, `walletPlanSend`, `walletSend`, `walletPlanConsolidation`, `walletConsolidate`, `walletReceipts`, `walletQueryReceipts`, `walletExportReceipt`, `getTx`, `getMempoolEntry`, `verifyReceipt`, `submitTxIntent`, `validateAddress`, `getChainInfo`, `estimateFee`, `estimateFeeDetailed` |

Consequences for Cadence (CONFIRMED from the tables above):

- **Contract methods and `verifyObjectReceipt` are local-owner only.** Neither token grants them.
  A Cadence API that must verify contract receipts / read live contract State must run
  **co-located with the node on the same host**, connecting via TCP loopback originless
  (full local-owner scope), or behind an authenticated TLS/SSH proxy that forwards to loopback
  *without* stripping `Authorization` handling per the docs warning. A remote API holding only
  an operator token can verify **payment** receipts (`verifyReceipt`) and submit externally
  authorized raw intents (`submitTxIntent`), but **cannot** call `getObjectStatus`,
  `getObjectInstances`, `verifyObjectReceipt`, or `walletCallObject`.
- Core **refuses to start** with an unauthenticated non-loopback RPC listener. Bearer tokens
  authenticate but do not encrypt — always use loopback / private network / VPN / SSH tunnel / TLS proxy.
- Cadence server must therefore live next to its node (consistent with `ARCHITECTURE.md`'s
  Linux-VPS-co-location note). Browser-direct-to-node behavior is `UNCONFIRMED` (§9).

---

## 2. Complete method inventory (v2.1.0)

Source: `noid_rpc/src/api.rs` trait `ParanoidApi` (namespace `paranoid`) + docs tables.
Params are positional arrays. Cadence-critical methods are detailed in §3–§7.

### 2.1 Chain / State

| Method | Params | Result |
|---|---|---|
| `paranoid_blockCount` | `[]` | `u64` tip height |
| `paranoid_getChainInfo` | `[]` | `ChainInfo{height:u64, best_hash, difficulty_target, active_slot_count:u64, log_slots:u32, circulating_supply_micronoid: decimal-string}` |
| `paranoid_getBlockHash` | `[height:u64]` | `string \| null` |
| `paranoid_getBlockHeader` | `[height:u64]` | `BlockHeaderInfo \| null` |
| `paranoid_getBlockHeaderByHash` | `[hash]` | `BlockHeaderInfo \| null` |
| `paranoid_getHeaderByHeight` / `paranoid_getHeaderByHash` | `[height]` / `[hash]` | raw 212-byte header hex \| null |
| `paranoid_getHistoryStepTerminal` | `[]` | current terminal hex \| null |
| `paranoid_getSlot` | `[slot_index:u32]` | `SlotInfo{slot_index:u32, value:u64, creation_id:u64, owner, empty:bool}` (error outside `2^log_slots` domain; in-range empty slot → `empty:true`, value 0, owner `""`) |
| `paranoid_getSlotsByOwner` | `[address]` | `SlotInfo[]` |
| `paranoid_getActiveSlotCount` | `[]` | `u64` |
| `paranoid_getStateInfo` | `[]` | `StateInfo{log_slots, capacity:u64, active_slots:u64, fill_pct:number, slots_until_expand:i64, expand_trigger_pct:u8, log_slots_max:u32, state_bytes:u64, state_size_human}` |
| `paranoid_getStateMap` | `[]` | `StateMapInfo{log_slots, bucket_capacity:u64, live_counts:u64[]}` |
| `paranoid_getTx` | `[txid]` | `TxInfo{tx_hash, height:u64, block_hash, tx_position:u32} \| null`. **Retains an index pointer after body pruning — a pointer is not a body, not a proof, and not proof of current unspentness.** |
| `paranoid_getBlock` | `[height:u64]` | retained canonical block hex \| null |
| `paranoid_getBlockDetails` | `[height:u64]` | `BlockDetailsInfo{header, retained: RetainedBlockInfo\|null} \| null`. `retained.transactions[].contract` ∈ `"call" \| "close" \| null` (only while body retained). Pruned → header kept, `retained:null`. Intermediate blocks of multi-block commits: `history_step_bytes=bundle_bytes=0`. |
| `paranoid_getRecentTransactions` | `[page:u32, page_size:u32, address\|null]` | `RecentTransactionsPage{page,page_size,total,total_pages,tip_height,retained_from_height,address,transactions[]}`; page ≥1, size clamped 1–32; scans retained bodies only |

### 2.2 Node / network / fees / utilities / mempool / submission

| Method | Params | Result |
|---|---|---|
| `paranoid_getMiningInfo` | `[]` | `MiningInfo` |
| `paranoid_getPeerCount` | `[]` | connected-peer count |
| `paranoid_getNodeStatus` | `[]` | `NodeStatus{synced, sync_stage:"headers"\|"state"\|"tip", mining, mining_ready, mining_confirmed_peers, mining_required_peers, isolated_mining, backend, available_threads, worker_threads}` |
| `paranoid_estimateFee` | `[n_outputs:u32]` | accepted minimum μNOID assuming 1 input |
| `paranoid_estimateFeeDetailed` | `[n_inputs:u32, n_outputs:u32]` | `FeeEstimate{…, fee_micronoid:u64, breakdown:FeeBreakdownInfo}`; counts must be 1–1,020 inputs / 1–256 outputs; includes current relay floor. Estimator does **not** approve block capacity (admission enforces 504-input + class page budgets). |
| `paranoid_validateAddress` | `[address]` | `AddressInfo{valid:bool, bech32\|null, hex\|null, error\|null}` (invalid syntax = `valid:false`, not a transport error) |
| `paranoid_getSlotHints` | `[count:u32]` | `u32[]` (≤256, excludes mempool-reserved; hints are **not reservations**) |
| `paranoid_getSlotHintsSalted` | `[count:u32, salt_hex]` | `u32[]`; salt ≤256 decoded bytes |
| `paranoid_getEpochAnchor` | `[]` | current user-transaction anchor hex (144-block epoch) |
| `paranoid_submitTxIntent` | `[intent_hex]` | logical txid. Accepts canonical payment, ABI 3 contract, native-operation and trade-policy intents incl. detached authorization capsule; ordinary intents ≤303,495 decoded bytes |
| `paranoid_getMempoolInfo` | `[]` | `MempoolInfo{size, fee_floor:u64, txs:MempoolTxInfo[]}` (metadata only) |
| `paranoid_getMempoolSize` / `paranoid_getMempoolStats` | `[]` | pending count / `MempoolStats{size,capacity,intent_bytes:u64,max_intent_bytes:u64,fee_floor}` |
| `paranoid_getMempoolEntry` | `[txid]` | `MempoolEntryInfo{…MempoolTxInfo, contract_opening_hex: string\|null} \| null`. For a pending contract call this is the admitted **699-byte** public opening; `null` for ordinary txs. **Unavailable after the call leaves the mempool — polling is not a complete archive (§5.3).** |
| `paranoid_stop` | `[]` | status string (graceful shutdown request) |

### 2.3 External mining (not used by Cadence; listed for completeness)

`paranoid_getBlockTemplate[miner_address]`, `paranoid_submitBlock[template_id, nonce_hex]`
(nonce = exactly 32 lowercase hex chars / 16 LE bytes; single-use templates expire 30 s after
proof preparation; external-worker default RPC timeout 180 s).

### 2.4 Wallet (local-owner / operator subsets per §1.1)

| Method | Params | Result |
|---|---|---|
| `paranoid_walletStatus` | `[]` | `WalletStatus{exists,address,active_index:u32,balance_micronoid:u64,…,utxo_count,address_count:u32}` |
| `paranoid_walletGetAddress` | `[index:u32]` | address string |
| `paranoid_walletGetBalance` | `[]` | `WalletBalance{balance_micronoid,pending_outbound_micronoid,pending_incoming_micronoid,spendable_micronoid,…}` |
| `paranoid_walletListUtxos` | `[]` | `WalletUtxoInfo[]{slot_index,value_micronoid,creation_id,value_noid,address,key_index,confirmed_height,reserved}` |
| `paranoid_walletUtxoSnapshot` | `[known_revision?]` | `{revision, utxos}` — matching revision → `utxos:null` (keep own vector); stale/absent → full vector; `revision:null` = always full. Revisions die on wallet/node restart. |
| `paranoid_walletHistory` | `[]` | `WalletHistoryEntry[]`, oldest first |
| `paranoid_walletReceipts` | `[page:u32, page_size:u32, filter?]` | `WalletReceiptsPage`; filter ∈ `all\|noid\|tokens\|trades\|nfts`; pages ≥1, sizes 1–50 |
| `paranoid_walletQueryReceipts` | `[page, page_size, query:object]` | `WalletReceiptQueryPage`; query fields: `filter, asset_id, operation, timestamp_from (incl.), timestamp_before (excl.), verification ∈ any\|confirmed\|off_chain\|missing_header, order ∈ newest\|oldest\|asset\|operation`; unknown fields reject; one advanced scan at a time |
| `paranoid_walletMinedBlocks` | `[page, page_size]` | `WalletMinedBlocksPage` (sizes 1–50) |
| `paranoid_walletScan` | `[]` | `WalletScanResult{…,snapshot_height,snapshot_tip_hash,snapshot_state_root}` |
| `paranoid_walletDiscoverAddresses` | `[max_additional:u32]` (1–20) | `WalletAddressInfo[]`; stops at first empty derived owner |
| `paranoid_walletPlanSend` | `[to, amount:u64, fee:u64]` | `WalletSendPlan` (fee `0` = automatic) |
| `paranoid_walletSend` | `[to, amount:u64, fee:u64]` | `WalletSendResult{txid,amount_micronoid,fee_micronoid,input_count,output_count}` |
| `paranoid_walletPlanConsolidation` | `[]` | `WalletConsolidationPlan` (quote-bound) |
| `paranoid_walletConsolidate` | `[slots:u32[], expected_fee:u64, expected_output:u64]` | must exactly match latest plan or fail |
| `paranoid_walletExportReceipt` | `[txid]` | receipt hex (confirmed, different-owner payments only per docs) |
| `paranoid_walletNextAddress` / `walletListAddresses` / `walletActiveAddress` / `walletSetActiveAddress[index:u32]` | — | address management |

Note: ordinary wallet balance methods enumerate **wallet owners only** and do **not** include
contract-commitment outputs. Contract balances are read via §3 methods. Sends spend only the
**active** owner's UTXOs (one owner per transaction is a consensus rule); change returns there.

---

## 3. Contract (ABI 3 “object”) methods — local-owner scope only

All require local-owner scope (§1.1). `walletFundObject`, `previewObjectCall`,
`walletCallObject` additionally require an authenticated runtime
(`paranoid_getContractProtocol.runtime_available == true`).

| Method | Params | Result |
|---|---|---|
| `paranoid_getContractProtocol` | `[]` | `ObjectProtocolInfo` (§3.1) |
| `paranoid_createObject` | `[definition]` | `ObjectInfo` (§3.2). Encodes/validates public terms; **does not broadcast, charge no fee**. Save returned `opening_hex`. |
| `paranoid_getObjectStatus` | `[opening_hex, slot_index]` | `ObjectStatus{object:ObjectInfo, slot:SlotInfo, matches_opening:bool, tip_height:u64, next_call_height:u64, active_authority}`. **Client must also compare `slot.creation_id` — slot index alone never identifies an incarnation.** |
| `paranoid_getObjectInstances` | `[opening_hex, from_slot, limit]` | `ObjectInstances{address,height,tip_hash,slots:SlotInfo[],next_slot:u32\|null}`; inclusive cursor, limit 1–256; restart multi-page scan if tip changes |
| `paranoid_previewObjectCall` | `[request]` | `ObjectCallPreview` (§3.3) |
| `paranoid_walletFundObject` | `[opening_hex, amount_micronoid:u64, fee_micronoid:u64, expected_sender?]` | `WalletSendResult`. Ordinary payment to the commitment address; `expected_sender` optionally guards active-wallet address |
| `paranoid_walletCallObject` | `[request]` | `ObjectCallResult{transaction:WalletSendResult, call_height:u64, successor:ObjectInfo\|null, output_slot:u32}` — **submission, not confirmation** |
| `paranoid_walletGetObjectOpening` | `[address]` | `ObjectInfo` — restores **locally retained** terms only; cannot reconstruct preimages from a chain hash |
| `paranoid_walletWatchObject` | `[opening_hex]` | `ObjectInfo`; retains terms for future observation / automatic receipt capture |
| `paranoid_walletListObjectStates` | `[opening_hex, after_root\|null, limit]` (1–64) | `ObjectKnownStates{states:{object,has_balance}[],height,tip_hash,next_root}` — local terms only, balances freshly checked vs State |
| `paranoid_walletListObjectReceipts` | `[opening_hex, after_cursor\|null, limit]` (1–64) | `ObjectActivityPage{height,tip_hash,entries:ObjectActivityEntry[],next_cursor}` newest-first, both parties, local retention only; entry adds `block_hash`, `canonical:bool` |
| `paranoid_exportObjectReceipt` | `[opening_hex, txid]` | contract-receipt hex |
| `paranoid_verifyObjectReceipt` | `[receipt_hex]` | `ObjectReceiptResult{valid:bool, …ObjectCallDetails}` (§5.2); decoded cap 1,110,624 bytes |
| `paranoid_walletImportObjectReceipt` | `[receipt_hex, expected_opening_hex?]` | verifies + retains; expected opening must match original **or** successor; merges by txid, dedupes, preserves local records, never rolls a live contract back |

### 3.1 `ObjectProtocolInfo` (exact, from source)

```text
tip_height: u64
activation_height: u64 | null
active_at_next_block: bool
runtime_available: bool
next_block_time_seconds: u64
abi_version: u16            // 3
instructions: usize         // 16
persistent_registers: usize // 2
classes: [{class, pages, live_inputs, contract_calls}]
  // Small 63/504/63 · Large 206/504/63 · Native 63/504/63 (shared values)
```

### 3.2 Definitions (`createObject` input) — exact fields/types from `object_types.rs`

Tagged by `kind`, `deny_unknown_fields` (unknown fields reject). Heights/amounts are JSON
numbers (`u64`) **except** custom-program `state[]` and instruction `immediate`, which are
**canonical decimal u64 strings** (`"0"`…`"18446744073709551615"`; leading zeros, signs,
floats, >u64 all invalid — enforced by `ObjectInteger` deserializer). Addresses are `o1…` strings.

| `kind` | Fields (exact) |
|---|---|
| `refundable_payment` | `payer, payee, expiry_height:u64, max_fee_micronoid:u64` |
| `timelocked_vault` | `owner, unlock_height:u64, max_fee_micronoid:u64` |
| `allowance_wallet` | `spending_key, recovery_key, payout_recipient: string\|null, recover_at:u64, max_fee_micronoid:u64, max_payout_micronoid:u64, min_retained_micronoid:u64` |
| `period_budget_wallet` | all allowance fields + `start_height:u64, period_blocks:u64, budget_micronoid:u64` |
| `recurring_payment` | `payer, payee, first_due_height:u64, period_blocks:u64, payment_micronoid:u64, recover_at:u64, max_fee_micronoid:u64` |
| `tranche_vesting` | `beneficiary, first_unlock_height:u64, period_blocks:u64, tranche_micronoid:u64, mature_at:u64, max_fee_micronoid:u64` |
| `custom_program` | `definition: ObjectProgramDefinition` (below) |
| `custom` | `opening_hex: string` (validates an already-encoded opening under the same ABI) |

`ObjectProgramDefinition` (no implicit permissions):
`state:[decimal-string, decimal-string]`, `program: ObjectProgramStep[]` (≤16; trailing
padded with canonical `keep`), `claim_authority, recovery_authority, claim_recipient,
recovery_recipient` (addresses), `deadline_height:u64`, `max_fee_micronoid:u64`,
`max_payout_micronoid:u64`, `min_retained_micronoid:u64`, `claim_can_continue:bool`,
`claim_can_close:bool`, `recovery_can_continue:bool`, `recovery_can_close:bool`,
`unrestricted_payout_recipient:bool`.

`ObjectInfo` (result of create/status/watch): the policy fields above plus
`abi_version:u16, address, opening_hex` (699 bytes), `code_id, state_hex, program` (all 16
decoded steps), `state:[string,string]`. The address is a Poseidon2b commitment to
program (`CNTCODE_` domain) + policy (`CNTPOL__`) + live state (`CNTOBJ__`); changing either
counter changes the address. Wallets group states by immutable terms locally — consensus
identity is the **exact** commitment.

### 3.3 Call request / preview / result (exact, from source)

```text
ObjectCallRequest {
  opening_hex: string, slot_index: u32, creation_id: u64,   // exact incarnation MANDATORY
  terminal: bool, payout: {address, amount_micronoid:u64} | null,
  fee_micronoid: u64,                                        // 0 = current minimum, still ≤ policy ceiling
  expected_recovery: bool|null, expected_authority: string|null,
  expected_call_height: u64|null, expected_txid: string|null // optional review guards, null-safe
}
ObjectCallPreview { txid, call_height:u64, authority, recovery:bool, terminal:bool,
  fee_micronoid:u64, retained_micronoid:u64, payout: ObjectPayout|null, successor: ObjectInfo|null }
ObjectCallResult { transaction:{txid,…WalletSendResult}, call_height:u64, successor: ObjectInfo|null, output_slot:u32 }
```

Required flow: discover exact live instance → `previewObjectCall` → inspect
txid/height/authority/branch/fee/retained/payout/successor → preserve review → submit via
`walletCallObject` binding `expected_*` guards (mismatch ⇒ fresh preview; **never edit an
authorized body silently**) → record txid/successor → wait for inclusion → export receipt.
A tip change can alter height, branch, inputs and output slots — re-preview.

### 3.4 Lifecycle rules (CONFIRMED, docs/contracts lifecycle + core)

1. **Define (free, off-chain):** opening = program + 2 counters + 2 authorities + 2 closing
   recipients + deadline + limits. Program/policy immutable across continuing calls; only
   counters change (successor may have a new address). Anyone may prepare/share terms without tx.
2. **Fund:** ordinary authorized payment to the commitment address. Creates a live output
   `(amount, commitment, fresh creation_id)` — **`creation_id` is assigned at funding-output
   materialization by the State allocator, never at `createObject` time.** Terms file alone is
   not evidence of funding. Every deposit is independent: two payments to one opening = two
   instances with separate values/counters; no merging, no shared budget. One call consumes
   exactly one instance. Funding enabled only when the next candidate block uses the contract
   relation; funding has its own fee preview; saving terms without funding is free.
3. **Branch by candidate height `h`:** `h < deadline_height` ⇒ **Claim** branch;
   `h >= deadline_height` ⇒ **Recovery** branch (`before_deadline := h < deadline`;
   `after_deadline := h >= deadline`, equality included). Authority proves knowledge of its
   ordinary spending secret via a fresh wallet capsule bound to the complete logical tx.
4. **Continue vs close:**
   - Continue: input = 1 exact contract output → output 0 = successor contract, output 1 =
     optional permitted payment.
   - Close (`terminal:true, payout:null`): output 0 = remaining value to the branch's closing
     recipient; no output 1; no successor.
5. **Value conservation:** `input = retained + payment + fee`. Continuing calls obey
   `max_fee_micronoid`, `max_payout_micronoid` (per-call cap, **excludes fee**), and
   `min_retained_micronoid`. Closing calls still obey `max_fee` + program, but payout/reserve
   caps do **not** limit withdrawal of the remainder. **Fees are paid from the contract input,
   not a separate wallet input.** Every live output must be **positive** — a zero-value
   contract output cannot persist. State-growth fee/burn rules apply by actual output shape.
6. **Physical-vs-semantic close convention (critical for T2.1 program authoring):** in the
   integer core, `retained`/`retained_slot` always mean output 0 and `payout` means output 1.
   On a close, output 0 pays the closing recipient but the core sees that amount as `retained`
   with `payout = 0`; the RPC semantic result reports it as payout with no retained contract
   balance and `successor:null`. Branch on `terminal` in programs. A closing call still
   executes the program (assertions can reject it) but creates no successor.
7. **Inclusion:** contract calls form the canonical prefix of user transactions in a block
   (before ordinary payments); each call occupies one physical page. Submission ≠ confirmation:
   a conflicting call can spend the instance first; shallow reorgs can replace a confirmed call.
8. **Duplicate-commitment hazard (CONFIRMED):** funding the same opening twice creates two
   live instances keyed by distinct `(slot_index, creation_id)` under the same commitment
   address. Cadence must warn on duplicate funding and key live instances by
   `(slot_index, creation_id)` (slot reuse is real: spent slots are cleared and reused with a
   fresh `creation_id`; a reused `slot_index` alone must never select an instance).

### 3.5 The six templates (compile to the same integer core; name is not a consensus allowlist)

| Template (`kind`) | Before recovery boundary | At/after boundary | Counters `[state0, state1]` |
|---|---|---|---|
| Payment with refund (`refundable_payment`) | Payee closes, collects balance − fee (whole instance; no partial) | Payer closes/recovers | `[0,0]`, program = all `keep`; modes claim-close + recovery-close only |
| Timelocked vault (`timelocked_vault`) | **No permitted spend, even by owner** | Owner closes/collects | modes: recovery-close only; both authorities = owner |
| Allowance wallet (`allowance_wallet`) | Spending key: continuing capped payments preserving reserve; cannot close. `payout_recipient:null` ⇒ arbitrary continuing recipients | Recovery key closes | per-call cap only |
| Period budget (`period_budget_wallet`) | Spending within fee-inclusive budget per height window; forbidden before start; no-payment call still debits fee; first successful call at/after saved boundary resets budget (unused does not accumulate) | Recovery closes (bypasses budget checks) | `[budget, start+period]`; effective reserve ≥ max_fee (`min_retained.max(max_fee)`) |
| Recurring payment (`recurring_payment`) | Payee calls for exactly one fixed payment when due; next due = inclusion height + period; missed periods do **not** accumulate | Payer recovers remainder | `[successful_claims, next_due_height]`; `min_retained = max_fee` |
| Gradual unlock (`tranche_vesting`) | Beneficiary claims exactly one tranche when due; next due advances by one period **from previous due height** (missed tranches claimable one call at a time) | Beneficiary closes for remainder | `[released_amount, next_due_height]`; deadline = `mature_at`; claim authority = recovery authority = beneficiary; `min_retained = max_fee` |

Template validation (source `applications.rs`): `period_blocks > 0`, tranche/payment/budget
`> 0`, `start < deadline`, `(deadline-1) + period` must not overflow `u64`,
`max_fee <= budget` (period budget). A 1-NOID `max_fee` is a **ceiling**, not a creation charge.
Day ≈ 2,880 blocks at 30 s target (nominal only).

**`tranche_vesting` exact program** (source, 4 instructions, all predicated
`before_deadline`; padded with `keep` to 16):

```text
1. assert_less_or_equal  state0 := assert(state1 <= height)      // due check
2. assert_equal          state0 := assert(payout == tranche_micronoid)
3. add                   state0 := state0 + payout
4. add                   state1 := state1 + immediate(period_blocks)
```

---

## 4. ABI 3 integer core (exact, from `integer_program.rs`)

Shared block relation; no per-app matrix/registration. 16 instructions max, sequential, no
jumps/loops; 2 persistent registers `state0/state1`; 2 scratch registers start at 0 each call.
Failed assertion, overflow, underflow, or non-Boolean predicate **rejects the call** — checked
arithmetic only, no wraparound. Final persistent pair becomes successor state on continue.

### 4.1 Opcodes (10; serde snake_case names are the JSON values)

| # | JSON | Effect on destination register |
|---|---|---|
| 0 | `keep` | preserve value |
| 1 | `move` | copy left operand |
| 2 | `add` | checked unsigned `left + right` |
| 3 | `subtract` | checked unsigned `left − right` |
| 4 | `min` | min(left, right) |
| 5 | `max` | max(left, right) |
| 6 | `less_than` | store Boolean 0/1 for `left < right` |
| 7 | `equal` | store Boolean 0/1 for `left == right` |
| 8 | `assert_equal` | reject unless `left == right`; destination preserved |
| 9 | `assert_less_or_equal` | reject unless `left <= right`; destination preserved |

Instruction JSON (`ObjectProgramStep`, unknown fields reject):

```json
{ "opcode": "add", "destination": "state0", "left": "state0", "right": "one",
  "predicate": {"source": "terminal", "inverted": true}, "immediate": "0" }
```

- `destination` ∈ `state0 | state1 | scratch0 | scratch1` (wire bits 0–3).
- `predicate.source` ∈ `always | before_deadline | terminal | has_payout | scratch0 | scratch1`
  (wire 0–5); `predicate.inverted:bool` negates. Inactive instruction leaves destination unchanged.
  Predicate sources are Boolean-valued: scratch predicates test the scratch register's current
  value as stored by earlier instructions in the same call (scratch starts 0).
- `immediate` is a canonical decimal u64 string (see §3.2).

### 4.2 Operands (24; JSON snake_case)

| Group | Names (wire order) |
|---|---|
| Registers | `state0, state1, scratch0, scratch1` |
| Constants | `immediate, zero, one` |
| Context | `height` (inclusion height), `fee, payout, retained, input_amount` |
| Flags (Boolean 0/1) | `before_deadline, after_deadline, terminal, has_payout` |
| Output-1 owner words | `payout_owner0..payout_owner3` (four LE u64 chunks of the canonical 32-byte owner commitment) |
| Incarnation/slots | `input_creation_id, input_slot, retained_slot, payout_slot` |

There is **no raw deadline operand**: `height` + `immediate` comparisons are how extra
boundaries are embedded. No loops, unbounded storage, cross-contract calls, network access,
or automatic timers; execution requires an authorized transaction. Programs/policies cannot
be upgraded in place (a permitted payout can fund new terms).

### 4.3 Opening encoding (699 bytes)

`NOIDOBJ3` magic (8) + LE ABI version `u16` (2) + 16×32-byte instruction pairs (descriptor +
immediate, each a LE 128-bit field; descriptor = 20 bits: opcode 4, destination 2, left 5,
right 5, predicate-source 3, inverted 1; remaining bits zero; immediate fits u64) +
packed state (16: `state0` low 64, `state1` high 64) + 4×32 authorities/recipients +
deadline (8) + `max_fee, min_retained, max_payout` (8 ea) + mode byte (1) = 699.
Canonical encoders are in `noid_tx/src/experimental_object.rs` — per `ARCHITECTURE.md`,
Cadence must use RPC/SDK derivation (`createObject`) rather than inventing serialization.

**Pruv note (for T2.x option):** official compiler `pruv` (`cargo build --release -p noid_pruv`)
compiles to the same ABI 3: `check` (syntax/types/policy/limits), `verify` (Z3 postconditions —
a *program-spec* verifier, **not** a receipt verifier), `build` (exports `custom_program`
definition), `smt` (dumps SMT2). Rejects >16 instructions or >2 scratch registers at compile time.

---

## 5. Receipts, pruning, finality

### 5.1 Two distinct receipt formats — do not mix them

| | Ordinary payment receipt (incl. contract **deposits**) | Contract **call** receipt |
|---|---|---|
| Verify method | `paranoid_verifyReceipt[receipt_hex]` | `paranoid_verifyObjectReceipt[receipt_hex]` |
| Decoded cap | 128 KiB | 1,110,624 bytes (incl. bounded terminal + up to 42 descendant headers) |
| Operator-token callable? | **Yes** | **No** (local-owner only) |
| Export | `paranoid_walletExportReceipt[txid]` | `paranoid_exportObjectReceipt[opening_hex, txid]` |
| Contents | canonical logical spend (minus authorization capsule), tx position/count, depth-8 Merkle path (256-leaf tree), claimed root+height, public summary | original terms + optional successor terms + call facts + recursive proof evidence; original present even on close |

`verifyReceipt` result: `ReceiptVerifyResult{merkle_valid:bool, canonical:bool, confirmed:bool, error:string|null, authenticated_summary?: ReceiptSummaryInfo}`.
`merkle_valid` and `canonical` are **separate**: a mathematically consistent receipt can claim a
root not on this node's canonical chain (`authenticated_summary` present only when Merkle-valid).
Object receipt result: `{valid, height, txid, terminal, authority, original, successor|null,
input_micronoid, fee_micronoid, retained_micronoid, payout|null}` (closing: `successor:null`,
semantic payout = closing transfer).

### 5.2 What verification does / does not prove (CONFIRMED)

- Verification checks the exact call, its authorization relation, and inclusion against the
  node's selected chain + authenticated recursive proof bank. Exported receipts survive
  pruning of the original block body and carry a bounded path of later headers.
- **A receipt proves a past call at its height; it never proves the output is still unspent.**
  Current spendability is a separate live-State query (`getObjectStatus` / `getSlot` with exact
  `(slot_index, creation_id)`, or `getObjectInstances`). Canonical status can change in an
  allowed reorg; an orphaned journal record is not a current confirmation.
- No standalone/offline receipt-verifier binary or WASM API is documented in v2.1.0:
  `parano1d-cli verify <hex>` and contract `verify` are thin clients of a running node
  (`reference/cli`). Offline *inclusion-only* checking of payment receipts is described
  conceptually (reconstruct claimed root from tx data + position + path, no node needed);
  implementing that check client-side from the exported bytes is **not** a documented API —
  any Cadence offline check must be built from the receipt format itself and proven against
  node verification in `T3.1`/`T3.3`, never assumed.
- Exports: ordinary receipt export works only for a locally saved different-owner payment,
  confirmed while the body is still retained (wallet scanner recovers it into
  `wallet.receipts`; receipts are **not** re-derived from the master secret on another machine).

### 5.3 Capture hazards (CONFIRMED)

- The pending opening is available **only** via `getMempoolEntry` while the call sits in the
  mempool; the block records `contract:"call"|"close"` flags but does **not** preserve the
  opening for later RPC retrieval. A missed mempool interval cannot be reconstructed from
  State or a pruned body — Cadence's indexer must poll the mempool and/or rely on watched
  openings + exported receipts.
- `walletListObjectReceipts` / `walletListObjectStates` list **locally retained** evidence
  only; neither reconstructs a global history. `walletWatchObject` cannot recover calls whose
  evidence is already gone. If every holder loses a required opening and no receipt/body
  supplies it, the commitment hash alone cannot reconstruct terms — hence `SPEC.md`'s mandatory
  Recovery-Pack gate.

### 5.4 Pruning, retention, finality (exact consensus parameters)

| Parameter | Value |
|---|---|
| Target block interval | 30 s (ASERT half-life 180 s) |
| Transaction epoch | 144 blocks ≈ 72 min |
| Hard finality / maximum reorg | **18 / 17 blocks** (finalized boundary is not reorganizable) |
| Authenticated recent suffix | 18 blocks ≈ 9 min |
| **Body retention** | **42 blocks** (≈21 min nominal); undo data 36 blocks (≈18 min) |
| Headers | permanent (compact headers retained forever) |

**There is no documented retention/pruning flag** in the v2.1.0 CLI options or TOML config
crawled for this audit: windows are managed automatically, and "increasing local disk
retention does not change the 18-block consensus finality rule." `--purge-state` is a
repair/rebuild tool (wipes headers/indexes/retained blocks/undo/Live State, then re-syncs;
wallet files/receipts/peer identity survive) — it is **not** a pruning control. For `T3.3`,
post-pruning proof means: export the receipt while retained, then verify after the height
moves >42 blocks past the call (or on a fresh node) and separately query live State — no flag
to flip. Confirmation guidance for Cadence UI: treat <18 confirmations as reorg-exposed
(`PENDING`), ≥18 as hard-final (`CONFIRMED`); shallow-reorg replacement must be handled by
rechecking canonical headers + State, never trusting saved GUI/DB status.

---

## 6. Fees & conservation (exact rules)

Minimum fee components (consensus, `protocol/economics`):

```text
base        5,000 μNOID per logical transaction
input         100 μNOID per live input
output        700 μNOID per live output
state-growth  2,500 μNOID × occupancy-pressure multiplier per net-new live slot
              multiplier: <50% occupancy →1× · 50–<75% →2× · 75–<90% →4× · ≥90% →8×
```

- The **State-growth component is burned**; base/input/output (+ voluntary tip) are
  miner-claimable. Consolidation (many→one) pays no growth burn.
- `FeeBreakdownInfo{base,input,output,io,state_growth,required_total,relay_floor,relay_total,paid_total,burned,miner_claimable}` (all `u64`).
- **Dynamic relay floor is local policy, not consensus:** `max(5,000, 90% of median fee of last 50 admitted mempool txs)` on that node; raised floor only under pressure (≥80% of count/byte limits), resets below 50% of both or on empty. Mempool limits: 1,024 txs / 384 MiB. Auto wallet fees use shape + parent occupancy + local floor; a local pre-admission rejection can trigger replan (≤3 attempts); explicit fees are never silently raised.
- Contract calls: fee paid **from contract input**, bounded by policy `max_fee_micronoid`;
  `fee_micronoid: 0` in a call request asks for the current required minimum still subject to
  that ceiling. Continuing-call caps: `payout ≤ max_payout` (fee excluded), `retained ≥ min_retained`.
  Conservation: `input = retained + payment + fee` (close: `retained=0`, closing recipient gets `input − fee`).
- Practical guardrails already implied by protocol (Cadence `T2.1` analyzer must enforce):
  funding must leave enough for the closing call's capped fee or the instance bricks;
  zero-value churn is impossible to persist (positive-output rule) but a zero-payout continuing
  call still burns fee from retained value; fee-starved successors cannot call again.

---

## 7. Native finance readouts (read-only for Cadence)

### 7.1 Methods (exact params/results from source)

| Method | Params | Result |
|---|---|---|
| `paranoid_getNativeProtocol` | `[]` | `NativeProtocolInfo` (§7.2) |
| `paranoid_getNativeMarket` | `[asset_id]` (64-char hex) | `NativeMarketDetails{height:u64, block_hash, state_root, item: NativeCatalogItem\|null}` — `item:null` for unknown asset (struct `Option`; live-confirm in `T1.4`) |
| `paranoid_getNativeCatalog` | `[kind, cursor\|null, limit]` | `NativeCatalogPage{kind,height,block_hash,state_root,scanned,items[],next}`; `kind ∈ markets\|collections\|nft_listings` |
| `paranoid_getNativeHoldings` | `[owner, cursor\|null, limit]` | `NativeHoldingsPage{owner,key_index\|null,height,block_hash,state_root,holdings[],next}` |
| `paranoid_walletGetNativeHoldings` | `[cursor\|null, limit]` | same page for active wallet |
| `paranoid_walletNativePending` | `[]` | `NativeWalletPending[]` |
| `paranoid_walletPreviewNative` | `[request]` | `NativeWalletPreview` (§7.3) — local node, wallet-owner scope |
| `paranoid_walletSubmitNative` | `[request, plan_id]` | `NativeWalletSubmitResult{txid,plan_id,fee_micronoid,fee_limit_micronoid}`; node rebuilds + checks review binding/parent/active wallet before producing Owner capsule |
| `paranoid_walletDismissNativePending` | `[txid]` | `()` — **in v2.1.0 source (`api.rs`) but absent from the docs native-RPC table** |
| `paranoid_prepareNativeIntent` | `[owner, request, expected_parent_hash?]` | `NativeClientPlan` (§8.2) — client-authorized path for **native ops only** |

`NativeHolding{root, kind:u16, opening_hex, dependency_hex?, slot_index:u32, creation_id:string, amount_micronoid:string, unlock_height:u64, reserved:bool}`.
Cursors bind owner/kind + height + block hash; if canonical State changes mid-pagination,
restart from page 1. Clients must decode each opening and bind root/slot/creation-id/definition
to the returned `(height, block_hash, state_root)` snapshot (numbers below are strings where
the protocol uses exact integer strings; heights are JSON numbers).

### 7.2 `NativeProtocolInfo` (exact)

```text
tip_height:u64, activation_height:u64|null, active_at_next_block:bool, runtime_available:bool,
initial_creator_purchase:bool, nft_batch_limit:usize|null, token_decimals:u8 (=6),
minimum_launch_whole_tokens:string, maximum_launch_whole_tokens:string,
minimum_backing_micronoid_per_whole_token:string,
pages:usize|null, headers:usize|null, actions:usize|null, markets:usize|null,
trade_policies:usize|null, trade_funding_inputs:usize|null
```

### 7.3 Wallet request actions + preview fields

`NativeWalletRequest` is tagged by `action`, unknown fields reject. Exact variants:
`create_token{whole_tokens:string, metadata_hash, initial_buy_units?:string}`,
`transfer_token{asset_id, units:string, recipient}`,
`burn_token{asset_id, units:string}`,
`trade{asset_id, buy:bool, gross_input:string, minimum_output?:string, slippage_bps?:u16, valid_until?:u64}`,
`create_collection{maximum_items:string, metadata_hash}`,
`mint_nft{collection_id, metadata_hash}`,
`mint_nfts{collection_id, metadata_hashes:string[] (nonempty)}`,
`transfer_nft{collection_id, serial:string, recipient}`,
`burn_nft{collection_id, serial:string}`,
`list_nft{collection_id, serial, ask_micronoid:string, expiry_height:u64}`,
`buy_nft{collection_id, serial, maximum_ask_micronoid:string}`,
`cancel_listing{collection_id, serial}`.
Trade defaults: 100 bps slippage, expiry 3 heights after candidate (explicit expiry within 30
blocks); supplying `minimum_output` fixes the bound directly. `NativeWalletPreview` echoes
`plan_id, txid, owner, key_index, height, parent_hash, state_root, request, fee_micronoid,
fee_limit_micronoid?, noid_debit_micronoid, noid_credit_micronoid, reserve_deposit_micronoid?,
initial_buy_cost_micronoid?, redemption_micronoid?, quoted_output?, minimum_output?,
valid_until?, asset_id?, collection_id?, serial?, last_serial?, input_count, output_count, pending_quote?`.

### 7.4 Token / curve / DEX economics (exact formulas)

- Fungible tokens: fixed supply, **6 decimals** (both NOID and token), minimum **100,000 whole tokens**;
  creator funds **≥ 0.001 NOID backing per whole token** (100,000 tokens ⇒ 100 NOID backing, plus fee;
  5,000,000 ⇒ 5,000 NOID). No later minting, no creator reserve withdrawal. Reserve and trading
  liquidity are **separate** State objects; all outstanding tokens (incl. curve/DEX-held) count
  toward reserve obligations. ABI 3 contract outputs are a different system from native token
  balances — Cadence locks μNOID in ABI 3 and reads native metrics read-only (per `SPEC.md` non-goals;
  no documented hook routes curve/DEX proceeds into ABI 3).
- Burn/redemption (atomic): `payout = floor(R·q/S)`, `next_reserve = R − payout`,
  `next_outstanding = S − q` (R = reserve μNOID, S = outstanding base units, q = burned units).
- Standard curve: with initial supply `S0` (base units) and sold quantity `q`:
  `curve allocation = 3·S0/5`, `graduation token liquidity = 2·S0/5`,
  **`C(q) = ceil((3·S0·q + 5·q·q) / (900·S0))` μNOID**, graduation cash `= S0/250`,
  marginal price `= (3·S0 + 10·q)/(900·S0)` NOID/token (starts 1/300, ends 1/100).
  Examples: S0=100,000 ⇒ backing 100 NOID, curve 60,000, DEX 40,000, graduation cash 400 NOID;
  S0=5,000,000 ⇒ 5,000 / 3,000,000 / 2,000,000 / 20,000.
- Optional atomic initial buy at creation: `0 ≤ q ≤ 3·S0/5`; creation pays full backing +
  `C(q)` + network fee, assigns q to creator; buying the **entire** curve allocation creates
  the permanent DEX pool immediately (`2·S0/5` tokens, `S0/250` μNOID, `S0/25` locked pool shares).
  Reaching the allocation by trading also graduates automatically in the same transition;
  crossing buys may spend remainder against the new pool, unusable dust returned.
- DEX (post-graduation, permanent locked liquidity, no user LP): `fee = ceil(30·g/10000)` (0.3% of
  gross input g, rounded up, stays in pool), `effective = g − fee`,
  `output = floor(y·effective/(x+effective))`. Network fee quoted separately.
- Native block budgets (in addition to page/input/call budgets): ≤48 trade policies, ≤64 shared
  funding inputs, ≤128 typed actions, ≤4 markets per block.

### 7.5 Decoding market readouts (for `T1.4` finance reader)

`getNativeMarket` returns typed holdings (`NativeCatalogItem{key, primary:NativeHolding, related:NativeHolding[]}`),
**not** pre-computed numbers: Cadence decodes `opening_hex` per kind. Opening framing:
`NOIDAS21` (8) + LE `u16` version=1 + LE `u16` kind + LE u128 fields; general decoder bound
204 bytes. Relevant `NativeKind` IDs: 1 FungibleDefinition (8 fields/140 B), 2 TokenBalance
(6/108), 3 TokenReserve (6/108), 32 MarketDefinition (8/140), 33 MarketPool (8/140 per docs table;
source `MARKET_FIELDS=12` for market openings — see note below), 48 LaunchDefinition (8/140),
49 LaunchState (8/140 per docs table).
Field semantics (struct declaration order in v2.1.0 source; canonical packing defined by the
encoders in `noid_tx/src/native_assets.rs`, `.../market.rs`, `.../launch.rs`):

- `FungibleDefinition{asset:AssetId, issuer:Address, initial_supply:u64, route, metadata:Digest}`
- `TokenReserve{asset:AssetId, reserve_micronoid:u64, outstanding_units:u64, initial_supply:u64, definition_root:Address}`
- `LaunchDefinition{asset:AssetId, market_genesis:Digest, initial_supply:u64, definition_root:Address, profile:u64}` (`profile=1`; `LAUNCH_MIN_WHOLE_TOKENS=100_000`)
- `LaunchState{launch:LaunchId, inventory_units:u64, market_noid:u64, generation:u64, queue_root:Digest, registered_height:u64, timeout_height:u64, request_count:u16, phase}` — `q_sold = initial_supply − inventory_units` (with initial-buy accounting per launch rules); `market_noid` is curve cash custody.
- `MarketDefinition{genesis:Digest, base:AssetId, quote:AssetId, profile:u64}` (`profile=1`, `MARKET_FEE_BPS=30`)
- `PoolState{pool:PoolId, base_reserve:u64, quote_reserve:u64, total_shares:u64, locked_shares:u64, queue_root:Digest, generation:u64, registered_height:u64, timeout_height:u64, request_count:u16, phase, base_is_noid:bool}`

Note: docs table lists MarketPool/LaunchState as 8-field/140-byte openings while `market.rs`
defines `MARKET_FIELDS=12` (`MAX_MARKET_OPENING_BYTES = 12 + 16·12`). T1.4 must decode with
the **source encoder for the exact kind** and validate against live `getNativeMarket` traces
before trusting any curve/backing number — do not hard-code the docs table's byte counts.

---

## 8. Signing handoff (zero-custody) — what actually exists in v2.1.0

### 8.1 No browser-wallet signing API (CONFIRMED absence within audited sources)

- The complete v2.1.0 method list (`api.rs`) contains **no** browser/extension/`window.*`
  signing method and **no** `prepareObjectCall`-style client-authorization method for ABI 3.
- Release assets on `parano1d.org` (v2.1.0): Core archives (node/CLI/miner) +
  desktop GUI wallet (`.deb`/`.dmg`/Windows setup `.exe`) — no browser extension.
  GUI is the native Rust/Iced desktop wallet (F7 Contracts, F4 Receipts, F2 Tokens, F3 NFT).
- The only `browser` mention in the crawled docs is a warning that JS `Number` cannot
  represent all u64 values. **Cadence must not plan on any official browser wallet API**
  (`ARCHITECTURE.md` already conditions extension integration on one existing — it does not).

### 8.2 Available handoff paths

1. **User's own node + GUI/CLI (primary, documented):** Cadence generates the opening via the
   user's node (`createObject` / CLI constructors), gates the Recovery-Pack download, then hands
   over exact zero-custody commands for the user's local wallet:
   ```text
   parano1d-cli contract protocol
   parano1d-cli contract payment <payee-o1-address> <expiry-height> --max-fee 1 --out payment.json
   parano1d-cli contract fund payment.json 10
   parano1d-cli contract watch payment.json
   parano1d-cli contract instances payment.json --limit 64
   parano1d-cli contract call payment.json <slot> <creation-id> --close --preview
   parano1d-cli contract call payment.json <slot> <creation-id> --close --expected-txid <reviewed-txid> --out closing.json
   parano1d-cli contract receipt payment.json <confirmed-txid> --out closing.receipt
   parano1d-cli contract verify closing.receipt
   ```
   CLI amounts are decimal NOID (≤6 dp), RPC amounts integer μNOID — never mix. CLI subcommands:
   `protocol, payment, vault, allowance, budget, recurring, vesting, create, fund, watch, status,
   instances, call, receipt, verify, restore` (docs `reference/cli` + `contracts/api`); per docs,
   `parano1d-cli contract <command> --help` is authoritative for exact arguments.
   `call --preview` reviews an exact instance; `--expected-txid` binds the reviewed body;
   `--out` must name a **new** file; default confirmation wait 600 s (`--wait-seconds 0` = submit-only).
   The receiving/recovery wallet must be active for the closing call (by inclusion height).
2. **Cadence API co-located with node (loopback owner):** may call contract + verify methods
   server-side for read/verify/preview purposes. It still never holds user secrets; funding/calling
   through the server wallet would make Cadence a custodian and is out of scope.
3. **Client-authorized native intents (native finance only):** `paranoid_prepareNativeIntent[owner, request, expected_parent_hash?]`
   returns `NativeClientPlan{schema_version:1, plan_id, intent_id, owner, candidate_height,
   parent_header_hex (212 B), chain_id, epoch_anchor, owner_authorization_version, intent_kind:
   operation|trade, unsigned_intent_hex, review}`. Client verifies schema/chain/parent/anchor,
   recomputes plan identity (`BLAKE3("NOIDNativeClientPlan1" ‖ parent ‖ owner ‖ anchor ‖ len_le32 ‖ request_json ‖ unsigned_intent)`),
   produces the **Owner capsule** client-side, verifies it locally, submits bytes via
   `paranoid_submitTxIntent`. Plans reserve nothing; mismatched parent ⇒ error `-32041`.
   **There is no equivalent prepare-client method for ABI 3 calls in v2.1.0.**
4. **Raw intent submission:** `paranoid_submitTxIntent` (operator-token callable) accepts
   externally authorized canonical intents — usable only with wallet software that produces them (path 1/3).

### 8.3 Binaries (for `T0.3`; recorded here because T0.2 cites `--help`)

Core archive contains exactly three executables: `parano1d` (node/wallet backend/miner),
`parano1d-cli` (thin RPC client, holds no key; `-r/--rpc`, `-j/--json`, `--rpc-timeout`, env
`NOID_RPC`), `parano1d-miner`. v2.1.0 archives exist for Windows x86_64 (`.zip`),
Linux x86_64/aarch64, macOS x86_64/aarch64 — **Windows is a first-class target**; `T0.3` still
must probe `--check-hardware` (final line `NODE READY`; SSE4.1+PCLMULQDQ or NEON+PMULL) and
live sync on this host. Node flags include `--mode node|miner|extminer`, `--data-dir`,
`--rpc-listen` (default `127.0.0.1:9601`), `--p2p-listen` (default `0.0.0.0:9600`),
`--v2-large-blocks`, `--purge-state`, `--check-hardware`. No retention flag exists (§5.4).

---

## 9. Deviations from `SPEC.md`/`ARCHITECTURE.md` assumptions (logged in `DECISIONS.md`)

| # | Plan assumption | v2.1.0 reality | Required plan change (when its task runs) |
|---|---|---|---|
| D1 | `paranoid.*` dotted namespace | `paranoid_*` underscore prefix | `T1.3` client uses `paranoid_` |
| D2 | Instance key `(address, creation_id)` | Live identity is `(slot_index, creation_id)` under a commitment-address owner; slots are reused with fresh `creation_id`s | `T4.1` DB + `T2.3` packs key by `(slot_index, creation_id)` **and** record address/commitment |
| D3 | Browser wallet-extension signing “only if exists” (open question) | No such API in v2.1.0 (full method list + release assets audited) | Handoff = §8.2 paths only; remove extension dependency from `T5.3` critical path |
| D4 | `/verify` may call user RPC directly from browser | Contract methods need local-owner scope; browser→loopback RPC behavior (Origin/CORS) **UNCONFIRMED** | Default to co-located API loopback path; CLI offline path as trustless fallback; probe browser behavior in `T0.3`/`T1.3` before claiming direct-node mode |
| D5 | Operator-token API could verify bundles remotely | Operator scope excludes all contract methods incl. `verifyObjectReceipt`; includes `verifyReceipt` (payments) + `submitTxIntent` | `T4.1` topology: API loopback-co-located with node (per `ARCHITECTURE.md` VPS note, now mandatory for contract reads) |
| D6 | Pruning proof via “prune/omit block body” mechanism/flags | Fixed 42-block retention, automatic, no flag; `--purge-state` ≠ pruning control | `T3.3`: prove by aging >42 blocks / fresh-node verification, not a flag |
| D7 | `tranche_vesting` guessed semantics | Exact: deadline=`mature_at`, claim=recovery=beneficiary, one tranche/call, due advances from previous due, `min_retained=max_fee` | `T2.2` adapter implements this exactly; custom program must beat this baseline explicitly |
| D8 | “Receipt verification via RPC or official WASM/CLI verifier if confirmed” | Node RPC verification only (two formats, §5.1); no standalone/WASM verifier documented; `pruv verify` is Z3 program-spec checking | `T3.1`: historical verdict = node `verifyObjectReceipt` (+ lineage checks Cadence-side); any offline check is Cadence-built and must be proven vs node |

### UNCONFIRMED items (explicit, bounded — none blocks the documented lifecycle)

1. Browser-originated requests to a user's loopback node (Origin/CORS handling) — probe in `T0.3`.
2. Live response samples for every schema (no node was run in `T0.2` by task boundary) — capture in `T0.3`/`T1.3`/`T1.4`; schema *definitions* above are source-exact.
3. `getNativeMarket` unknown-asset behavior (`item:null` inferred from `Option` type) — live-confirm in `T1.4`.
4. Byte-exact packing order inside native openings — defined by v2.1.0 encoders named in §7.5; decode must be trace-validated in `T1.4` (docs byte-count table conflicts with `MARKET_FIELDS=12`).
5. Whether a public mainnet HTTPS RPC exists — docs assume loopback node; `T0.3` probes deployment options. No public RPC is documented in the crawled set.

---

## 10. T0.2 verification

- [x] Every `paranoid_*` method needed for opening (`createObject`), funding (`walletFundObject`),
      preview/claim/close (`previewObjectCall`/`walletCallObject`), status/instances/live-State
      (`getObjectStatus`/`getObjectInstances`/`getSlot`), receipt export/verify/import
      (`exportObjectReceipt`/`verifyObjectReceipt`/`walletImportObjectReceipt`/`verifyReceipt`),
      fees (`estimateFeeDetailed`), pruning/finality rules, and curve/DEX reads
      (`getNativeProtocol`/`getNativeMarket`/`getNativeCatalog`) is documented above with exact
      positional params and result fields traced to docs + v2.1.0 source.
- [x] ABI 3: all 10 opcodes, 4 registers, 24 operands, 6 predicate sources, JSON step schema,
      699-byte opening layout, and the exact `tranche_vesting` template program recorded (§3.5, §4).
- [x] Signing handoff determined from evidence (§8): no browser API; CLI/GUI + client-native-intent paths exact.
- [x] Zero guessed method names or consensus parameters remain. Remaining unknowns are runtime
      behaviors outside the documented contract surface, listed in §9 with owning tasks (`T0.3`/`T1.3`/`T1.4`).
- Deviations D1–D8 logged in `DECISIONS.md` (2027-01-01). `SPEC.md`/`ARCHITECTURE.md` text is
  **not** silently rewritten by this audit; each deviation is applied when its owning task runs.
