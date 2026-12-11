import { NextRequest } from 'next/server';
import { projectDir } from '@/lib/projects';
import { readReference } from '@/lib/reference';
import { readSkills } from '@/lib/skills';
import { generateOptions, readOptions, updateOptionTimeline, BriefValidationError, MAX_BRIEF_CHARS, validateBrief } from '@/lib/options';
import { normalizeVoiceOverSettings } from '@/lib/voiceover';
import { normalizeStylePreset } from '@/lib/style-presets';
import { publish } from '@/lib/events';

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

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    projectDir(id);
  } catch {
    return Response.json({ error: 'Invalid project id.' }, { status: 400 });
  }
  let body: { prompt?: unknown; skillIds?: unknown; useAgent?: unknown; voiceover?: unknown; stylePreset?: unknown };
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

  // Voice Over is enabled by default; the UI toggle and API payload share one normalizer.
  const voiceover = normalizeVoiceOverSettings(body.voiceover);
  // Unknown presets fall back to `auto`, so an older client keeps working.
  const stylePreset = normalizeStylePreset(body.stylePreset);

  const allSkills = await readSkills();
  // An explicit empty array means "no skills"; omitting skillIds applies every stored skill.
  const skills = skillIds ? allSkills.filter((skill) => skillIds.includes(skill.id)) : allSkills;
  const reference = await readReference(id);
  const referenceNote = reference
    ? `${reference.cutPacing}; ${reference.hookStyle}; ${reference.captionStyle}`
    : undefined;

  publish(id, 'generation-progress', { stage: 'started', message: 'Generating 2 editing options' });
  publish(id, 'agent-status', {
    status: body.useAgent !== false ? 'claude_generating' : 'idle',
    reason: body.useAgent !== false ? 'Menyiapkan Claude Code CLI + MCP video-editor…' : 'AI Director dimatikan.',
  });
  try {
    const state = await generateOptions(id, {
      prompt: brief,
      skills,
      referenceNote,
      useAgent: body.useAgent !== false,
      stylePreset,
      voiceover,
      onLog: (entry) => publish(id, 'agent-log', entry),
      onStatus: (status, reason) => publish(id, 'agent-status', { status, reason }),
    });
    publish(id, 'generation-progress', {
      stage: 'complete',
      message: state.agentStatus === 'claude_connected'
        ? '2 options ready · Claude Code connected'
        : state.agentStatus === 'fallback_local'
          ? '2 options ready · local fallback (Claude Code unavailable)'
          : '2 options ready',
      agentStatus: state.agentStatus,
      agentReason: state.agentReason,
    });
    return Response.json({ ok: true, ...state });
  } catch (error) {
    // A brief-validation failure is an input problem: report 400 without touching the agent status.
    if (error instanceof BriefValidationError) {
      return Response.json(
        { error: error.message, field: 'prompt', maxChars: error.maxChars, promptLength: error.promptLength },
        { status: 400 },
      );
    }
    const message = error instanceof Error ? error.message : String(error);
    publish(id, 'agent-status', { status: 'claude_disconnected', reason: message });
    publish(id, 'generation-progress', { stage: 'error', message, agentStatus: 'claude_disconnected', agentReason: message });
    return Response.json({ error: message, agentStatus: 'claude_disconnected', agentReason: message }, { status: 500 });
  }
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
