import type {
  ChainInfo,
  NativeProtocolInfo,
  NodeStatus,
  ObjectProtocolInfo,
  Parano1dClient,
} from '@cadence/core';

export interface InspectNodeResult {
  rpcUrl: string;
  chain: ChainInfo;
  nodeStatus: NodeStatus;
  contractProtocol: ObjectProtocolInfo;
  nativeProtocol: NativeProtocolInfo;
}

export interface InspectArgs {
  rpcUrl: string;
  json: boolean;
  timeoutMs: number;
}

export const DEFAULT_RPC_URL = 'http://127.0.0.1:9601';

export function resolveRpcUrl(
  flagValue: string | undefined,
  env: Record<string, string | undefined> = process.env,
): string {
  return flagValue ?? env.NOID_RPC ?? env.CADENCE_RPC_URL ?? DEFAULT_RPC_URL;
}

export function parseInspectArgs(
  argv: string[],
  env: Record<string, string | undefined> = process.env,
): InspectArgs {
  let rpcFlag: string | undefined;
  let json = false;
  let timeoutMs = 60_000;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json' || arg === '-j') {
      json = true;
    } else if (arg === '--rpc' || arg === '-r') {
      rpcFlag = argv[++i];
      if (!rpcFlag) throw new Error('--rpc requires a URL value');
    } else if (arg === '--timeout') {
      const raw = argv[++i];
      const seconds = Number(raw);
      if (!raw || !Number.isFinite(seconds) || seconds <= 0) {
        throw new Error('--timeout requires a positive number of seconds');
      }
      timeoutMs = Math.floor(seconds * 1_000);
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return { rpcUrl: resolveRpcUrl(rpcFlag, env), json, timeoutMs };
}

export async function runInspectNode(
  client: Parano1dClient,
  rpcUrl: string,
): Promise<InspectNodeResult> {
  const [chain, nodeStatus, contractProtocol, nativeProtocol] = await Promise.all([
    client.getChainInfo(),
    client.getNodeStatus(),
    client.getContractProtocol(),
    client.getNativeProtocol(),
  ]);
  return { rpcUrl, chain, nodeStatus, contractProtocol, nativeProtocol };
}

export function formatInspectNode(result: InspectNodeResult): string {
  const { rpcUrl, chain, nodeStatus, contractProtocol, nativeProtocol } = result;
  const classes = contractProtocol.classes
    .map((c) => `${c.class} ${c.pages}p/${c.live_inputs}i/${c.contract_calls}c`)
    .join(' · ');
  return [
    `Cadence inspect-node`,
    `RPC:            ${rpcUrl}`,
    `Height:         ${chain.height}`,
    `Best hash:      ${chain.best_hash}`,
    `Active slots:   ${chain.active_slot_count} (log_slots=${chain.log_slots})`,
    `Sync:           stage=${nodeStatus.sync_stage} synced=${nodeStatus.synced} backend=${nodeStatus.backend}`,
    `Contract ABI:   v${contractProtocol.abi_version} instructions=${contractProtocol.instructions} persistent=${contractProtocol.persistent_registers} runtime=${contractProtocol.runtime_available} activation=${contractProtocol.activation_height ?? 'n/a'}`,
    `Contract classes: ${classes}`,
    `Native finance: activation=${nativeProtocol.activation_height ?? 'n/a'} runtime=${nativeProtocol.runtime_available} decimals=${nativeProtocol.token_decimals} min_whole_tokens=${nativeProtocol.minimum_launch_whole_tokens} min_backing_micronoid_per_whole_token=${nativeProtocol.minimum_backing_micronoid_per_whole_token}`,
  ].join('\n');
}
