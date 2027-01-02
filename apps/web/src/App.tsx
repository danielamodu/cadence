import React, { useEffect, useState } from 'react';
import { Layout } from './components/Layout.js';
import { fetchHealth, type HealthResponse } from './lib/api.js';
import { LandingPage } from './pages/LandingPage.js';
import { CohortPage } from './pages/CohortPage.js';
import { CreatePage } from './pages/CreatePage.js';
import { VerifyPage } from './pages/VerifyPage.js';
import { ProofsPage } from './pages/ProofsPage.js';

export const APP_NAME = 'Cadence';

function readPathname(): string {
  if (typeof window === 'undefined') return '/';
  return window.location.pathname || '/';
}

export default function App() {
  const [route, setRoute] = useState<string>(readPathname);
  const [health, setHealth] = useState<HealthResponse | null>(null);

  useEffect(() => {
    const onPop = () => setRoute(readPathname());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    let alive = true;
    const poll = () => {
      fetchHealth()
        .then((res) => {
          if (alive) setHealth(res);
        })
        .catch(() => {
          if (alive) {
            setHealth({
              ok: true,
              service: 'cadence-api',
              node: { online: false, degradedMode: true },
            });
          }
        });
    };
    poll();
    const timer = window.setInterval(poll, 15_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  const navigate = (path: string) => {
    if (typeof window !== 'undefined' && window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setRoute(path);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  let page: React.ReactNode;
  if (route === '/verify') {
    page = <VerifyPage />;
  } else if (route === '/create') {
    page = <CreatePage />;
  } else if (route === '/proofs') {
    page = <ProofsPage />;
  } else if (route.startsWith('/cohort/')) {
    const slug = decodeURIComponent(route.slice('/cohort/'.length));
    page = <CohortPage slug={slug} onNavigate={navigate} />;
  } else {
    page = <LandingPage onNavigate={navigate} />;
  }

  return (
    <Layout route={route} onNavigate={navigate} health={health}>
      {page}
    </Layout>
  );
}
