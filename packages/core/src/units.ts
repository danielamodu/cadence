/**
 * Exact microNOID / u64 arithmetic.
 *
 * Parano1d amounts are integer μNOID (1 NOID = 1,000,000 μNOID) and heights,
 * counters and slot ids are u64. Everything here is `bigint` — never JS
 * `Number`, which silently rounds above 2^53 (docs/RPC_REFERENCE.md SS1, SS6).
 */

export const MICRO_PER_NOID = 1_000_000n;
export const U64_MAX = 18_446_744_073_709_551_615n;
export const U64_ZERO = 0n;

/** Fee components (consensus minimums, docs/RPC_REFERENCE.md SS6). */
export const FEE_BASE_MICRONOID = 5_000n;
export const FEE_PER_INPUT_MICRONOID = 100n;
export const FEE_PER_OUTPUT_MICRONOID = 700n;
export const FEE_STATE_GROWTH_PER_NET_NEW_SLOT_MICRONOID = 2_500n;

export type UnitsErrorCode =
  | 'NEGATIVE'
  | 'OVERFLOW'
  | 'UNDERFLOW'
  | 'DIVIDE_BY_ZERO'
  | 'INVALID_FORMAT'
  | 'FRACTION_TOO_PRECISE'
  | 'ZERO_AMOUNT'
  | 'FEE_ABOVE_CEILING'
  | 'RETAINED_BELOW_MINIMUM';

export class UnitsError extends Error {
  readonly code: UnitsErrorCode;

  constructor(code: UnitsErrorCode, message: string) {
    super(message);
    this.name = 'UnitsError';
    this.code = code;
  }
}

function fail(code: UnitsErrorCode, message: string): never {
  throw new UnitsError(code, message);
}

/** Assert a value is a u64 (`0n`..=`U64_MAX`). Returns it unchanged. */
export function assertU64(value: bigint, field = 'value'): bigint {
  if (value < 0n) fail('NEGATIVE', `${field} must be >= 0, got ${value}`);
  if (value > U64_MAX) fail('OVERFLOW', `${field} exceeds u64 max: ${value}`);
  return value;
}

export function isU64(value: bigint): boolean {
  return value >= 0n && value <= U64_MAX;
}

/** Assert a live amount can persist as a State output: every live output is positive. */
export function assertPositiveAmount(value: bigint, field = 'amount_micronoid'): bigint {
  assertU64(value, field);
  if (value === 0n) {
    fail('ZERO_AMOUNT', `${field} must be > 0 (zero-value outputs cannot persist)`);
  }
  return value;
}

/**
 * Parse a canonical decimal u64 string (the on-wire form for counters,
 * immediates and string-encoded ids): digits only, no sign, no leading
 * zeroes except `"0"` itself, value <= u64 max.
 */
export function parseDecimalU64String(text: string, field = 'value'): bigint {
  if (
    text.length === 0 ||
    (text.length > 1 && text.startsWith('0')) ||
    !/^[0-9]+$/.test(text)
  ) {
    fail('INVALID_FORMAT', `${field} must be a canonical decimal u64 string, got ${JSON.stringify(text)}`);
  }
  const value = BigInt(text);
  if (value > U64_MAX) fail('OVERFLOW', `${field} exceeds u64 max: ${text}`);
  return value;
}

const NOID_PATTERN = /^([0-9]+)(?:\.([0-9]+))?$/;

/**
 * Parse a decimal NOID string (max 6 fractional digits) into μNOID.
 * Rejects floats-as-numbers, exponents, signs, and >6dp precision loss
 * instead of silently rounding money.
 */
export function parseNoidToMicro(text: string, field = 'amount_noid'): bigint {
  const match = NOID_PATTERN.exec(text.trim());
  if (!match) {
    fail('INVALID_FORMAT', `${field} must be a decimal NOID string, got ${JSON.stringify(text)}`);
  }
  const whole = match[1] as string;
  const frac = match[2] ?? '';
  if (frac.length > 6) {
    fail('FRACTION_TOO_PRECISE', `${field} has more than 6 decimal places: ${JSON.stringify(text)}`);
  }
  const micro = BigInt(whole) * MICRO_PER_NOID + BigInt(frac.padEnd(6, '0') || '0');
  if (micro > U64_MAX) fail('OVERFLOW', `${field} exceeds u64 max μNOID: ${JSON.stringify(text)}`);
  return micro;
}

/** Render μNOID as a minimal decimal NOID string (trailing zeros trimmed). */
export function formatMicroToNoid(micro: bigint, field = 'amount_micronoid'): string {
  assertU64(micro, field);
  const whole = micro / MICRO_PER_NOID;
  const frac = (micro % MICRO_PER_NOID).toString().padStart(6, '0').replace(/0+$/, '');
  return frac.length > 0 ? `${whole}.${frac}` : `${whole}`;
}

/** Canonical decimal u64 string (inverse of {@link parseDecimalU64String}). */
export function formatDecimalU64String(value: bigint, field = 'value'): string {
  return assertU64(value, field).toString();
}

export function checkedAdd(a: bigint, b: bigint, field = 'add'): bigint {
  assertU64(a, `${field} left`);
  assertU64(b, `${field} right`);
  const result = a + b;
  if (result > U64_MAX) fail('OVERFLOW', `${field} overflow: ${a} + ${b} exceeds u64 max`);
  return result;
}

export function checkedSub(a: bigint, b: bigint, field = 'subtract'): bigint {
  assertU64(a, `${field} left`);
  assertU64(b, `${field} right`);
  const result = a - b;
  if (result < 0n) fail('UNDERFLOW', `${field} underflow: ${a} - ${b} is negative`);
  return result;
}

export function checkedMul(a: bigint, b: bigint, field = 'multiply'): bigint {
  assertU64(a, `${field} left`);
  assertU64(b, `${field} right`);
  const result = a * b;
  if (result > U64_MAX) fail('OVERFLOW', `${field} overflow: ${a} * ${b} exceeds u64 max`);
  return result;
}

export function checkedDiv(a: bigint, b: bigint, field = 'divide'): bigint {
  assertU64(a, `${field} dividend`);
  assertU64(b, `${field} divisor`);
  if (b === 0n) fail('DIVIDE_BY_ZERO', `${field}: division by zero`);
  return a / b;
}

/**
 * `(a * b) / denominator` floored, with the *result* required to fit u64.
 * The intermediate product is exact bigint (mirrors the protocol's wider
 * intermediate arithmetic); only the stored result must fit u64.
 */
export function mulDivFloor(a: bigint, b: bigint, denominator: bigint, field = 'mulDivFloor'): bigint {
  assertU64(a, `${field} left`);
  assertU64(b, `${field} right`);
  assertU64(denominator, `${field} denominator`);
  if (denominator === 0n) fail('DIVIDE_BY_ZERO', `${field}: division by zero`);
  const result = (a * b) / denominator;
  if (result > U64_MAX) fail('OVERFLOW', `${field} result exceeds u64 max`);
  return result;
}

/** Ceiling variant of {@link mulDivFloor} (e.g. curve cash `C(q)` rounds up). */
export function mulDivCeil(a: bigint, b: bigint, denominator: bigint, field = 'mulDivCeil'): bigint {
  assertU64(a, `${field} left`);
  assertU64(b, `${field} right`);
  assertU64(denominator, `${field} denominator`);
  if (denominator === 0n) fail('DIVIDE_BY_ZERO', `${field}: division by zero`);
  const numerator = a * b;
  const result = (numerator + denominator - 1n) / denominator;
  if (result > U64_MAX) fail('OVERFLOW', `${field} result exceeds u64 max`);
  return result;
}

/** Occupancy-pressure multiplier for the State-growth fee component. */
export function stateGrowthMultiplier(occupancyPercent: number): bigint {
  if (!Number.isFinite(occupancyPercent) || occupancyPercent < 0 || occupancyPercent > 100) {
    fail('INVALID_FORMAT', `occupancyPercent must be 0..100, got ${occupancyPercent}`);
  }
  if (occupancyPercent < 50) return 1n;
  if (occupancyPercent < 75) return 2n;
  if (occupancyPercent < 90) return 4n;
  return 8n;
}

export interface MinFeeEstimateInput {
  inputs: number;
  outputs: number;
  /** New live slots created minus slots freed by this transaction. */
  netNewSlots: number;
  /** Parent-State occupancy percent (0..100) at the candidate height. */
  occupancyPercent: number;
}

/**
 * Consensus minimum fee in μNOID (before any local relay floor / voluntary tip):
 * base + inputs + outputs + state-growth x pressure. This is the formula the
 * node's `estimateFeeDetailed` reports; relay floor is node-local policy.
 */
export function estimateMinFeeMicro(input: MinFeeEstimateInput): bigint {
  const { inputs, outputs, netNewSlots, occupancyPercent } = input;
  for (const [name, v] of [
    ['inputs', inputs],
    ['outputs', outputs],
    ['netNewSlots', netNewSlots],
  ] as const) {
    if (!Number.isInteger(v) || v < 0) {
      fail('INVALID_FORMAT', `${name} must be a non-negative integer, got ${v}`);
    }
  }
  const growth =
    BigInt(netNewSlots) *
    FEE_STATE_GROWTH_PER_NET_NEW_SLOT_MICRONOID *
    stateGrowthMultiplier(occupancyPercent);
  const total =
    FEE_BASE_MICRONOID +
    BigInt(inputs) * FEE_PER_INPUT_MICRONOID +
    BigInt(outputs) * FEE_PER_OUTPUT_MICRONOID +
    growth;
  return assertU64(total, 'fee_micronoid');
}

/** Fee paid by a contract call must fit the policy's per-call ceiling. */
export function assertFeeWithinCeiling(
  feeMicro: bigint,
  maxFeeMicro: bigint,
): bigint {
  assertU64(feeMicro, 'fee_micronoid');
  assertU64(maxFeeMicro, 'max_fee_micronoid');
  if (feeMicro > maxFeeMicro) {
    fail(
      'FEE_ABOVE_CEILING',
      `fee ${feeMicro} exceeds policy ceiling ${maxFeeMicro}`,
    );
  }
  return feeMicro;
}

/** Continuing calls must preserve at least the policy reserve. */
export function assertRetainedAtLeast(
  retainedMicro: bigint,
  minRetainedMicro: bigint,
): bigint {
  assertU64(retainedMicro, 'retained_micronoid');
  assertU64(minRetainedMicro, 'min_retained_micronoid');
  if (retainedMicro < minRetainedMicro) {
    fail(
      'RETAINED_BELOW_MINIMUM',
      `retained ${retainedMicro} below minimum retained ${minRetainedMicro}`,
    );
  }
  return retainedMicro;
}

/**
 * Reserve a tranche/closing program must keep so the terminal closing call
 * can always pay its capped fee (templates set `min_retained = max_fee`).
 */
export function requiredFeeReserveMicro(maxFeeMicro: bigint): bigint {
  return assertU64(maxFeeMicro, 'max_fee_micronoid');
}

/** True when a balance can fund `amount + fee` without underflowing. */
export function canAfford(balanceMicro: bigint, amountMicro: bigint, feeMicro: bigint): boolean {
  assertU64(balanceMicro, 'balance_micronoid');
  assertU64(amountMicro, 'amount_micronoid');
  assertU64(feeMicro, 'fee_micronoid');
  return amountMicro + feeMicro <= balanceMicro;
}

/** Checked block-height addition (`next_due = last_due + period` style math). */
export function checkedHeightAdd(height: bigint, delta: bigint, field = 'height'): bigint {
  return checkedAdd(height, delta, field);
}
