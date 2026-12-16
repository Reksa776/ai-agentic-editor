import type { Timeline, TimelineTrackName } from '@/types/timeline';

export type ProjectSummary = { id: string; name: string; updatedAt?: string; clipCount: number };
export type SourceFile = { name: string; path: string; size: number; modifiedAt: string; ingested: boolean };
export type ReferenceNotes = {
  filename: string;
  path: string;
  previewUrl: string;
  thumbUrl?: string;
  durationSec: number;
  width: number;
  height: number;
  hasAudio?: boolean;
  orientation: string;
  estimatedCuts: number;
  cutPacing: string;
  hookStyle: string;
  captionStyle: string;
  warnings: string[];
  analyzedAt: string;
};
export type Skill = { id: string; name: string; description: string; rule: string; createdAt: string; builtin?: boolean; source?: 'builtin' | 'custom' | 'file' };
export type VideoStyleAnalysis = {
  referencePath: string;
  filename: string;
  durationSec: number;
  orientation: string;
  hasAudio?: boolean;
  pacing: { label: string; cutsPerMinute: number; note: string };
  beatSeconds: number;
  transition?: string;
  motionGraphics: string[];
  cartoonStyle: string;
  narrationTone: string;
  layoutCues: string[];
  typography?: string;
  palette: string[];
  antiMonotony: string[];
  summary: string;
  source: 'claude' | 'openai' | 'heuristic';
  framesRead?: number;
  frames: string[];
  frameUrls: string[];
  contactSheet?: string;
  contactSheetUrl?: string;
  agent?: { bin: string; model?: string; durationMs: number; framesRead: number; toolCalls: number };
  warnings: string[];
  analyzedAt: string;
};
export type SkillRunSnapshot = {
  status: 'idle' | 'running' | 'done' | 'error';
  running: boolean;
  message?: string;
  analysis?: VideoStyleAnalysis;
  skill?: Skill;
  reference?: ReferenceNotes;
  skillFile?: string;
  error?: string;
};
export type VoiceOverSettings = {
  enabled: boolean;
  language: 'id' | 'en';
  style: 'hangat' | 'energik' | 'formal';
  script: string;
  /** Set by a style preset: `calm` = slower read, shorter sentences. */
  pace?: 'auto' | 'calm';
};
export type VoiceOverInfo = {
  src: string;
  provider: string;
  language: string;
  style: string;
  voice: string;
  script: string;
  durationSec: number;
  /** `auto` = penyusun lokal, `ai` = naskah ditulis AI dari brief, `manual` = naskah tulisan user. */
  scriptSource?: 'auto' | 'ai' | 'manual';
  synthetic: boolean;
  warning?: string;
};
export type EditOption = {
  id: string;
  label: string;
  summary: string;
  timeline: Timeline;
  createdAt: string;
  source: 'agent' | 'local';
  skills: string[];
  warning?: string;
  agentMs?: number;
  agentTools?: string[];
  warnings?: string[];
  voiceover?: VoiceOverInfo;
};
export type OptionsState = {
  options: EditOption[];
  activeOptionId: string | null;
  prompt?: string;
  generatedAt: string | null;
  agentStatus?: AgentStatus;
  agentReason?: string;
};
export type AgentStatus =
  | 'idle'
  | 'claude_generating'
  | 'claude_connected'
  | 'claude_disconnected'
  | 'fallback_local';
export type AgentAvailability = { available: boolean; status: AgentStatus; reason: string; claudeBin?: string };
export type ChatMessage = { id: string; role: 'user' | 'assistant'; text: string; at: string };
export type ClipSelection = { track: TimelineTrackName; id: string };

export function timelineDurationFrames(timeline: Timeline): number {
  const lengths = (['video', 'broll', 'captions', 'audio', 'motionGraphics', 'cartoons'] as const).flatMap((track) =>
    timeline.tracks[track].map((clip) => clip.startFrame + clip.durationInFrames),
  );
  return Math.max(1, ...lengths);
}

export function formatSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** exponent).toFixed(exponent === 0 ? 0 : 1)} ${units[exponent]}`;
}
