#!/usr/bin/env node
import { readFileSync } from 'node:fs';

import { Parano1dClient, parseCadenceEvidenceBundle } from '@cadence/core';

import {
  bundleVerifyExitCode,
  formatBundleVerification,
  formatInspectNode,
  parseBundleVerifyArgs,
  parseInspectArgs,
  runBundleVerify,
  runInspectNode,
} from './cli.js';

const USAGE = `cadence — proof-native treasury releases for Parano1d

Usage:
  cadence inspect-node [--rpc <url>] [--json] [--timeout <seconds>]
  cadence bundle verify <file> [--rpc <url>] [--json] [--timeout <seconds>]

Default RPC: http://127.0.0.1:9601 (override with --rpc, NOID_RPC, or CADENCE_RPC_URL)
bundle verify exit codes: 0 = historical VALID, 1 = INVALID, 2 = ERROR`;

async function main(argv: string[]): Promise<number> {
  const [command, subcommand, ...rest] = argv;
  if (!command || command === '--help' || command === '-h') {
    console.log(USAGE);
    return 0;
  }

  if (command === 'inspect-node') {
    const args = parseInspectArgs(argv.slice(1));
    const client = new Parano1dClient({ baseUrl: args.rpcUrl, timeoutMs: args.timeoutMs });
    const result = await runInspectNode(client, args.rpcUrl);
    if (args.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(formatInspectNode(result));
    }
    return 0;
  }

  if (command === 'bundle' && subcommand === 'verify') {
    const args = parseBundleVerifyArgs(rest, process.env);
    const bundle = parseCadenceEvidenceBundle(readFileSync(args.file, 'utf8'));
    const client = new Parano1dClient({ baseUrl: args.rpcUrl, timeoutMs: args.timeoutMs });
    const result = await runBundleVerify(client, bundle);
    if (args.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(formatBundleVerification(bundle, result));
    }
    return bundleVerifyExitCode(result);
  }

  console.error(`unknown command: ${argv.join(' ')}\n\n${USAGE}`);
  return 1;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  },
);
