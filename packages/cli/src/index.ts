#!/usr/bin/env node
import { Parano1dClient } from '@cadence/core';

import {
  formatInspectNode,
  parseInspectArgs,
  runInspectNode,
} from './cli.js';

const USAGE = `cadence — proof-native treasury releases for Parano1d

Usage:
  cadence inspect-node [--rpc <url>] [--json] [--timeout <seconds>]

Default RPC: http://127.0.0.1:9601 (override with --rpc, NOID_RPC, or CADENCE_RPC_URL)`;

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === '--help' || command === '-h') {
    console.log(USAGE);
    return 0;
  }
  if (command !== 'inspect-node') {
    console.error(`unknown command: ${command}\n\n${USAGE}`);
    return 1;
  }
  const args = parseInspectArgs(rest);
  const client = new Parano1dClient({ baseUrl: args.rpcUrl, timeoutMs: args.timeoutMs });
  const result = await runInspectNode(client, args.rpcUrl);
  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(formatInspectNode(result));
  }
  return 0;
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
