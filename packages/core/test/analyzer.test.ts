import { describe, expect, it } from 'vitest';

import {
  analyzeProgram,
  type AnalysisIssue,
} from '../src/abi3/analyzer.js';
import {
  CANONICAL_KEEP,
  PREDICATE_ALWAYS,
  PREDICATE_BEFORE_DEADLINE,
  decodeDescriptor,
  encodeDescriptor,
  padProgram,
  type CustomProgramDefinition,
  type Instruction,
} from '../src/abi3/instructions.js';
import { U64_MAX } from '../src/units.js';

const BEN = 'o1beneficiary';
const REC = 'o1recovery';

function trancheLikeProgram(): Instruction[] {
  return [
    { opcode: 'assert_less_or_equal', destination: 'state0', left: 'state1', right: 'height', predicate: PREDICATE_BEFORE_DEADLINE, immediate: 0n },
    { opcode: 'assert_equal', destination: 'state0', left: 'payout', right: 'immediate', predicate: PREDICATE_BEFORE_DEADLINE, immediate: 1_000_000n },
    { opcode: 'add', destination: 'state0', left: 'state0', right: 'payout', predicate: PREDICATE_BEFORE_DEADLINE, immediate: 0n },
    { opcode: 'add', destination: 'state1', left: 'state1', right: 'immediate', predicate: PREDICATE_BEFORE_DEADLINE, immediate: 1_000n },
  ];
}

function validDef(overrides: Partial<CustomProgramDefinition> = {}): CustomProgramDefinition {
  return {
    state: [0n, 500_000n],
    program: trancheLikeProgram(),
    claimAuthority: BEN,
    recoveryAuthority: BEN,
    claimRecipient: BEN,
    recoveryRecipient: BEN,
    deadlineHeight: 700_000n,
    maxFeeMicronoid: 1_000_000n,
    maxPayoutMicronoid: 1_000_000n,
    minRetainedMicronoid: 1_000_000n,
    claimCanContinue: true,
    claimCanClose: false,
    recoveryCanContinue: false,
    recoveryCanClose: true,
    unrestrictedPayoutRecipient: false,
    ...overrides,
  };
}

function codes(report: { issues: AnalysisIssue[] }): string[] {
  return report.issues.map((i) => i.code);
}

describe('valid programs', () => {
  it('tranche-shaped program passes with no errors and pads to 16', () => {
    const report = analyzeProgram(validDef(), {
      schedule: { finalUnlockHeight: 600_000n, maxSteps: 200n, stepAmountMicronoid: 1_000_000n, totalAmountMicronoid: 200_000_000n },
    });
    expect(report.ok).toBe(true);
    expect(report.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(report.paddedProgram).toHaveLength(16);
    expect(report.paddedProgram[15]).toEqual(CANONICAL_KEEP);
  });
});

describe('structural errors', () => {
  it('>16 instructions', () => {
    const program = [...trancheLikeProgram(), ...Array<Instruction>(13).fill(CANONICAL_KEEP)];
    const report = analyzeProgram(validDef({ program }));
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain('TOO_MANY_INSTRUCTIONS');
  });

  it('immediate and state overflow', () => {
    const program = trancheLikeProgram();
    (program[1] as Instruction).immediate = U64_MAX + 1n;
    expect(codes(analyzeProgram(validDef({ program })))).toContain('IMMEDIATE_OVERFLOW');
    expect(codes(analyzeProgram(validDef({ state: [U64_MAX + 1n, 0n] })))).toContain('STATE_OVERFLOW');
  });

  it('deadline zero and empty addresses', () => {
    expect(codes(analyzeProgram(validDef({ deadlineHeight: 0n })))).toContain('INVALID_DEADLINE');
    expect(codes(analyzeProgram(validDef({ claimAuthority: '' })))).toContain('EMPTY_ADDRESS');
  });

  it('unknown enum values from untyped callers', () => {
    const bad = trancheLikeProgram();
    (bad[0] as Instruction).opcode = 'multiply' as never;
    (bad[1] as Instruction).left = 'moon' as never;
    const report = analyzeProgram(validDef({ program: bad }));
    expect(codes(report)).toContain('INVALID_OPCODE');
    expect(codes(report)).toContain('INVALID_OPERAND');
    expect(report.ok).toBe(false);
  });
});

describe('branch reachability', () => {
  it('no modes at all is unreachable with no closing path', () => {
    const report = analyzeProgram(
      validDef({ claimCanContinue: false, claimCanClose: false, recoveryCanContinue: false, recoveryCanClose: false }),
    );
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain('UNREACHABLE_PROGRAM');
    expect(codes(report)).toContain('NO_CLOSING_PATH');
  });

  it('dead claim / recovery branches warn', () => {
    const claimDead = analyzeProgram(validDef({ claimCanContinue: false }));
    expect(codes(claimDead)).toContain('CLAIM_BRANCH_DEAD');
    expect(claimDead.ok).toBe(true);
    const recDead = analyzeProgram(validDef({ recoveryCanClose: false }));
    expect(codes(recDead)).toContain('RECOVERY_BRANCH_DEAD');
    expect(codes(recDead)).toContain('NO_CLOSING_PATH');
    expect(recDead.ok).toBe(false);
  });
});

describe('fee reserve (terminal dust guard)', () => {
  it('min_retained below max_fee strands successors', () => {
    const report = analyzeProgram(validDef({ minRetainedMicronoid: 999_999n }));
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain('FEE_RESERVE_TOO_LOW');
  });

  it('templates with no continuing call are exempt', () => {
    const report = analyzeProgram(
      validDef({ claimCanContinue: false, claimCanClose: true, minRetainedMicronoid: 0n }),
    );
    expect(codes(report)).not.toContain('FEE_RESERVE_TOO_LOW');
  });
});

describe('schedule math', () => {
  it('intermediate multiplication overflow', () => {
    const report = analyzeProgram(validDef(), {
      schedule: { maxSteps: 2n ** 32n, stepAmountMicronoid: 2n ** 32n },
    });
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain('INTERMEDIATE_OVERFLOW');
  });

  it('steps * step != total', () => {
    const report = analyzeProgram(validDef(), {
      schedule: { maxSteps: 3n, stepAmountMicronoid: 10n, totalAmountMicronoid: 25n },
    });
    expect(codes(report)).toContain('SCHEDULE_TOTAL_MISMATCH');
  });

  it('exact u64 boundary product is fine', () => {
    const report = analyzeProgram(validDef(), {
      schedule: { maxSteps: U64_MAX, stepAmountMicronoid: 1n, totalAmountMicronoid: U64_MAX },
    });
    expect(codes(report)).not.toContain('INTERMEDIATE_OVERFLOW');
  });
});

describe('early recovery override', () => {
  it('deadline at/before final unlock warns', () => {
    const report = analyzeProgram(validDef({ deadlineHeight: 600_000n }), {
      schedule: { finalUnlockHeight: 600_000n },
    });
    expect(codes(report)).toContain('EARLY_RECOVERY_OVERRIDE');
    expect(report.ok).toBe(true); // warning, surfaced not hidden
  });

  it('deadline inside minimum claim window warns; at boundary is clean', () => {
    const inside = analyzeProgram(validDef({ deadlineHeight: 600_050n }), {
      schedule: { finalUnlockHeight: 600_000n },
    });
    expect(codes(inside)).toContain('EARLY_RECOVERY_OVERRIDE');
    const boundary = analyzeProgram(validDef({ deadlineHeight: 600_100n }), {
      schedule: { finalUnlockHeight: 600_000n },
    });
    expect(codes(boundary)).not.toContain('EARLY_RECOVERY_OVERRIDE');
  });

  it('final unlock near u64 max reports height overflow instead of wrapping', () => {
    const report = analyzeProgram(validDef({ deadlineHeight: 10n }), {
      schedule: { finalUnlockHeight: U64_MAX },
    });
    expect(codes(report)).toContain('HEIGHT_OVERFLOW');
  });
});

describe('counter safety', () => {
  it('unguarded state subtract warns', () => {
    const program = trancheLikeProgram();
    program.push({ opcode: 'subtract', destination: 'state0', left: 'state0', right: 'payout', predicate: PREDICATE_ALWAYS, immediate: 0n });
    expect(codes(analyzeProgram(validDef({ program })))).toContain('UNGUARDED_COUNTER_SUBTRACT');
  });

  it('guarded subtract (scratch copy + assert) is clean', () => {
    const program: Instruction[] = [
      { opcode: 'add', destination: 'scratch0', left: 'fee', right: 'payout', predicate: PREDICATE_BEFORE_DEADLINE, immediate: 0n },
      { opcode: 'assert_less_or_equal', destination: 'state0', left: 'scratch0', right: 'state0', predicate: PREDICATE_BEFORE_DEADLINE, immediate: 0n },
      { opcode: 'subtract', destination: 'state0', left: 'state0', right: 'scratch0', predicate: PREDICATE_BEFORE_DEADLINE, immediate: 0n },
    ];
    const report = analyzeProgram(validDef({ program }));
    expect(codes(report)).not.toContain('UNGUARDED_COUNTER_SUBTRACT');
  });

  it('wholesale counter reset warns', () => {
    const program = trancheLikeProgram();
    program.push({ opcode: 'move', destination: 'state0', left: 'immediate', right: 'zero', predicate: PREDICATE_ALWAYS, immediate: 5n });
    expect(codes(analyzeProgram(validDef({ program })))).toContain('COUNTER_RESET');
  });
});

describe('zero-value churn', () => {
  it('assert payout == 0 is an error', () => {
    const program = trancheLikeProgram();
    (program[1] as Instruction).immediate = 0n;
    const report = analyzeProgram(validDef({ program }));
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain('ZERO_VALUE_CHURN');
  });

  it('no payout assertion at all warns', () => {
    const program = trancheLikeProgram().filter((_, i) => i !== 1);
    expect(codes(analyzeProgram(validDef({ program })))).toContain('ZERO_PAYOUT_CHURN_POSSIBLE');
  });

  it('asserted payout above policy cap is unreachable', () => {
    const program = trancheLikeProgram();
    (program[1] as Instruction).immediate = 2_000_000n;
    const report = analyzeProgram(validDef({ program }));
    expect(codes(report)).toContain('PAYOUT_ASSERT_EXCEEDS_CAP');
    expect(report.ok).toBe(false);
  });
});

describe('predicate safety', () => {
  it('always+inverted is dead', () => {
    const program = trancheLikeProgram();
    (program[0] as Instruction).predicate = { source: 'always', inverted: true };
    expect(codes(analyzeProgram(validDef({ program })))).toContain('DEAD_INSTRUCTION');
  });

  it('scratch predicate before write warns unwritten; after add warns nonboolean risk; after less_than clean', () => {
    const unwritten: Instruction[] = [
      { opcode: 'keep', destination: 'state0', left: 'state0', right: 'zero', predicate: { source: 'scratch0', inverted: false }, immediate: 0n },
    ];
    expect(codes(analyzeProgram(validDef({ program: unwritten })))).toContain('UNWRITTEN_SCRATCH_PREDICATE');

    const risky: Instruction[] = [
      { opcode: 'add', destination: 'scratch0', left: 'state0', right: 'one', predicate: PREDICATE_ALWAYS, immediate: 0n },
      { opcode: 'keep', destination: 'state0', left: 'state0', right: 'zero', predicate: { source: 'scratch0', inverted: false }, immediate: 0n },
    ];
    expect(codes(analyzeProgram(validDef({ program: risky })))).toContain('SCRATCH_PREDICATE_NONBOOLEAN_RISK');

    const clean: Instruction[] = [
      { opcode: 'less_than', destination: 'scratch0', left: 'height', right: 'state1', predicate: PREDICATE_ALWAYS, immediate: 0n },
      { opcode: 'keep', destination: 'state0', left: 'state0', right: 'zero', predicate: { source: 'scratch0', inverted: false }, immediate: 0n },
    ];
    const report = analyzeProgram(validDef({ program: clean }));
    expect(codes(report)).not.toContain('SCRATCH_PREDICATE_NONBOOLEAN_RISK');
    expect(codes(report)).not.toContain('UNWRITTEN_SCRATCH_PREDICATE');
  });
});

describe('descriptor encoding', () => {
  it('round-trips every opcode/operand/predicate combination group', () => {
    const ins: Instruction = {
      opcode: 'assert_less_or_equal',
      destination: 'scratch1',
      left: 'payout_owner3',
      right: 'retained_slot',
      predicate: { source: 'has_payout', inverted: true },
      immediate: U64_MAX,
    };
    const decoded = decodeDescriptor(encodeDescriptor(ins));
    expect(decoded.opcode).toBe(ins.opcode);
    expect(decoded.destination).toBe(ins.destination);
    expect(decoded.left).toBe(ins.left);
    expect(decoded.right).toBe(ins.right);
    expect(decoded.predicate).toEqual(ins.predicate);
  });

  it('canonical keep encodes to descriptor 0', () => {
    expect(encodeDescriptor(CANONICAL_KEEP)).toBe(0n);
    expect(padProgram([])).toHaveLength(16);
    expect(() => padProgram(Array<Instruction>(17).fill(CANONICAL_KEEP))).toThrow(/max is 16/);
  });

  it('rejects descriptors with reserved bits set', () => {
    expect(() => decodeDescriptor(1n << 20n)).toThrow(/20 bits/);
  });
});
