/**
 * Standalone HTTP server entrypoint for Cadence API.
 * Co-located on the same Linux VPS / WSL2 host as the Parano1d node
 * (loopback local-owner scope per DECISIONS D4/D5).
 */

import { serve } from '@hono/node-server';
import { Parano1dClient } from '@cadence/core';
import { CadenceDb } from './db.js';
import { createApiApp } from './app.js';

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? '127.0.0.1';
const RPC_URL = process.env.PARANO1D_RPC_URL ?? 'http://127.0.0.1:9601';
const DB_PATH = process.env.CADENCE_DB_PATH ?? './cadence.db';
const SHOWCASE_BUNDLE_PATH =
  process.env.CADENCE_SHOWCASE_BUNDLE ?? './docs/traces/showcase_cohort.bundle.json';
const CORS_ORIGIN = process.env.CORS_ORIGIN ?? '*';

const db = new CadenceDb(DB_PATH);
const rpc = new Parano1dClient({ baseUrl: RPC_URL });

const seeded = await db.seedFromShowcaseFile(SHOWCASE_BUNDLE_PATH);
if (seeded.seeded) {
  console.log(`[cadence-api] Boot-seeded showcase cohort '${seeded.slug}' from ${SHOWCASE_BUNDLE_PATH}`);
}

const app = createApiApp({ db, rpc, corsOrigin: CORS_ORIGIN });

const server = serve({ fetch: app.fetch, port: PORT, hostname: HOST }, (info) => {
  console.log(`[cadence-api] Listening on http://${info.address}:${info.port} (RPC=${RPC_URL})`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close();
    db.close();
    process.exit(0);
  });
}
