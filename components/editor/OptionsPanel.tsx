'use client';
import { Player } from '@remotion/player';
import { Composition } from '@/components/Composition';
import type { AgentStatus, EditOption } from './types';
import { formatSeconds, timelineDurationFrames } from './types';
import AgentStatusBanner from './AgentStatusBanner';

type Props = {
  projectId: string;
  options: EditOption[];
  activeOptionId: string | null;
  generatedAt: string | null;
  agentStatus: AgentStatus;
  agentReason: string;
  renderProgress: { percent: number; status: string; optionId?: string } | null;
  downloadUrls: Record<string, string>;
  onSelect: (optionId: string) => void;
  onRender: (optionId: string) => void;
};

export default function OptionsPanel({ projectId, options, activeOptionId, generatedAt, agentStatus, agentReason, renderProgress, downloadUrls, onSelect, onRender }: Props) {
  const mediaUrl = (src: string) => `/media/${encodeURIComponent(projectId)}/${src.split('/').map(encodeURIComponent).join('/')}`;
  return (
    <section className="panel p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[10px] uppercase tracking-[0.25em] text-violet-400">Langkah 4</p>
          <h2 className="font-semibold">Video Jadi Ada 2</h2>
          <p className="muted text-xs">Dua hasil editing berbeda. Pilih satu untuk dimuat ke timeline, lalu revisi atau download.</p>
        </div>
        {generatedAt && <span className="muted text-[10px]">Generated {new Date(generatedAt).toLocaleString()}</span>}
      </div>

      <AgentStatusBanner status={agentStatus} reason={agentReason} className="mb-3" />

      {options.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-700 p-6 text-center text-xs text-slate-500">
          Belum ada output. Kirim prompt untuk generate Opsi 1 dan Opsi 2 — footage opsional, bisa murni animasi kartun tanpa klip.
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {options.map((option) => {
            const frames = timelineDurationFrames(option.timeline);
            const voiceClip = option.timeline.tracks.audio.some((clip) => clip.kind === 'voiceover');
            const active = activeOptionId === option.id || option.id === activeOptionId;
            const rendering = renderProgress?.optionId === option.id;
            const downloadUrl = downloadUrls[option.id];
            return (
              <article key={option.id} className={`rounded-xl border p-3 ${active ? 'border-violet-500 bg-violet-950/20' : 'border-slate-700 bg-slate-950/50'}`}>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold">{option.label}</h3>
                    <span className={`rounded px-1.5 py-0.5 text-[9px] uppercase ${option.source === 'agent' ? 'bg-emerald-900/70 text-emerald-300' : 'bg-amber-900/60 text-amber-200'}`}>
                      {option.source === 'agent' ? 'Claude Code' : 'Local fallback'}
                    </span>
                    {option.voiceover && <span className="rounded bg-fuchsia-800/80 px-1.5 py-0.5 text-[9px] uppercase text-fuchsia-100">Voice Over</span>}
                    {activeOptionId === option.id && <span className="rounded bg-violet-700 px-1.5 py-0.5 text-[9px] uppercase">di timeline</span>}
                  </div>
                  <span className="muted text-[11px]">{formatSeconds(frames / option.timeline.fps)}</span>
                </div>

                <div className="mx-auto w-full max-w-[240px] overflow-hidden rounded-lg border border-slate-700 bg-black">
                  <div className="aspect-[9/16]">
                    <Player
                      component={Composition}
                      inputProps={{ timeline: option.timeline, mediaBaseUrl: '' }}
                      durationInFrames={frames}
                      compositionWidth={option.timeline.width}
                      compositionHeight={option.timeline.height}
                      fps={option.timeline.fps}
                      controls
                      loop
                      style={{ width: '100%', height: '100%' }}
                    />
                  </div>
                </div>

                <p className="mt-2 text-xs leading-relaxed text-slate-300">{option.summary}</p>
                {option.voiceover && (
                  <div className="mt-2 rounded-lg border border-fuchsia-900/60 bg-fuchsia-950/20 p-2">
                    <div className="flex flex-wrap items-center gap-2 text-[10px] text-fuchsia-200">
                      <span className="uppercase tracking-wide">Voice Over</span>
                      <span className="text-slate-400">· {option.voiceover.provider}</span>
                      <span className="text-slate-400">· {option.voiceover.language.toUpperCase()} / {option.voiceover.style}</span>
                      <span className="text-slate-400">· {option.voiceover.durationSec.toFixed(1)}s</span>
                      <span className="text-slate-400">· suara {option.voiceover.voice}</span>
                      <span className={`rounded px-1.5 py-0.5 ${voiceClip ? 'bg-emerald-900/60 text-emerald-200' : 'bg-amber-900/60 text-amber-200'}`}>
                        {voiceClip ? 'track voiceover terpasang' : 'audio belum di timeline'}
                      </span>
                      {option.voiceover.synthetic && (
                        <span className="rounded bg-amber-900/60 px-1.5 py-0.5 text-amber-200">placeholder</span>
                      )}
                    </div>
                    <audio controls preload="metadata" src={mediaUrl(option.voiceover.src)} className="mt-2 w-full" />
                    <div className="mt-2 rounded border border-fuchsia-900/40 bg-slate-950/40 p-2">
                      <p className="mb-1 text-[9px] uppercase tracking-wide text-fuchsia-300">
                        Naskah VO {option.voiceover.scriptSource === 'manual' ? '· manual' : '· otomatis dari prompt'}
                      </p>
                      <p className="whitespace-pre-wrap text-[11px] leading-relaxed text-slate-300">{option.voiceover.script}</p>
                    </div>
                    {option.voiceover.warning && <p className="mt-1 text-[10px] text-amber-300">{option.voiceover.warning}</p>}
                  </div>
                )}
                {option.skills?.length > 0 && <p className="muted mt-1 text-[10px]">Skills: {option.skills.join(', ')}</p>}
                {option.warning && <p className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border border-amber-900/60 bg-amber-950/20 p-2 font-mono text-[10px] text-amber-200">{option.warning}</p>}
                {rendering && (
                  <div className="mt-2 flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded bg-slate-800">
                      <div className="h-full bg-violet-500" style={{ width: `${renderProgress?.percent || 0}%` }} />
                    </div>
                    <span className="text-[10px] text-slate-400">{renderProgress?.percent || 0}%</span>
                  </div>
                )}

                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onSelect(option.id)}
                    disabled={activeOptionId === option.id}
                    className="rounded-lg bg-violet-600 px-3 py-2 text-xs font-medium hover:bg-violet-500 disabled:opacity-50"
                  >
                    {activeOptionId === option.id ? 'Sudah di timeline' : 'Muat ke Timeline'}
                  </button>
                  {downloadUrl ? (
                    <a href={downloadUrl} className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-medium hover:bg-emerald-600">Download MP4</a>
                  ) : (
                    <button type="button" onClick={() => onRender(option.id)} disabled={Boolean(renderProgress)} className="rounded-lg bg-slate-700 px-3 py-2 text-xs hover:bg-slate-600 disabled:opacity-50">
                      {rendering ? 'Merender…' : 'Render / Export MP4'}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
