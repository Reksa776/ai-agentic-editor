'use client';
import { useRef, useState } from 'react';
import type { ReferenceNotes, SourceFile, VideoStyleAnalysis } from './types';
import { formatSeconds } from './types';
import EditorBrainStyle from './EditorBrainStyle';

type Props = {
  projectId: string;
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
  projectId, reference, sources, busy, busySkill, skillStatus, skillError, analysis, onUpload, onRemove, onCreateSkill,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [pickedSource, setPickedSource] = useState('');

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="muted text-xs">Video contoh gayanya. Tidak masuk ke hasil — dianalisis jadi skill.</p>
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
            <p className="muted mt-2 truncate text-xs" title={reference.path}>{reference.filename}</p>
            <p className="muted text-xs">
              {formatSeconds(reference.durationSec)} · {reference.width}×{reference.height} · {reference.orientation}
            </p>
          </div>
          <div className="grid content-start gap-3 sm:grid-cols-3">
            <article className="rounded-lg border border-slate-700 bg-slate-950/60 p-3">
              <p className="text-xs uppercase tracking-wide text-blue-300">Hook style</p>
              <p className="mt-1 text-xs leading-relaxed">{reference.hookStyle}</p>
            </article>
            <article className="rounded-lg border border-slate-700 bg-slate-950/60 p-3">
              <p className="text-xs uppercase tracking-wide text-emerald-300">Cut pacing</p>
              <p className="mt-1 text-xs leading-relaxed">{reference.cutPacing}</p>
              <p className="muted mt-1 text-xs">{reference.estimatedCuts} cuts detected</p>
            </article>
            <article className="rounded-lg border border-slate-700 bg-slate-950/60 p-3">
              <p className="text-xs uppercase tracking-wide text-amber-300">Caption style</p>
              <p className="mt-1 text-xs leading-relaxed">{reference.captionStyle}</p>
            </article>
            <video src={reference.previewUrl} controls className="sm:col-span-3 max-h-56 w-full rounded-lg border border-slate-700 bg-black" />
            {reference.warnings.length > 0 && (
              <ul className="sm:col-span-3 list-disc space-y-1 rounded-lg border border-amber-900/60 bg-amber-950/20 p-3 pl-6 text-xs text-amber-200">
                {reference.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
              </ul>
            )}
          </div>
        </div>
      )}

      <div className="mt-3 rounded-md border border-slate-800 p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-xs font-medium text-slate-200">Video → Skill</p>
            <p className="muted text-xs">Claude membaca frame video lalu menulis ritme, layout, dan gaya caption-nya ke <code>SKILL.md</code>. Skill langsung aktif.</p>
          </div>
          <button
            type="button"
            onClick={() => onCreateSkill(reference?.path)}
            disabled={busySkill || !reference}
            className="rounded-md bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
          >
            {busySkill ? 'Menganalisis…' : 'Jadikan skill'}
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
            className="rounded-md border border-slate-700 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            Analisis footage ini
          </button>
          <span className="text-xs text-slate-500">
            {reference ? `Referensi aktif: ${reference.filename}` : 'Upload referensi atau pilih footage yang sudah ada.'}
          </span>
        </div>

        {skillStatus && <p className="mt-2 rounded border border-emerald-800/60 bg-emerald-950/40 p-2 text-xs text-emerald-200">{skillStatus}</p>}
        {skillError && <p className="mt-2 rounded border border-red-900 bg-red-950/40 p-2 text-xs text-red-300">{skillError}</p>}

        {analysis && (
          <details className="mt-3">
            <summary className="flex items-center gap-2 text-xs text-slate-400"><span className="chev text-slate-500">›</span> Lihat hasil analisis</summary>
          <div className="mt-3 space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span className={`rounded px-1.5 py-0.5 uppercase ${analysis.source === 'claude' ? 'bg-emerald-700 text-emerald-50' : analysis.source === 'openai' ? 'bg-sky-900/80 text-sky-100' : 'bg-amber-900/70 text-amber-100'}`}>
                {analysis.source === 'claude'
                  ? `Claude Code · ${analysis.framesRead || analysis.frames.length} frame dibaca`
                  : analysis.source === 'openai'
                    ? `OpenAI vision (fallback) · ${analysis.framesRead || 0} frame`
                    : 'Heuristik metadata (tanpa baca frame)'}
              </span>
              <span>{analysis.frameUrls.length} frame · beat ≈ {analysis.beatSeconds.toFixed(1)}s</span>
              {analysis.agent?.model ? <span>· {analysis.agent.model}</span> : null}
              <span>· {formatSeconds(analysis.durationSec)}</span>
              <span>· {analysis.orientation}</span>
            </div>
            {analysis.frameUrls.length > 0 && (
              <div className="grid grid-cols-5 gap-1">
                {analysis.frameUrls.map((url, index) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={url} src={url} alt={`Frame referensi ${index + 1}`} className="aspect-[9/16] w-full rounded border border-slate-700 object-cover" />
                ))}
              </div>
            )}
            {analysis.contactSheetUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={analysis.contactSheetUrl} alt="Contact sheet referensi" className="w-full rounded border border-slate-700 object-contain" />
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              <article className="rounded-lg border border-slate-700 bg-slate-950/60 p-2.5">
                <p className="text-xs uppercase tracking-wide text-emerald-300">Pacing / tempo</p>
                <p className="mt-1 text-xs font-medium">{analysis.pacing.label}</p>
                <p className="muted mt-1 text-xs leading-relaxed">{analysis.pacing.note}</p>
              </article>
              <article className="rounded-lg border border-slate-700 bg-slate-950/60 p-2.5">
                <p className="text-xs uppercase tracking-wide text-blue-300">Motion graphic</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs leading-relaxed text-slate-300">
                  {analysis.motionGraphics.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </article>
              <article className="rounded-lg border border-slate-700 bg-slate-950/60 p-2.5">
                <p className="text-xs uppercase tracking-wide text-rose-300">Animasi kartun</p>
                <p className="mt-1 text-xs leading-relaxed text-slate-300">{analysis.cartoonStyle}</p>
              </article>
              <article className="rounded-lg border border-slate-700 bg-slate-950/60 p-2.5">
                <p className="text-xs uppercase tracking-wide text-sky-300">Narasi / Voice Over</p>
                <p className="mt-1 text-xs leading-relaxed text-slate-300">{analysis.narrationTone}</p>
              </article>
              <article className="rounded-lg border border-slate-700 bg-slate-950/60 p-2.5 sm:col-span-2">
                <p className="text-xs uppercase tracking-wide text-amber-300">Layout &amp; visual cue</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs leading-relaxed text-slate-300">
                  {analysis.layoutCues.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </article>
            </div>
            <article className="rounded-lg border border-slate-700 bg-slate-950/60 p-2.5">
              <p className="text-xs uppercase tracking-wide text-teal-300">Anti-monoton (dipakai saat generate)</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs leading-relaxed text-slate-300">
                {analysis.antiMonotony.map((item) => <li key={item}>{item}</li>)}
              </ul>
            </article>
            <p className="rounded border border-slate-800 bg-slate-950/50 p-2 text-xs leading-relaxed text-slate-400">{analysis.summary}</p>
            {analysis.warnings.length > 0 && (
              <ul className="list-disc space-y-1 rounded border border-amber-900/60 bg-amber-950/20 p-2 pl-6 text-xs text-amber-200">
                {analysis.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
              </ul>
            )}
          </div>
          </details>
        )}
      </div>
      {projectId && <EditorBrainStyle projectId={projectId} sources={sources} hasReference={Boolean(reference)} />}
    </div>
  );
}
