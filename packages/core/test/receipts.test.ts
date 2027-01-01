import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  encodeOpeningHex,
  objectInfoToCustomDefinition,
} from '../src/abi3/openings.js';
import type { ObjectInfo, Parano1dClient, SlotInfo } from '../src/rpc/client.js';
import { Parano1dTransportError } from '../src/rpc/client.js';
import {
  parseCadenceEvidenceBundle,
  serializeCadenceEvidenceBundle,
  type CadenceEvidenceBundle,
} from '../src/receipts/bundle.js';
import { verifyBundle, verifyHistory, verifyLineage } from '../src/receipts/verify.js';

const trace = JSON.parse(
  readFileSync(new URL('../../../docs/traces/t22_live_createobject.json', import.meta.url), 'utf8'),
) as { walletAddress: string; template: ObjectInfo; custom: ObjectInfo };

const templateDef = objectInfoToCustomDefinition(trace.template);
const successorHex = encodeOpeningHex({ ...templateDef, state: [1_000_000n, 450_424n] });
const successorInfo: ObjectInfo = {
  ...trace.template,
  opening_hex: successorHex,
  address: trace.custom.address,
  state: ['1000000', '450424'],
};
const TXID = '11'.repeat(32);
const RECEIPT_HEX = '22'.repeat(500);

function continuingBundle(overrides: Partial<CadenceEvidenceBundle> = {}): CadenceEvidenceBundle {
  return {
    formatVersion: 1,
    cohortHash: null,
    cohortSlug: null,
    mode: 'STANDARD_TEMPLATE',
    commitmentAddress: trace.template.address,
    initialOpeningHex: trace.template.opening_hex,
    funding: { slotIndex: 777, creationId: '123456789' },
    transitions: [
      {
        seq: 1,
        txid: TXID,
        receiptHex: RECEIPT_HEX,
        successorOpeningHex: successorHex,
        terminal: false,
        outputSlotIndex: 4242,
        outputCreationId: '987654321',
      },
    ],
    observedHeight: 447_500,
    ...overrides,
  };
}

function closedBundle(): CadenceEvidenceBundle {
  return continuingBundle({
    transitions: [
      {
        seq: 1,
        txid: TXID,
        receiptHex: RECEIPT_HEX,
        successorOpeningHex: null,
        terminal: true,
      },
    ],
  });
}

interface FakeConfig {
  receipt?: Record<string, unknown>;
  receiptThrows?: Error;
  liveThrows?: boolean;
  slots?: SlotInfo[];
  slotByIndex?: Record<number, SlotInfo>;
}

function fakeRpc(config: FakeConfig): Parano1dClient {
  const rpc = {
    verifyObjectReceipt: async (hex: string) => {
      if (config.receiptThrows) throw config.receiptThrows;
      const found = config.receipt?.[hex];
      if (!found) throw new Error(`no fake receipt for ${hex.slice(0, 8)}`);
      return found;
    },
    getObjectInstances: async () => {
      if (config.liveThrows) throw new Parano1dTransportError('paranoid_getObjectInstances', 'connect refused', false);
      return {
        address: successorInfo.address,
        height: 447_500,
        tip_hash: 'aa'.repeat(32),
        slots: config.slots ?? [],
        next_slot: null,
      };
    },
    getSlot: async (index: number) => {
      if (config.liveThrows) throw new Parano1dTransportError('paranoid_getSlot', 'connect refused', false);
      const slot = config.slotByIndex?.[index];
      if (!slot) throw new Error(`no fake slot ${index}`);
      return slot;
    },
  };
  return rpc as unknown as Parano1dClient;
}

function validReceipt(overrides: Record<string, unknown> = {}) {
  return {
    [RECEIPT_HEX]: {
      valid: true,
      height: 447_500,
      txid: TXID,
      terminal: false,
      authority: trace.walletAddress,
      original: trace.template,
      successor: successorInfo,
      input_micronoid: 10_000_000,
      fee_micronoid: 9_000,
      retained_micronoid: 8_991_000,
      payout: { address: trace.walletAddress, amount_micronoid: 1_000_000 },
      ...overrides,
    },
  };
}

const liveSuccessorSlot: SlotInfo = {
  slot_index: 4242,
  value: 8_991_000,
  creation_id: 987_654_321,
  owner: trace.custom.address,
  empty: false,
};

describe('valid unspent', () => {
  it('historical VALID + live UNSPENT (exact incarnation)', async () => {
    const rpc = fakeRpc({ receipt: validReceipt(), slotByIndex: { 4242: liveSuccessorSlot } });
    const result = await verifyBundle(continuingBundle(), rpc);
    expect(result.historical.status).toBe('VALID');
    expect(result.historical.latestCommitmentAddress).toBe(trace.custom.address);
    expect(result.liveState.status).toBe('UNSPENT');
  });
});

describe('valid closed', () => {
  it('terminal bundle + funded incarnation gone → VALID + SPENT_CLOSED', async () => {
    const rpc = fakeRpc({
      receipt: validReceipt({ terminal: true, successor: null, payout: { address: trace.walletAddress, amount_micronoid: 9_991_000 } }),
      slotByIndex: {
        777: { slot_index: 777, value: 5, creation_id: 555, owner: trace.walletAddress, empty: false },
      },
    });
    const result = await verifyBundle(closedBundle(), rpc);
    expect(result.historical.status).toBe('VALID');
    expect(result.historical.latestCommitmentAddress).toBeNull();
    expect(result.liveState.status).toBe('SPENT_CLOSED');
  });
});

describe('spent-untracked', () => {
  it('valid history but successor incarnation not live → SPENT_UNTRACKED', async () => {
    const rpc = fakeRpc({
      receipt: validReceipt(),
      slotByIndex: {
        4242: { slot_index: 4242, value: 0, creation_id: 987_654_321, owner: '', empty: true },
      },
    });
    const result = await verifyBundle(continuingBundle(), rpc);
    expect(result.historical.status).toBe('VALID');
    expect(result.liveState.status).toBe('SPENT_UNTRACKED');
  });
});

describe('tampered receipt', () => {
  it('valid:false from node verifier → INVALID', async () => {
    const rpc = fakeRpc({ receipt: validReceipt({ valid: false }) });
    const result = await verifyBundle(continuingBundle(), rpc);
    expect(result.historical.status).toBe('INVALID');
    expect(result.liveState.status).toBe('UNKNOWN_OFFLINE');
  });
});

describe('spliced lineage attack', () => {
  it('Contract B successor opening on Contract A receipt chain → INVALID at lineage', async () => {
    const spliced = continuingBundle();
    (spliced.transitions[0] as CadenceEvidenceBundle['transitions'][number]).successorOpeningHex =
      trace.custom.opening_hex;
    expect(verifyLineage(spliced).status).toBe('INVALID');
    const rpc = fakeRpc({ receipt: validReceipt(), slotByIndex: { 4242: liveSuccessorSlot } });
    const result = await verifyBundle(spliced, rpc);
    expect(result.historical.status).toBe('INVALID');
  });

  it('Contract A receipt bound to Contract B openings → INVALID at history binding', async () => {
    // Bundle chain is the custom contract; receipt claims the template contract.
    const bundle = continuingBundle({ commitmentAddress: trace.custom.address, initialOpeningHex: trace.custom.opening_hex });
    const rpc = fakeRpc({ receipt: validReceipt(), slotByIndex: { 4242: liveSuccessorSlot } });
    const result = await verifyHistory(bundle, rpc);
    expect(result.status).toBe('INVALID');
    // caught by lineage (immutable-field continuity) and/or receipt binding
    expect(result.issues.join(' ')).toMatch(/does not continue the chain|immutable/);
  });
});

describe('offline RPC', () => {
  it('transport failure during history → ERROR + UNKNOWN_OFFLINE (no throw)', async () => {
    const rpc = fakeRpc({
      receiptThrows: new Parano1dTransportError('paranoid_verifyObjectReceipt', 'connect ECONNREFUSED', false),
      liveThrows: true,
    });
    const result = await verifyBundle(continuingBundle(), rpc);
    expect(result.historical.status).toBe('ERROR');
    expect(result.liveState.status).toBe('UNKNOWN_OFFLINE');
  });

  it('history valid but live query offline → VALID + UNKNOWN_OFFLINE', async () => {
    const rpc = fakeRpc({ receipt: validReceipt(), liveThrows: true });
    const result = await verifyBundle(continuingBundle(), rpc);
    expect(result.historical.status).toBe('VALID');
    expect(result.liveState.status).toBe('UNKNOWN_OFFLINE');
  });
});

describe('bundle serialization', () => {
  it('round-trips and rejects terminal-not-last', () => {
    const bundle = continuingBundle();
    expect(parseCadenceEvidenceBundle(serializeCadenceEvidenceBundle(bundle))).toEqual(bundle);
    const bad = closedBundle();
    bad.transitions.push({
      seq: 2,
      txid: TXID,
      receiptHex: RECEIPT_HEX,
      successorOpeningHex: successorHex,
      terminal: false,
    });
    expect(() => parseCadenceEvidenceBundle(JSON.stringify(bad))).toThrow(/terminal/);
    expect(() => parseCadenceEvidenceBundle('not json')).toThrow(/not valid JSON/);
  });
});
