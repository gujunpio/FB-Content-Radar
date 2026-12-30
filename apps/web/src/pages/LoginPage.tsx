import { useState, type FormEvent } from 'react';
import { api, type AuthUser } from '../lib/api.js';
import { VI } from '../vi.js';

interface LoginPageProps {
  hasUsers: boolean;
  onAuthenticated: (user: AuthUser) => void;
}

export function LoginPage({ hasUsers, onAuthenticated }: LoginPageProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [bootstrapToken, setBootstrapToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSetup = !hasUsers;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = isSetup
        ? await api.setupAdmin(email, password, bootstrapToken)
        : await api.login(email, password);
      onAuthenticated(res.user);
    } catch {
      setError(isSetup ? VI.auth.setupError : VI.auth.loginError);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-dvh items-center justify-center bg-meta-surface-soft px-4 py-10">
      <div
        className="w-full max-w-md rounded-[32px] border border-meta-hairline-soft bg-meta-canvas p-8"
        style={{ boxShadow: 'var(--shadow-modal)' }}
      >
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-meta-primary text-xl font-bold text-meta-canvas"
          >
            G
          </span>
          <div>
            <p className="text-[12px] font-bold tracking-wider text-meta-primary uppercase">
              {VI.brand}
            </p>
            <h1 className="text-[22px] font-medium text-meta-ink-deep">
              {isSetup ? VI.auth.setupTitle : VI.auth.loginTitle}
            </h1>
          </div>
        </div>
        {isSetup && <p className="mt-3 text-[13px] leading-[1.43] text-meta-steel">{VI.auth.setupHint}</p>}

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-[16px] border border-meta-critical/30 bg-meta-critical/10 px-4 py-3 text-[13px] font-bold text-meta-critical"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="auth-email" className="block text-[12px] font-bold text-meta-charcoal">
              {VI.auth.emailLabel}
            </label>
            <input
              id="auth-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1.5 h-11 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas px-3.5 text-[15px] text-meta-ink"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-[12px] font-bold text-meta-charcoal">
              {VI.auth.passwordLabel}
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={8}
              autoComplete={isSetup ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1.5 h-11 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas px-3.5 text-[15px] text-meta-ink"
            />
          </div>

          {isSetup && (
            <div>
              <label htmlFor="auth-bootstrap" className="block text-[12px] font-bold text-meta-charcoal">
                {VI.auth.bootstrapTokenLabel}
              </label>
              <input
                id="auth-bootstrap"
                type="password"
                required
                value={bootstrapToken}
                onChange={(e) => setBootstrapToken(e.target.value)}
                className="mt-1.5 h-11 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas px-3.5 text-[15px] text-meta-ink"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="min-h-11 w-full rounded-[100px] bg-meta-primary px-6 py-3 text-[14px] font-bold tracking-[-0.14px] text-meta-canvas transition-colors hover:bg-meta-primary-deep cursor-pointer disabled:bg-meta-disabled disabled:cursor-not-allowed"
          >
            {submitting
              ? VI.auth.loggingIn
              : isSetup
                ? VI.auth.setupSubmit
                : VI.auth.loginSubmit}
          </button>
        </form>
      </div>
    </main>
  );
}
