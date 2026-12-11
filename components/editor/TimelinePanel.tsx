'use client';
import { useEffect, useRef, useState } from 'react';
import { Player } from '@remotion/player';
import type { PlayerRef } from '@remotion/player';
import { Composition } from '@/components/Composition';
import {
  CARTOON_CHARACTERS, CARTOON_EFFECTS, CARTOON_EXPRESSIONS, CARTOON_PALETTES, CARTOON_POSES, CARTOON_PRESETS,
  MOTION_GRAPHIC_PRESETS,
  type CaptionStyle, type CartoonClip, type CartoonEffect, type CartoonExpression, type CartoonPalette,
  type CartoonPose, type CartoonPreset, type EasingName, type MotionGraphicAlign, type MotionGraphicClip,
  type MotionGraphicDirection, type MotionGraphicPreset, type Timeline, type TimelineTrackName,
} from '@/types/timeline';
import type { ClipSelection, SourceFile, VoiceOverInfo } from './types';
import { formatSeconds, timelineDurationFrames } from './types';

type Props = {
  timeline: Timeline;
  sources: SourceFile[];
  frame: number;
  selected: ClipSelection | null;
  saving: boolean;
  activeOptionId: string | null;
  voiceover?: VoiceOverInfo | null;
  onChange: (timeline: Timeline) => void;
  onFrameChange: (frame: number) => void;
  onSelect: (selection: ClipSelection | null) => void;
  onSave: () => void;
};

const TRACKS = ['video', 'broll', 'captions', 'audio', 'motionGraphics', 'cartoons'] as const;
const TRACK_META: Record<TimelineTrackName, { label: string; color: string }> = {
  video: { label: 'video', color: 'bg-blue-700 hover:bg-blue-600' },
  broll: { label: 'b-roll', color: 'bg-teal-700 hover:bg-teal-600' },
  captions: { label: 'captions', color: 'bg-amber-700 hover:bg-amber-600' },
  audio: { label: 'audio', color: 'bg-fuchsia-800 hover:bg-fuchsia-700' },
  motionGraphics: { label: 'motion', color: 'bg-indigo-600 hover:bg-indigo-500' },
  cartoons: { label: 'cartoon', color: 'bg-rose-700 hover:bg-rose-600' },
};

const MOTION_LABELS: Record<MotionGraphicPreset, string> = {
  title: 'Title card', hook: 'Hook card', callout: 'Callout badge', kinetic: 'Kinetic text',
  progress: 'Progress bar', highlight: 'Highlight marker', steps: 'Numbered points', wipe: 'Wipe transition', zoom: 'Zoom transition',
  image: 'Image plate (library)', sticker: 'Sticker (library)',
};
const CARTOON_PRESET_LABELS: Record<CartoonPreset, string> = {
  character: 'Character', prop: 'Prop / mascot', effect: 'Comic effect', popup: 'Comic popup',
};
const POSE_LABELS: Record<CartoonPose, string> = {
  idle: 'Idle breathing', wave: 'Wave', point: 'Point', run: 'Run', jump: 'Jump', celebrate: 'Celebrate',
};
const EXPRESSION_LABELS: Record<CartoonExpression, string> = {
  happy: 'Happy', excited: 'Excited', surprised: 'Surprised', thinking: 'Thinking', wink: 'Wink',
};
const EFFECT_LABELS: Record<CartoonEffect, string> = {
  none: 'None', 'comic-lines': 'Comic lines', burst: 'Burst', sparkle: 'Sparkle', impact: 'Impact text',
};
const PALETTE_LABELS: Record<CartoonPalette, string> = {
  sunset: 'Sunset', neon: 'Neon', candy: 'Candy', comic: 'Comic',
};

function newId() {
  return globalThis.crypto?.randomUUID?.() ?? `clip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function safeColor(value: string | undefined, fallback: string) {
  return value && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}

function clipLabel(clip: unknown): string {
  if (clip && typeof clip === 'object') {
    if ('kind' in clip && clip.kind === 'voiceover') return 'Voice Over';
    if ('text' in clip && typeof clip.text === 'string' && clip.text) return clip.text;
    if ('preset' in clip && typeof clip.preset === 'string') return clip.preset;
    if ('src' in clip && typeof clip.src === 'string') return clip.src.split('/').pop() || 'clip';
  }
  return 'clip';
}

export default function TimelinePanel({
  timeline, sources, frame, selected, saving, activeOptionId, voiceover, onChange, onFrameChange, onSelect, onSave,
}: Props) {
  const playerRef = useRef<PlayerRef>(null);
  const duration = timelineDurationFrames(timeline);
  const fps = timeline.fps || 30;
  const voiceClip = timeline.tracks.audio.find((clip) => clip.kind === 'voiceover');
  const mediaUrl = (src: string) => `/media/${encodeURIComponent(timeline.projectId)}/${src.split('/').map(encodeURIComponent).join('/')}`;
  const selection = selected ? timeline.tracks[selected.track].find((clip) => clip.id === selected.id) : undefined;
  const [addSource, setAddSource] = useState(sources[0]?.path || '');
  const [newMotionPreset, setNewMotionPreset] = useState<MotionGraphicPreset>('title');
  const [newCartoonPreset, setNewCartoonPreset] = useState<CartoonPreset>('character');

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    const onUpdate = (event: any) => onFrameChange(event.detail.frame);
    player.addEventListener('frameupdate', onUpdate);
    return () => player.removeEventListener('frameupdate', onUpdate);
  }, [onFrameChange]);

  useEffect(() => {
    if (!addSource && sources[0]) setAddSource(sources[0].path);
  }, [sources, addSource]);

  function replaceTrack(track: TimelineTrackName, clips: unknown[]) {
    onChange({ ...timeline, tracks: { ...timeline.tracks, [track]: clips } } as Timeline);
  }

  function updateClip(patch: Record<string, unknown>) {
    if (!selected) return;
    const clips = timeline.tracks[selected.track] as Array<{ id: string }>;
    replaceTrack(selected.track, clips.map((clip) => (clip.id === selected.id ? { ...clip, ...patch } : clip)));
  }

  function split() {
    if (!selected || selected.track !== 'video') return;
    const clip = timeline.tracks.video.find((candidate) => candidate.id === selected.id);
    if (!clip) return;
    const at = frame;
    if (at <= clip.startFrame || at >= clip.startFrame + clip.durationInFrames) return;
    const first = { ...clip, durationInFrames: at - clip.startFrame };
    const second = {
      ...clip,
      id: newId(),
      startFrame: at,
      trimStartFrame: clip.trimStartFrame + (at - clip.startFrame),
      durationInFrames: clip.startFrame + clip.durationInFrames - at,
    };
    replaceTrack('video', timeline.tracks.video.flatMap((candidate) => (candidate.id === selected.id ? [first, second] : [candidate])));
  }

  function removeSelected() {
    if (!selected) return;
    const clips = timeline.tracks[selected.track] as Array<{ id: string }>;
    replaceTrack(selected.track, clips.filter((clip) => clip.id !== selected.id));
    onSelect(null);
  }

  function startAtPlayhead() {
    return Math.max(0, Math.min(frame, duration - 1));
  }

  function addClip() {
    if (!addSource) return;
    const startFrame = startAtPlayhead();
    const clip = {
      id: newId(),
      src: addSource,
      startFrame,
      durationInFrames: Math.min(fps * 5, Math.max(fps, duration - startFrame || fps * 5)),
      trimStartFrame: 0,
      trimEndFrame: 0,
      scale: 1,
      speed: 1,
    };
    replaceTrack('video', [...timeline.tracks.video, clip]);
    onSelect({ track: 'video', id: clip.id });
  }

  function addMotionGraphic() {
    const startFrame = startAtPlayhead();
    const clip: MotionGraphicClip = {
      id: newId(),
      kind: 'motion-graphic',
      preset: newMotionPreset,
      startFrame,
      durationInFrames: Math.min(fps * 3, Math.max(fps, duration - startFrame || fps * 3)),
      x: 50,
      y: newMotionPreset === 'progress' ? 90 : 30,
      scale: newMotionPreset === 'progress' ? 0.9 : 1,
      rotation: 0,
      opacity: 1,
      easing: 'easeOut',
      speed: 1,
      text: newMotionPreset === 'progress' ? 'PROGRESS' : newMotionPreset === 'callout' ? 'SIMPAN VIDEO INI' : 'YOUR TITLE',
      subtext: newMotionPreset === 'title' ? 'SUBTEKS' : newMotionPreset === 'callout' ? 'TIPS CEPAT' : undefined,
      accent: '#fde047',
      align: 'center',
      direction: 'right',
      progress: 1,
    };
    replaceTrack('motionGraphics', [...timeline.tracks.motionGraphics, clip]);
    onSelect({ track: 'motionGraphics', id: clip.id });
  }

  function addCartoon() {
    const startFrame = startAtPlayhead();
    const clip: CartoonClip = {
      id: newId(),
      kind: 'cartoon',
      preset: newCartoonPreset,
      startFrame,
      durationInFrames: Math.min(fps * 4, Math.max(fps, duration - startFrame || fps * 4)),
      x: newCartoonPreset === 'popup' ? 50 : 76,
      y: newCartoonPreset === 'popup' ? 36 : 56,
      scale: newCartoonPreset === 'popup' ? 0.85 : 0.62,
      rotation: 0,
      opacity: 1,
      easing: 'spring',
      speed: 1,
      character: 'milo',
      pose: 'wave',
      expression: 'happy',
      effect: newCartoonPreset === 'popup' ? 'burst' : 'sparkle',
      palette: 'sunset',
      text: newCartoonPreset === 'popup' ? 'WOW!' : newCartoonPreset === 'character' ? 'HALO SEMUA' : undefined,
      subtext: newCartoonPreset === 'popup' ? 'MOMEN SERU' : undefined,
      speechStartFrame: Math.round(fps * 0.3),
      speechEndFrame: Math.max(Math.round(fps * 0.3) + 1, Math.min(fps * 4, duration - startFrame || fps * 4) - Math.round(fps * 0.3)),
    };
    replaceTrack('cartoons', [...timeline.tracks.cartoons, clip]);
    onSelect({ track: 'cartoons', id: clip.id });
  }

  function numberField(label: string, value: number, onValue: (value: number) => void, min = 0, max = 9999, step = 1, suffix = '') {
    return (
      <label className="block text-[11px] text-slate-400">
        {label}{suffix ? ` (${suffix})` : ''}
        <input
          type="number"
          min={min}
          max={max}
          step={step}
          value={Number.isFinite(value) ? Number(value.toFixed(2)) : 0}
          onChange={(event) => {
            const next = Number(event.target.value);
            if (Number.isFinite(next)) onValue(Math.min(max, Math.max(min, next)));
          }}
          className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
        />
      </label>
    );
  }

  function secondsField(label: string, value: number, onValue: (value: number) => void, min = 0, step = 0.1) {
    return numberField(label, value, onValue, min, 9999, step, 'detik');
  }

  function selectField<T extends string>(label: string, value: T, options: readonly T[], labels: Record<T, string>, onValue: (value: T) => void) {
    return (
      <label className="block text-[11px] text-slate-400">
        {label}
        <select
          value={value}
          onChange={(event) => onValue(event.target.value as T)}
          className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
        >
          {options.map((option) => <option key={option} value={option}>{labels[option]}</option>)}
        </select>
      </label>
    );
  }

  const hasOverlayInspector = Boolean(selection && typeof selection === 'object' && 'kind' in selection);

  return (
    <section className="panel p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[10px] uppercase tracking-[0.25em] text-violet-400">Langkah 5</p>
          <h2 className="font-semibold">Timeline Editing</h2>
          <p className="muted text-xs">
            Multi-track · {formatSeconds(duration / fps)} · {activeOptionId ? `revisi aktif: ${activeOptionId}` : 'timeline kerja'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Tambah klip dari footage"
            value={addSource}
            onChange={(event) => setAddSource(event.target.value)}
            className="max-w-[200px] rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-xs"
          >
            <option value="">Pilih footage…</option>
            {sources.map((source) => <option key={source.path} value={source.path}>{source.name}</option>)}
          </select>
          <button type="button" onClick={addClip} disabled={!addSource} className="rounded-lg bg-slate-700 px-2.5 py-2 text-xs disabled:opacity-50">+ Add Clip</button>
          <button type="button" onClick={split} disabled={!selected || selected.track !== 'video'} className="rounded-lg bg-slate-700 px-2.5 py-2 text-xs disabled:opacity-50">Split</button>
          <button type="button" onClick={removeSelected} disabled={!selected} className="rounded-lg bg-red-800 px-2.5 py-2 text-xs disabled:opacity-50">Delete Clip</button>
          <button type="button" onClick={onSave} disabled={saving} className="rounded-lg bg-violet-600 px-3 py-2 text-xs font-medium hover:bg-violet-500 disabled:opacity-50">
            {saving ? 'Menyimpan…' : activeOptionId ? 'Simpan & Perbarui Opsi' : 'Simpan Timeline'}
          </button>
        </div>
      </div>

      {voiceClip && (
        <div className="mb-3 rounded-lg border border-fuchsia-900/60 bg-fuchsia-950/20 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-[10px] text-fuchsia-200">
              <span className="uppercase tracking-wide">Voice Over · track audio</span>
              <span className="text-slate-400">· tersimpan di timeline</span>
              <span className="text-slate-400">· {(voiceClip.durationInFrames / fps).toFixed(1)}s</span>
              {voiceover && <span className="text-slate-400">· {voiceover.provider} · {voiceover.language.toUpperCase()} / {voiceover.style}</span>}
              {voiceover && (
                <span className="rounded bg-fuchsia-800/70 px-1.5 py-0.5 text-fuchsia-100">
                  {voiceover.scriptSource === 'manual' ? 'naskah manual' : 'naskah otomatis dari prompt'}
                </span>
              )}
              {voiceover?.synthetic && <span className="rounded bg-amber-900/60 px-1.5 py-0.5 text-amber-200">placeholder</span>}
            </div>
            <span className="text-[10px] text-slate-500">Klip audio ikut terputar di preview &amp; render.</span>
          </div>
          {voiceover?.script && (
            <p className="mt-2 whitespace-pre-wrap rounded border border-fuchsia-900/40 bg-slate-950/40 p-2 text-[11px] leading-relaxed text-slate-300">
              {voiceover.script}
            </p>
          )}
          <audio controls preload="metadata" src={mediaUrl(voiceover?.src || voiceClip.src)} className="mt-2 w-full" />
          {voiceover?.warning && <p className="mt-1 text-[10px] text-amber-300">{voiceover.warning}</p>}
        </div>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/50 p-2">
        <span className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Add overlay</span>
        <select value={newMotionPreset} onChange={(event) => setNewMotionPreset(event.target.value as MotionGraphicPreset)} aria-label="Motion graphic preset" className="rounded border border-indigo-800 bg-slate-950 px-2 py-1.5 text-xs">
          {MOTION_GRAPHIC_PRESETS.map((preset) => <option key={preset} value={preset}>{MOTION_LABELS[preset]}</option>)}
        </select>
        <button type="button" onClick={addMotionGraphic} className="rounded bg-indigo-600 px-2.5 py-1.5 text-xs hover:bg-indigo-500">+ Motion Graphic</button>
        <select value={newCartoonPreset} onChange={(event) => setNewCartoonPreset(event.target.value as CartoonPreset)} aria-label="Cartoon preset" className="ml-2 rounded border border-rose-800 bg-slate-950 px-2 py-1.5 text-xs">
          {CARTOON_PRESETS.map((preset) => <option key={preset} value={preset}>{CARTOON_PRESET_LABELS[preset]}</option>)}
        </select>
        <button type="button" onClick={addCartoon} className="rounded bg-rose-700 px-2.5 py-1.5 text-xs hover:bg-rose-600">+ Cartoon</button>
      </div>

      <div className="grid gap-4 xl:grid-cols-[210px_minmax(0,1fr)_270px]">
        <div className="mx-auto w-full max-w-[190px] self-start">
          <div className="aspect-[9/16] overflow-hidden rounded-lg border border-slate-700 bg-black">
            <Player
              ref={playerRef}
              component={Composition}
              inputProps={{ timeline, mediaBaseUrl: '' }}
              durationInFrames={duration}
              compositionWidth={timeline.width}
              compositionHeight={timeline.height}
              fps={fps}
              controls
              loop
              style={{ width: '100%', height: '100%' }}
            />
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="muted text-[10px]">{formatSeconds(frame / fps)} / {formatSeconds(duration / fps)}</span>
            <button type="button" onClick={() => { onFrameChange(0); playerRef.current?.seekTo(0); }} className="ml-auto rounded border border-slate-700 px-1.5 py-0.5 text-[10px]">⟲</button>
          </div>
          <input
            type="range"
            min={0}
            max={duration}
            value={Math.min(frame, duration)}
            onChange={(event) => {
              const next = Number(event.target.value);
              onFrameChange(next);
              playerRef.current?.seekTo(next);
            }}
            className="w-full accent-violet-500"
            aria-label="Playhead"
          />
        </div>

        <div className="min-w-0">
          <div className="mb-1 grid grid-cols-[64px_1fr] gap-2 text-[10px] text-slate-500">
            <span />
            <div className="relative h-4">
              {Array.from({ length: 7 }).map((_, index) => (
                <span key={index} className="absolute -translate-x-1/2" style={{ left: `${(index / 6) * 100}%` }}>
                  {formatSeconds((duration / fps) * (index / 6))}
                </span>
              ))}
            </div>
          </div>
          {TRACKS.map((track) => (
            <div key={track} className="mb-1.5 grid grid-cols-[64px_1fr] items-center gap-2">
              <span className={`muted text-[10px] uppercase tracking-wide ${track === 'motionGraphics' || track === 'cartoons' ? 'text-slate-300' : ''}`}>
                {TRACK_META[track].label}
              </span>
              <div className="relative h-12 overflow-hidden rounded bg-slate-950 ring-1 ring-slate-800">
                <div className="absolute inset-0 grid place-items-center text-[10px] text-slate-700">{timeline.tracks[track].length === 0 ? 'empty track' : ''}</div>
                {timeline.tracks[track].map((clip) => {
                  const label = clipLabel(clip);
                  const isSelected = selected?.track === track && selected.id === clip.id;
                  return (
                    <button
                      key={clip.id}
                      type="button"
                      draggable
                      onDragStart={(event) => event.dataTransfer.setData('clip-id', clip.id)}
                      onDragEnd={(event) => {
                        const lane = event.currentTarget.parentElement?.getBoundingClientRect();
                        if (!lane) return;
                        const ratio = Math.max(0, Math.min(1, (event.clientX - lane.left) / lane.width));
                        const clips = timeline.tracks[track] as Array<{ id: string; startFrame: number }>;
                        replaceTrack(track, clips.map((candidate) => (
                          candidate.id === clip.id ? { ...candidate, startFrame: Math.round(ratio * duration) } : candidate
                        )));
                      }}
                      onClick={() => onSelect({ track, id: clip.id })}
                      title={label || clip.id}
                      className={`absolute top-1 h-10 truncate rounded px-2 text-left text-[10px] text-white ${TRACK_META[track].color} ${isSelected ? 'ring-2 ring-white' : 'ring-1 ring-white/10'}`}
                      style={{ left: `${(clip.startFrame / duration) * 100}%`, width: `${Math.max(1.5, (clip.durationInFrames / duration) * 100)}%` }}
                    >
                      {label}
                    </button>
                  );
                })}
                <div className="pointer-events-none absolute inset-y-0 w-px bg-white/80" style={{ left: `${Math.min(100, (frame / duration) * 100)}%` }} />
              </div>
            </div>
          ))}
          <p className="muted mt-2 text-[10px]">Klik segmen untuk memilih · drag untuk memindahkan timing · playhead dipakai untuk split/add. Track motion & cartoon bisa diatur preset, posisi, pose, ekspresi dan timing-nya di Inspector.</p>
        </div>

        <aside className="max-h-[560px] overflow-auto rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Inspector</h3>
          {!selection || !selected ? (
            <p className="muted text-[11px]">Pilih klip di timeline untuk mengatur timing, trim, speed, transform, preset motion graphic atau pose/ekspresi cartoon.</p>
          ) : (
            <div className="space-y-2">
              <p className="truncate text-[11px] font-medium" title={selection.id}>
                {TRACK_META[selected.track].label} · {'preset' in selection ? String(selection.preset) : selection.id.slice(0, 10)}
              </p>
              {secondsField('Start', selection.startFrame / fps, (value) => updateClip({ startFrame: Math.max(0, Math.round(value * fps)) }))}
              {secondsField('Durasi', selection.durationInFrames / fps, (value) => updateClip({ durationInFrames: Math.max(1, Math.round(value * fps)) }), 0.1)}
              {'trimStartFrame' in selection && secondsField('Trim awal', selection.trimStartFrame / fps, (value) => updateClip({ trimStartFrame: Math.max(0, Math.round(value * fps)) }))}
              {'scale' in selection && numberField('Zoom / scale', selection.scale, (value) => updateClip({ scale: Math.min(8, Math.max(0.05, value)) }), 0.05, 8, 0.01)}
              {'speed' in selection && numberField('Speed', selection.speed ?? 1, (value) => updateClip({ speed: Math.min(5, Math.max(0.1, value)) }), 0.1, 5, 0.05)}
              {'x' in selection && numberField('Posisi X', selection.x, (value) => updateClip({ x: value }), -200, 300, 1, '%')}
              {'y' in selection && numberField('Posisi Y', selection.y, (value) => updateClip({ y: value }), -200, 300, 1, '%')}
              {'rotation' in selection && numberField('Rotasi', selection.rotation, (value) => updateClip({ rotation: value }), -1440, 1440, 1, '°')}
              {'opacity' in selection && numberField('Opacity', selection.opacity, (value) => updateClip({ opacity: Math.min(1, Math.max(0, value)) }), 0, 1, 0.05)}
              {'easing' in selection && selectField<EasingName>('Easing', selection.easing, ['linear', 'easeIn', 'easeOut', 'easeInOut', 'spring'], {
                linear: 'linear', easeIn: 'ease in', easeOut: 'ease out', easeInOut: 'ease in-out', spring: 'spring',
              }, (value) => updateClip({ easing: value }))}
              {'volume' in selection && numberField('Volume', selection.volume, (value) => updateClip({ volume: Math.min(2, Math.max(0, value)) }), 0, 2, 0.05)}

              {'text' in selection && !('kind' in selection) && (
                <>
                  <label className="block text-[11px] text-slate-400">
                    Caption
                    <textarea value={selection.text} onChange={(event) => updateClip({ text: event.target.value })} rows={2} className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs" />
                  </label>
                  <label className="block text-[11px] text-slate-400">
                    Style
                    <select value={selection.style} onChange={(event) => updateClip({ style: event.target.value as CaptionStyle })} className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs">
                      <option value="hormozi">hormozi</option>
                      <option value="minimal">minimal</option>
                    </select>
                  </label>
                </>
              )}

              {'kind' in selection && selection.kind === 'motion-graphic' && (
                <>
                  {selectField<MotionGraphicPreset>('Motion preset', selection.preset, MOTION_GRAPHIC_PRESETS, MOTION_LABELS, (value) => updateClip({ preset: value }))}
                  <label className="block text-[11px] text-slate-400">
                    Teks
                    <textarea value={selection.text ?? ''} onChange={(event) => updateClip({ text: event.target.value })} rows={2} className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs" />
                  </label>
                  <label className="block text-[11px] text-slate-400">
                    Subteks
                    <input value={selection.subtext ?? ''} onChange={(event) => updateClip({ subtext: event.target.value })} className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs" />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block text-[11px] text-slate-400">
                      Accent
                      <input type="color" value={safeColor(selection.accent, '#fde047')} onChange={(event) => updateClip({ accent: event.target.value })} className="mt-1 h-8 w-full rounded border border-slate-700 bg-slate-950 px-1" />
                    </label>
                    <label className="block text-[11px] text-slate-400">
                      Text color
                      <input type="color" value={safeColor(selection.textColor, '#ffffff')} onChange={(event) => updateClip({ textColor: event.target.value })} className="mt-1 h-8 w-full rounded border border-slate-700 bg-slate-950 px-1" />
                    </label>
                  </div>
                  {selectField<MotionGraphicAlign>('Align', selection.align ?? 'center', ['left', 'center', 'right'], { left: 'left', center: 'center', right: 'right' }, (value) => updateClip({ align: value }))}
                  {selectField<MotionGraphicDirection>('Arah', selection.direction ?? 'right', ['left', 'right', 'up', 'down'], { left: 'left', right: 'right', up: 'up', down: 'down' }, (value) => updateClip({ direction: value }))}
                  {numberField('Progress', selection.progress ?? 1, (value) => updateClip({ progress: Math.min(1, Math.max(0, value)) }), 0, 1, 0.05)}
                  <label className="block text-[11px] text-slate-400">
                    Asset custom (opsional)
                    <input value={selection.src ?? ''} onChange={(event) => updateClip({ src: event.target.value.trim() || undefined })} placeholder="assets/sticker.png" className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs" />
                  </label>
                </>
              )}

              {'kind' in selection && selection.kind === 'cartoon' && (
                <>
                  {selectField<CartoonPreset>('Cartoon preset', selection.preset, CARTOON_PRESETS, CARTOON_PRESET_LABELS, (value) => updateClip({ preset: value }))}
                  {selectField('Character', selection.character ?? 'milo', CARTOON_CHARACTERS, { milo: 'Milo', luna: 'Luna', zap: 'Zap' }, (value) => updateClip({ character: value }))}
                  {selectField<CartoonPose>('Pose', selection.pose ?? 'idle', CARTOON_POSES, POSE_LABELS, (value) => updateClip({ pose: value }))}
                  {selectField<CartoonExpression>('Ekspresi', selection.expression ?? 'happy', CARTOON_EXPRESSIONS, EXPRESSION_LABELS, (value) => updateClip({ expression: value }))}
                  {selectField<CartoonEffect>('Comic effect', selection.effect ?? 'none', CARTOON_EFFECTS, EFFECT_LABELS, (value) => updateClip({ effect: value }))}
                  {selectField<CartoonPalette>('Palette', selection.palette ?? 'sunset', CARTOON_PALETTES, PALETTE_LABELS, (value) => updateClip({ palette: value }))}
                  <label className="block text-[11px] text-slate-400">
                    Teks / speech bubble
                    <textarea value={selection.text ?? ''} onChange={(event) => updateClip({ text: event.target.value })} rows={2} className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs" />
                  </label>
                  <label className="block text-[11px] text-slate-400">
                    Subteks
                    <input value={selection.subtext ?? ''} onChange={(event) => updateClip({ subtext: event.target.value })} className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs" />
                  </label>
                  {secondsField('Speech mulai', (selection.speechStartFrame ?? 0) / fps, (value) => updateClip({ speechStartFrame: Math.max(0, Math.round(value * fps)) }))}
                  {secondsField('Speech selesai', (selection.speechEndFrame ?? selection.durationInFrames) / fps, (value) => updateClip({ speechEndFrame: Math.max(1, Math.round(value * fps)) }))}
                  <label className="block text-[11px] text-slate-400">
                    Asset custom PNG/SVG/sprite
                    <input value={selection.src ?? ''} onChange={(event) => updateClip({ src: event.target.value.trim() || undefined })} placeholder="assets/karakter.png" className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs" />
                  </label>
                  {selection.sprite && (
                    <div className="grid grid-cols-3 gap-1">
                      {numberField('Kolom', selection.sprite.columns, (value) => updateClip({ sprite: { ...selection.sprite, columns: Math.max(1, Math.round(value)) } }), 1, 64)}
                      {numberField('Baris', selection.sprite.rows, (value) => updateClip({ sprite: { ...selection.sprite, rows: Math.max(1, Math.round(value)) } }), 1, 64)}
                      {numberField('FPS sprite', selection.sprite.fps ?? 12, (value) => updateClip({ sprite: { ...selection.sprite, fps: Math.max(1, value) } }), 1, 60)}
                    </div>
                  )}
                  {selection.src && !selection.sprite && (
                    <button type="button" onClick={() => updateClip({ sprite: { columns: 4, rows: 1, fps: 12 } })} className="w-full rounded border border-slate-700 px-2 py-1.5 text-[10px] text-slate-300 hover:bg-slate-800">Jadikan sprite sheet (4×1)</button>
                  )}
                </>
              )}

              {!hasOverlayInspector && 'src' in selection && <p className="muted break-all text-[10px]">{selection.src}</p>}
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
