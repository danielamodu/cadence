import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import type { NativeMarketDetails, Parano1dClient } from '../src/rpc/client.js';
import {
  FinanceParseError,
  burnPayoutMicro,
  curveAllocationUnits,
  curveCashMicro,
  decodeFungibleDefinition,
  decodeLaunchState,
  decodeNativeOpening,
  decodePoolState,
  decodeTokenReserve,
  fetchTokenFinance,
  graduationCashMicro,
  parseNativeMarket,
} from '../src/rpc/finance.js';

const fixtures = JSON.parse(
  readFileSync(new URL('./fixtures/native-market-live.json', import.meta.url), 'utf8'),
) as Record<string, { assetId: string; details: NativeMarketDetails }>;

const S0 = 100_000_000_000n; // 100,000 whole tokens in base units

/** Build a synthetic native opening (test-only encoder mirroring the packing). */
function buildOpening(kind: number, fields: bigint[]): string {
  const bytes = new Uint8Array(12 + fields.length * 16);
  bytes.set(new TextEncoder().encode('NOIDAS21'), 0);
  const view = new DataView(bytes.buffer);
  view.setUint16(8, 1, true);
  view.setUint16(10, kind, true);
  fields.forEach((value, i) => {
    view.setBigUint64(12 + i * 16, value & ((1n << 64n) - 1n), true);
    view.setBigUint64(20 + i * 16, value >> 64n, true);
  });
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const pack = (lo: bigint, hi: bigint): bigint => lo | (hi << 64n);
const digest2 = (seed: bigint): bigint[] => [seed, seed + 1n];

function syntheticItem(primaryKind: number, primaryFields: bigint[], assetSeed = 42n) {
  const asset = digest2(assetSeed);
  const definition = buildOpening(1, [
    ...asset,
    ...digest2(assetSeed + 100n),
    pack(S0, 1n),
    ...digest2(assetSeed + 200n),
    0n,
  ]);
  const reserve = buildOpening(3, [
    ...asset,
    pack(100_000_000n, S0),
    S0,
    ...digest2(assetSeed + 300n),
    0n,
    0n,
  ]);
  const primary = buildOpening(primaryKind, primaryFields);
  const holding = (opening_hex: string, kind: number) => ({
    root: 'ab'.repeat(32),
    kind,
    opening_hex,
    dependency_hex: null,
    slot_index: 1,
    creation_id: '4611686018427387904',
    amount_micronoid: '0',
    unlock_height: 0,
    reserved: false,
  });
  return {
    height: 447_000,
    block_hash: 'cd'.repeat(32),
    state_root: 'ef'.repeat(32),
    item: {
      key: '8000' + '00'.repeat(32),
      primary: holding(primary, primaryKind),
      related: [holding(definition, 1), holding(reserve, 3)],
    },
  } satisfies NativeMarketDetails;
}

function launchFields(inventory: bigint, marketNoid: bigint): bigint[] {
  return [
    ...digest2(7n),
    pack(inventory, marketNoid),
    pack(0n, 0n),
    0n,
    0n,
    0n,
    0n,
  ];
}

describe('curve formulas (exact literals)', () => {
  it('allocation, graduation cash, C(q)', () => {
    expect(curveAllocationUnits(S0)).toBe(60_000_000_000n);
    expect(graduationCashMicro(S0)).toBe(400_000_000n);
    expect(curveCashMicro(S0, 0n)).toBe(0n);
    expect(curveCashMicro(S0, 60_000_000_000n)).toBe(400_000_000n);
    expect(curveCashMicro(S0, 30_000_000_000n)).toBe(150_000_000n);
  });

  it('burn payout floors and keeps remainder in reserve', () => {
    expect(burnPayoutMicro(100_000_000n, S0, 1_000_000n)).toBe(1_000n);
    expect(burnPayoutMicro(100n, 3n, 1n)).toBe(33n);
  });
});

describe('live fixtures (recorded 2027-01-01 from synced WSL2 mainnet node)', () => {
  it('mid-curve token: decodes and C(q) matches reported curve cash exactly', () => {
    const { assetId, details } = fixtures['curve'] as (typeof fixtures)[string];
    expect(assetId).toBe('a58f4a3661c7c926a56bbe6dc5f1fab5fbeaed45d51c15aafd3a1c24a2dc7d1a');
    const state = parseNativeMarket(details);
    expect(state.status).toBe('curve');
    expect(state.assetId).toBe(assetId);
    expect(state.initialSupplyUnits).toBe(S0);
    expect(state.supplyWholeTokens).toBe(100_000n);
    expect(state.soldUnits).toBe(11_367_543_647n);
    expect(state.curveCashMicro).toBe(45_070_760n);
    expect(state.reportedCurveCashMicro).toBe(45_070_760n);
    expect(state.graduationProgressBps).toBe(1_894n);
    expect(state.graduationCashMicro).toBe(400_000_000n);
    expect(state.reserveMicronoid).toBe(99_999_000n);
    expect(state.outstandingUnits).toBe(99_999_000_000n);
    // 99,999 whole tokens outstanding backing exactly 99.999 NOID
    expect(state.backingPerWholeTokenMicro).toBe(1_000n);
    expect(state.minimumBackingPerWholeTokenMicro).toBe(1_000n);
    expect(state.dex).toBeNull();
  });

  it('graduated DEX token: pool reserves + locked shares decode', () => {
    const { details } = fixtures['dex'] as (typeof fixtures)[string];
    const state = parseNativeMarket(details);
    expect(state.status).toBe('dex');
    expect(state.soldUnits).toBe(curveAllocationUnits(S0));
    expect(state.graduationProgressBps).toBe(10_000n);
    expect(state.dex).not.toBeNull();
    expect(state.dex?.noidReserveMicro).toBe(179_120_824n);
    expect(state.dex?.tokenReserveUnits).toBe(89_559_166_608n);
    // permanently locked shares = S0 / 25, total == locked
    expect(state.dex?.totalShares).toBe(4_000_000_000n);
    expect(state.dex?.lockedShares).toBe(4_000_000_000n);
    expect(state.dex?.baseIsNoid).toBe(true);
  });

  it('missing token: item null parses to missing without dividing by zero', () => {
    const { details } = fixtures['missing'] as (typeof fixtures)[string];
    expect(details.item).toBeNull();
    const state = parseNativeMarket(details);
    expect(state.status).toBe('missing');
    expect(state.initialSupplyUnits).toBeNull();
    expect(state.backingPerWholeTokenMicro).toBeNull();
  });

  it('low-level decoders match live openings', () => {
    const curve = fixtures['curve'] as (typeof fixtures)[string];
    const primary = curve.details.item?.primary as NonNullable<typeof curve.details.item>['primary'];
    const launch = decodeLaunchState(primary.opening_hex);
    expect(launch.inventoryUnits).toBe(88_632_456_353n);
    expect(launch.marketNoidMicro).toBe(45_070_760n);
    const definition = decodeFungibleDefinition(
      curve.details.item?.related.find((h) => h.kind === 1)?.opening_hex as string,
    );
    expect(definition.assetId).toBe(curve.assetId);
    expect(definition.initialSupplyUnits).toBe(S0);
    const reserve = decodeTokenReserve(
      curve.details.item?.related.find((h) => h.kind === 3)?.opening_hex as string,
    );
    expect(reserve.reserveMicronoid).toBe(99_999_000n);
    expect(reserve.outstandingUnits).toBe(99_999_000_000n);
  });
});

describe('synthetic lifecycle boundaries', () => {
  it('q = 0 is prelaunch with zero curve cash', () => {
    const state = parseNativeMarket(syntheticItem(49, launchFields(S0, 0n)));
    expect(state.status).toBe('prelaunch');
    expect(state.soldUnits).toBe(0n);
    expect(state.curveCashMicro).toBe(0n);
    expect(state.graduationProgressBps).toBe(0n);
  });

  it('exact graduation: pool at initial reserves is graduating, not dex', () => {
    const gradTokens = (S0 / 5n) * 2n;
    const gradNoid = S0 / 250n;
    const fields = [
      ...digest2(9n),
      pack(gradNoid, gradTokens),
      pack(S0 / 25n, S0 / 25n),
      0n,
      0n,
      pack(3n, 0n),
      1n << 88n, // base_is_noid
      0n,
    ];
    const state = parseNativeMarket(syntheticItem(33, fields));
    expect(state.status).toBe('graduating');
    expect(state.graduationProgressBps).toBe(10_000n);
    expect(state.dex?.lockedShares).toBe(S0 / 25n);
  });

  it('tampered curve cash is rejected, never displayed as backing', () => {
    expect(() =>
      parseNativeMarket(syntheticItem(49, launchFields(S0 - 30_000_000_000n, 123n))),
    ).toThrow(FinanceParseError);
  });

  it('bad magic opening is rejected', () => {
    expect(() => decodeNativeOpening('00'.repeat(20))).toThrow(FinanceParseError);
    expect(() => decodePoolState(buildOpening(49, launchFields(S0, 0n)))).toThrow(FinanceParseError);
  });
});

describe('fetchTokenFinance', () => {
  it('reads through a client-shaped object and applies protocol min backing', async () => {
    const { assetId, details } = fixtures['curve'] as (typeof fixtures)[string];
    const fake = {
      getNativeMarket: async () => details,
      getNativeProtocol: async () => ({
        minimum_backing_micronoid_per_whole_token: '1000',
      }),
    } as unknown as Parano1dClient;
    const state = await fetchTokenFinance(fake, assetId);
    expect(state.status).toBe('curve');
    expect(state.minimumBackingPerWholeTokenMicro).toBe(1_000n);
  });
});
