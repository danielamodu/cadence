/**
 * Parano1d JSON-RPC client — exact `paranoid_*` methods from
 * `docs/RPC_REFERENCE.md` (docs.parano1d.org + v2.1.0 source `noid_rpc/src/api.rs`).
 *
 * Wire rules: JSON-RPC 2.0 over HTTP, positional parameter arrays, lowercase
 * hex hashes without `0x`, bech32m `o1…` addresses, μNOID integer amounts.
 * Amounts/heights are handled losslessly: u64 JSON numbers are converted to
 * `bigint` on receipt, and `bigint` params are serialized as numbers only
 * when within the safe-integer range (heights/slots in practice) — wider
 * values must use the string-typed fields the protocol defines for them.
 */

import { assertU64 } from '../units.js';

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class Parano1dRpcError extends Error {
  readonly code: number;
  readonly data: unknown;
  readonly method: string;

  constructor(method: string, code: number, message: string, data?: unknown) {
    super(message);
    this.name = 'Parano1dRpcError';
    this.method = method;
    this.code = code;
    this.data = data;
  }
}

export class Parano1dTransportError extends Error {
  readonly method: string;
  readonly timedOut: boolean;

  constructor(method: string, message: string, timedOut = false) {
    super(message);
    this.name = 'Parano1dTransportError';
    this.method = method;
    this.timedOut = timedOut;
  }
}

// ---------------------------------------------------------------------------
// Wire types (documented fields; nodes may add fields — treat extras as opaque)
// ---------------------------------------------------------------------------

export interface ChainInfo {
  height: number;
  best_hash: string;
  difficulty_target: string;
  active_slot_count: number;
  log_slots: number;
  circulating_supply_micronoid: string;
}

export interface SlotInfo {
  slot_index: number;
  value: number;
  creation_id: number;
  owner: string;
  empty: boolean;
}

export interface FeeBreakdownInfo {
  base: number;
  input: number;
  output: number;
  io: number;
  state_growth: number;
  required_total: number;
  relay_floor: number;
  relay_total: number;
  paid_total: number;
  burned: number;
  miner_claimable: number;
}

export interface FeeEstimate {
  n_inputs: number;
  n_outputs: number;
  net_new_slots: number;
  active_slot_count: number;
  log_slots: number;
  fee_micronoid: number;
  breakdown: FeeBreakdownInfo;
}

export interface NodeStatus {
  synced: boolean;
  sync_stage: 'headers' | 'state' | 'tip';
  mining: boolean;
  mining_ready: boolean;
  mining_confirmed_peers: number;
  mining_required_peers: number;
  isolated_mining: boolean;
  backend: string;
  available_threads: number;
  worker_threads: number;
  [key: string]: unknown;
}

export interface ObjectClassLimits {
  class: string;
  pages: number;
  live_inputs: number;
  contract_calls: number;
}

export interface ObjectProtocolInfo {
  tip_height: number;
  activation_height: number | null;
  active_at_next_block: boolean;
  runtime_available: boolean;
  next_block_time_seconds: number;
  abi_version: number;
  instructions: number;
  persistent_registers: number;
  classes: ObjectClassLimits[];
}

export type Opcode =
  | 'keep' | 'move' | 'add' | 'subtract' | 'min' | 'max'
  | 'less_than' | 'equal' | 'assert_equal' | 'assert_less_or_equal';

export type RegisterName = 'state0' | 'state1' | 'scratch0' | 'scratch1';

export type OperandName =
  | RegisterName
  | 'immediate' | 'height' | 'fee' | 'payout' | 'retained' | 'input_amount'
  | 'before_deadline' | 'after_deadline' | 'terminal' | 'has_payout'
  | 'zero' | 'one'
  | 'payout_owner0' | 'payout_owner1' | 'payout_owner2' | 'payout_owner3'
  | 'input_creation_id' | 'input_slot' | 'retained_slot' | 'payout_slot';

export type PredicateSource =
  | 'always' | 'before_deadline' | 'terminal' | 'has_payout' | 'scratch0' | 'scratch1';

export interface ObjectProgramStep {
  opcode: Opcode;
  destination: RegisterName;
  left: OperandName;
  right: OperandName;
  predicate: { source: PredicateSource; inverted: boolean };
  /** Canonical decimal u64 string. */
  immediate: string;
}

export interface ObjectProgramDefinition {
  /** Exactly two canonical decimal u64 strings. */
  state: [string, string];
  program: ObjectProgramStep[];
  claim_authority: string;
  recovery_authority: string;
  claim_recipient: string;
  recovery_recipient: string;
  deadline_height: number;
  max_fee_micronoid: number;
  max_payout_micronoid: number;
  min_retained_micronoid: number;
  claim_can_continue: boolean;
  claim_can_close: boolean;
  recovery_can_continue: boolean;
  recovery_can_close: boolean;
  unrestricted_payout_recipient: boolean;
}

export type ObjectDefinition =
  | {
      kind: 'refundable_payment';
      payer: string; payee: string; expiry_height: number; max_fee_micronoid: number;
    }
  | { kind: 'timelocked_vault'; owner: string; unlock_height: number; max_fee_micronoid: number }
  | {
      kind: 'allowance_wallet';
      spending_key: string; recovery_key: string; payout_recipient: string | null;
      recover_at: number; max_fee_micronoid: number; max_payout_micronoid: number;
      min_retained_micronoid: number;
    }
  | {
      kind: 'period_budget_wallet';
      spending_key: string; recovery_key: string; payout_recipient: string | null;
      start_height: number; period_blocks: number; budget_micronoid: number;
      recover_at: number; max_fee_micronoid: number; max_payout_micronoid: number;
      min_retained_micronoid: number;
    }
  | {
      kind: 'recurring_payment';
      payer: string; payee: string; first_due_height: number; period_blocks: number;
      payment_micronoid: number; recover_at: number; max_fee_micronoid: number;
    }
  | {
      kind: 'tranche_vesting';
      beneficiary: string; first_unlock_height: number; period_blocks: number;
      tranche_micronoid: number; mature_at: number; max_fee_micronoid: number;
    }
  | { kind: 'custom_program'; definition: ObjectProgramDefinition }
  | { kind: 'custom'; opening_hex: string };

export interface ObjectInfo {
  abi_version: number;
  state: [string, string];
  address: string;
  opening_hex: string;
  code_id: string;
  state_hex: string;
  program: ObjectProgramStep[];
  claim_authority: string;
  recovery_authority: string;
  claim_recipient: string;
  recovery_recipient: string;
  deadline_height: number;
  max_fee_micronoid: number;
  max_payout_micronoid: number;
  min_retained_micronoid: number;
  claim_can_continue: boolean;
  claim_can_close: boolean;
  recovery_can_continue: boolean;
  recovery_can_close: boolean;
  unrestricted_payout_recipient: boolean;
}

export interface ObjectStatus {
  object: ObjectInfo;
  slot: SlotInfo;
  matches_opening: boolean;
  tip_height: number;
  next_call_height: number;
  active_authority: string;
}

export interface ObjectInstances {
  address: string;
  height: number;
  tip_hash: string;
  slots: SlotInfo[];
  next_slot: number | null;
}

export interface ObjectPayout {
  address: string;
  amount_micronoid: number;
}

export interface ObjectCallRequest {
  opening_hex: string;
  slot_index: number;
  /** Exact incarnation — mandatory; a reused slot is never selected silently. */
  creation_id: number;
  terminal: boolean;
  payout: ObjectPayout | null;
  /** 0 requests the current minimum, still bounded by the policy ceiling. */
  fee_micronoid: number;
  expected_recovery?: boolean | null;
  expected_authority?: string | null;
  expected_call_height?: number | null;
  expected_txid?: string | null;
}

export interface ObjectCallPreview {
  txid: string;
  call_height: number;
  authority: string;
  recovery: boolean;
  terminal: boolean;
  fee_micronoid: number;
  retained_micronoid: number;
  payout: ObjectPayout | null;
  successor: ObjectInfo | null;
}

export interface WalletSendResult {
  txid: string;
  amount_micronoid: number;
  fee_micronoid: number;
  input_count: number;
  output_count: number;
}

export interface ObjectCallResult {
  transaction: WalletSendResult;
  call_height: number;
  successor: ObjectInfo | null;
  output_slot: number;
}

export interface ObjectCallDetails {
  height: number;
  txid: string;
  terminal: boolean;
  authority: string;
  original: ObjectInfo;
  successor: ObjectInfo | null;
  input_micronoid: number;
  fee_micronoid: number;
  retained_micronoid: number;
  payout: ObjectPayout | null;
}

export interface ObjectReceiptResult extends ObjectCallDetails {
  valid: boolean;
}

export interface ReceiptVerifyResult {
  merkle_valid: boolean;
  canonical: boolean;
  confirmed: boolean;
  error: string | null;
  authenticated_summary?: unknown;
}

export interface NativeProtocolInfo {
  tip_height: number;
  activation_height: number | null;
  active_at_next_block: boolean;
  runtime_available: boolean;
  initial_creator_purchase: boolean;
  nft_batch_limit: number | null;
  token_decimals: number;
  minimum_launch_whole_tokens: string;
  maximum_launch_whole_tokens: string;
  minimum_backing_micronoid_per_whole_token: string;
  pages: number | null;
  headers: number | null;
  actions: number | null;
  markets: number | null;
  trade_policies: number | null;
  trade_funding_inputs: number | null;
}

export interface NativeHolding {
  root: string;
  kind: number;
  opening_hex: string;
  dependency_hex: string | null;
  slot_index: number;
  creation_id: string;
  amount_micronoid: string;
  unlock_height: number;
  reserved: boolean;
}

export interface NativeCatalogItem {
  key: string;
  primary: NativeHolding;
  related: NativeHolding[];
}

export interface NativeMarketDetails {
  height: number;
  block_hash: string;
  state_root: string;
  item: NativeCatalogItem | null;
}

export type NativeCatalogKind = 'markets' | 'collections' | 'nft_listings';

export interface NativeCatalogCursor {
  kind: NativeCatalogKind;
  height: number;
  block_hash: string;
  after_key: string;
}

export interface NativeCatalogPage {
  kind: NativeCatalogKind;
  height: number;
  block_hash: string;
  state_root: string;
  scanned: number;
  items: NativeCatalogItem[];
  next: NativeCatalogCursor | null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export interface TipSnapshot {
  height: bigint;
  hash: string;
}

/** True when `next` cannot be a simple extension of `prev` (same height, different hash, or height went backwards). */
export function isReorg(prev: TipSnapshot, next: TipSnapshot): boolean {
  if (next.height < prev.height) return true;
  return next.height === prev.height && next.hash !== prev.hash;
}

function jsonU64(value: bigint): number {
  assertU64(value);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(`u64 parameter ${value} exceeds safe JSON number range; use a string-typed protocol field`);
  }
  return Number(value);
}

function toBigIntJson(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`expected a non-negative safe integer, got ${value}`);
    }
    return BigInt(value);
  }
  if (typeof value === 'string') return BigInt(value);
  throw new Error(`expected a JSON integer, got ${typeof value}`);
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

export interface Parano1dClientOptions {
  baseUrl?: string;
  /** Per-request timeout in milliseconds. Default 60_000 (wallet proofs can be slow). */
  timeoutMs?: number;
  fetchFn?: FetchFn;
}

interface RpcEnvelope<T> {
  jsonrpc?: string;
  id?: number | string;
  result?: T;
  error?: { code?: number; message?: string; data?: unknown };
}

export class Parano1dClient {
  readonly baseUrl: string;
  readonly timeoutMs: number;
  private readonly fetchFn: FetchFn;
  private nextId = 1;

  constructor(options: Parano1dClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? 'http://127.0.0.1:9601').replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 60_000;
    this.fetchFn = options.fetchFn ?? ((url, init) => fetch(url, init));
  }

  async call<T>(method: string, params: unknown[] = [], timeoutMs?: number): Promise<T> {
    const id = this.nextId++;
    const controller = new AbortController();
    const timeout = timeoutMs ?? this.timeoutMs;
    const timer = setTimeout(() => controller.abort(), timeout);
    let response: Response;
    try {
      response = await this.fetchFn(this.baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        signal: controller.signal,
      });
    } catch (err) {
      const timedOut = err instanceof Error && err.name === 'AbortError';
      throw new Parano1dTransportError(
        method,
        timedOut
          ? `${method} timed out after ${timeout}ms (submission may still have landed; check by txid before resubmitting)`
          : `${method} transport failed: ${err instanceof Error ? err.message : String(err)}`,
        timedOut,
      );
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      throw new Parano1dTransportError(
        method,
        `${method} HTTP ${response.status} ${response.statusText}`,
      );
    }

    let envelope: RpcEnvelope<T>;
    try {
      envelope = (await response.json()) as RpcEnvelope<T>;
    } catch {
      throw new Parano1dTransportError(method, `${method} returned non-JSON response`);
    }

    if (envelope.error) {
      throw new Parano1dRpcError(
        method,
        envelope.error.code ?? -32000,
        envelope.error.message ?? 'unknown RPC error',
        envelope.error.data,
      );
    }
    return envelope.result as T;
  }

  // Chain / state -----------------------------------------------------------

  getChainInfo(): Promise<ChainInfo> {
    return this.call<ChainInfo>('paranoid_getChainInfo');
  }

  async blockCount(): Promise<bigint> {
    return toBigIntJson(await this.call<unknown>('paranoid_blockCount'));
  }

  getNodeStatus(): Promise<NodeStatus> {
    return this.call<NodeStatus>('paranoid_getNodeStatus');
  }

  getTip(): Promise<TipSnapshot> {
    return this.getChainInfo().then((info) => ({
      height: toBigIntJson(info.height),
      hash: info.best_hash,
    }));
  }

  getSlot(slotIndex: number): Promise<SlotInfo> {
    return this.call<SlotInfo>('paranoid_getSlot', [slotIndex]);
  }

  getBlockHash(height: bigint): Promise<string | null> {
    return this.call<string | null>('paranoid_getBlockHash', [jsonU64(height)]);
  }

  getTx(txid: string): Promise<{ tx_hash: string; height: number; block_hash: string; tx_position: number } | null> {
    return this.call('paranoid_getTx', [txid]);
  }

  estimateFeeDetailed(nInputs: number, nOutputs: number): Promise<FeeEstimate> {
    return this.call<FeeEstimate>('paranoid_estimateFeeDetailed', [nInputs, nOutputs]);
  }

  validateAddress(address: string): Promise<{ valid: boolean; bech32: string | null; hex: string | null; error: string | null }> {
    return this.call('paranoid_validateAddress', [address]);
  }

  getMempoolEntry(txid: string): Promise<unknown> {
    return this.call('paranoid_getMempoolEntry', [txid]);
  }

  // Contracts (ABI 3 objects; local-owner scope on the node) ----------------

  getContractProtocol(): Promise<ObjectProtocolInfo> {
    return this.call<ObjectProtocolInfo>('paranoid_getContractProtocol');
  }

  createObject(definition: ObjectDefinition): Promise<ObjectInfo> {
    return this.call<ObjectInfo>('paranoid_createObject', [definition]);
  }

  getObjectStatus(openingHex: string, slotIndex: number): Promise<ObjectStatus> {
    return this.call<ObjectStatus>('paranoid_getObjectStatus', [openingHex, slotIndex]);
  }

  getObjectInstances(openingHex: string, fromSlot = 0, limit = 64): Promise<ObjectInstances> {
    return this.call<ObjectInstances>('paranoid_getObjectInstances', [openingHex, fromSlot, limit]);
  }

  previewObjectCall(request: ObjectCallRequest): Promise<ObjectCallPreview> {
    return this.call<ObjectCallPreview>('paranoid_previewObjectCall', [request]);
  }

  walletFundObject(
    openingHex: string,
    amountMicronoid: bigint,
    feeMicronoid: bigint,
    expectedSender?: string,
  ): Promise<WalletSendResult> {
    const params: unknown[] = [openingHex, jsonU64(amountMicronoid), jsonU64(feeMicronoid)];
    if (expectedSender !== undefined) params.push(expectedSender);
    return this.call<WalletSendResult>('paranoid_walletFundObject', params);
  }

  walletCallObject(request: ObjectCallRequest): Promise<ObjectCallResult> {
    return this.call<ObjectCallResult>('paranoid_walletCallObject', [request]);
  }

  exportObjectReceipt(openingHex: string, txid: string): Promise<string> {
    return this.call<string>('paranoid_exportObjectReceipt', [openingHex, txid]);
  }

  verifyObjectReceipt(receiptHex: string): Promise<ObjectReceiptResult> {
    return this.call<ObjectReceiptResult>('paranoid_verifyObjectReceipt', [receiptHex]);
  }

  /** Ordinary payment receipts only (separate format/cap from contract receipts). */
  verifyReceipt(receiptHex: string): Promise<ReceiptVerifyResult> {
    return this.call<ReceiptVerifyResult>('paranoid_verifyReceipt', [receiptHex]);
  }

  // Native finance (read-only here; writes go through preview/submit flows) -

  getNativeProtocol(): Promise<NativeProtocolInfo> {
    return this.call<NativeProtocolInfo>('paranoid_getNativeProtocol');
  }

  getNativeMarket(assetId: string): Promise<NativeMarketDetails> {
    return this.call<NativeMarketDetails>('paranoid_getNativeMarket', [assetId]);
  }

  getNativeCatalog(
    kind: NativeCatalogKind,
    cursor: NativeCatalogCursor | null,
    limit: number,
  ): Promise<NativeCatalogPage> {
    return this.call<NativeCatalogPage>('paranoid_getNativeCatalog', [kind, cursor, limit]);
  }

  submitTxIntent(intentHex: string): Promise<string> {
    return this.call<string>('paranoid_submitTxIntent', [intentHex]);
  }
}
