import { describe, expect, it } from 'vitest';

import {
  MICRO_PER_NOID,
  U64_MAX,
  UnitsError,
  assertFeeWithinCeiling,
  assertPositiveAmount,
  assertRetainedAtLeast,
  assertU64,
  canAfford,
  checkedAdd,
  checkedDiv,
  checkedHeightAdd,
  checkedMul,
  checkedSub,
  estimateMinFeeMicro,
  formatDecimalU64String,
  formatMicroToNoid,
  mulDivCeil,
  mulDivFloor,
  parseDecimalU64String,
  parseNoidToMicro,
  requiredFeeReserveMicro,
  stateGrowthMultiplier,
} from '../src/units.js';

function throwsCode(fn: () => unknown, code: string) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(UnitsError);
    expect((err as UnitsError).code).toBe(code);
    return;
  }
  throw new Error(`expected UnitsError ${code}, but nothing was thrown`);
}

describe('constants', () => {
  it('micro per NOID and u64 max', () => {
    expect(MICRO_PER_NOID).toBe(1_000_000n);
    expect(U64_MAX).toBe(2n ** 64n - 1n);
  });
});

describe('parseNoidToMicro', () => {
  it('parses whole and fractional NOID exactly', () => {
    expect(parseNoidToMicro('0')).toBe(0n);
    expect(parseNoidToMicro('1')).toBe(1_000_000n);
    expect(parseNoidToMicro('1.5')).toBe(1_500_000n);
    expect(parseNoidToMicro('0.000001')).toBe(1n);
    expect(parseNoidToMicro('10.5')).toBe(10_500_000n);
  });

  it('accepts the exact u64-max μNOID amount and rejects one μNOID more', () => {
    expect(parseNoidToMicro('18446744073709.551615')).toBe(U64_MAX);
    throwsCode(() => parseNoidToMicro('18446744073709.551616'), 'OVERFLOW');
  });

  it('rejects >6dp instead of rounding money', () => {
    throwsCode(() => parseNoidToMicro('0.0000001'), 'FRACTION_TOO_PRECISE');
    throwsCode(() => parseNoidToMicro('1.1234567'), 'FRACTION_TOO_PRECISE');
  });

  it('rejects malformed input', () => {
    for (const bad of ['', '-1', '+1', '1e2', '1.', '.5', '1.2.3', 'abc', '1,000']) {
      throwsCode(() => parseNoidToMicro(bad), 'INVALID_FORMAT');
    }
  });
});

describe('formatMicroToNoid', () => {
  it('renders minimal exact decimals', () => {
    expect(formatMicroToNoid(0n)).toBe('0');
    expect(formatMicroToNoid(1n)).toBe('0.000001');
    expect(formatMicroToNoid(1_500_000n)).toBe('1.5');
    expect(formatMicroToNoid(10_500_000n)).toBe('10.5');
    expect(formatMicroToNoid(U64_MAX)).toBe('18446744073709.551615');
  });

  it('round-trips with parseNoidToMicro', () => {
    for (const micro of [0n, 1n, 999_999n, 1_000_000n, 123_456_789n, U64_MAX]) {
      expect(parseNoidToMicro(formatMicroToNoid(micro))).toBe(micro);
    }
  });

  it('rejects negative and overflow values', () => {
    throwsCode(() => formatMicroToNoid(-1n), 'NEGATIVE');
    throwsCode(() => formatMicroToNoid(U64_MAX + 1n), 'OVERFLOW');
  });
});

describe('parseDecimalU64String', () => {
  it('parses canonical strings incl. browser-unsafe magnitudes', () => {
    expect(parseDecimalU64String('0')).toBe(0n);
    expect(parseDecimalU64String('9007199254740993')).toBe(9_007_199_254_740_993n);
    expect(parseDecimalU64String('18446744073709551615')).toBe(U64_MAX);
  });

  it('rejects non-canonical forms', () => {
    for (const bad of ['', '00', '01', '+1', '-1', ' 1', '1.0', '1e2']) {
      throwsCode(() => parseDecimalU64String(bad), 'INVALID_FORMAT');
    }
    throwsCode(() => parseDecimalU64String('18446744073709551616'), 'OVERFLOW');
  });

  it('formatDecimalU64String is its inverse', () => {
    for (const v of [0n, 1n, U64_MAX]) {
      expect(parseDecimalU64String(formatDecimalU64String(v))).toBe(v);
    }
    throwsCode(() => formatDecimalU64String(-1n), 'NEGATIVE');
  });
});

describe('checked arithmetic', () => {
  it('add/sub/mul/div happy paths', () => {
    expect(checkedAdd(2n, 3n)).toBe(5n);
    expect(checkedSub(5n, 3n)).toBe(2n);
    expect(checkedMul(6n, 7n)).toBe(42n);
    expect(checkedDiv(7n, 2n)).toBe(3n);
    expect(checkedAdd(U64_MAX, 0n)).toBe(U64_MAX);
  });

  it('overflow and underflow are typed errors, never wrap', () => {
    throwsCode(() => checkedAdd(U64_MAX, 1n), 'OVERFLOW');
    throwsCode(() => checkedMul(U64_MAX, 2n), 'OVERFLOW');
    throwsCode(() => checkedMul(2n ** 32n, 2n ** 32n), 'OVERFLOW');
    throwsCode(() => checkedSub(0n, 1n), 'UNDERFLOW');
    throwsCode(() => checkedSub(3n, 5n), 'UNDERFLOW');
  });

  it('division by zero', () => {
    throwsCode(() => checkedDiv(1n, 0n), 'DIVIDE_BY_ZERO');
  });

  it('rejects out-of-range operands', () => {
    throwsCode(() => checkedAdd(-1n, 1n), 'NEGATIVE');
    throwsCode(() => assertU64(U64_MAX + 1n), 'OVERFLOW');
  });

  it('mulDiv floor/ceil with wide intermediate', () => {
    expect(mulDivFloor(10n, 3n, 4n)).toBe(7n);
    expect(mulDivCeil(10n, 3n, 4n)).toBe(8n);
    // intermediate product exceeds u64 but result fits — allowed
    expect(mulDivFloor(U64_MAX, U64_MAX, U64_MAX)).toBe(U64_MAX);
    throwsCode(() => mulDivFloor(1n, 1n, 0n), 'DIVIDE_BY_ZERO');
    throwsCode(() => mulDivCeil(U64_MAX, 2n, 1n), 'OVERFLOW');
  });
});

describe('guards', () => {
  it('positive amounts only (zero-value outputs cannot persist)', () => {
    expect(assertPositiveAmount(1n)).toBe(1n);
    throwsCode(() => assertPositiveAmount(0n), 'ZERO_AMOUNT');
    throwsCode(() => assertPositiveAmount(-5n), 'NEGATIVE');
  });

  it('fee ceiling and retained minimum guards', () => {
    expect(assertFeeWithinCeiling(1_000n, 1_000n)).toBe(1_000n);
    throwsCode(() => assertFeeWithinCeiling(1_001n, 1_000n), 'FEE_ABOVE_CEILING');
    expect(assertRetainedAtLeast(5n, 5n)).toBe(5n);
    throwsCode(() => assertRetainedAtLeast(4n, 5n), 'RETAINED_BELOW_MINIMUM');
    expect(requiredFeeReserveMicro(777n)).toBe(777n);
  });

  it('canAfford accounts amount + fee', () => {
    expect(canAfford(10n, 6n, 4n)).toBe(true);
    expect(canAfford(10n, 6n, 5n)).toBe(false);
  });
});

describe('fee estimation', () => {
  it('occupancy multiplier tiers at boundaries', () => {
    expect(stateGrowthMultiplier(0)).toBe(1n);
    expect(stateGrowthMultiplier(49)).toBe(1n);
    expect(stateGrowthMultiplier(50)).toBe(2n);
    expect(stateGrowthMultiplier(74)).toBe(2n);
    expect(stateGrowthMultiplier(75)).toBe(4n);
    expect(stateGrowthMultiplier(89)).toBe(4n);
    expect(stateGrowthMultiplier(90)).toBe(8n);
    expect(stateGrowthMultiplier(100)).toBe(8n);
    throwsCode(() => stateGrowthMultiplier(101), 'INVALID_FORMAT');
  });

  it('matches the node formula: 1 in / 2 out / 1 net-new at low occupancy = 9000', () => {
    // Live-verified against estimateFeeDetailed in T0.3 (base5000+in100+out1400+growth2500).
    expect(
      estimateMinFeeMicro({ inputs: 1, outputs: 2, netNewSlots: 1, occupancyPercent: 0 }),
    ).toBe(9_000n);
  });

  it('consolidation (net-new = 0 or negative-free) pays no growth', () => {
    expect(
      estimateMinFeeMicro({ inputs: 4, outputs: 1, netNewSlots: 0, occupancyPercent: 95 }),
    ).toBe(5_000n + 400n + 700n);
  });

  it('rejects fractional counts', () => {
    throwsCode(
      () => estimateMinFeeMicro({ inputs: 1.5, outputs: 1, netNewSlots: 0, occupancyPercent: 0 }),
      'INVALID_FORMAT',
    );
  });
});

describe('checkedHeightAdd', () => {
  it('advances due heights and catches overflow', () => {
    expect(checkedHeightAdd(1_000n, 2_880n)).toBe(3_880n);
    throwsCode(() => checkedHeightAdd(U64_MAX, 1n), 'OVERFLOW');
  });
});
