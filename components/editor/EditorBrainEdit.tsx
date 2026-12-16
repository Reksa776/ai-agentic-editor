'use client';
import Icon from './Icon';
import { useCallback, useEffect, useRef, useState } from 'react';

type Style = { id: string; name: string; category: string; matte: boolean };
type Result = { video: string; styleId: string; source: string; plan: string; createdAt: string; folder: string; footage?: string; opening?: string; closing?: string; openUntil?: number; closeFrom?: number };
type State = { draft?: { script: string; createdAt: string }; styles: Style[]; inputs: string[]; results: Result[]; status: 'idle' | 'running' | 'done' | 'error'; stage?: string; error?: string };

const field = 'border border-slate-700 bg-slate-950 px-4 py-2 text-sm disabled:opacity-50';

export default function EditorBrainEdit({ projectId, embedded = false }: { projectId: string; embedded?: boolean }) {
  const [state, setState] = useState<State | null>(null);
  const [source, setSource] = useState('');
  const [styleId, setStyleId] = useState('');
  const [language, setLanguage] = useState('id');
  const [notes, setNotes] = useState('');
  const [revise, setRevise] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'file' | 'prompt'>('file');
  const [brief, setBrief] = useState('');
  const [seconds, setSeconds] = useState('25');
  const [script, setScript] = useState('');
  const [voice, setVoice] = useState('female');
  const [tone, setTone] = useState('hangat');
  const [footage, setFootage] = useState('');
  const [opening, setOpening] = useState('');
  const [closing, setClosing] = useState('');
  const [openUntil, setOpenUntil] = useState('');
  const [closeFrom, setCloseFrom] = useState('');
  const [uploading, setUploading] = useState(false);
  const [twoVersions, setTwoVersions] = useState(true);
  const [styleIdB, setStyleIdB] = useState('');
  const queued = useRef<Record<string, unknown> | null>(null);
  const target = useRef<'source' | 'footage'>('source');
  const fileRef = useRef<HTMLInputElement>(null);
  const url = `/api/projects/${projectId}/editor-brain`;
  const refresh = useCallback(() => fetch(url).then((r) => (r.ok ? r.json() : null)).then((data) => { if (data) setState(data); }).catch(() => {}), [url]);

  useEffect(() => { setState(null); setSource(''); setRevise(null); setNotes(''); setError(''); setBrief(''); setScript(''); setFootage(''); setOpening(''); setClosing(''); setOpenUntil(''); setCloseFrom(''); void refresh(); }, [refresh]);
  const busy = state?.status === 'running';
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(refresh, 4000);
    return () => clearInterval(timer);
  }, [busy, refresh]);

  // A newly written draft fills the editable script box.
  useEffect(() => { if (state?.draft) setScript(state.draft.script); }, [state?.draft?.createdAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const post = async (body: Record<string, unknown>) => {
    setError('');
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!response.ok) { setError((await response.json().catch(() => ({}))).error || 'Gagal memulai.'); return false; }
    await refresh();
    return true;
  };

  const upload = async (file: File) => {
    setUploading(true);
    setError('');
    const form = new FormData();
    form.append('kind', 'source');
    form.append('files', file);
    const response = await fetch(`/api/projects/${projectId}/upload`, { method: 'POST', body: form }).catch(() => null);
    if (!response?.ok) setError((await response?.json().catch(() => null))?.error || 'Upload gagal.');
    else {
      const saved = (await response.json()).saved[0].relativePath;
      if (target.current === 'footage') setFootage(saved); else setSource(saved);
    }
    await refresh();
    setUploading(false);
  };

  // Revising reuses the voice or footage of the earlier result, so it never needs a new script.
  const fromPrompt = mode === 'prompt' && !revise;
  const start = async () => {
    const parts = { opening, closing, openUntil: opening ? openUntil : '', closeFrom: closing ? closeFrom : '' };
    const body = fromPrompt
      ? { styleId, language, notes, script, voice, tone, footage, ...parts }
      : { source, styleId, language, notes, previous: revise?.folder, footage: revise?.footage, ...parts };
    // Always aim for 2 videos: the second one uses another style (picked, or the closest one in the same category).
    const own = styles.find((style) => style.id === styleId);
    const second = styleIdB || styles.find((style) => style.id !== styleId && style.category === own?.category)?.id || styles.find((style) => style.id !== styleId)?.id || '';
    const ok = await post(body);
    if (ok) {
      queued.current = twoVersions && !revise && second ? { ...body, styleId: second, opening: '', closing: '', openUntil: '', closeFrom: '' } : null;
      setRevise(null);
      setNotes('');
    }
  };

  // Version 2 starts by itself as soon as version 1 has finished (only one job runs at a time).
  useEffect(() => {
    if (!queued.current) return;
    if (state?.status === 'error') { queued.current = null; return; }
    if (state?.status === 'done') {
      const next = queued.current;
      queued.current = null;
      void post(next);
    }
  }, [state?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const overFootage = (style: Style) => !style.matte && (style.id.startsWith('P') || Number(style.id) <= 45);
  const styles = (state?.styles || []).filter((style) => (revise?.footage || (fromPrompt && footage)) ? overFootage(style) : !fromPrompt || (/^\d/.test(style.id) && Number(style.id) >= 46));
  const categories = [...new Set(styles.map((style) => style.category))];

  return (
    <details open={embedded ? true : undefined} className={`panel overflow-hidden ${embedded ? '[&>summary]:hidden' : ''}`} onToggle={(event) => { if (event.currentTarget.open) void refresh(); }}>
      <summary className="flex items-center gap-4 px-6 py-5">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-blue-950 text-blue-600"><Icon name="sparkles" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-lg font-semibold">Editor Brain</span>
          <span className="block text-sm text-slate-500">{busy ? state?.stage : 'Pilih gaya edit, langsung render'}</span>
        </span>
        <span className="chev text-2xl text-slate-500">›</span>
      </summary>
      <div className="space-y-3 border-t border-slate-800 p-6">
        <div className="flex gap-2 text-xs">
          {([['file', 'Dari file'], ['prompt', 'Dari prompt']] as const).map(([value, label]) => (
            <button key={value} type="button" disabled={busy} onClick={() => { setMode(value); setRevise(null); setStyleId(''); setOpening(''); setClosing(''); }} className={`rounded-md border px-3 py-1.5 ${mode === value ? 'border-blue-500 bg-blue-950/60' : 'border-slate-700'}`}>{label}</button>
          ))}
        </div>
        {fromPrompt && (
          <div className="space-y-2">
            <textarea value={brief} onChange={(event) => setBrief(event.target.value)} disabled={busy} rows={2} placeholder="Mau video tentang apa? Contoh: 3 tips hemat listrik di rumah" className={`w-full ${field}`} />
            <div className="flex flex-wrap items-center gap-2">
              <select aria-label="Durasi" value={seconds} onChange={(event) => setSeconds(event.target.value)} disabled={busy} className={field}>
                {['15', '25', '40', '60'].map((value) => <option key={value} value={value}>±{value} detik</option>)}
              </select>
              <button type="button" disabled={busy || !brief.trim()} onClick={() => void post({ action: 'draft', brief, seconds, language })} className="rounded-lg bg-slate-700 px-3 py-2 text-xs hover:bg-slate-600 disabled:opacity-50">Buat naskah</button>
            </div>
            <textarea value={script} onChange={(event) => setScript(event.target.value)} disabled={busy} rows={5} maxLength={1500} placeholder="Naskah muncul di sini (boleh diedit, atau tulis sendiri). Ini yang akan diucapkan." className={`w-full ${field}`} />
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => { target.current = 'footage'; fileRef.current?.click(); }} disabled={busy || uploading} className="rounded-lg bg-slate-700 px-3 py-2 text-xs hover:bg-slate-600 disabled:opacity-50">{uploading ? 'Mengunggah…' : 'Upload footage'}</button>
              <select aria-label="Footage" value={footage} onChange={(event) => { setFootage(event.target.value); setStyleId(''); setOpening(''); setClosing(''); }} disabled={busy} className={`max-w-[280px] ${field}`}>
                <option value="">Tanpa footage (animasi penuh)</option>
                {state?.inputs.filter((input) => /\.(mp4|mov|m4v|webm|mkv)$/i.test(input)).map((input) => <option key={input} value={input}>{input.replace('sources/', '')}</option>)}
              </select>
            </div>
            {footage && <p className="text-xs text-slate-400">Footage dipakai sebagai gambar, suara asli footage dibuang diganti suara dari naskah. Gaya yang muncul hanya yang bisa ditaruh di atas video (001-045 tanpa potong orang).</p>}
            <div className="flex flex-wrap items-center gap-2">
              <select aria-label="Suara" value={voice} onChange={(event) => setVoice(event.target.value)} disabled={busy} className={field}><option value="female">Suara wanita</option><option value="male">Suara pria</option></select>
              <select aria-label="Nada" value={tone} onChange={(event) => setTone(event.target.value)} disabled={busy} className={field}><option value="hangat">Hangat</option><option value="energik">Energik</option><option value="formal">Formal</option></select>
            </div>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <input ref={fileRef} type="file" accept="video/*,audio/*" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file); event.target.value = ''; }} />
          {!fromPrompt && (<>
          <button type="button" onClick={() => { target.current = 'source'; fileRef.current?.click(); }} disabled={busy || uploading} className="rounded-lg bg-slate-700 px-3 py-2 text-xs hover:bg-slate-600 disabled:opacity-50">{uploading ? 'Mengunggah…' : 'Upload mentahan'}</button>
          <select aria-label="File mentahan" value={source} onChange={(event) => setSource(event.target.value)} disabled={busy} className={`max-w-[280px] ${field}`}>
            <option value="">Pilih file mentahan…</option>
            {state?.inputs.map((input) => <option key={input} value={input}>{input.replace('sources/', '')}</option>)}
          </select>
          </>)}
          <select aria-label="Gaya" value={styleId} onChange={(event) => setStyleId(event.target.value)} disabled={busy} className={`max-w-[280px] ${field}`}>
            <option value="">Pilih gaya versi 1…</option>
            {categories.map((category) => (
              <optgroup key={category} label={category}>
                {styles.filter((style) => style.category === category).map((style) => <option key={style.id} value={style.id}>{style.id} · {style.name}</option>)}
              </optgroup>
            ))}
          </select>
          <select aria-label="Bahasa omongan" value={language} onChange={(event) => setLanguage(event.target.value)} disabled={busy} className={field}>
            <option value="id">Bahasa Indonesia</option>
            <option value="en">Bahasa Inggris</option>
            <option value="auto">Deteksi otomatis</option>
          </select>
        </div>
        {!revise && (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-700 p-4">
            <label className="flex cursor-pointer items-center gap-2 text-base">
              <input type="checkbox" checked={twoVersions} onChange={(event) => setTwoVersions(event.target.checked)} disabled={busy} className="h-5 w-5 accent-blue-500" />
              Buat 2 versi video
            </label>
            {twoVersions && (
              <select aria-label="Gaya versi 2" value={styleIdB} onChange={(event) => setStyleIdB(event.target.value)} disabled={busy} className={`max-w-[300px] ${field}`}>
                <option value="">Versi 2: gaya lain otomatis</option>
                {categories.map((category) => (
                  <optgroup key={category} label={category}>
                    {styles.filter((style) => style.category === category && style.id !== styleId).map((style) => <option key={style.id} value={style.id}>{style.id} · {style.name}</option>)}
                  </optgroup>
                ))}
              </select>
            )}
          </div>
        )}
        <details className="rounded-lg border border-slate-800 p-2 text-xs" open={!!(opening || closing)}>
          <summary className="cursor-pointer text-slate-300">Gaya per bagian (opsional): pembuka dan penutup beda gaya</summary>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {([['Pembuka', opening, setOpening, openUntil, setOpenUntil, 'sampai detik'], ['Penutup', closing, setClosing, closeFrom, setCloseFrom, 'mulai detik']] as const).map(([label, value, setValue, time, setTime, hint]) => (
              <span key={label} className="flex items-center gap-1">
                <select aria-label={label} value={value} onChange={(event) => setValue(event.target.value)} disabled={busy} className={`max-w-[220px] ${field}`}>
                  <option value="">{label}: sama dengan gaya utama</option>
                  {categories.map((category) => (
                    <optgroup key={category} label={category}>
                      {styles.filter((style) => style.category === category && style.id !== styleId).map((style) => <option key={style.id} value={style.id}>{style.id} · {style.name}</option>)}
                    </optgroup>
                  ))}
                </select>
                {value && <input aria-label={`${label} ${hint}`} value={time} onChange={(event) => setTime(event.target.value.replace(/[^\d.]/g, ''))} placeholder={`${hint} (auto)`} disabled={busy} className={`w-28 ${field}`} />}
              </span>
            ))}
          </div>
          <p className="mt-1 text-xs text-slate-500">Gaya di kotak "Pilih gaya" jadi gaya utama (bagian tengah). Kosongkan detik = dipotong otomatis di jeda kalimat. Tiap bagian disusun dan dirender sendiri lalu disambung. Gaya teks + lagu, rekam layar, dan testimoni belum bisa digabung. Menyambung gaya 3D dengan 2D tetap lama.</p>
        </details>
        <textarea value={notes} onChange={(event) => setNotes(event.target.value)} disabled={busy} rows={2} placeholder="Catatan (opsional): warna merek, kata kunci, nama yang harus ditulis benar…" className={`w-full ${field}`} />
        {revise && <p className="text-xs text-amber-200">Revisi dari hasil {revise.styleId}. Tulis yang mau diubah di catatan. <button type="button" className="underline" onClick={() => setRevise(null)}>Batal</button></p>}
        <button type="button" onClick={start} disabled={busy || uploading || !styleId || (fromPrompt ? !script.trim() : !source)} className="rounded-md bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50">{busy ? 'Memproses…' : revise ? 'Render revisi' : twoVersions ? 'Edit & render 2 versi' : 'Edit & render'}</button>
        {busy && <p className="text-xs text-slate-300">{state?.stage}</p>}
        {(error || state?.status === 'error') && <p className="whitespace-pre-wrap rounded border border-red-900 bg-red-950/40 p-2 text-xs text-red-300">{error || state?.error}</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          {state?.results.map((result) => (
            <article key={result.folder} className="rounded-lg border border-slate-700 bg-slate-950/60 p-2">
              <video src={result.video} controls preload="metadata" className="max-h-[28rem] w-full rounded-2xl bg-black" />
              <p className="mt-1 truncate text-xs">{result.styleId} · {result.source.replace('sources/', '')}{result.footage ? ` + ${result.footage.replace('sources/', '')}` : ''}{result.opening ? ` · pembuka ${result.opening}` : ''}{result.closing ? ` · penutup ${result.closing}` : ''}</p>
              <details className="mt-1"><summary className="muted cursor-pointer text-sm">Rencana edit</summary><p className="muted mt-1 whitespace-pre-wrap text-sm">{result.plan}</p></details>
              <div className="mt-1 flex gap-3 text-xs">
                <a href={result.video} download={`${result.styleId}-${result.folder.split('-').pop()}.mp4`} className="underline">Download</a>
                <button type="button" disabled={busy} className="underline disabled:opacity-50" onClick={() => { setRevise(result); setSource(result.source); setStyleId(result.styleId); setFootage(result.footage || ''); setOpening(result.opening || ''); setClosing(result.closing || ''); setOpenUntil(result.openUntil ? String(result.openUntil) : ''); setCloseFrom(result.closeFrom ? String(result.closeFrom) : ''); }}>Revisi</button>
              </div>
            </article>
          ))}
        </div>
      </div>
    </details>
  );
}
