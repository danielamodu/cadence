import { describe, expect, it } from 'vitest';

import {
  bundleVerifyExitCode,
  formatBundleVerification,
  formatInspectNode,
  parseBundleVerifyArgs,
  parseInspectArgs,
  resolveRpcUrl,
  type InspectNodeResult,
} from '../src/cli.js';

describe('parseInspectArgs', () => {
  it('defaults to loopback RPC, env overrides, flag wins', () => {
    expect(parseInspectArgs([]).rpcUrl).toBe('http://127.0.0.1:9601');
    expect(parseInspectArgs([], { NOID_RPC: 'http://127.0.0.1:9701' }).rpcUrl).toBe(
      'http://127.0.0.1:9701',
    );
    expect(
      parseInspectArgs(['--rpc', 'http://127.0.0.1:9801'], { NOID_RPC: 'http://x' }).rpcUrl,
    ).toBe('http://127.0.0.1:9801');
    expect(resolveRpcUrl(undefined, {})).toBe('http://127.0.0.1:9601');
  });

  it('parses --json and --timeout', () => {
    const args = parseInspectArgs(['--json', '--timeout', '5']);
    expect(args.json).toBe(true);
    expect(args.timeoutMs).toBe(5_000);
  });

  it('rejects unknown flags and missing values', () => {
    expect(() => parseInspectArgs(['--bogus'])).toThrow(/unknown argument/);
    expect(() => parseInspectArgs(['--rpc'])).toThrow(/requires a URL/);
    expect(() => parseInspectArgs(['--timeout', '0'])).toThrow(/positive/);
  });
});

describe('bundle verify args + format', () => {
  it('parses file, --rpc, --json, --timeout; requires file', () => {
    const args = parseBundleVerifyArgs(['my.bundle.json', '--json', '--timeout', '10'], {});
    expect(args.file).toBe('my.bundle.json');
    expect(args.json).toBe(true);
    expect(args.timeoutMs).toBe(10_000);
    expect(args.rpcUrl).toBe('http://127.0.0.1:9601');
    expect(() => parseBundleVerifyArgs([])).toThrow(/requires a bundle file/);
    expect(() => parseBundleVerifyArgs(['a.json', 'b.json'])).toThrow(/extra argument/);
  });

  it('formats strictly separated verdicts and maps exit codes', () => {
    const bundle = {
      mode: 'CUSTOM_ABI3' as const,
      commitmentAddress: 'o1abc',
      transitions: [],
    } as never;
    const valid = {
      historical: { status: 'VALID' as const, issues: [], transitionsChecked: 0, latestCommitmentAddress: 'o1xyz', latestOpeningHex: 'aa' },
      liveState: { status: 'UNSPENT' as const, details: ['live'] },
    };
    const text = formatBundleVerification(bundle, valid);
    expect(text).toContain('Historical & Lineage: VALID');
    expect(text).toContain('Live State: UNSPENT');
    expect(bundleVerifyExitCode(valid)).toBe(0);
    expect(
      bundleVerifyExitCode({
        historical: { ...valid.historical, status: 'INVALID' as const },
        liveState: valid.liveState,
      }),
    ).toBe(1);
    expect(
      bundleVerifyExitCode({
        historical: { ...valid.historical, status: 'ERROR' as const },
        liveState: valid.liveState,
      }),
    ).toBe(2);
  });
});

describe('formatInspectNode', () => {
  it('renders height, abi, classes and native activation', () => {
    const result: InspectNodeResult = {
      rpcUrl: 'http://127.0.0.1:9601',
      chain: {
        height: 447443,
        best_hash: 'abc123',
        difficulty_target: '00',
        active_slot_count: 90124,
        log_slots: 24,
        circulating_supply_micronoid: '14299741357500',
      },
      nodeStatus: {
        synced: true,
        sync_stage: 'tip',
        mining: false,
        mining_ready: false,
        mining_confirmed_peers: 9,
        mining_required_peers: 1,
        isolated_mining: false,
        backend: 'pclmul',
        available_threads: 4,
        worker_threads: 4,
      },
      contractProtocol: {
        tip_height: 447443,
        activation_height: 210537,
        active_at_next_block: true,
        runtime_available: true,
        next_block_time_seconds: 30,
        abi_version: 3,
        instructions: 16,
        persistent_registers: 2,
        classes: [{ class: 'small', pages: 63, live_inputs: 504, contract_calls: 63 }],
      },
      nativeProtocol: {
        tip_height: 447443,
        activation_height: 279370,
        active_at_next_block: true,
        runtime_available: true,
        initial_creator_purchase: true,
        nft_batch_limit: 122,
        token_decimals: 6,
        minimum_launch_whole_tokens: '100000',
        maximum_launch_whole_tokens: '10248191152',
        minimum_backing_micronoid_per_whole_token: '1000',
        pages: 63,
        headers: 5,
        actions: 128,
        markets: 4,
        trade_policies: 48,
        trade_funding_inputs: 64,
      },
    };
    const text = formatInspectNode(result);
    expect(text).toContain('Height:         447443');
    expect(text).toContain('v3');
    expect(text).toContain('small 63p/504i/63c');
    expect(text).toContain('min_backing_micronoid_per_whole_token=1000');
  });
});
