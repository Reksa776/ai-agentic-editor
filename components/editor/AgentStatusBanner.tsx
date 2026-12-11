'use client';
import type { AgentStatus } from './types';

type Meta = {
  label: string;
  badge: string;
  description: string;
  tone: string;
  dot: string;
};

const META: Record<AgentStatus, Meta> = {
  idle: {
    label: 'AI Director idle',
    badge: 'idle',
    description: 'Siap. Status koneksi Claude Code dan alasan diagnostik akan tampil setelah process generation dijalankan.',
    tone: 'border-slate-700 bg-slate-950/60 text-slate-300',
    dot: 'bg-slate-500',
  },
  claude_generating: {
    label: 'Generating with Claude Code…',
    badge: 'running',
    description: 'Proses `claude` CLI + MCP video-editor sedang berjalan. Log stream di bawah menunjukkan progresnya.',
    tone: 'border-violet-700 bg-violet-950/30 text-violet-200',
    dot: 'bg-violet-400 animate-pulse',
  },
  claude_connected: {
    label: 'Claude Code Terhubung',
    badge: 'connected',
    description: 'Claude Code CLI berhasil dieksekusi dan selesai dengan exit code 0. Opsi dihasilkan oleh AI Director.',
    tone: 'border-emerald-800 bg-emerald-950/30 text-emerald-200',
    dot: 'bg-emerald-400',
  },
  claude_disconnected: {
    label: 'Claude Code Tidak Terhubung',
    badge: 'failed',
    description: 'Claude Code CLI gagal spawn, keluar non-zero, timeout, atau setup MCP/CLI tidak valid. Detail penyebab ada di bawah.',
    tone: 'border-red-800 bg-red-950/30 text-red-200',
    dot: 'bg-red-500',
  },
  fallback_local: {
    label: 'Claude Code Tidak Terhubung · Fallback Lokal',
    badge: 'fallback',
    description: 'Claude Code tidak tersedia atau gagal, jadi opsi yang gagal dibuat dengan edit lokal deterministik. Detail penyebab ada di bawah.',
    tone: 'border-amber-800 bg-amber-950/25 text-amber-200',
    dot: 'bg-amber-400',
  },
};

type Props = {
  status: AgentStatus;
  reason?: string;
  generating?: boolean;
  className?: string;
};

export default function AgentStatusBanner({ status, reason, generating, className = '' }: Props) {
  const effective: AgentStatus = generating && status !== 'claude_generating' ? 'claude_generating' : status;
  const meta = META[effective] || META.idle;
  const showReason = Boolean(reason) || effective === 'claude_disconnected' || effective === 'fallback_local';

  return (
    <div className={`rounded-lg border p-3 ${meta.tone} ${className}`} role="status" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`h-2 w-2 shrink-0 rounded-full ${meta.dot}`} aria-hidden />
        <span className="text-xs font-semibold">{meta.label}</span>
        <span className="rounded border border-current/30 px-1.5 py-0.5 text-[9px] uppercase tracking-wide opacity-70">
          {meta.badge}
        </span>
      </div>
      <p className="mt-1 text-[11px] leading-relaxed opacity-85">{meta.description}</p>
      {showReason && (
        <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border border-black/30 bg-black/30 p-2 font-mono text-[10px] leading-relaxed">
          {reason || 'Tidak ada detail diagnostik yang dikembalikan oleh backend.'}
        </pre>
      )}
    </div>
  );
}
