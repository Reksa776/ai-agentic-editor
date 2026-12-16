'use client';
import { useCallback, useEffect, useState } from 'react';
import type { SourceFile } from './types';

type Run = { status: 'idle' | 'running' | 'done' | 'error'; stage?: string; error?: string; id?: string; name?: string; summary?: string; previewUrl?: string };

export default function EditorBrainStyle({ projectId, sources, hasReference }: { projectId: string; sources: SourceFile[]; hasReference: boolean }) {
  const [run, setRun] = useState<Run>({ status: 'idle' });
  const [sample, setSample] = useState('');
  const [error, setError] = useState('');
  const url = `/api/projects/${projectId}/reference/style`;
  const refresh = useCallback(() => fetch(url).then((r) => (r.ok ? r.json() : null)).then((data) => { if (data) setRun(data); }).catch(() => {}), [url]);

  useEffect(() => { setRun({ status: 'idle' }); setError(''); setSample(''); void refresh(); }, [refresh]);
  useEffect(() => {
    if (run.status !== 'running') return;
    const timer = setInterval(refresh, 4000);
    return () => clearInterval(timer);
  }, [run.status, refresh]);

  const start = async () => {
    setError('');
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sample }) });
    if (!response.ok) { setError((await response.json().catch(() => ({}))).error || 'Gagal memulai.'); return; }
    setRun({ status: 'running', stage: 'Memulai…' });
  };
  const busy = run.status === 'running';

  return (
    <div className="mt-3 rounded-md border border-slate-800 p-3">
      <p className="text-xs font-medium text-slate-200">Referensi → Gaya Editor Brain</p>
      <p className="muted text-xs">Claude meniru tata letak, huruf, warna, dan gerak referensi jadi gaya bernomor (P01, P02, …). Mirip, tidak persis sama.</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <select aria-label="Video contoh untuk preview" value={sample} onChange={(event) => setSample(event.target.value)} disabled={busy} className="max-w-[260px] rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs disabled:opacity-50">
          <option value="">Preview pakai latar polos</option>
          {sources.map((source) => <option key={source.path} value={source.path}>Preview pakai {source.name}</option>)}
        </select>
        <button type="button" onClick={start} disabled={busy || !hasReference} className="rounded-md bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50">
          {busy ? 'Membuat gaya…' : 'Buat gaya'}
        </button>
      </div>
      {busy && <p className="mt-2 text-xs text-slate-300">{run.stage}</p>}
      {(error || run.status === 'error') && <p className="mt-2 rounded border border-red-900 bg-red-950/40 p-2 text-xs text-red-300">{error || run.error}</p>}
      {run.status === 'done' && (
        <div className="mt-2">
          <p className="text-xs text-emerald-200">{run.id} · {run.name}</p>
          <p className="muted text-xs">{run.summary}</p>
          <video src={run.previewUrl} controls className="mt-2 max-h-96 rounded-lg border border-slate-700 bg-black" />
        </div>
      )}
    </div>
  );
}
