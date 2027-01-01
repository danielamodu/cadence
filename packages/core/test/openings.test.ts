import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  BundleError,
  buildOpeningPack,
  computeCohortHash,
  createCohortBundle,
  decodeBech32mAddress,
  decodeOpeningHex,
  encodeBech32mAddress,
  encodeOpeningHex,
  instanceKey,
  objectInfoToCustomDefinition,
  parseCohortBundle,
  parseOpeningPack,
  serializeCohortBundle,
  serializeOpeningPack,
  verifyCohortBundle,
  type CohortBundle,
  type CohortInstanceRecord,
} from '../src/abi3/openings.js';
import type { ObjectInfo } from '../src/rpc/client.js';

const trace = JSON.parse(
  readFileSync(new URL('../../../docs/traces/t22_live_createobject.json', import.meta.url), 'utf8'),
) as { walletAddress: string; template: ObjectInfo; custom: ObjectInfo };

const templateDef = objectInfoToCustomDefinition(trace.template);
const customDef = objectInfoToCustomDefinition(trace.custom);

async function expectBundleCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toMatchObject({ name: 'BundleError', code });
}

describe('bech32m addresses', () => {
  it('round-trips live addresses', () => {
    for (const addr of [trace.walletAddress, trace.template.address, trace.custom.address]) {
      const { hrp, data } = decodeBech32mAddress(addr);
      expect(hrp).toBe('o');
      expect(data).toHaveLength(32);
      expect(encodeBech32mAddress(hrp, data)).toBe(addr);
    }
  });

  it('rejects bad checksum and uppercase', () => {
    const bad = trace.walletAddress.slice(0, -1) + (trace.walletAddress.endsWith('a') ? 'b' : 'a');
    expect(() => decodeBech32mAddress(bad)).toThrow(BundleError);
    expect(() => decodeBech32mAddress(trace.walletAddress.toUpperCase())).toThrow(BundleError);
  });
});

describe('699-byte opening codec (validated against live createObject openings)', () => {
  it('template: re-encoding the RPC definition reproduces the exact opening', () => {
    expect(encodeOpeningHex(templateDef)).toBe(trace.template.opening_hex);
    expect(encodeOpeningHex(templateDef)).toHaveLength(699 * 2);
  });

  it('custom: re-encoding reproduces the exact opening', () => {
    expect(encodeOpeningHex(customDef)).toBe(trace.custom.opening_hex);
  });

  it('decodes policy/state/modes from the live custom opening', () => {
    const decoded = decodeOpeningHex(trace.custom.opening_hex);
    expect(decoded.version).toBe(3);
    expect(decoded.state).toEqual([0n, 447544n]);
    expect(decoded.deadlineHeight).toBe(474464n);
    expect(decoded.maxPayoutMicronoid).toBe(1_000_000n);
    expect(decoded.minRetainedMicronoid).toBe(100_000n);
    // CLAIM_CONTINUE (1) | RECOVERY_CLOSE (8)
    expect(decoded.modesByte).toBe(9);
    expect(decoded.program).toHaveLength(16);
    expect(decoded.program[4]?.immediate).toBe(1_000_000n);
  });

  it('rejects wrong length and bad magic', () => {
    expect(() => decodeOpeningHex('00'.repeat(699))).toThrow(BundleError);
    expect(() => decodeOpeningHex('ab'.repeat(100))).toThrow(BundleError);
  });
});

describe('Stage 1 Opening Pack', () => {
  it('round-trips byte-identical through serialize/parse', () => {
    const pack = buildOpeningPack({
      mode: 'CUSTOM_ABI3',
      definition: customDef,
      commitmentAddress: trace.custom.address,
    });
    const parsed = parseOpeningPack(serializeOpeningPack(pack));
    expect(parsed).toEqual(pack);
    expect(pack.openingHex).toBe(trace.custom.opening_hex);
    expect(pack.stage).toBe('pre_funding');
  });

  it('tampered definition is detected (re-encode mismatch)', () => {
    const pack = buildOpeningPack({
      mode: 'CUSTOM_ABI3',
      definition: customDef,
      commitmentAddress: trace.custom.address,
    });
    const tampered = JSON.parse(serializeOpeningPack(pack)) as typeof pack;
    tampered.definition.deadlineHeight = '474465';
    expect(() => parseOpeningPack(JSON.stringify(tampered))).toThrow(BundleError);
    try {
      parseOpeningPack(JSON.stringify(tampered));
    } catch (err) {
      expect((err as BundleError).code).toBe('OPENING_MISMATCH');
    }
  });

  it('tampered opening hex is detected', () => {
    const pack = buildOpeningPack({
      mode: 'STANDARD_TEMPLATE',
      definition: templateDef,
      commitmentAddress: trace.template.address,
    });
    const tampered = JSON.parse(serializeOpeningPack(pack)) as typeof pack;
    tampered.openingHex = 'ff' + tampered.openingHex.slice(2);
    expect(() => parseOpeningPack(JSON.stringify(tampered))).toThrow(BundleError);
  });
});

describe('Stage 2 Cohort Bundle', () => {
  const successorHex = encodeOpeningHex({ ...customDef, state: [1_000_000n, 450_424n] });

  function instanceA(): CohortInstanceRecord {
    return {
      label: 'core-team',
      mode: 'CUSTOM_ABI3',
      commitmentAddress: trace.custom.address,
      initialOpeningHex: trace.custom.opening_hex,
      successorOpeningHexes: [successorHex],
      funding: { slotIndex: 123, creationId: '4611686018427387905', amountMicronoid: '10000000' },
      status: 'claimed',
    };
  }

  function instanceB(): CohortInstanceRecord {
    return {
      label: 'ops',
      mode: 'STANDARD_TEMPLATE',
      commitmentAddress: trace.template.address,
      initialOpeningHex: trace.template.opening_hex,
      successorOpeningHexes: [],
      funding: null,
      status: 'unfunded',
    };
  }

  it('keys funded instances by (slot_index, creation_id)', () => {
    expect(instanceKey({ slotIndex: 123, creationId: '4611686018427387905', amountMicronoid: '1' })).toBe(
      '123:4611686018427387905',
    );
  });

  it('creates, seals and round-trips a valid bundle', async () => {
    const bundle = await createCohortBundle([instanceA(), instanceB()], 'showcase');
    expect(bundle.cohortHash).toMatch(/^[0-9a-f]{64}$/);
    await expect(verifyCohortBundle(bundle)).resolves.toBe(true);
    const parsed = await parseCohortBundle(serializeCohortBundle(bundle));
    expect(parsed).toEqual(bundle);
  });

  it('tampered amount breaks cohort_hash', async () => {
    const bundle = await createCohortBundle([instanceA()], 'showcase');
    const tampered: CohortBundle = JSON.parse(JSON.stringify(bundle)) as CohortBundle;
    (tampered.instances[0] as CohortInstanceRecord).funding = {
      slotIndex: 123,
      creationId: '4611686018427387905',
      amountMicronoid: '999999999',
    };
    await expectBundleCode(verifyCohortBundle(tampered), 'HASH_MISMATCH');
  });

  it('spliced successor from another policy breaks lineage (even with a resealed hash)', async () => {
    const spliced = instanceA();
    spliced.successorOpeningHexes = [trace.template.opening_hex];
    const unsigned = { formatVersion: 1 as const, cohortSlug: 'showcase', instances: [spliced] };
    const resealed: CohortBundle = { ...unsigned, cohortHash: await computeCohortHash(unsigned) };
    await expectBundleCode(verifyCohortBundle(resealed), 'LINEAGE_MISMATCH');
  });

  it('duplicate (slot_index, creation_id) funding is rejected', async () => {
    const dup = instanceB();
    dup.funding = { slotIndex: 123, creationId: '4611686018427387905', amountMicronoid: '5' };
    dup.status = 'funded';
    const unsigned = { formatVersion: 1 as const, cohortSlug: null, instances: [instanceA(), dup] };
    const bundle: CohortBundle = { ...unsigned, cohortHash: await computeCohortHash(unsigned) };
    await expectBundleCode(verifyCohortBundle(bundle), 'DUPLICATE_INSTANCE');
  });

  it('funded status without funding binding is rejected', async () => {
    const bad = instanceB();
    bad.status = 'funded';
    const unsigned = { formatVersion: 1 as const, cohortSlug: null, instances: [bad] };
    const bundle: CohortBundle = { ...unsigned, cohortHash: await computeCohortHash(unsigned) };
    await expectBundleCode(verifyCohortBundle(bundle), 'BAD_FUNDING_KEY');
  });
});
