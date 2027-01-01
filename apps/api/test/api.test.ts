import { describe, expect, it, afterEach } from 'vitest';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  Parano1dClient,
  Parano1dRpcError,
  Parano1dTransportError,
  createCohortBundle,
  type CadenceEvidenceBundle,
} from '@cadence/core';
import { CadenceDb, createApiApp, MAX_VERIFY_BODY_BYTES } from '../src/index.js';

// Load real live-validated openings from Milestone 2 trace (docs/traces/t22_live_createobject.json)
const t22Trace = JSON.parse(
  readFileSync(
    resolve(import.meta.dirname, '../../../docs/traces/t22_live_createobject.json'),
    'utf8',
  ),
) as {
  walletAddress: string;
  template: { address: string; opening_hex: string };
  custom: { address: string; opening_hex: string };
};

interface MockRpcState {
  online: boolean;
  height: number;
  bestHash: string;
  slots: Map<number, { value: number; creation_id: number; owner: string; empty: boolean }>;
  validReceiptHexes: Set<string>;
}

function makeMockRpc(state: MockRpcState): Parano1dClient {
  const client = new Parano1dClient({ baseUrl: 'http://127.0.0.1:19999' });

  client.getChainInfo = async () => {
    if (!state.online) throw new Parano1dTransportError('paranoid_getChainInfo', 'node offline');
    return {
      height: state.height,
      best_hash: state.bestHash,
      difficulty_target: '00'.repeat(32),
      active_slot_count: 100,
      log_slots: 24,
      circulating_supply_micronoid: '14000000000000',
    };
  };

  client.getNodeStatus = async () => {
    if (!state.online) throw new Parano1dTransportError('paranoid_getNodeStatus', 'node offline');
    return {
      synced: true,
      sync_stage: 'tip',
      mining: false,
      mining_ready: false,
      mining_confirmed_peers: 8,
      mining_required_peers: 1,
      isolated_mining: false,
      backend: 'pclmul',
      available_threads: 4,
      worker_threads: 4,
    };
  };

  client.getSlot = async (slotIndex: number) => {
    if (!state.online) throw new Parano1dTransportError('paranoid_getSlot', 'node offline');
    const found = state.slots.get(slotIndex);
    if (!found) {
      return { slot_index: slotIndex, value: 0, creation_id: 0, owner: '', empty: true };
    }
    return { slot_index: slotIndex, ...found };
  };

  client.getObjectInstances = async () => {
    if (!state.online) throw new Parano1dTransportError('paranoid_getObjectInstances', 'node offline');
    return {
      address: t22Trace.custom.address,
      height: state.height,
      tip_hash: state.bestHash,
      slots: [
        { slot_index: 12, value: 1_000_000, creation_id: 9001, owner: t22Trace.custom.address, empty: false },
      ],
      next_slot: null,
    };
  };

  client.verifyObjectReceipt = async (receiptHex: string) => {
    if (!state.online) throw new Parano1dTransportError('paranoid_verifyObjectReceipt', 'node offline');
    if (!state.validReceiptHexes.has(receiptHex)) {
      throw new Parano1dRpcError('paranoid_verifyObjectReceipt', -32000, 'invalid receipt encoding');
    }
    return {
      valid: true,
      txid: 'aa'.repeat(32),
      height: 447500,
      block_hash: 'bb'.repeat(32),
      terminal: true,
      original_address: t22Trace.custom.address,
      original_opening_hex: t22Trace.custom.opening_hex,
      successor_address: null,
      successor_opening_hex: null,
    } as never;
  };

  return client;
}

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('Cadence Hono API (T4.1)', () => {
  it('GET /api/health reports online node and degrades cleanly when offline', async () => {
    const state: MockRpcState = {
      online: true,
      height: 447500,
      bestHash: '11'.repeat(32),
      slots: new Map(),
      validReceiptHexes: new Set(),
    };
    const db = new CadenceDb(':memory:');
    const app = createApiApp({ db, rpc: makeMockRpc(state) });

    const r1 = await app.request('/api/health');
    expect(r1.status).toBe(200);
    const j1 = (await r1.json()) as { ok: boolean; node: { online: boolean; height: number } };
    expect(j1.ok).toBe(true);
    expect(j1.node.online).toBe(true);
    expect(j1.node.height).toBe(447500);

    state.online = false;
    const r2 = await app.request('/api/health');
    expect(r2.status).toBe(200);
    const j2 = (await r2.json()) as { ok: boolean; node: { online: boolean; degradedMode: boolean } };
    expect(j2.ok).toBe(true);
    expect(j2.node.online).toBe(false);
    expect(j2.node.degradedMode).toBe(true);
    db.close();
  });

  it('POST/GET /api/cohorts enforces cohort_hash, excludes UNFUNDED from totals, rejects duplicate (slot, creation_id), and survives RPC downtime', async () => {
    const state: MockRpcState = {
      online: true,
      height: 447500,
      bestHash: '22'.repeat(32),
      slots: new Map([
        [12, { value: 5_000_000, creation_id: 9001, owner: t22Trace.custom.address, empty: false }],
      ]),
      validReceiptHexes: new Set(),
    };
    const db = new CadenceDb(':memory:');
    const app = createApiApp({ db, rpc: makeMockRpc(state) });

    // Create cohort with 1 funded + 1 unfunded instance
    const postRes = await app.request('/api/cohorts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Alpha Launch Treasury',
        slug: 'alpha-launch',
        description: 'Staggered NOID commitments',
        tokenId: null,
        instances: [
          {
            label: 'Core Team',
            mode: 'CUSTOM_ABI3',
            commitmentAddress: t22Trace.custom.address,
            initialOpeningHex: t22Trace.custom.opening_hex,
            funding: { slotIndex: 12, creationId: '9001', amountMicronoid: '5000000' },
          },
          {
            label: 'Planned Grants (Unfunded)',
            mode: 'STANDARD_TEMPLATE',
            commitmentAddress: t22Trace.template.address,
            initialOpeningHex: t22Trace.template.opening_hex,
            funding: null,
          },
        ],
      }),
    });
    expect(postRes.status).toBe(201);
    const created = (await postRes.json()) as { cohortHash: string; selfDeclaredToken: boolean };
    expect(created.cohortHash).toMatch(/^[0-9a-f]{64}$/);
    expect(created.selfDeclaredToken).toBe(true);

    // Duplicate (slot_index, creation_id) across another cohort must be rejected (409)
    const dupRes = await app.request('/api/cohorts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Duplicate Attempt',
        slug: 'dup-attempt',
        instances: [
          {
            label: 'Copied',
            mode: 'CUSTOM_ABI3',
            commitmentAddress: t22Trace.custom.address,
            initialOpeningHex: t22Trace.custom.opening_hex,
            funding: { slotIndex: 12, creationId: '9001', amountMicronoid: '5000000' },
          },
        ],
      }),
    });
    expect(dupRes.status).toBe(409);

    // Live read caches snapshot and excludes UNFUNDED from confirmedLockedMicronoid
    const liveRes = await app.request('/api/cohorts/alpha-launch');
    expect(liveRes.status).toBe(200);
    const liveJson = (await liveRes.json()) as {
      nodeOnline: boolean;
      degradedSnapshot: boolean;
      summary: { confirmedLockedMicronoid: string; confirmedCount: number; unfundedCount: number };
      instances: Array<{ label: string; liveState: { status: string; snapshotFallback: boolean } }>;
    };
    expect(liveJson.nodeOnline).toBe(true);
    expect(liveJson.degradedSnapshot).toBe(false);
    expect(liveJson.summary.confirmedLockedMicronoid).toBe('5000000');
    expect(liveJson.summary.confirmedCount).toBe(1);
    expect(liveJson.summary.unfundedCount).toBe(1);
    expect(liveJson.instances[0]!.liveState.status).toBe('UNSPENT');
    expect(liveJson.instances[1]!.liveState.status).toBe('UNFUNDED');

    // Simulate RPC downtime -> MUST return HTTP 200 with cached snapshot fallback, never 500!
    state.online = false;
    const offlineRes = await app.request('/api/cohorts/alpha-launch');
    expect(offlineRes.status).toBe(200);
    const offJson = (await offlineRes.json()) as {
      nodeOnline: boolean;
      degradedSnapshot: boolean;
      instances: Array<{ liveState: { status: string; snapshotFallback: boolean; observedHeight: number } }>;
    };
    expect(offJson.nodeOnline).toBe(false);
    expect(offJson.degradedSnapshot).toBe(true);
    expect(offJson.instances[0]!.liveState.status).toBe('UNSPENT');
    expect(offJson.instances[0]!.liveState.snapshotFallback).toBe(true);
    expect(offJson.instances[0]!.liveState.observedHeight).toBe(447500);

    // Export pack works even while node is offline
    const expRes = await app.request('/api/cohorts/alpha-launch/export');
    expect(expRes.status).toBe(200);
    const expJson = (await expRes.json()) as { cohort: { cohortHash: string }; evidenceBundles: unknown[] };
    expect(expJson.cohort.cohortHash).toBe(created.cohortHash);
    expect(expJson.evidenceBundles).toHaveLength(2);

    db.close();
  });

  it('POST /api/verify-bundle rejects oversized (>256KB) and >64 receipt bundles, and verifies valid/tampered/offline cleanly', async () => {
    const state: MockRpcState = {
      online: true,
      height: 447500,
      bestHash: '33'.repeat(32),
      slots: new Map([
        [12, { value: 5_000_000, creation_id: 9001, owner: t22Trace.custom.address, empty: false }],
      ]),
      validReceiptHexes: new Set(['deadbeef']),
    };
    const db = new CadenceDb(':memory:');
    const app = createApiApp({ db, rpc: makeMockRpc(state) });

    // Oversized payload -> 413
    const huge = ' '.repeat(MAX_VERIFY_BODY_BYTES + 100);
    const rHuge = await app.request('/api/verify-bundle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: huge,
    });
    expect(rHuge.status).toBe(413);

    // >64 transitions -> 400 TOO_MANY_RECEIPTS
    const tooMany: CadenceEvidenceBundle = {
      formatVersion: 1,
      cohortHash: null,
      cohortSlug: null,
      mode: 'CUSTOM_ABI3',
      commitmentAddress: t22Trace.custom.address,
      initialOpeningHex: t22Trace.custom.opening_hex,
      funding: { slotIndex: 12, creationId: '9001' },
      transitions: Array.from({ length: 65 }, (_, i) => ({
        seq: i + 1,
        txid: 'aa'.repeat(32),
        receiptHex: 'deadbeef',
        successorOpeningHex: t22Trace.custom.opening_hex,
        terminal: false,
      })),
      observedHeight: 447500,
    };
    const rMany = await app.request('/api/verify-bundle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(tooMany),
    });
    expect(rMany.status).toBe(400);

    // Valid bundle (0 transitions, funded unspent) -> VALID + UNSPENT
    const unspentBundle: CadenceEvidenceBundle = {
      formatVersion: 1,
      cohortHash: null,
      cohortSlug: null,
      mode: 'CUSTOM_ABI3',
      commitmentAddress: t22Trace.custom.address,
      initialOpeningHex: t22Trace.custom.opening_hex,
      funding: { slotIndex: 12, creationId: '9001' },
      transitions: [],
      observedHeight: 447500,
    };
    const rValid = await app.request('/api/verify-bundle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(unspentBundle),
    });
    expect(rValid.status).toBe(200);
    const jValid = (await rValid.json()) as {
      historical: { status: string };
      liveState: { status: string };
    };
    expect(jValid.historical.status).toBe('VALID');
    expect(jValid.liveState.status).toBe('UNSPENT');

    // Tampered receipt -> INVALID
    const tamperedBundle: CadenceEvidenceBundle = {
      ...unspentBundle,
      transitions: [
        {
          seq: 1,
          txid: 'aa'.repeat(32),
          receiptHex: 'badc0ffee0',
          successorOpeningHex: null,
          terminal: true,
        },
      ],
    };
    const rTampered = await app.request('/api/verify-bundle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(tamperedBundle),
    });
    expect(rTampered.status).toBe(200);
    const jTampered = (await rTampered.json()) as { historical: { status: string } };
    expect(jTampered.historical.status).toBe('INVALID');

    // Offline node -> historical VALID (0 transitions), liveState UNKNOWN_OFFLINE
    state.online = false;
    const rOff = await app.request('/api/verify-bundle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(unspentBundle),
    });
    expect(rOff.status).toBe(200);
    const jOff = (await rOff.json()) as {
      historical: { status: string };
      liveState: { status: string };
    };
    expect(jOff.historical.status).toBe('VALID');
    expect(jOff.liveState.status).toBe('UNKNOWN_OFFLINE');

    db.close();
  });

  it('boot-time idempotent seeding populates fresh SQLite DB and skips duplicates on restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cadence-api-test-'));
    tempDirs.push(dir);
    const bundlePath = join(dir, 'showcase.bundle.json');
    const dbPath = join(dir, 'cadence.db');

    const cohort = await createCohortBundle(
      [
        {
          label: 'Showcase Core',
          mode: 'CUSTOM_ABI3',
          commitmentAddress: t22Trace.custom.address,
          initialOpeningHex: t22Trace.custom.opening_hex,
          successorOpeningHexes: [],
          funding: { slotIndex: 7, creationId: '777', amountMicronoid: '2000000' },
          status: 'funded',
        },
      ],
      'cadence-showcase',
    );

    writeFileSync(
      bundlePath,
      JSON.stringify({
        name: 'Cadence Showcase',
        description: 'Boot-seeded showcase cohort',
        cohort,
        initialSnapshots: [
          {
            label: 'Showcase Core',
            status: 'UNSPENT',
            amountMicronoid: '2000000',
            observedHeight: 447500,
          },
        ],
      }),
    );

    const db1 = new CadenceDb(dbPath);
    const first = await db1.seedFromShowcaseFile(bundlePath);
    expect(first).toEqual({ seeded: true, slug: 'cadence-showcase' });
    db1.close();

    // Simulate container restart on same persistent volume
    const db2 = new CadenceDb(dbPath);
    const second = await db2.seedFromShowcaseFile(bundlePath);
    expect(second).toEqual({ seeded: false, slug: 'cadence-showcase' });
    expect(db2.listCohorts()).toHaveLength(1);
    db2.close();
  });
});
