'use client';
import { useState } from 'react';
import type { AgentStatus, ChatMessage, Skill, VoiceOverSettings } from './types';
import { STYLE_PRESET_CATALOG, type StylePreset } from '@/lib/style-presets';
import AgentStatusBanner from './AgentStatusBanner';

type Props = {
  messages: ChatMessage[];
  projectName: string;
  skills: Skill[];
  activeSkillIds: string[];
  generating: boolean;
  generationStatus: string;
  agentStatus: AgentStatus;
  agentReason: string;
  agentLogs: string[];
  useAgent: boolean;
  voiceover: VoiceOverSettings;
  onVoiceoverChange: (settings: VoiceOverSettings) => void;
  stylePreset: StylePreset;
  onStylePresetChange: (preset: StylePreset) => void;
  onToggleSkill: (id: string) => void;
  onCreateSkill: (input: { name: string; description: string; rule: string }) => Promise<void>;
  onUpdateSkill: (input: { id: string; name: string; description: string; rule: string }) => Promise<void>;
  onDeleteSkill: (id: string) => Promise<void>;
  onSend: (text: string) => void;
  onUseAgentChange: (value: boolean) => void;
};

export default function PromptPanel({
  messages, projectName, skills, activeSkillIds, generating, generationStatus, agentStatus, agentReason, agentLogs, useAgent,
  voiceover, onVoiceoverChange, stylePreset, onStylePresetChange, onToggleSkill, onCreateSkill, onUpdateSkill, onDeleteSkill, onSend, onUseAgentChange,
}: Props) {
  const activePreset = STYLE_PRESET_CATALOG.find((preset) => preset.value === stylePreset);
  const [draft, setDraft] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [rule, setRule] = useState('');
  const [skillError, setSkillError] = useState('');
  const [savingSkill, setSavingSkill] = useState(false);
  const quickBrief = `Buat video motion graphic + animasi kartun + voice over tentang "${projectName || 'topik ini'}" dalam 15 detik, dengan 2 poin utama dan CTA di akhir.`;

  function openSkillModal(skill?: Skill) {
    setEditingId(skill?.id ?? null);
    setName(skill?.name ?? '');
    setDescription(skill?.description ?? '');
    setRule(skill?.rule ?? '');
    setSkillError('');
    setShowModal(true);
  }

  function closeSkillModal() {
    setShowModal(false);
    setEditingId(null);
    setSkillError('');
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || generating) return;
    onSend(text);
    setDraft('');
  }

  async function saveSkill(event: React.FormEvent) {
    event.preventDefault();
    setSavingSkill(true);
    setSkillError('');
    try {
      if (editingId) {
        await onUpdateSkill({ id: editingId, name: name.trim(), description: description.trim(), rule: rule.trim() });
      } else {
        await onCreateSkill({ name: name.trim(), description: description.trim(), rule: rule.trim() });
      }
      setName('');
      setDescription('');
      setRule('');
      closeSkillModal();
    } catch (error) {
      setSkillError(error instanceof Error ? error.message : String(error));
    } finally {
      setSavingSkill(false);
    }
  }

  return (
    <section className="panel p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[10px] uppercase tracking-[0.25em] text-violet-400">Langkah 3</p>
          <h2 className="font-semibold">Prompting / Add Skill</h2>
          <p className="muted text-xs">Tulis instruksi editing, aktifkan skill, lalu generate 2 opsi video jadi. Footage opsional — cukup sebut durasi/ide, mis. “animasi kartun 12 detik”. Voice Over aktif secara default: naskah + audio dibuat otomatis dari prompt, tanpa perlu mengisi naskah manual.</p>
        </div>
        <button type="button" onClick={() => openSkillModal()} className="rounded-lg border border-violet-700 px-3 py-1.5 text-xs text-violet-300 hover:bg-violet-950/40">
          + Add Skill
        </button>
      </div>

      <AgentStatusBanner status={agentStatus} reason={agentReason} generating={generating} className="mb-3" />

      <div className="grid gap-4 lg:grid-cols-[1fr_270px]">
        <div className="flex flex-col">
          <div className="mb-2 max-h-56 min-h-28 space-y-2 overflow-auto rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            {messages.length === 0 && (
              <p className="muted text-xs">Contoh: “Buang jeda panjang, buat hook 3 detik pertama, caption bold, output 9:16.”</p>
            )}
            {messages.map((message) => (
              <div key={message.id} className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] rounded-lg px-3 py-2 text-xs leading-relaxed ${message.role === 'user' ? 'bg-violet-700/80' : 'bg-slate-800 text-slate-200'}`}>
                  <p className="mb-0.5 text-[9px] uppercase tracking-wide opacity-60">{message.role === 'user' ? 'Kamu' : 'AI Director'}</p>
                  {message.text}
                </div>
              </div>
            ))}
          </div>
          <form onSubmit={submit} className="flex items-end gap-2">
            <textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Tulis instruksi editing atau animasi kartun… (Enter untuk kirim, Shift+Enter baris baru)"
              rows={3}
              disabled={generating}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  submit(event);
                }
              }}
              className="min-h-16 flex-1 resize-y rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm disabled:opacity-60"
            />
            <button type="submit" disabled={generating || !draft.trim()} className="h-10 rounded-lg bg-violet-600 px-4 text-xs font-semibold hover:bg-violet-500 disabled:opacity-50">
              {generating ? 'Generating…' : 'Kirim & Generate 2 Opsi'}
            </button>
          </form>
          <label className="mt-2 flex items-center gap-2 text-[11px] text-slate-400">
            <input type="checkbox" checked={useAgent} onChange={(event) => onUseAgentChange(event.target.checked)} className="accent-violet-500" />
            Gunakan AI Director (Claude CLI + MCP). Jika tidak tersedia, editor memakai fallback lokal deterministik.
          </label>
          <div className="mt-3 rounded-lg border border-sky-900/60 bg-sky-950/20 p-3">
            <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-[10px] uppercase tracking-[0.2em] text-sky-300">Preset gaya</p>
                <p className="muted text-[11px]">Preset mengatur tempo, motion, kartun, dan pace narasi. Auto mengikuti brief/skill/referensi.</p>
              </div>
            </div>
            <select
              value={stylePreset}
              onChange={(event) => onStylePresetChange(event.target.value as StylePreset)}
              disabled={generating}
              className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs disabled:opacity-50"
            >
              {STYLE_PRESET_CATALOG.map((preset) => (
                <option key={preset.value} value={preset.value}>{preset.label}</option>
              ))}
            </select>
            {activePreset && <p className="mt-1 text-[10px] leading-relaxed text-slate-500">{activePreset.description}</p>}
          </div>
          <div className="mt-3 rounded-lg border border-fuchsia-900/60 bg-fuchsia-950/20 p-3">
            <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-[10px] uppercase tracking-[0.2em] text-fuchsia-300">AI Voice Over</p>
                <p className="muted text-[11px]">Narasi TTS otomatis dari prompt — durasi adegan, caption, motion dan kartun mengikuti panjang audio VO.</p>
              </div>
              <label className="flex items-center gap-2 text-[11px] text-slate-200">
                <input
                  type="checkbox"
                  checked={voiceover.enabled}
                  onChange={(event) => onVoiceoverChange({ ...voiceover, enabled: event.target.checked })}
                  className="accent-fuchsia-500"
                />
                Aktifkan Voice Over
              </label>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="text-[11px] text-slate-400">
                Bahasa
                <select
                  value={voiceover.language}
                  onChange={(event) => onVoiceoverChange({ ...voiceover, language: event.target.value as VoiceOverSettings['language'] })}
                  disabled={!voiceover.enabled}
                  className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs disabled:opacity-50"
                >
                  <option value="id">Indonesia</option>
                  <option value="en">English</option>
                </select>
              </label>
              <label className="text-[11px] text-slate-400">
                Gaya suara
                <select
                  value={voiceover.style}
                  onChange={(event) => onVoiceoverChange({ ...voiceover, style: event.target.value as VoiceOverSettings['style'] })}
                  disabled={!voiceover.enabled}
                  className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs disabled:opacity-50"
                >
                  <option value="hangat">Hangat / naratif</option>
                  <option value="energik">Energik / cepat</option>
                  <option value="formal">Formal / tenang</option>
                </select>
              </label>
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400">Naskah narasi (opsional)</span>
              <span className={`rounded px-1.5 py-0.5 text-[9px] uppercase tracking-wide ${!voiceover.enabled ? 'bg-slate-800 text-slate-400' : voiceover.script.trim() ? 'bg-slate-700 text-slate-200' : 'bg-emerald-900/70 text-emerald-200'}`}>
                {!voiceover.enabled ? 'voice over nonaktif' : voiceover.script.trim() ? 'naskah manual dipakai' : 'naskah otomatis dari prompt'}
              </span>
            </div>
            <textarea
              value={voiceover.script}
              onChange={(event) => onVoiceoverChange({ ...voiceover, script: event.target.value })}
              disabled={!voiceover.enabled}
              rows={2}
              placeholder="Biarkan kosong: naskah VO disusun otomatis dari topik, poin, dan CTA di prompt. Isi hanya jika ingin naskah sendiri."
              className="mt-1 w-full resize-y rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs disabled:opacity-50"
            />
            <p className="mt-1 text-[10px] text-slate-500">
              {voiceover.enabled
                ? voiceover.script.trim()
                  ? 'Naskah manual dipakai apa adanya untuk Opsi 1 & Opsi 2, lalu audio VO ditempelkan ke timeline.'
                  : 'Naskah VO disusun otomatis dari isi prompt (topik + poin + CTA) dan audio VO ditempelkan ke Opsi 1 & Opsi 2 serta timeline.'
                : 'Voice Over dimatikan untuk generate ini: hanya motion graphic, kartun, dan caption yang dibuat.'}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={generating}
                onClick={() => {
                  const text = draft.trim() || quickBrief;
                  setDraft('');
                  onSend(text);
                }}
                className="rounded-lg bg-fuchsia-600 px-3 py-2 text-xs font-semibold hover:bg-fuchsia-500 disabled:opacity-50"
              >
                ⚡ Generate Cepat · Motion + Kartun + VO
              </button>
              <span className="text-[10px] text-slate-500">TTS: Edge / OpenAI / ElevenLabs / API lokal · audio placeholder aman bila belum dikonfigurasi.</span>
            </div>
          </div>
          {generationStatus && <p className="mt-2 rounded border border-violet-900/60 bg-violet-950/30 p-2 text-[11px] text-violet-200">{generationStatus}</p>}

          <div className="mt-2">
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Stream log · Claude Code / fallback</span>
              <span className="text-[10px] text-slate-600">{agentLogs.length} baris</span>
            </div>
            <div className="max-h-40 overflow-auto rounded-lg border border-slate-800 bg-black/50 p-2 font-mono text-[10px] leading-relaxed text-slate-400">
              {agentLogs.length === 0 ? (
                <p className="text-slate-600">Belum ada log. Jalankan generation untuk melihat stream dan alasan diagnostik.</p>
              ) : (
                agentLogs.map((line, index) => (
                  <p key={`${index}-${line.slice(0, 24)}`} className="whitespace-pre-wrap break-words">{line}</p>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Skills · {activeSkillIds.length}/{skills.length} aktif</h3>
          {skills.length === 0 && <p className="muted text-[11px]">Belum ada skill. Tambahkan aturan editing yang bisa dipakai ulang.</p>}
          <ul className="max-h-56 space-y-1.5 overflow-auto">
            {skills.map((skill) => (
              <li key={skill.id} className={`rounded-md border p-2 ${activeSkillIds.includes(skill.id) ? 'border-violet-700 bg-violet-950/30' : 'border-slate-800'}`}>
                <div className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={activeSkillIds.includes(skill.id)}
                    onChange={() => onToggleSkill(skill.id)}
                    className="mt-0.5 accent-violet-500"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-medium" title={skill.name}>
                      {skill.name}
                      {skill.builtin && <span className="ml-1 rounded bg-indigo-900/70 px-1 py-0.5 text-[8px] uppercase tracking-wide text-indigo-200">built-in</span>}
                    </p>
                    {skill.description && <p className="muted truncate text-[10px]" title={skill.description}>{skill.description}</p>}
                    <p className="mt-0.5 line-clamp-2 text-[10px] text-slate-500" title={skill.rule}>{skill.rule}</p>
                  </div>
                  {!skill.builtin && (
                    <div className="flex flex-col items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Edit skill ${skill.name}`}
                        onClick={() => openSkillModal(skill)}
                        className="text-[10px] text-slate-500 hover:text-violet-300"
                      >
                        ✎
                      </button>
                      <button
                        type="button"
                        aria-label={`Hapus skill ${skill.name}`}
                        onClick={() => onDeleteSkill(skill.id)}
                        className="text-[10px] text-slate-500 hover:text-red-400"
                      >
                        ✕
                      </button>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {showModal && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-label="Add Skill">
          <form onSubmit={saveSkill} className="panel w-full max-w-lg p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-semibold">{editingId ? 'Edit Skill' : 'Add Skill'}</h3>
              <button type="button" onClick={closeSkillModal} className="text-slate-400 hover:text-white">✕</button>
            </div>
            <label className="mb-3 block text-xs">
              Nama skill
              <input value={name} onChange={(event) => setName(event.target.value)} required placeholder="Hook 3 detik" className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm" />
            </label>
            <label className="mb-3 block text-xs">
              Deskripsi singkat
              <input value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Hook cepat dengan zoom" className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm" />
            </label>
            <label className="mb-3 block text-xs">
              Aturan / prompt editing
              <textarea value={rule} onChange={(event) => setRule(event.target.value)} required rows={4} placeholder="Selalu buat 3 detik pertama dengan potongan cepat, caption kuning bold, dan zoom 8%." className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm" />
            </label>
            {skillError && <p className="mb-2 rounded border border-red-900 bg-red-950/40 p-2 text-[11px] text-red-300">{skillError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={closeSkillModal} className="rounded-lg bg-slate-800 px-3 py-2 text-xs">Batal</button>
              <button type="submit" disabled={savingSkill} className="rounded-lg bg-violet-600 px-3 py-2 text-xs font-medium disabled:opacity-50">{savingSkill ? 'Menyimpan…' : editingId ? 'Simpan Perubahan' : 'Simpan Skill'}</button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
