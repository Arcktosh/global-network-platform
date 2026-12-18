import type { Access, Enrolment } from '../screens';
import { Identity } from './brand';

function RegistrationFields({ fields, terms }: Enrolment) {
  return (
    <>
      {fields.map((f) => (
        <label key={f.id}>
          {f.label}
          {!f.required && ' (optional)'}
          {f.kind === 'select' ? (
            <select name={'custom:' + f.id} required={f.required}>
              <option value="">Select…</option>
              {f.choices.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          ) : (
            <input name={'custom:' + f.id} type={f.kind} maxLength={300} required={f.required} />
          )}
        </label>
      ))}
      {terms.map((a) => (
        <div key={a.id}>
          <details className="doc">
            <summary>
              {a.title} · v{a.version}
            </summary>
            <div className="agreement-copy">{a.body}</div>
          </details>
          <label className="check">
            <input required type="checkbox" name={'term:' + a.id} value={a.id} /> I accept {a.title} · v{a.version}
          </label>
        </div>
      ))}
    </>
  );
}

export function AccessScreen({ brand, user, mode, token, enrolment, t }: Access) {
  const back = (
    <p className="auth-switch">
      <button className="link-button" data-click="auth-login">
        {t('Back to sign in')}
      </button>
    </p>
  );
  const email = (
    <label>
      {t('Email address')}
      <input required name="email" type="email" autoComplete="email" maxLength={254} />
    </label>
  );
  const submit = (label: string, style = 'primary') => (
    <button type="submit" className={style}>
      {t(label)}
    </button>
  );
  const logout = (
    <form className="form" data-action="logout">
      {submit('Sign out', 'secondary')}
    </form>
  );
  let heading: string, description: string, form;
  if (token) {
    const verify = mode === 'verify-email',
      invite = mode === 'staff-invite';
    heading = verify ? 'Verify your email' : invite ? 'Accept staff invitation' : 'Reset password';
    description = verify
      ? 'Confirm this email belongs to your Global Network account.'
      : invite
        ? 'Set a staff password and enroll an authenticator after signing in.'
        : 'Create a new password. Your existing authenticator will still be required.';
    form = (
      <>
        <form className="form" data-action={invite ? 'staff-accept' : mode}>
          <input type="hidden" name="token" value={token} />
          {!verify && (
            <label>
              {t('New password')}
              <input
                type="password"
                name="password"
                minLength={invite ? 16 : 12}
                maxLength={128}
                autoComplete="new-password"
                required
              />
            </label>
          )}
          {submit(verify ? 'Confirm email' : invite ? 'Accept invitation' : 'Reset password')}
        </form>
        {back}
      </>
    );
  } else if (user?.recovery_only) {
    heading = 'Replace authenticator';
    description = 'You can only replace your authenticator here. Your accounts stay locked until you finish.';
    form = (
      <>
        <button type="button" className="primary full" data-click="authenticator">
          {t('Set up new authenticator')}
        </button>
        {logout}
      </>
    );
  } else if (user?.mfa_enabled) {
    heading = 'Verify sign-in';
    description = user.passkey_enrolled
      ? 'Verify using your enrolled passkey. If lost, a recovery code resets all enrolled passkeys.'
      : user.mfa_recovery_required
        ? 'Use another saved recovery code to continue replacing your authenticator.'
        : 'Open your authenticator app and enter the six digits beside your account. If the code changes, use the new one.';
    form = (
      <>
        {!user.mfa_recovery_required && (
          <form className="form" data-action={user.passkey_enrolled ? 'passkey-login' : 'mfa-login'}>
            {!user.passkey_enrolled && (
              <label>
                {t('Authenticator code')}
                <input
                  name="code"
                  inputMode="numeric"
                  pattern="[0-9]{3} ?[0-9]{3}"
                  maxLength={7}
                  autoComplete="one-time-code"
                  required
                />
              </label>
            )}
            {submit(user.passkey_enrolled ? 'Sign in with passkey' : 'Verify sign-in')}
          </form>
        )}
        <details className="doc">
          <summary>{t('Use a recovery code')}</summary>
          <form className="form" data-action="recovery-start">
            <label>
              {t('Recovery code')}
              <input name="code" minLength={43} maxLength={43} autoComplete="off" required />
            </label>
            {submit('Start recovery', 'secondary')}
          </form>
        </details>
        {logout}
      </>
    );
  } else if (mode === 'forgot') {
    heading = 'Forgot your password?';
    description = 'We will send reset instructions to your verified email if your account is eligible.';
    form = (
      <>
        <form className="form" data-action="forgot-password">
          {email}
          {submit('Request reset link')}
        </form>
        {back}
      </>
    );
  } else {
    const register = mode === 'register';
    heading = register ? 'Create your account' : 'Welcome back';
    description = register
      ? 'Register and verify your email before membership approval.'
      : 'Sign in to manage your Global Network account.';
    form = (
      <>
        <form className="form" data-action={register ? 'register' : 'login'}>
          {register && (
            <label>
              {t('Full name')}
              <input name="name" autoComplete="name" maxLength={120} required />
            </label>
          )}
          {email}
          <label>
            {t('Password')}
            <input
              name="password"
              type="password"
              autoComplete={register ? 'new-password' : 'current-password'}
              minLength={register ? 12 : undefined}
              maxLength={128}
              required
            />
          </label>
          {register && enrolment && <RegistrationFields {...enrolment} />}
          {submit(register ? 'Create account' : 'Sign in')}
        </form>
        {!register && (
          <p className="auth-switch">
            <button className="link-button" data-click="forgot">
              Forgot password?
            </button>
          </p>
        )}
        <p className="auth-switch">
          {t(register ? 'Already a member?' : 'New here?')}{' '}
          <button className="link-button" data-click="auth-mode">
            {t(register ? 'Sign in' : 'Create account')}
          </button>
        </p>
      </>
    );
  }
  return (
    <div className="auth-layout">
      <section className="auth-art">
        <Identity brand={brand} />
        <div className="intro">
          <h1>
            Your network.
            <br />
            Your financial future.
          </h1>
          <p>Manage membership, verification and communications securely in one place.</p>
        </div>
      </section>
      <section className="auth-main">
        <div className="auth-form">
          <h1>{t(heading)}</h1>
          <p>{t(description)}</p>
          {form}
        </div>
      </section>
    </div>
  );
}
