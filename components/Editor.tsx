'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '@/lib/client';
import { normalizeTimeline, type Timeline } from '@/types/timeline';
import HeaderBar from './editor/HeaderBar';
import ReferencePanel from './editor/ReferencePanel';
import SourcesPanel from './editor/SourcesPanel';
import AssetUploadPanel from './editor/AssetUploadPanel';
import Icon from './editor/Icon';

import EditorBrainEdit from './editor/EditorBrainEdit';
import PromptPanel from './editor/PromptPanel';
import OptionsPanel from './editor/OptionsPanel';
import TimelinePanel from './editor/TimelinePanel';
import ClaudeLog, { type RawLogEvent } from './editor/ClaudeLog';
import type {
  AgentAvailability, AgentStatus, ClipSelection, EditOption, OptionsState, ProjectSummary, ReferenceNotes, Skill, SkillRunSnapshot, SourceFile, VideoStyleAnalysis, VoiceOverSettings,
} from './editor/types';
import type { StylePreset } from '@/lib/style-presets';

function StepTitle({ n, title, hint }: { n: number; title: string; hint: string }) {
  return (
    <div className="mb-6 text-center">
      <span className="mx-auto mb-3 grid h-10 w-10 place-items-center rounded-full bg-blue-600 text-base font-semibold text-white">{n}</span>
      <h2 className="text-3xl font-semibold tracking-tight">{title}</h2>
      <p className="muted mx-auto mt-2 max-w-xl text-base">{hint}</p>
    </div>
  );
}

const emptyTimeline = (id: string): Timeline => ({
  projectId: id,
  name: id,
  fps: 30,
  width: 1080,
  height: 1920,
  paths: { linuxRoot: '', clientRoot: '' },
  tracks: { video: [], broll: [], captions: [], audio: [], motionGraphics: [], cartoons: [] },
});

/**
 * Option timelines come back from disk, the agent, or the local builder. Normalize them before they
 * reach the panel so a legacy/partial timeline can never blank out the whole results section.
 */
function withTimelines(options: EditOption[] | undefined | null, projectId: string): EditOption[] {
  return (options || []).map((option) => ({ ...option, timeline: normalizeTimeline(option.timeline, projectId) }));
}

const GENERATION_POLL_MS = 3_000;
/** How long the UI waits for a background generation before giving up on polling (the run continues). */
const GENERATION_WAIT_MS = 30 * 60 * 1000;

/**
 * `POST /options` answers 202 straight away and generation continues server-side, so the client waits
 * on the saved state instead of holding an HTTP request open (which a reverse proxy would cut at 60s).
 */
async function waitForSavedOptions(projectId: string, onProgress: (message: string) => void): Promise<OptionsState | null> {
  const waitStartedAt = Date.now();
  let attempts = 0;
  while (Date.now() - waitStartedAt < GENERATION_WAIT_MS) {
    await new Promise((resolve) => setTimeout(resolve, attempts === 0 ? 1_500 : GENERATION_POLL_MS));
    attempts += 1;
    const saved = await api<OptionsState>(`/api/projects/${projectId}/options`).catch(() => null);
    if (!saved) continue;
    if (saved.agentStatus !== 'claude_generating') return saved;
    if (attempts % 5 === 0) {
      const elapsed = Math.round((Date.now() - waitStartedAt) / 1000);
      onProgress(`Masih berjalan (${elapsed} detik)…`);
    }
  }
  return null;
}

export default function Editor({ user, initialProjectId = '' }: { user: { email: string; name?: string }; initialProjectId?: string }) {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const [projectId, setProjectId] = useState('');
  const [timeline, setTimeline] = useState<Timeline | null>(null);
  const [sources, setSources] = useState<SourceFile[]>([]);
  const [reference, setReference] = useState<ReferenceNotes | null>(null);
  const [optionsState, setOptionsState] = useState<OptionsState>({ options: [], activeOptionId: null, generatedAt: null });
  const [skills, setSkills] = useState<Skill[]>([]);
  const [activeSkillIds, setActiveSkillIds] = useState<string[]>([]);
  const [selectedSource, setSelectedSource] = useState<string | null>(null);
  const [useAgent, setUseAgent] = useState(true);
  const [editMode, setEditMode] = useState<'custom' | 'numbered'>('custom');
  const [direction, setDirection] = useState('');
  const [voiceover, setVoiceover] = useState<VoiceOverSettings>({ enabled: true, language: 'id', style: 'hangat', script: '' });
  const [stylePreset, setStylePreset] = useState<StylePreset>('auto');
  const [status, setStatus] = useState('Memuat…');
  const [ingestStatus, setIngestStatus] = useState('');
  const [generationStatus, setGenerationStatus] = useState('');
  const [agentStatus, setAgentStatus] = useState<AgentStatus>('idle');
  const [agentReason, setAgentReason] = useState('');
  const [logEvents, setLogEvents] = useState<RawLogEvent[]>([]);
  const [exportStatus, setExportStatus] = useState('');
  const [busyReference, setBusyReference] = useState(false);
  const [busyReferenceSkill, setBusyReferenceSkill] = useState(false);
  const [referenceSkillStatus, setReferenceSkillStatus] = useState('');
  const [referenceSkillError, setReferenceSkillError] = useState('');
  const [referenceAnalysis, setReferenceAnalysis] = useState<VideoStyleAnalysis | null>(null);
  const [busySources, setBusySources] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [frame, setFrame] = useState(0);
  const [selectedClip, setSelectedClip] = useState<ClipSelection | null>(null);
  const [renderProgress, setRenderProgress] = useState<{ percent: number; status: string; optionId?: string } | null>(null);
  const [downloadUrls, setDownloadUrls] = useState<Record<string, string>>({});
  const projectRef = useRef('');
  projectRef.current = projectId;

  const refreshProjects = useCallback(async () => {
    const data = await api<{ projects: ProjectSummary[] }>('/api/projects');
    setProjects(data.projects);
    return data.projects;
  }, []);

  const refreshSkills = useCallback(async () => {
    const data = await api<{ skills: Skill[] }>('/api/skills');
    setSkills(data.skills);
    setActiveSkillIds((current) => current.filter((id) => data.skills.some((skill) => skill.id === id)));
    return data.skills;
  }, []);

  const refreshSources = useCallback(async (id: string) => {
    const data = await api<{ sources: SourceFile[] }>(`/api/projects/${id}/sources`);
    setSources(data.sources);
    setSelectedSource((current) => (current && data.sources.some((source) => source.path === current) ? current : data.sources[0]?.path || null));
    return data.sources;
  }, []);

  // Initial project list + skills.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [loadedProjects] = await Promise.all([refreshProjects(), refreshSkills()]);
        if (cancelled) return;
        // The project comes from the URL (/project/<id>); an unknown or deleted id goes back to the project menu.
        const next = loadedProjects.find((project) => project.id === initialProjectId)?.id || '';
        if (!next) {
          window.location.replace('/');
          return;
        }
        setProjectId(next);
      } catch (error) {
        if (!cancelled) setStatus(errorMessage(error));
      } finally {
        if (!cancelled) setProjectsLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, [refreshProjects, refreshSkills, initialProjectId]);

  // Load the selected project workspace.
  useEffect(() => {
    if (!projectId) {
      setTimeline(null);
      setSources([]);
      setReference(null);
      setOptionsState({ options: [], activeOptionId: null, generatedAt: null });
      setAgentStatus('idle');
      setAgentReason('');
      setLogEvents([]);
      setSelectedClip(null);
      setFrame(0);
      setReferenceAnalysis(null);
      setReferenceSkillStatus('');
      setReferenceSkillError('');
      return;
    }
    window.localStorage.setItem('ai-editor-project', projectId);
    let cancelled = false;
    setStatus('Memuat project…');
    (async () => {
      try {
        const [loadedTimeline, loadedSources, loadedReference, loadedOptions, availability, loadedLog] = await Promise.all([
          api<Timeline>(`/api/projects/${projectId}/timeline`).catch(() => null),
          api<{ sources: SourceFile[] }>(`/api/projects/${projectId}/sources`).then((data) => data.sources).catch(() => []),
          api<{ reference: ReferenceNotes | null }>(`/api/projects/${projectId}/reference`).then((data) => data.reference).catch(() => null),
          api<OptionsState>(`/api/projects/${projectId}/options`).catch((): OptionsState => ({ options: [], activeOptionId: null, generatedAt: null, agentStatus: 'idle', agentReason: '' })),
          api<AgentAvailability>(`/api/projects/${projectId}/agent-edit`).catch(() => null),
          api<{ entries: RawLogEvent[] }>(`/api/projects/${projectId}/agent-log`).then((data) => data.entries).catch(() => []),
        ]);
        if (cancelled) return;
        setTimeline(loadedTimeline || emptyTimeline(projectId));
        setSources(loadedSources);
        setSelectedSource((current) => (current && loadedSources.some((source) => source.path === current) ? current : loadedSources[0]?.path || null));
        setReference(loadedReference);
        setOptionsState({ options: withTimelines(loadedOptions.options, projectId), activeOptionId: loadedOptions.activeOptionId || null, generatedAt: loadedOptions.generatedAt || null });
        const storedStatus = loadedOptions.agentStatus;
        if (storedStatus && storedStatus !== 'idle' && storedStatus !== 'claude_generating') {
          setAgentStatus(storedStatus);
          setAgentReason(loadedOptions.agentReason || '');
        } else if (availability) {
          setAgentStatus(availability.available ? 'idle' : 'claude_disconnected');
          setAgentReason(availability.reason);
        }
        setLogEvents(loadedLog);
        if (loadedOptions.agentStatus === 'claude_generating') {
          // A run started before this page load: keep polling the saved state until it finishes.
          setGenerating(true);
          void waitForSavedOptions(projectId, setGenerationStatus).then((final) => {
            if (cancelled || projectRef.current !== projectId) return;
            if (final?.options?.length) {
              setOptionsState({ options: withTimelines(final.options, projectId), activeOptionId: final.activeOptionId || null, generatedAt: final.generatedAt || null });
              if (final.agentStatus) setAgentStatus(final.agentStatus);
              setGenerationStatus('2 versi siap. Putar di panel Hasil.');
            }
            setGenerating(false);
          });
        }
        setSelectedClip(null);
        setFrame(0);
        setIngestStatus('');
        setDownloadUrls({});
        setReferenceAnalysis(null);
        setReferenceSkillStatus('');
        setReferenceSkillError('');
        setStatus('Siap');
      } catch (error) {
        if (!cancelled) setStatus(errorMessage(error));
      }
    })();
    return () => { cancelled = true; };
  }, [projectId]);

  // Server-sent events for agent/timeline/render/generation updates.
  useEffect(() => {
    if (!projectId) return;
    const events = new EventSource(`/api/projects/${projectId}/events`);
    // Generation is saved server-side before it is reported as complete, so pull the saved state.
    // This keeps the options visible even when the generate request itself is lost or cut off.
    async function pullOptions() {
      const saved = await api<OptionsState>(`/api/projects/${projectId}/options`).catch(() => null);
      if (!saved) return;
      setOptionsState({ options: withTimelines(saved.options, projectId), activeOptionId: saved.activeOptionId || null, generatedAt: saved.generatedAt || null });
      if (saved.agentStatus) setAgentStatus(saved.agentStatus);
      if (typeof saved.agentReason === 'string') setAgentReason(saved.agentReason);
    }
    events.addEventListener('timeline-updated', (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        if (data?.tracks?.video) setTimeline(data);
        else api<Timeline>(`/api/projects/${projectId}/timeline`).then(setTimeline).catch(() => {});
      } catch {
        api<Timeline>(`/api/projects/${projectId}/timeline`).then(setTimeline).catch(() => {});
      }
    });
    events.addEventListener('agent-log', (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        setLogEvents((current) => [...current.slice(-599), { kind: 'agent-log', at: Date.now(), entry: data }]);
      } catch { /* ignore malformed log lines */ }
    });
    events.addEventListener('agent-status', (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        if (typeof data?.status === 'string') setAgentStatus(data.status as AgentStatus);
        if (typeof data?.reason === 'string') setAgentReason(data.reason);
        setLogEvents((current) => [...current.slice(-599), { kind: 'agent-status', at: Date.now(), entry: data }]);
      } catch { /* ignore */ }
    });
    events.addEventListener('skill-progress', (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        if (data?.message) setReferenceSkillStatus(String(data.message).slice(0, 300));
        if (data?.stage === 'error' && data?.message) setReferenceSkillError(String(data.message).slice(0, 300));
      } catch { /* ignore malformed skill progress */ }
    });
    events.addEventListener('generation-progress', (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        setLogEvents((current) => [...current.slice(-599), { kind: 'generation-progress', at: Date.now(), entry: data }]);
        if (typeof data?.agentStatus === 'string') setAgentStatus(data.agentStatus as AgentStatus);
        if (typeof data?.agentReason === 'string') setAgentReason(data.agentReason);
        if (data?.stage === 'complete' || data?.stage === 'error') {
          setGenerating(false);
          void pullOptions();
        }
      } catch { /* ignore */ }
    });
    events.addEventListener('render-progress', (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        setRenderProgress({ percent: Number(data.percent) || 0, status: data.status || 'Rendering', optionId: data.optionId });
        setStatus(`Render ${data.percent || 0}%`);
      } catch { /* ignore */ }
    });
    events.addEventListener('render-complete', (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        setRenderProgress(null);
        setDownloadUrls((current) => ({ ...current, [data.optionId || 'main']: data.downloadUrl }));
        setStatus('Render selesai');
      } catch { /* ignore */ }
    });
    events.addEventListener('render-error', (event: MessageEvent) => {
      try {
        setRenderProgress(null);
        setStatus(JSON.parse(event.data).error || 'Render gagal');
      } catch { /* ignore */ }
    });
    return () => events.close();
  }, [projectId]);

  async function createProject(name: string) {
    try {
      const data = await api<{ project: { id: string } }>('/api/projects', { method: 'POST', body: JSON.stringify({ name }) });
      await refreshProjects();
      setProjectId(data.project.id);
      setStatus(`Project "${name}" dibuat`);
    } catch (error) {
      setStatus(errorMessage(error));
    }
  }

  async function uploadReference(file: File) {
    setBusyReference(true);
    setStatus('Menganalisis referensi…');
    try {
      const form = new FormData();
      form.set('kind', 'reference');
      form.set('files', file);
      form.set('paths', JSON.stringify([file.name]));
      const data = await api<{ reference: ReferenceNotes | null; warning?: string }>(`/api/projects/${projectId}/upload`, { method: 'POST', body: form });
      setReference(data.reference);
      setStatus(data.warning ? `Referensi tersimpan · ${data.warning}` : 'Referensi dianalisis');
    } catch (error) {
      setStatus(errorMessage(error));
    } finally {
      setBusyReference(false);
    }
  }

  async function removeReference() {
    try {
      await api(`/api/projects/${projectId}/reference`, { method: 'DELETE' });
      setReference(null);
      setReferenceAnalysis(null);
      setReferenceSkillStatus('');
      setReferenceSkillError('');
      setStatus('Referensi dihapus');
    } catch (error) {
      setStatus(errorMessage(error));
    }
  }

  /** Video → Skill: analyze a reference/selected footage, save it, and activate it for generation. */
  async function createSkillFromReference(path?: string) {
    if (!projectId || busyReferenceSkill) return;
    setBusyReferenceSkill(true);
    setReferenceSkillError('');
    setReferenceSkillStatus(path ? `Menganalisis ${path} → skill…` : 'Menganalisis video referensi → skill…');
    setStatus('Video → Skill: menganalisis referensi…');
    try {
      // The analysis is a background job (Claude Code reads every frame), so poll its snapshot instead
      // of waiting on one long request that the reverse proxy would cut at 60s.
      await api(`/api/projects/${projectId}/reference/skill`, {
        method: 'POST',
        body: JSON.stringify(path ? { path } : {}),
      });
      let snapshot: SkillRunSnapshot | null = null;
      for (let attempt = 0; attempt < 360; attempt += 1) {
        snapshot = await api<SkillRunSnapshot>(`/api/projects/${projectId}/reference/skill`);
        if (snapshot.message) setReferenceSkillStatus(snapshot.message.slice(0, 300));
        if (snapshot.status === 'error') throw new Error(snapshot.error || 'Analisis referensi gagal.');
        if (snapshot.status === 'done' && snapshot.analysis && snapshot.skill) break;
        await new Promise((resolve) => setTimeout(resolve, 2_500));
      }
      if (!snapshot || snapshot.status !== 'done' || !snapshot.analysis || !snapshot.skill) {
        throw new Error('Analisis belum selesai setelah 15 menit. Cek log server (Claude Code) lalu coba lagi.');
      }
      const { analysis, skill: createdSkill } = snapshot;
      if (snapshot.reference) setReference(snapshot.reference);
      setReferenceAnalysis(analysis);
      const allSkills = await refreshSkills();
      setActiveSkillIds((current) => [...new Set([...current, createdSkill.id])]);
      const sourceLabel = analysis.source === 'claude'
        ? `Claude Code · ${analysis.framesRead || analysis.frames.length} frame`
        : analysis.source === 'openai' ? 'OpenAI vision (fallback)' : 'heuristik metadata (fallback)';
      setReferenceSkillStatus(
        `Skill "${createdSkill.name}" dibuat & diaktifkan (${sourceLabel}). ` +
        `Ritme referensi ≈ ${analysis.beatSeconds.toFixed(1)}s/beat · ${allSkills.length} skill tersedia.` +
        (snapshot.skillFile ? ` SKILL.md: ${snapshot.skillFile}` : ''),
      );
      setGenerationStatus(`Video → Skill: "${createdSkill.name}" aktif untuk generate berikutnya.`);
      setStatus(`Skill "${createdSkill.name}" siap dipakai`);
    } catch (error) {
      const text = errorMessage(error);
      setReferenceSkillError(text);
      setReferenceSkillStatus('');
      setStatus(`Video → Skill gagal: ${text}`);
    } finally {
      setBusyReferenceSkill(false);
    }
  }

  async function uploadSourceFiles(files: File[], paths: string[]) {
    setBusySources(true);
    setStatus(`Mengunggah ${files.length} file…`);
    try {
      const form = new FormData();
      form.set('kind', 'source');
      form.set('paths', JSON.stringify(paths));
      files.forEach((file) => form.append('files', file));
      const data = await api<{ saved: Array<{ relativePath: string }> }>(`/api/projects/${projectId}/upload`, { method: 'POST', body: form });
      const list = await refreshSources(projectId);
      if (data.saved[0]) setSelectedSource(data.saved[0].relativePath);
      setStatus(`${data.saved.length} file diunggah · ${list.length} footage terdeteksi`);
    } catch (error) {
      setStatus(errorMessage(error));
      throw error;
    } finally {
      setBusySources(false);
    }
  }

  async function importUrl(url: string) {
    setBusySources(true);
    setStatus('Mengambil video dari URL…');
    try {
      await api(`/api/projects/${projectId}/import-url`, { method: 'POST', body: JSON.stringify({ url, kind: 'source' }) });
      await refreshSources(projectId);
      setStatus('Video dari URL tersimpan');
    } catch (error) {
      setStatus(errorMessage(error));
      throw error;
    } finally {
      setBusySources(false);
    }
  }

  async function importPath(path: string) {
    setBusySources(true);
    setStatus('Mengimpor direktori…');
    try {
      const data = await api<{ saved: Array<{ relativePath: string }> }>(`/api/projects/${projectId}/import-path`, { method: 'POST', body: JSON.stringify({ path, kind: 'source' }) });
      await refreshSources(projectId);
      setStatus(`${data.saved.length} file diimpor dari direktori`);
    } catch (error) {
      setStatus(errorMessage(error));
      throw error;
    } finally {
      setBusySources(false);
    }
  }

  async function ingestSource(path: string) {
    setBusySources(true);
    setIngestStatus(`Ingest ${path} + speech-to-text…`);
    try {
      const data = await api<{ timeline: Timeline; metadata: { duration: number } }>(`/api/projects/${projectId}/ingest`, {
        method: 'POST',
        body: JSON.stringify({ filename: path }),
      });
      setTimeline(data.timeline);
      setFrame(0);
      setSelectedClip(null);
      await refreshSources(projectId);
      setIngestStatus(`Siap: ${data.metadata.duration.toFixed(1)}s footage, audio 16 kHz + transcript tersimpan ke timeline.`);
      setStatus('Ingest selesai');
    } catch (error) {
      const status = (error as Error & { status?: number }).status;
      setIngestStatus(`${status ? `HTTP ${status} · ` : ''}${errorMessage(error)}`);
      setStatus('Ingest gagal');
    } finally {
      setBusySources(false);
    }
  }

  /** Show a finished generation (2 options) and a one-line result under the Generate button. */
  function applyGenerationResult(data: OptionsState & { ok?: boolean }) {
    setOptionsState({ options: withTimelines(data.options, projectId), activeOptionId: data.activeOptionId || null, generatedAt: data.generatedAt || null });
    if (data.agentStatus) setAgentStatus(data.agentStatus);
    if (typeof data.agentReason === 'string') setAgentReason(data.agentReason);
    setGenerationStatus(
      data.agentStatus === 'fallback_local'
        ? 'Selesai, tapi Claude tidak terhubung — video disusun otomatis. Lihat Log Claude untuk penyebabnya.'
        : '2 versi siap. Putar di panel Hasil.',
    );
    setStatus('Video siap');
  }

  async function sendPrompt(text: string) {
    // Footage is optional: a brief can describe a pure cartoon/motion-graphics video, so only a
    // non-empty prompt and a valid project gate generation.
    if (!timeline || !text.trim()) return;
    setGenerating(true);
    setGenerationStatus('');
    setStatus('Membuat video…');
    setLogEvents([]);
    const previousAgentStatus = agentStatus;
    const previousAgentReason = agentReason;
    if (useAgent) {
      setAgentStatus('claude_generating');
      setAgentReason('Menjalankan Claude Code CLI + MCP video-editor…');
    } else {
      setAgentStatus('idle');
      setAgentReason('AI Director dimatikan; opsi dibuat dengan edit lokal deterministik.');
    }
    try {
      // `prompt` carries only the user's brief: skills, reference notes and overlay/MCP guidance are resolved server-side.
      let data: OptionsState & { ok?: boolean; started?: boolean };
      try {
        data = await api<OptionsState & { ok?: boolean; started?: boolean }>(`/api/projects/${projectId}/options`, {
          method: 'POST',
          body: JSON.stringify({ prompt: text, skillIds: activeSkillIds, useAgent, voiceover, stylePreset, direction }),
        });
      } catch (error) {
        // 409: a run for this project is already in flight — wait for it instead of failing.
        if ((error as Error & { status?: number }).status !== 409) throw error;
        data = { started: true, options: [], activeOptionId: null, generatedAt: null };
      }
      // Generation is a background job (POST answers 202), so the request itself can never be cut off
      // by a proxy timeout; the saved state is polled until the run reports a terminal status.
      if (data.started) {
        const final = await waitForSavedOptions(projectId, (message) => setGenerationStatus(message));
        if (!final?.options?.length) {
          const reason = final?.agentReason || 'Generation belum selesai dalam batas waktu tunggu. Periksa stream log di bawah.';
          setAgentStatus((final?.agentStatus as AgentStatus) || 'claude_disconnected');
          setAgentReason(reason);
          setGenerationStatus(`Generate belum selesai: ${reason}`);
          setStatus('Gagal membuat video');
          return;
        }
        applyGenerationResult(final);
        return;
      }
      applyGenerationResult(data);
    } catch (error) {
      const textMessage = errorMessage(error);
      const httpStatus = (error as Error & { status?: number }).status;
      if (httpStatus === 400) {
        // Brief validation failure: report it as bad input and leave the Claude connection state untouched.
        setAgentStatus(previousAgentStatus);
        setAgentReason(previousAgentReason);
        setGenerationStatus(`Instruksi tidak valid: ${textMessage}`);
        setStatus('Instruksi tidak valid');
      } else {
        setGenerationStatus(`Gagal: ${textMessage}`);
        setAgentStatus('claude_disconnected');
        setAgentReason(textMessage);
        setStatus('Gagal membuat video');
        // The run may have finished on the server even though this request failed: show what was saved.
        const saved = await api<OptionsState>(`/api/projects/${projectId}/options`).catch(() => null);
        if (saved?.options?.length) {
          setOptionsState({ options: withTimelines(saved.options, projectId), activeOptionId: saved.activeOptionId || null, generatedAt: saved.generatedAt || null });
          setGenerationStatus(`Gagal menerima hasil generate: ${textMessage} — hasil tersimpan di server sudah dimuat ulang.`);
          setStatus('Video siap');
        }
      }
    } finally {
      setGenerating(false);
    }
  }

  async function createSkill(input: { name: string; description: string; rule: string }) {
    const data = await api<{ skill: Skill }>('/api/skills', { method: 'POST', body: JSON.stringify(input) });
    await refreshSkills();
    setActiveSkillIds((current) => [...new Set([...current, data.skill.id])]);
    setStatus(`Skill "${data.skill.name}" dibuat`);
  }

  async function updateSkill(input: { id: string; name: string; description: string; rule: string }) {
    const data = await api<{ skill: Skill }>('/api/skills', { method: 'PATCH', body: JSON.stringify(input) });
    await refreshSkills();
    setStatus(`Skill "${data.skill.name}" diperbarui`);
  }

  async function deleteSkill(id: string) {
    try {
      await api(`/api/skills?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      await refreshSkills();
      setStatus('Skill dihapus');
    } catch (error) {
      setStatus(errorMessage(error));
    }
  }

  async function selectOption(optionId: string) {
    try {
      const data = await api<{ timeline: Timeline }>(`/api/projects/${projectId}/options/select`, { method: 'POST', body: JSON.stringify({ optionId }) });
      setTimeline(data.timeline);
      setOptionsState((current) => ({ ...current, activeOptionId: optionId }));
      setSelectedClip(null);
      setFrame(0);
      setStatus(`${optionId} dimuat ke timeline`);
    } catch (error) {
      setStatus(errorMessage(error));
    }
  }

  async function persistTimeline(): Promise<boolean> {
    if (!timeline) return false;
    try {
      await api(`/api/projects/${projectId}/timeline`, { method: 'PUT', body: JSON.stringify(timeline) });
      const activeOptionId = optionsState.activeOptionId;
      if (activeOptionId) {
        const data = await api<OptionsState>(`/api/projects/${projectId}/options`, {
          method: 'PATCH',
          body: JSON.stringify({ optionId: activeOptionId, timeline }),
        });
        setOptionsState((current) => ({ ...current, options: data.options || current.options, activeOptionId: data.activeOptionId || activeOptionId }));
      }
      return true;
    } catch (error) {
      setStatus(errorMessage(error));
      return false;
    }
  }

  async function saveTimeline() {
    if (!timeline) return;
    setSaving(true);
    setStatus('Menyimpan timeline…');
    const saved = await persistTimeline();
    setStatus(saved ? 'Tersimpan' : 'Gagal menyimpan');
    setSaving(false);
  }

  async function renderOption(optionId: string) {
    setRenderProgress({ percent: 0, status: 'Preparing render', optionId });
    setStatus('Menyiapkan render…');
    try {
      const data = await api<{ downloadUrl: string }>(`/api/projects/${projectId}/render`, { method: 'POST', body: JSON.stringify({ optionId }) });
      setDownloadUrls((current) => ({ ...current, [optionId]: data.downloadUrl }));
      setRenderProgress(null);
      setStatus(`${optionId} selesai dirender`);
    } catch (error) {
      setRenderProgress(null);
      setStatus(errorMessage(error));
    }
  }

  async function renderTimeline() {
    if (!timeline) return;
    setRenderProgress({ percent: 0, status: 'Saving timeline' });
    if (!(await persistTimeline())) {
      setRenderProgress(null);
      return;
    }
    setStatus('Merender timeline…');
    try {
      const data = await api<{ downloadUrl: string }>(`/api/projects/${projectId}/render`, { method: 'POST', body: JSON.stringify({}) });
      setDownloadUrls((current) => ({ ...current, main: data.downloadUrl }));
      setRenderProgress(null);
      setStatus('Render selesai');
    } catch (error) {
      setRenderProgress(null);
      setStatus(errorMessage(error));
    }
  }

  async function exportCapcut(targetOs: 'linux' | 'windows') {
    if (!timeline) return;
    setExportStatus('Menyiapkan export CapCut…');
    if (!(await persistTimeline())) {
      setExportStatus('Simpan timeline gagal');
      return;
    }
    try {
      const data = await api<{ clientDraftDir?: string; clientRoot?: string }>(`/api/projects/${projectId}/export-capcut`, {
        method: 'POST',
        body: JSON.stringify({ targetOs }),
      });
      setExportStatus(`Draft: ${data.clientDraftDir || data.clientRoot || 'created'}`);
    } catch (error) {
      setExportStatus(errorMessage(error));
    }
  }

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    window.location.assign('/login');
  }

  const activeVoiceOver = optionsState.options.find((option) => option.id === optionsState.activeOptionId)?.voiceover || null;

  return (
    <>
      <HeaderBar
        projectName={projects.find((project) => project.id === projectId)?.name || timeline?.name || ''}
        user={user}
        onLogout={logout}
      />

      <main className="mx-auto max-w-5xl px-5 pb-28">
        {!projectsLoaded ? (
          <p className="py-24 text-center text-lg text-slate-500">Memuat…</p>
        ) : !projectId ? (
          <section className="mx-auto max-w-2xl pt-20 text-center">
            <h1 className="hero-title">Mulai dengan <span className="hero-accent">project pertamamu</span></h1>
            <p className="muted mx-auto mt-5 max-w-lg text-lg">Satu project menyimpan brief, footage, dan hasil video.</p>
            <form
              className="panel mx-auto mt-10 flex flex-col gap-3 p-4 sm:flex-row"
              onSubmit={async (event) => {
                event.preventDefault();
                const input = event.currentTarget.elements.namedItem('project-name') as HTMLInputElement;
                if (input.value.trim()) {
                  await createProject(input.value.trim());
                  input.value = '';
                }
              }}
            >
              <input id="project-name" name="project-name" placeholder="Nama project" className="flex-1 border border-slate-700 bg-slate-950 px-5 py-3 text-base" />
              <button type="submit" className="bg-blue-600 px-8 py-3 text-base font-semibold text-white hover:bg-blue-500">Buat project</button>
            </form>
          </section>
        ) : !timeline ? (
          <p className="py-24 text-center text-lg text-slate-500">Memuat project…</p>
        ) : (
          <>
            <section className="pb-8 pt-12 text-center sm:pt-16">
              <h1 className="hero-title">Bikin video keren<br /><span className="hero-accent">dari satu ide.</span></h1>
              {status && status !== 'Siap' && <p className="mx-auto mt-4 max-w-xl truncate text-sm text-slate-500" title={status}>{status}</p>}
            </section>

            {/* 1 · Bahan */}
            <section>
              <StepTitle n={1} title="Upload bahan" hint="Footage video dan aset (logo, overlay, PNG, sound FX). Boleh dikosongkan." />
              <div className="grid gap-5 lg:grid-cols-2">
                <div className="panel p-6">
                  <h3 className="mb-1 flex items-center gap-2 text-lg font-semibold"><span className="text-blue-600"><Icon name="video" /></span> Footage</h3>
                  <p className="muted mb-4 text-sm">{sources.length ? `${sources.length} file siap dipakai` : 'Belum ada footage'}</p>
                  <SourcesPanel
                    sources={sources}
                    selectedSource={selectedSource}
                    busy={busySources}
                    ingestStatus={ingestStatus}
                    onSelectSource={setSelectedSource}
                    onUploadFiles={uploadSourceFiles}
                    onImportUrl={importUrl}
                    onImportPath={importPath}
                    onIngest={ingestSource}
                    onRefresh={() => refreshSources(projectId)}
                  />
                </div>
                <div className="panel p-6">
                  <h3 className="mb-1 flex items-center gap-2 text-lg font-semibold"><span className="text-blue-600"><Icon name="image" /></span> Aset</h3>
                  <p className="muted mb-4 text-sm">Logo, overlay, PNG, dan sound FX</p>
                  <AssetUploadPanel />
                </div>
              </div>
            </section>

            {/* 2 · Chat */}
            <section className="mt-16">
              <StepTitle n={2} title="Ceritakan videonya" hint="Tulis seperti chat. Pilih edit custom (bebas, tanpa nomor) atau gaya bernomor." />
              <div className="mx-auto mb-5 flex max-w-md rounded-full border border-slate-700 bg-white p-1.5 shadow-sm">
                {([['custom', 'Custom (tanpa nomor)'], ['numbered', 'Gaya bernomor']] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setEditMode(value)}
                    className={`flex-1 px-4 py-2 text-base font-medium ${editMode === value ? 'bg-blue-600 text-white shadow' : 'text-slate-400 hover:bg-slate-800'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="mx-auto max-w-3xl">
                {editMode === 'custom' ? (
                  <PromptPanel
                skills={skills}
                activeSkillIds={activeSkillIds}
                generating={generating}
                generationStatus={generationStatus}
                useAgent={useAgent}
                voiceover={voiceover}
                onVoiceoverChange={setVoiceover}
                stylePreset={stylePreset}
                onStylePresetChange={setStylePreset}
                onToggleSkill={(id) => setActiveSkillIds((current) => (current.includes(id) ? current.filter((skillId) => skillId !== id) : [...current, id]))}
                onCreateSkill={createSkill}
                onUpdateSkill={updateSkill}
                onDeleteSkill={deleteSkill}
                onSend={sendPrompt}
                onUseAgentChange={setUseAgent}
                    direction={direction}
                    onDirectionChange={setDirection}
              />
                ) : (
                  <EditorBrainEdit projectId={projectId} embedded />
                )}
              </div>
            </section>

            {/* 3 · Hasil */}
            <section className="mt-16">
              <StepTitle n={3} title="Hasil video" hint="Selalu 2 versi supaya kamu bisa membandingkan dan memilih yang terbaik." />
              {(generating || logEvents.length > 0) && (
                <div className="mx-auto mb-8 max-w-3xl">
                  <details className="panel overflow-hidden" open={generating}>
                    <summary className="flex items-center gap-3 px-6 py-4 text-base font-semibold">
                      <span className="chev text-slate-500">›</span> {generating ? 'AI sedang bekerja…' : 'Catatan proses AI'}
                    </summary>
                    <div className="border-t border-slate-800">
                      <ClaudeLog events={logEvents} status={agentStatus} reason={agentReason} running={generating} />
                    </div>
                  </details>
                </div>
              )}
              <OptionsPanel
              projectId={projectId}
              options={optionsState.options}
              activeOptionId={optionsState.activeOptionId}
              generating={generating}
              renderProgress={renderProgress}
              downloadUrls={downloadUrls}
              onSelect={selectOption}
              onRender={renderOption}
            />
            </section>

            {/* Lainnya */}
            <section className="mx-auto mt-20 max-w-3xl">
              <h2 className="text-center text-2xl font-semibold tracking-tight">Opsional</h2>
              <div className="mt-6 space-y-4">
              <details className="panel overflow-hidden">
                <summary className="flex items-center gap-4 px-6 py-5">
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-blue-950 text-blue-600"><Icon name="film" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-lg font-semibold">Video referensi</span>
                    <span className="block text-sm text-slate-500">Tiru gaya dari video yang kamu suka</span>
                  </span>
                  <span className="chev text-2xl text-slate-500">›</span>
                </summary>
                <div className="border-t border-slate-800 p-6"><ReferencePanel
                    projectId={projectId}
                    reference={reference}
                    sources={sources}
                    busy={busyReference}
                    busySkill={busyReferenceSkill}
                    skillStatus={referenceSkillStatus}
                    skillError={referenceSkillError}
                    analysis={referenceAnalysis}
                    onUpload={uploadReference}
                    onRemove={removeReference}
                    onCreateSkill={createSkillFromReference}
                  /></div>
              </details>
              <details className="panel overflow-hidden dense-ui">
              <summary className="flex items-center gap-4 px-6 py-5 text-lg font-semibold">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-blue-950 text-blue-600"><Icon name="sliders" /></span>
                <span className="flex-1">Edit detail <span className="block text-sm font-normal text-slate-500">Atur layer, klip, dan export CapCut (lanjutan)</span></span>
                <span className="chev text-2xl text-slate-500">›</span>
              </summary>
              <div className="border-t border-slate-800 p-6">
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <button type="button" onClick={renderTimeline} disabled={renderProgress !== null} className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50">
                    Render timeline
                  </button>
                  {downloadUrls.main && <a href={downloadUrls.main} className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500">Unduh MP4</a>}
                  <span className="mx-1 h-4 w-px bg-slate-700" />
                  <span className="text-xs text-slate-500">Export CapCut:</span>
                  <button type="button" onClick={() => exportCapcut('windows')} className="rounded-md border border-slate-700 px-2.5 py-1.5 text-xs hover:bg-slate-800">Windows</button>
                  <button type="button" onClick={() => exportCapcut('linux')} className="rounded-md border border-slate-700 px-2.5 py-1.5 text-xs hover:bg-slate-800">Linux</button>
                  {exportStatus && <span className="max-w-[320px] truncate text-xs text-slate-400" title={exportStatus}>{exportStatus}</span>}
                </div>
                <TimelinePanel
                  timeline={timeline}
                  sources={sources}
                  frame={frame}
                  selected={selectedClip}
                  saving={saving}
                  activeOptionId={optionsState.activeOptionId}
                  voiceover={activeVoiceOver}
                  onChange={setTimeline}
                  onFrameChange={setFrame}
                  onSelect={setSelectedClip}
                  onSave={saveTimeline}
                />
              </div>
            </details>
              </div>
            </section>
          </>
        )}
      </main>
    </>
  );
}
