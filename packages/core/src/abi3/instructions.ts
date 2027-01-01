/**
 * Exact Parano1d v2.1.0 ABI 3 instruction model.
 *
 * Source of truth: `noid_tx/src/experimental_object/integer_program.rs`
 * (see docs/RPC_REFERENCE.md SS4). Zero guessed opcodes/operands/predicates:
 * 10 opcodes, 4 registers, 24 operands, 6 predicate sources, 16 committed
 * instructions, descriptor = opcode(4) | destination(2)<<4 | left(5)<<6 |
 * right(5)<<11 | predicate.source(3)<<16 | inverted<<19 (20 bits used).
 *
 * Domain types use `bigint` for immediates/counters/amounts/heights; the RPC
 * wire form (`ObjectProgramStep` in `../rpc/client.ts`) carries immediates as
 * canonical decimal strings — convert at the boundary with `toRpcStep`.
 */

import { assertU64 } from '../units.js';

export const ABI_VERSION = 3;
export const MAX_INSTRUCTIONS = 16;
export const PERSISTENT_REGISTERS = 2;
export const SCRATCH_REGISTERS = 2;

export const OPCODES = [
  'keep',
  'move',
  'add',
  'subtract',
  'min',
  'max',
  'less_than',
  'equal',
  'assert_equal',
  'assert_less_or_equal',
] as const;
export type Opcode = (typeof OPCODES)[number];

export const REGISTERS = ['state0', 'state1', 'scratch0', 'scratch1'] as const;
export type RegisterName = (typeof REGISTERS)[number];
export type PersistentRegister = 'state0' | 'state1';
export type ScratchRegister = 'scratch0' | 'scratch1';

export const OPERANDS = [
  'state0',
  'state1',
  'scratch0',
  'scratch1',
  'immediate',
  'height',
  'fee',
  'payout',
  'retained',
  'input_amount',
  'before_deadline',
  'terminal',
  'has_payout',
  'zero',
  'one',
  'after_deadline',
  'payout_owner0',
  'payout_owner1',
  'payout_owner2',
  'payout_owner3',
  'input_creation_id',
  'input_slot',
  'retained_slot',
  'payout_slot',
] as const;
export type OperandName = (typeof OPERANDS)[number];

export const PREDICATE_SOURCES = [
  'always',
  'before_deadline',
  'terminal',
  'has_payout',
  'scratch0',
  'scratch1',
] as const;
export type PredicateSource = (typeof PREDICATE_SOURCES)[number];

export interface Predicate {
  source: PredicateSource;
  inverted: boolean;
}

export interface Instruction {
  opcode: Opcode;
  destination: RegisterName;
  left: OperandName;
  right: OperandName;
  predicate: Predicate;
  /** Canonical u64 immediate (domain bigint; wire string at the RPC boundary). */
  immediate: bigint;
}

export const PREDICATE_ALWAYS: Predicate = { source: 'always', inverted: false };
export const PREDICATE_BEFORE_DEADLINE: Predicate = {
  source: 'before_deadline',
  inverted: false,
};

/** Canonical padding instruction: descriptor/immediate all-zero (`keep`). */
export const CANONICAL_KEEP: Instruction = {
  opcode: 'keep',
  destination: 'state0',
  left: 'state0',
  right: 'state0',
  predicate: PREDICATE_ALWAYS,
  immediate: 0n,
};

/** Mode bits from `experimental_object/policy.rs` (committed mode byte). */
export const ModeBit = {
  CLAIM_CONTINUE: 1,
  CLAIM_CLOSE: 2,
  RECOVERY_CONTINUE: 4,
  RECOVERY_CLOSE: 8,
  ANY_PAYOUT_RECIPIENT: 16,
} as const;
export const VALID_MODES_MASK = 31;

export function modesByte(modes: {
  claimCanContinue: boolean;
  claimCanClose: boolean;
  recoveryCanContinue: boolean;
  recoveryCanClose: boolean;
  unrestrictedPayoutRecipient: boolean;
}): number {
  return (
    (modes.claimCanContinue ? ModeBit.CLAIM_CONTINUE : 0) |
    (modes.claimCanClose ? ModeBit.CLAIM_CLOSE : 0) |
    (modes.recoveryCanContinue ? ModeBit.RECOVERY_CONTINUE : 0) |
    (modes.recoveryCanClose ? ModeBit.RECOVERY_CLOSE : 0) |
    (modes.unrestrictedPayoutRecipient ? ModeBit.ANY_PAYOUT_RECIPIENT : 0)
  );
}

export function opcodeIndex(opcode: Opcode): number {
  const i = OPCODES.indexOf(opcode);
  if (i < 0) throw new Error(`unknown opcode ${String(opcode)}`);
  return i;
}

export function registerIndex(register: RegisterName): number {
  const i = REGISTERS.indexOf(register);
  if (i < 0) throw new Error(`unknown register ${String(register)}`);
  return i;
}

export function operandIndex(operand: OperandName): number {
  const i = OPERANDS.indexOf(operand);
  if (i < 0) throw new Error(`unknown operand ${String(operand)}`);
  return i;
}

export function predicateSourceIndex(source: PredicateSource): number {
  const i = PREDICATE_SOURCES.indexOf(source);
  if (i < 0) throw new Error(`unknown predicate source ${String(source)}`);
  return i;
}

/** 20-bit instruction descriptor (immediate is a separate field). */
export function encodeDescriptor(instruction: Instruction): bigint {
  assertU64(instruction.immediate, 'immediate');
  return (
    BigInt(opcodeIndex(instruction.opcode)) |
    (BigInt(registerIndex(instruction.destination)) << 4n) |
    (BigInt(operandIndex(instruction.left)) << 6n) |
    (BigInt(operandIndex(instruction.right)) << 11n) |
    (BigInt(predicateSourceIndex(instruction.predicate.source)) << 16n) |
    ((instruction.predicate.inverted ? 1n : 0n) << 19n)
  );
}

export function decodeDescriptor(word: bigint): {
  opcode: Opcode;
  destination: RegisterName;
  left: OperandName;
  right: OperandName;
  predicate: Predicate;
} {
  if (word < 0n || word >= 1n << 20n) {
    throw new Error(`descriptor ${word} exceeds 20 bits`);
  }
  const opcode = OPCODES[Number(word & 15n)];
  const destination = REGISTERS[Number((word >> 4n) & 3n)];
  const left = OPERANDS[Number((word >> 6n) & 31n)];
  const right = OPERANDS[Number((word >> 11n) & 31n)];
  const source = PREDICATE_SOURCES[Number((word >> 16n) & 7n)];
  if (!opcode || !destination || !left || !right || !source) {
    throw new Error(`descriptor ${word} contains an out-of-range enum value`);
  }
  return {
    opcode,
    destination,
    left,
    right,
    predicate: { source, inverted: (word & (1n << 19n)) !== 0n },
  };
}

/** Pad to exactly 16 instructions with canonical `keep` steps (no mutation). */
export function padProgram(instructions: readonly Instruction[]): Instruction[] {
  if (instructions.length > MAX_INSTRUCTIONS) {
    throw new Error(`program has ${instructions.length} instructions, max is ${MAX_INSTRUCTIONS}`);
  }
  const padded = [...instructions];
  while (padded.length < MAX_INSTRUCTIONS) padded.push({ ...CANONICAL_KEEP, predicate: { ...PREDICATE_ALWAYS } });
  return padded;
}

/** Domain definition with bigint amounts/heights (RPC numbers stay at the boundary). */
export interface CustomProgramDefinition {
  /** Exactly two persistent counters. */
  state: [bigint, bigint];
  program: Instruction[];
  claimAuthority: string;
  recoveryAuthority: string;
  claimRecipient: string;
  recoveryRecipient: string;
  deadlineHeight: bigint;
  maxFeeMicronoid: bigint;
  maxPayoutMicronoid: bigint;
  minRetainedMicronoid: bigint;
  claimCanContinue: boolean;
  claimCanClose: boolean;
  recoveryCanContinue: boolean;
  recoveryCanClose: boolean;
  unrestrictedPayoutRecipient: boolean;
}

export interface RpcProgramStep {
  opcode: Opcode;
  destination: RegisterName;
  left: OperandName;
  right: OperandName;
  predicate: Predicate;
  /** Canonical decimal u64 string. */
  immediate: string;
}

export function toRpcStep(instruction: Instruction): RpcProgramStep {
  return {
    opcode: instruction.opcode,
    destination: instruction.destination,
    left: instruction.left,
    right: instruction.right,
    predicate: { ...instruction.predicate },
    immediate: assertU64(instruction.immediate, 'immediate').toString(),
  };
}

export function fromRpcStep(step: RpcProgramStep): Instruction {
  return {
    opcode: step.opcode,
    destination: step.destination,
    left: step.left,
    right: step.right,
    predicate: { ...step.predicate },
    immediate: BigInt(step.immediate),
  };
}
