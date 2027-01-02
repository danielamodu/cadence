import React from 'react';
import { CheckCircle2, Clock, ShieldCheck, Terminal } from 'lucide-react';

interface ProofRow {
  id: string;
  category: string;
  invariant: string;
  status: 'VERIFIED' | 'PENDING_LIVE_EXEC';
  evidence: string;
}

const PROOF_MATRIX: ProofRow[] = [
  {
    id: 'P1',
    category: 'Exact u64 / μNOID Math',
    invariant: 'Zero JS float drift; overflow/underflow/>6dp rejected; fee formula matches live 9,000 μNOID',
    status: 'VERIFIED',
    evidence: 'packages/core/test/units.test.ts (24/24 pass)',
  },
  {
    id: 'P2',
    category: 'Native Finance Curve C(q)',
    invariant: 'NOIDAS21 opening decoder matches live mainnet curve cash C(q) and DEX pool shares S0/25 exactly',
    status: 'VERIFIED',
    evidence: 'packages/core/test/finance.test.ts (11/11 pass) + live WSL2 mainnet trace',
  },
  {
    id: 'P3',
    category: 'ABI 3 Static Safety Analyzer',
    invariant: 'Rejects >16 ops, intermediate u64 mul overflow, zero-churn, sub-dust trap, and EARLY_RECOVERY_OVERRIDE at +100 blocks',
    status: 'VERIFIED',
    evidence: 'packages/core/test/analyzer.test.ts (26/26 pass)',
  },
  {
    id: 'P4',
    category: 'Custom 9-Op ABI 3 Opening',
    invariant: '699-byte NOIDOBJ3 encoder matches live paranoid_createObject byte-for-byte (template + custom)',
    status: 'VERIFIED',
    evidence: 'docs/traces/t22_live_createobject.json + openings.test.ts (15/15 pass)',
  },
  {
    id: 'P5',
    category: 'Lineage Splice & Tamper Resistance',
    invariant: 'Rejects valid receipt from Contract A spliced onto Commitment B + tampered receipts; separates History vs Live State',
    status: 'VERIFIED',
    evidence: 'packages/core/test/receipts.test.ts (9/9 pass) + live node verifyObjectReceipt smoke',
  },
  {
    id: 'P6',
    category: 'API Offline Snapshot & DoS Guards',
    invariant: 'Cohort reads return HTTP 200 cached snapshot when node is down; >256 KiB → 413; duplicate (slot, creation_id) → 409',
    status: 'VERIFIED',
    evidence: 'apps/api/test/api.test.ts (5/5 pass)',
  },
  {
    id: 'P7',
    category: 'Live Funded Lifecycle & Post-Pruning Proof',
    invariant: 'Real premature claim rejected by consensus, valid claim + successor receipt verified >42 blocks after pruning',
    status: 'PENDING_LIVE_EXEC',
    evidence: 'Scheduled in T3.2 / T3.3 / T3.4 (isolated devnet + mainnet showcase)',
  },
];

export function ProofsPage() {
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <span className="text-[11px] font-mono uppercase tracking-wider text-emerald-400">
          EVIDENCE OVER CLAIMS
        </span>
        <h1 className="text-2xl sm:text-3xl font-bold text-white">Adversarial Proof Matrix</h1>
        <p className="text-sm text-zinc-400 max-w-3xl">
          Every technical claim in Cadence maps directly to a reproducible test file, raw JSON
          consensus trace, or CLI verification command. Unexecuted on-chain items are explicitly
          labeled pending—never faked or mocked.
        </p>
      </div>

      <div className="rounded-xl border border-white/10 bg-[#0F1318] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/10 bg-[#090B0E] font-mono text-[11px] text-zinc-400 uppercase">
              <tr>
                <th className="px-4 py-3">ID</th>
                <th className="px-4 py-3">Invariant</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Reproducible Evidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {PROOF_MATRIX.map((row) => (
                <tr key={row.id} className="hover:bg-white/[0.02]">
                  <td className="px-4 py-3.5 font-mono text-zinc-400">{row.id}</td>
                  <td className="px-4 py-3.5">
                    <div className="font-semibold text-white">{row.category}</div>
                    <div className="text-zinc-400 mt-0.5">{row.invariant}</div>
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    {row.status === 'VERIFIED' ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[10px] text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" /> VERIFIED
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 font-mono text-[10px] text-amber-300">
                        <Clock className="h-3 w-3" /> PENDING T3.2–T3.4
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3.5 font-mono text-[11px] text-zinc-300">
                    {row.evidence}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded-xl border border-white/10 bg-[#0F1318] p-5 space-y-3">
        <div className="flex items-center gap-2 text-xs font-mono text-emerald-300">
          <Terminal className="h-4 w-4" />
          <span>REPRODUCE LOCALLY</span>
        </div>
        <pre className="rounded-lg bg-[#090B0E] border border-white/10 p-3.5 text-xs font-mono text-zinc-300 overflow-x-auto leading-relaxed">
{`pnpm typecheck && pnpm test
pnpm --filter @cadence/cli exec node dist/cli.js inspect-node
pnpm --filter @cadence/cli exec node dist/cli.js bundle verify <bundle.json>`}
        </pre>
        <div className="flex items-center gap-2 text-xs text-zinc-400">
          <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>
            Protocol ground truth audited directly from Parano1d v2.1.0 source in{' '}
            <code>docs/RPC_REFERENCE.md</code>.
          </span>
        </div>
      </div>
    </div>
  );
}
