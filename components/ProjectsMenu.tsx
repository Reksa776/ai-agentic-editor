'use client';
import { useCallback, useEffect, useState } from 'react';
import Icon from './editor/Icon';
import type { ProjectSummary } from './editor/types';

function formatDate(value?: string) {
  if (!value) return 'Belum diedit';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function ProjectsMenu({ user }: { user: { email: string; name?: string } }) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [toDelete, setToDelete] = useState<ProjectSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  const refresh = useCallback(async () => {
    const response = await fetch('/api/projects');
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Gagal memuat project (${response.status})`);
    setProjects(data.projects || []);
  }, []);

  useEffect(() => { refresh().catch((caught) => { setProjects([]); setError(caught instanceof Error ? caught.message : String(caught)); }); }, [refresh]);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    const label = name.trim();
    if (!label || creating) return;
    setCreating(true);
    setError('');
    try {
      const response = await fetch('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: label }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Gagal membuat project.');
      window.location.assign(`/project/${data.project.id}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setCreating(false);
    }
  }

  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true);
    setError('');
    try {
      const response = await fetch(`/api/projects/${toDelete.id}`, { method: 'DELETE' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Gagal menghapus project.');
      if (window.localStorage.getItem('ai-editor-project') === toDelete.id) window.localStorage.removeItem('ai-editor-project');
      setToDelete(null);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setDeleting(false);
    }
  }

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    window.location.assign('/login');
  }

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-slate-700/70 bg-white/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-5 py-3">
          <span className="flex items-center gap-2.5 text-lg font-semibold tracking-tight">
            <span className="grid h-9 w-9 place-items-center rounded-full bg-gradient-to-br from-blue-600 to-violet-500 text-white"><Icon name="play" className="h-4 w-4" /></span>
            Video Studio
          </span>
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden text-sm text-slate-400 md:inline">{user.name || user.email}</span>
            <button type="button" onClick={logout} className="px-4 py-2 text-sm text-slate-400 hover:bg-slate-800 hover:text-slate-50">Keluar</button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 pb-24">
        <section className="pb-10 pt-14 text-center sm:pt-20">
          <h1 className="hero-title">Pilih project<br /><span className="hero-accent">atau mulai yang baru.</span></h1>
          <p className="muted mx-auto mt-5 max-w-xl text-lg">Setiap project menyimpan footage, aset, dan hasil videonya sendiri.</p>
        </section>

        <form onSubmit={create} className="panel mx-auto flex max-w-2xl flex-col gap-3 p-4 sm:flex-row">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={80}
            placeholder="Nama project baru, mis. Promo Ramadan"
            aria-label="Nama project baru"
            className="flex-1 border border-slate-700 bg-slate-950 px-5 py-3 text-base"
          />
          <button type="submit" disabled={creating || !name.trim()} className="bg-blue-600 px-8 py-3 text-base font-semibold text-white hover:bg-blue-500 disabled:opacity-50">
            {creating ? 'Membuat…' : '+ Tambah project'}
          </button>
        </form>
        {error && <p role="alert" className="mx-auto mt-4 max-w-2xl rounded-2xl border border-red-900 bg-red-950 p-3 text-center text-base text-red-300">{error}</p>}

        <section className="mt-14">
          {projects === null ? (
            <p className="py-16 text-center text-lg text-slate-500">Memuat project…</p>
          ) : projects.length === 0 ? (
            <div className="panel mx-auto max-w-2xl border-dashed p-10 text-center">
              <p className="text-lg font-medium">Belum ada project</p>
              <p className="muted mt-1 text-base">Buat project pertamamu di kolom di atas.</p>
            </div>
          ) : (
            <>
              <h2 className="mb-5 text-2xl font-semibold tracking-tight">Project kamu <span className="text-lg font-normal text-slate-500">· {projects.length}</span></h2>
              <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {projects.map((project) => (
                  <li key={project.id} className="panel group relative flex flex-col p-6 transition-shadow hover:shadow-xl">
                    <a href={`/project/${project.id}`} className="flex-1 rounded-2xl outline-offset-4" aria-label={`Buka project ${project.name}`}>
                      <span className="mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-blue-950 text-blue-600"><Icon name="film" /></span>
                      <span className="block break-words text-xl font-semibold leading-snug">{project.name}</span>
                      <span className="mt-1 block text-sm text-slate-500">
                        {formatDate(project.updatedAt)} · {project.clipCount ? `${project.clipCount} klip` : 'belum ada footage'}
                      </span>
                    </a>
                    <div className="mt-5 flex items-center gap-2">
                      <a href={`/project/${project.id}`} className="flex-1 rounded-full bg-blue-600 px-5 py-3 text-center text-base font-semibold text-white hover:bg-blue-500">Buka</a>
                      <button
                        type="button"
                        onClick={() => { setError(''); setToDelete(project); }}
                        aria-label={`Hapus project ${project.name}`}
                        className="border border-slate-700 px-4 py-3 text-base text-red-300 hover:bg-red-950"
                      >
                        Hapus
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </main>

      {toDelete && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-50/30 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Hapus project">
          <div className="panel w-full max-w-md p-8">
            <h3 className="text-2xl font-semibold">Hapus project ini?</h3>
            <p className="mt-3 text-base text-slate-300">
              <strong>{toDelete.name}</strong> akan dihapus permanen beserta footage, aset, voice over, dan semua hasil videonya. Ini tidak bisa dibatalkan.
            </p>
            <div className="mt-7 flex justify-end gap-3">
              <button type="button" onClick={() => setToDelete(null)} disabled={deleting} className="border border-slate-700 px-6 py-3 text-base hover:bg-slate-800">Batal</button>
              <button type="button" onClick={confirmDelete} disabled={deleting} className="bg-rose-700 px-6 py-3 text-base font-semibold text-white hover:bg-rose-600 disabled:opacity-50">
                {deleting ? 'Menghapus…' : 'Ya, hapus'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
