import { describe, expect, it } from 'vitest';

import {
  Parano1dClient,
  Parano1dRpcError,
  Parano1dTransportError,
  isReorg,
  type FetchFn,
} from '../src/rpc/client.js';

// Recorded shapes from the live WSL2 mainnet node (T0.3 probe, docs/traces/t03_fullprobe.json).
const CHAIN_INFO = {
  height: 447443,
  best_hash: '40f7ba3a944eea43f79d139988c11c775a071fb90931ce7b260b1782911799d2',
  difficulty_target: '631d90476b20a79d2275214ec61a5ee3cb2e2bebde58f1a413dd0f0000000000',
  active_slot_count: 90124,
  log_slots: 24,
  circulating_supply_micronoid: '14299741357500',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function clientWith(fetchFn: FetchFn): Parano1dClient {
  return new Parano1dClient({ baseUrl: 'http://127.0.0.1:9601', timeoutMs: 1_000, fetchFn });
}

describe('Parano1dClient.call', () => {
  it('sends paranoid_-prefixed positional params and unwraps result', async () => {
    let seen: { url: string; body: string } | undefined;
    const fetchFn: FetchFn = async (url, init) => {
      seen = { url, body: String(init.body ?? '') };
      return jsonResponse({ jsonrpc: '2.0', id: 1, result: CHAIN_INFO });
    };
    const client = clientWith(fetchFn);
    const info = await client.getChainInfo();
    expect(info.height).toBe(447443);
    const sent = JSON.parse(seen?.body ?? '{}') as { method: string; params: unknown[] };
    expect(sent.method).toBe('paranoid_getChainInfo');
    expect(sent.params).toEqual([]);
    expect(seen?.url).toBe('http://127.0.0.1:9601');
  });

  it('blockCount converts to bigint', async () => {
    const fetchFn: FetchFn = async () =>
      jsonResponse({ jsonrpc: '2.0', id: 1, result: 447443 });
    await expect(clientWith(fetchFn).blockCount()).resolves.toBe(447443n);
  });

  it('createObject sends the exact definition positionally', async () => {
    let sentBody = '';
    const fetchFn: FetchFn = async (_url, init) => {
      sentBody = String(init.body ?? '');
      return jsonResponse({ jsonrpc: '2.0', id: 1, result: { address: 'o1abc' } });
    };
    const client = clientWith(fetchFn);
    await client.createObject({
      kind: 'tranche_vesting',
      beneficiary: 'o1beneficiary',
      first_unlock_height: 447500,
      period_blocks: 1000,
      tranche_micronoid: 1_000_000,
      mature_at: 547400,
      max_fee_micronoid: 1_000_000,
    });
    const sent = JSON.parse(sentBody) as { method: string; params: unknown[] };
    expect(sent.method).toBe('paranoid_createObject');
    expect(sent.params[0]).toMatchObject({ kind: 'tranche_vesting', mature_at: 547400 });
  });

  it('maps JSON-RPC error objects to Parano1dRpcError with code/data', async () => {
    const fetchFn: FetchFn = async () =>
      jsonResponse({
        jsonrpc: '2.0',
        id: 1,
        error: { code: -32011, message: 'InputLimitExceeded', data: { max_inputs: 504 } },
      });
    await expect(clientWith(fetchFn).getChainInfo()).rejects.toMatchObject({
      name: 'Parano1dRpcError',
      code: -32011,
      message: 'InputLimitExceeded',
    });
    await expect(clientWith(fetchFn).getChainInfo()).rejects.toBeInstanceOf(Parano1dRpcError);
  });

  it('maps HTTP failures to Parano1dTransportError', async () => {
    const fetchFn: FetchFn = async () => new Response('', { status: 403 });
    await expect(clientWith(fetchFn).getChainInfo()).rejects.toBeInstanceOf(
      Parano1dTransportError,
    );
  });

  it('times out via AbortController and flags timedOut', async () => {
    const fetchFn: FetchFn = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    const client = new Parano1dClient({
      baseUrl: 'http://127.0.0.1:9601',
      timeoutMs: 10,
      fetchFn,
    });
    await expect(client.getChainInfo()).rejects.toMatchObject({
      name: 'Parano1dTransportError',
      timedOut: true,
    });
  });
});

describe('tip tracking', () => {
  it('detects reorgs: same height different hash, or height regression', () => {
    const a = { height: 100n, hash: 'aa' };
    expect(isReorg(a, { height: 100n, hash: 'aa' })).toBe(false);
    expect(isReorg(a, { height: 101n, hash: 'bb' })).toBe(false);
    expect(isReorg(a, { height: 100n, hash: 'bb' })).toBe(true);
    expect(isReorg(a, { height: 99n, hash: 'cc' })).toBe(true);
  });

  it('getTip reads height as bigint + hash from getChainInfo', async () => {
    const fetchFn: FetchFn = async () =>
      jsonResponse({ jsonrpc: '2.0', id: 1, result: CHAIN_INFO });
    const tip = await clientWith(fetchFn).getTip();
    expect(tip.height).toBe(447443n);
    expect(tip.hash).toBe(CHAIN_INFO.best_hash);
  });
});
