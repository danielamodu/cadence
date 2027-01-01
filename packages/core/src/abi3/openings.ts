/**
 * Two-stage opening & cohort-bundle serialization.
 *
 * Stage 1 (pre-funding): a public opening pack — the definition preimage,
 * its canonical 699-byte opening encoding, and the Poseidon2b commitment
 * address returned by `paranoid_createObject`. Cadence never re-derives the
 * commitment itself (no unverified crypto reimplementation): the commitment
 * is RPC-derived, and pack integrity is enforced by re-encoding the
 * definition and requiring byte-equality with the stored opening.
 *
 * Stage 2 (post-funding / post-claim): a cohort recovery pack keying every
 * funded instance by `(slot_index, creation_id)` (DECISIONS D2 — slot reuse
 * makes the pair, not the address alone, the live identity), carrying the
 * ordered successor-opening chain, sealed by an immutable SHA-256
 * `cohort_hash` over the canonical bundle contents.
 *
 * Opening byte layout follows `noid_tx/src/experimental_object.rs`
 * `ObjectOpening::to_bytes` @ v2.1.0 exactly (validated byte-for-byte
 * against live `createObject` openings in tests).
 */

import { assertU64, parseDecimalU64String } from '../units.js';
import type { ObjectInfo } from '../rpc/client.js';
import {
  ABI_VERSION,
  decodeDescriptor,
  encodeDescriptor,
  fromRpcStep,
  modesByte,
  padProgram,
  type CustomProgramDefinition,
  type Instruction,
} from './instructions.js';
import type { ProgramMode } from './programs.js';

export const OPENING_MAGIC = 'NOIDOBJ3';
export const OPENING_BYTES = 699;
export const OPENING_PACK_FORMAT_VERSION = 1;
export const COHORT_BUNDLE_FORMAT_VERSION = 1;

export type BundleErrorCode =
  | 'BAD_FORMAT'
  | 'BAD_OPENING'
  | 'OPENING_MISMATCH'
  | 'HASH_MISMATCH'
  | 'LINEAGE_MISMATCH'
  | 'DUPLICATE_INSTANCE'
  | 'BAD_FUNDING_KEY'
  | 'BAD_ADDRESS';

export class BundleError extends Error {
  readonly code: BundleErrorCode;

  constructor(code: BundleErrorCode, message: string) {
    super(message);
    this.name = 'BundleError';
    this.code = code;
  }
}

function fail(code: BundleErrorCode, message: string): never {
  throw new BundleError(code, message);
}

// ---------------------------------------------------------------------------
// bech32m addresses (BIP-350; Parano1d addresses are bech32m `o1…`)
// ---------------------------------------------------------------------------

const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32M_CONST = 0x2bc830a3;

function bech32Polymod(values: number[]): number {
  let chk = 1;
  const gens = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  for (const v of values) {
    const top = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) {
      if ((top >> i) & 1) chk ^= gens[i] as number;
    }
  }
  return chk;
}

function hrpExpand(hrp: string): number[] {
  const out: number[] = [];
  for (const ch of hrp) out.push(ch.charCodeAt(0) >> 5);
  out.push(0);
  for (const ch of hrp) out.push(ch.charCodeAt(0) & 31);
  return out;
}

function convertBits(data: number[], fromBits: number, toBits: number, pad: boolean): number[] {
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  const maxv = (1 << toBits) - 1;
  for (const value of data) {
    if (value < 0 || value >> fromBits !== 0) throw new Error('convertBits value out of range');
    acc = (acc << fromBits) | value;
    bits += fromBits;
    while (bits >= toBits) {
      bits -= toBits;
      out.push((acc >> bits) & maxv);
    }
  }
  if (pad) {
    if (bits > 0) out.push((acc << (toBits - bits)) & maxv);
  } else if (bits >= fromBits || ((acc << (toBits - bits)) & maxv) !== 0) {
    throw new Error('convertBits padding must be zero');
  }
  return out;
}

/** Decode a bech32m address to its 32 raw payload bytes. */
export function decodeBech32mAddress(address: string): { hrp: string; data: Uint8Array } {
  if (address !== address.toLowerCase()) {
    fail('BAD_ADDRESS', 'address must be lowercase bech32m');
  }
  const sep = address.lastIndexOf('1');
  if (sep < 1 || sep + 7 > address.length) {
    fail('BAD_ADDRESS', `malformed bech32m address ${JSON.stringify(address)}`);
  }
  const hrp = address.slice(0, sep);
  const dataPart = address.slice(sep + 1);
  const data: number[] = [];
  for (const ch of dataPart) {
    const idx = BECH32_CHARSET.indexOf(ch);
    if (idx < 0) fail('BAD_ADDRESS', `invalid bech32 character ${JSON.stringify(ch)}`);
    data.push(idx);
  }
  if (bech32Polymod([...hrpExpand(hrp), ...data]) !== BECH32M_CONST) {
    fail('BAD_ADDRESS', 'bech32m checksum mismatch');
  }
  let bytes: number[];
  try {
    bytes = convertBits(data.slice(0, -6), 5, 8, false);
  } catch (err) {
    fail('BAD_ADDRESS', err instanceof Error ? err.message : 'bech32m decode failed');
  }
  const out = new Uint8Array(bytes as number[]);
  if (out.length !== 32) {
    fail('BAD_ADDRESS', `address payload must be 32 bytes, got ${out.length}`);
  }
  return { hrp, data: out };
}

export function encodeBech32mAddress(hrp: string, data: Uint8Array): string {
  const values = convertBits(Array.from(data), 8, 5, true);
  const polymod = bech32Polymod([...hrpExpand(hrp), ...values, 0, 0, 0, 0, 0, 0]) ^ BECH32M_CONST;
  const checksum: number[] = [];
  for (let i = 0; i < 6; i++) checksum.push((polymod >> (5 * (5 - i))) & 31);
  return hrp + '1' + [...values, ...checksum].map((v) => BECH32_CHARSET[v]).join('');
}

// ---------------------------------------------------------------------------
// 699-byte opening codec
// ---------------------------------------------------------------------------

function u16le(v: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, v, true);
  return b;
}
function u64le(v: bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, assertU64(v), true);
  return b;
}
function u128le(v: bigint): Uint8Array {
  const b = new Uint8Array(16);
  const view = new DataView(b.buffer);
  view.setBigUint64(0, v & ((1n << 64n) - 1n), true);
  view.setBigUint64(8, v >> 64n, true);
  return b;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  if (!/^[0-9a-fA-F]*$/.test(hex) || hex.length % 2 !== 0) {
    fail('BAD_OPENING', 'opening hex must be even-length hex');
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/** Encode a custom-program definition to the canonical 699-byte opening hex. */
export function encodeOpeningHex(def: CustomProgramDefinition): string {
  const padded = padProgram(def.program);
  if (padded.length !== 16) fail('BAD_OPENING', 'program must pad to exactly 16 instructions');
  const parts: Uint8Array[] = [new TextEncoder().encode(OPENING_MAGIC), u16le(ABI_VERSION)];
  for (const ins of padded) {
    parts.push(u128le(encodeDescriptor(ins)), u128le(assertU64(ins.immediate, 'immediate')));
  }
  parts.push(u128le(assertU64(def.state[0], 'state0') | (assertU64(def.state[1], 'state1') << 64n)));
  parts.push(decodeBech32mAddress(def.claimAuthority).data);
  parts.push(decodeBech32mAddress(def.recoveryAuthority).data);
  parts.push(u64le(def.deadlineHeight));
  parts.push(decodeBech32mAddress(def.claimRecipient).data);
  parts.push(decodeBech32mAddress(def.recoveryRecipient).data);
  parts.push(u64le(def.maxFeeMicronoid));
  parts.push(u64le(def.minRetainedMicronoid));
  parts.push(u64le(def.maxPayoutMicronoid));
  parts.push(
    new Uint8Array([
      modesByte({
        claimCanContinue: def.claimCanContinue,
        claimCanClose: def.claimCanClose,
        recoveryCanContinue: def.recoveryCanContinue,
        recoveryCanClose: def.recoveryCanClose,
        unrestrictedPayoutRecipient: def.unrestrictedPayoutRecipient,
      }),
    ]),
  );
  const bytes = concat(parts);
  if (bytes.length !== OPENING_BYTES) fail('BAD_OPENING', `encoded opening is ${bytes.length} bytes, expected ${OPENING_BYTES}`);
  return bytesToHex(bytes);
}

export interface DecodedOpeningFields {
  version: number;
  program: Instruction[];
  state: [bigint, bigint];
  claimAuthorityHex: string;
  recoveryAuthorityHex: string;
  deadlineHeight: bigint;
  claimRecipientHex: string;
  recoveryRecipientHex: string;
  maxFeeMicronoid: bigint;
  minRetainedMicronoid: bigint;
  maxPayoutMicronoid: bigint;
  modesByte: number;
}

/** Decode a 699-byte opening (addresses returned as raw 32-byte hex). */
export function decodeOpeningHex(openingHex: string): DecodedOpeningFields {
  const bytes = hexToBytes(openingHex);
  if (bytes.length !== OPENING_BYTES) {
    fail('BAD_OPENING', `opening must be ${OPENING_BYTES} bytes, got ${bytes.length}`);
  }
  const magic = new TextDecoder().decode(bytes.slice(0, 8));
  if (magic !== OPENING_MAGIC) fail('BAD_OPENING', `bad opening magic ${JSON.stringify(magic)}`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint16(8, true);
  if (version !== ABI_VERSION) fail('BAD_OPENING', `unsupported opening version ${version}`);
  let cursor = 10;
  const takeU128 = (): bigint => {
    const v = view.getBigUint64(cursor, true) | (view.getBigUint64(cursor + 8, true) << 64n);
    cursor += 16;
    return v;
  };
  const program: Instruction[] = [];
  for (let i = 0; i < 16; i++) {
    const descriptor = takeU128();
    const immediate = takeU128();
    if (immediate > (1n << 64n) - 1n) fail('BAD_OPENING', `instruction ${i} immediate exceeds u64`);
    program.push({ ...decodeDescriptor(descriptor), immediate });
  }
  const stateWord = takeU128();
  const sliceHex = (len: number): string => {
    const s = bytesToHex(bytes.slice(cursor, cursor + len));
    cursor += len;
    return s;
  };
  const claimAuthorityHex = sliceHex(32);
  const recoveryAuthorityHex = sliceHex(32);
  const deadlineHeight = view.getBigUint64(cursor, true);
  cursor += 8;
  const claimRecipientHex = sliceHex(32);
  const recoveryRecipientHex = sliceHex(32);
  const maxFeeMicronoid = view.getBigUint64(cursor, true);
  cursor += 8;
  const minRetainedMicronoid = view.getBigUint64(cursor, true);
  cursor += 8;
  const maxPayoutMicronoid = view.getBigUint64(cursor, true);
  cursor += 8;
  const modes = bytes[cursor] as number;
  return {
    version,
    program,
    state: [stateWord & ((1n << 64n) - 1n), stateWord >> 64n],
    claimAuthorityHex,
    recoveryAuthorityHex,
    deadlineHeight,
    claimRecipientHex,
    recoveryRecipientHex,
    maxFeeMicronoid,
    minRetainedMicronoid,
    maxPayoutMicronoid,
    modesByte: modes,
  };
}

// ---------------------------------------------------------------------------
// Serialized definition (JSON-safe; bigint fields as decimal strings)
// ---------------------------------------------------------------------------

export interface SerializedProgramStep {
  opcode: string;
  destination: string;
  left: string;
  right: string;
  predicate: { source: string; inverted: boolean };
  immediate: string;
}

export interface SerializedCustomDefinition {
  state: [string, string];
  program: SerializedProgramStep[];
  claimAuthority: string;
  recoveryAuthority: string;
  claimRecipient: string;
  recoveryRecipient: string;
  deadlineHeight: string;
  maxFeeMicronoid: string;
  maxPayoutMicronoid: string;
  minRetainedMicronoid: string;
  claimCanContinue: boolean;
  claimCanClose: boolean;
  recoveryCanContinue: boolean;
  recoveryCanClose: boolean;
  unrestrictedPayoutRecipient: boolean;
}

export function serializeCustomDefinition(def: CustomProgramDefinition): SerializedCustomDefinition {
  return {
    state: [assertU64(def.state[0], 'state0').toString(), assertU64(def.state[1], 'state1').toString()],
    program: def.program.map((ins) => ({
      opcode: ins.opcode,
      destination: ins.destination,
      left: ins.left,
      right: ins.right,
      predicate: { ...ins.predicate },
      immediate: assertU64(ins.immediate, 'immediate').toString(),
    })),
    claimAuthority: def.claimAuthority,
    recoveryAuthority: def.recoveryAuthority,
    claimRecipient: def.claimRecipient,
    recoveryRecipient: def.recoveryRecipient,
    deadlineHeight: assertU64(def.deadlineHeight, 'deadlineHeight').toString(),
    maxFeeMicronoid: assertU64(def.maxFeeMicronoid, 'maxFeeMicronoid').toString(),
    maxPayoutMicronoid: assertU64(def.maxPayoutMicronoid, 'maxPayoutMicronoid').toString(),
    minRetainedMicronoid: assertU64(def.minRetainedMicronoid, 'minRetainedMicronoid').toString(),
    claimCanContinue: def.claimCanContinue,
    claimCanClose: def.claimCanClose,
    recoveryCanContinue: def.recoveryCanContinue,
    recoveryCanClose: def.recoveryCanClose,
    unrestrictedPayoutRecipient: def.unrestrictedPayoutRecipient,
  };
}

export function deserializeCustomDefinition(s: SerializedCustomDefinition): CustomProgramDefinition {
  if (!Array.isArray(s.state) || s.state.length !== 2) {
    fail('BAD_FORMAT', 'serialized state must be [string, string]');
  }
  return {
    state: [parseDecimalU64String(s.state[0], 'state0'), parseDecimalU64String(s.state[1], 'state1')],
    program: s.program.map((step) => ({
      opcode: step.opcode as Instruction['opcode'],
      destination: step.destination as Instruction['destination'],
      left: step.left as Instruction['left'],
      right: step.right as Instruction['right'],
      predicate: { ...step.predicate } as Instruction['predicate'],
      immediate: parseDecimalU64String(step.immediate, 'immediate'),
    })),
    claimAuthority: s.claimAuthority,
    recoveryAuthority: s.recoveryAuthority,
    claimRecipient: s.claimRecipient,
    recoveryRecipient: s.recoveryRecipient,
    deadlineHeight: parseDecimalU64String(s.deadlineHeight, 'deadlineHeight'),
    maxFeeMicronoid: parseDecimalU64String(s.maxFeeMicronoid, 'maxFeeMicronoid'),
    maxPayoutMicronoid: parseDecimalU64String(s.maxPayoutMicronoid, 'maxPayoutMicronoid'),
    minRetainedMicronoid: parseDecimalU64String(s.minRetainedMicronoid, 'minRetainedMicronoid'),
    claimCanContinue: s.claimCanContinue,
    claimCanClose: s.claimCanClose,
    recoveryCanContinue: s.recoveryCanContinue,
    recoveryCanClose: s.recoveryCanClose,
    unrestrictedPayoutRecipient: s.unrestrictedPayoutRecipient,
  };
}

function jsonU64ToBigInt(value: number, field: string): bigint {
  if (!Number.isSafeInteger(value) || value < 0) {
    fail('BAD_FORMAT', `${field} from RPC must be a non-negative safe integer, got ${String(value)}`);
  }
  return BigInt(value);
}

/** Convert a live RPC `ObjectInfo` into the domain definition (boundary conversion). */
export function objectInfoToCustomDefinition(info: ObjectInfo): CustomProgramDefinition {
  return {
    state: [parseDecimalU64String(info.state[0], 'state0'), parseDecimalU64String(info.state[1], 'state1')],
    program: info.program.map(fromRpcStep),
    claimAuthority: info.claim_authority,
    recoveryAuthority: info.recovery_authority,
    claimRecipient: info.claim_recipient,
    recoveryRecipient: info.recovery_recipient,
    deadlineHeight: jsonU64ToBigInt(info.deadline_height, 'deadline_height'),
    maxFeeMicronoid: jsonU64ToBigInt(info.max_fee_micronoid, 'max_fee_micronoid'),
    maxPayoutMicronoid: jsonU64ToBigInt(info.max_payout_micronoid, 'max_payout_micronoid'),
    minRetainedMicronoid: jsonU64ToBigInt(info.min_retained_micronoid, 'min_retained_micronoid'),
    claimCanContinue: info.claim_can_continue,
    claimCanClose: info.claim_can_close,
    recoveryCanContinue: info.recovery_can_continue,
    recoveryCanClose: info.recovery_can_close,
    unrestrictedPayoutRecipient: info.unrestricted_payout_recipient,
  };
}

// ---------------------------------------------------------------------------
// Stage 1: pre-funding Opening Pack
// ---------------------------------------------------------------------------

export interface OpeningPack {
  formatVersion: 1;
  stage: 'pre_funding';
  mode: ProgramMode;
  /** Preimage: the full custom-program definition. */
  definition: SerializedCustomDefinition;
  /** Canonical 699-byte opening (hex). */
  openingHex: string;
  /** Poseidon2b commitment address from `createObject` (RPC-derived). */
  commitmentAddress: string;
}

export function buildOpeningPack(input: {
  mode: ProgramMode;
  definition: CustomProgramDefinition;
  commitmentAddress: string;
}): OpeningPack {
  decodeBech32mAddress(input.commitmentAddress);
  const openingHex = encodeOpeningHex(input.definition);
  return {
    formatVersion: 1,
    stage: 'pre_funding',
    mode: input.mode,
    definition: serializeCustomDefinition(input.definition),
    openingHex,
    commitmentAddress: input.commitmentAddress,
  };
}

function assertPackIntegrity(pack: OpeningPack): void {
  if (pack.formatVersion !== 1 || pack.stage !== 'pre_funding') {
    fail('BAD_FORMAT', 'unsupported opening pack format/stage');
  }
  decodeBech32mAddress(pack.commitmentAddress);
  const def = deserializeCustomDefinition(pack.definition);
  const reencoded = encodeOpeningHex(def);
  if (reencoded !== pack.openingHex.toLowerCase()) {
    fail('OPENING_MISMATCH', 'definition does not re-encode to the stored opening (tampered pack)');
  }
}

export function serializeOpeningPack(pack: OpeningPack): string {
  assertPackIntegrity(pack);
  return JSON.stringify(pack);
}

export function parseOpeningPack(text: string): OpeningPack {
  let parsed: OpeningPack;
  try {
    parsed = JSON.parse(text) as OpeningPack;
  } catch {
    fail('BAD_FORMAT', 'opening pack is not valid JSON');
  }
  assertPackIntegrity(parsed as OpeningPack);
  return parsed as OpeningPack;
}

// ---------------------------------------------------------------------------
// Stage 2: cohort bundle keyed by (slot_index, creation_id)
// ---------------------------------------------------------------------------

export interface InstanceFunding {
  slotIndex: number;
  /** Canonical decimal u64 string (creation ids exceed 2^53 in native space). */
  creationId: string;
  amountMicronoid: string;
}

export interface CohortInstanceRecord {
  label: string;
  mode: ProgramMode;
  commitmentAddress: string;
  initialOpeningHex: string;
  successorOpeningHexes: string[];
  funding: InstanceFunding | null;
  status: 'unfunded' | 'funded' | 'claimed';
}

export interface CohortBundle {
  formatVersion: 1;
  cohortSlug: string | null;
  /** SHA-256 (hex) over the canonical bundle contents below. */
  cohortHash: string;
  instances: CohortInstanceRecord[];
}

/** Live-instance key: reused slots make (slot_index, creation_id) the identity. */
export function instanceKey(funding: InstanceFunding): string {
  return `${funding.slotIndex}:${funding.creationId}`;
}

function canonicalBundleContents(bundle: Omit<CohortBundle, 'cohortHash'>): string {
  return JSON.stringify({
    formatVersion: bundle.formatVersion,
    cohortSlug: bundle.cohortSlug,
    instances: bundle.instances.map((inst) => ({
      label: inst.label,
      mode: inst.mode,
      commitmentAddress: inst.commitmentAddress,
      initialOpeningHex: inst.initialOpeningHex.toLowerCase(),
      successorOpeningHexes: inst.successorOpeningHexes.map((h) => h.toLowerCase()),
      funding: inst.funding
        ? {
            slotIndex: inst.funding.slotIndex,
            creationId: inst.funding.creationId,
            amountMicronoid: inst.funding.amountMicronoid,
          }
        : null,
      status: inst.status,
    })),
  });
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function computeCohortHash(bundle: Omit<CohortBundle, 'cohortHash'>): Promise<string> {
  return sha256Hex(canonicalBundleContents(bundle));
}

export async function createCohortBundle(
  instances: CohortInstanceRecord[],
  cohortSlug: string | null = null,
): Promise<CohortBundle> {
  const unsigned: Omit<CohortBundle, 'cohortHash'> = {
    formatVersion: 1,
    cohortSlug,
    instances,
  };
  const cohortHash = await computeCohortHash(unsigned);
  const bundle: CohortBundle = { ...unsigned, cohortHash };
  await verifyCohortBundle(bundle);
  return bundle;
}

function assertLineage(instance: CohortInstanceRecord): void {
  const chain = [instance.initialOpeningHex, ...instance.successorOpeningHexes];
  const decoded = chain.map((hex) => decodeOpeningHex(hex.toLowerCase()));
  const first = decoded[0] as DecodedOpeningFields;
  for (let i = 1; i < decoded.length; i++) {
    const cur = decoded[i] as DecodedOpeningFields;
    const programKey = (p: Instruction[]): string =>
      p.map((ins) => `${encodeDescriptor(ins)}:${ins.immediate.toString()}`).join(',');
    const immutableSame =
      programKey(cur.program) === programKey(first.program) &&
      cur.claimAuthorityHex === first.claimAuthorityHex &&
      cur.recoveryAuthorityHex === first.recoveryAuthorityHex &&
      cur.claimRecipientHex === first.claimRecipientHex &&
      cur.recoveryRecipientHex === first.recoveryRecipientHex &&
      cur.deadlineHeight === first.deadlineHeight &&
      cur.maxFeeMicronoid === first.maxFeeMicronoid &&
      cur.minRetainedMicronoid === first.minRetainedMicronoid &&
      cur.maxPayoutMicronoid === first.maxPayoutMicronoid &&
      cur.modesByte === first.modesByte;
    if (!immutableSame) {
      fail(
        'LINEAGE_MISMATCH',
        `instance '${instance.label}' successor ${i} changes immutable policy/program fields (possible splice)`,
      );
    }
  }
}

export async function verifyCohortBundle(bundle: CohortBundle): Promise<true> {
  if (bundle.formatVersion !== 1) fail('BAD_FORMAT', 'unsupported cohort bundle formatVersion');
  if (!Array.isArray(bundle.instances) || bundle.instances.length === 0) {
    fail('BAD_FORMAT', 'cohort bundle must contain at least one instance');
  }
  const seenKeys = new Set<string>();
  for (const inst of bundle.instances) {
    decodeBech32mAddress(inst.commitmentAddress);
    assertLineage(inst);
    if (inst.funding) {
      if (!Number.isInteger(inst.funding.slotIndex) || inst.funding.slotIndex < 0) {
        fail('BAD_FUNDING_KEY', `instance '${inst.label}' has invalid slotIndex`);
      }
      // throws BundleError-adjacent UnitsError on non-canonical ids; normalize:
      try {
        parseDecimalU64String(inst.funding.creationId, 'creation_id');
        parseDecimalU64String(inst.funding.amountMicronoid, 'amount_micronoid');
      } catch {
        fail('BAD_FUNDING_KEY', `instance '${inst.label}' has non-canonical creation_id/amount strings`);
      }
      const key = instanceKey(inst.funding);
      if (seenKeys.has(key)) {
        fail('DUPLICATE_INSTANCE', `duplicate funded instance key ${key} (slot_index, creation_id)`);
      }
      seenKeys.add(key);
      if (inst.status === 'unfunded') {
        fail('BAD_FUNDING_KEY', `instance '${inst.label}' declares funding but status 'unfunded'`);
      }
    } else if (inst.status !== 'unfunded') {
      fail('BAD_FUNDING_KEY', `instance '${inst.label}' status '${inst.status}' without funding binding`);
    }
  }
  const expected = await computeCohortHash(bundle);
  if (expected !== bundle.cohortHash.toLowerCase()) {
    fail('HASH_MISMATCH', 'cohort_hash does not match bundle contents (tampered or resealed bundle)');
  }
  return true;
}

export function serializeCohortBundle(bundle: CohortBundle): string {
  return JSON.stringify(bundle);
}

export async function parseCohortBundle(text: string): Promise<CohortBundle> {
  let parsed: CohortBundle;
  try {
    parsed = JSON.parse(text) as CohortBundle;
  } catch {
    fail('BAD_FORMAT', 'cohort bundle is not valid JSON');
  }
  await verifyCohortBundle(parsed as CohortBundle);
  return parsed as CohortBundle;
}
