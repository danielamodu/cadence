/**
 * Cadence Hono API (SPEC F3/F4, ARCHITECTURE SS2.3, T4.1).
 *
 * Stateless-first verification + non-consensus cohort index co-located with
 * a Parano1d node over TCP loopback (local-owner scope per DECISIONS D4/D5).
 * Zero private keys; graceful degraded snapshot reads when node RPC is offline.
 */

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import {
  BundleError,
  MIN_CLAIM_WINDOW_BLOCKS,
  Parano1dClient,
  Parano1dTransportError,
  computeCohortHash,
  decodeBech32mAddress,
  decodeOpeningHex,
  fetchTokenFinance,
  isReorg,
  parseDecimalU64String,
  validateCadenceEvidenceBundle,
  verifyBundle,
  type CadenceEvidenceBundle,
  type CohortBundle,
  type CohortInstanceRecord,
  type ProgramMode,
  type TipSnapshot,
  type TokenFinanceState,
} from '@cadence/core';
import { CadenceDb, type FundingStatus, type InstanceRow } from './db.js';

export const MAX_VERIFY_BODY_BYTES = 256 * 1024; // 256 KiB
export const MAX_VERIFY_RECEIPTS = 64;
export const MAX_COHORT_BODY_BYTES = 512 * 1024;

export interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
}

export interface ApiDeps {
  db: CadenceDb;
  rpc: Parano1dClient;
  corsOrigin?: string;
  rateLimit?: RateLimitConfig;
}

class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly maxRequests: number;

  constructor(config: RateLimitConfig) {
    this.windowMs = config.windowMs;
    this.maxRequests = config.maxRequests;
  }

  allow(key: string): boolean {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    const prev = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (prev.length >= this.maxRequests) {
      this.hits.set(key, prev);
      return false;
    }
    prev.push(now);
    this.hits.set(key, prev);
    return true;
  }
}

interface StoredOpeningPayload {
  initialOpeningHex: string;
  successorOpeningHexes: string[];
}

function parseStoredOpening(row: InstanceRow): StoredOpeningPayload {
  try {
    const parsed = JSON.parse(row.opening_json) as Partial<StoredOpeningPayload>;
    if (typeof parsed.initialOpeningHex === 'string') {
      return {
        initialOpeningHex: parsed.initialOpeningHex,
        successorOpeningHexes: Array.isArray(parsed.successorOpeningHexes)
          ? parsed.successorOpeningHexes
          : [],
      };
    }
  } catch {
    // fall through
  }
  return { initialOpeningHex: row.latest_opening_hex, successorOpeningHexes: [] };
}

function auditDeadline(openingHex: string): {
  deadlineHeight: string;
  nextDueHeight: string;
  releasedMicronoid: string;
  earlyRecoveryOverride: boolean;
  earliestUnlockHeight: string;
  claimCanClose: boolean;
  recoveryCanClose: boolean;
} {
  const d = decodeOpeningHex(openingHex.toLowerCase());
  const nextDue = d.state[1];
  const deadline = d.deadlineHeight;
  const claimCanClose = (d.modesByte & 0x02) !== 0;
  const recoveryCanClose = (d.modesByte & 0x08) !== 0;
  const earlyRecoveryOverride =
    recoveryCanClose && deadline <= nextDue + MIN_CLAIM_WINDOW_BLOCKS;
  const earliestUnlock = deadline < nextDue ? deadline : nextDue;
  return {
    deadlineHeight: deadline.toString(),
    nextDueHeight: nextDue.toString(),
    releasedMicronoid: d.state[0].toString(),
    earlyRecoveryOverride,
    earliestUnlockHeight: earliestUnlock.toString(),
    claimCanClose,
    recoveryCanClose,
  };
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

interface PostCohortBody {
  slug?: string;
  name?: string;
  description?: string;
  tokenId?: string | null;
  instances?: Array<{
    label?: string;
    role?: string;
    mode?: ProgramMode;
    commitmentAddress?: string;
    initialOpeningHex?: string;
    successorOpeningHexes?: string[];
    funding?: {
      slotIndex: number;
      creationId: string;
      amountMicronoid: string;
    } | null;
  }>;
}

export function createApiApp(deps: ApiDeps): Hono {
  const { db, rpc } = deps;
  let lastTip: TipSnapshot | null = null;
  const observeTip = (height: bigint, hash: string): { reorged: boolean; previous: TipSnapshot | null } => {
    const next: TipSnapshot = { height, hash };
    const previous = lastTip;
    const reorged = previous !== null ? isReorg(previous, next) : false;
    lastTip = next;
    return { reorged, previous };
  };
  const writeLimiter = new SlidingWindowLimiter(
    deps.rateLimit ?? { windowMs: 60_000, maxRequests: 30 },
  );

  const app = new Hono();

  app.use(
    '/api/*',
    cors({
      origin: deps.corsOrigin ?? '*',
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      allowHeaders: ['Content-Type'],
    }),
  );

  const clientIp = (req: Request): string =>
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    'local';

  // -------------------------------------------------------------------------
  // GET /api/health
  // -------------------------------------------------------------------------
  app.get('/api/health', async (c) => {
    try {
      const [chain, status] = await Promise.all([
        rpc.getChainInfo(),
        rpc.getNodeStatus().catch(() => null),
      ]);
      const tipUpdate = observeTip(BigInt(chain.height), chain.best_hash);
      return c.json({
        ok: true,
        service: 'cadence-api',
        node: {
          online: true,
          height: chain.height,
          bestHash: chain.best_hash,
          synced: status?.synced ?? null,
          syncStage: status?.sync_stage ?? null,
          reorgDetected: tipUpdate.reorged,
          previousTipHeight:
            tipUpdate.previous !== null ? Number(tipUpdate.previous.height) : null,
        },
      });
    } catch (err) {
      return c.json({
        ok: true,
        service: 'cadence-api',
        node: {
          online: false,
          degradedMode: true,
          error: err instanceof Error ? err.message : String(err),
        },
      });
    }
  });

  // -------------------------------------------------------------------------
  // GET /api/cohorts
  // -------------------------------------------------------------------------
  app.get('/api/cohorts', async (c) => {
    let nodeOnline = true;
    let currentHeight: number | null = null;
    try {
      const chain = await rpc.getChainInfo();
      currentHeight = chain.height;
    } catch {
      nodeOnline = false;
    }

    const cohorts = db.listCohorts().map((cohort) => {
      const instances = db.getInstancesForCohort(cohort.id);
      let confirmedLocked = 0n;
      let confirmedCount = 0;
      let unfundedCount = 0;
      let closedCount = 0;

      for (const inst of instances) {
        if (inst.funding_status === 'CONFIRMED_LOCKED') {
          confirmedCount++;
          confirmedLocked += BigInt(inst.amount_micronoid);
        } else if (inst.funding_status === 'CLOSED') {
          closedCount++;
        } else {
          unfundedCount++;
        }
      }

      return {
        slug: cohort.slug,
        cohortHash: cohort.cohort_hash,
        name: cohort.name,
        description: cohort.description,
        tokenId: cohort.token_id,
        selfDeclaredToken: cohort.self_declared_token === 1,
        createdAt: cohort.created_at,
        summary: {
          confirmedLockedMicronoid: confirmedLocked.toString(),
          confirmedCount,
          unfundedCount,
          closedCount,
          totalInstances: instances.length,
        },
      };
    });

    return c.json({
      nodeOnline,
      degradedSnapshot: !nodeOnline,
      currentHeight,
      cohorts,
    });
  });

  // -------------------------------------------------------------------------
  // GET /api/cohorts/:slug
  // -------------------------------------------------------------------------
  app.get('/api/cohorts/:slug', async (c) => {
    const slug = c.req.param('slug');
    const cohort = db.getCohortBySlug(slug);
    if (!cohort) {
      return c.json({ error: 'COHORT_NOT_FOUND', message: `Cohort '${slug}' not found` }, 404);
    }

    let nodeOnline = true;
    let currentHeight: number | null = null;
    try {
      const chain = await rpc.getChainInfo();
      currentHeight = chain.height;
      observeTip(BigInt(chain.height), chain.best_hash);
    } catch {
      nodeOnline = false;
    }

    const rows = db.getInstancesForCohort(cohort.id);
    const commitmentCounts = new Map<string, number>();
    for (const r of rows) {
      if (r.slot_index !== null && r.creation_id !== null) {
        commitmentCounts.set(
          r.commitment_address,
          (commitmentCounts.get(r.commitment_address) ?? 0) + 1,
        );
      }
    }

    let confirmedLockedTotal = 0n;
    let releasedTotal = 0n;
    let confirmedCount = 0;
    let unfundedCount = 0;
    let closedCount = 0;
    const duplicateCommitmentWarnings: string[] = [];

    const instances = await Promise.all(
      rows.map(async (row) => {
        const stored = parseStoredOpening(row);
        const receipts = db.getReceiptsForInstance(row.id);
        const audit = auditDeadline(row.latest_opening_hex);
        const hasDuplicateCommitment =
          (commitmentCounts.get(row.commitment_address) ?? 0) > 1 ||
          db.countInstancesByCommitment(row.commitment_address) > 1;
        if (hasDuplicateCommitment && !duplicateCommitmentWarnings.includes(row.commitment_address)) {
          duplicateCommitmentWarnings.push(row.commitment_address);
        }

        let liveStatus: string = row.funding_status === 'UNFUNDED' ? 'UNFUNDED' : 'UNKNOWN_OFFLINE';
        let liveAmountMicronoid = row.amount_micronoid;
        let snapshotFallback = false;
        let observedHeight = currentHeight;
        let observedAt: string | null = null;

        if (nodeOnline && row.slot_index !== null && row.creation_id !== null) {
          try {
            const slot = await rpc.getSlot(row.slot_index);
            const matches =
              !slot.empty &&
              String(slot.creation_id) === row.creation_id;
            if (matches) {
              liveStatus = 'UNSPENT';
              liveAmountMicronoid = BigInt(slot.value).toString();
            } else {
              const isTerminal = receipts.some((r) => r.terminal === 1);
              liveStatus = isTerminal ? 'SPENT_CLOSED' : 'SPENT_UNTRACKED';
              liveAmountMicronoid = '0';
            }
            if (currentHeight !== null) {
              db.upsertSnapshot(row.id, liveStatus, liveAmountMicronoid, currentHeight);
            }
          } catch {
            // Fall back to last verified snapshot on per-call RPC error
            const snap = db.getSnapshotForInstance(row.id);
            if (snap) {
              liveStatus = snap.status;
              liveAmountMicronoid = snap.amount_micronoid;
              observedHeight = snap.observed_height;
              observedAt = snap.observed_at;
              snapshotFallback = true;
            }
          }
        } else if (!nodeOnline && row.funding_status !== 'UNFUNDED') {
          const snap = db.getSnapshotForInstance(row.id);
          if (snap) {
            liveStatus = snap.status;
            liveAmountMicronoid = snap.amount_micronoid;
            observedHeight = snap.observed_height;
            observedAt = snap.observed_at;
            snapshotFallback = true;
          }
        }

        if (row.funding_status === 'UNFUNDED') {
          unfundedCount++;
        } else if (liveStatus === 'SPENT_CLOSED' || row.funding_status === 'CLOSED') {
          closedCount++;
        } else {
          confirmedCount++;
          confirmedLockedTotal += BigInt(liveAmountMicronoid);
        }
        releasedTotal += BigInt(audit.releasedMicronoid);

        return {
          id: row.id,
          label: row.label,
          role: row.role,
          mode: row.mode,
          commitmentAddress: row.commitment_address,
          initialOpeningHex: stored.initialOpeningHex,
          successorOpeningHexes: stored.successorOpeningHexes,
          latestOpeningHex: row.latest_opening_hex,
          funding:
            row.slot_index !== null && row.creation_id !== null
              ? {
                  slotIndex: row.slot_index,
                  creationId: row.creation_id,
                  amountMicronoid: row.amount_micronoid,
                }
              : null,
          fundingStatus: row.funding_status,
          liveState: {
            status: liveStatus,
            amountMicronoid: liveAmountMicronoid,
            snapshotFallback,
            observedHeight,
            observedAt,
          },
          duplicateCommitmentWarning: hasDuplicateCommitment,
          deadlineAudit: audit,
          receipts: receipts.map((r) => ({
            seq: r.seq,
            txid: r.tx_id,
            height: r.height,
            successorOpeningHex: r.successor_opening_hex,
            terminal: r.terminal === 1,
            outputSlotIndex: r.output_slot_index,
            outputCreationId: r.output_creation_id,
            receiptHex: r.receipt_hex,
            verifiedAt: r.verified_at,
          })),
        };
      }),
    );

    let tokenFinance: TokenFinanceState | null = null;
    if (cohort.token_id && nodeOnline) {
      try {
        tokenFinance = await fetchTokenFinance(rpc, cohort.token_id);
      } catch {
        tokenFinance = null;
      }
    }

    return c.json({
      nodeOnline,
      degradedSnapshot: !nodeOnline || instances.some((i) => i.liveState.snapshotFallback),
      currentHeight,
      cohort: {
        slug: cohort.slug,
        cohortHash: cohort.cohort_hash,
        name: cohort.name,
        description: cohort.description,
        tokenId: cohort.token_id,
        selfDeclaredToken: cohort.self_declared_token === 1,
        createdAt: cohort.created_at,
      },
      summary: {
        confirmedLockedMicronoid: confirmedLockedTotal.toString(),
        totalReleasedMicronoid: releasedTotal.toString(),
        confirmedCount,
        unfundedCount,
        closedCount,
        duplicateCommitmentWarnings,
      },
      tokenFinance,
      instances,
    });
  });

  // -------------------------------------------------------------------------
  // GET /api/cohorts/:slug/export
  // -------------------------------------------------------------------------
  app.get('/api/cohorts/:slug/export', async (c) => {
    const slug = c.req.param('slug');
    const cohort = db.getCohortBySlug(slug);
    if (!cohort) {
      return c.json({ error: 'COHORT_NOT_FOUND', message: `Cohort '${slug}' not found` }, 404);
    }

    const rows = db.getInstancesForCohort(cohort.id);
    const instances: CohortInstanceRecord[] = rows.map((row) => {
      const stored = parseStoredOpening(row);
      return {
        label: row.label,
        mode: row.mode,
        commitmentAddress: row.commitment_address,
        initialOpeningHex: stored.initialOpeningHex,
        successorOpeningHexes: stored.successorOpeningHexes,
        funding:
          row.slot_index !== null && row.creation_id !== null
            ? {
                slotIndex: row.slot_index,
                creationId: row.creation_id,
                amountMicronoid: row.amount_micronoid,
              }
            : null,
        status:
          row.funding_status === 'UNFUNDED'
            ? 'unfunded'
            : row.funding_status === 'CLOSED'
              ? 'claimed'
              : 'funded',
      };
    });

    const cohortBundle: CohortBundle = {
      formatVersion: 1,
      cohortSlug: cohort.slug,
      cohortHash: cohort.cohort_hash,
      instances,
    };

    const evidenceBundles: CadenceEvidenceBundle[] = rows.map((row) => {
      const stored = parseStoredOpening(row);
      const receipts = db.getReceiptsForInstance(row.id);
      return {
        formatVersion: 1,
        cohortHash: cohort.cohort_hash,
        cohortSlug: cohort.slug,
        mode: row.mode,
        commitmentAddress: row.commitment_address,
        initialOpeningHex: stored.initialOpeningHex,
        funding:
          row.slot_index !== null && row.creation_id !== null
            ? { slotIndex: row.slot_index, creationId: row.creation_id }
            : null,
        transitions: receipts.map((r) => ({
          seq: r.seq,
          txid: r.tx_id,
          receiptHex: r.receipt_hex,
          successorOpeningHex: r.successor_opening_hex,
          terminal: r.terminal === 1,
          ...(r.output_slot_index !== null ? { outputSlotIndex: r.output_slot_index } : {}),
          ...(r.output_creation_id !== null ? { outputCreationId: r.output_creation_id } : {}),
        })),
        observedHeight: receipts[receipts.length - 1]?.height ?? null,
      };
    });

    c.header(
      'Content-Disposition',
      `attachment; filename="cadence-${cohort.slug}-recovery-pack.json"`,
    );
    return c.json({
      exportedAt: new Date().toISOString(),
      cohort: cohortBundle,
      evidenceBundles,
    });
  });

  // -------------------------------------------------------------------------
  // POST /api/cohorts
  // -------------------------------------------------------------------------
  app.post('/api/cohorts', async (c) => {
    if (!writeLimiter.allow(`cohorts:${clientIp(c.req.raw)}`)) {
      return c.json({ error: 'RATE_LIMITED', message: 'Too many cohort submissions' }, 429);
    }

    const rawText = await c.req.text();
    if (Buffer.byteLength(rawText, 'utf8') > MAX_COHORT_BODY_BYTES) {
      return c.json(
        { error: 'PAYLOAD_TOO_LARGE', message: `Body exceeds ${MAX_COHORT_BODY_BYTES} bytes` },
        413,
      );
    }

    let body: PostCohortBody;
    try {
      body = JSON.parse(rawText) as PostCohortBody;
    } catch {
      return c.json({ error: 'BAD_JSON', message: 'Request body must be valid JSON' }, 400);
    }

    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (name.length < 2 || name.length > 100) {
      return c.json({ error: 'BAD_INPUT', message: 'name must be 2–100 characters' }, 400);
    }
    const slug = slugify(body.slug ?? name);
    if (!slug) {
      return c.json({ error: 'BAD_INPUT', message: 'valid slug is required' }, 400);
    }
    if (db.getCohortBySlug(slug)) {
      return c.json({ error: 'SLUG_EXISTS', message: `Cohort '${slug}' already exists` }, 409);
    }
    if (!Array.isArray(body.instances) || body.instances.length === 0 || body.instances.length > 32) {
      return c.json({ error: 'BAD_INPUT', message: 'instances must contain 1–32 items' }, 400);
    }

    const normalizedRecords: CohortInstanceRecord[] = [];
    const seenKeys = new Set<string>();
    const fundingPairs: Array<{ slotIndex: number; creationId: string }> = [];

    for (const rawInst of body.instances) {
      const label = typeof rawInst.label === 'string' ? rawInst.label.trim() : '';
      if (!label) {
        return c.json({ error: 'BAD_INPUT', message: 'every instance requires a label' }, 400);
      }
      if (rawInst.mode !== 'CUSTOM_ABI3' && rawInst.mode !== 'STANDARD_TEMPLATE') {
        return c.json({ error: 'BAD_INPUT', message: `invalid mode for '${label}'` }, 400);
      }
      if (typeof rawInst.commitmentAddress !== 'string' || typeof rawInst.initialOpeningHex !== 'string') {
        return c.json(
          { error: 'BAD_INPUT', message: `instance '${label}' missing commitmentAddress or initialOpeningHex` },
          400,
        );
      }

      try {
        decodeBech32mAddress(rawInst.commitmentAddress);
        decodeOpeningHex(rawInst.initialOpeningHex.toLowerCase());
        for (const succ of rawInst.successorOpeningHexes ?? []) {
          decodeOpeningHex(succ.toLowerCase());
        }
      } catch (err) {
        return c.json(
          {
            error: 'INVALID_OPENING',
            message: err instanceof Error ? err.message : 'invalid opening or address',
          },
          400,
        );
      }

      if (rawInst.funding) {
        if (!Number.isInteger(rawInst.funding.slotIndex) || rawInst.funding.slotIndex < 0) {
          return c.json({ error: 'BAD_FUNDING_KEY', message: `invalid slotIndex for '${label}'` }, 400);
        }
        try {
          parseDecimalU64String(rawInst.funding.creationId, 'creationId');
          parseDecimalU64String(rawInst.funding.amountMicronoid, 'amountMicronoid');
        } catch (err) {
          return c.json(
            { error: 'BAD_FUNDING_KEY', message: err instanceof Error ? err.message : 'invalid funding u64' },
            400,
          );
        }
        const key = `${rawInst.funding.slotIndex}:${rawInst.funding.creationId}`;
        if (seenKeys.has(key)) {
          return c.json(
            { error: 'DUPLICATE_INSTANCE', message: `duplicate funded instance (${key}) in request` },
            409,
          );
        }
        seenKeys.add(key);
        fundingPairs.push({
          slotIndex: rawInst.funding.slotIndex,
          creationId: rawInst.funding.creationId,
        });
      }

      normalizedRecords.push({
        label,
        mode: rawInst.mode,
        commitmentAddress: rawInst.commitmentAddress,
        initialOpeningHex: rawInst.initialOpeningHex.toLowerCase(),
        successorOpeningHexes: (rawInst.successorOpeningHexes ?? []).map((h) => h.toLowerCase()),
        funding: rawInst.funding ?? null,
        status: rawInst.funding ? 'funded' : 'unfunded',
      });
    }

    const existingDupes = db.findDuplicateFundingKeys(fundingPairs);
    if (existingDupes.length > 0) {
      const first = existingDupes[0]!;
      return c.json(
        {
          error: 'DUPLICATE_INSTANCE',
          message: `funded instance (${first.slotIndex}, ${first.creationId}) is already registered`,
        },
        409,
      );
    }

    const cohortHash = await computeCohortHash({
      formatVersion: 1,
      cohortSlug: slug,
      instances: normalizedRecords,
    });

    const created = db.insertCohort({
      slug,
      cohortHash,
      name,
      description: typeof body.description === 'string' ? body.description.trim().slice(0, 1000) : '',
      tokenId: typeof body.tokenId === 'string' && body.tokenId.trim().length > 0 ? body.tokenId.trim() : null,
      selfDeclaredToken: true,
      instances: normalizedRecords.map((rec, i) => {
        const rawInst = body.instances![i]!;
        const latestOpeningHex =
          rec.successorOpeningHexes[rec.successorOpeningHexes.length - 1] ?? rec.initialOpeningHex;
        const fundingStatus: FundingStatus = rec.funding ? 'CONFIRMED_LOCKED' : 'UNFUNDED';
        return {
          label: rec.label,
          role: typeof rawInst.role === 'string' && rawInst.role.trim() ? rawInst.role.trim() : 'beneficiary',
          mode: rec.mode,
          commitmentAddress: rec.commitmentAddress,
          openingJson: JSON.stringify({
            initialOpeningHex: rec.initialOpeningHex,
            successorOpeningHexes: rec.successorOpeningHexes,
          }),
          latestOpeningHex,
          slotIndex: rec.funding?.slotIndex ?? null,
          creationId: rec.funding?.creationId ?? null,
          amountMicronoid: rec.funding?.amountMicronoid ?? '0',
          fundingStatus,
        };
      }),
    });

    return c.json(
      {
        ok: true,
        slug: created.slug,
        cohortHash: created.cohort_hash,
        selfDeclaredToken: true,
      },
      201,
    );
  });

  // -------------------------------------------------------------------------
  // POST /api/verify-bundle
  // -------------------------------------------------------------------------
  app.post('/api/verify-bundle', async (c) => {
    if (!writeLimiter.allow(`verify:${clientIp(c.req.raw)}`)) {
      return c.json({ error: 'RATE_LIMITED', message: 'Too many verification requests' }, 429);
    }

    const rawText = await c.req.text();
    if (Buffer.byteLength(rawText, 'utf8') > MAX_VERIFY_BODY_BYTES) {
      return c.json(
        {
          error: 'PAYLOAD_TOO_LARGE',
          message: `Bundle exceeds maximum allowed size of ${MAX_VERIFY_BODY_BYTES} bytes`,
        },
        413,
      );
    }

    let bundle: CadenceEvidenceBundle;
    try {
      bundle = JSON.parse(rawText) as CadenceEvidenceBundle;
    } catch {
      return c.json({ error: 'BAD_JSON', message: 'Bundle must be valid JSON' }, 400);
    }

    if (!bundle || typeof bundle !== 'object' || !Array.isArray(bundle.transitions)) {
      return c.json({ error: 'BAD_FORMAT', message: 'Bundle missing transitions array' }, 400);
    }
    if (bundle.transitions.length > MAX_VERIFY_RECEIPTS) {
      return c.json(
        {
          error: 'TOO_MANY_RECEIPTS',
          message: `Bundle contains ${bundle.transitions.length} receipts (max ${MAX_VERIFY_RECEIPTS})`,
        },
        400,
      );
    }

    try {
      validateCadenceEvidenceBundle(bundle);
    } catch (err) {
      return c.json(
        {
          error: err instanceof BundleError ? err.code : 'BAD_FORMAT',
          message: err instanceof Error ? err.message : 'Invalid evidence bundle',
        },
        400,
      );
    }

    try {
      const verdict = await verifyBundle(bundle, rpc);
      return c.json({
        historical: verdict.historical,
        liveState: verdict.liveState,
      });
    } catch (err) {
      if (err instanceof Parano1dTransportError) {
        return c.json({
          historical: {
            status: 'ERROR',
            issues: [err.message],
            transitionsChecked: 0,
            latestCommitmentAddress: null,
            latestOpeningHex: null,
          },
          liveState: {
            status: 'UNKNOWN_OFFLINE',
            details: [err.message],
          },
        });
      }
      throw err;
    }
  });

  return app;
}
