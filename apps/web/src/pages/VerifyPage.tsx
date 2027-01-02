import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileJson,
  ShieldAlert,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  verifyLineage,
  type CadenceEvidenceBundle,
} from '@cadence/core';
import {
  verifyEvidenceBundleApi,
  type VerifyBundleResponse,
} from '../lib/api.js';
import { VERIFIER_PRESETS } from '../lib/presets.js';

export function VerifyPage() {
  const [rawJson, setRawJson] = useState('');
  const [activePreset, setActivePreset] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VerifyBundleResponse | null>(null);

  const runVerify = async (bundle: CadenceEvidenceBundle) => {
    setVerifying(true);
    setError(null);
    setResult(null);

    // 1. Instant client-side offline lineage check before even touching API
    const lineage = verifyLineage(bundle);
    if (lineage.status === 'INVALID') {
      setResult({
        historical: {
          status: 'INVALID',
          issues: lineage.issues,
          transitionsChecked: 0,
          latestCommitmentAddress: null,
          latestOpeningHex: null,
        },
        liveState: {
          status: 'UNKNOWN_OFFLINE',
          details: ['Live state check skipped: bundle failed client-side lineage continuity.'],
        },
      });
      setVerifying(false);
      return;
    }

    // 2. Stateless dual-proof verification via co-located API (node verifyObjectReceipt + live State)
    try {
      const verdict = await verifyEvidenceBundleApi(bundle);
      setResult(verdict);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification request failed');
    } finally {
      setVerifying(false);
    }
  };

  const handlePreset = (presetId: string) => {
    const preset = VERIFIER_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setActivePreset(presetId);
    setRawJson(JSON.stringify(preset.bundle, null, 2));
    void runVerify(preset.bundle);
  };

  const handleFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? '');
      setActivePreset(null);
      setRawJson(text);
      try {
        const parsed = JSON.parse(text) as CadenceEvidenceBundle;
        void runVerify(parsed);
      } catch {
        setError('Uploaded file is not valid JSON.');
      }
    };
    reader.readAsText(file);
  };

  const handleManualVerify = () => {
    try {
      const parsed = JSON.parse(rawJson) as CadenceEvidenceBundle;
      void runVerify(parsed);
    } catch {
      setError('Input is not valid JSON.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <span className="text-[11px] font-mono uppercase tracking-wider text-emerald-400">
          DUAL-PROOF VERIFIER · ZERO WALLET REQUIRED
        </span>
        <h1 className="text-2xl sm:text-3xl font-bold text-white">
          Verify Portable Receipts &amp; Live State Separately
        </h1>
        <p className="text-sm text-zinc-400 max-w-3xl">
          Parano1d prunes block bodies after 42 blocks. A valid historical receipt proves a past
          transition occurred, <strong>not</strong> that funds remain unspent today. Cadence always
          checks unbroken lineage and reports both verdicts on separate cards.
        </p>
      </div>

      {/* 1-Click Judge Presets */}
      <section className="space-y-2.5">
        <div className="text-xs font-mono uppercase text-zinc-400">
          1-Click Verification Presets (No Local File Needed)
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {VERIFIER_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => handlePreset(preset.id)}
              className={`text-left rounded-xl border p-4 transition cursor-pointer space-y-1.5 ${
                activePreset === preset.id
                  ? 'border-emerald-500/60 bg-emerald-500/10'
                  : 'border-white/10 bg-[#0F1318] hover:border-white/25'
              }`}
            >
              <div className="text-[10px] font-mono text-emerald-400">{preset.badge}</div>
              <div className="text-sm font-semibold text-white">{preset.label}</div>
              <p className="text-xs text-zinc-400 leading-relaxed">{preset.description}</p>
            </button>
          ))}
        </div>
      </section>

      {/* Strictly Separated Dual-Proof Verdict Cards */}
      {result && (
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Card 1: Historical & Lineage Proof */}
          <div
            className={`rounded-xl border p-5 space-y-3 ${
              result.historical.status === 'VALID'
                ? 'border-emerald-500/40 bg-emerald-500/10'
                : result.historical.status === 'INVALID'
                  ? 'border-red-500/40 bg-red-500/10'
                  : 'border-amber-500/40 bg-amber-500/10'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase text-zinc-300">
                1. Historical &amp; Lineage Proof (Receipts)
              </span>
              {result.historical.status === 'VALID' ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-400" />
              ) : result.historical.status === 'INVALID' ? (
                <XCircle className="h-5 w-5 text-red-400" />
              ) : (
                <AlertTriangle className="h-5 w-5 text-amber-400" />
              )}
            </div>
            <div className="text-xl font-mono font-bold text-white">
              {result.historical.status}
            </div>
            <p className="text-xs text-zinc-300">
              Survives 42-block body pruning. Checked {result.historical.transitionsChecked}{' '}
              transition receipt(s) + immutable opening lineage.
            </p>
            {result.historical.issues.length > 0 && (
              <ul className="space-y-1 text-xs font-mono text-red-200 bg-black/30 rounded p-2.5">
                {result.historical.issues.map((iss, i) => (
                  <li key={i}>• {iss}</li>
                ))}
              </ul>
            )}
          </div>

          {/* Card 2: Live Unspentness (State) */}
          <div
            className={`rounded-xl border p-5 space-y-3 ${
              result.liveState.status === 'UNSPENT'
                ? 'border-emerald-500/40 bg-emerald-500/10'
                : result.liveState.status === 'UNKNOWN_OFFLINE'
                  ? 'border-amber-500/40 bg-amber-500/10'
                  : 'border-zinc-500/40 bg-zinc-500/10'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase text-zinc-300">
                2. Live Unspentness (O(1) Node State)
              </span>
              {result.liveState.status === 'UNSPENT' ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-400" />
              ) : (
                <ShieldAlert className="h-5 w-5 text-amber-400" />
              )}
            </div>
            <div className="text-xl font-mono font-bold text-white">
              {result.liveState.status}
            </div>
            <p className="text-xs text-zinc-300">
              Separate real-time query against Parano1d State for the latest{' '}
              <code>(slot_index, creation_id)</code> incarnation.
            </p>
            {result.liveState.details.length > 0 && (
              <ul className="space-y-1 text-xs font-mono text-zinc-200 bg-black/30 rounded p-2.5">
                {result.liveState.details.map((d, i) => (
                  <li key={i}>• {d}</li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {error && (
        <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs font-mono text-red-200">
          {error}
        </div>
      )}

      {/* Drag & Drop / Paste JSON */}
      <section className="rounded-xl border border-white/10 bg-[#0F1318] p-5 space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <FileJson className="h-4 w-4 text-emerald-400" />
            <span>Upload or Paste CadenceEvidenceBundle JSON</span>
          </div>
          <label className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 px-3 py-1.5 text-xs text-white cursor-pointer">
            <Upload className="h-3.5 w-3.5" />
            <span>Choose .json file</span>
            <input
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFile(file);
              }}
            />
          </label>
        </div>

        <textarea
          rows={9}
          value={rawJson}
          onChange={(e) => {
            setRawJson(e.target.value);
            setActivePreset(null);
          }}
          placeholder='Paste a CadenceEvidenceBundle v1 JSON here or click a preset above…'
          className="w-full rounded-lg border border-white/10 bg-[#090B0E] p-3 text-xs font-mono text-zinc-200 focus:outline-none focus:border-emerald-500/50"
        />

        <div className="flex items-center justify-between gap-3 flex-wrap">
          <span className="text-[11px] font-mono text-zinc-500">
            Trustless CLI equivalent: <code>cadence bundle verify bundle.json --rpc http://127.0.0.1:9601</code>
          </span>
          <button
            type="button"
            disabled={!rawJson.trim() || verifying}
            onClick={handleManualVerify}
            className="rounded-lg bg-emerald-400 disabled:bg-zinc-700 disabled:text-zinc-400 px-4 py-2 text-xs font-semibold text-[#090B0E] hover:bg-emerald-300 transition cursor-pointer"
          >
            {verifying ? 'Verifying…' : 'Run Dual-Proof Verification'}
          </button>
        </div>
      </section>
    </div>
  );
}
