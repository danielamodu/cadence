import { Parano1dClient } from '@cadence/core';
import { CadenceDb } from './db.js';
import { createApiApp } from './app.js';

export { CadenceDb } from './db.js';
export type {
  CohortRow,
  CreateCohortInput,
  FundingStatus,
  InstanceRow,
  ReceiptRow,
  ShowcaseSeedFile,
  SnapshotRow,
} from './db.js';
export {
  createApiApp,
  MAX_COHORT_BODY_BYTES,
  MAX_VERIFY_BODY_BYTES,
  MAX_VERIFY_RECEIPTS,
} from './app.js';
export type { ApiDeps, RateLimitConfig } from './app.js';

/** Default in-memory app instance (kept for lightweight smoke checks). */
export const app = createApiApp({
  db: new CadenceDb(':memory:'),
  rpc: new Parano1dClient({ baseUrl: process.env.PARANO1D_RPC_URL ?? 'http://127.0.0.1:9601' }),
});
