import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  FileSearch,
  Lock,
  Plus,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import {
  fetchCohorts,
  formatNoid,
  shortHex,
  type CohortListItem,
} from '../lib/api.js';

interface LandingPageProps {
  onNavigate: (path: string) => void;
}

export function LandingPage({ onNavigate }: LandingPageProps) {
  const [cohorts, setCohorts] = useState<CohortListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [degraded, setDegraded] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchCohorts()
      .then((res) => {
        if (!alive) return;
        setCohorts(res.cohorts);
        setDegraded(res.degradedSnapshot);
      })
      .catch(() => {
        if (!alive) return;
        setDegraded(true);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="space-y-12">
      {/* 10-Second Hero */}
      <section className="rounded-xl border border-white/10 bg-[#0F1318]/90 p-6 sm:p-10 relative overflow-hidden">
        <div className="absolute top-0 left-0 h-1 w-28 bg-[#CC0000]" />
        <div className="max-w-3xl space-y-5">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3 py-1 text-[11px] font-mono text-emerald-300">
            <Sparkles className="h-3.5 w-3.5" />
            <span>PROOF-NATIVE TREASURY RELEASES · ZERO WALLET REQUIRED TO VERIFY</span>
          </div>
          <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white leading-[1.1]">
            Treasury promises enforced by Parano1d proofs,{' '}
            <span className="text-emerald-400">not screenshots.</span>
          </h1>
          <p className="text-sm sm:text-base text-zinc-400 leading-relaxed max-w-2xl">
            Parano1d prunes block bodies after 42 blocks. Cadence locks NOID treasuries into
            immutable ABI 3 block-height schedules, exports portable receipts, and separates{' '}
            <span className="text-zinc-200 font-medium">historical receipt validity</span> from{' '}
            <span className="text-zinc-200 font-medium">live unspent State</span>—even if our
            server disappears tomorrow.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onNavigate('/verify')}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-[#090B0E] hover:bg-emerald-300 transition cursor-pointer"
            >
              <FileSearch className="h-4 w-4" />
              <span>Verify a Receipt (1-Click Presets)</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/create')}
              className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-medium text-white hover:bg-white/10 transition cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>Build ABI 3 Cohort</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/proofs')}
              className="inline-flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium text-zinc-400 hover:text-white transition cursor-pointer"
            >
              <span>Adversarial Proof Matrix</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      {/* 3 Load-Bearing Guarantees */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-xl border border-white/10 bg-[#0F1318] p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-emerald-400 text-xs font-mono uppercase tracking-wider">
            <Lock className="h-4 w-4" />
            <span>Beyond Built-In Templates</span>
          </div>
          <h3 className="text-base font-semibold text-white">9-Instruction Custom ABI 3</h3>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Adds explicit cliff, separate per-call cap, total ceiling, forfeit-on-miss claim
            windows, and a distinct post-schedule recovery authority—all statically checked before
            funding.
          </p>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#0F1318] p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-emerald-400 text-xs font-mono uppercase tracking-wider">
            <CheckCircle2 className="h-4 w-4" />
            <span>Dual-Proof Honesty</span>
          </div>
          <h3 className="text-base font-semibold text-white">History ≠ Live Unspentness</h3>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Every bundle is checked for unbroken opening-to-successor lineage (blocking splice
            attacks) and reports <span className="text-zinc-200">Historical Validity</span> and{' '}
            <span className="text-zinc-200">Live State</span> on two separate cards.
          </p>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#0F1318] p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-amber-400 text-xs font-mono uppercase tracking-wider">
            <ShieldAlert className="h-4 w-4" />
            <span>Anti-Rug Auditing</span>
          </div>
          <h3 className="text-base font-semibold text-white">Early Recovery &amp; Unfunded Flags</h3>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Excludes unfunded openings from locked totals, flags{' '}
            <code className="text-amber-300">EARLY_RECOVERY_OVERRIDE</code> if recovery precedes
            final unlock, and seals cohorts with an immutable <code className="text-zinc-200">cohort_hash</code>.
          </p>
        </div>
      </section>

      {/* Public Launch Treasury Cohorts */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-white">Public Launch Treasury Cohorts</h2>
            <p className="text-xs text-zinc-400">
              Confirmed on-chain NOID commitments only. Unfunded openings are excluded from totals.
            </p>
          </div>
          {degraded && (
            <span className="text-[11px] font-mono text-amber-300 border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 rounded">
              CACHED SNAPSHOT MODE
            </span>
          )}
        </div>

        {loading ? (
          <div className="rounded-xl border border-white/10 bg-[#0F1318] p-8 text-center text-xs font-mono text-zinc-400">
            Loading cohorts…
          </div>
        ) : cohorts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/15 bg-[#0F1318]/60 p-8 text-center space-y-3">
            <p className="text-sm text-zinc-300">No cohorts registered on this instance yet.</p>
            <p className="text-xs text-zinc-500">
              Register a cohort in the Builder or test our 1-click Dual-Proof Verifier presets right
              now.
            </p>
            <div className="flex justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => onNavigate('/create')}
                className="rounded-lg bg-white/10 hover:bg-white/15 px-3.5 py-2 text-xs font-medium text-white cursor-pointer"
              >
                Create Cohort
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/verify')}
                className="rounded-lg bg-emerald-500/15 border border-emerald-500/30 hover:bg-emerald-500/25 px-3.5 py-2 text-xs font-medium text-emerald-300 cursor-pointer"
              >
                Try 1-Click Verifier
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {cohorts.map((c) => (
              <button
                key={c.slug}
                type="button"
                onClick={() => onNavigate(`/cohort/${c.slug}`)}
                className="text-left rounded-xl border border-white/10 bg-[#0F1318] hover:border-emerald-500/40 p-5 transition space-y-3 cursor-pointer"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-white">{c.name}</h3>
                    <p className="text-xs text-zinc-400 line-clamp-2 mt-0.5">{c.description}</p>
                  </div>
                  <ArrowRight className="h-4 w-4 text-zinc-500 shrink-0 mt-1" />
                </div>
                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/5 text-xs">
                  <div>
                    <div className="text-[10px] font-mono text-zinc-500 uppercase">Locked</div>
                    <div className="font-mono text-emerald-300 font-semibold tabular-nums">
                      {formatNoid(c.summary.confirmedLockedMicronoid)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-mono text-zinc-500 uppercase">Instances</div>
                    <div className="font-mono text-zinc-200 tabular-nums">
                      {c.summary.confirmedCount} live · {c.summary.closedCount} closed
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-mono text-zinc-500 uppercase">Cohort Hash</div>
                    <div className="font-mono text-zinc-400">{shortHex(c.cohortHash, 6, 4)}</div>
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
