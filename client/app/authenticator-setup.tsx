import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { authenticatorUri, type AuthenticatorFlow } from '../authenticator';

type SetupProps = { flow: AuthenticatorFlow; close: () => void };

function LinkPhone({ flow, secret }: { flow: AuthenticatorFlow; secret: string }) {
  const { issuer, account, t } = flow;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [manual, setManual] = useState(false);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [copyMessage, setCopyMessage] = useState('');
  useEffect(() => {
    const target = canvas.current;
    if (!target || manual) return;
    let active = true;
    setReady(false);
    // Only the local canvas receives the URI. No image URL or remote QR service.
    import('qrcode')
      .then(async ({ default: qr }) => {
        if (!active) return;
        await qr.toCanvas(target, authenticatorUri(issuer, account, secret), { margin: 4, scale: 8 });
        // The encoder writes its pixel dimensions as inline styles. Keep the high
        // resolution backing buffer and let CSS size the image to the dialog.
        target.removeAttribute('style');
        if (active) setReady(true);
      })
      .catch(() => {
        if (active) {
          setFailed(true);
          setManual(true);
        }
      });
    return () => {
      active = false;
      target.width = 0;
    };
  }, [manual, issuer, account, secret]);

  useLayoutEffect(() => {
    if (manual) document.getElementById('manual-instructions')?.focus();
  }, [manual]);

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(secret);
      setCopyMessage(t('Key copied. Paste it into your authenticator, then copy something else to clear it.'));
    } catch {
      setCopyMessage(t('Press and hold the key to copy it, or type it into the app.'));
    }
  }

  return (
    <>
      <p className="setup-private">
        {t('Keep the QR code and setup key private. Anyone with them can generate your codes.')}
      </p>
      {manual ? (
        <>
          {failed && <p role="status">{t('The QR code could not load. You can still use the setup key.')}</p>}
          <p tabIndex={-1} id="manual-instructions">
            {t(
              'Copy the key below. In your authenticator, tap + and choose Enter a setup key. Use these details and tap Add.'
            )}
          </p>
          <dl className="setup-details">
            <dt>{t('Account name')}</dt>
            <dd>
              {issuer} · {account}
            </dd>
            <dt>{t('Key type')}</dt>
            <dd>{t('Time based')}</dd>
            <dt>{t('Setup key')}</dt>
            <dd>
              <code className="secret">{secret}</code>
            </dd>
          </dl>
          <button type="button" className="secondary" onClick={copyKey}>
            {t('Copy setup key')}
          </button>
          <p role="status">{copyMessage}</p>
          {!failed && (
            <button type="button" className="link-button" onClick={() => setManual(false)}>
              {t('Show QR code')}
            </button>
          )}
        </>
      ) : (
        <>
          <button
            type="button"
            className="link-button"
            onClick={() => {
              setManual(true);
              setCopyMessage('');
            }}
          >
            {t('On the same phone or unable to scan? Use a setup key')}
          </button>
          <p>
            {t(
              'Open your authenticator app. Tap +, choose Scan a QR code and allow camera access. Point your phone at the square below.'
            )}
          </p>
          {!ready && <p role="status">{t('Preparing QR code…')}</p>}
          <canvas
            hidden={!ready}
            ref={canvas}
            role="img"
            aria-label={t('Scan this QR code with your authenticator app')}
          />
        </>
      )}
    </>
  );
}

export function AuthenticatorSetup({ flow, close }: SetupProps) {
  const { recovery, t } = flow;
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  useLayoutEffect(() => {
    dialog.current!.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, [step]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const input = event.currentTarget.querySelector('input')!;
    const value = input.value;
    setError('');
    setBusy(true);
    try {
      if (step === 1) {
        const key = await flow.begin(value);
        input.value = '';
        setSecret(key);
        setStep(2);
      } else {
        await flow.finish(value.replace(/\s/g, ''));
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      setError(
        message === 'Invalid authenticator code'
          ? t(
              'That code did not work. Wait for a fresh code and try again. Check that your phone sets the time automatically.'
            )
          : message === 'Authentication failed'
            ? t('Check your password and try again.')
            : message || t('Please try again.')
      );
      input.value = '';
      input.focus();
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      className="setup-dialog"
      aria-labelledby="setup-heading"
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="setup-steps" aria-hidden="true">
        {[1, 2, 3].map((n) => (
          <span key={n} className={step >= n ? 'done' : ''} />
        ))}
      </div>
      <h2 id="setup-heading" tabIndex={-1} ref={heading}>
        <small>
          {t('Step')} {step} {t('of')} 3
        </small>
        {step === 1
          ? t('Get your phone ready')
          : step === 2
            ? t('Add your account')
            : t('Enter your six-digit code')}
      </h2>
      {step === 1 && (
        <>
          <p>{t('An authenticator app gives you a code on your phone each time you sign in.')}</p>
          <details>
            <summary>{t('I need help getting an authenticator app')}</summary>
            <ol>
              <li>
                {t('On your phone, open the store for your device and look for Google Authenticator by Google.')}
                <div className="setup-stores">
                  <a
                    href="https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Android · Google Play ↗
                  </a>
                  <a
                    href="https://apps.apple.com/app/google-authenticator/id388497605"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    iPhone · App Store ↗
                  </a>
                </div>
              </li>
              <li>
                {t('Tap Install or Get, then open the app. You can choose to use it without a Google account.')}
              </li>
              <li>{t('Return to this page. Keep the app installed so you can sign in next time.')}</li>
            </ol>
          </details>
          <form key="begin" onSubmit={submit}>
            <label>
              {t('Confirm password')}
              <input
                name="password"
                type="password"
                required
                autoComplete="current-password"
                aria-describedby="setup-password-hint"
              />
            </label>
            <p id="setup-password-hint">{t('Enter the password you use to sign in here.')}</p>
            {error && <p role="alert">{error}</p>}
            <button type="submit" className="primary" disabled={busy}>
              {t('Show QR code')}
            </button>
          </form>
        </>
      )}
      {step === 2 && (
        <>
          <LinkPhone flow={flow} secret={secret} />
          <button type="button" className="primary" onClick={() => setStep(3)}>
            {t('I can see a six-digit code')}
          </button>
        </>
      )}
      {step === 3 && (
        <>
          <p>{t('Look in your authenticator for the newest entry for this account.')}</p>
          <strong className="setup-account">
            {flow.issuer} · {flow.account}
          </strong>
          <form key="finish" onSubmit={submit}>
            <label>
              {t(recovery ? 'New authenticator code' : 'Authenticator code')}
              <input
                name="code"
                type="text"
                autoComplete="one-time-code"
                required
                inputMode="numeric"
                pattern="[0-9]{3} ?[0-9]{3}"
                maxLength={7}
                aria-describedby="setup-code-hint"
              />
            </label>
            <p id="setup-code-hint">{t('The code changes every 30 seconds. If it changes, use the new one.')}</p>
            {error && <p role="alert">{error}</p>}
            <button type="submit" className="primary" disabled={busy}>
              {t(recovery ? 'Confirm new authenticator' : 'Enable two-factor authentication')}
            </button>
            <button
              type="button"
              className="link-button"
              disabled={busy}
              onClick={() => {
                setError('');
                setStep(2);
              }}
            >
              {t('Back to setup options')}
            </button>
          </form>
        </>
      )}
      <button type="button" className="link-button setup-cancel" disabled={busy} onClick={close}>
        {t('Cancel')}
      </button>
    </dialog>
  );
}
