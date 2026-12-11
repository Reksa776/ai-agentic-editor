'use client';
import { useState } from 'react';
import type { ProjectSummary } from './types';

type Props = {
  projects: ProjectSummary[];
  projectId: string;
  projectName: string;
  user: { email: string; name?: string };
  status: string;
  renderProgress: { percent: number; status: string } | null;
  downloadUrl: string | null;
  onSelectProject: (id: string) => void;
  onCreateProject: (name: string) => Promise<void>;
  onRender: () => void;
  onExportCapcut: (targetOs: 'linux' | 'windows') => void;
  exportStatus: string;
  onLogout: () => void;
};

export default function HeaderBar({
  projects, projectId, projectName, user, status, renderProgress, downloadUrl,
  onSelectProject, onCreateProject, onRender, onExportCapcut, exportStatus, onLogout,
}: Props) {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [targetOs, setTargetOs] = useState<'linux' | 'windows'>('linux');

  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    try {
      await onCreateProject(newName.trim());
      setNewName('');
      setCreating(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <header className="panel sticky top-2 z-30 flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="min-w-[190px]">
        <h1 className="text-lg font-bold leading-tight">AGENTIC <span className="text-violet-400">VIDEO STUDIO</span></h1>
        <p className="muted text-[11px]">Vertical editor · {projectName || 'no project'} · {status}</p>
      </div>

      <div className="flex flex-1 flex-wrap items-center gap-2">
        <label className="text-[11px] text-slate-400">
          Project
          <select
            value={projectId}
            onChange={(event) => onSelectProject(event.target.value)}
            className="ml-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-xs"
          >
            {projects.length === 0 && <option value="">Belum ada project</option>}
            {projects.map((project) => (
              <option key={project.id} value={project.id}>{project.name}</option>
            ))}
            {projectId && !projects.some((project) => project.id === projectId) && <option value={projectId}>{projectId}</option>}
          </select>
        </label>

        {creating ? (
          <form onSubmit={create} className="flex items-center gap-1">
            <input
              autoFocus
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              placeholder="Nama project baru"
              className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-xs"
            />
            <button type="submit" disabled={busy} className="rounded-lg bg-violet-600 px-2 py-2 text-xs disabled:opacity-50">Buat</button>
            <button type="button" onClick={() => setCreating(false)} className="rounded-lg bg-slate-800 px-2 py-2 text-xs">Batal</button>
          </form>
        ) : (
          <button type="button" onClick={() => setCreating(true)} className="rounded-lg border border-violet-700 px-2.5 py-2 text-xs text-violet-300 hover:bg-violet-950/40">
            + Project
          </button>
        )}

        {renderProgress && (
          <div className="flex min-w-[140px] items-center gap-2 rounded-lg border border-slate-700 px-2 py-1.5">
            <div className="h-1.5 w-24 overflow-hidden rounded bg-slate-800">
              <div className="h-full rounded bg-violet-500" style={{ width: `${renderProgress.percent}%` }} />
            </div>
            <span className="text-[10px] text-slate-400">{renderProgress.percent}%</span>
          </div>
        )}
        {downloadUrl && (
          <a href={downloadUrl} className="rounded-lg bg-emerald-700 px-2.5 py-2 text-xs font-medium hover:bg-emerald-600">Download MP4</a>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onRender}
          disabled={renderProgress !== null}
          className="rounded-lg bg-slate-700 px-2.5 py-2 text-xs hover:bg-slate-600 disabled:opacity-50"
        >
          Render timeline
        </button>
        <div className="flex items-center gap-1">
          <select
            aria-label="CapCut target OS"
            value={targetOs}
            onChange={(event) => setTargetOs(event.target.value as 'linux' | 'windows')}
            className="rounded-lg border border-slate-700 bg-slate-950 px-1.5 py-2 text-xs"
          >
            <option value="linux">Linux</option>
            <option value="windows">Windows</option>
          </select>
          <button type="button" onClick={() => onExportCapcut(targetOs)} className="rounded-lg bg-violet-600 px-2.5 py-2 text-xs hover:bg-violet-500">Export CapCut</button>
        </div>
        {exportStatus && <span className="max-w-[220px] truncate text-[10px] text-amber-300" title={exportStatus}>{exportStatus}</span>}

        <div className="flex items-center gap-2 border-l border-slate-700 pl-2">
          <div className="text-right">
            <p className="text-[11px] font-medium leading-tight">{user.name || user.email}</p>
            <p className="muted text-[10px] leading-tight">{user.email}</p>
          </div>
          <span className="grid h-8 w-8 place-items-center rounded-full bg-violet-700 text-xs font-bold uppercase">
            {(user.name || user.email).slice(0, 1)}
          </span>
          <button type="button" onClick={onLogout} className="rounded-lg border border-slate-700 px-2 py-2 text-xs text-slate-300 hover:bg-slate-800">Logout</button>
        </div>
      </div>
    </header>
  );
}
