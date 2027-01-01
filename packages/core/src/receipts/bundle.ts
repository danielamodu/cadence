/**
 * `CadenceEvidenceBundle` v1 — the portable evidence artifact for one
 * contract lineage (SPEC F3, ARCHITECTURE SS2.1 `receipts/bundle.ts`).
 *
 * A bundle binds, in order: the initial public opening, every confirmed
 * transition's portable receipt, and each successor opening. It proves
 * *history* offline-linkably (lineage + node receipt verification in
 * `verify.ts`) and is kept strictly separate from *current unspentness*,
 * which only a live State query can answer. Bundles survive block-body
 * pruning (42-block retention) because receipts carry their own proof
 * evidence; the original opening is present even after a closing call.
 *
 * Display metadata (`cohortSlug`, `observedHeight`) is explicitly
 * non-consensus. `cohortHash`, when present, is the T2.3 cohort fingerprint
 * linking this lineage into its cohort.
 */

import {
  BundleError,
  decodeBech32mAddress,
  decodeOpeningHex,
} from '../abi3/openings.js';
import type { ProgramMode } from '../abi3/programs.js';
import { parseDecimalU64String } from '../units.js';

export const EVIDENCE_BUNDLE_FORMAT_VERSION = 1;

export interface EvidenceTransition {
  /** 1-based, consecutive. */
  seq: number;
  txid: string;
  /** Contract-call receipt hex (verify via `paranoid_verifyObjectReceipt`). */
  receiptHex: string;
  /** Successor opening hex, or null iff this transition closes the contract. */
  successorOpeningHex: string | null;
  terminal: boolean;
  /** Optional exact successor incarnation binding (`ObjectCallResult` output). */
  outputSlotIndex?: number;
  outputCreationId?: string;
}

export interface CadenceEvidenceBundle {
  formatVersion: 1;
  /** Optional T2.3 cohort fingerprint this lineage belongs to. */
  cohortHash: string | null;
  cohortSlug: string | null;
  mode: ProgramMode;
  /** Initial Poseidon2b commitment address (RPC-derived at createObject). */
  commitmentAddress: string;
  /** Initial 699-byte opening (hex). */
  initialOpeningHex: string;
  /** Initial funded incarnation, when known (slot reuse makes this pair the identity). */
  funding: { slotIndex: number; creationId: string } | null;
  transitions: EvidenceTransition[];
  /** Height at export time — display metadata only, never a proof input. */
  observedHeight: number | null;
}

function bad(message: string): never {
  throw new BundleError('BAD_FORMAT', message);
}

export function validateCadenceEvidenceBundle(bundle: CadenceEvidenceBundle): void {
  if (bundle.formatVersion !== 1) bad(`unsupported evidence bundle formatVersion ${String(bundle.formatVersion)}`);
  if (bundle.mode !== 'CUSTOM_ABI3' && bundle.mode !== 'STANDARD_TEMPLATE') {
    bad(`unknown program mode ${String(bundle.mode)}`);
  }
  decodeBech32mAddress(bundle.commitmentAddress);
  if (bundle.cohortHash !== null && !/^[0-9a-f]{64}$/.test(bundle.cohortHash.toLowerCase())) {
    bad('cohortHash must be 64-char hex or null');
  }
  // Initial opening must decode (699 bytes, ABI 3).
  decodeOpeningHex(bundle.initialOpeningHex.toLowerCase());

  if (bundle.funding !== null) {
    if (!Number.isInteger(bundle.funding.slotIndex) || bundle.funding.slotIndex < 0) {
      bad('funding.slotIndex must be a non-negative integer');
    }
    try {
      parseDecimalU64String(bundle.funding.creationId, 'creation_id');
    } catch {
      bad('funding.creationId must be a canonical decimal u64 string');
    }
  }

  if (!Array.isArray(bundle.transitions)) bad('transitions must be an array');
  bundle.transitions.forEach((t, i) => {
    if (t.seq !== i + 1) bad(`transition ${i} seq must be ${i + 1}, got ${t.seq}`);
    if (!/^[0-9a-f]+$/i.test(t.txid)) bad(`transition ${t.seq} txid must be hex`);
    if (!/^[0-9a-f]+$/i.test(t.receiptHex) || t.receiptHex.length === 0) {
      bad(`transition ${t.seq} receiptHex must be non-empty hex`);
    }
    if (t.terminal) {
      if (t.successorOpeningHex !== null) bad(`terminal transition ${t.seq} must have successorOpeningHex null`);
      if (i !== bundle.transitions.length - 1) bad(`terminal transition ${t.seq} is not the last transition`);
    } else {
      if (t.successorOpeningHex === null) bad(`non-terminal transition ${t.seq} must carry a successor opening`);
      decodeOpeningHex((t.successorOpeningHex as string).toLowerCase());
    }
    if (t.outputCreationId !== undefined) {
      try {
        parseDecimalU64String(t.outputCreationId, 'outputCreationId');
      } catch {
        bad(`transition ${t.seq} outputCreationId must be a canonical decimal u64 string`);
      }
    }
  });
}

export function serializeCadenceEvidenceBundle(bundle: CadenceEvidenceBundle): string {
  validateCadenceEvidenceBundle(bundle);
  return JSON.stringify(bundle);
}

export function parseCadenceEvidenceBundle(text: string): CadenceEvidenceBundle {
  let parsed: CadenceEvidenceBundle;
  try {
    parsed = JSON.parse(text) as CadenceEvidenceBundle;
  } catch {
    bad('evidence bundle is not valid JSON');
  }
  validateCadenceEvidenceBundle(parsed as CadenceEvidenceBundle);
  return parsed as CadenceEvidenceBundle;
}

/** The opening a bundle claims is current after its last recorded transition. */
export function bundleLatestOpeningHex(bundle: CadenceEvidenceBundle): string | null {
  const last = bundle.transitions[bundle.transitions.length - 1];
  if (!last) return bundle.initialOpeningHex;
  return last.terminal ? null : last.successorOpeningHex;
}

export function bundleIsTerminal(bundle: CadenceEvidenceBundle): boolean {
  const last = bundle.transitions[bundle.transitions.length - 1];
  return last?.terminal ?? false;
}
