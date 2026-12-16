'use client';
import { Player } from '@remotion/player';
import { Composition } from '@/components/Composition';
import type { EditOption } from './types';
import { formatSeconds, timelineDurationFrames } from './types';

type Props = {
  projectId: string;
  options: EditOption[];
  activeOptionId: string | null;
  generating: boolean;
  renderProgress: { percent: number; status: string; optionId?: string } | null;
  downloadUrls: Record<string, string>;
  onSelect: (optionId: string) => void;
  onRender: (optionId: string) => void;
};

export default function OptionsPanel({ projectId, options, activeOptionId, generating, renderProgress, downloadUrls, onSelect, onRender }: Props) {
  const mediaUrl = (src: string) => `/media/${encodeURIComponent(projectId)}/${src.split('/').map(encodeURIComponent).join('/')}`;

  return (
    <section>
      {options.length === 0 && (
        <p className="muted mx-auto mb-6 max-w-xl text-center text-base">
          {generating ? 'AI sedang menyusun 2 versi video. Biasanya beberapa menit, jangan tutup halaman.' : 'Setelah kamu kirim ide, 2 versi video akan muncul di sini.'}
        </p>
      )}
      {(
        <div className="grid gap-6 sm:grid-cols-2">
          {[0, 1].map((slot) => {
            const option = options[slot];
            if (!option) {
              return (
                <article key={`slot-${slot}`} className="panel grid min-h-[420px] place-items-center border-dashed p-6 text-center">
                  <div>
                    <div className={`mx-auto mb-4 h-14 w-14 rounded-full bg-blue-950 ${generating ? 'animate-pulse' : ''}`} />
                    <h3 className="text-lg font-semibold">Versi {slot + 1}</h3>
                    <p className="muted mt-1 text-base">{generating ? 'Sedang dibuat…' : options.length ? 'Versi ini belum tersedia. Kirim ulang untuk membuat 2 versi.' : 'Belum ada video'}</p>
                  </div>
                </article>
              );
            }
            const frames = timelineDurationFrames(option.timeline);
            const active = activeOptionId === option.id;
            const rendering = renderProgress?.optionId === option.id;
            const downloadUrl = downloadUrls[option.id];
            const tracks = option.timeline.tracks;
            return (
              <article key={option.id} className={`panel p-5 ${active ? 'ring-2 ring-blue-500' : ''}`}>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="text-lg font-semibold">{option.label}</h3>
                  <span className="text-xs text-slate-500">{formatSeconds(frames / option.timeline.fps)}</span>
                </div>

                <div className="mx-auto w-full max-w-[280px] overflow-hidden rounded-3xl bg-black shadow-lg">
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

                <p className="mt-2 text-xs text-slate-500">
                  {option.source === 'agent' ? 'Disutradarai Claude' : 'Disusun otomatis (tanpa Claude)'}
                  {' · '}{tracks.motionGraphics.length} grafis · {tracks.cartoons.length} kartun
                  {option.skills?.length ? ` · gaya: ${option.skills.join(', ')}` : ''}
                </p>

                {rendering && (
                  <div className="mt-2 flex items-center gap-2">
                    <div className="h-1 flex-1 overflow-hidden rounded bg-slate-800">
                      <div className="h-full bg-blue-500 transition-[width]" style={{ width: `${renderProgress?.percent || 0}%` }} />
                    </div>
                    <span className="text-xs text-slate-400">{renderProgress?.percent || 0}%</span>
                  </div>
                )}

                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onSelect(option.id)}
                    disabled={active}
                    className="border border-slate-700 px-4 py-3 text-base hover:bg-slate-800 disabled:border-blue-700 disabled:text-blue-300"
                  >
                    {active ? 'Sedang diedit' : 'Edit di timeline'}
                  </button>
                  {downloadUrl ? (
                    <a href={downloadUrl} className="rounded-full bg-emerald-600 px-4 py-3 text-center text-base font-medium text-white hover:bg-emerald-500">Unduh MP4</a>
                  ) : (
                    <button type="button" onClick={() => onRender(option.id)} disabled={Boolean(renderProgress)} className="bg-blue-600 px-4 py-3 text-base font-medium text-white hover:bg-blue-500 disabled:opacity-50">
                      {rendering ? 'Merender…' : 'Render MP4'}
                    </button>
                  )}
                </div>

                {(option.voiceover || option.warning) && (
                  <details className="mt-4 rounded-2xl border border-slate-700">
                    <summary className="flex items-center gap-2 px-3 py-2 text-xs text-slate-400">
                      <span className="chev text-slate-500">›</span>
                      Detail{option.warning ? ' · ada catatan' : ''}
                    </summary>
                    <div className="space-y-2 border-t border-slate-800 p-3">
                      {option.voiceover && (
                        <>
                          <p className="text-xs text-slate-500">
                            Voice over · {option.voiceover.voice} · {option.voiceover.durationSec.toFixed(1)}s
                            {option.voiceover.synthetic ? ' · placeholder (TTS belum aktif)' : ''}
                          </p>
                          <audio controls preload="none" src={mediaUrl(option.voiceover.src)} className="h-8 w-full" />
                          <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-300">{option.voiceover.script}</p>
                          {option.voiceover.warning && <p className="text-xs text-amber-300">{option.voiceover.warning}</p>}
                        </>
                      )}
                      {option.warning && (
                        <p className="max-h-32 overflow-auto whitespace-pre-wrap break-words text-xs text-amber-200">{option.warning}</p>
                      )}
                    </div>
                  </details>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
