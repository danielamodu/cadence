/**
 * Persistent SQLite store for Cadence API (non-consensus metadata, public
 * openings, cached receipts, and last-verified state snapshots).
 *
 * Uses Node.js built-in `node:sqlite` (`DatabaseSync`) — zero native C++
 * compilation, works identically on Windows dev and Linux VPS production.
 * Never stores private keys, master secrets, or signing credentials.
 */

import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type {
  CadenceEvidenceBundle,
  CohortBundle,
  ProgramMode,
} from '@cadence/core';
import { verifyCohortBundle } from '@cadence/core';

export type FundingStatus = 'UNFUNDED' | 'CONFIRMED_LOCKED' | 'CLOSED';

export interface CohortRow {
  id: number;
  slug: string;
  cohort_hash: string;
  name: string;
  description: string;
  token_id: string | null;
  self_declared_token: number;
  created_at: string;
}

export interface InstanceRow {
  id: number;
  cohort_id: number;
  label: string;
  role: string;
  mode: ProgramMode;
  commitment_address: string;
  opening_json: string;
  latest_opening_hex: string;
  slot_index: number | null;
  creation_id: string | null;
  amount_micronoid: string;
  funding_status: FundingStatus;
}

export interface ReceiptRow {
  id: number;
  instance_id: number;
  seq: number;
  tx_id: string;
  height: number | null;
  successor_opening_hex: string | null;
  terminal: number;
  output_slot_index: number | null;
  output_creation_id: string | null;
  receipt_hex: string;
  verified_at: string;
}

export interface SnapshotRow {
  instance_id: number;
  status: string;
  amount_micronoid: string;
  observed_height: number;
  observed_at: string;
}

export interface CreateCohortInput {
  slug: string;
  cohortHash: string;
  name: string;
  description: string;
  tokenId: string | null;
  selfDeclaredToken: boolean;
  instances: Array<{
    label: string;
    role: string;
    mode: ProgramMode;
    commitmentAddress: string;
    openingJson: string;
    latestOpeningHex: string;
    slotIndex: number | null;
    creationId: string | null;
    amountMicronoid: string;
    fundingStatus: FundingStatus;
    receipts?: Array<{
      seq: number;
      txId: string;
      height: number | null;
      successorOpeningHex: string | null;
      terminal: boolean;
      outputSlotIndex: number | null;
      outputCreationId: string | null;
      receiptHex: string;
    }>;
  }>;
}

export interface ShowcaseSeedFile {
  name: string;
  description: string;
  tokenId?: string | null;
  cohort: CohortBundle;
  evidenceBundles?: Array<{
    label: string;
    bundle: CadenceEvidenceBundle;
  }>;
  initialSnapshots?: Array<{
    label: string;
    status: string;
    amountMicronoid: string;
    observedHeight: number;
  }>;
}

export class CadenceDb {
  readonly sqlite: DatabaseSync;

  constructor(dbPath = ':memory:') {
    if (dbPath !== ':memory:') {
      const dir = dirname(dbPath);
      if (dir && !existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
      }
    }
    this.sqlite = new DatabaseSync(dbPath);
    this.sqlite.exec('PRAGMA foreign_keys = ON;');
    if (dbPath !== ':memory:') {
      this.sqlite.exec('PRAGMA journal_mode = WAL;');
    }
    this.migrate();
  }

  private migrate(): void {
    this.sqlite.exec(`
      CREATE TABLE IF NOT EXISTS cohorts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT NOT NULL UNIQUE,
        cohort_hash TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        token_id TEXT,
        self_declared_token INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cohort_instances (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        cohort_id INTEGER NOT NULL REFERENCES cohorts(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'beneficiary',
        mode TEXT NOT NULL,
        commitment_address TEXT NOT NULL,
        opening_json TEXT NOT NULL,
        latest_opening_hex TEXT NOT NULL,
        slot_index INTEGER,
        creation_id TEXT,
        amount_micronoid TEXT NOT NULL DEFAULT '0',
        funding_status TEXT NOT NULL DEFAULT 'UNFUNDED'
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_instances_slot_creation
        ON cohort_instances (slot_index, creation_id)
        WHERE slot_index IS NOT NULL AND creation_id IS NOT NULL;

      CREATE INDEX IF NOT EXISTS idx_instances_cohort_id
        ON cohort_instances (cohort_id);

      CREATE INDEX IF NOT EXISTS idx_instances_commitment
        ON cohort_instances (commitment_address);

      CREATE TABLE IF NOT EXISTS cached_receipts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        instance_id INTEGER NOT NULL REFERENCES cohort_instances(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        tx_id TEXT NOT NULL,
        height INTEGER,
        successor_opening_hex TEXT,
        terminal INTEGER NOT NULL DEFAULT 0,
        output_slot_index INTEGER,
        output_creation_id TEXT,
        receipt_hex TEXT NOT NULL,
        verified_at TEXT NOT NULL,
        UNIQUE(instance_id, seq)
      );

      CREATE TABLE IF NOT EXISTS last_state_snapshots (
        instance_id INTEGER PRIMARY KEY REFERENCES cohort_instances(id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        amount_micronoid TEXT NOT NULL,
        observed_height INTEGER NOT NULL,
        observed_at TEXT NOT NULL
      );
    `);
  }

  close(): void {
    this.sqlite.close();
  }

  listCohorts(): CohortRow[] {
    return this.sqlite
      .prepare('SELECT * FROM cohorts ORDER BY id DESC')
      .all() as unknown as CohortRow[];
  }

  getCohortBySlug(slug: string): CohortRow | null {
    const row = this.sqlite
      .prepare('SELECT * FROM cohorts WHERE slug = ?')
      .get(slug) as unknown as CohortRow | undefined;
    return row ?? null;
  }

  getInstancesForCohort(cohortId: number): InstanceRow[] {
    return this.sqlite
      .prepare('SELECT * FROM cohort_instances WHERE cohort_id = ? ORDER BY id ASC')
      .all(cohortId) as unknown as InstanceRow[];
  }

  getReceiptsForInstance(instanceId: number): ReceiptRow[] {
    return this.sqlite
      .prepare('SELECT * FROM cached_receipts WHERE instance_id = ? ORDER BY seq ASC')
      .all(instanceId) as unknown as ReceiptRow[];
  }

  getSnapshotForInstance(instanceId: number): SnapshotRow | null {
    const row = this.sqlite
      .prepare('SELECT * FROM last_state_snapshots WHERE instance_id = ?')
      .get(instanceId) as unknown as SnapshotRow | undefined;
    return row ?? null;
  }

  upsertSnapshot(
    instanceId: number,
    status: string,
    amountMicronoid: string,
    observedHeight: number,
  ): void {
    this.sqlite
      .prepare(
        `INSERT INTO last_state_snapshots (instance_id, status, amount_micronoid, observed_height, observed_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(instance_id) DO UPDATE SET
           status = excluded.status,
           amount_micronoid = excluded.amount_micronoid,
           observed_height = excluded.observed_height,
           observed_at = excluded.observed_at`,
      )
      .run(instanceId, status, amountMicronoid, observedHeight, new Date().toISOString());
  }

  findDuplicateFundingKeys(
    pairs: Array<{ slotIndex: number; creationId: string }>,
  ): Array<{ slotIndex: number; creationId: string }> {
    const dupes: Array<{ slotIndex: number; creationId: string }> = [];
    const stmt = this.sqlite.prepare(
      'SELECT id FROM cohort_instances WHERE slot_index = ? AND creation_id = ?',
    );
    for (const pair of pairs) {
      const existing = stmt.get(pair.slotIndex, pair.creationId);
      if (existing) dupes.push(pair);
    }
    return dupes;
  }

  countInstancesByCommitment(commitmentAddress: string): number {
    const row = this.sqlite
      .prepare(
        `SELECT COUNT(*) AS cnt FROM cohort_instances
         WHERE commitment_address = ? AND slot_index IS NOT NULL AND creation_id IS NOT NULL`,
      )
      .get(commitmentAddress) as unknown as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  insertCohort(input: CreateCohortInput): CohortRow {
    const now = new Date().toISOString();
    this.sqlite.exec('BEGIN');
    try {
      const cohortRes = this.sqlite
        .prepare(
          `INSERT INTO cohorts (slug, cohort_hash, name, description, token_id, self_declared_token, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.slug,
          input.cohortHash,
          input.name,
          input.description,
          input.tokenId,
          input.selfDeclaredToken ? 1 : 0,
          now,
        );
      const cohortId = Number(cohortRes.lastInsertRowid);

      const instStmt = this.sqlite.prepare(
        `INSERT INTO cohort_instances (
           cohort_id, label, role, mode, commitment_address, opening_json,
           latest_opening_hex, slot_index, creation_id, amount_micronoid, funding_status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );

      const receiptStmt = this.sqlite.prepare(
        `INSERT INTO cached_receipts (
           instance_id, seq, tx_id, height, successor_opening_hex,
           terminal, output_slot_index, output_creation_id, receipt_hex, verified_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );

      for (const inst of input.instances) {
        const instRes = instStmt.run(
          cohortId,
          inst.label,
          inst.role,
          inst.mode,
          inst.commitmentAddress,
          inst.openingJson,
          inst.latestOpeningHex,
          inst.slotIndex,
          inst.creationId,
          inst.amountMicronoid,
          inst.fundingStatus,
        );
        const instanceId = Number(instRes.lastInsertRowid);

        if (inst.receipts) {
          for (const r of inst.receipts) {
            receiptStmt.run(
              instanceId,
              r.seq,
              r.txId,
              r.height,
              r.successorOpeningHex,
              r.terminal ? 1 : 0,
              r.outputSlotIndex,
              r.outputCreationId,
              r.receiptHex,
              now,
            );
          }
        }
      }

      this.sqlite.exec('COMMIT');
      const created = this.getCohortBySlug(input.slug);
      if (!created) throw new Error('failed to load inserted cohort');
      return created;
    } catch (err) {
      this.sqlite.exec('ROLLBACK');
      throw err;
    }
  }

  /**
   * Idempotent boot-time seeder for committed showcase cohort bundles
   * (`docs/traces/showcase_cohort.bundle.json`). Never duplicates on restart.
   */
  async seedFromShowcaseFile(filePath: string): Promise<{ seeded: boolean; slug: string | null }> {
    if (!existsSync(filePath)) return { seeded: false, slug: null };
    const raw = JSON.parse(readFileSync(filePath, 'utf8')) as ShowcaseSeedFile;
    await verifyCohortBundle(raw.cohort);
    const slug = raw.cohort.cohortSlug ?? 'showcase';
    if (this.getCohortBySlug(slug)) {
      return { seeded: false, slug };
    }

    const evidenceByLabel = new Map<string, CadenceEvidenceBundle>();
    for (const item of raw.evidenceBundles ?? []) {
      evidenceByLabel.set(item.label, item.bundle);
    }

    const created = this.insertCohort({
      slug,
      cohortHash: raw.cohort.cohortHash,
      name: raw.name,
      description: raw.description,
      tokenId: raw.tokenId ?? null,
      selfDeclaredToken: true,
      instances: raw.cohort.instances.map((inst) => {
        const ev = evidenceByLabel.get(inst.label);
        const latestOpeningHex =
          inst.successorOpeningHexes[inst.successorOpeningHexes.length - 1] ??
          inst.initialOpeningHex;
        const isTerminal = ev?.transitions.some((t) => t.terminal) ?? false;
        const fundingStatus: FundingStatus = isTerminal
          ? 'CLOSED'
          : inst.funding
            ? 'CONFIRMED_LOCKED'
            : 'UNFUNDED';
        return {
          label: inst.label,
          role: 'beneficiary',
          mode: inst.mode,
          commitmentAddress: inst.commitmentAddress,
          openingJson: JSON.stringify({
            initialOpeningHex: inst.initialOpeningHex,
            successorOpeningHexes: inst.successorOpeningHexes,
          }),
          latestOpeningHex,
          slotIndex: inst.funding?.slotIndex ?? null,
          creationId: inst.funding?.creationId ?? null,
          amountMicronoid: inst.funding?.amountMicronoid ?? '0',
          fundingStatus,
          ...(ev
            ? {
                receipts: ev.transitions.map((t) => ({
                  seq: t.seq,
                  txId: t.txid,
                  height: ev.observedHeight,
                  successorOpeningHex: t.successorOpeningHex,
                  terminal: t.terminal,
                  outputSlotIndex: t.outputSlotIndex ?? null,
                  outputCreationId: t.outputCreationId ?? null,
                  receiptHex: t.receiptHex,
                })),
              }
            : {}),
        };
      }),
    });

    if (raw.initialSnapshots && raw.initialSnapshots.length > 0) {
      const insertedInstances = this.getInstancesForCohort(created.id);
      for (const snap of raw.initialSnapshots) {
        const target = insertedInstances.find((i) => i.label === snap.label);
        if (target) {
          this.upsertSnapshot(
            target.id,
            snap.status,
            snap.amountMicronoid,
            snap.observedHeight,
          );
        }
      }
    }

    return { seeded: true, slug };
  }
}
