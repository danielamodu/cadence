import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  Lock,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import {
  MAX_INSTRUCTIONS,
  analyzeProgram,
  buildCliffStepped,
  buildTrancheVesting,
  encodeOpeningHex,
  parseNoidToMicro,
  type ProgramMode,
} from '@cadence/core';

const DEFAULT_ADDR = 'o10wctjgnqt3ge7x0k04zf9lx3m7g54vdy8mn9w3yww9dfttpnfw2sqtmsvk';

export function CreatePage() {
  const [mode, setMode] = useState<ProgramMode>('CUSTOM_ABI3');
  const [label, setLabel] = useState('Core Team Treasury');
  const [beneficiary, setBeneficiary] = useState(DEFAULT_ADDR);
  const [recoveryAuthority, setRecoveryAuthority] = useState(DEFAULT_ADDR);
  const [cliffHeight, setCliffHeight] = useState('450000');
  const [periodBlocks, setPeriodBlocks] = useState('2880');
  const [stepNoid, setStepNoid] = useState('1');
  const [totalNoid, setTotalNoid] = useState('5');
  const [perCallCapNoid, setPerCallCapNoid] = useState('1');
  const [claimWindowBlocks, setClaimWindowBlocks] = useState('1440');
  const [recoveryStartHeight, setRecoveryStartHeight] = useState('470000');
  const [maxFeeNoid, setMaxFeeNoid] = useState('0.1');
  const [packDownloaded, setPackDownloaded] = useState(false);
  const [copied, setCopied] = useState(false);

  const built = useMemo(() => {
    try {
      const cliff = BigInt(cliffHeight.trim());
      const period = BigInt(periodBlocks.trim());
      const step = parseNoidToMicro(stepNoid);
      const total = parseNoidToMicro(totalNoid);
      const cap = parseNoidToMicro(perCallCapNoid);
      const win = BigInt(claimWindowBlocks.trim());
      const recStart = BigInt(recoveryStartHeight.trim());
      const maxFee = parseNoidToMicro(maxFeeNoid);

      if (mode === 'CUSTOM_ABI3') {
        const res = buildCliffStepped({
          beneficiary: beneficiary.trim(),
          recoveryAuthority: recoveryAuthority.trim(),
          recoveryRecipient: recoveryAuthority.trim(),
          cliffHeight: cliff,
          periodBlocks: period,
          stepMicronoid: step,
          totalVestingMicronoid: total,
          perCallCapMicronoid: cap,
          claimWindowBlocks: win,
          recoveryStartHeight: recStart,
          maxFeeMicronoid: maxFee,
        });
        const report = analyzeProgram(res.definition, { schedule: res.derived.schedule });
        const openingHex = encodeOpeningHex(res.definition);
        return {
          ok: true as const,
          instructions: res.program.length,
          report,
          openingHex,
          stepCount: res.derived.stepCount.toString(),
          finalUnlockHeight: res.derived.finalUnlockHeight.toString(),
          definitionJson: JSON.stringify(
            {
              mode: 'CUSTOM_ABI3',
              label,
              openingHex,
              stepCount: res.derived.stepCount.toString(),
              finalUnlockHeight: res.derived.finalUnlockHeight.toString(),
              deadlineHeight: recStart.toString(),
            },
            null,
            2,
          ),
        };
      }

      const res = buildTrancheVesting({
        beneficiary: beneficiary.trim(),
        firstUnlockHeight: cliff,
        periodBlocks: period,
        trancheMicronoid: step,
        matureAt: recStart,
        maxFeeMicronoid: maxFee,
      });
      const report = analyzeProgram(res.customEquivalent);
      const openingHex = encodeOpeningHex(res.customEquivalent);
      return {
        ok: true as const,
        instructions: res.program.length,
        report,
        openingHex,
        stepCount: 'template',
        finalUnlockHeight: recStart.toString(),
        definitionJson: JSON.stringify(
          {
            mode: 'STANDARD_TEMPLATE',
            label,
            definition: res.definition,
            openingHex,
          },
          null,
          2,
        ),
      };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    mode,
    label,
    beneficiary,
    recoveryAuthority,
    cliffHeight,
    periodBlocks,
    stepNoid,
    totalNoid,
    perCallCapNoid,
    claimWindowBlocks,
    recoveryStartHeight,
    maxFeeNoid,
  ]);

  const handleDownloadPack = () => {
    if (!built.ok) return;
    const blob = new Blob([built.definitionJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cadence-stage1-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setPackDownloaded(true);
  };

  const cliHandoff = useMemo(() => {
    if (!built.ok) return '';
    return [
      '# 1. Create canonical commitment on your local Parano1d node (zero custody):',
      `parano1d-cli contract create stage1-def.json --out opening.json`,
      '# 2. Fund the commitment in exact NOID (creates a live (slot_index, creation_id) output):',
      `parano1d-cli contract fund opening.json ${totalNoid}`,
      '# 3. Inspect live funded instances & export your Stage 2 Cohort Recovery Pack:',
      `parano1d-cli contract instances opening.json --limit 64`,
    ].join('\n');
  }, [built, totalNoid]);

  const copyCommands = () => {
    navigator.clipboard.writeText(cliHandoff).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <span className="text-[11px] font-mono uppercase tracking-wider text-emerald-400">
          ZERO-CUSTODY ABI 3 BUILDER
        </span>
        <h1 className="text-2xl sm:text-3xl font-bold text-white">
          Build &amp; Statically Audit a Treasury Commitment
        </h1>
        <p className="text-sm text-zinc-400">
          Configure a bounded 16-instruction ABI 3 program, run our live static analyzer in-browser,
          download your mandatory Stage 1 Opening Pack, and fund directly from your own Parano1d
          wallet.
        </p>
      </div>

      {/* Mode Switch */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => {
            setMode('CUSTOM_ABI3');
            setPackDownloaded(false);
          }}
          className={`text-left rounded-xl border p-4 transition cursor-pointer ${
            mode === 'CUSTOM_ABI3'
              ? 'border-emerald-500/60 bg-emerald-500/10'
              : 'border-white/10 bg-[#0F1318] hover:border-white/20'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-mono font-semibold text-emerald-300">
              CUSTOM_ABI3 (9 / 16 OPS)
            </span>
            <span className="text-[10px] font-mono text-zinc-400">RECOMMENDED</span>
          </div>
          <p className="text-xs text-zinc-300 mt-1.5">
            Cliff + stepped release + per-call cap + total ceiling + forfeit-on-miss claim window +
            distinct post-schedule recovery authority.
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setMode('STANDARD_TEMPLATE');
            setPackDownloaded(false);
          }}
          className={`text-left rounded-xl border p-4 transition cursor-pointer ${
            mode === 'STANDARD_TEMPLATE'
              ? 'border-emerald-500/60 bg-emerald-500/10'
              : 'border-white/10 bg-[#0F1318] hover:border-white/20'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-mono font-semibold text-zinc-200">
              STANDARD_TEMPLATE (4 / 16 OPS)
            </span>
            <span className="text-[10px] font-mono text-zinc-400">TRANCHE_VESTING</span>
          </div>
          <p className="text-xs text-zinc-400 mt-1.5">
            Direct adapter for Parano1d&apos;s native 4-instruction Gradual Unlock template
            (beneficiary = recovery authority).
          </p>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Form */}
        <div className="lg:col-span-7 rounded-xl border border-white/10 bg-[#0F1318] p-5 space-y-4">
          <h2 className="text-sm font-semibold text-white">Schedule Parameters (Exact Integer Math)</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-zinc-400">Instance Label</span>
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-white font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-zinc-400">Max Fee per Call (NOID)</span>
              <input
                value={maxFeeNoid}
                onChange={(e) => setMaxFeeNoid(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-white font-mono"
              />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="text-zinc-400">Beneficiary Address (bech32m o1…)</span>
              <input
                value={beneficiary}
                onChange={(e) => setBeneficiary(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-white font-mono"
              />
            </label>
            {mode === 'CUSTOM_ABI3' && (
              <label className="space-y-1 sm:col-span-2">
                <span className="text-zinc-400">Post-Schedule Recovery Authority (o1…)</span>
                <input
                  value={recoveryAuthority}
                  onChange={(e) => setRecoveryAuthority(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-white font-mono"
                />
              </label>
            )}
            <label className="space-y-1">
              <span className="text-zinc-400">
                {mode === 'CUSTOM_ABI3' ? 'Cliff Block Height' : 'First Unlock Height'}
              </span>
              <input
                value={cliffHeight}
                onChange={(e) => setCliffHeight(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-white font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-zinc-400">Period (Blocks)</span>
              <input
                value={periodBlocks}
                onChange={(e) => setPeriodBlocks(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-white font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-zinc-400">Tranche Step (NOID)</span>
              <input
                value={stepNoid}
                onChange={(e) => setStepNoid(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-white font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-zinc-400">Recovery Deadline Height</span>
              <input
                value={recoveryStartHeight}
                onChange={(e) => setRecoveryStartHeight(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-white font-mono"
              />
            </label>

            {mode === 'CUSTOM_ABI3' && (
              <>
                <label className="space-y-1">
                  <span className="text-zinc-400">Total Vesting Ceiling (NOID)</span>
                  <input
                    value={totalNoid}
                    onChange={(e) => setTotalNoid(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-white font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-400">Per-Call Cap (NOID)</span>
                  <input
                    value={perCallCapNoid}
                    onChange={(e) => setPerCallCapNoid(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-white font-mono"
                  />
                </label>
                <label className="space-y-1 sm:col-span-2">
                  <span className="text-zinc-400">
                    Claim Window (Blocks — missing a window freezes further claims until recovery)
                  </span>
                  <input
                    value={claimWindowBlocks}
                    onChange={(e) => setClaimWindowBlocks(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-white font-mono"
                  />
                </label>
              </>
            )}
          </div>
        </div>

        {/* Live Static Safety Analyzer Panel */}
        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-xl border border-white/10 bg-[#0F1318] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <span>Static ABI 3 Safety Audit</span>
              </h2>
              {built.ok && (
                <span className="font-mono text-xs px-2 py-0.5 rounded bg-white/5 border border-white/10 text-emerald-300">
                  {built.instructions} / {MAX_INSTRUCTIONS} OPS
                </span>
              )}
            </div>

            {!built.ok ? (
              <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-200 font-mono">
                {built.error}
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded bg-[#090B0E] border border-white/5 p-2.5">
                    <div className="text-[10px] font-mono text-zinc-500">OPENING SIZE</div>
                    <div className="font-mono text-white">699 bytes (NOIDOBJ3)</div>
                  </div>
                  <div className="rounded bg-[#090B0E] border border-white/5 p-2.5">
                    <div className="text-[10px] font-mono text-zinc-500">FINAL UNLOCK</div>
                    <div className="font-mono text-white">#{built.finalUnlockHeight}</div>
                  </div>
                </div>

                {built.report.issues.length === 0 ? (
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-emerald-200 flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                    <span>Zero errors, zero warnings. All u64, deadline &amp; dust guards pass.</span>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {built.report.issues.map((issue, idx) => (
                      <div
                        key={idx}
                        className={`rounded-lg border p-2.5 font-mono text-[11px] flex items-start gap-2 ${
                          issue.severity === 'error'
                            ? 'border-red-500/40 bg-red-500/10 text-red-200'
                            : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                        }`}
                      >
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        <span>
                          <strong>{issue.code}:</strong> {issue.message}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Mandatory Stage 1 Recovery Pack Gate */}
                <div className="pt-2 border-t border-white/10 space-y-2.5">
                  <div className="text-[11px] text-zinc-400 flex items-center gap-1.5">
                    <Lock className="h-3.5 w-3.5 text-amber-400" />
                    <span>
                      <strong>Mandatory Backup Gate:</strong> Download Stage 1 Opening Pack before
                      funding.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleDownloadPack}
                    disabled={!built.report.ok}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-400 disabled:bg-zinc-700 disabled:text-zinc-400 px-4 py-2.5 text-xs font-semibold text-[#090B0E] hover:bg-emerald-300 transition cursor-pointer"
                  >
                    <Download className="h-4 w-4" />
                    <span>
                      {packDownloaded
                        ? 'Stage 1 Pack Downloaded ✓'
                        : 'Download Stage 1 Opening Pack JSON'}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Zero-Custody CLI Handoff (Unlocked after Stage 1 download) */}
          {built.ok && packDownloaded && (
            <div className="rounded-xl border border-emerald-500/30 bg-[#0F1318] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-mono font-semibold text-emerald-300 flex items-center gap-1.5">
                  <Terminal className="h-4 w-4" />
                  <span>ZERO-CUSTODY CLI HANDOFF</span>
                </h3>
                <button
                  type="button"
                  onClick={copyCommands}
                  className="inline-flex items-center gap-1 text-[11px] font-mono text-zinc-300 hover:text-white cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>{copied ? 'Copied!' : 'Copy'}</span>
                </button>
              </div>
              <pre className="rounded-lg bg-[#090B0E] border border-white/10 p-3 text-[11px] text-zinc-300 overflow-x-auto leading-relaxed">
                {cliHandoff}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
