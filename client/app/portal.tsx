'use client';

import { useEffect, useRef, useState } from 'react';
import type { AuthenticatorFlow } from '../authenticator';
import { AuthenticatorSetup } from './authenticator-setup';
import type { Screen } from '../screens';
import { AccessScreen } from './access';
import { WorkspaceScreen } from './workspace';

export default function Portal({ section }: { section: string }) {
  const root = useRef<HTMLDivElement>(null);
  const [setup, showSetup] = useState<AuthenticatorFlow | null>(null);
  const [screen, show] = useState<Screen>();
  useEffect(() => {
    let active = true,
      dispose: (() => void) | undefined;
    import('../controller')
      .then(({ mountPortal }) => {
        if (active && root.current)
          dispose = mountPortal(
            root.current,
            section,
            (next) => {
              if (active) show(next);
            },
            (flow) => {
              if (active) showSetup(flow);
            }
          );
      })
      .catch(() => {
        if (active) show({ kind: 'error', message: 'Reload the portal to get the latest application files.' });
      });
    return () => {
      active = false;
      dispose?.();
    };
  }, [section]);
  return (
    <>
      <div id="app" ref={root}>
        {!screen && (
          <div className="loading-screen" role="status">
            Loading…
          </div>
        )}
        {screen?.kind === 'error' && (
          <main className="container">
            <h1>Connection unavailable</h1>
            <p>{screen.message}</p>
            <button className="secondary" onClick={() => window.location.reload()}>
              Try again
            </button>
          </main>
        )}
        {screen?.kind === 'auth' && (
          <AccessScreen key={screen.mode + String(screen.user?.mfa_enabled)} {...screen} />
        )}
        {screen?.kind === 'workspace' && <WorkspaceScreen key={screen.view} {...screen} />}
      </div>
      {setup && <AuthenticatorSetup flow={setup} close={() => showSetup(null)} />}
      <div id="toast" role="status" aria-live="polite" />
      <dialog id="dialog" aria-label="Account action">
        <div id="dialog-content" />
        <form method="dialog">
          <button className="secondary full">Cancel</button>
        </form>
      </dialog>
    </>
  );
}
