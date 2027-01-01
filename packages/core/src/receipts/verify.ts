/**
 * Dual-proof verification (SPEC F3, ARCHITECTURE `receipts/verify.ts`).
 *
 * Two strictly separate verdicts, never collapsed into one green check:
 *  1. **Historical & Lineage** — `verifyLineage` (pure, offline) plus
 *     `verifyHistory` (each portable receipt checked through
 *     `paranoid_verifyObjectReceipt` and bound to the opening chain and
 *     commitment-address chain). Survives block-body pruning.
 *  2. **Live State** — `verifyLiveState` queries current State for the
 *     latest commitment/incarnation: `UNSPENT`,
 *     `SPENT_CLOSED`, `SPENT_UNTRACKED` (spent by an unrecorded call), or
 *     `UNKNOWN_OFFLINE`. A valid historical receipt never proves funds
 *     remain unspent today.
 *
 * Splice resistance: a valid receipt from Contract A paired with an
 * unspent commitment from Contract B fails both the stored-opening lineage
 * (immutable policy/program continuity) and the receipt binding checks
 * (receipt original/successor openings + addresses must equal the chain).
 */

import { encodeDescriptor } from '../abi3/instructions.js';
import { BundleError, decodeBech32mAddress, decodeOpeningHex } from '../abi3/openings.js';
import type {
  ObjectInfo,
  Parano1dClient,
} from '../rpc/client.js';
import { Parano1dRpcError, Parano1dTransportError } from '../rpc/client.js';
import {
  bundleIsTerminal,
  bundleLatestOpeningHex,
  validateCadenceEvidenceBundle,
  type CadenceEvidenceBundle,
} from './bundle.js';

export type HistoricalVerdict = 'VALID' | 'INVALID' | 'ERROR';
export type LiveStateVerdict = 'UNSPENT' | 'SPENT_CLOSED' | 'SPENT_UNTRACKED' | 'UNKNOWN_OFFLINE';

export interface LineageResult {
  status: 'VALID' | 'INVALID';
  issues: string[];
}

export interface HistoryResult {
  status: HistoricalVerdict;
  issues: string[];
  transitionsChecked: number;
  /** Commitment address of the latest successor (null when closed or unknown). */
  latestCommitmentAddress: string | null;
  latestOpeningHex: string | null;
}

export interface LiveStateResult {
  status: LiveStateVerdict;
  details: string[];
}

export interface BundleVerification {
  historical: HistoryResult;
  liveState: LiveStateResult;
}

export interface LatestCommitment {
  address: string | null;
  openingHex: string | null;
  slotIndex?: number;
  creationId?: string;
}

type RpcForHistory = Pick<Parano1dClient, 'verifyObjectReceipt'>;
type RpcForLive = Pick<Parano1dClient, 'getObjectInstances' | 'getSlot'>;

function immutableKey(openingHex: string): string {
  const d = decodeOpeningHex(openingHex.toLowerCase());
  return [
    d.program.map((i) => `${encodeDescriptor(i)}:${i.immediate.toString()}`).join(','),
    d.claimAuthorityHex,
    d.recoveryAuthorityHex,
    d.claimRecipientHex,
    d.recoveryRecipientHex,
    d.deadlineHeight.toString(),
    d.maxFeeMicronoid.toString(),
    d.minRetainedMicronoid.toString(),
    d.maxPayoutMicronoid.toString(),
    d.modesByte.toString(),
  ].join('|');
}

/**
 * Pure offline lineage check over the bundle's stored openings: unbroken
 * `initialOpening -> successor_1 -> ...` continuity of immutable
 * program/policy fields (only counters may change), terminal well-formedness.
 */
export function verifyLineage(bundle: CadenceEvidenceBundle): LineageResult {
  const issues: string[] = [];
  try {
    validateCadenceEvidenceBundle(bundle);
  } catch (err) {
    return {
      status: 'INVALID',
      issues: [err instanceof BundleError ? err.message : 'malformed evidence bundle'],
    };
  }

  const chain = [
    bundle.initialOpeningHex.toLowerCase(),
    ...bundle.transitions.map((t) => t.successorOpeningHex?.toLowerCase() ?? null),
  ].filter((h): h is string => h !== null);

  let expectedKey: string;
  try {
    expectedKey = immutableKey(chain[0] as string);
  } catch (err) {
    return { status: 'INVALID', issues: [`initial opening undecodable: ${String(err)}`] };
  }
  chain.forEach((hex, i) => {
    if (immutableKey(hex) !== expectedKey) {
      issues.push(`successor ${i} changes immutable program/policy fields (splice or tamper)`);
    }
  });

  return { status: issues.length === 0 ? 'VALID' : 'INVALID', issues };
}

/**
 * Verify every portable receipt through the node and bind it to the chain:
 * receipt original opening/address must equal the previous link, receipt
 * successor (or terminal null) must equal the stored successor, txid and
 * terminal flags must match the bundle record.
 */
export async function verifyHistory(
  bundle: CadenceEvidenceBundle,
  rpc: RpcForHistory,
): Promise<HistoryResult> {
  const lineage = verifyLineage(bundle);
  if (lineage.status === 'INVALID') {
    return {
      status: 'INVALID',
      issues: lineage.issues,
      transitionsChecked: 0,
      latestCommitmentAddress: null,
      latestOpeningHex: null,
    };
  }

  let expectedOpening = bundle.initialOpeningHex.toLowerCase();
  let expectedAddress: string | null = bundle.commitmentAddress;
  let lastSuccessor: ObjectInfo | null = null;

  try {
    for (const t of bundle.transitions) {
      let result;
      try {
        result = await rpc.verifyObjectReceipt(t.receiptHex);
      } catch (err) {
        if (err instanceof Parano1dTransportError) {
          return {
            status: 'ERROR',
            issues: [`transition ${t.seq}: transport failure (${err.message})`],
            transitionsChecked: t.seq - 1,
            latestCommitmentAddress: null,
            latestOpeningHex: null,
          };
        }
        if (err instanceof Parano1dRpcError) {
          return {
            status: 'INVALID',
            issues: [`transition ${t.seq}: receipt rejected by node verifier (${err.message})`],
            transitionsChecked: t.seq - 1,
            latestCommitmentAddress: null,
            latestOpeningHex: null,
          };
        }
        throw err;
      }

      const issues: string[] = [];
      if (!result.valid) issues.push(`transition ${t.seq}: receipt is not valid`);
      if (result.txid !== t.txid) issues.push(`transition ${t.seq}: txid mismatch (${result.txid} != ${t.txid})`);
      if (result.terminal !== t.terminal) issues.push(`transition ${t.seq}: terminal flag mismatch`);
      if (result.original.opening_hex.toLowerCase() !== expectedOpening) {
        issues.push(`transition ${t.seq}: receipt original opening does not continue the chain (splice)`);
      }
      if (expectedAddress !== null && result.original.address !== expectedAddress) {
        issues.push(`transition ${t.seq}: receipt original address does not continue the commitment chain`);
      }
      if (t.terminal) {
        if (result.successor !== null) issues.push(`terminal transition ${t.seq}: receipt names a successor`);
      } else {
        if (result.successor === null) {
          issues.push(`transition ${t.seq}: receipt has no successor but bundle is non-terminal`);
        } else if (
          t.successorOpeningHex === null ||
          result.successor.opening_hex.toLowerCase() !== t.successorOpeningHex.toLowerCase()
        ) {
          issues.push(`transition ${t.seq}: receipt successor opening != bundle successor (splice)`);
        }
      }
      if (issues.length > 0) {
        return {
          status: 'INVALID',
          issues,
          transitionsChecked: t.seq - 1,
          latestCommitmentAddress: null,
          latestOpeningHex: null,
        };
      }

      expectedOpening = t.successorOpeningHex?.toLowerCase() ?? expectedOpening;
      expectedAddress = result.successor?.address ?? null;
      lastSuccessor = result.successor;
    }
  } catch (err) {
    return {
      status: 'ERROR',
      issues: [`unexpected verifier failure: ${err instanceof Error ? err.message : String(err)}`],
      transitionsChecked: 0,
      latestCommitmentAddress: null,
      latestOpeningHex: null,
    };
  }

  const terminal = bundleIsTerminal(bundle);
  return {
    status: 'VALID',
    issues: [],
    transitionsChecked: bundle.transitions.length,
    latestCommitmentAddress: terminal ? null : (lastSuccessor?.address ?? expectedAddress),
    latestOpeningHex: terminal ? null : bundleLatestOpeningHex(bundle),
  };
}

/**
 * Query live State for the latest commitment. Closed bundles confirm the
 * funded incarnation is gone; open bundles look for the exact successor
 * incarnation (or the commitment's live slots when no incarnation binding
 * was recorded). Any transport failure degrades to UNKNOWN_OFFLINE instead
 * of throwing — judges must never get a bare error for an offline node.
 */
export async function verifyLiveState(
  latest: LatestCommitment,
  bundle: CadenceEvidenceBundle,
  rpc: RpcForLive,
): Promise<LiveStateResult> {
  const terminal = bundleIsTerminal(bundle);
  try {
    if (terminal) {
      if (bundle.funding) {
        const slot = await rpc.getSlot(bundle.funding.slotIndex);
        const stillLive =
          !slot.empty &&
          slot.creation_id.toString() === bundle.funding.creationId &&
          slot.owner === bundle.commitmentAddress;
        return stillLive
          ? {
              status: 'SPENT_UNTRACKED',
              details: ['bundle records a closing call but the funded incarnation is still live in State'],
            }
          : { status: 'SPENT_CLOSED', details: ['closing transition recorded; funded incarnation no longer live'] };
      }
      await rpc.getObjectInstances(bundle.initialOpeningHex.toLowerCase(), 0, 1);
      return { status: 'SPENT_CLOSED', details: ['terminal transition recorded; State reachable'] };
    }

    const openingHex = latest.openingHex ?? bundleLatestOpeningHex(bundle);
    if (!openingHex) {
      return { status: 'UNKNOWN_OFFLINE', details: ['no live opening to query (bundle state unclear)'] };
    }

    if (latest.slotIndex !== undefined && latest.creationId !== undefined) {
      const slot = await rpc.getSlot(latest.slotIndex);
      const match =
        !slot.empty &&
        slot.creation_id.toString() === latest.creationId &&
        (latest.address === null || slot.owner === latest.address);
      return match
        ? { status: 'UNSPENT', details: [`exact incarnation live at slot ${latest.slotIndex}`] }
        : {
            status: 'SPENT_UNTRACKED',
            details: ['recorded successor incarnation is not live in State (unrecorded call?)'],
          };
    }

    const instances = await rpc.getObjectInstances(openingHex.toLowerCase(), 0, 64);
    const live = instances.slots.filter((s) => !s.empty);
    return live.length > 0
      ? {
          status: 'UNSPENT',
          details: [
            `${live.length} live incarnation(s) of the latest commitment in State (height ${instances.height})`,
          ],
        }
      : {
          status: 'SPENT_UNTRACKED',
          details: ['no live incarnation of the latest commitment (spent via unrecorded transition?)'],
        };
  } catch (err) {
    if (err instanceof Parano1dTransportError || err instanceof Parano1dRpcError) {
      return {
        status: 'UNKNOWN_OFFLINE',
        details: [`live State unreachable: ${err.message}`],
      };
    }
    throw err;
  }
}

/** Full dual-proof verification: history and live state, strictly separated. */
export async function verifyBundle(
  bundle: CadenceEvidenceBundle,
  rpc: Parano1dClient,
): Promise<BundleVerification> {
  validateCadenceEvidenceBundle(bundle);
  decodeBech32mAddress(bundle.commitmentAddress);
  const historical = await verifyHistory(bundle, rpc);

  const last = bundle.transitions[bundle.transitions.length - 1];
  const latest: LatestCommitment = {
    address: historical.latestCommitmentAddress,
    openingHex: historical.latestOpeningHex,
    ...(last?.outputSlotIndex !== undefined && last.outputCreationId !== undefined
      ? { slotIndex: last.outputSlotIndex, creationId: last.outputCreationId }
      : {}),
  };

  let liveState: LiveStateResult;
  if (historical.status === 'VALID') {
    liveState = await verifyLiveState(latest, bundle, rpc);
  } else if (bundle.transitions.length === 0 && historical.status !== 'ERROR') {
    // No receipts to bind: the funded initial commitment itself is queryable.
    liveState = await verifyLiveState(
      { address: bundle.commitmentAddress, openingHex: bundle.initialOpeningHex },
      bundle,
      rpc,
    );
  } else {
    liveState = {
      status: 'UNKNOWN_OFFLINE',
      details: ['latest commitment unavailable: historical verification did not establish the chain'],
    };
  }

  return { historical, liveState };
}
