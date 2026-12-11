'use client';
import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

export default function LoginForm({ devCredentials }: { devCredentials: { email: string; password: string } | null }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = searchParams.get('next') || '/';
  const [email, setEmail] = useState(devCredentials?.email || '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(body.error || 'Login failed.');
        return;
      }
      router.replace(next.startsWith('/') ? next : '/');
      router.refresh();
    } catch {
      setError('Could not reach the login endpoint.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="panel w-full max-w-md p-7">
      <p className="mb-1 text-xs uppercase tracking-[0.35em] text-violet-400">Agentic Video Studio</p>
      <h1 className="mb-1 text-2xl font-bold">Sign in to edit</h1>
      <p className="muted mb-6 text-sm">The editor workspace, media, timelines and AI actions require a signed-in session.</p>
      <label className="mb-4 block text-xs font-medium">
        Email
        <input
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
        />
      </label>
      <label className="mb-4 block text-xs font-medium">
        Password
        <input
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
        />
      </label>
      {error && <p role="alert" className="mb-3 rounded-lg border border-red-900 bg-red-950/60 p-2 text-xs text-red-300">{error}</p>}
      <button type="submit" disabled={busy} className="w-full rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-semibold hover:bg-violet-500 disabled:opacity-50">
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
      {devCredentials && (
        <div className="mt-5 rounded-lg border border-amber-900/70 bg-amber-950/30 p-3 text-xs text-amber-200">
          <p className="font-semibold">Local dev login</p>
          <p className="mt-1 font-mono">{devCredentials.email}</p>
          <p className="font-mono">{devCredentials.password}</p>
          <button
            type="button"
            onClick={() => {
              setEmail(devCredentials.email);
              setPassword(devCredentials.password);
            }}
            className="mt-2 rounded border border-amber-700 px-2 py-1 hover:bg-amber-900/40"
          >
            Fill dev credentials
          </button>
        </div>
      )}
    </form>
  );
}
