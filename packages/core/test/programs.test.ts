import { describe, expect, it } from 'vitest';

import { analyzeProgram } from '../src/abi3/analyzer.js';
import {
  ProgramBuildError,
  buildCliffStepped,
  buildTrancheVesting,
  toRpcCustomDefinition,
  trancheVestingCustomDefinition,
  type CliffSteppedParams,
  type TrancheVestingParams,
} from '../src/abi3/programs.js';
import { PREDICATE_BEFORE_DEADLINE } from '../src/abi3/instructions.js';

const BEN = 'o1beneficiary';
const REC = 'o1recovery';

const trancheParams: TrancheVestingParams = {
  beneficiary: BEN,
  firstUnlockHeight: 500_000n,
  periodBlocks: 2_880n,
  trancheMicronoid: 1_000_000n,
  matureAt: 700_000n,
  maxFeeMicronoid: 100_000n,
};

const cliffParams: CliffSteppedParams = {
  beneficiary: BEN,
  recoveryAuthority: REC,
  recoveryRecipient: REC,
  cliffHeight: 500_000n,
  periodBlocks: 2_880n,
  stepMicronoid: 1_000_000n,
  totalVestingMicronoid: 10_000_000n,
  perCallCapMicronoid: 1_000_000n,
  claimWindowBlocks: 1_000n,
  // final unlock = 500000 + 9*2880 = 525920; recovery >= +100
  recoveryStartHeight: 530_000n,
  maxFeeMicronoid: 100_000n,
};

function throwsBuildCode(fn: () => unknown, code: string) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(ProgramBuildError);
    expect((err as ProgramBuildError).code).toBe(code);
    return;
  }
  throw new Error(`expected ProgramBuildError ${code}`);
}

describe('STANDARD_TEMPLATE tranche_vesting adapter', () => {
  it('builds the exact RPC definition', () => {
    const built = buildTrancheVesting(trancheParams);
    expect(built.mode).toBe('STANDARD_TEMPLATE');
    expect(built.definition).toEqual({
      kind: 'tranche_vesting',
      beneficiary: BEN,
      first_unlock_height: 500_000,
      period_blocks: 2_880,
      tranche_micronoid: 1_000_000,
      mature_at: 700_000,
      max_fee_micronoid: 100_000,
    });
  });

  it('compiled program is the exact 4-instruction template', () => {
    const built = buildTrancheVesting(trancheParams);
    expect(built.program).toHaveLength(4);
    expect(built.program.map((i) => i.opcode)).toEqual([
      'assert_less_or_equal',
      'assert_equal',
      'add',
      'add',
    ]);
    expect(built.program[1]?.immediate).toBe(1_000_000n);
    expect(built.program[3]?.immediate).toBe(2_880n);
    for (const ins of built.program) {
      expect(ins.predicate).toEqual(PREDICATE_BEFORE_DEADLINE);
    }
  });

  it('custom equivalent mirrors template policy (deadline=mature, modes, reserves)', () => {
    const def = trancheVestingCustomDefinition(trancheParams);
    expect(def.state).toEqual([0n, 500_000n]);
    expect(def.deadlineHeight).toBe(700_000n);
    expect(def.claimAuthority).toBe(BEN);
    expect(def.recoveryAuthority).toBe(BEN);
    expect(def.maxPayoutMicronoid).toBe(1_000_000n);
    expect(def.minRetainedMicronoid).toBe(100_000n);
    expect([def.claimCanContinue, def.claimCanClose, def.recoveryCanContinue, def.recoveryCanClose]).toEqual([
      true,
      false,
      false,
      true,
    ]);
    const report = analyzeProgram(def, {
      schedule: { finalUnlockHeight: 699_000n },
    });
    expect(report.ok).toBe(true);
  });

  it('rejects zero period / zero tranche / start >= mature', () => {
    throwsBuildCode(() => buildTrancheVesting({ ...trancheParams, periodBlocks: 0n }), 'INVALID_SCHEDULE');
    throwsBuildCode(() => buildTrancheVesting({ ...trancheParams, trancheMicronoid: 0n }), 'INVALID_SCHEDULE');
    throwsBuildCode(() => buildTrancheVesting({ ...trancheParams, matureAt: 500_000n }), 'INVALID_SCHEDULE');
  });
});

describe('CUSTOM_ABI3 cliff+stepped+capped+recovery-window program', () => {
  it('derives step count and final unlock, labels mode', () => {
    const built = buildCliffStepped(cliffParams);
    expect(built.mode).toBe('CUSTOM_ABI3');
    expect(built.derived.stepCount).toBe(10n);
    expect(built.derived.finalUnlockHeight).toBe(525_920n);
    expect(built.definition.deadlineHeight).toBe(530_000n);
    expect(built.definition.state).toEqual([0n, 500_000n]);
  });

  it('program is exactly the designed 9 instructions', () => {
    const built = buildCliffStepped(cliffParams);
    expect(built.program.map((i) => `${i.opcode}:${i.destination}`)).toEqual([
      'assert_less_or_equal:state0',
      'add:scratch0',
      'assert_less_or_equal:state0',
      'assert_less_or_equal:state0',
      'assert_equal:state0',
      'add:scratch1',
      'assert_less_or_equal:state0',
      'add:state0',
      'add:state1',
    ]);
    expect(built.program[3]?.immediate).toBe(1_000_000n); // per-call cap assert
    expect(built.program[4]?.immediate).toBe(1_000_000n); // step assert
    expect(built.program[6]?.immediate).toBe(10_000_000n); // total ceiling
    for (const ins of built.program) {
      expect(ins.predicate).toEqual(PREDICATE_BEFORE_DEADLINE);
    }
  });

  it('policy separates beneficiary claim from recovery close; beneficiary cannot close', () => {
    const def = buildCliffStepped(cliffParams).definition;
    expect(def.claimAuthority).toBe(BEN);
    expect(def.recoveryAuthority).toBe(REC);
    expect(def.recoveryRecipient).toBe(REC);
    expect([def.claimCanContinue, def.claimCanClose, def.recoveryCanContinue, def.recoveryCanClose]).toEqual([
      true,
      false,
      false,
      true,
    ]);
    expect(def.unrestrictedPayoutRecipient).toBe(false);
    expect(def.maxPayoutMicronoid).toBe(1_000_000n);
    expect(def.minRetainedMicronoid).toBe(100_000n);
  });

  it('passes the static analyzer with schedule facts, no errors or warnings', () => {
    const built = buildCliffStepped(cliffParams);
    const report = analyzeProgram(built.definition, { schedule: built.derived.schedule });
    expect(report.issues).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it('RPC conversion carries decimal-string immediates and numeric policy fields', () => {
    const built = buildCliffStepped(cliffParams);
    const rpc = toRpcCustomDefinition(built.definition);
    expect(rpc.kind).toBe('custom_program');
    if (rpc.kind !== 'custom_program') throw new Error('unreachable');
    expect(rpc.definition.state).toEqual(['0', '500000']);
    expect(rpc.definition.program).toHaveLength(9);
    expect(rpc.definition.program[4]?.immediate).toBe('1000000');
    expect(rpc.definition.deadline_height).toBe(530_000);
    expect(rpc.definition.max_payout_micronoid).toBe(1_000_000);
  });

  it('builder rejections: non-divisor total, cap below step, early recovery, zero period', () => {
    throwsBuildCode(
      () => buildCliffStepped({ ...cliffParams, totalVestingMicronoid: 10_000_001n }),
      'STEP_NOT_DIVISOR',
    );
    throwsBuildCode(
      () => buildCliffStepped({ ...cliffParams, perCallCapMicronoid: 999_999n }),
      'CAP_BELOW_STEP',
    );
    throwsBuildCode(
      () => buildCliffStepped({ ...cliffParams, recoveryStartHeight: 525_950n }),
      'RECOVERY_WINDOW_TOO_EARLY',
    );
    throwsBuildCode(
      () => buildCliffStepped({ ...cliffParams, periodBlocks: 0n }),
      'INVALID_SCHEDULE',
    );
  });

  it('final unlock + claimWindowBlocks overflow is rejected (hardening)', () => {
    throwsBuildCode(
      () =>
        buildCliffStepped({
          ...cliffParams,
          cliffHeight: 2n ** 64n - 1_000n,
          totalVestingMicronoid: 1_000_000n,
          claimWindowBlocks: 2_000n,
          recoveryStartHeight: 2n ** 64n - 500n,
        }),
      'HEIGHT_OVERFLOW',
    );
  });

  it('recovery exactly at final unlock + MIN_CLAIM_WINDOW is accepted', () => {
    const built = buildCliffStepped({ ...cliffParams, recoveryStartHeight: 525_920n + 100n });
    expect(built.definition.deadlineHeight).toBe(526_020n);
  });
});
