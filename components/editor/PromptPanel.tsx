'use client';
import { useState } from 'react';
import Icon from './Icon';
import type { Skill, VoiceOverSettings } from './types';
import { STYLE_PRESET_CATALOG, type StylePreset } from '@/lib/style-presets';

type Props = {
  skills: Skill[];
  activeSkillIds: string[];
  generating: boolean;
  generationStatus: string;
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
  direction: string;
  onDirectionChange: (value: string) => void;
};

const SOURCE_LABEL: Record<NonNullable<Skill['source']>, string> = {
  builtin: 'Bawaan',
  file: 'SKILL.md',
  custom: 'Kustom',
};

const field = 'w-full border border-slate-700 bg-slate-950 px-4 py-3 text-sm placeholder:text-slate-500 disabled:opacity-50';

export default function PromptPanel({
  skills, activeSkillIds, generating, generationStatus, useAgent, voiceover, onVoiceoverChange, stylePreset,
  onStylePresetChange, onToggleSkill, onCreateSkill, onUpdateSkill, onDeleteSkill, onSend, onUseAgentChange, direction, onDirectionChange,
}: Props) {
  const [draft, setDraft] = useState('');
  const [sent, setSent] = useState('');
  const [managing, setManaging] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [rule, setRule] = useState('');
  const [skillError, setSkillError] = useState('');
  const [savingSkill, setSavingSkill] = useState(false);
  const activePreset = STYLE_PRESET_CATALOG.find((preset) => preset.value === stylePreset);
  const activeSkills = skills.filter((skill) => activeSkillIds.includes(skill.id));

  function submit(event?: React.FormEvent) {
    event?.preventDefault();
    const text = draft.trim();
    if (!text || generating) return;
    setSent(text);
    onSend(text);
  }

  function openForm(skill?: Skill) {
    setEditingId(skill?.id ?? null);
    setName(skill?.name ?? '');
    setDescription(skill?.description ?? '');
    setRule(skill?.rule ?? '');
    setSkillError('');
    setFormOpen(true);
  }

  async function saveSkill(event: React.FormEvent) {
    event.preventDefault();
    setSavingSkill(true);
    setSkillError('');
    try {
      const input = { name: name.trim(), description: description.trim(), rule: rule.trim() };
      if (editingId) await onUpdateSkill({ id: editingId, ...input });
      else await onCreateSkill(input);
      setFormOpen(false);
    } catch (error) {
      setSkillError(error instanceof Error ? error.message : String(error));
    } finally {
      setSavingSkill(false);
    }
  }

  return (
    <section className="panel p-6 sm:p-8">
      <form onSubmit={submit}>
        {/* Chat thread: what was sent and what the AI is doing. */}
        <div className="mb-5 space-y-3">
          <div className="flex gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-blue-600 to-violet-500 text-white"><Icon name="sparkles" className="h-5 w-5" /></span>
            <p className="rounded-3xl rounded-tl-md bg-slate-900 px-5 py-3 text-base text-slate-200">Hai! Video apa yang mau kita buat? Ceritakan topik, durasi, dan suasananya. Kamu juga bisa menulis arahan editing sendiri di bawah.</p>
          </div>
          {sent && (
            <div className="flex justify-end">
              <p className="max-w-[85%] whitespace-pre-wrap rounded-3xl rounded-tr-md bg-blue-600 px-5 py-3 text-base text-white">{sent}</p>
            </div>
          )}
          {sent && (generating || generationStatus) && (
            <div className="flex gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-blue-600 to-violet-500 text-white"><Icon name="sparkles" className="h-5 w-5" /></span>
              <p className="rounded-3xl rounded-tl-md bg-slate-900 px-5 py-3 text-base text-slate-200">{generating ? (generationStatus || 'Siap, aku mulai menyusun 2 versi videonya…') : generationStatus}</p>
            </div>
          )}
        </div>

        <div className="rounded-[28px] border border-slate-700 bg-white p-2 shadow-sm focus-within:border-blue-500">
          <textarea
            id="brief"
            aria-label="Brief video"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submit();
              }
            }}
            rows={3}
            disabled={generating}
            placeholder="Contoh: Video 40 detik tentang asal-usul nama Jakarta, gaya cerita santai, ditutup ajakan follow."
            className="w-full resize-none border-0 bg-transparent px-4 pb-1 pt-3 text-base leading-relaxed outline-none"
          />
          <div className="flex items-center justify-between gap-3 px-2 pb-1">
            <label className="flex cursor-pointer items-center gap-2 px-2 text-base text-slate-300">
              <input
                type="checkbox"
                checked={voiceover.enabled}
                onChange={(event) => onVoiceoverChange({ ...voiceover, enabled: event.target.checked })}
                className="h-5 w-5 accent-blue-500"
              />
              Voice over (VO)
            </label>
            <button
              type="submit"
              disabled={generating || !draft.trim()}
              aria-label="Buat video"
              className="flex items-center gap-2 bg-blue-600 px-6 py-2.5 text-base font-semibold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {generating ? 'Membuat…' : 'Kirim'}
              <Icon name="play" className="h-4 w-4" />
            </button>
          </div>
        </div>
        <p className="mt-2 text-center text-sm text-slate-500">Enter untuk kirim · Shift + Enter baris baru · hasilnya selalu 2 versi</p>

        {voiceover.enabled && (
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <label className="block text-base text-slate-400">
              Bahasa VO
              <select aria-label="Bahasa voice over" value={voiceover.language} onChange={(event) => onVoiceoverChange({ ...voiceover, language: event.target.value as VoiceOverSettings['language'] })} className={`${field} mt-1`}>
                <option value="id">Indonesia</option>
                <option value="en">English</option>
              </select>
            </label>
            <label className="block text-base text-slate-400">
              Gaya suara
              <select value={voiceover.style} onChange={(event) => onVoiceoverChange({ ...voiceover, style: event.target.value as VoiceOverSettings['style'] })} className={`${field} mt-1`}>
                <option value="hangat">Hangat</option>
                <option value="energik">Energik</option>
                <option value="formal">Formal</option>
              </select>
            </label>
          </div>
        )}

        <label className="mt-5 block text-base font-medium text-slate-200">
          Arahan edit custom <span className="font-normal text-slate-500">(opsional, tanpa nomor gaya)</span>
          <textarea
            value={direction}
            onChange={(event) => onDirectionChange(event.target.value)}
            disabled={generating}
            rows={3}
            placeholder="Tulis gaya editing sesukamu. Contoh: potong cepat tiap 2 detik, caption kuning besar di tengah, pakai whoosh tiap ganti adegan, logo muncul di akhir."
            className={`${field} mt-2 resize-y text-base`}
          />
        </label>

        <details className="mt-4 rounded-2xl border border-slate-700">
          <summary className="flex items-center gap-2 px-5 py-3 text-base font-medium">
            <span className="chev text-slate-500">›</span> Pilih gaya video
            <span className="ml-auto text-sm font-normal text-slate-500">{activeSkills.length ? `${activeSkills.length} dipilih` : 'otomatis'}</span>
          </summary>
        <div className="border-t border-slate-800 p-5">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-sm font-medium text-slate-300">Gaya (skill)</span>
            <button type="button" onClick={() => setManaging(true)} className="text-xs text-blue-300 hover:text-blue-200">Kelola</button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {skills.map((skill) => {
              const active = activeSkillIds.includes(skill.id);
              return (
                <button
                  key={skill.id}
                  type="button"
                  onClick={() => onToggleSkill(skill.id)}
                  title={skill.description || skill.name}
                  aria-pressed={active}
                  className={`max-w-full truncate rounded-full border px-4 py-2 text-sm transition-colors ${
                    active ? 'border-blue-500 bg-blue-600 text-white' : 'border-slate-700 text-slate-300 hover:border-slate-500'
                  }`}
                >
                  {skill.name}
                </button>
              );
            })}
          </div>
          <p className="mt-1.5 text-xs text-slate-500">
            {activeSkills.length
              ? `${activeSkills.length} gaya aktif — Claude wajib mengikuti ritme, layout, dan caption-nya.`
              : 'Tidak ada gaya dipilih — Claude bebas menentukan gaya.'}
          </p>
        </div>
        </details>
        <details className="mt-3 rounded-2xl border border-slate-700">
          <summary className="flex items-center gap-2 px-5 py-3 text-base font-medium">
            <span className="chev text-slate-500">›</span> Pengaturan lanjutan
          </summary>
          <div className="space-y-3 border-t border-slate-800 p-3">
            <label className="block text-xs text-slate-400">
              Preset tempo
              <select value={stylePreset} onChange={(event) => onStylePresetChange(event.target.value as StylePreset)} disabled={generating} className={`${field} mt-1 py-1.5 text-xs`}>
                {STYLE_PRESET_CATALOG.map((preset) => <option key={preset.value} value={preset.value}>{preset.label}</option>)}
              </select>
              {activePreset && <span className="mt-1 block text-xs text-slate-500">{activePreset.description}</span>}
            </label>
            <label className="block text-xs text-slate-400">
              Gaya suara
              <select
                value={voiceover.style}
                onChange={(event) => onVoiceoverChange({ ...voiceover, style: event.target.value as VoiceOverSettings['style'] })}
                disabled={!voiceover.enabled}
                className={`${field} mt-1 py-1.5 text-xs`}
              >
                <option value="hangat">Hangat</option>
                <option value="energik">Energik</option>
                <option value="formal">Formal</option>
              </select>
            </label>
            <label className="block text-xs text-slate-400">
              Naskah sendiri (opsional)
              <textarea
                value={voiceover.script}
                onChange={(event) => onVoiceoverChange({ ...voiceover, script: event.target.value })}
                disabled={!voiceover.enabled}
                rows={3}
                placeholder="Kosongkan agar AI menulis naskah dari brief."
                className={`${field} mt-1 resize-y text-xs`}
              />
            </label>
            <label className="flex items-start gap-2 text-xs text-slate-400">
              <input type="checkbox" checked={useAgent} onChange={(event) => onUseAgentChange(event.target.checked)} className="mt-0.5 h-4 w-4 accent-blue-500" />
              <span>Pakai Claude sebagai sutradara. Kalau dimatikan, video disusun otomatis tanpa AI.</span>
            </label>
          </div>
        </details>

      </form>

      {managing && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-50/30 backdrop-blur-sm p-4" role="dialog" aria-modal="true" aria-label="Kelola skill">
          <div className="panel flex max-h-[85vh] w-full max-w-xl flex-col">
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
              <h3 className="text-sm font-semibold">{formOpen ? (editingId ? 'Edit skill' : 'Skill baru') : 'Skill'}</h3>
              <button type="button" onClick={() => { setManaging(false); setFormOpen(false); }} className="rounded px-2 py-1 text-sm text-slate-400 hover:bg-slate-800 hover:text-slate-50" aria-label="Tutup">✕</button>
            </div>

            {formOpen ? (
              <form onSubmit={saveSkill} className="space-y-3 overflow-auto p-4">
                <label className="block text-xs text-slate-400">
                  Nama
                  <input value={name} onChange={(event) => setName(event.target.value)} required className={`${field} mt-1`} />
                </label>
                <label className="block text-xs text-slate-400">
                  Deskripsi singkat
                  <input value={description} onChange={(event) => setDescription(event.target.value)} className={`${field} mt-1`} />
                </label>
                <label className="block text-xs text-slate-400">
                  Aturan gaya
                  <textarea value={rule} onChange={(event) => setRule(event.target.value)} required rows={7} placeholder="Mis. ganti visual tiap 2 detik, caption 3 kata kuning tebal di 70% tinggi, karakter masuk dari kanan." className={`${field} mt-1 resize-y`} />
                </label>
                {skillError && <p className="rounded-md border border-red-900 bg-red-950/40 p-2 text-xs text-red-300">{skillError}</p>}
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setFormOpen(false)} className="rounded-md px-3 py-2 text-xs text-slate-300 hover:bg-slate-800">Batal</button>
                  <button type="submit" disabled={savingSkill} className="rounded-md bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50">{savingSkill ? 'Menyimpan…' : 'Simpan'}</button>
                </div>
              </form>
            ) : (
              <>
                <ul className="divide-y divide-slate-800 overflow-auto">
                  {skills.map((skill) => (
                    <li key={skill.id} className="flex items-start gap-3 px-4 py-3">
                      <input type="checkbox" checked={activeSkillIds.includes(skill.id)} onChange={() => onToggleSkill(skill.id)} className="mt-1 h-4 w-4 accent-blue-500" aria-label={`Aktifkan ${skill.name}`} />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm">
                          {skill.name}
                          <span className="ml-2 rounded bg-slate-800 px-1.5 py-px text-xs text-slate-400">{SOURCE_LABEL[skill.source || 'custom']}</span>
                        </p>
                        {skill.description && <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">{skill.description}</p>}
                      </div>
                      {skill.source === 'custom' && (
                        <div className="flex shrink-0 gap-1">
                          <button type="button" onClick={() => openForm(skill)} className="rounded px-2 py-1 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-50">Edit</button>
                          <button type="button" onClick={() => onDeleteSkill(skill.id)} className="rounded px-2 py-1 text-xs text-slate-400 hover:bg-red-950 hover:text-red-300">Hapus</button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
                <div className="flex items-center justify-between gap-3 border-t border-slate-800 px-4 py-3">
                  <p className="text-xs text-slate-500">Skill SKILL.md dibaca dari folder <code>.claude/skills/</code>.</p>
                  <button type="button" onClick={() => openForm()} className="shrink-0 rounded-md bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-500">Skill baru</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
