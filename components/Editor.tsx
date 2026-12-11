'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '@/lib/client';
import { normalizeTimeline, type Timeline } from '@/types/timeline';
import HeaderBar from './editor/HeaderBar';
import ReferencePanel from './editor/ReferencePanel';
import SourcesPanel from './editor/SourcesPanel';
import PromptPanel from './editor/PromptPanel';
import OptionsPanel from './editor/OptionsPanel';
import TimelinePanel from './editor/TimelinePanel';
import type {
  AgentAvailability, AgentStatus, ChatMessage, ClipSelection, EditOption, OptionsState, ProjectSummary, ReferenceNotes, Skill, SourceFile, VideoStyleAnalysis, VoiceOverSettings,
} from './editor/types';
import type { StylePreset } from '@/lib/style-presets';

const emptyTimeline = (id: string): Timeline => ({
  projectId: id,
  name: id,
  fps: 30,
  width: 1080,
  height: 1920,
  paths: { linuxRoot: '', clientRoot: '' },
  tracks: { video: [], broll: [], captions: [], audio: [], motionGraphics: [], cartoons: [] },
});

function message(role: ChatMessage['role'], text: string): ChatMessage {
  return { id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, role, text, at: new Date().toISOString() };
}

/** Turn Claude stream-json / agent-log entries into one readable log line. */
function formatAgentLog(entry: unknown): string {
  if (!entry) return '';
  if (typeof entry === 'string') return entry.slice(0, 600);
  const value = entry as any;
  if (typeof value.text === 'string') return value.text.slice(0, 600);
  if (typeof value.message === 'string') return value.message.slice(0, 600);
  if (Array.isArray(value.message?.content)) {
    const text = value.message.content.map((part: any) => (typeof part?.text === 'string' ? part.text : '')).filter(Boolean).join(' ');
    if (text) return text.slice(0, 600);
  }
  if (value.type === 'result') {
    const result = typeof value.result === 'string' ? value.result : value.subtype || value.status || '';
    return `result${result ? `: ${String(result).slice(0, 500)}` : ''}`;
  }
  if (typeof value.type === 'string') return value.type.slice(0, 200);
  try {
    return JSON.stringify(entry).slice(0, 300);
  } catch {
    return '';
  }
}

/**
 * Option timelines come back from disk, the agent, or the local builder. Normalize them before they
 * reach the panel so a legacy/partial timeline can never blank out the whole results section.
 */
function withTimelines(options: EditOption[] | undefined | null, projectId: string): EditOption[] {
  return (options || []).map((option) => ({ ...option, timeline: normalizeTimeline(option.timeline, projectId) }));
}

export default function Editor({ user }: { user: { email: string; name?: string } }) {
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
  const [messages, setMessages] = useState<ChatMessage[]>([message('assistant', 'Footage opsional: upload lalu proses ke timeline, atau langsung kirim instruksi untuk video animasi kartun tanpa klip. Saya akan menyiapkan Opsi 1 dan Opsi 2 lengkap dengan motion graphic, animasi kartun, dan voice over.')]);
  const [useAgent, setUseAgent] = useState(true);
  const [voiceover, setVoiceover] = useState<VoiceOverSettings>({ enabled: true, language: 'id', style: 'hangat', script: '' });
  const [stylePreset, setStylePreset] = useState<StylePreset>('auto');
  const [status, setStatus] = useState('Memuat…');
  const [ingestStatus, setIngestStatus] = useState('');
  const [generationStatus, setGenerationStatus] = useState('');
  const [agentStatus, setAgentStatus] = useState<AgentStatus>('idle');
  const [agentReason, setAgentReason] = useState('');
  const [agentLogs, setAgentLogs] = useState<string[]>([]);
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
        const stored = typeof window !== 'undefined' ? window.localStorage.getItem('ai-editor-project') : null;
        const next = loadedProjects.find((project) => project.id === stored)?.id || loadedProjects[0]?.id || '';
        setProjectId(next);
        if (!next) setStatus('Buat project pertama');
      } catch (error) {
        if (!cancelled) setStatus(errorMessage(error));
      } finally {
        if (!cancelled) setProjectsLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, [refreshProjects, refreshSkills]);

  // Load the selected project workspace.
  useEffect(() => {
    if (!projectId) {
      setTimeline(null);
      setSources([]);
      setReference(null);
      setOptionsState({ options: [], activeOptionId: null, generatedAt: null });
      setAgentStatus('idle');
      setAgentReason('');
      setAgentLogs([]);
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
        const [loadedTimeline, loadedSources, loadedReference, loadedOptions, availability] = await Promise.all([
          api<Timeline>(`/api/projects/${projectId}/timeline`).catch(() => null),
          api<{ sources: SourceFile[] }>(`/api/projects/${projectId}/sources`).then((data) => data.sources).catch(() => []),
          api<{ reference: ReferenceNotes | null }>(`/api/projects/${projectId}/reference`).then((data) => data.reference).catch(() => null),
          api<OptionsState>(`/api/projects/${projectId}/options`).catch((): OptionsState => ({ options: [], activeOptionId: null, generatedAt: null, agentStatus: 'idle', agentReason: '' })),
          api<AgentAvailability>(`/api/projects/${projectId}/agent-edit`).catch(() => null),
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
        setAgentLogs([]);
        setSelectedClip(null);
        setFrame(0);
        setIngestStatus('');
        setDownloadUrls({});
        setReferenceAnalysis(null);
        setReferenceSkillStatus('');
        setReferenceSkillError('');
        setStatus('Ready');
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
        const text = formatAgentLog(data);
        if (text) {
          setGenerationStatus(`AI Director: ${text.slice(0, 180)}`);
          setAgentLogs((current) => [...current.slice(-199), text]);
        }
      } catch { /* ignore malformed log lines */ }
    });
    events.addEventListener('agent-status', (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        if (typeof data?.status === 'string') setAgentStatus(data.status as AgentStatus);
        if (typeof data?.reason === 'string') {
          setAgentReason(data.reason);
          if (data.reason.trim()) {
            setAgentLogs((current) => [...current.slice(-199), `[${data.status}] ${data.reason}`.slice(0, 900)]);
          }
        }
      } catch { /* ignore */ }
    });
    events.addEventListener('generation-progress', (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        if (data?.message) {
          setGenerationStatus(data.message);
          setAgentLogs((current) => [...current.slice(-199), `progress: ${String(data.message).slice(0, 300)}`]);
        }
        if (typeof data?.agentStatus === 'string') setAgentStatus(data.agentStatus as AgentStatus);
        if (typeof data?.agentReason === 'string') setAgentReason(data.agentReason);
        if (data?.stage === 'complete') void pullOptions();
      } catch { /* ignore */ }
    });
    events.addEventListener('render-progress', (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        setRenderProgress({ percent: Number(data.percent) || 0, status: data.status || 'Rendering', optionId: data.optionId });
        setStatus(`${data.status || 'Rendering'} · ${data.percent || 0}%`);
      } catch { /* ignore */ }
    });
    events.addEventListener('render-complete', (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        setRenderProgress(null);
        setDownloadUrls((current) => ({ ...current, [data.optionId || 'main']: data.downloadUrl }));
        setStatus('Render complete');
      } catch { /* ignore */ }
    });
    events.addEventListener('render-error', (event: MessageEvent) => {
      try {
        setRenderProgress(null);
        setStatus(JSON.parse(event.data).error || 'Render failed');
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
      const data = await api<{ analysis: VideoStyleAnalysis; skill: Skill; reference: ReferenceNotes }>(
        `/api/projects/${projectId}/reference/skill`,
        { method: 'POST', body: JSON.stringify(path ? { path } : {}) },
      );
      setReference(data.reference);
      setReferenceAnalysis(data.analysis);
      const allSkills = await refreshSkills();
      setActiveSkillIds((current) => [...new Set([...current, data.skill.id])]);
      setReferenceSkillStatus(
        `Skill "${data.skill.name}" dibuat & diaktifkan (${data.analysis.source === 'openai' ? 'multimodal' : 'heuristik metadata'}). ` +
        `Skill ini otomatis dipakai di generate Opsi 1 & Opsi 2 berikutnya · ${allSkills.length} skill tersedia.`,
      );
      setGenerationStatus(`Video → Skill: "${data.skill.name}" aktif untuk generate berikutnya.`);
      setStatus(`Skill "${data.skill.name}" siap dipakai`);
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

  async function sendPrompt(text: string) {
    // Footage is optional: a brief can describe a pure cartoon/motion-graphics video, so only a
    // non-empty prompt and a valid project gate generation.
    if (!timeline || !text.trim()) return;
    setMessages((current) => [...current, message('user', text)]);
    setGenerating(true);
    setGenerationStatus(voiceover.enabled ? 'Menyiapkan 2 opsi: Voice Over + motion graphic + kartun…' : 'Menyiapkan 2 opsi editing…');
    setStatus('Generating 2 options');
    setAgentLogs([]);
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
      const data = await api<OptionsState & { ok: boolean }>(`/api/projects/${projectId}/options`, {
        method: 'POST',
        body: JSON.stringify({ prompt: text, skillIds: activeSkillIds, useAgent, voiceover, stylePreset }),
      });
      setOptionsState({ options: withTimelines(data.options, projectId), activeOptionId: data.activeOptionId || null, generatedAt: data.generatedAt || null });
      if (data.agentStatus) setAgentStatus(data.agentStatus);
      if (typeof data.agentReason === 'string') setAgentReason(data.agentReason);
      const fallback = (data.options || []).filter((option: EditOption) => option.source === 'local').length;
      const statusNote = data.agentStatus === 'claude_connected'
        ? ' Claude Code terhubung dan menghasilkan semua opsi.'
        : data.agentStatus === 'fallback_local'
          ? ` Claude Code tidak terhubung: ${data.agentReason || 'tanpa detail'}`
          : fallback ? ' Sebagian opsi memakai fallback lokal.' : '';
      setMessages((current) => [
        ...current,
        message('assistant', `2 opsi siap: ${(data.options || []).map((option: EditOption) => `${option.label} (${option.summary})`).join(' · ')}${statusNote}`),
      ]);
      const voiceNote = (data.options || []).some((option: EditOption) => option.voiceover)
        ? ` Voice Over ${voiceover.script.trim() ? 'dari naskah manual' : 'otomatis dari prompt'} terpasang di Opsi 1 & Opsi 2 + timeline.`
        : '';
      setGenerationStatus(
        (data.agentStatus === 'claude_connected'
          ? '2 opsi siap dari Claude Code.'
          : data.agentStatus === 'fallback_local'
            ? '2 opsi siap — Claude Code tidak terhubung, memakai fallback lokal.'
            : '2 opsi siap dipilih.') + voiceNote,
      );
      setStatus(data.agentStatus === 'fallback_local' ? 'Options ready · local fallback' : 'Options ready');
    } catch (error) {
      const textMessage = errorMessage(error);
      const httpStatus = (error as Error & { status?: number }).status;
      if (httpStatus === 400) {
        // Brief validation failure: report it as bad input and leave the Claude connection state untouched.
        setAgentStatus(previousAgentStatus);
        setAgentReason(previousAgentReason);
        setGenerationStatus(`Instruksi tidak valid: ${textMessage}`);
        setMessages((current) => [...current, message('assistant', `Instruksi tidak dikirim. ${textMessage}`)]);
        setStatus('Instruksi tidak valid');
      } else {
        setGenerationStatus(`Gagal: ${textMessage}`);
        setAgentStatus('claude_disconnected');
        setAgentReason(textMessage);
        setMessages((current) => [...current, message('assistant', `Generation gagal: ${textMessage}`)]);
        setStatus('Generation failed');
        // The run may have finished on the server even though this request failed: show what was saved.
        const saved = await api<OptionsState>(`/api/projects/${projectId}/options`).catch(() => null);
        if (saved?.options?.length) {
          setOptionsState({ options: withTimelines(saved.options, projectId), activeOptionId: saved.activeOptionId || null, generatedAt: saved.generatedAt || null });
          setGenerationStatus(`Gagal menerima hasil generate: ${textMessage} — hasil tersimpan di server sudah dimuat ulang.`);
          setMessages((current) => [...current, message('assistant', `Opsi dari server dimuat ulang: ${saved.options.map((option) => option.label).join(', ')}.`)]);
          setStatus('Options ready');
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
    setStatus(saved ? optionsState.activeOptionId ? 'Timeline & opsi tersimpan' : 'Timeline tersimpan' : 'Save failed');
    setSaving(false);
  }

  async function renderOption(optionId: string) {
    setRenderProgress({ percent: 0, status: 'Preparing render', optionId });
    setStatus('Preparing render');
    try {
      const data = await api<{ downloadUrl: string }>(`/api/projects/${projectId}/render`, { method: 'POST', body: JSON.stringify({ optionId }) });
      setDownloadUrls((current) => ({ ...current, [optionId]: data.downloadUrl }));
      setRenderProgress(null);
      setStatus(`${optionId} render complete`);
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
    setStatus('Rendering timeline');
    try {
      const data = await api<{ downloadUrl: string }>(`/api/projects/${projectId}/render`, { method: 'POST', body: JSON.stringify({}) });
      setDownloadUrls((current) => ({ ...current, main: data.downloadUrl }));
      setRenderProgress(null);
      setStatus('Render complete');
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

  const projectName = projects.find((project) => project.id === projectId)?.name || timeline?.name || '';
  const activeVoiceOver = optionsState.options.find((option) => option.id === optionsState.activeOptionId)?.voiceover || null;

  return (
    <main className="min-h-screen space-y-4 p-3 md:p-4">
      <HeaderBar
        projects={projects}
        projectId={projectId}
        projectName={projectName}
        user={user}
        status={status}
        renderProgress={renderProgress}
        downloadUrl={downloadUrls.main || null}
        onSelectProject={setProjectId}
        onCreateProject={createProject}
        onRender={renderTimeline}
        onExportCapcut={exportCapcut}
        exportStatus={exportStatus}
        onLogout={logout}
      />

      {!projectsLoaded ? (
        <section className="panel p-8 text-center text-sm text-slate-400">Memuat workspace…</section>
      ) : !projectId ? (
        <section className="panel mx-auto max-w-xl p-7 text-center">
          <h2 className="text-lg font-semibold">Buat project pertama</h2>
          <p className="muted mt-1 text-sm">Setiap project menyimpan timeline, transkrip, footage, dan opsi hasil generate secara terpisah.</p>
          <form
            className="mt-4 flex gap-2"
            onSubmit={async (event) => {
              event.preventDefault();
              const input = (event.currentTarget.elements.namedItem('project-name') as HTMLInputElement);
              if (input.value.trim()) {
                await createProject(input.value.trim());
                input.value = '';
              }
            }}
          >
            <input id="project-name" name="project-name" placeholder="Contoh: Reels Launching Produk" className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm" />
            <button type="submit" className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium">Buat Project</button>
          </form>
        </section>
      ) : (
        !timeline ? (
          <section className="panel p-8 text-center text-sm text-slate-400">Memuat timeline…</section>
        ) : (
          <>
            <ReferencePanel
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
            />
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
            <PromptPanel
              messages={messages}
              projectName={projectName}
              skills={skills}
              activeSkillIds={activeSkillIds}
              generating={generating}
              generationStatus={generationStatus}
              agentStatus={agentStatus}
              agentReason={agentReason}
              agentLogs={agentLogs}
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
            />
            <OptionsPanel
              projectId={projectId}
              options={optionsState.options}
              activeOptionId={optionsState.activeOptionId}
              generatedAt={optionsState.generatedAt}
              agentStatus={agentStatus}
              agentReason={agentReason}
              renderProgress={renderProgress}
              downloadUrls={downloadUrls}
              onSelect={selectOption}
              onRender={renderOption}
            />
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
          </>
        )
      )}
    </main>
  );
}
