import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { normalizeTimeline, timelineDurationFrames, type AudioClip, type CaptionClip, type SceneSpec, type Timeline, type Transcript, type TranscriptWord, type VideoClip } from '../types/timeline';
import { listSources, projectDir, readProjectJson, readTimeline, readTranscript, writeProjectJson, writeTimeline } from './projects';
import {
  runAgentEdit,
  formatAgentDuration,
  DEFAULT_AGENT_STALL_TIMEOUT_MS,
  DEFAULT_AGENT_TIMEOUT_MS,
  type AgentStatus,
} from './agent';
import { briefRejectsCartoons,
  buildLocalOverlays,
  choreographCartoonCast,
  diversifyOverlayComposition,
  diversifyTextPresets,
  enforceOverlayLanguage,
  settleOverlayLayout,
  stageCartoonCast,
  withOpeningHook,
} from './overlays';
import { planScene } from './scene';
import { planRawAssets, rawAssetPromptNote, type RawAssetPlan } from './assets';
import { stabilizeTimeline } from './timeline-guard';
import { skillEffects, type Skill } from './skills';
import { reviewVariety } from './variety';
import { hyperframesLauncher } from './hyperframes';
import { stylePresetSpec, type StylePreset, type StylePresetSpec } from './style-presets';
import {
  attachVoiceOverToTimeline,
  briefNarratorGender,
  captionClipsForScript,
  extractBriefScenes,
  synthesizeSceneTimedVoiceOver,
  planStoryForOption,
  resolveVoiceOverLanguage,
  resolveVoiceOverScript,
  sanitizeNarrationScript,
  scriptBeats,
  synthesizeVoiceOver,
  voiceOverAudioClip,
  type VoiceOverAsset,
  type VoiceOverSettings,
} from './voiceover';
import { writeNarrationScript } from './narration';
import { storyCues, timeStoryBeats, type StoryBeatTiming, type StoryPlan } from './story';

/**
 * Budget for the user's editing brief only. Skills, reference notes and overlay/MCP guidance are
 * resolved on the server and never count toward this limit.
 *
 * A detailed brief (creative treatment, script, references, timestamps) is normal input, so the cap
 * is generous. The full text is always stored on disk; `briefForPrompt` only excerpts it for the
 * Claude CLI, whose single-argument limit is ~128 KB.
 */
export const MAX_BRIEF_CHARS = 200_000;

/** How much of the brief is inlined into the agent prompt. Anything longer is excerpted, not lost. */
export const AGENT_BRIEF_EXCERPT_CHARS = 24_000;

/** The brief's full text lives beside the project so the agent can pull the part the prompt omitted. */
export const BRIEF_FILENAME = 'brief.md';

/**
 * Per-option agent limits. By default an option runs until Claude Code finishes: no watchdog and no
 * turn cap, so a rich multi-layer edit is never cut in half. `AGENT_OPTION_TIMEOUT_MS` (milliseconds)
 * and `AGENT_MAX_TURNS` put a hard cap back; `0` / `off` disables either one.
 */
const MIN_AGENT_TIMEOUT_MS = 20 * 1000;
const MIN_AGENT_STALL_MS = 60 * 1000;

function unbounded(value: string): boolean {
  return value === '0' || value === 'off' || value === 'unlimited' || value === 'none' || value === 'false';
}

/** `0` = no kill timer; the agent runs until it finishes. */
function agentTimeoutFor(defaultMs: number): number {
  const raw = (process.env.AGENT_OPTION_TIMEOUT_MS || '').trim().toLowerCase();
  if (!raw) return defaultMs;
  if (unbounded(raw)) return 0;
  const configured = Number(raw);
  return Number.isFinite(configured) && configured >= MIN_AGENT_TIMEOUT_MS ? configured : defaultMs;
}

/**
 * `0` = no stall watchdog. A healthy run streams events constantly, so only a run with no output at
 * all for this long is treated as hung and killed.
 */
function agentStallTimeoutFor(defaultMs: number): number {
  const raw = (process.env.AGENT_STALL_TIMEOUT_MS || '').trim().toLowerCase();
  if (!raw) return defaultMs;
  if (unbounded(raw)) return 0;
  const configured = Number(raw);
  return Number.isFinite(configured) && configured >= MIN_AGENT_STALL_MS ? configured : defaultMs;
}

/** `0` = no `--max-turns` flag; any positive value restores a hard turn cap. */
function agentMaxTurnsFor(defaultTurns: number): number {
  const raw = (process.env.AGENT_MAX_TURNS || '').trim().toLowerCase();
  if (!raw) return defaultTurns;
  if (unbounded(raw)) return 0;
  const configured = Number(raw);
  return Number.isFinite(configured) && configured >= 0 ? Math.round(configured) : defaultTurns;
}

/** Input validation failure that must surface as HTTP 400 and never as a Claude/agent failure. */
export class BriefValidationError extends Error {
  readonly status = 400;
  readonly maxChars = MAX_BRIEF_CHARS;
  constructor(message: string, readonly promptLength: number) {
    super(message);
    this.name = 'BriefValidationError';
  }
}

/** Normalise the brief and enforce the safety cap, reporting the real length when rejected. */
export function validateBrief(value: unknown): string {
  const brief = typeof value === 'string' ? value.trim() : '';
  if (!brief) throw new BriefValidationError('prompt is required.', 0);
  if (brief.length > MAX_BRIEF_CHARS) {
    throw new BriefValidationError(
      `prompt must be ${MAX_BRIEF_CHARS} characters or fewer (received ${brief.length} characters). ` +
      'Split the brief into a shorter creative brief plus attached reference files instead of sending one giant prompt.',
      brief.length,
    );
  }
  return brief;
}

/**
 * Brief text for the Claude CLI prompt. Long briefs keep their opening (the goal, the treatment) and
 * their closing (the concrete instructions) with a clear marker in between; the middle is reachable
 * through `mcp__video-editor__get_brief`, so no instruction silently disappears.
 */
export function briefForPrompt(brief: string): string {
  if (brief.length <= AGENT_BRIEF_EXCERPT_CHARS) return brief;
  const headLength = Math.round(AGENT_BRIEF_EXCERPT_CHARS * 0.7);
  const tailLength = AGENT_BRIEF_EXCERPT_CHARS - headLength;
  const head = brief.slice(0, headLength).replace(/\s+\S*$/, '');
  const tail = brief.slice(-tailLength).replace(/^\S*\s+/, '');
  const omitted = Math.max(0, brief.length - head.length - tail.length);
  return [
    head,
    `[…${omitted} karakter di tengah brief tidak dimuat ke prompt CLI. Teks lengkap tersimpan di ${BRIEF_FILENAME} dan bisa dibaca lewat mcp__video-editor__get_brief (offset/limit) sebelum mengambil keputusan struktural. Bagian akhir brief:]`,
    tail,
  ].join('\n\n');
}

/** Persist the untouched brief so `get_brief` and later re-generations can read it whole. */
export async function writeBriefFile(projectId: string, brief: string): Promise<void> {
  try {
    await fs.writeFile(path.join(projectDir(projectId), BRIEF_FILENAME), `${brief}\n`, 'utf8');
  } catch {
    // A brief file is a convenience for the agent; a read-only project must not fail generation.
  }
}

/**
 * Footage is optional: a brief may describe a pure cartoon/motion-graphics video. Without any clip
 * there is no `sum(clips)` duration, so the target comes from the brief or this safe fallback.
 */
const DEFAULT_FOOTAGE_FREE_SECONDS = 15;
const MIN_TARGET_SECONDS = 3;
const MAX_TARGET_SECONDS = 180;

function boundSeconds(value: number): number {
  return Math.min(MAX_TARGET_SECONDS, Math.max(MIN_TARGET_SECONDS, Math.round(value * 10) / 10));
}

/** Read an explicit target duration from the brief ("12 detik", "30s", "1 menit"); else 15s. */
export function targetDurationSeconds(prompt: string, fallbackSeconds = DEFAULT_FOOTAGE_FREE_SECONDS): number {
  const text = prompt.toLowerCase();
  // "1 menit 30 detik" / "1 minute 30 seconds" / "1 menit dan 30 detik" = 90s, not 60s.
  const minutes = /(\d+(?:[.,]\d+)?)\s*(?:menit|minutes?|mins?)\b(?:\s*(?:dan|and|,)?\s*(\d+)\s*(?:detik|seconds?|secs?|s)\b)?/.exec(text);
  if (minutes) {
    const value = Number(minutes[1].replace(',', '.'));
    const extra = minutes[2] ? Number(minutes[2]) : 0;
    if (Number.isFinite(value) && value > 0) return boundSeconds(value * 60 + extra);
  }
  const seconds = /(\d+(?:[.,]\d+)?)\s*(?:detik|seconds?|secs?|s)\b/.exec(text);
  if (seconds) {
    const value = Number(seconds[1].replace(',', '.'));
    if (Number.isFinite(value) && value > 0) return boundSeconds(value);
  }
  return boundSeconds(fallbackSeconds);
}

/**
 * The narration must fit the footage that actually exists, otherwise the video track ends before the
 * voice over finishes. Falls back to the brief's target when there is no footage at all.
 */
export function voiceOverBudgetSeconds(base: Timeline, brief: string, fallbackSeconds = DEFAULT_FOOTAGE_FREE_SECONDS): number {
  const fps = base.fps || 30;
  const footageEnd = Math.max(0, ...base.tracks.video.map((clip) => clip.startFrame + clip.durationInFrames));
  const target = targetDurationSeconds(brief, fallbackSeconds);
  const footageSec = footageEnd / fps;
  const seconds = base.tracks.video.length && footageSec > 0 ? Math.min(target, footageSec) : target;
  return Math.max(3, Math.min(180, seconds));
}

export type EditOption = {
  id: string;
  label: string;
  summary: string;
  timeline: Timeline;
  createdAt: string;
  source: 'agent' | 'local';
  skills: string[];
  warning?: string;
  /** Wall-clock duration of this option's generation, used for monitoring. */
  agentMs?: number;
  /** MCP tools the agent called successfully for this option. */
  agentTools?: string[];
  /** Non-fatal agent/CLI warnings (e.g. DeepSeek `unrecognized_model`), never a failure. */
  warnings?: string[];
  /** Generated narration: script, provider, audio path and real duration. */
  voiceover?: VoiceOverAsset;
};

export type OptionsState = {
  options: EditOption[];
  activeOptionId: string | null;
  prompt: string;
  generatedAt: string | null;
  agentStatus: AgentStatus;
  agentReason: string;
};

const EMPTY: OptionsState = {
  options: [],
  activeOptionId: null,
  prompt: '',
  generatedAt: null,
  agentStatus: 'idle',
  agentReason: 'Belum ada generation yang dijalankan.',
};

export async function readOptions(projectId: string): Promise<OptionsState> {
  const state = await readProjectJson<OptionsState>(projectId, 'options.json', EMPTY);
  if (!state || !Array.isArray(state.options)) return { ...EMPTY };
  return {
    ...EMPTY,
    ...state,
    options: state.options.map((option) => ({ ...option, timeline: normalizeTimeline(option.timeline, projectId) })),
    agentStatus: state.agentStatus || 'idle',
    agentReason: state.agentReason || EMPTY.agentReason,
  };
}

export async function saveOptions(projectId: string, state: OptionsState) {
  await writeProjectJson(projectId, 'options.json', state);
}

export async function selectOption(projectId: string, optionId: string): Promise<Timeline> {
  const state = await readOptions(projectId);
  const option = state.options.find((candidate) => candidate.id === optionId);
  if (!option) throw new Error(`Option ${optionId} does not exist.`);
  const timeline: Timeline = { ...structuredClone(option.timeline), projectId };
  await writeTimeline(projectId, timeline);
  await saveOptions(projectId, { ...state, activeOptionId: optionId });
  return timeline;
}

export async function updateOptionTimeline(projectId: string, optionId: string, timeline: Timeline) {
  const state = await readOptions(projectId);
  const index = state.options.findIndex((candidate) => candidate.id === optionId);
  if (index === -1) throw new Error(`Option ${optionId} does not exist.`);
  const nextTimeline = normalizeTimeline({ ...structuredClone(timeline), projectId }, projectId);
  const lead = state.options[index].summary.split(' · ')[0];
  const durationFrames = timelineDurationFrames(nextTimeline);
  const clipCount = nextTimeline.tracks.video.length;
  const captionCount = nextTimeline.tracks.captions.length;
  const motionCount = nextTimeline.tracks.motionGraphics.length;
  const cartoonCount = nextTimeline.tracks.cartoons.length;
  const voiceover = state.options[index].voiceover;
  const voiceSuffix = voiceover ? ` · VO ${voiceover.durationSec.toFixed(1)}s` : '';
  const summary = `${lead} · ${(durationFrames / (nextTimeline.fps || 30)).toFixed(1)}s · ${clipCount} clip${clipCount === 1 ? '' : 's'} · ${captionCount} caption${captionCount === 1 ? '' : 's'} · ${motionCount} motion · ${cartoonCount} cartoon${voiceSuffix} · revised ${new Date().toISOString()}`;
  state.options[index] = { ...state.options[index], timeline: nextTimeline, summary };
  await saveOptions(projectId, state);
  return state;
}

type Segment = { start: number; end: number };

function buildKeepSegments(words: TranscriptWord[], thresholdSec: number, totalSec: number): Segment[] {
  const usable = words
    .filter((word) => Number.isFinite(word.start) && Number.isFinite(word.end) && word.end > word.start && word.start < totalSec)
    .sort((a, b) => a.start - b.start);
  if (!usable.length) return [{ start: 0, end: totalSec }];

  const padding = 0.05;
  const blocks: Segment[] = [];
  for (const word of usable) {
    const start = Math.max(0, word.start - padding);
    const end = Math.min(totalSec, word.end + padding);
    const current = blocks[blocks.length - 1];
    if (current && start - current.end < thresholdSec) {
      current.end = Math.max(current.end, end);
    } else {
      blocks.push({ start, end });
    }
  }
  // Merge accidentally overlapping blocks.
  const merged: Segment[] = [];
  for (const block of blocks) {
    const previous = merged[merged.length - 1];
    if (previous && block.start <= previous.end) previous.end = Math.max(previous.end, block.end);
    else merged.push({ ...block });
  }
  return merged;
}

function mapper(segments: Segment[]) {
  return (second: number): number => {
    let offset = 0;
    for (const segment of segments) {
      const length = segment.end - segment.start;
      if (second < segment.start) return offset;
      if (second <= segment.end) return offset + (second - segment.start);
      offset += length;
    }
    return offset;
  };
}

function groupWords(words: TranscriptWord[], perCaption: number, maxGapSec: number): TranscriptWord[][] {
  const groups: TranscriptWord[][] = [];
  let current: TranscriptWord[] = [];
  for (const word of words) {
    const previous = current[current.length - 1];
    if (current.length >= perCaption || (previous && word.start - previous.end > maxGapSec)) {
      if (current.length) groups.push(current);
      current = [];
    }
    current.push(word);
  }
  if (current.length) groups.push(current);
  return groups;
}

type VariantConfig = {
  id: 'opsi-1' | 'opsi-2';
  label: string;
  summaryLead: string;
  silenceThreshold: number;
  wordsPerCaption: number;
  captionStyle: CaptionClip['style'];
  zoom: boolean;
  withCaptions: boolean;
  /** `slow` routes the overlays through the long-take style preset. */
  pacing: 'standard' | 'slow';
  /** Hard timeout for this option's Claude Code run (0 = run to completion). */
  agentTimeoutMs: number;
  /** Hard cap on agent turns for this option (0 = no `--max-turns` flag). */
  maxTurns: number;
};

/** Short overlay copy taken from the plan's own content beats (hook/points/turn/cta). */
function narrationFromBeats(beats: StoryBeatTiming[]) {
  const labels = (kind: StoryBeatTiming['kind']) => beats.filter((beat) => beat.kind === kind && beat.label).map((beat) => beat.label);
  const hookBeat = beats.find((beat) => beat.kind === 'hook') || beats[0];
  const points = labels('point');
  const cta = labels('cta')[0];
  const turn = labels('turn')[0] || labels('recap')[0];
  const question = hookBeat && /\?\s*$/.test(hookBeat.spoken) && hookBeat.spoken.split(/\s+/).length <= 8 ? hookBeat.spoken : undefined;
  return {
    hook: hookBeat?.label || points[0] || '',
    callout: points[1] || points[0] || labels('context')[0] || hookBeat?.label || '',
    emphasis: turn || points[points.length - 1] || hookBeat?.label || '',
    points,
    ...(question ? { title: question } : {}),
    ...(cta ? { cta } : {}),
  };
}

/**
 * Last pass over an option's overlays, applied to both the local builder and an AI Director timeline:
 * the topic-derived scene is attached, a readable opening layer is guaranteed in the first frames, and
 * every text layer is kept inside the safe zone without sharing a lane with another layer at the same
 * moment.
 */
function finalizeVisuals(
  timeline: Timeline,
  input: {
    scene: SceneSpec;
    fps: number;
    variant: 'opsi-1' | 'opsi-2';
    opener?: string;
    subtext?: string;
    /** The user's brief: decides the `tanpa kartun` opt-out and seeds the cast. */
    prompt?: string;
    /** Spoken language of the voice over; all on-screen copy is locked to it. */
    language?: 'id' | 'en';
    /** Narration copy for cartoon speech/popups and for replacing foreign on-screen lines. */
    narration?: NonNullable<Parameters<typeof buildLocalOverlays>[0]['narration']>;
    /** Spoken beats, so a comic popup lands on the line it reacts to. */
    beats?: StoryBeatTiming[];
    voiceEndFrame?: number;
    /**
     * The AI Director built this timeline. Its presets, anchors and cast are the director's choices,
     * so they are kept: only the language guard and the overlap-free layout pass run on it. Rewriting
     * them with the local templates is what made every directed video look alike.
     */
    directed?: boolean;
  },
): Timeline {
  const fps = input.fps > 0 ? input.fps : 30;
  const durationFrames = timelineDurationFrames(timeline);
  // A timeline that mixes languages (English cards over an Indonesian read) is not a valid option at
  // any composition quality, so the language guard runs before the layout pass.
  const languageLocked = enforceOverlayLanguage({
    // Preset and anchor variety run before the layout pass: a run of identical cards, or a run of
    // cards on one column, is what made an option read as a template instead of an edit.
    motionGraphics: input.directed
      ? timeline.tracks.motionGraphics
      : diversifyOverlayComposition(diversifyTextPresets(timeline.tracks.motionGraphics), fps),
    cartoons: timeline.tracks.cartoons,
  }, {
    language: input.language,
    copy: input.narration
      ? [
          input.narration.hook,
          ...(input.narration.points || []),
          input.narration.callout,
          input.narration.emphasis,
          input.narration.cta,
        ].filter((line): line is string => Boolean(line && line.trim()))
      : [],
  });
  // The cast is a product guarantee, not a style choice: an AI Director timeline that only added text
  // cards still renders with an animated character, a comic popup on a spoken beat and a comic effect.
  const cartoons = input.directed ? languageLocked.cartoons : choreographCartoonCast(stageCartoonCast(languageLocked.cartoons, {
    prompt: input.prompt || '',
    variant: input.variant,
    fps,
    durationFrames,
    ...(input.voiceEndFrame ? { voiceEndFrame: input.voiceEndFrame } : {}),
    ...(input.narration ? { narration: input.narration } : {}),
    ...(input.beats?.length ? { beatPlan: input.beats } : {}),
    motionGraphics: languageLocked.motionGraphics,
  }), {
    fps,
    durationFrames,
    prompt: input.prompt || '',
    variant: input.variant,
    ...(input.beats?.length ? { beatPlan: input.beats } : {}),
  });
  const laidOut = settleOverlayLayout(languageLocked.motionGraphics, fps);
  const motionGraphics = input.directed ? laidOut : settleOverlayLayout(
    withOpeningHook(laidOut, {
      fps,
      durationFrames,
      variant: input.variant,
      accent: input.scene.accent,
      ...(input.opener ? { text: input.opener } : {}),
      ...(input.subtext ? { subtext: input.subtext } : {}),
      holdFrames: Math.min(durationFrames, Math.round(fps * 2.4)),
    }),
    fps,
  );
  return { ...timeline, scene: input.scene, tracks: { ...timeline.tracks, motionGraphics, cartoons } };
}

export function buildLocalOption(
  base: Timeline,
  transcript: Transcript,
  config: VariantConfig,
  context: { prompt?: string; skills?: Skill[]; referenceNote?: string; voiceover?: VoiceOverAsset; targetSeconds?: number; rawAssets?: RawAssetPlan; beats?: StoryBeatTiming[] } = {},
): { timeline: Timeline; summary: string } {
  const fps = base.fps || 30;
  const voiceover = context.voiceover;
  const sourceClips = [...base.tracks.video].sort((a, b) => a.startFrame - b.startFrame);
  const hasFootage = sourceClips.length > 0;
  const footageEnd = Math.max(0, ...sourceClips.map((clip) => clip.startFrame + clip.durationInFrames));
  const totalSourceSec = Math.max(
    footageEnd / fps,
    ...sourceClips.map((clip) => (clip.trimStartFrame + clip.durationInFrames) / fps),
    ...(transcript.words.length ? [Math.max(...transcript.words.map((word) => word.end))] : [0]),
  );

  const voiceFrames = voiceover ? Math.max(1, Math.round(voiceover.durationSec * fps)) : 0;
  // Narration defines the scene length; a short tail lets the last caption breathe. A read that lands
  // short of the requested target holds the closing card towards the target instead of shrinking the
  // video, but the hold is capped (15%, max 6s) so the edit never ends on a long silent tail. With
  // footage the hold never runs past the last real frame.
  const tailFrames = Math.max(2, Math.round(fps * 0.25));
  const targetFrames = Math.round((context.targetSeconds ?? 0) * fps);
  const maxHoldFrames = Math.min(Math.round(fps * 6), Math.round(fps * Math.max(2.5, (context.targetSeconds ?? 0) * 0.15)));
  const heldFrames = targetFrames > 0 ? Math.min(targetFrames, voiceFrames + maxHoldFrames) : 0;
  const sceneFrames = voiceover
    ? Math.max(voiceFrames + tailFrames, hasFootage ? Math.min(heldFrames, footageEnd) : heldFrames)
    : hasFootage
      ? Math.max(1, footageEnd)
      : Math.max(1, Math.round((context.targetSeconds ?? targetDurationSeconds(context.prompt || '')) * fps));

  // Narration drives pacing, so footage is not silence-trimmed under a voice over.
  const segments = voiceover || !hasFootage
    ? [{ start: 0, end: totalSourceSec || sceneFrames / fps }]
    : buildKeepSegments(transcript.words, config.silenceThreshold, totalSourceSec || sceneFrames / fps);
  const remap = mapper(segments);

  const video: VideoClip[] = [];
  // With no footage, `sum(clips)` is 0: the scene length comes from narration or the brief's target.
  let cursor = 0;
  let clipIndex = 0;
  for (const clip of sourceClips) {
    const clipSourceStart = clip.trimStartFrame / fps;
    const clipSourceEnd = clipSourceStart + clip.durationInFrames / fps;
    const overlaps = segments
      .map((segment) => ({ start: Math.max(segment.start, clipSourceStart), end: Math.min(segment.end, clipSourceEnd) }))
      .filter((segment) => segment.end - segment.start > 1 / fps);
    const ranges = overlaps.length ? overlaps : [{ start: clipSourceStart, end: clipSourceEnd }];
    for (const range of ranges) {
      const durationInFrames = Math.max(1, Math.round((range.end - range.start) * fps));
      const scale = config.zoom && clipIndex % 2 === 0 ? 1.08 : clip.scale || 1;
      video.push({
        ...clip,
        id: randomUUID(),
        startFrame: cursor,
        durationInFrames,
        trimStartFrame: Math.round(clip.trimStartFrame + (range.start - clipSourceStart) * fps),
        trimEndFrame: 0,
        scale,
      });
      cursor += durationInFrames;
      clipIndex += 1;
    }
  }

  // Keep footage inside the narration window: the voice over must never be cut off.
  const trimmedVideo = voiceover
    ? video
        .filter((clip) => clip.startFrame < sceneFrames)
        .map((clip) => ({ ...clip, durationInFrames: Math.min(clip.durationInFrames, sceneFrames - clip.startFrame) }))
    : video;

  const captions: CaptionClip[] = [];
  if (config.withCaptions && voiceover) {
    // Captions follow the spoken words, so they end with the audio instead of drifting across the
    // held closing card.
    captions.push(...captionClipsForScript(voiceover.script, voiceover.durationSec, fps, config.captionStyle, config.wordsPerCaption));
  } else if (config.withCaptions && transcript.words.length && hasFootage) {
    const words = transcript.words
      .filter((word) => Number.isFinite(word.start) && Number.isFinite(word.end) && word.end > word.start)
      .sort((a, b) => a.start - b.start);
    const perCaption = Math.max(1, config.wordsPerCaption);
    for (const group of groupWords(words, perCaption, config.silenceThreshold * 2)) {
      const first = group[0];
      const last = group[group.length - 1];
      const startFrame = Math.round(remap(first.start) * fps);
      const endFrame = Math.round(remap(last.end) * fps);
      if (startFrame >= cursor) continue;
      captions.push({
        id: randomUUID(),
        text: group.map((word) => word.word).join(' ').trim(),
        startFrame,
        durationInFrames: Math.max(1, Math.min(endFrame - startFrame, cursor - startFrame)),
        style: config.captionStyle,
      });
    }
  }

  const overlays = buildLocalOverlays({
    timeline: base,
    transcript,
    prompt: context.prompt || '',
    skills: context.skills || [],
    referenceNote: context.referenceNote,
    durationFrames: sceneFrames,
    variant: config.id === 'opsi-2' ? 'opsi-2' : 'opsi-1',
    pacing: config.pacing,
    // Footage-free options need one animation layer spanning the whole target duration.
    ...(hasFootage ? {} : { sceneFrames }),
    ...(voiceover ? { voiceEndFrame: voiceFrames } : {}),
    // Once a beat plan exists, screen copy comes from its content beats only — never from a framing
    // sentence ("Kita bahas …", "Ada tiga hal …") that the script uses to connect points.
    ...(context.beats?.length
      ? { narration: narrationFromBeats(context.beats) }
      : voiceover
        ? { narration: scriptBeats(voiceover.script, context.prompt || '') }
        : {}),
    ...(context.beats?.length ? { beatPlan: context.beats } : {}),
    ...(context.rawAssets
      ? {
          rawAssets: {
            ...(context.rawAssets.backdrop ? { image: context.rawAssets.backdrop.src } : {}),
            ...(context.rawAssets.sticker ? { sticker: context.rawAssets.sticker.src, stickerUploaded: context.rawAssets.sticker.asset.tags.includes('upload') } : {}),
          },
        }
      : {}),
  });

  // Sound FX from the raw asset library: clamped to the scene so a hit never runs past the last frame.
  const sfx: AudioClip[] = (context.rawAssets?.sfx || []).flatMap((entry) => {
    const startFrame = Math.min(Math.max(0, entry.startFrame), Math.max(0, sceneFrames - 1));
    const durationInFrames = Math.min(entry.durationInFrames, sceneFrames - startFrame);
    if (durationInFrames < Math.max(1, Math.round(fps * 0.12))) return [];
    return [{ id: randomUUID(), src: entry.src, startFrame, durationInFrames, volume: entry.volume, kind: 'sfx' as const }];
  });

  const timeline: Timeline = normalizeTimeline({
    ...structuredClone(base),
    tracks: {
      video: trimmedVideo,
      broll: [],
      captions,
      // Old generated SFX are dropped so re-generating never stacks two hits on the same beat.
      audio: [
        ...base.tracks.audio.filter((clip) => clip.kind !== 'voiceover' && clip.kind !== 'sfx'),
        ...(voiceover ? [voiceOverAudioClip(voiceover, fps)] : []),
        ...sfx,
      ],
      motionGraphics: overlays.motionGraphics,
      cartoons: overlays.cartoons,
    },
  }, base.projectId);
  const durationSec = sceneFrames / fps;
  const voiceNote = voiceover
    ? ` · VO ${voiceover.durationSec.toFixed(1)}s (${voiceover.synthetic ? 'placeholder' : voiceover.provider})`
    : '';
  // Raw assets are counted separately: they are the files the local builder staged in the project.
  const assetNote = context.rawAssets?.used.length ? ` · ${sfx.length} SFX · ${context.rawAssets.used.length} aset mentah` : '';
  const summary = `${config.summaryLead} · ${durationSec.toFixed(1)}s · ${trimmedVideo.length} clip${trimmedVideo.length === 1 ? '' : 's'}${hasFootage ? '' : ' (tanpa footage)'} · ${captions.length} caption${captions.length === 1 ? '' : 's'} · ${overlays.motionGraphics.length} motion · ${overlays.cartoons.length} cartoon${assetNote}${voiceNote}`;
  return { timeline, summary };
}

/**
 * Per-option direction plus the user's brief. Active skills, reference notes and the overlay/MCP
 * guide are resolved server-side (see `runAgentEdit`) so they stay out of the brief budget.
 */
function styleDirection(style: StylePresetSpec): string {
  return style.direction.join('\n');
}

function agentPrompt(label: string, brief: string, context: { noCartoon?: boolean; footage: string[]; targetSeconds: number; voiceover?: VoiceOverAsset; style?: StylePresetSpec | null; rawAssets?: string; beats?: StoryBeatTiming[] }) {
  // A starting direction, not a shot list. The brief, the spoken beats and the footage decide the
  // actual composition; the two options only need to feel like two different edits.
  const overlayDirection = label === 'Opsi 1'
    ? 'Direction for Opsi 1 — a clean, legible cut: one focal column, the idea lands first, decoration supports it. Set your own anchors and layer count; this is a stance, not a layout. Improve on it whenever the brief asks for something else.'
    : 'Direction for Opsi 2 — a bolder, faster cut with off-centre anchors, stacked/offset layers and shorter holds. It must feel like a different edit from Opsi 1 (different positions, rhythm and layer count), not the same frame with a new colour and new copy. Adapt it freely to the brief.';
  const creativeRule = [
    'Creative authority: you are the director and editor of this short. The brief and the voice-over are the source of truth; the option direction above is a starting point, not a checklist.',
    'Decide the arc, the number of layers, the transitions, the mix and the on-screen wording yourself. There is no required title card, progress bar, steps badge, recap, SFX count or overlay cadence — add a layer only when it makes that specific line land.',
    context.noCartoon
      ? 'This brief rejects cartoon/mascot styling: do NOT call add_cartoon_animation at all (no milo/luna/zap, no comic popups or speech bubbles). Characters, creatures and crowds appear as silhouettes inside painted `scene` backdrops (subject: knight, dragon, army, king, figure, horse-rider…). Keep text sparse and cinematic: a title, a few short lines that land the narration, no badges or stickers.'
      : 'The frame must never be text-only: stage at least one cartoon character with add_cartoon_animation (the character holding most of the read, pose/expression picked per beat) plus one comic popup or effect, unless the brief explicitly says "tanpa kartun" / "no cartoon". Text cards over a bare backdrop read as a template.',
    'Do not reuse a fixed structure (hook → points → recap → CTA) unless the brief itself wants it. Let the topic pick the shape: one turn, a running example, a comparison, a build-up, a punchline, a quiet beat…',
    'Vary rhythm and composition: no repeated preset sequence, no new layer every N seconds, no identical layout copied down the timeline.',
    ...(context.noCartoon ? [] : ['Choreograph the cartoon cast per beat: change its pose, expression and side/position every 2-4 seconds. A single character clip holding one pose at one x/y for the whole read is a failed composition, not a safe default.']),
  ].join(' ');
  const shotRule = hyperframesLauncher()
    ? 'Remotion + HyperFrames: build the edit in Remotion (scene backdrops, titles, captions, SFX, the voice over), and render 3-5 hero shots with render_hyperframes_shot for the moments that matter most (the opening title card, the first reveal of the main character or creature, the climax, the twist, the final image). Each shot 3-7s, painted to match the brief (its palette, setting and mood), placed at the exact second of its beat; keep Remotion titles off the seconds a shot already carries its own title. Fix every check error the tool returns.'
    : '';
  const worldRule = [
    'World and backdrop: the background must show the brief\'s own places and atmosphere. Use add_motion_graphic preset `scene` for every location/beat (setting + mood + weather + subject taken from the brief: e.g. a ruined castle under a red sky with lightning and the dragon, a foggy forest with the knight). Cut or crossfade to a new scene when the story moves, and give each one camera keyframes (push-in scale 1→1.15, x drift, or a pull-back).',
    'Do not use the library `image` gradient plates as the location of a story. Call generate_backdrop first if you want an AI-painted image for a key scene; when it fails, use `scene` instead.',
    'If the brief lists scenes with timestamps (e.g. "SCENE 1 (00:00–00:12)"), follow that structure: each scene starts at its timestamp (scaled to the real voice-over length if it differs), with its own backdrop, subject, on-screen title and transition (lightning flash → `wipe`/`zoom` with a matching accent, impact → SFX).',
  ].join(' ');
  const guardrailRule = [
    'Hard constraints (readability and sync, not style):',
    '- Keep on-screen text inside the readable zone (y 15-70) and out of the bottom caption band; two layers must never collide or cover the subject. Vary the anchor (left column, right column, upper band) yourself instead of re-centring every layer, and change the composition on a beat: a new pose/side for the character, a different column for the next card, a beat-locked transition instead of one static frame.',
    '- Put each overlay on the spoken beat it illustrates (see the beat list below); silence does not need decoration.',
    '- Timing for flicker-free text: a text layer starts on the first frame of the word it shows, never earlier; hold it at least 0.8s (24 frames at 30fps); never place two text layers (or two captions) on the same lane at the same time; a caption ends before the next one starts; do not add the same text twice. Use whole-number frames only, and check each clip against get_project_context before you finish.',
    '- Every on-screen word, point and caption must come from the brief or the voice-over script; never invent facts, numbers, quotes, brand claims or media paths.',
    '- Do not move or replace the voice-over audio clip, and do not run a layer past the end of the timeline.',
  ].join('\n');
  // Footage is optional, but invented media paths are never allowed: list what actually exists.
  const footageRule = context.footage.length
    ? `Available project footage (the ONLY media files that exist; never invent or guess a .mp4/.png path — copy one of these exact values when you need footage): ${context.footage.join(', ')}.`
    : 'This project has no footage files. Build the option from motion-graphics and cartoon tracks only: do NOT add video clips, do NOT invent .mp4/.png paths, and keep every overlay inside the target duration.';
  const durationRule = `Target duration: about ${context.targetSeconds}s. If the brief names its own duration or pacing, the brief wins over this number.`;
  // The agent writes overlays/captions itself: keep that copy in the narration's language instead of
  // letting an English prompt produce English text over an Indonesian voice over.
  const languageRule = context.voiceover?.language === 'id'
    ? 'Language: the voice-over is Bahasa Indonesia. Every on-screen word (motion graphics, cartoon speech, captions) must be natural Bahasa Indonesia too, even when this brief/prompt is written in English, and even when the brief itself is in English. Never translate the narration or replace it with English copy; only brand names and terms the script already uses stay as written.'
    : 'Language: keep every on-screen word in the same language as the voice-over script, even when the brief is written in another language.';
  // Topic lock: style context (reference notes, preset descriptions, skills) must never become copy.
  // This is what kept example wording from an earlier reference/preset out of a new brief's video.
  const topicRule = [
    'Topic lock: the ONLY subject of this video is the user brief below. Every beat from the first second to the last must stay on that topic.',
    'Active skills decide the STYLE (rhythm, layout, caption grammar, staging) and must be followed; style notes, reference notes, presets and the catalogue guide pacing/layout. None of them is CONTENT — never reuse their wording, examples or subjects as narration, captions, overlay text, cartoon speech or points.',
    'On-screen text must come from the brief or the voice-over script quoted here; if a line does not belong to the brief, do not render it.',
  ].join(' ');
  return [
    `Create ${label} for this project as a vertical edit.`,
    overlayDirection,
    creativeRule,
    worldRule,
    shotRule,
    guardrailRule,
    // Context and tool schemas come from the MCP server; reading repository source only wastes time.
    'Start with get_project_context, then build this option entirely with the MCP editing tools. Do not read or list repository source (remotion/, lib/, app/, components/) — file tools are disabled for this run. There is no tool-call budget: keep going until every layer described above exists, and retry a failing call at most once with corrected arguments.',
    footageRule,
    durationRule,
    languageRule,
    topicRule,
    ...(context.style
      ? [`Style reference (adapt it to this topic; do not copy its wording or force its beat count):\n${styleDirection(context.style)}`]
      : []),
    ...(context.voiceover
      ? [context.voiceover.segments?.length
          ? `Voice-over narration is already generated at ${context.voiceover.src} (${context.voiceover.durationSec.toFixed(1)}s total) as one line per scene, with silence between them for the picture to breathe. Line timings: ${context.voiceover.segments.map((segment, index) => `scene ${index + 1} ${segment.startSec.toFixed(1)}-${segment.endSec.toFixed(1)}s "${segment.text}"`).join('; ')}. Each scene's backdrop and title must already be on screen when its line starts; fill the silent stretches with camera moves, transitions and SFX, not text.`
          : `Voice-over narration is already generated at ${context.voiceover.src} (${context.voiceover.durationSec.toFixed(1)}s, ${context.voiceover.language}/${context.voiceover.style}). Keep that audio clip in place and time overlays/cartoons to these spoken beats: "${context.voiceover.script}"`]
      : []),
    ...(context.beats?.length
      ? [`Spoken beat timeline (seconds, from the voice-over): ${context.beats
          .map((beat) => `${beat.startSec.toFixed(1)}-${beat.endSec.toFixed(1)}s ${beat.label || beat.kind}`)
          .join('; ')}. Put each overlay on the beat it illustrates and never move the narration.`]
      : []),
    ...(context.rawAssets ? [context.rawAssets] : []),
    `User brief: ${brief}`,
  ].join('\n');
}

function isUsableTimeline(value: unknown): value is Timeline {
  const timeline = value as Timeline;
  return Boolean(timeline && Array.isArray(timeline.tracks?.video) && Array.isArray(timeline.tracks?.captions));
}

/** Compare real edit state, ignoring the timestamp that writing the timeline always changes. */
function timelineSignature(timeline: Timeline): string {
  return JSON.stringify({
    fps: timeline.fps,
    width: timeline.width,
    height: timeline.height,
    tracks: timeline.tracks,
  });
}

export async function generateOptions(
  projectId: string,
  input: {
    prompt: string;
    skills: Skill[];
    referenceNote?: string;
    useAgent?: boolean;
    /** Style preset (`auto` follows brief/skills/reference; `slow-explainer` is the long take). */
    stylePreset?: StylePreset;
    /** Voice Over settings; `enabled: false` skips narration generation entirely. */
    voiceover?: VoiceOverSettings;
    onLog?: (entry: unknown) => void;
    onStatus?: (status: AgentStatus, reason: string) => void;
  },
): Promise<OptionsState> {
  // Only the user's brief is length-limited; skills/reference/overlay guidance are server-side context.
  const brief = validateBrief(input.prompt);
  // Keep the whole brief on disk: the agent prompt inlines an excerpt for long briefs and can read
  // the rest through `get_brief`, so a detailed treatment is never rejected or silently shortened.
  await writeBriefFile(projectId, brief);
  const base = await readTimeline(projectId);
  // Real footage filenames only; footage may be none, some, or all of the project clips.
  const footage = (await listSources(projectId)).map((source) => source.path);
  const baseSignature = timelineSignature(base);
  const transcript = await readTranscript(projectId);
  const effects = skillEffects(input.skills);
  const promptLower = brief.toLowerCase();
  const suppressCaptions = /tanpa caption|no caption|without caption/.test(promptLower);

  const configs: VariantConfig[] = [
    {
      id: 'opsi-1',
      label: 'Opsi 1',
      summaryLead: 'Clean & captioned',
      silenceThreshold: effects.tightCuts ? 0.45 : 0.6,
      // 3-word chunks: the TikTok/Reels caption pace, one highlighted word at a time.
      wordsPerCaption: 3,
      captionStyle: effects.boldCaptions ? 'hormozi' : 'hormozi',
      zoom: false,
      withCaptions: effects.wantsCaptions || !suppressCaptions,
      agentTimeoutMs: DEFAULT_AGENT_TIMEOUT_MS,
      maxTurns: 0,
      pacing: 'standard',
    },
    {
      id: 'opsi-2',
      label: 'Opsi 2',
      summaryLead: 'Fast pacing & punch-ins',
      silenceThreshold: 0.35,
      wordsPerCaption: 4,
      captionStyle: 'minimal',
      zoom: true,
      withCaptions: !suppressCaptions,
      agentTimeoutMs: DEFAULT_AGENT_TIMEOUT_MS,
      maxTurns: 0,
      pacing: 'standard',
    },
  ];

  const preset = stylePresetSpec(input.stylePreset);
  const targetSeconds = targetDurationSeconds(brief, preset?.targetSeconds);
  // A style preset owns the tempo: long takes, fewer cuts, no punch-in zoom and a calm narration read.
  const resolvedConfigs: VariantConfig[] = preset
    ? configs.map((config) => ({
        ...config,
        summaryLead: preset.label,
        silenceThreshold: preset.silenceThresholdSeconds,
        wordsPerCaption: preset.wordsPerCaption,
        zoom: false,
        pacing: 'slow',
      }))
    : configs;

  const agentEnabled = input.useAgent !== false;
  // A cinematic/realistic brief (or an explicit "no cartoon") never gets the mascot cast.
  const noCartoon = briefRejectsCartoons(brief);
  const options: EditOption[] = [];
  const failures: Array<{ label: string; reason: string }> = [];
  const warnings: string[] = [];
  if (brief.length > AGENT_BRIEF_EXCERPT_CHARS) {
    warnings.push(`Brief ${brief.length.toLocaleString('id-ID')} karakter: bagian tengah tidak dimuat ke prompt CLI, teks lengkap tersimpan di ${BRIEF_FILENAME} dan tersedia lewat tool get_brief.`);
  }
  let connectedBin: string | undefined;
  let connectedCount = 0;
  /** Structured per-option progress so both generations are easy to follow in the log panel. */
  const log = (stage: string, label: string, message: string, extra: Record<string, unknown> = {}) =>
    input.onLog?.({ type: 'option-progress', stage, label, message, ...extra });

  for (const config of resolvedConfigs) {
    const optionStartedAt = Date.now();
    let voiceover: VoiceOverAsset | undefined;
    // One beat plan per option: narration, overlays and SFX all read their timing from it.
    let story: StoryPlan | undefined;
    if (input.voiceover?.enabled) {
      // The brief decides the spoken language: an Indonesian brief is always read in Bahasa Indonesia
      // (id-ID), even when a stale client still sends `language: 'en'`.
      const language = resolveVoiceOverLanguage(brief, input.voiceover.language, input.voiceover.script);
      // A script already written inside the brief (an English prompt can carry an Indonesian VO
      // script verbatim) is spoken as written instead of being re-planned in the prompt's language.
      const written = resolveVoiceOverScript(brief, input.voiceover.script);
      const budgetSeconds = voiceOverBudgetSeconds(base, brief, preset?.targetSeconds);
      // Every script path ends in the same guard: labels, prompt lines and meta sentences are removed
      // before anything is spoken, captioned or timed.
      let scriptSource: 'auto' | 'ai' | 'manual' = written.source === 'auto' ? 'auto' : 'manual';
      let scriptText = sanitizeNarrationScript(written.text, { language });
      if (written.source === 'brief' && scriptText) {
        log(
          'voiceover',
          config.label,
          `${config.label} · naskah VO dari brief dipakai apa adanya (${scriptText.split(/\s+/).filter(Boolean).length} kata, ${language === 'id' ? 'id-ID' : 'en-US'}) — tidak ditulis ulang.`,
        );
      }
      // No usable written script: the AI writes the narration from the brief's own subject. The brief
      // is context for the writer, never lines to read, and its output is filtered above and again
      // in `synthesizeVoiceOver` before TTS.
      if (!scriptText) {
        input.onStatus?.('claude_generating', `Menulis naskah Voice Over ${config.label} (${language === 'id' ? 'id-ID' : 'en-US'})…`);
        const authored = await writeNarrationScript({
          brief,
          language,
          style: input.voiceover.style,
          ...(preset ? { pace: preset.narration.pace } : {}),
          variant: config.id,
          targetSeconds: budgetSeconds,
          projectName: base.name,
        }).catch((error: unknown) => ({
          ok: false as const,
          reason: error instanceof Error ? error.message : String(error),
        }));
        if (authored.ok) {
          scriptText = authored.text;
          scriptSource = 'ai';
          log(
            'voiceover',
            config.label,
            `${config.label} · naskah ditulis AI (${authored.provider}${authored.model ? `/${authored.model}` : ''}) · ${scriptText.split(/\s+/).filter(Boolean).length} kata · ${language === 'id' ? 'id-ID' : 'en-US'}`,
          );
        } else {
          log(
            'voiceover',
            config.label,
            `${config.label} · naskah AI tidak tersedia (${authored.reason}); memakai penyusun lokal dari poin brief.`,
          );
        }
      }
      // A calm preset slows the TTS read and shortens the sentences instead of raising the pitch.
      const narratorGender = briefNarratorGender(brief);
      const settings: VoiceOverSettings = {
        ...input.voiceover,
        language,
        script: scriptText,
        ...(preset ? { pace: preset.narration.pace } : {}),
        ...(narratorGender ? { gender: narratorGender } : {}),
      };
      // A brief written scene by scene with timestamps gets each narration line at its own scene.
      const timedScenes = written.source === 'brief' && !input.voiceover.script.trim() ? extractBriefScenes(brief) : [];
      if (language !== input.voiceover.language) {
        log(
          'voiceover',
          config.label,
          `${config.label} · Bahasa Voice Over dikunci ke ${language === 'id' ? 'Indonesia (id-ID)' : 'Inggris (en-US)'} mengikuti brief; toggle ${input.voiceover.language.toUpperCase()} diabaikan.`,
        );
      }
      story = planStoryForOption(brief, settings, config.id, budgetSeconds, base.name);
      const script = story.script;
      log(
        'voiceover',
        config.label,
        `${config.label} · Voice Over ${settings.language.toUpperCase()} · ${settings.style} · target ${budgetSeconds.toFixed(1)}s · naskah ${script.split(/\s+/).filter(Boolean).length} kata`,
      );
      input.onStatus?.('claude_generating', `Menyiapkan Voice Over ${config.label} (${settings.language}/${settings.style})…`);
      if (timedScenes.length) {
        voiceover = await synthesizeSceneTimedVoiceOver(projectId, config.id, timedScenes, settings, budgetSeconds);
        log(
          'voiceover',
          config.label,
          `${config.label} · narasi per scene: ${timedScenes.length} bagian ditempatkan di timestamp brief (${voiceover.segments?.map((segment) => `${segment.startSec.toFixed(0)}s`).join(', ') || '-'})${narratorGender ? ` · narator ${narratorGender === 'male' ? 'pria' : 'wanita'}` : ''}`,
        );
      } else {
        voiceover = await synthesizeVoiceOver(projectId, config.id, script, settings, budgetSeconds, scriptSource);
      }
      // Keep the read in sync with the target: providers differ in speed (Gemini vs edge-tts), so a
      // calm auto-written script that lands >12% off the target is re-planned once against the
      // measured words/second. A manual script or a placeholder is never rewritten.
      const drift = voiceover.durationSec / budgetSeconds;
      if (preset && !voiceover.segments && !voiceover.synthetic && !settings.script.trim() && (drift > 1.12 || drift < 0.85)) {
        const refit = planStoryForOption(brief, settings, config.id, budgetSeconds / drift, base.name);
        if (refit.script !== script) {
          const retry = await synthesizeVoiceOver(projectId, config.id, refit.script, { ...settings, script: refit.script }, budgetSeconds, 'auto');
          if (!retry.synthetic && Math.abs(retry.durationSec - budgetSeconds) < Math.abs(voiceover.durationSec - budgetSeconds)) {
            log('voiceover', config.label, `${config.label} · naskah disesuaikan ${voiceover.durationSec.toFixed(1)}s → ${retry.durationSec.toFixed(1)}s (target ${budgetSeconds.toFixed(1)}s)`);
            voiceover = retry;
            story = refit;
          }
        }
      }
      if (voiceover.warning) warnings.push(`${config.label}: ${voiceover.warning}`);
      log(
        'voiceover-done',
        config.label,
        `${config.label} · audio ${voiceover.provider} · ${voiceover.durationSec.toFixed(1)}s${voiceover.synthetic ? ' · placeholder (TTS belum dikonfigurasi)' : ''} · ${voiceover.src}`,
      );
    }
    // Raw assets (SFX, sticker, background plate) are matched to this option's beats and staged in
    // the project before the timeline is built, so the local builder and the agent see the same files.
    const sceneSeconds = voiceover?.durationSec ?? targetSeconds;
    const beatTimings = story ? timeStoryBeats(story, sceneSeconds, base.fps || 30) : [];
    const rawAssets = await planRawAssets({
      projectId,
      brief,
      fps: base.fps || 30,
      durationSeconds: sceneSeconds,
      variant: config.id,
      pacing: config.pacing,
      hasFootage: base.tracks.video.length > 0,
      // Cues land on the narration's own beats instead of fixed percentages of the runtime.
      ...(beatTimings.length ? { cues: storyCues(beatTimings, sceneSeconds, config.id) } : {}),
    }).catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      warnings.push(`${config.label}: library aset mentah tidak bisa dipakai (${message}).`);
      return undefined;
    });
    if (rawAssets?.used.length) {
      const staged = [
        `${rawAssets.sfx.length} SFX`,
        ...(rawAssets.sticker ? ['1 sticker'] : []),
        ...(rawAssets.backdrop ? ['1 backdrop'] : []),
      ].join(' · ');
      log('assets', config.label, `${config.label} · aset mentah: ${staged} (${rawAssets.used.length} file dari library)`);
    }
    const local = buildLocalOption(base, transcript, config, {
      prompt: brief,
      skills: input.skills,
      referenceNote: input.referenceNote,
      voiceover,
      targetSeconds,
      ...(beatTimings.length ? { beats: beatTimings } : {}),
      ...(rawAssets ? { rawAssets } : {}),
    });
    let timeline = local.timeline;
    let summary = local.summary;
    let source: EditOption['source'] = 'local';
    // Topic → scene palette/motif, plus the opening copy used when a timeline reaches this point
    // without any text in its first frames (typically an AI Director timeline).
    const scene = planScene({ brief, ...(story?.topic ? { topic: story.topic } : {}), variant: config.id });
    const openerBeats = beatTimings.length
      ? narrationFromBeats(beatTimings)
      : voiceover
        ? scriptBeats(voiceover.script, brief)
        : undefined;
    const projectLabel = base.name.replace(/[-_]+/g, ' ').trim();
    let warning: string | undefined;
    let agentTools: string[] | undefined;
    let agentMs: number | undefined;
    let optionWarnings: string[] | undefined;

    if (agentEnabled) {
      const timeoutMs = agentTimeoutFor(config.agentTimeoutMs);
      const maxTurns = agentMaxTurnsFor(config.maxTurns);
      const stallMs = agentStallTimeoutFor(DEFAULT_AGENT_STALL_TIMEOUT_MS);
      const timeLabel = timeoutMs > 0 ? `batas ${formatAgentDuration(timeoutMs)}` : 'tanpa batas waktu';
      const turnLabel = maxTurns > 0 ? `maks ${maxTurns} turn` : 'tanpa batas turn';
      const stallLabel = stallMs > 0 ? `macet ${formatAgentDuration(stallMs)}` : 'tanpa deteksi macet';
      // Reset the working timeline so the agent starts from the ingested base.
      await writeTimeline(projectId, structuredClone(base));
      log(
        'agent-start',
        config.label,
        `${config.label} · menjalankan Claude Code · ${timeLabel} · ${turnLabel} · ${stallLabel} · MCP-only`,
        { timeoutMs, maxTurns, stallMs },
      );
      input.onStatus?.('claude_generating', `Menjalankan Claude Code CLI untuk ${config.label} (${timeLabel})…`);
      const result = await runAgentEdit({
        projectId,
        label: config.label,
        prompt: agentPrompt(config.label, briefForPrompt(brief), {
          noCartoon,
          footage,
          targetSeconds,
          voiceover,
          style: preset,
          beats: beatTimings,
          rawAssets: rawAssets ? rawAssetPromptNote(rawAssets) ?? undefined : undefined,
        }),
        skills: input.skills.map((skill) => ({ name: skill.name, rule: skill.rule, description: skill.description })),
        referenceNotes: input.referenceNote,
        noCartoon,
        timeoutMs,
        maxTurns,
        stallTimeoutMs: stallMs,
        onLog: input.onLog,
      });
      agentMs = Date.now() - optionStartedAt;
      agentTools = result.mcpTools;
      optionWarnings = result.warnings;
      for (const item of result.warnings || []) {
        if (!warnings.includes(item)) warnings.push(item);
      }
      const timedOut = /timed out/i.test(result.error || '');
      if (result.status === 'claude_connected') {
        const agentTimeline = await readTimeline(projectId).catch(() => null);
        // A footage-free option only has overlay tracks, so any real track change counts as an edit.
        const changedTimeline = isUsableTimeline(agentTimeline) && timelineSignature(agentTimeline) !== baseSignature;
        if (changedTimeline && agentTimeline) {
          timeline = voiceover
            ? attachVoiceOverToTimeline({ ...agentTimeline, projectId }, voiceover)
            : { ...agentTimeline, projectId };
          // A cinematic brief reads its narration as film subtitles, not TikTok candy pills.
          if (noCartoon) {
            timeline = { ...timeline, tracks: { ...timeline.tracks, captions: timeline.tracks.captions.map((clip) => ({ ...clip, style: 'cinematic' as const })) } };
          }
          const durationSec = timelineDurationFrames(timeline) / timeline.fps;
          summary = `AI Director · ${durationSec.toFixed(1)}s · ${timeline.tracks.video.length} clip${timeline.tracks.video.length === 1 ? '' : 's'} · ${timeline.tracks.captions.length} captions · ${timeline.tracks.motionGraphics.length} motion · ${timeline.tracks.cartoons.length} cartoon`;
          source = 'agent';
          const variety = reviewVariety(timeline);
          log(
            'variety',
            config.label,
            variety.ok
              ? `${config.label} · cek variasi lolos (${variety.stats.characters.length} karakter, ${variety.stats.poses.length} pose, ${variety.stats.motionPresets.length} preset grafis)`
              : `${config.label} · masih ada ${variety.issues.filter((issue) => issue.severity === 'fix').length} catatan variasi: ${variety.issues.filter((issue) => issue.severity === 'fix').map((issue) => issue.message).join(' | ')}`,
          );
          connectedCount += 1;
          connectedBin = result.claudeBin || connectedBin;
          input.onStatus?.('claude_connected', result.reason);
        } else {
          const reason = 'Claude Code terhubung ke MCP video-editor, tetapi tidak mengubah timeline project (tidak ada clip atau layer baru).';
          failures.push({ label: config.label, reason });
          warning = `Claude Code tidak menghasilkan edit yang valid: ${reason} Opsi ini memakai fallback lokal deterministik.`;
          input.onStatus?.('claude_disconnected', reason);
          input.onStatus?.('fallback_local', `${config.label} memakai edit lokal deterministik karena timeline tidak berubah.`);
        }
      } else {
        // Timeout is reported with the exact budget and elapsed time so it is never confused
        // with a non-fatal gateway warning such as DeepSeek `[claude-code:unrecognized_model]`.
        const failureNote = timedOut
          ? `${config.label} timeout setelah ${formatAgentDuration(agentMs)} (${timeLabel})`
          : `${config.label} gagal setelah ${formatAgentDuration(agentMs)}`;
        failures.push({ label: config.label, reason: `${failureNote}\n${result.reason}` });
        warning = `${failureNote}. ${result.reason}\n\nOpsi ini memakai fallback lokal deterministik.`;
        input.onStatus?.('claude_disconnected', result.reason);
        input.onStatus?.('fallback_local', `${config.label} memakai edit lokal deterministik karena Claude Code gagal.`);
      }
    }

    timeline = finalizeVisuals(timeline, {
      scene,
      directed: source === 'agent',
      fps: timeline.fps || base.fps || 30,
      variant: config.id,
      prompt: brief,
      // Both options share one narration, so the frame's language is the narration's language.
      ...(voiceover ? { language: voiceover.language } : {}),
      ...(openerBeats ? { narration: openerBeats } : {}),
      ...(beatTimings.length ? { beats: beatTimings } : {}),
      ...(voiceover ? { voiceEndFrame: Math.round(voiceover.durationSec * (timeline.fps || base.fps || 30)) } : {}),
      ...(openerBeats?.hook || story?.title ? { opener: openerBeats?.hook || story?.title } : {}),
      ...(projectLabel ? { subtext: projectLabel } : {}),
    });
    // Repair what would flicker on screen (overlapping captions, 3-frame text, duplicate cards).
    const guarded = stabilizeTimeline(timeline);
    timeline = guarded.timeline;
    if (guarded.fixes.length) log('guard', config.label, `${config.label} · timeline dirapikan: ${guarded.fixes.join(', ')}`);
    summary = `${summary} · scene ${scene.motif}`;
    // The cast/rhythm guards can add layers to an AI Director timeline, so the reported counts must be
    // the ones actually stored in the option.
    if (source === 'agent') {
      summary = `AI Director · ${(timelineDurationFrames(timeline) / (timeline.fps || 30)).toFixed(1)}s · ` +
        `${timeline.tracks.video.length} clip${timeline.tracks.video.length === 1 ? '' : 's'} · ` +
        `${timeline.tracks.captions.length} captions · ${timeline.tracks.motionGraphics.length} motion · ` +
        `${timeline.tracks.cartoons.length} cartoon`;
    }

    const optionMs = Date.now() - optionStartedAt;
    options.push({
      id: config.id,
      label: config.label,
      summary,
      timeline: { ...timeline, projectId },
      createdAt: new Date().toISOString(),
      source,
      skills: input.skills.map((skill) => skill.name),
      warning,
      agentMs: agentMs ?? optionMs,
      agentTools,
      warnings: optionWarnings,
      voiceover,
    });
    log(
      'option-done',
      config.label,
      `${config.label} · selesai ${formatAgentDuration(options[options.length - 1].agentMs || optionMs)} · ` +
      `${source === 'agent' ? 'AI Director' : 'fallback lokal'}` +
      `${agentTools?.length ? ` · ${agentTools.length} tool MCP` : ''}` +
      `${optionWarnings?.length ? ` · ${optionWarnings.length} warning non-fatal` : ''}`,
    );
  }

  // Restore the pre-generation working timeline; selecting an option loads it explicitly.
  await writeTimeline(projectId, structuredClone(base));

  let agentStatus: AgentStatus;
  let agentReason: string;
  if (!agentEnabled) {
    agentStatus = 'idle';
    agentReason = 'AI Director dimatikan; opsi dibuat dengan edit lokal deterministik.';
  } else if (failures.length === 0 && connectedCount > 0) {
    agentStatus = 'claude_connected';
    agentReason = `Claude Code CLI berhasil dieksekusi${connectedBin ? ` (${connectedBin})` : ''} untuk ${connectedCount} opsi. Semua opsi dihasilkan oleh AI Director.`;
  } else {
    agentStatus = 'fallback_local';
    const labelsByReason = new Map<string, string[]>();
    for (const failure of failures) {
      labelsByReason.set(failure.reason, [...(labelsByReason.get(failure.reason) || []), failure.label]);
    }
    const detail = labelsByReason.size
      ? [...labelsByReason].map(([reason, labels]) => `${labels.join(', ')}: ${reason}`).join('\n\n')
      : 'Claude Code tidak menghasilkan output yang bisa dipakai.';
    agentReason = `Claude Code tidak terhubung. ${detail}\n\nOpsi yang gagal memakai fallback lokal deterministik.`;
  }
  // Non-fatal gateway warnings (e.g. DeepSeek `unrecognized_model`) are surfaced, never treated as failure.
  const warningNote = warnings.length
    ? `\n\nWarning non-fatal diabaikan: ${warnings[0]}${warnings.length > 1 ? ` (+${warnings.length - 1} lainnya)` : ''}.`
    : '';
  const syntheticVoices = options.filter((option) => option.voiceover?.synthetic);
  const placeholderNote = syntheticVoices.length
    ? `\n\nVoice Over placeholder di ${syntheticVoices.map((option) => option.label).join(', ')}: set GEMINI_API_KEY (VO_PROVIDER=gemini), OPENAI_API_KEY, ELEVENLABS_API_KEY, TTS_API_URL, atau install edge-tts (EDGE_TTS_BIN) untuk narasi suara asli.`
    : '';
  const timing = options
    .map((option) => `${option.label}: ${option.source === 'agent' ? 'AI Director' : 'lokal'} ${formatAgentDuration(option.agentMs || 0)}${option.agentTools?.length ? ` · ${option.agentTools.length} tool MCP` : ''}`)
    .join('; ');
  agentReason = `${agentReason}${warningNote}${placeholderNote}\n\nDurasi per opsi — ${timing}.`.slice(0, 4000);
  input.onStatus?.(agentStatus, agentReason);

  const state: OptionsState = {
    options,
    activeOptionId: null,
    prompt: brief,
    generatedAt: new Date().toISOString(),
    agentStatus,
    agentReason,
  };
  await saveOptions(projectId, state);
  return state;
}

/**
 * One generation per project at a time. `POST /options` starts the run and answers immediately, so a
 * second request must join the running one instead of starting another Claude run on the same
 * timeline. Kept on `globalThis` so a dev reload does not forget an in-flight run.
 */
const activeOptionsRuns: Map<string, Promise<OptionsState>> = ((
  globalThis as typeof globalThis & { __optionsRuns?: Map<string, Promise<OptionsState>> }
).__optionsRuns ??= new Map());

export function isOptionsRunActive(projectId: string): boolean {
  return activeOptionsRuns.has(projectId);
}

/** Start (or join) the background generation for a project. */
export function startOptionsRun(
  projectId: string,
  input: Parameters<typeof generateOptions>[1],
): Promise<OptionsState> {
  const existing = activeOptionsRuns.get(projectId);
  if (existing) return existing;
  const run = generateOptions(projectId, input).finally(() => {
    activeOptionsRuns.delete(projectId);
  });
  activeOptionsRuns.set(projectId, run);
  return run;
}
