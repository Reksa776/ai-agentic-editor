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
      <p className="mb-3 text-sm font-medium text-blue-400">Video Studio</p>
      <h1 className="hero-title mb-3" style={{ fontSize: "2.5rem" }}>Selamat datang <span className="hero-accent">kembali.</span></h1>
      <p className="muted mb-8 text-base">Masuk untuk mulai membuat video dengan AI.</p>
      <label className="mb-5 block text-base font-medium">
        Email
        <input
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className="mt-2 w-full border border-slate-700 bg-slate-950 px-4 py-3 text-base"
        />
      </label>
      <label className="mb-5 block text-base font-medium">
        Password
        <input
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="mt-2 w-full border border-slate-700 bg-slate-950 px-4 py-3 text-base"
        />
      </label>
      {error && <p role="alert" className="mb-3 rounded-lg border border-red-900 bg-red-950/60 p-2 text-xs text-red-300">{error}</p>}
      <button type="submit" disabled={busy} className="w-full bg-blue-600 px-4 py-3.5 text-lg font-semibold text-white hover:bg-blue-500 disabled:opacity-50">
        {busy ? 'Masuk…' : 'Masuk'}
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
