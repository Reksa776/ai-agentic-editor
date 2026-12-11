'use client';
import { useRef, useState } from 'react';
import type { ReferenceNotes, SourceFile, VideoStyleAnalysis } from './types';
import { formatSeconds } from './types';

type Props = {
  reference: ReferenceNotes | null;
  sources: SourceFile[];
  busy: boolean;
  busySkill: boolean;
  skillStatus: string;
  skillError: string;
  analysis: VideoStyleAnalysis | null;
  onUpload: (file: File) => void;
  onRemove: () => void;
  onCreateSkill: (path?: string) => void;
};

export default function ReferencePanel({
  reference, sources, busy, busySkill, skillStatus, skillError, analysis, onUpload, onRemove, onCreateSkill,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [pickedSource, setPickedSource] = useState('');

  return (
    <section className="panel p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <p className="text-[10px] uppercase tracking-[0.25em] text-violet-400">Langkah 1</p>
          <h2 className="font-semibold">Referensi (Upload File)</h2>
          <p className="muted text-xs">Video acuan gaya editing — tidak dicampur ke output, hanya untuk catatan hook, pacing dan caption.</p>
        </div>
        <div className="flex gap-2">
          <input
            ref={inputRef}
            type="file"
            accept="video/*"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) onUpload(file);
              event.target.value = '';
            }}
          />
          <button type="button" onClick={() => inputRef.current?.click()} disabled={busy} className="rounded-lg bg-slate-700 px-3 py-2 text-xs hover:bg-slate-600 disabled:opacity-50">
            {reference ? 'Ganti referensi' : 'Pilih file referensi'}
          </button>
          {reference && <button type="button" onClick={onRemove} disabled={busy} className="rounded-lg border border-slate-700 px-2 py-2 text-xs text-slate-400 hover:bg-slate-800">Hapus</button>}
        </div>
      </div>

      {!reference ? (
        <div className="rounded-lg border border-dashed border-slate-700 p-5 text-center text-xs text-slate-400">
          {busy ? 'Mengunggah & menganalisis referensi…' : 'Belum ada referensi. Unggah video contoh untuk mendapatkan catatan gaya otomatis.'}
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-[190px_1fr]">
          <div>
            <div className="aspect-[9/16] w-full overflow-hidden rounded-lg border border-slate-700 bg-black">
              {reference.thumbUrl
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={reference.thumbUrl} alt={`Thumbnail ${reference.filename}`} className="h-full w-full object-cover" />
                : <video src={reference.previewUrl} controls className="h-full w-full object-contain" />}
            </div>
            <p className="muted mt-2 truncate text-[11px]" title={reference.path}>{reference.filename}</p>
            <p className="muted text-[10px]">
              {formatSeconds(reference.durationSec)} · {reference.width}×{reference.height} · {reference.orientation}
            </p>
          </div>
          <div className="grid content-start gap-3 sm:grid-cols-3">
            <article className="rounded-lg border border-slate-700 bg-slate-950/60 p-3">
              <p className="text-[10px] uppercase tracking-wide text-violet-300">Hook style</p>
              <p className="mt-1 text-xs leading-relaxed">{reference.hookStyle}</p>
            </article>
            <article className="rounded-lg border border-slate-700 bg-slate-950/60 p-3">
              <p className="text-[10px] uppercase tracking-wide text-emerald-300">Cut pacing</p>
              <p className="mt-1 text-xs leading-relaxed">{reference.cutPacing}</p>
              <p className="muted mt-1 text-[10px]">{reference.estimatedCuts} cuts detected</p>
            </article>
            <article className="rounded-lg border border-slate-700 bg-slate-950/60 p-3">
              <p className="text-[10px] uppercase tracking-wide text-amber-300">Caption style</p>
              <p className="mt-1 text-xs leading-relaxed">{reference.captionStyle}</p>
            </article>
            <video src={reference.previewUrl} controls className="sm:col-span-3 max-h-56 w-full rounded-lg border border-slate-700 bg-black" />
            {reference.warnings.length > 0 && (
              <ul className="sm:col-span-3 list-disc space-y-1 rounded-lg border border-amber-900/60 bg-amber-950/20 p-3 pl-6 text-[11px] text-amber-200">
                {reference.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
              </ul>
            )}
          </div>
        </div>
      )}

      <div className="mt-3 rounded-lg border border-emerald-900/60 bg-emerald-950/15 p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-[10px] uppercase tracking-[0.2em] text-emerald-300">Video → Skill (AI)</p>
            <p className="muted text-[11px]">
              Analisis pacing/tempo, jenis motion graphic, gaya animasi kartun, tone narasi/VO, dan layout — lalu simpan sebagai skill yang dipakai generate Opsi 1 &amp; 2 berikutnya.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onCreateSkill(reference?.path)}
            disabled={busySkill || !reference}
            className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold hover:bg-emerald-500 disabled:opacity-50"
          >
            {busySkill ? 'Menganalisis…' : '🧠 Analisis & Buat Skill'}
          </button>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <select
            aria-label="Pilih footage project untuk dianalisis"
            value={pickedSource}
            onChange={(event) => setPickedSource(event.target.value)}
            disabled={busySkill || sources.length === 0}
            className="max-w-[240px] rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs disabled:opacity-50"
          >
            <option value="">Pilih footage project…</option>
            {sources.map((source) => <option key={source.path} value={source.path}>{source.name}</option>)}
          </select>
          <button
            type="button"
            onClick={() => onCreateSkill(pickedSource)}
            disabled={busySkill || !pickedSource}
            className="rounded-lg border border-emerald-700 px-2.5 py-1.5 text-xs text-emerald-200 hover:bg-emerald-950/40 disabled:opacity-50"
          >
            Analisis footage ini
          </button>
          <span className="text-[10px] text-slate-500">
            {reference ? `Referensi aktif: ${reference.filename}` : 'Upload referensi atau pilih footage yang sudah ada.'}
          </span>
        </div>

        {skillStatus && <p className="mt-2 rounded border border-emerald-800/60 bg-emerald-950/40 p-2 text-[11px] text-emerald-200">{skillStatus}</p>}
        {skillError && <p className="mt-2 rounded border border-red-900 bg-red-950/40 p-2 text-[11px] text-red-300">{skillError}</p>}

        {analysis && (
          <div className="mt-3 space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-400">
              <span className={`rounded px-1.5 py-0.5 uppercase ${analysis.source === 'openai' ? 'bg-emerald-800/80 text-emerald-100' : 'bg-slate-800 text-slate-300'}`}>
                {analysis.source === 'openai'
                  ? analysis.frames.length ? 'Multimodal OpenAI' : 'Analisis teks OpenAI'
                  : 'Heuristik metadata'}
              </span>
              <span>{analysis.frameUrls.length} frame dianalisis</span>
              <span>· {formatSeconds(analysis.durationSec)}</span>
              <span>· {analysis.orientation}</span>
            </div>
            {analysis.frameUrls.length > 0 && (
              <div className="grid grid-cols-4 gap-1">
                {analysis.frameUrls.map((url, index) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={url} src={url} alt={`Frame referensi ${index + 1}`} className="aspect-[9/16] w-full rounded border border-slate-700 object-cover" />
                ))}
              </div>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              <article className="rounded-lg border border-slate-700 bg-slate-950/60 p-2.5">
                <p className="text-[10px] uppercase tracking-wide text-emerald-300">Pacing / tempo</p>
                <p className="mt-1 text-xs font-medium">{analysis.pacing.label}</p>
                <p className="muted mt-1 text-[10px] leading-relaxed">{analysis.pacing.note}</p>
              </article>
              <article className="rounded-lg border border-slate-700 bg-slate-950/60 p-2.5">
                <p className="text-[10px] uppercase tracking-wide text-indigo-300">Motion graphic</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[10px] leading-relaxed text-slate-300">
                  {analysis.motionGraphics.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </article>
              <article className="rounded-lg border border-slate-700 bg-slate-950/60 p-2.5">
                <p className="text-[10px] uppercase tracking-wide text-rose-300">Animasi kartun</p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-300">{analysis.cartoonStyle}</p>
              </article>
              <article className="rounded-lg border border-slate-700 bg-slate-950/60 p-2.5">
                <p className="text-[10px] uppercase tracking-wide text-fuchsia-300">Narasi / Voice Over</p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-300">{analysis.narrationTone}</p>
              </article>
              <article className="rounded-lg border border-slate-700 bg-slate-950/60 p-2.5 sm:col-span-2">
                <p className="text-[10px] uppercase tracking-wide text-amber-300">Layout &amp; visual cue</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[10px] leading-relaxed text-slate-300">
                  {analysis.layoutCues.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </article>
            </div>
            <p className="rounded border border-slate-800 bg-slate-950/50 p-2 text-[10px] leading-relaxed text-slate-400">{analysis.summary}</p>
            {analysis.warnings.length > 0 && (
              <ul className="list-disc space-y-1 rounded border border-amber-900/60 bg-amber-950/20 p-2 pl-6 text-[10px] text-amber-200">
                {analysis.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
