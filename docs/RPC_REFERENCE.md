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

