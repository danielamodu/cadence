import React from 'react';
import { ShieldCheck, Radio, AlertTriangle } from 'lucide-react';
import type { HealthResponse } from '../lib/api.js';

export type RoutePath = '/' | '/verify' | '/create' | '/proofs' | `/cohort/${string}`;

interface LayoutProps {
  route: string;
  onNavigate: (path: string) => void;
  health: HealthResponse | null;
  children: React.ReactNode;
}

const NAV_ITEMS = [
  { label: 'Overview', path: '/' },
  { label: 'Builder', path: '/create' },
  { label: 'Dual-Proof Verifier', path: '/verify' },
  { label: 'Adversarial Proofs', path: '/proofs' },
];

export function Layout({ route, onNavigate, health, children }: LayoutProps) {
  const nodeOnline = health?.node.online === true;
  const height = health?.node.height;

  return (
    <div className="min-h-screen bg-[#090B0E] text-[#F4F6F8] bg-precision-grid flex flex-col">
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#090B0E]/90 backdrop-blur-md">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="flex items-center gap-3 text-left group cursor-pointer"
          >
            <span className="inline-flex h-8 w-8 items-center justify-center rounded bg-white p-1.5 shadow-sm">
              <svg viewBox="0 0 24 24" className="h-full w-full" aria-hidden="true">
                <path d="M2 3h7l5 5V3h8v8H2V3zm0 10h7l5 5v-5h8v8H2v-8z" fill="#CC0000" />
              </svg>
            </span>
            <span className="flex flex-col leading-none">
              <span className="text-sm font-bold tracking-[0.14em] uppercase text-white">
                CADENCE
              </span>
              <span className="text-[10px] font-mono tracking-wider text-zinc-400 mt-0.5">
                PARANO1D · ABI 3 TREASURY
              </span>
            </span>
          </button>

          <nav className="hidden md:flex items-center gap-1" aria-label="Main navigation">
            {NAV_ITEMS.map((item) => {
              const active =
                item.path === '/'
                  ? route === '/' || route.startsWith('/cohort/')
                  : route === item.path;
              return (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => onNavigate(item.path)}
                  className={`px-3 py-1.5 rounded text-xs font-medium transition cursor-pointer ${
                    active
                      ? 'bg-white/10 text-white border border-white/15'
                      : 'text-zinc-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            {nodeOnline ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-mono text-emerald-300">
                <Radio className="h-3 w-3 text-emerald-400 animate-pulse" />
                <span>#{height?.toLocaleString() ?? 'LIVE'}</span>
              </span>
            ) : (
              <span
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-mono text-amber-300"
                title="API running in degraded cached-snapshot mode (node RPC unreachable)"
              >
                <AlertTriangle className="h-3 w-3 text-amber-400" />
                <span>SNAPSHOT MODE</span>
              </span>
            )}
          </div>
        </div>

        {/* Mobile nav */}
        <div className="md:hidden border-t border-white/5 px-4 py-2 flex items-center gap-1 overflow-x-auto">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.path}
              type="button"
              onClick={() => onNavigate(item.path)}
              className={`px-2.5 py-1 rounded text-xs whitespace-nowrap cursor-pointer ${
                route === item.path ? 'bg-white/10 text-white' : 'text-zinc-400'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-6xl px-4 sm:px-6 py-8 sm:py-10">
        {children}
      </main>

      <footer className="border-t border-white/10 bg-[#090B0E]/80 py-6 text-xs text-zinc-500">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <span>
              Zero custody. Consensus enforces the schedule; Cadence only inspects &amp; verifies.
            </span>
          </div>
          <div className="font-mono text-[11px] text-zinc-500">
            BEYONDQUANTUM · FINANCE &amp; PAYMENTS · NOID = 1,000,000 μNOID
          </div>
        </div>
      </footer>
    </div>
  );
}
