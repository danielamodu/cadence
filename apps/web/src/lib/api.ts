import { formatMicroToNoid, type CadenceEvidenceBundle } from '@cadence/core';

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '';

export interface HealthResponse {
  ok: boolean;
  service: string;
  node: {
    online: boolean;
    height?: number;
    bestHash?: string;
    synced?: boolean | null;
    syncStage?: string | null;
    reorgDetected?: boolean;
    degradedMode?: boolean;
    error?: string;
  };
}

export interface CohortListItem {
  slug: string;
  cohortHash: string;
  name: string;
  description: string;
  tokenId: string | null;
  selfDeclaredToken: boolean;
  createdAt: string;
  summary: {
    confirmedLockedMicronoid: string;
    confirmedCount: number;
    unfundedCount: number;
    closedCount: number;
    totalInstances: number;
  };
}

export interface CohortListResponse {
  nodeOnline: boolean;
  degradedSnapshot: boolean;
  currentHeight: number | null;
  cohorts: CohortListItem[];
}

export interface CohortDetailInstance {
  id: number;
  label: string;
  role: string;
  mode: 'CUSTOM_ABI3' | 'STANDARD_TEMPLATE';
  commitmentAddress: string;
  initialOpeningHex: string;
  successorOpeningHexes: string[];
  latestOpeningHex: string;
  funding: {
    slotIndex: number;
    creationId: string;
    amountMicronoid: string;
  } | null;
  fundingStatus: 'UNFUNDED' | 'CONFIRMED_LOCKED' | 'CLOSED';
  liveState: {
    status: string;
    amountMicronoid: string;
    snapshotFallback: boolean;
    observedHeight: number | null;
    observedAt: string | null;
  };
  duplicateCommitmentWarning: boolean;
  deadlineAudit: {
    deadlineHeight: string;
    nextDueHeight: string;
    releasedMicronoid: string;
    earlyRecoveryOverride: boolean;
    earliestUnlockHeight: string;
    claimCanClose: boolean;
    recoveryCanClose: boolean;
  };
  receipts: Array<{
    seq: number;
    txid: string;
    height: number | null;
    successorOpeningHex: string | null;
    terminal: boolean;
    outputSlotIndex: number | null;
    outputCreationId: string | null;
    receiptHex: string;
    verifiedAt: string;
  }>;
}

export interface CohortDetailResponse {
  nodeOnline: boolean;
  degradedSnapshot: boolean;
  currentHeight: number | null;
  cohort: {
    slug: string;
    cohortHash: string;
    name: string;
    description: string;
    tokenId: string | null;
    selfDeclaredToken: boolean;
    createdAt: string;
  };
  summary: {
    confirmedLockedMicronoid: string;
    totalReleasedMicronoid: string;
    confirmedCount: number;
    unfundedCount: number;
    closedCount: number;
    duplicateCommitmentWarnings: string[];
  };
  tokenFinance: {
    lifecycle: string;
    assetId: string;
    initialSupplyUnits?: string;
    reserveMicronoid?: string;
    backingPerWholeTokenMicronoid?: string;
    curveProgressBps?: number;
    curveCashMicronoid?: string;
  } | null;
  instances: CohortDetailInstance[];
}

export interface VerifyBundleResponse {
  historical: {
    status: 'VALID' | 'INVALID' | 'ERROR';
    issues: string[];
    transitionsChecked: number;
    latestCommitmentAddress: string | null;
    latestOpeningHex: string | null;
  };
  liveState: {
    status: 'UNSPENT' | 'SPENT_CLOSED' | 'SPENT_UNTRACKED' | 'UNKNOWN_OFFLINE';
    details: string[];
  };
}

export function formatNoid(micronoid: string | bigint): string {
  try {
    const val = typeof micronoid === 'bigint' ? micronoid : BigInt(micronoid);
    return `${formatMicroToNoid(val)} NOID`;
  } catch {
    return '0 NOID';
  }
}

export function shortHex(value: string, head = 10, tail = 8): string {
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export function estimateBlocksEta(blocksDelta: number): string {
  if (blocksDelta <= 0) return 'now';
  const mins = Math.round((blocksDelta * 30) / 60);
  if (mins < 60) return `~${mins}m (est., 30s/block)`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  if (hrs < 48) return `~${hrs}h ${rem}m (est.)`;
  const days = (hrs / 24).toFixed(1);
  return `~${days}d (est.)`;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch(`${API_BASE}/api/health`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as HealthResponse;
}

export async function fetchCohorts(): Promise<CohortListResponse> {
  const res = await fetch(`${API_BASE}/api/cohorts`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as CohortListResponse;
}

export async function fetchCohortDetail(slug: string): Promise<CohortDetailResponse> {
  const res = await fetch(`${API_BASE}/api/cohorts/${encodeURIComponent(slug)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as CohortDetailResponse;
}

export async function verifyEvidenceBundleApi(
  bundle: CadenceEvidenceBundle,
): Promise<VerifyBundleResponse> {
  const res = await fetch(`${API_BASE}/api/verify-bundle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bundle),
  });
  const data = (await res.json()) as VerifyBundleResponse & { error?: string; message?: string };
  if (!res.ok) {
    throw new Error(data.message ?? data.error ?? `HTTP ${res.status}`);
  }
  return data;
}

export async function registerCohortApi(payload: unknown): Promise<{
  ok: boolean;
  slug: string;
  cohortHash: string;
}> {
  const res = await fetch(`${API_BASE}/api/cohorts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { ok?: boolean; slug?: string; cohortHash?: string; message?: string };
  if (!res.ok) throw new Error(data.message ?? `HTTP ${res.status}`);
  return { ok: true, slug: data.slug!, cohortHash: data.cohortHash! };
}

export function exportCohortUrl(slug: string): string {
  return `${API_BASE}/api/cohorts/${encodeURIComponent(slug)}/export`;
}
