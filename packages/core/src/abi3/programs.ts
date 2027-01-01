/**
 * ABI 3 program builders.
 *
 * 1. `STANDARD_TEMPLATE` — exact adapter for Parano1d's native
 *    `tranche_vesting` ("Gradual Unlock") constructor and its 4-instruction
 *    compiled program (from `noid_tx/src/experimental_object/applications.rs`
 *    @ v2.1.0; see docs/RPC_REFERENCE.md SS3.5/D7).
 * 2. `CUSTOM_ABI3` — Cadence's primary custom program:
 *    **Cliff + Stepped Tranche Release with Per-Call Cap & Post-Schedule
 *    Recovery Window** (9 instructions). It expresses what the template
 *    cannot: an explicit cliff, a per-call cap asserted separately from the
 *    step amount, a total-vesting ceiling, a claim-window expiry (missing a
 *    tranche's window freezes all subsequent beneficiary claims — the due
 *    height only advances on a successful claim — until the recovery
 *    authority closes at `recoveryStartHeight`), a beneficiary who can never close,
 *    and a *separate* recovery authority that may close only after a
 *    post-schedule recovery window. All instructions are predicated
 *    `before_deadline`, so the recovery close (at/after deadline) executes
 *    an inert program and settles by policy alone.
 *
 * All amounts/heights are domain `bigint`; conversion to RPC JSON numbers
 * happens only in `toRpc*` helpers with a safe-integer guard.
 */

import { assertU64, checkedAdd, checkedMul } from '../units.js';

function checkedMulStep(a: bigint, b: bigint): bigint {
  return checkedMul(a, b, 'schedule span (steps * period)');
}
import { MIN_CLAIM_WINDOW_BLOCKS, type ScheduleFacts } from './analyzer.js';
import {
  PREDICATE_BEFORE_DEADLINE,
  toRpcStep,
  type CustomProgramDefinition,
  type Instruction,
} from './instructions.js';
import type { ObjectDefinition } from '../rpc/client.js';

export type ProgramMode = 'STANDARD_TEMPLATE' | 'CUSTOM_ABI3';

export type ProgramBuildErrorCode =
  | 'INVALID_SCHEDULE'
  | 'STEP_NOT_DIVISOR'
  | 'CAP_BELOW_STEP'
  | 'RECOVERY_WINDOW_TOO_EARLY'
  | 'HEIGHT_OVERFLOW'
  | 'AMOUNT_UNSAFE_FOR_RPC';

export class ProgramBuildError extends Error {
  readonly code: ProgramBuildErrorCode;

  constructor(code: ProgramBuildErrorCode, message: string) {
    super(message);
    this.name = 'ProgramBuildError';
    this.code = code;
  }
}

function fail(code: ProgramBuildErrorCode, message: string): never {
  throw new ProgramBuildError(code, message);
}

function toRpcU64(value: bigint, field: string): number {
  assertU64(value, field);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    fail('AMOUNT_UNSAFE_FOR_RPC', `${field} ${value} exceeds the safe JSON integer range for RPC number fields`);
  }
  return Number(value);
}

/** Mirror of the template constructors' schedule validation. */
function validateSchedule(start: bigint, period: bigint, deadline: bigint): void {
  if (period === 0n) fail('INVALID_SCHEDULE', 'period_blocks must be > 0');
  if (start >= deadline) fail('INVALID_SCHEDULE', 'schedule start must be before its deadline');
  try {
    checkedAdd(deadline - 1n, period, 'deadline-1 + period');
  } catch {
    fail('HEIGHT_OVERFLOW', '(deadline - 1) + period_blocks overflows u64');
  }
}

// ---------------------------------------------------------------------------
// STANDARD_TEMPLATE: tranche_vesting (Gradual Unlock)
// ---------------------------------------------------------------------------

export interface TrancheVestingParams {
  beneficiary: string;
  firstUnlockHeight: bigint;
  periodBlocks: bigint;
  trancheMicronoid: bigint;
  matureAt: bigint;
  maxFeeMicronoid: bigint;
}

/** The template's exact 4-instruction program (all predicated before_deadline). */
export function trancheVestingProgram(params: TrancheVestingParams): Instruction[] {
  assertU64(params.trancheMicronoid, 'tranche_micronoid');
  assertU64(params.periodBlocks, 'period_blocks');
  const bd = PREDICATE_BEFORE_DEADLINE;
  return [
    { opcode: 'assert_less_or_equal', destination: 'state0', left: 'state1', right: 'height', predicate: bd, immediate: 0n },
    { opcode: 'assert_equal', destination: 'state0', left: 'payout', right: 'immediate', predicate: bd, immediate: params.trancheMicronoid },
    { opcode: 'add', destination: 'state0', left: 'state0', right: 'payout', predicate: bd, immediate: 0n },
    { opcode: 'add', destination: 'state1', left: 'state1', right: 'immediate', predicate: bd, immediate: params.periodBlocks },
  ];
}

/** Domain-form custom definition exactly equivalent to the template construction. */
export function trancheVestingCustomDefinition(params: TrancheVestingParams): CustomProgramDefinition {
  validateSchedule(params.firstUnlockHeight, params.periodBlocks, params.matureAt);
  if (params.trancheMicronoid === 0n) fail('INVALID_SCHEDULE', 'tranche_micronoid must be > 0');
  assertU64(params.maxFeeMicronoid, 'max_fee_micronoid');
  return {
    state: [0n, params.firstUnlockHeight],
    program: trancheVestingProgram(params),
    claimAuthority: params.beneficiary,
    recoveryAuthority: params.beneficiary,
    claimRecipient: params.beneficiary,
    recoveryRecipient: params.beneficiary,
    deadlineHeight: params.matureAt,
    maxFeeMicronoid: params.maxFeeMicronoid,
    maxPayoutMicronoid: params.trancheMicronoid,
    minRetainedMicronoid: params.maxFeeMicronoid,
    claimCanContinue: true,
    claimCanClose: false,
    recoveryCanContinue: false,
    recoveryCanClose: true,
    unrestrictedPayoutRecipient: false,
  };
}

export interface TrancheVestingAdapter {
  mode: 'STANDARD_TEMPLATE';
  /** RPC definition for `paranoid_createObject`. */
  definition: ObjectDefinition;
  /** Domain equivalent (for encoding/analyzer cross-checks). */
  customEquivalent: CustomProgramDefinition;
  program: Instruction[];
}

export function buildTrancheVesting(params: TrancheVestingParams): TrancheVestingAdapter {
  const customEquivalent = trancheVestingCustomDefinition(params);
  return {
    mode: 'STANDARD_TEMPLATE',
    definition: {
      kind: 'tranche_vesting',
      beneficiary: params.beneficiary,
      first_unlock_height: toRpcU64(params.firstUnlockHeight, 'first_unlock_height'),
      period_blocks: toRpcU64(params.periodBlocks, 'period_blocks'),
      tranche_micronoid: toRpcU64(params.trancheMicronoid, 'tranche_micronoid'),
      mature_at: toRpcU64(params.matureAt, 'mature_at'),
      max_fee_micronoid: toRpcU64(params.maxFeeMicronoid, 'max_fee_micronoid'),
    },
    customEquivalent,
    program: customEquivalent.program,
  };
}

// ---------------------------------------------------------------------------
// CUSTOM_ABI3: Cliff + Stepped Tranche with Per-Call Cap & Recovery Window
// ---------------------------------------------------------------------------

export interface CliffSteppedParams {
  beneficiary: string;
  /** Separate authority that may close at/after `recoveryStartHeight`. */
  recoveryAuthority: string;
  recoveryRecipient: string;
  cliffHeight: bigint;
  periodBlocks: bigint;
  stepMicronoid: bigint;
  totalVestingMicronoid: bigint;
  /** Per-call payout ceiling (asserted in-program and mirrored in policy max_payout). */
  perCallCapMicronoid: bigint;
  /**
   * A tranche is claimable only while `height <= due + claimWindowBlocks`.
   * Missing the window is final for the beneficiary: the due height never
   * advances again, so every later claim also fails the window assert and
   * beneficiary claims stay frozen until the recovery authority closes
   * at `recoveryStartHeight` (forfeit-on-miss discipline).
   */
  claimWindowBlocks: bigint;
  /** Recovery deadline: must be >= final unlock + MIN_CLAIM_WINDOW_BLOCKS. */
  recoveryStartHeight: bigint;
  maxFeeMicronoid: bigint;
}

export interface CliffSteppedDerived {
  stepCount: bigint;
  finalUnlockHeight: bigint;
  schedule: Required<ScheduleFacts>;
}

export function deriveCliffStepped(params: CliffSteppedParams): CliffSteppedDerived {
  validateSchedule(params.cliffHeight, params.periodBlocks, params.recoveryStartHeight);
  if (params.stepMicronoid === 0n) fail('INVALID_SCHEDULE', 'step_micronoid must be > 0');
  if (params.totalVestingMicronoid === 0n) fail('INVALID_SCHEDULE', 'total_vesting_micronoid must be > 0');
  assertU64(params.stepMicronoid, 'step_micronoid');
  assertU64(params.totalVestingMicronoid, 'total_vesting_micronoid');
  assertU64(params.perCallCapMicronoid, 'per_call_cap_micronoid');
  assertU64(params.claimWindowBlocks, 'claim_window_blocks');
  assertU64(params.recoveryStartHeight, 'recovery_start_height');
  assertU64(params.maxFeeMicronoid, 'max_fee_micronoid');
  if (params.totalVestingMicronoid % params.stepMicronoid !== 0n) {
    fail('STEP_NOT_DIVISOR', `total ${params.totalVestingMicronoid} is not a multiple of step ${params.stepMicronoid}`);
  }
  if (params.perCallCapMicronoid < params.stepMicronoid) {
    fail('CAP_BELOW_STEP', `per-call cap ${params.perCallCapMicronoid} < step ${params.stepMicronoid}: the step assert could never pass`);
  }
  const stepCount = params.totalVestingMicronoid / params.stepMicronoid;
  let finalUnlockHeight: bigint;
  try {
    // final unlock = cliff + (steps - 1) * period, both checked (the
    // multiplication is exactly the analyzer's intermediate-overflow guard).
    const span = checkedMulStep(stepCount - 1n, params.periodBlocks);
    finalUnlockHeight = checkedAdd(params.cliffHeight, span, 'final unlock height');
  } catch {
    fail('HEIGHT_OVERFLOW', 'final unlock height overflows u64');
  }
  try {
    // The final tranche's claim window must itself fit in u64.
    checkedAdd(finalUnlockHeight, params.claimWindowBlocks, 'final unlock + claim window');
  } catch {
    fail('HEIGHT_OVERFLOW', 'final unlock height + claimWindowBlocks overflows u64');
  }
  let requiredRecovery: bigint;
  try {
    requiredRecovery = checkedAdd(finalUnlockHeight, MIN_CLAIM_WINDOW_BLOCKS, 'final unlock + claim window');
  } catch {
    fail('HEIGHT_OVERFLOW', 'final unlock + minimum claim window overflows u64');
  }
  if (params.recoveryStartHeight < requiredRecovery) {
    fail(
      'RECOVERY_WINDOW_TOO_EARLY',
      `recoveryStart ${params.recoveryStartHeight} < final unlock ${finalUnlockHeight} + ${MIN_CLAIM_WINDOW_BLOCKS} (EARLY_RECOVERY_OVERRIDE guard)`,
    );
  }
  return {
    stepCount,
    finalUnlockHeight,
    schedule: {
      finalUnlockHeight,
      maxSteps: stepCount,
      stepAmountMicronoid: params.stepMicronoid,
      totalAmountMicronoid: params.totalVestingMicronoid,
    },
  };
}

/** The 9-instruction custom program (all predicated before_deadline). */
export function cliffSteppedProgram(params: CliffSteppedParams): Instruction[] {
  const bd = PREDICATE_BEFORE_DEADLINE;
  return [
    // 1: cliff/due reached — nextDue (state1) <= height
    { opcode: 'assert_less_or_equal', destination: 'state0', left: 'state1', right: 'height', predicate: bd, immediate: 0n },
    // 2: scratch0 := state1 + claimWindow (latest claimable height for this tranche)
    { opcode: 'add', destination: 'scratch0', left: 'state1', right: 'immediate', predicate: bd, immediate: params.claimWindowBlocks },
    // 3: claim-window expiry — height <= scratch0. Missing it is permanent for
    //    the beneficiary: due (state1) only advances on a successful claim, so
    //    claims freeze until the recovery close at recoveryStartHeight.
    { opcode: 'assert_less_or_equal', destination: 'state0', left: 'height', right: 'scratch0', predicate: bd, immediate: 0n },
    // 4: explicit per-call cap
    { opcode: 'assert_less_or_equal', destination: 'state0', left: 'payout', right: 'immediate', predicate: bd, immediate: params.perCallCapMicronoid },
    // 5: exactly one step per call
    { opcode: 'assert_equal', destination: 'state0', left: 'payout', right: 'immediate', predicate: bd, immediate: params.stepMicronoid },
    // 6: scratch1 := released + payout (checked arithmetic; overflow rejects)
    { opcode: 'add', destination: 'scratch1', left: 'state0', right: 'payout', predicate: bd, immediate: 0n },
    // 7: total-vesting ceiling — never release more than the schedule total
    { opcode: 'assert_less_or_equal', destination: 'state0', left: 'scratch1', right: 'immediate', predicate: bd, immediate: params.totalVestingMicronoid },
    // 8: state0 := released + payout
    { opcode: 'add', destination: 'state0', left: 'state0', right: 'payout', predicate: bd, immediate: 0n },
    // 9: state1 := nextDue + period (anchored to previous due, like the template)
    { opcode: 'add', destination: 'state1', left: 'state1', right: 'immediate', predicate: bd, immediate: params.periodBlocks },
  ];
}

export interface CliffSteppedBuilt {
  mode: 'CUSTOM_ABI3';
  definition: CustomProgramDefinition;
  program: Instruction[];
  derived: CliffSteppedDerived;
}

export function buildCliffStepped(params: CliffSteppedParams): CliffSteppedBuilt {
  const derived = deriveCliffStepped(params);
  const program = cliffSteppedProgram(params);
  return {
    mode: 'CUSTOM_ABI3',
    definition: {
      state: [0n, params.cliffHeight],
      program,
      claimAuthority: params.beneficiary,
      recoveryAuthority: params.recoveryAuthority,
      claimRecipient: params.beneficiary,
      recoveryRecipient: params.recoveryRecipient,
      deadlineHeight: params.recoveryStartHeight,
      maxFeeMicronoid: params.maxFeeMicronoid,
      // Policy cap mirrors the in-program per-call cap assertion.
      maxPayoutMicronoid: params.perCallCapMicronoid,
      minRetainedMicronoid: params.maxFeeMicronoid,
      claimCanContinue: true,
      claimCanClose: false,
      recoveryCanContinue: false,
      recoveryCanClose: true,
      unrestrictedPayoutRecipient: false,
    },
    program,
    derived,
  };
}

// ---------------------------------------------------------------------------
// RPC conversion for custom definitions
// ---------------------------------------------------------------------------

export function toRpcCustomDefinition(def: CustomProgramDefinition): ObjectDefinition {
  return {
    kind: 'custom_program',
    definition: {
      state: [assertU64(def.state[0], 'state0').toString(), assertU64(def.state[1], 'state1').toString()],
      program: def.program.map(toRpcStep),
      claim_authority: def.claimAuthority,
      recovery_authority: def.recoveryAuthority,
      claim_recipient: def.claimRecipient,
      recovery_recipient: def.recoveryRecipient,
      deadline_height: toRpcU64(def.deadlineHeight, 'deadline_height'),
      max_fee_micronoid: toRpcU64(def.maxFeeMicronoid, 'max_fee_micronoid'),
      max_payout_micronoid: toRpcU64(def.maxPayoutMicronoid, 'max_payout_micronoid'),
      min_retained_micronoid: toRpcU64(def.minRetainedMicronoid, 'min_retained_micronoid'),
      claim_can_continue: def.claimCanContinue,
      claim_can_close: def.claimCanClose,
      recovery_can_continue: def.recoveryCanContinue,
      recovery_can_close: def.recoveryCanClose,
      unrestricted_payout_recipient: def.unrestrictedPayoutRecipient,
    },
  };
}
