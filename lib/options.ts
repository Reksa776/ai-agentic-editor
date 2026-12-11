import { randomUUID } from 'node:crypto';
import { normalizeTimeline, timelineDurationFrames, type AudioClip, type CaptionClip, type Timeline, type Transcript, type TranscriptWord, type VideoClip } from '../types/timeline';
import { listSources, readProjectJson, readTimeline, readTranscript, writeProjectJson, writeTimeline } from './projects';
import { runAgentEdit, formatAgentDuration, DEFAULT_AGENT_TIMEOUT_MS, type AgentStatus } from './agent';
import { buildLocalOverlays, OVERLAY_AGENT_GUIDE } from './overlays';
import { planRawAssets, rawAssetPromptNote, type RawAssetPlan } from './assets';
import { skillEffects, type Skill } from './skills';
import { stylePresetSpec, type StylePreset, type StylePresetSpec } from './style-presets';
import {
  attachVoiceOverToTimeline,
  captionClipsForScript,
  planVoiceOverScript,
  resolveVoiceOverLanguage,
  scriptBeats,
  synthesizeVoiceOver,
  voiceOverAudioClip,
  type VoiceOverAsset,
  type VoiceOverSettings,
} from './voiceover';

/**
 * Budget for the user's editing brief only. Skills, reference notes and overlay/MCP guidance are
 * resolved on the server and never count toward this limit.
 */
export const MAX_BRIEF_CHARS = 12000;

/**
 * Per-option agent limits. By default an option runs until Claude Code finishes: no watchdog and no
 * turn cap, so a rich multi-layer edit is never cut in half. `AGENT_OPTION_TIMEOUT_MS` (milliseconds)
 * and `AGENT_MAX_TURNS` put a hard cap back; `0` / `off` disables either one.
 */
const MIN_AGENT_TIMEOUT_MS = 20 * 1000;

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

/** Normalise the brief and enforce the length budget, reporting the real length when rejected. */
export function validateBrief(value: unknown): string {
  const brief = typeof value === 'string' ? value.trim() : '';
  if (!brief) throw new BriefValidationError('prompt is required.', 0);
  if (brief.length > MAX_BRIEF_CHARS) {
    throw new BriefValidationError(
      `prompt must be ${MAX_BRIEF_CHARS} characters or fewer (received ${brief.length} characters).`,
      brief.length,
    );
  }
  return brief;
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
  const minutes = /(\d+(?:[.,]\d+)?)\s*(?:menit|minutes?|mins?)\b/.exec(text);
  if (minutes) {
    const value = Number(minutes[1].replace(',', '.'));
    if (Number.isFinite(value) && value > 0) return boundSeconds(value * 60);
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

export function buildLocalOption(
  base: Timeline,
  transcript: Transcript,
  config: VariantConfig,
  context: { prompt?: string; skills?: Skill[]; referenceNote?: string; voiceover?: VoiceOverAsset; targetSeconds?: number; rawAssets?: RawAssetPlan } = {},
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
    ...(voiceover ? { narration: scriptBeats(voiceover.script, context.prompt || '') } : {}),
    ...(context.rawAssets
      ? {
          rawAssets: {
            ...(context.rawAssets.backdrop ? { image: context.rawAssets.backdrop.src } : {}),
            ...(context.rawAssets.sticker ? { sticker: context.rawAssets.sticker.src } : {}),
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

function agentPrompt(label: string, brief: string, context: { footage: string[]; targetSeconds: number; voiceover?: VoiceOverAsset; style?: StylePresetSpec | null; rawAssets?: string }) {
  const overlayDirection = label === 'Opsi 1'
    ? [
        'Overlay direction for Opsi 1 (informative, structured, still lively):',
        '- Opening: a title or hook card in the first 2 seconds with a subtitle chip, then a second highlight marker on the first key point.',
        '- Middle: alternate a callout badge and a highlight/kinetic emphasis every 1.5-3 seconds, each at a different position (top, upper third, lower third) so the frame keeps changing.',
        '- Use the `steps` preset for the numbered points (poin 1/2/3) with text "label | label | label"; it lands one badge per beat.',
        '- A slim progress bar at the very top of the frame (y 5-10) that never enters the bottom caption band.',
        '- One friendly cartoon character (milo/luna) with a clear pose change and a short speech bubble; add an effect clip only when it fits the beat.',
        '- Vertical safe zone: keep every text layer between y 14 and y 72. Below y 74 is the TikTok/IG action bar, right icon column and caption band.',
        '- Captions are 3-5 words per chunk with the spoken word highlighted; time each overlay to the caption chunk/beat it names.',
        '- Give clips different entrances with keyframes (pop, slide, rise) and different durations instead of one repeated look. Keep text 2-6 words.',
      ].join('\n')
    : [
        'Overlay direction for Opsi 2 (punchy, kinetic, high energy):',
        '- Opening: an oversized hook/kinetic text block that lands in the first second, plus a callout badge on the next beat.',
        '- Middle: a wipe or zoom transition on a strong beat, a second kinetic emphasis with a different accent colour, and a numbered `steps` badge (poin 1/2/3) on its own beat.',
        '- A slim progress bar at the very top (y 5-10), clear of the bottom caption band.',
        '- Keep every text layer inside the vertical safe zone (y 14-72); y > 74 is covered by the TikTok/IG UI and captions.',
        '- One high-energy cartoon (zap) with a bold pose plus a comic popup and/or effect clip on a different beat.',
        '- Vary position, duration, rotation and keyframe entrances per clip; never stack two overlays in the same spot at the same time. Keep it clearly different from Opsi 1.',
      ].join('\n');
  // Footage is optional, but invented media paths are never allowed: list what actually exists.
  const footageRule = context.footage.length
    ? `Available project footage (the ONLY media files that exist; never invent or guess a .mp4/.png path — copy one of these exact values when you need footage): ${context.footage.join(', ')}.`
    : 'This project has no footage files. Build the option from motion-graphics and cartoon tracks only: do NOT add video clips, do NOT invent .mp4/.png paths, and keep every overlay inside the target duration.';
  const durationRule = `Target duration: about ${context.targetSeconds}s. If the brief names its own duration, follow the brief exactly.`;
  // The agent writes overlays/captions itself: keep that copy in the narration's language instead of
  // letting an English prompt produce English text over an Indonesian voice over.
  const languageRule = context.voiceover?.language === 'id'
    ? 'Language: every on-screen word (motion graphics, cartoon speech, captions) must be natural Bahasa Indonesia, matching the voice-over script. Never English copy, except brand names or terms the brief itself uses.'
    : 'Language: keep every on-screen word in the same language as the voice-over script.';
  return [
    label === 'Opsi 1'
      ? 'Create Option 1 (Opsi 1): a clean, polished vertical edit. Remove silences longer than 0.6s, keep one continuous main video track, generate hormozi captions from the transcript, and preserve story clarity.'
      : 'Create Option 2 (Opsi 2): a more energetic, fast-paced vertical edit. Remove silences longer than 0.35s, generate minimal captions, and punch in with a subtle zoom on strong beats. Keep it clearly different from Option 1.',
    overlayDirection,
    // Context and tool schemas come from the MCP server; reading repository source only wastes time.
    'Start with get_project_context, then build this option entirely with the MCP editing tools. Do not read or list repository source (remotion/, lib/, app/, components/) — file tools are disabled for this run. There is no tool-call budget: keep going until every layer described above exists, and retry a failing call at most once with corrected arguments.',
    footageRule,
    durationRule,
    languageRule,
    ...(context.style ? [styleDirection(context.style)] : []),
    ...(context.voiceover
      ? [`Voice-over narration is already generated at ${context.voiceover.src} (${context.voiceover.durationSec.toFixed(1)}s, ${context.voiceover.language}/${context.voiceover.style}). Keep that audio clip in place and time overlays/cartoons to these spoken beats: "${context.voiceover.script}"`]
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
  const options: EditOption[] = [];
  const failures: Array<{ label: string; reason: string }> = [];
  const warnings: string[] = [];
  let connectedBin: string | undefined;
  let connectedCount = 0;
  /** Structured per-option progress so both generations are easy to follow in the log panel. */
  const log = (stage: string, label: string, message: string, extra: Record<string, unknown> = {}) =>
    input.onLog?.({ type: 'option-progress', stage, label, message, ...extra });

  for (const config of resolvedConfigs) {
    const optionStartedAt = Date.now();
    let voiceover: VoiceOverAsset | undefined;
    if (input.voiceover?.enabled) {
      // The brief decides the spoken language: an Indonesian brief is always read in Bahasa Indonesia
      // (id-ID), even when a stale client still sends `language: 'en'`.
      const language = resolveVoiceOverLanguage(brief, input.voiceover.language, input.voiceover.script);
      // A calm preset slows the TTS read and shortens the sentences instead of raising the pitch.
      const settings: VoiceOverSettings = {
        ...input.voiceover,
        language,
        ...(preset ? { pace: preset.narration.pace } : {}),
      };
      if (language !== input.voiceover.language) {
        log(
          'voiceover',
          config.label,
          `${config.label} · Bahasa Voice Over dikunci ke ${language === 'id' ? 'Indonesia (id-ID)' : 'Inggris (en-US)'} mengikuti brief; toggle ${input.voiceover.language.toUpperCase()} diabaikan.`,
        );
      }
      const budgetSeconds = voiceOverBudgetSeconds(base, brief, preset?.targetSeconds);
      const script = planVoiceOverScript(brief, settings, config.id, budgetSeconds, base.name);
      log(
        'voiceover',
        config.label,
        `${config.label} · Voice Over ${settings.language.toUpperCase()} · ${settings.style} · target ${budgetSeconds.toFixed(1)}s · naskah ${script.split(/\s+/).filter(Boolean).length} kata`,
      );
      input.onStatus?.('claude_generating', `Menyiapkan Voice Over ${config.label} (${settings.language}/${settings.style})…`);
      voiceover = await synthesizeVoiceOver(projectId, config.id, script, settings, budgetSeconds);
      // Keep the read in sync with the target: providers differ in speed (Gemini vs edge-tts), so a
      // calm auto-written script that lands >12% off the target is re-planned once against the
      // measured words/second. A manual script or a placeholder is never rewritten.
      const drift = voiceover.durationSec / budgetSeconds;
      if (preset && !voiceover.synthetic && !settings.script.trim() && (drift > 1.12 || drift < 0.85)) {
        const refit = planVoiceOverScript(brief, settings, config.id, budgetSeconds / drift, base.name);
        if (refit !== script) {
          const retry = await synthesizeVoiceOver(projectId, config.id, refit, settings, budgetSeconds);
          if (!retry.synthetic && Math.abs(retry.durationSec - budgetSeconds) < Math.abs(voiceover.durationSec - budgetSeconds)) {
            log('voiceover', config.label, `${config.label} · naskah disesuaikan ${voiceover.durationSec.toFixed(1)}s → ${retry.durationSec.toFixed(1)}s (target ${budgetSeconds.toFixed(1)}s)`);
            voiceover = retry;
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
    const rawAssets = await planRawAssets({
      projectId,
      brief,
      fps: base.fps || 30,
      durationSeconds: voiceover?.durationSec ?? targetSeconds,
      variant: config.id,
      pacing: config.pacing,
      hasFootage: base.tracks.video.length > 0,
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
      ...(rawAssets ? { rawAssets } : {}),
    });
    let timeline = local.timeline;
    let summary = local.summary;
    let source: EditOption['source'] = 'local';
    let warning: string | undefined;
    let agentTools: string[] | undefined;
    let agentMs: number | undefined;
    let optionWarnings: string[] | undefined;

    if (agentEnabled) {
      const timeoutMs = agentTimeoutFor(config.agentTimeoutMs);
      const maxTurns = agentMaxTurnsFor(config.maxTurns);
      const timeLabel = timeoutMs > 0 ? `batas ${formatAgentDuration(timeoutMs)}` : 'tanpa batas waktu';
      const turnLabel = maxTurns > 0 ? `maks ${maxTurns} turn` : 'tanpa batas turn';
      // Reset the working timeline so the agent starts from the ingested base.
      await writeTimeline(projectId, structuredClone(base));
      log(
        'agent-start',
        config.label,
        `${config.label} · menjalankan Claude Code · ${timeLabel} · ${turnLabel} · MCP-only`,
        { timeoutMs, maxTurns },
      );
      input.onStatus?.('claude_generating', `Menjalankan Claude Code CLI untuk ${config.label} (${timeLabel})…`);
      const result = await runAgentEdit({
        projectId,
        label: config.label,
        prompt: agentPrompt(config.label, brief, {
          footage,
          targetSeconds,
          voiceover,
          style: preset,
          rawAssets: rawAssets ? rawAssetPromptNote(rawAssets) ?? undefined : undefined,
        }),
        skills: input.skills.map((skill) => ({ name: skill.name, rule: skill.rule, description: skill.description })),
        referenceNotes: input.referenceNote,
        timeoutMs,
        maxTurns,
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
          const durationSec = timelineDurationFrames(timeline) / timeline.fps;
          summary = `AI Director · ${durationSec.toFixed(1)}s · ${timeline.tracks.video.length} clip${timeline.tracks.video.length === 1 ? '' : 's'} · ${timeline.tracks.captions.length} captions · ${timeline.tracks.motionGraphics.length} motion · ${timeline.tracks.cartoons.length} cartoon`;
          source = 'agent';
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
