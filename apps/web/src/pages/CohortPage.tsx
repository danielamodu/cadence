import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  ExternalLink,
  Fingerprint,
  Info,
  ShieldAlert,
} from 'lucide-react';
import {
  estimateBlocksEta,
  exportCohortUrl,
  fetchCohortDetail,
  formatNoid,
  shortHex,
  type CohortDetailResponse,
} from '../lib/api.js';

interface CohortPageProps {
  slug: string;
  onNavigate: (path: string) => void;
}

export function CohortPage({ slug, onNavigate }: CohortPageProps) {
  const [data, setData] = useState<CohortDetailResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    fetchCohortDetail(slug)
      .then((res) => {
        if (alive) setData(res);
      })
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : 'Failed to load cohort');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [slug]);

  if (loading) {
    return (
      <div className="rounded-xl border border-white/10 bg-[#0F1318] p-10 text-center text-xs font-mono text-zinc-400">
        Inspecting cohort commitments…
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-6 space-y-3">
        <p className="text-sm font-semibold text-red-200">Cohort unavailable</p>
        <p className="text-xs text-red-300/80 font-mono">{error ?? 'Not found'}</p>
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="inline-flex items-center gap-1.5 text-xs text-white underline cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to overview
        </button>
      </div>
    );
  }

  const { cohort, summary, instances, tokenFinance, currentHeight } = data;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> All Cohorts
        </button>
        <a
          href={exportCohortUrl(cohort.slug)}
          className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 px-3.5 py-2 text-xs font-medium text-white"
        >
          <Download className="h-3.5 w-3.5 text-emerald-400" />
          Download Recovery Pack JSON
        </a>
      </div>

      {/* Offline Snapshot Banner */}
      {data.degradedSnapshot && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 flex items-start gap-3 text-xs text-amber-200">
          <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">NODE OFFLINE — SHOWING LAST VERIFIED SNAPSHOT.</span>{' '}
            Live unspentness cannot be freshly confirmed right now. Download the Recovery Pack JSON
            to verify independently against your own Parano1d node via{' '}
            <code className="text-amber-100">cadence bundle verify</code>.
          </div>
        </div>
      )}

      {/* Header & Immutable Fingerprint */}
      <section className="rounded-xl border border-white/10 bg-[#0F1318] p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-mono uppercase tracking-wider text-emerald-400">
                PUBLIC LAUNCH TRUST PAGE
              </span>
              <span className="text-[10px] font-mono rounded border border-white/10 bg-white/5 px-2 py-0.5 text-zinc-400">
                ZERO WALLET REQUIRED
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-white">{cohort.name}</h1>
            {cohort.description && <p className="text-sm text-zinc-400">{cohort.description}</p>}
          </div>

          <div className="rounded-lg border border-white/10 bg-[#090B0E] px-3.5 py-2.5 text-xs space-y-1 shrink-0">
            <div className="flex items-center gap-1.5 text-[10px] font-mono text-zinc-400 uppercase">
              <Fingerprint className="h-3.5 w-3.5 text-emerald-400" />
              <span>Immutable cohort_hash</span>
            </div>
            <div className="font-mono text-zinc-200">{shortHex(cohort.cohortHash, 12, 10)}</div>
          </div>
        </div>

        {/* Confirmed-Only Summary Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
          <div className="rounded-lg border border-white/10 bg-[#090B0E] p-3.5">
            <div className="text-[10px] font-mono uppercase text-zinc-500">Confirmed Locked</div>
            <div className="text-lg font-mono font-bold text-emerald-400 tabular-nums mt-1">
              {formatNoid(summary.confirmedLockedMicronoid)}
            </div>
            <div className="text-[10px] text-zinc-500 mt-0.5">Unfunded excluded</div>
          </div>
          <div className="rounded-lg border border-white/10 bg-[#090B0E] p-3.5">
            <div className="text-[10px] font-mono uppercase text-zinc-500">Released So Far</div>
            <div className="text-lg font-mono font-bold text-white tabular-nums mt-1">
              {formatNoid(summary.totalReleasedMicronoid)}
            </div>
            <div className="text-[10px] text-zinc-500 mt-0.5">From on-chain state0</div>
          </div>
          <div className="rounded-lg border border-white/10 bg-[#090B0E] p-3.5">
            <div className="text-[10px] font-mono uppercase text-zinc-500">Instances</div>
            <div className="text-lg font-mono font-bold text-white tabular-nums mt-1">
              {summary.confirmedCount} live
            </div>
            <div className="text-[10px] text-zinc-500 mt-0.5">
              {summary.closedCount} closed · {summary.unfundedCount} unfunded
            </div>
          </div>
          <div className="rounded-lg border border-white/10 bg-[#090B0E] p-3.5">
            <div className="text-[10px] font-mono uppercase text-zinc-500">Canonical Height</div>
            <div className="text-lg font-mono font-bold text-white tabular-nums mt-1">
              {currentHeight ? `#${currentHeight.toLocaleString()}` : 'Offline'}
            </div>
            <div className="text-[10px] text-zinc-500 mt-0.5">Height is authoritative</div>
          </div>
        </div>
      </section>

      {/* Native Finance Readout (Self-Declared Link) */}
      {cohort.tokenId && (
        <section className="rounded-xl border border-white/10 bg-[#0F1318] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono uppercase text-zinc-300 font-semibold">
                Linked Native Token Context (Read-Only)
              </span>
              <span className="text-[10px] font-mono rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-amber-300">
                SELF-DECLARED METADATA
              </span>
            </div>
            <span className="text-xs font-mono text-zinc-400">
              Asset: {shortHex(cohort.tokenId, 10, 8)}
            </span>
          </div>
          {tokenFinance ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <div className="text-[10px] font-mono text-zinc-500">LIFECYCLE</div>
                <div className="font-mono text-emerald-300 uppercase mt-0.5">
                  {tokenFinance.lifecycle}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-mono text-zinc-500">BACKING RESERVE</div>
                <div className="font-mono text-white mt-0.5">
                  {tokenFinance.reserveMicronoid
                    ? formatNoid(tokenFinance.reserveMicronoid)
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-mono text-zinc-500">CURVE CASH C(q)</div>
                <div className="font-mono text-white mt-0.5">
                  {tokenFinance.curveCashMicronoid
                    ? formatNoid(tokenFinance.curveCashMicronoid)
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-mono text-zinc-500">GRADUATION</div>
                <div className="font-mono text-white mt-0.5">
                  {tokenFinance.curveProgressBps !== undefined
                    ? `${(tokenFinance.curveProgressBps / 100).toFixed(2)}%`
                    : '—'}
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-zinc-500">
              Live native-finance readout unavailable while node is offline or asset is unindexed.
            </p>
          )}
        </section>
      )}

      {/* Independent Instances */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">
            Independent ABI 3 Commitments ({instances.length})
          </h2>
          <span className="text-[11px] text-zinc-500 flex items-center gap-1">
            <Info className="h-3.5 w-3.5" /> Each instance has independent counters &amp; funding
          </span>
        </div>

        {instances.map((inst) => {
          const nextDue = Number(inst.deadlineAudit.nextDueHeight);
          const blocksLeft = currentHeight ? nextDue - currentHeight : null;

          return (
            <div
              key={inst.id}
              className="rounded-xl border border-white/10 bg-[#0F1318] p-5 space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-base font-semibold text-white">{inst.label}</h3>
                    <span
                      className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                        inst.mode === 'CUSTOM_ABI3'
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                          : 'border-white/15 bg-white/5 text-zinc-300'
                      }`}
                    >
                      {inst.mode}
                    </span>
                    <span
                      className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                        inst.liveState.status === 'UNSPENT'
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                          : inst.liveState.status === 'UNFUNDED'
                            ? 'border-zinc-500/30 bg-zinc-500/10 text-zinc-400'
                            : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                      }`}
                    >
                      {inst.liveState.status}
                    </span>
                  </div>
                  <div className="text-xs font-mono text-zinc-400">
                    Commitment: {shortHex(inst.commitmentAddress, 14, 10)}
                    {inst.funding && (
                      <span className="ml-3 text-zinc-500">
                        Key: (slot {inst.funding.slotIndex}, id {inst.funding.creationId})
                      </span>
                    )}
                  </div>
                </div>

                <div className="text-left sm:text-right">
                  <div className="text-lg font-mono font-bold text-white tabular-nums">
                    {formatNoid(inst.liveState.amountMicronoid)}
                  </div>
                  <div className="text-[11px] font-mono text-zinc-500">
                    Released: {formatNoid(inst.deadlineAudit.releasedMicronoid)}
                  </div>
                </div>
              </div>

              {/* Plain-English Proof Layer */}
              <div className="rounded-lg border border-white/5 bg-[#090B0E] px-3.5 py-2.5 text-xs text-zinc-300 flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  <strong>Plain-English rule:</strong> Beneficiary can claim only at or after block{' '}
                  <code className="text-white">#{nextDue.toLocaleString()}</code>
                  {blocksLeft !== null && (
                    <span className="text-zinc-400"> ({estimateBlocksEta(blocksLeft)})</span>
                  )}
                  . Recovery branch activates at block{' '}
                  <code className="text-white">
                    #{Number(inst.deadlineAudit.deadlineHeight).toLocaleString()}
                  </code>
                  . Cadence cannot override or redirect these funds.
                </span>
              </div>

              {/* Anti-Rug Audit Warnings */}
              {inst.deadlineAudit.earlyRecoveryOverride && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200 flex items-start gap-2">
                  <ShieldAlert className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    <strong>EARLY_RECOVERY_OVERRIDE:</strong> Recovery deadline (#
                    {Number(inst.deadlineAudit.deadlineHeight).toLocaleString()}) is within the
                    minimum claim window of the next unlock. True earliest unlock horizon is #
                    {Number(inst.deadlineAudit.earliestUnlockHeight).toLocaleString()}.
                  </span>
                </div>
              )}

              {inst.duplicateCommitmentWarning && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
                  <strong>DUPLICATE_COMMITMENT_WARNING:</strong> Multiple live{' '}
                  <code>(slot_index, creation_id)</code> outputs share this commitment address.
                </div>
              )}

              {/* Receipts Timeline */}
              <div className="pt-2 border-t border-white/5 flex items-center justify-between gap-3 flex-wrap text-xs">
                <span className="font-mono text-zinc-400">
                  Portable Receipts: {inst.receipts.length} confirmed transition
                  {inst.receipts.length === 1 ? '' : 's'}
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate('/verify')}
                  className="inline-flex items-center gap-1.5 text-emerald-400 hover:text-emerald-300 font-medium cursor-pointer"
                >
                  <span>Verify independently</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}
