import { NextRequest } from 'next/server';
import { projectDir } from '@/lib/projects';
import { readReference } from '@/lib/reference';
import { readSkills } from '@/lib/skills';
import {
  isOptionsRunActive,
  readOptions,
  saveOptions,
  startOptionsRun,
  updateOptionTimeline,
  BriefValidationError,
  MAX_BRIEF_CHARS,
  validateBrief,
  type OptionsState,
} from '@/lib/options';
import { normalizeVoiceOverSettings } from '@/lib/voiceover';
import { normalizeStylePreset } from '@/lib/style-presets';
import { publish } from '@/lib/events';
import { appendAgentLog, resetAgentLog } from '@/lib/agent-log';

export const runtime = 'nodejs';
export const maxDuration = 900;

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    projectDir(id);
    return Response.json(await readOptions(id));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}

const busyReason = 'AI Director untuk project ini masih berjalan. Tunggu sampai selesai sebelum memulai generation baru.';

function pendingState(current: OptionsState, brief: string, reason: string): OptionsState {
  return { ...current, prompt: brief, agentStatus: 'claude_generating', agentReason: reason };
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    projectDir(id);
  } catch {
    return Response.json({ error: 'Invalid project id.' }, { status: 400 });
  }
  let body: { prompt?: unknown; skillIds?: unknown; useAgent?: unknown; voiceover?: unknown; stylePreset?: unknown; direction?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  const skillIds = Array.isArray(body.skillIds) ? body.skillIds.map(String) : null;
  // Only the user's brief is validated here; skills, reference notes and overlay guidance are server context.
  let brief: string;
  try {
    brief = validateBrief(body.prompt);
  } catch (error) {
    if (!(error instanceof BriefValidationError)) throw error;
    return Response.json(
      { error: error.message, field: 'prompt', maxChars: error.maxChars, promptLength: error.promptLength },
      { status: 400 },
    );
  }

  // A run already in progress owns the project timeline: never start a second Claude run on it.
  if (isOptionsRunActive(id)) {
    return Response.json(
      { ok: true, started: true, agentStatus: 'claude_generating', agentReason: busyReason },
      { status: 202 },
    );
  }

  // Voice Over is enabled by default; the UI toggle and API payload share one normalizer.
  const voiceover = normalizeVoiceOverSettings(body.voiceover);
  // Unknown presets fall back to `auto`, so an older client keeps working.
  const stylePreset = normalizeStylePreset(body.stylePreset);

  const allSkills = await readSkills();
  // An explicit empty array means "no skills"; omitting skillIds applies every stored skill.
  const skills = skillIds ? allSkills.filter((skill) => skillIds.includes(skill.id)) : allSkills;
  const reference = await readReference(id);
  const referenceStyle = reference
    ? `${reference.cutPacing}; ${reference.hookStyle}; ${reference.captionStyle}`
    : undefined;
  // Free-form editing direction from the editor ("custom", no numbered style): it is mandatory, so it leads the note.
  const direction = typeof body.direction === 'string' ? body.direction.trim().slice(0, 1500) : '';
  const referenceNote = [direction ? `ARAHAN EDITOR (wajib diikuti, ini gaya edit custom dari editor): ${direction}` : '', referenceStyle].filter(Boolean).join(' | ') || undefined;

  const agentEnabled = body.useAgent !== false;
  const startReason = agentEnabled
    ? 'AI Director berjalan di latar belakang (Claude Code CLI + MCP video-editor). Progres tampil di stream log; halaman boleh di-reload.'
    : 'AI Director dimatikan; opsi dibuat dengan edit lokal deterministik.';

  // Saving the running state first means a reload (or any other client) sees the generation in flight.
  const current = await readOptions(id).catch(() => null);
  const base: OptionsState = current || {
    options: [],
    activeOptionId: null,
    prompt: brief,
    generatedAt: null,
    agentStatus: 'claude_generating',
    agentReason: startReason,
  };
  await saveOptions(id, pendingState(base, brief, startReason)).catch(() => {});

  resetAgentLog(id);
  const emit = (type: string, data: unknown) => {
    if (type !== 'timeline-updated') appendAgentLog(id, type, data);
    publish(id, type, data);
  };
  emit('generation-progress', { stage: 'started', message: 'Mulai membuat 2 versi video' });
  emit('agent-status', { status: agentEnabled ? 'claude_generating' : 'idle', reason: startReason });

  // The generation takes minutes (two Claude runs + voice over). It runs detached from this request,
  // so no proxy/client read timeout can abort it halfway; progress and results come over SSE + GET.
  const run = startOptionsRun(id, {
    prompt: brief,
    skills,
    referenceNote,
    useAgent: agentEnabled,
    stylePreset,
    voiceover,
    onLog: (entry) => emit('agent-log', entry),
    onStatus: (status, reason) => emit('agent-status', { status, reason }),
  });

  void run
    .then((state) => {
      emit('generation-progress', {
        stage: 'complete',
        message: state.agentStatus === 'claude_connected'
          ? '2 versi siap · disutradarai Claude'
          : state.agentStatus === 'fallback_local'
            ? '2 versi siap · Claude tidak tersedia, disusun otomatis'
            : '2 versi siap',
        agentStatus: state.agentStatus,
        agentReason: state.agentReason,
      });
    })
    .catch(async (error) => {
      const message = error instanceof Error ? error.message : String(error);
      const saved = pendingState(base, brief, message);
      await saveOptions(id, { ...saved, agentStatus: 'claude_disconnected' }).catch(() => {});
      emit('agent-status', { status: 'claude_disconnected', reason: message });
      emit('generation-progress', {
        stage: 'error',
        message,
        agentStatus: 'claude_disconnected',
        agentReason: message,
      });
    });

  return Response.json(
    { ok: true, started: true, agentStatus: agentEnabled ? 'claude_generating' : 'idle', agentReason: startReason, options: base.options },
    { status: 202 },
  );
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let body: { optionId?: unknown; timeline?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  const optionId = typeof body.optionId === 'string' ? body.optionId : '';
  const timeline = body.timeline as { projectId?: string; tracks?: { video?: unknown[] } } | undefined;
  if (!optionId) return Response.json({ error: 'optionId is required.' }, { status: 400 });
  if (!timeline || timeline.projectId !== id || !Array.isArray(timeline.tracks?.video)) {
    return Response.json({ error: 'Valid timeline payload is required.' }, { status: 400 });
  }
  try {
    const state = await updateOptionTimeline(id, optionId, timeline as any);
    return Response.json({ ok: true, ...state });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 404 });
  }
}
