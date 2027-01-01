/**
 * Native finance readouts — exact bigint decoding of Parano1d native token
 * openings (kinds 1/3/32/33/48/49) and bonding-curve / DEX economics.
 *
 * Packing follows the v2.1.0 canonical encoders (`noid_tx/src/native_assets.rs`,
 * `market.rs`, `launch.rs`): opening = `NOIDAS21` + LE u16 version (1) +
 * LE u16 kind + LE u128 fields; `pack(a, b) = a | b << 64`; 32-byte digests
 * occupy two consecutive fields in byte order. This was validated against
 * live `paranoid_getNativeMarket` traces (see `test/finance.test.ts`):
 * decoded `market_noid` equals computed curve cash `C(q)` exactly, and pool
 * shares equal `S0 / 25`. The docs byte-count table conflicts with source
 * (`MARKET_FIELDS=12` vs live 140-byte kind-33 openings) — source + live
 * traces win; never decode from the docs table.
 *
 * ABI 3 contract outputs are a different state system from native token
 * balances: this module is read-only and never implies NOID inside ABI 3
 * commitments can be a native token (docs/RPC_REFERENCE.md SS7).
 */

import {
  U64_MAX,
  UnitsError,
  assertU64,
  mulDivFloor,
  parseDecimalU64String,
} from '../units.js';
import type {
  NativeHolding,
  NativeMarketDetails,
  NativeProtocolInfo,
  Parano1dClient,
} from './client.js';

export const NATIVE_OPENING_MAGIC = 'NOIDAS21';
export const TOKEN_DECIMALS = 6;
export const TOKEN_UNITS_PER_WHOLE = 10n ** 6n;
/** 0.001 NOID per whole token = 1,000 μNOID (protocol minimum backing). */
export const DEFAULT_MIN_BACKING_PER_WHOLE_TOKEN_MICRO = 1_000n;
export const NOID_ASSET_ID = '00'.repeat(32);

export const NativeKind = {
  FungibleDefinition: 1,
  TokenBalance: 2,
  TokenReserve: 3,
  MarketDefinition: 32,
  MarketPool: 33,
  LaunchDefinition: 48,
  LaunchState: 49,
} as const;

export type FinanceParseErrorCode =
  | 'BAD_OPENING'
  | 'MISMATCH'
  | 'SUPPLY_MISMATCH'
  | 'CURVE_CASH_MISMATCH'
  | 'MISSING_OPENING';

export class FinanceParseError extends Error {
  readonly code: FinanceParseErrorCode;

  constructor(code: FinanceParseErrorCode, message: string) {
    super(message);
    this.name = 'FinanceParseError';
    this.code = code;
  }
}

function fail(code: FinanceParseErrorCode, message: string): never {
  throw new FinanceParseError(code, message);
}

// ---------------------------------------------------------------------------
// Opening decoding
// ---------------------------------------------------------------------------

export interface DecodedOpening {
  kind: number;
  version: number;
  /** Raw LE u128 fields as bigint. */
  fields: bigint[];
  raw: Uint8Array;
}

function hexToBytes(hex: string, field = 'opening_hex'): Uint8Array {
  if (!/^[0-9a-fA-F]*$/.test(hex) || hex.length % 2 !== 0) {
    fail('BAD_OPENING', `${field} must be even-length hex`);
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function decodeNativeOpening(openingHex: string): DecodedOpening {
  const raw = hexToBytes(openingHex);
  if (raw.length < 12 || (raw.length - 12) % 16 !== 0) {
    fail('BAD_OPENING', `opening length ${raw.length} is not 12 + 16*n`);
  }
  const magic = new TextDecoder().decode(raw.slice(0, 8));
  if (magic !== NATIVE_OPENING_MAGIC) {
    fail('BAD_OPENING', `bad opening magic ${JSON.stringify(magic)}`);
  }
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const version = view.getUint16(8, true);
  const kind = view.getUint16(10, true);
  if (version !== 1) fail('BAD_OPENING', `unsupported opening version ${version}`);
  const fields: bigint[] = [];
  for (let offset = 12; offset < raw.length; offset += 16) {
    fields.push(view.getBigUint64(offset, true) | (view.getBigUint64(offset + 8, true) << 64n));
  }
  return { kind, version, fields, raw };
}

const MASK64 = (1n << 64n) - 1n;
const lo64 = (f: bigint): bigint => f & MASK64;
const hi64 = (f: bigint): bigint => f >> 64n;

function digestHex(opening: DecodedOpening, firstField: number): string {
  const start = 12 + firstField * 16;
  return bytesToHex(opening.raw.slice(start, start + 32));
}

function fieldAt(opening: DecodedOpening, index: number, what: string): bigint {
  const value = opening.fields[index];
  if (value === undefined) fail('BAD_OPENING', `opening truncated before ${what} (field ${index})`);
  return value;
}

export interface FungibleDefinition {
  assetId: string;
  issuerHex: string;
  initialSupplyUnits: bigint;
  route: bigint;
  metadataHex: string;
}

export function decodeFungibleDefinition(openingHex: string): FungibleDefinition {
  const opening = decodeNativeOpening(openingHex);
  if (opening.kind !== NativeKind.FungibleDefinition) {
    fail('BAD_OPENING', `expected kind 1 (FungibleDefinition), got ${opening.kind}`);
  }
  const supply = fieldAt(opening, 4, 'initial_supply');
  return {
    assetId: digestHex(opening, 0),
    issuerHex: digestHex(opening, 2),
    initialSupplyUnits: assertU64(lo64(supply), 'initial_supply'),
    route: hi64(supply),
    metadataHex: digestHex(opening, 5),
  };
}

export interface TokenReserve {
  assetId: string;
  reserveMicronoid: bigint;
  outstandingUnits: bigint;
  initialSupplyUnits: bigint;
  definitionRootHex: string;
}

export function decodeTokenReserve(openingHex: string): TokenReserve {
  const opening = decodeNativeOpening(openingHex);
  if (opening.kind !== NativeKind.TokenReserve) {
    fail('BAD_OPENING', `expected kind 3 (TokenReserve), got ${opening.kind}`);
  }
  const packed = fieldAt(opening, 2, 'reserve/outstanding');
  return {
    assetId: digestHex(opening, 0),
    reserveMicronoid: assertU64(lo64(packed), 'reserve_micronoid'),
    outstandingUnits: assertU64(hi64(packed), 'outstanding_units'),
    initialSupplyUnits: assertU64(fieldAt(opening, 3, 'initial_supply'), 'initial_supply'),
    definitionRootHex: digestHex(opening, 4),
  };
}

export interface LaunchDefinition {
  assetId: string;
  marketGenesisHex: string;
  initialSupplyUnits: bigint;
  profile: bigint;
  definitionRootHex: string;
}

export function decodeLaunchDefinition(openingHex: string): LaunchDefinition {
  const opening = decodeNativeOpening(openingHex);
  if (opening.kind !== NativeKind.LaunchDefinition) {
    fail('BAD_OPENING', `expected kind 48 (LaunchDefinition), got ${opening.kind}`);
  }
  const packed = fieldAt(opening, 4, 'initial_supply/profile');
  return {
    assetId: digestHex(opening, 0),
    marketGenesisHex: digestHex(opening, 2),
    initialSupplyUnits: assertU64(lo64(packed), 'initial_supply'),
    profile: hi64(packed),
    definitionRootHex: digestHex(opening, 5),
  };
}

export interface LaunchState {
  launchIdHex: string;
  inventoryUnits: bigint;
  marketNoidMicro: bigint;
  generation: bigint;
  registeredHeight: bigint;
  queueRootHex: string;
  timeoutHeight: bigint;
  requestCount: bigint;
  phase: bigint;
}

export function decodeLaunchState(openingHex: string): LaunchState {
  const opening = decodeNativeOpening(openingHex);
  if (opening.kind !== NativeKind.LaunchState) {
    fail('BAD_OPENING', `expected kind 49 (LaunchState), got ${opening.kind}`);
  }
  const packed = fieldAt(opening, 2, 'inventory/market_noid');
  const genPacked = fieldAt(opening, 3, 'generation/registered_height');
  const timed = fieldAt(opening, 6, 'timeout/request_count/phase');
  return {
    launchIdHex: digestHex(opening, 0),
    inventoryUnits: assertU64(lo64(packed), 'inventory_units'),
    marketNoidMicro: assertU64(hi64(packed), 'market_noid'),
    generation: lo64(genPacked),
    registeredHeight: hi64(genPacked),
    queueRootHex: digestHex(opening, 4),
    timeoutHeight: lo64(timed),
    requestCount: (timed >> 64n) & 0xffffn,
    phase: (timed >> 80n) & 0xffn,
  };
}

export interface MarketDefinition {
  genesisHex: string;
  baseAssetId: string;
  quoteAssetId: string;
  profile: bigint;
}

export function decodeMarketDefinition(openingHex: string): MarketDefinition {
  const opening = decodeNativeOpening(openingHex);
  if (opening.kind !== NativeKind.MarketDefinition) {
    fail('BAD_OPENING', `expected kind 32 (MarketDefinition), got ${opening.kind}`);
  }
  return {
    genesisHex: digestHex(opening, 0),
    baseAssetId: digestHex(opening, 2),
    quoteAssetId: digestHex(opening, 4),
    profile: fieldAt(opening, 6, 'profile'),
  };
}

export interface PoolState {
  poolIdHex: string;
  baseReserve: bigint;
  quoteReserve: bigint;
  totalShares: bigint;
  lockedShares: bigint;
  queueRootHex: string;
  generation: bigint;
  registeredHeight: bigint;
  timeoutHeight: bigint;
  requestCount: bigint;
  phase: bigint;
  baseIsNoid: boolean;
}

export function decodePoolState(openingHex: string): PoolState {
  const opening = decodeNativeOpening(openingHex);
  if (opening.kind !== NativeKind.MarketPool) {
    fail('BAD_OPENING', `expected kind 33 (MarketPool), got ${opening.kind}`);
  }
  const reserves = fieldAt(opening, 2, 'base_reserve/quote_reserve');
  const shares = fieldAt(opening, 3, 'total_shares/locked_shares');
  const genPacked = fieldAt(opening, 6, 'generation/registered_height');
  const timed = fieldAt(opening, 7, 'timeout/request_count/phase/base_is_noid');
  return {
    poolIdHex: digestHex(opening, 0),
    baseReserve: assertU64(lo64(reserves), 'base_reserve'),
    quoteReserve: assertU64(hi64(reserves), 'quote_reserve'),
    totalShares: assertU64(lo64(shares), 'total_shares'),
    lockedShares: assertU64(hi64(shares), 'locked_shares'),
    queueRootHex: digestHex(opening, 4),
    generation: lo64(genPacked),
    registeredHeight: hi64(genPacked),
    timeoutHeight: lo64(timed),
    requestCount: (timed >> 64n) & 0xffffn,
    phase: (timed >> 80n) & 0xffn,
    baseIsNoid: ((timed >> 88n) & 1n) === 1n,
  };
}

// ---------------------------------------------------------------------------
// Curve economics (exact integer math; docs/RPC_REFERENCE.md SS7.4)
// ---------------------------------------------------------------------------

/** Curve allocation = 3*S0/5 (exact: supplies are whole-token multiples). */
export function curveAllocationUnits(initialSupplyUnits: bigint): bigint {
  assertU64(initialSupplyUnits, 'initial_supply');
  if (initialSupplyUnits % 5n !== 0n) {
    fail('SUPPLY_MISMATCH', `initial supply ${initialSupplyUnits} is not divisible by 5`);
  }
  return (initialSupplyUnits / 5n) * 3n;
}

/** NOID liquidity at graduation = S0/250 μNOID (exact for whole-token supplies). */
export function graduationCashMicro(initialSupplyUnits: bigint): bigint {
  assertU64(initialSupplyUnits, 'initial_supply');
  if (initialSupplyUnits % 250n !== 0n) {
    fail('SUPPLY_MISMATCH', `initial supply ${initialSupplyUnits} is not divisible by 250`);
  }
  return initialSupplyUnits / 250n;
}

/** Curve cash `C(q) = ceil((3*S0*q + 5*q*q) / (900*S0))` μNOID. */
export function curveCashMicro(initialSupplyUnits: bigint, soldUnits: bigint): bigint {
  assertU64(initialSupplyUnits, 'initial_supply');
  assertU64(soldUnits, 'sold_units');
  if (initialSupplyUnits === 0n) fail('SUPPLY_MISMATCH', 'initial supply is zero');
  const numerator = 3n * initialSupplyUnits * soldUnits + 5n * soldUnits * soldUnits;
  const denominator = 900n * initialSupplyUnits;
  const result = (numerator + denominator - 1n) / denominator;
  if (result > U64_MAX) {
    throw new UnitsError('OVERFLOW', `curve cash exceeds u64 max`);
  }
  return result;
}

/** Marginal price as an exact rational (NOID per whole token), unreduced. */
export function marginalPrice(
  initialSupplyUnits: bigint,
  soldUnits: bigint,
): { numerator: bigint; denominator: bigint } {
  assertU64(initialSupplyUnits, 'initial_supply');
  assertU64(soldUnits, 'sold_units');
  return {
    numerator: 3n * initialSupplyUnits + 10n * soldUnits,
    denominator: 900n * initialSupplyUnits,
  };
}

/** Burn/redemption payout: `floor(R * q / S)` μNOID. */
export function burnPayoutMicro(reserveMicro: bigint, outstandingUnits: bigint, burnUnits: bigint): bigint {
  return mulDivFloor(reserveMicro, burnUnits, outstandingUnits, 'burn payout');
}

// ---------------------------------------------------------------------------
// Market state assembly
// ---------------------------------------------------------------------------

export type TokenFinanceStatus = 'missing' | 'prelaunch' | 'curve' | 'graduating' | 'dex';

export interface TokenFinanceState {
  status: TokenFinanceStatus;
  assetId: string | null;
  height: number;
  blockHash: string;
  stateRoot: string;
  /** Fixed supply in base units (null when the token is missing). */
  initialSupplyUnits: bigint | null;
  /** Whole-token supply (initialSupplyUnits / 10^6) when known. */
  supplyWholeTokens: bigint | null;
  minimumBackingPerWholeTokenMicro: bigint;
  /** Holder-backing reserve (kind 3) when present. */
  reserveMicronoid: bigint | null;
  outstandingUnits: bigint | null;
  /** floor(reserve * 10^6 / outstanding) μNOID per whole token. */
  backingPerWholeTokenMicro: bigint | null;
  /** Units sold by the curve; full curve allocation once graduated. Null without launch/pool openings. */
  soldUnits: bigint | null;
  curveAllocationUnits: bigint | null;
  /** Computed C(q). Null without launch/pool openings. */
  curveCashMicro: bigint | null;
  /** Curve cash reported by live LaunchState (validated equal to C(q)). */
  reportedCurveCashMicro: bigint | null;
  graduationCashMicro: bigint | null;
  /** 0..10000 basis points of the curve allocation sold; 10000 once graduated. */
  graduationProgressBps: bigint | null;
  marginalPrice: { numerator: bigint; denominator: bigint } | null;
  dex: {
    noidReserveMicro: bigint;
    tokenReserveUnits: bigint;
    totalShares: bigint;
    lockedShares: bigint;
    baseIsNoid: boolean;
  } | null;
}

export interface ParseNativeMarketOptions {
  minimumBackingPerWholeTokenMicro?: bigint;
}

function holdingKind(holding: NativeHolding): number {
  return decodeNativeOpening(holding.opening_hex).kind;
}

export function parseNativeMarket(
  details: NativeMarketDetails,
  options: ParseNativeMarketOptions = {},
): TokenFinanceState {
  const minBacking =
    options.minimumBackingPerWholeTokenMicro ?? DEFAULT_MIN_BACKING_PER_WHOLE_TOKEN_MICRO;
  const base = {
    height: details.height,
    blockHash: details.block_hash,
    stateRoot: details.state_root,
    minimumBackingPerWholeTokenMicro: minBacking,
  };

  if (!details.item) {
    return {
      ...base,
      status: 'missing',
      assetId: null,
      initialSupplyUnits: null,
      supplyWholeTokens: null,
      reserveMicronoid: null,
      outstandingUnits: null,
      backingPerWholeTokenMicro: null,
      soldUnits: null,
      curveAllocationUnits: null,
      curveCashMicro: null,
      reportedCurveCashMicro: null,
      graduationCashMicro: null,
      graduationProgressBps: null,
      marginalPrice: null,
      dex: null,
    };
  }

  const holdings = [details.item.primary, ...details.item.related];
  const byKind = new Map<number, NativeHolding>();
  for (const holding of holdings) {
    const kind = holdingKind(holding);
    if (!byKind.has(kind)) byKind.set(kind, holding);
  }

  const definitionHolding = byKind.get(NativeKind.FungibleDefinition);
  if (!definitionHolding) {
    fail('MISSING_OPENING', 'market item has no FungibleDefinition (kind 1) opening');
  }
  const definition = decodeFungibleDefinition(definitionHolding.opening_hex);
  const supply = definition.initialSupplyUnits;
  if (supply % TOKEN_UNITS_PER_WHOLE !== 0n) {
    fail('SUPPLY_MISMATCH', `initial supply ${supply} is not a whole-token multiple of 10^6`);
  }
  const supplyWhole = supply / TOKEN_UNITS_PER_WHOLE;

  let reserveMicronoid: bigint | null = null;
  let outstandingUnits: bigint | null = null;
  let backingPerWhole: bigint | null = null;

  const reserveHolding = byKind.get(NativeKind.TokenReserve);
  if (reserveHolding) {
    const reserve = decodeTokenReserve(reserveHolding.opening_hex);
    if (reserve.assetId !== definition.assetId) {
      fail('MISMATCH', 'TokenReserve asset does not match FungibleDefinition asset');
    }
    if (reserve.initialSupplyUnits !== supply) {
      fail('SUPPLY_MISMATCH', 'TokenReserve initial supply does not match definition');
    }
    if (reserve.outstandingUnits === 0n) {
      fail('SUPPLY_MISMATCH', 'TokenReserve outstanding units is zero');
    }
    reserveMicronoid = reserve.reserveMicronoid;
    outstandingUnits = reserve.outstandingUnits;
    // μNOID per whole token = reserve * 10^6 / outstanding base units (floored).
    backingPerWhole = mulDivFloor(reserveMicronoid, TOKEN_UNITS_PER_WHOLE, outstandingUnits, 'backing per whole token');
  }

  const launchDefHolding = byKind.get(NativeKind.LaunchDefinition);
  if (launchDefHolding) {
    const launchDef = decodeLaunchDefinition(launchDefHolding.opening_hex);
    if (launchDef.assetId !== definition.assetId) {
      fail('MISMATCH', 'LaunchDefinition asset does not match FungibleDefinition asset');
    }
    if (launchDef.initialSupplyUnits !== supply) {
      fail('SUPPLY_MISMATCH', 'LaunchDefinition initial supply does not match definition');
    }
  }

  const curveAlloc = curveAllocationUnits(supply);
  const gradCash = graduationCashMicro(supply);
  const gradTokenLiquidity = (supply / 5n) * 2n;

  const poolHolding = byKind.get(NativeKind.MarketPool);
  const launchHolding = byKind.get(NativeKind.LaunchState);

  let status: TokenFinanceStatus;
  let soldUnits: bigint | null = null;
  let cash: bigint | null = null;
  let reportedCash: bigint | null = null;
  let progressBps: bigint | null = null;
  let price: { numerator: bigint; denominator: bigint } | null = null;
  let dex: TokenFinanceState['dex'] = null;

  if (poolHolding) {
    const pool = decodePoolState(poolHolding.opening_hex);
    const noidReserve = pool.baseIsNoid ? pool.baseReserve : pool.quoteReserve;
    const tokenReserve = pool.baseIsNoid ? pool.quoteReserve : pool.baseReserve;
    dex = {
      noidReserveMicro: noidReserve,
      tokenReserveUnits: tokenReserve,
      totalShares: pool.totalShares,
      lockedShares: pool.lockedShares,
      baseIsNoid: pool.baseIsNoid,
    };
    soldUnits = curveAlloc;
    cash = gradCash;
    progressBps = 10_000n;
    price = marginalPrice(supply, curveAlloc);
    const atInitialReserves = tokenReserve === gradTokenLiquidity && noidReserve === gradCash;
    status = atInitialReserves ? 'graduating' : 'dex';
  } else if (launchHolding) {
    const launch = decodeLaunchState(launchHolding.opening_hex);
    reportedCash = launch.marketNoidMicro;
    const inventory = launch.inventoryUnits;
    if (inventory > supply) {
      fail('SUPPLY_MISMATCH', `launch inventory ${inventory} exceeds initial supply ${supply}`);
    }
    const q = supply - inventory;
    if (q > curveAlloc) {
      fail('SUPPLY_MISMATCH', `sold units ${q} exceed curve allocation ${curveAlloc}`);
    }
    soldUnits = q;
    cash = curveCashMicro(supply, q);
    if (cash !== launch.marketNoidMicro) {
      fail(
        'CURVE_CASH_MISMATCH',
        `reported curve cash ${launch.marketNoidMicro} != computed C(q) ${cash}`,
      );
    }
    progressBps = curveAlloc === 0n ? 0n : (q * 10_000n) / curveAlloc;
    price = marginalPrice(supply, q);
    status = q === 0n ? 'prelaunch' : q === curveAlloc ? 'graduating' : 'curve';
  } else {
    status = 'prelaunch';
  }

  return {
    ...base,
    status,
    assetId: definition.assetId,
    initialSupplyUnits: supply,
    supplyWholeTokens: supplyWhole,
    reserveMicronoid,
    outstandingUnits,
    backingPerWholeTokenMicro: backingPerWhole,
    soldUnits,
    curveAllocationUnits: curveAlloc,
    curveCashMicro: cash,
    reportedCurveCashMicro: reportedCash,
    graduationCashMicro: gradCash,
    graduationProgressBps: progressBps,
    marginalPrice: price,
    dex,
  };
}

function protocolMinBacking(protocol: NativeProtocolInfo | null): bigint | undefined {
  if (!protocol) return undefined;
  try {
    return parseDecimalU64String(protocol.minimum_backing_micronoid_per_whole_token);
  } catch {
    return undefined;
  }
}

/** Fetch + parse one token's live finance state (read-only). */
export async function fetchTokenFinance(
  client: Parano1dClient,
  assetId: string,
): Promise<TokenFinanceState> {
  const [details, protocol] = await Promise.all([
    client.getNativeMarket(assetId),
    client.getNativeProtocol().catch(() => null),
  ]);
  const minBacking = protocolMinBacking(protocol);
  return parseNativeMarket(details, {
    ...(minBacking !== undefined ? { minimumBackingPerWholeTokenMicro: minBacking } : {}),
  });
}
