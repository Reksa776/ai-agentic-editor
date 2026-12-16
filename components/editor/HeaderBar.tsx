'use client';
import { useState } from 'react';
import Icon from './Icon';

type Props = {
  projectName: string;
  user: { email: string; name?: string };
  onLogout: () => void;
};

export default function HeaderBar({ projectName, user, onLogout }: Props) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-700/70 bg-white/80 backdrop-blur-xl">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-5 py-3">
        <a href="/" className="mr-1 flex items-center gap-2.5 text-lg font-semibold tracking-tight" aria-label="Kembali ke daftar project">
          <span className="grid h-9 w-9 place-items-center rounded-full bg-gradient-to-br from-blue-600 to-violet-500 text-white"><Icon name="play" className="h-4 w-4" /></span>
          <span className="hidden sm:inline">Video Studio</span>
        </a>
        <a href="/" className="rounded-full border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800">← Semua project</a>
        {projectName && <span className="min-w-0 max-w-[40vw] truncate text-base font-medium text-slate-200" title={projectName}>{projectName}</span>}
        <div className="ml-auto flex items-center gap-2">
          <span className="hidden text-sm text-slate-400 md:inline">{user.name || user.email}</span>
          <button type="button" onClick={onLogout} className="px-4 py-2 text-sm text-slate-400 hover:bg-slate-800 hover:text-slate-50">Keluar</button>
        </div>
      </div>
    </header>
  );
}
