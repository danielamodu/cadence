/**
 * Static safety analyzer for custom ABI 3 programs.
 *
 * Consensus rejects failing assertions/overflow at call time; this analyzer
 * catches the dangerous shapes *before funding*: instruction cap, u64 bounds,
 * intermediate multiplication overflow in step schedules, counter-subtract
 * guards, zero-value churn, fee-reserve starvation (a continuing successor
 * that can no longer pay its closing fee), unreachable branches, and the
 * early-recovery rug vector (`deadline` sweeping before the vesting schedule
 * finishes — see docs/RPC_REFERENCE.md SS3.4/SS3.5 and SPEC F2/F4).
 *
 * Findings are structured (`AnalysisIssue[]`); `ok` is false iff any
 * severity-`error` issue exists. Warnings (e.g. EARLY_RECOVERY_OVERRIDE) are
 * surfaced for the builder/trust-page to display, matching SPEC F4 badges.
 */

import {
  U64_MAX,
  UnitsError,
  assertU64,
  checkedAdd,
  checkedMul,
} from '../units.js';
import {
  MAX_INSTRUCTIONS,
  OPERANDS,
  OPCODES,
  PREDICATE_SOURCES,
  REGISTERS,
  padProgram,
  type CustomProgramDefinition,
  type Instruction,
  type PersistentRegister,
} from './instructions.js';

/** Cadence policy: recovery must activate at least this many blocks after the final scheduled unlock. */
export const MIN_CLAIM_WINDOW_BLOCKS = 100n;

export type AnalysisIssueCode =
  | 'TOO_MANY_INSTRUCTIONS'
  | 'INVALID_OPCODE'
  | 'INVALID_REGISTER'
  | 'INVALID_OPERAND'
  | 'INVALID_PREDICATE'
  | 'IMMEDIATE_OVERFLOW'
  | 'STATE_OVERFLOW'
  | 'INVALID_DEADLINE'
  | 'HEIGHT_OVERFLOW'
  | 'EMPTY_ADDRESS'
  | 'UNREACHABLE_PROGRAM'
  | 'NO_CLOSING_PATH'
  | 'INTERMEDIATE_OVERFLOW'
  | 'SCHEDULE_TOTAL_MISMATCH'
  | 'FEE_RESERVE_TOO_LOW'
  | 'PAYOUT_ASSERT_EXCEEDS_CAP'
  | 'ZERO_VALUE_CHURN'
  | 'EARLY_RECOVERY_OVERRIDE'
  | 'CLAIM_BRANCH_DEAD'
  | 'RECOVERY_BRANCH_DEAD'
  | 'DEAD_INSTRUCTION'
  | 'UNWRITTEN_SCRATCH_PREDICATE'
  | 'SCRATCH_PREDICATE_NONBOOLEAN_RISK'
  | 'UNGUARDED_COUNTER_SUBTRACT'
  | 'COUNTER_RESET'
  | 'ZERO_PAYOUT_CHURN_POSSIBLE'
  | 'UNRESTRICTED_PAYOUT_RECIPIENT';

export interface AnalysisIssue {
  severity: 'error' | 'warning';
  code: AnalysisIssueCode;
  message: string;
  instructionIndex?: number;
}

export interface ScheduleFacts {
  /** Height of the last scheduled unlock (for the recovery-window check). */
  finalUnlockHeight?: bigint;
  /** Total number of release steps implied by the schedule. */
  maxSteps?: bigint;
  /** Amount released per step in μNOID. */
  stepAmountMicronoid?: bigint;
  /** Total amount the schedule releases in μNOID (must equal maxSteps * step). */
  totalAmountMicronoid?: bigint;
}

export interface AnalysisReport {
  ok: boolean;
  issues: AnalysisIssue[];
  instructionCount: number;
  /** Program padded to 16 instructions with canonical keeps. */
  paddedProgram: Instruction[];
}

export interface AnalyzeOptions {
  schedule?: ScheduleFacts;
  minClaimWindowBlocks?: bigint;
}

const PERSISTENT: ReadonlySet<string> = new Set(['state0', 'state1']);
const SCRATCH: ReadonlySet<string> = new Set(['scratch0', 'scratch1']);

function issue(
  issues: AnalysisIssue[],
  severity: AnalysisIssue['severity'],
  code: AnalysisIssueCode,
  message: string,
  instructionIndex?: number,
): void {
  issues.push({
    severity,
    code,
    message,
    ...(instructionIndex !== undefined ? { instructionIndex } : {}),
  });
}

/**
 * Guard check for `stateX := stateX - right` at index `j`: an earlier
 * `assert_less_or_equal(right <= stateX)` (directly, or via a scratch copy
 * of `right`) must exist on the program's executed path.
 */
function hasSubtractGuard(program: readonly Instruction[], j: number, target: PersistentRegister, right: string): boolean {
  const subtraction = program[j] as Instruction;
  for (let i = 0; i < j; i++) {
    const ins = program[i] as Instruction;
    if (ins.opcode !== 'assert_less_or_equal') continue;
    if (ins.right !== target) continue;
    if (ins.left === right) return true;
    if (SCRATCH.has(ins.left)) {
      // scratch was copied/derived from the subtrahend operand earlier
      for (let k = 0; k < i; k++) {
        const w = program[k] as Instruction;
        if (w.destination === ins.left && (w.left === right || w.right === right)) return true;
      }
    }
    void subtraction;
  }
  return false;
}

export function analyzeProgram(
  def: CustomProgramDefinition,
  options: AnalyzeOptions = {},
): AnalysisReport {
  const issues: AnalysisIssue[] = [];
  const program = def.program;
  const schedule = options.schedule ?? {};
  const minWindow = options.minClaimWindowBlocks ?? MIN_CLAIM_WINDOW_BLOCKS;

  // --- structure -----------------------------------------------------------
  if (program.length > MAX_INSTRUCTIONS) {
    issue(issues, 'error', 'TOO_MANY_INSTRUCTIONS', `program has ${program.length} instructions, max is ${MAX_INSTRUCTIONS}`);
  }

  for (const [field, value] of [
    ['claimAuthority', def.claimAuthority],
    ['recoveryAuthority', def.recoveryAuthority],
    ['claimRecipient', def.claimRecipient],
    ['recoveryRecipient', def.recoveryRecipient],
  ] as const) {
    if (!value) issue(issues, 'error', 'EMPTY_ADDRESS', `${field} must not be empty`);
  }

  def.state.forEach((value, i) => {
    try {
      assertU64(value, `state[${i}]`);
    } catch {
      issue(issues, 'error', 'STATE_OVERFLOW', `state[${i}] = ${value} is outside u64 range`);
    }
  });

  if (def.deadlineHeight === 0n) {
    issue(issues, 'error', 'INVALID_DEADLINE', 'deadlineHeight is 0 — recovery branch would be active from genesis');
  }
  try {
    assertU64(def.deadlineHeight, 'deadlineHeight');
    assertU64(def.maxFeeMicronoid, 'maxFeeMicronoid');
    assertU64(def.maxPayoutMicronoid, 'maxPayoutMicronoid');
    assertU64(def.minRetainedMicronoid, 'minRetainedMicronoid');
  } catch (err) {
    if (err instanceof UnitsError && err.code === 'OVERFLOW') {
      issue(issues, 'error', 'STATE_OVERFLOW', err.message);
    } else if (err instanceof UnitsError) {
      issue(issues, 'error', 'INVALID_DEADLINE', err.message);
    }
  }

  // --- branch reachability --------------------------------------------------
  const claimAny = def.claimCanContinue || def.claimCanClose;
  const recoveryAny = def.recoveryCanContinue || def.recoveryCanClose;
  if (!claimAny && !recoveryAny) {
    issue(issues, 'error', 'UNREACHABLE_PROGRAM', 'no branch permits any call (all four mode flags are false)');
  }
  if (!claimAny) {
    issue(issues, 'warning', 'CLAIM_BRANCH_DEAD', 'claim branch can neither continue nor close before the deadline');
  }
  if (!recoveryAny) {
    issue(issues, 'warning', 'RECOVERY_BRANCH_DEAD', 'recovery branch can neither continue nor close at/after the deadline — funds lock forever once the deadline passes without a closing path');
  }
  if (!def.claimCanClose && !def.recoveryCanClose) {
    issue(issues, 'error', 'NO_CLOSING_PATH', 'neither branch may close; remaining value can never fully exit');
  }
  if (def.unrestrictedPayoutRecipient) {
    issue(issues, 'warning', 'UNRESTRICTED_PAYOUT_RECIPIENT', 'continuing payouts may choose arbitrary recipients (ANY_PAYOUT_RECIPIENT mode)');
  }

  // --- fee reserve (terminal dust / fee-starvation guard) -------------------
  if ((def.claimCanContinue || def.recoveryCanContinue) && def.minRetainedMicronoid < def.maxFeeMicronoid) {
    issue(
      issues,
      'error',
      'FEE_RESERVE_TOO_LOW',
      `minRetainedMicronoid (${def.minRetainedMicronoid}) < maxFeeMicronoid (${def.maxFeeMicronoid}): a continuing successor could be stranded below its closing fee`,
    );
  }

  // --- schedule facts --------------------------------------------------------
  if (schedule.maxSteps !== undefined && schedule.stepAmountMicronoid !== undefined) {
    try {
      const product = checkedMul(schedule.maxSteps, schedule.stepAmountMicronoid, 'max_steps * step_amount');
      if (schedule.totalAmountMicronoid !== undefined && product !== schedule.totalAmountMicronoid) {
        issue(
          issues,
          'error',
          'SCHEDULE_TOTAL_MISMATCH',
          `maxSteps * stepAmount = ${product} != totalAmount ${schedule.totalAmountMicronoid}`,
        );
      }
    } catch (err) {
      if (err instanceof UnitsError) {
        issue(issues, 'error', 'INTERMEDIATE_OVERFLOW', `intermediate multiplication overflow: max_steps * step_amount exceeds u64 (${err.message})`);
      }
    }
  }
  if (schedule.finalUnlockHeight !== undefined) {
    try {
      const required = checkedAdd(schedule.finalUnlockHeight, minWindow, 'final_unlock + claim window');
      if (def.deadlineHeight < required) {
        const severityMsg =
          def.deadlineHeight <= schedule.finalUnlockHeight
            ? 'deadline is at/before the final unlock — recovery can sweep before vesting finishes'
            : `deadline leaves only ${def.deadlineHeight - schedule.finalUnlockHeight} blocks after the final unlock (< ${minWindow} minimum claim window)`;
        issue(issues, 'warning', 'EARLY_RECOVERY_OVERRIDE', severityMsg);
      }
    } catch (err) {
      if (err instanceof UnitsError) {
        issue(issues, 'error', 'HEIGHT_OVERFLOW', `final_unlock + claim window overflows u64: ${err.message}`);
      }
    }
  }

  // --- per-instruction checks -------------------------------------------------
  let payoutAssertSeen = false;
  const scratchWriters = new Map<string, Instruction>();

  program.forEach((ins, index) => {
    if (!(OPCODES as readonly string[]).includes(ins.opcode)) {
      issue(issues, 'error', 'INVALID_OPCODE', `unknown opcode ${String(ins.opcode)}`, index);
    }
    if (!(REGISTERS as readonly string[]).includes(ins.destination)) {
      issue(issues, 'error', 'INVALID_REGISTER', `unknown destination register ${String(ins.destination)}`, index);
    }
    if (!(OPERANDS as readonly string[]).includes(ins.left) || !(OPERANDS as readonly string[]).includes(ins.right)) {
      issue(issues, 'error', 'INVALID_OPERAND', `unknown operand (${String(ins.left)}, ${String(ins.right)})`, index);
    }
    if (!(PREDICATE_SOURCES as readonly string[]).includes(ins.predicate.source)) {
      issue(issues, 'error', 'INVALID_PREDICATE', `unknown predicate source ${String(ins.predicate.source)}`, index);
    }
    if (ins.immediate < 0n || ins.immediate > U64_MAX) {
      issue(issues, 'error', 'IMMEDIATE_OVERFLOW', `immediate ${ins.immediate} is outside u64 range`, index);
    }

    if (ins.predicate.source === 'always' && ins.predicate.inverted) {
      issue(issues, 'warning', 'DEAD_INSTRUCTION', 'predicate is always-false (always + inverted); instruction never executes', index);
    }

    const predSource = ins.predicate.source;
    if (predSource === 'scratch0' || predSource === 'scratch1') {
      const writer = scratchWriters.get(predSource);
      if (!writer) {
        issue(issues, 'warning', 'UNWRITTEN_SCRATCH_PREDICATE', `predicate reads ${predSource} before any instruction writes it (value is always 0)`, index);
      } else if (writer.opcode !== 'less_than' && writer.opcode !== 'equal') {
        issue(
          issues,
          'warning',
          'SCRATCH_PREDICATE_NONBOOLEAN_RISK',
          `predicate reads ${predSource} last written by '${writer.opcode}' — values >1 reject the whole call (NonBooleanPredicate)`,
          index,
        );
      }
    }

    if (PERSISTENT.has(ins.destination)) {
      const dest = ins.destination as PersistentRegister;
      if (ins.opcode === 'subtract' && ins.left === dest) {
        if (!hasSubtractGuard(program, index, dest, ins.right)) {
          issue(issues, 'warning', 'UNGUARDED_COUNTER_SUBTRACT', `${dest} -= ${ins.right} has no preceding assert_less_or_equal guard; underflow rejects the call on-chain`, index);
        }
      }
      if ((ins.opcode === 'move' && ins.left !== dest) || (ins.opcode === 'add' && ins.left !== dest)) {
        issue(issues, 'warning', 'COUNTER_RESET', `${dest} is overwritten from ${ins.opcode === 'move' ? ins.left : `${ins.left}+${ins.right}`} instead of incrementally updated — confirm this reset is intended`, index);
      }
    }

    // payout assertions: zero-churn + cap contradictions
    const payoutSide = ins.left === 'payout' ? ins.right : ins.right === 'payout' ? ins.left : null;
    if (payoutSide !== null && (ins.opcode === 'assert_equal' || ins.opcode === 'assert_less_or_equal')) {
      payoutAssertSeen = true;
      if (ins.opcode === 'assert_equal') {
        const fixed =
          payoutSide === 'immediate' ? ins.immediate : payoutSide === 'zero' ? 0n : payoutSide === 'one' ? 1n : null;
        if (fixed !== null) {
          if (fixed === 0n) {
            issue(issues, 'error', 'ZERO_VALUE_CHURN', 'program asserts payout == 0 on an asserted path — continuing calls would burn fees for zero release', index);
          }
          if (fixed > def.maxPayoutMicronoid) {
            issue(issues, 'error', 'PAYOUT_ASSERT_EXCEEDS_CAP', `asserted payout ${fixed} exceeds policy max_payout ${def.maxPayoutMicronoid}; claim path is unreachable`, index);
          }
        }
      }
    }

    if (SCRATCH.has(ins.destination)) scratchWriters.set(ins.destination, ins);
  });

  if (!payoutAssertSeen && def.maxPayoutMicronoid > 0n && def.claimCanContinue) {
    issue(issues, 'warning', 'ZERO_PAYOUT_CHURN_POSSIBLE', 'no payout assertion in program — a continuing call with payout 0 may be authorized and burn fees without releasing value');
  }

  let paddedProgram: Instruction[];
  try {
    paddedProgram = padProgram(program.slice(0, MAX_INSTRUCTIONS));
  } catch {
    paddedProgram = program.slice(0, MAX_INSTRUCTIONS);
  }

  return {
    ok: !issues.some((i) => i.severity === 'error'),
    issues,
    instructionCount: program.length,
    paddedProgram,
  };
}
