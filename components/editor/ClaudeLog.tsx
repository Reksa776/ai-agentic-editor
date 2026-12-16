'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AgentStatus } from './types';

/** One raw event as delivered by SSE or `GET /agent-log`: the SSE event name plus its payload. */
export type RawLogEvent = { kind: string; at: number; entry: unknown };

type Tone = 'step' | 'tool' | 'say' | 'think' | 'ok' | 'warn' | 'error' | 'info';
type Row = { id: string; at: number; tone: Tone; label?: string; title: string; detail?: string; verbose?: boolean };

const TOOL_PREFIX = 'mcp__video-editor__';
const TOOL_NAMES: Record<string, string> = {
  get_project_context: 'Membaca project',
  get_brief: 'Membaca brief lengkap',
  list_raw_assets: 'Melihat library aset',
  add_motion_graphic: 'Tambah grafis',
  add_cartoon_animation: 'Tambah kartun',
  add_sfx: 'Tambah SFX',
  review_edit: 'Review variasi',
  update_overlay: 'Ubah layer',
  remove_overlay: 'Hapus layer',
  generate_captions: 'Buat caption',
  remove_silences: 'Buang jeda',
  cut_video_segment: 'Potong video',
  insert_broll: 'Sisip B-roll',
  apply_zoom_effect: 'Zoom klip',
};

const sec = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(1)}s` : '');
const quote = (value: unknown, max = 40) =>
  typeof value === 'string' && value.trim() ? `“${value.trim().length > max ? `${value.trim().slice(0, max - 1)}…` : value.trim()}”` : '';
const clip = (value: string, max = 400) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);

/** Short human summary of a tool call's arguments. */
function toolSummary(name: string, input: Record<string, any>): string {
  switch (name) {
    case 'add_motion_graphic':
      return [input.preset, quote(input.text), sec(input.startSec) && `@ ${sec(input.startSec)}`].filter(Boolean).join(' · ');
    case 'add_cartoon_animation':
      return [
        input.preset,
        [input.character, input.pose, input.expression].filter(Boolean).join(' / '),
        quote(input.text, 30),
        input.keyframes?.length ? `${input.keyframes.length} keyframe` : '',
        sec(input.startSec) && `@ ${sec(input.startSec)}`,
      ].filter(Boolean).join(' · ');
    case 'add_sfx':
      return [input.assetId || input.role, sec(input.startSec) && `@ ${sec(input.startSec)}`].filter(Boolean).join(' · ');
    case 'update_overlay':
      return Object.keys(input).filter((key) => key !== 'projectId' && key !== 'clipId').join(', ');
    case 'remove_overlay':
      return `${Array.isArray(input.clipIds) ? input.clipIds.length : 0} layer`;
    case 'list_raw_assets':
      return [input.kind, input.role].filter(Boolean).join(' · ');
    case 'generate_captions':
      return input.style || '';
    default:
      return '';
  }
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((part: any) => (typeof part?.text === 'string' ? part.text : '')).join(' ');
  return '';
}

function firstLine(value: string) {
  return value.split('\n').find((line) => line.trim())?.trim() || value.trim();
}

/** Turn raw SSE / stream-json events into readable rows. Pure, so it can be recomputed from history. */
export function buildRows(events: RawLogEvent[]): Row[] {
  const rows: Row[] = [];
  const toolNames = new Map<string, string>();
  let index = 0;
  const push = (row: Omit<Row, 'id'>) => rows.push({ ...row, id: `r${index++}` });

  for (const event of events) {
    const entry = event.entry as Record<string, any> | null;
    if (!entry || typeof entry !== 'object') continue;
    const at = event.at;
    const label = typeof entry.label === 'string' ? entry.label : undefined;

    if (event.kind === 'generation-progress') {
      if (entry.stage === 'complete') push({ at, tone: 'ok', title: String(entry.message || 'Selesai') });
      else if (entry.stage === 'error') push({ at, tone: 'error', title: firstLine(String(entry.message || 'Gagal')), detail: String(entry.message || '') });
      else if (entry.message) push({ at, tone: 'step', title: String(entry.message) });
      continue;
    }
    if (event.kind === 'agent-status') {
      const reason = typeof entry.reason === 'string' ? entry.reason : '';
      if (entry.status === 'claude_disconnected' || entry.status === 'fallback_local') {
        push({ at, tone: entry.status === 'fallback_local' ? 'warn' : 'error', title: firstLine(reason) || String(entry.status), detail: reason });
      } else if (reason) {
        push({ at, tone: 'info', title: firstLine(reason), detail: reason, verbose: true });
      }
      continue;
    }
    if (event.kind !== 'agent-log') continue;

    switch (entry.type) {
      case 'option-progress': {
        const tone: Tone = /fail|error/i.test(String(entry.stage)) ? 'error' : entry.stage === 'variety' ? (/lolos/.test(String(entry.message)) ? 'ok' : 'warn') : 'step';
        push({ at, tone, label, title: String(entry.message || entry.stage) });
        break;
      }
      case 'agent-progress': {
        const stage = String(entry.stage);
        if (stage === 'tool') break; // the tool_use row below already says this, with arguments
        const tone: Tone = stage === 'done' ? 'ok' : stage === 'failed' || stage === 'timeout' ? 'error' : stage === 'warning' ? 'warn' : 'info';
        push({ at, tone, label, title: String(entry.message || stage), verbose: stage === 'heartbeat' || stage === 'model' });
        break;
      }
      case 'system': {
        if (entry.subtype === 'init') {
          const mcp = Array.isArray(entry.mcp_servers) ? entry.mcp_servers.find((server: any) => server?.name === 'video-editor') : null;
          push({ at, tone: mcp && mcp.status !== 'connected' ? 'error' : 'info', label, title: `Claude siap${entry.model ? ` · ${entry.model}` : ''}${mcp ? ` · MCP ${mcp.status}` : ''}` });
        }
        break;
      }
      case 'assistant': {
        for (const part of Array.isArray(entry.message?.content) ? entry.message.content : []) {
          if (part?.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
            push({ at, tone: 'say', label, title: clip(part.text.trim(), 600) });
          } else if (part?.type === 'thinking' && typeof part.thinking === 'string' && part.thinking.trim()) {
            push({ at, tone: 'think', label, title: clip(part.thinking.trim(), 600), verbose: true });
          } else if (part?.type === 'tool_use' && typeof part.name === 'string') {
            const name = part.name.replace(TOOL_PREFIX, '');
            toolNames.set(String(part.id), name);
            const input = (part.input && typeof part.input === 'object' ? part.input : {}) as Record<string, any>;
            const summary = toolSummary(name, input);
            push({
              at,
              tone: 'tool',
              label,
              title: `${TOOL_NAMES[name] || name}${summary ? ` — ${summary}` : ''}`,
              detail: JSON.stringify(input, null, 2),
            });
          }
        }
        break;
      }
      case 'user': {
        for (const part of Array.isArray(entry.message?.content) ? entry.message.content : []) {
          if (part?.type !== 'tool_result') continue;
          const name = toolNames.get(String(part.tool_use_id)) || 'tool';
          const text = resultText(part.content);
          if (part.is_error) {
            push({ at, tone: 'error', label, title: `${TOOL_NAMES[name] || name} gagal: ${clip(firstLine(text), 200)}`, detail: text });
          } else if (name === 'review_edit') {
            try {
              const report = JSON.parse(text);
              const fixes = (report.issues || []).filter((issue: any) => issue.severity === 'fix');
              push({
                at,
                tone: fixes.length ? 'warn' : 'ok',
                label,
                title: fixes.length ? `Review: ${fixes.length} hal perlu diperbaiki` : 'Review: variasi sudah oke',
                detail: (report.issues || []).map((issue: any) => `• ${issue.message}`).join('\n') || undefined,
              });
            } catch {
              push({ at, tone: 'info', label, title: 'Review selesai', detail: text, verbose: true });
            }
          } else {
            push({ at, tone: 'info', label, title: `${TOOL_NAMES[name] || name} ✓`, detail: clip(text, 1500), verbose: true });
          }
        }
        break;
      }
      case 'result': {
        const turns = typeof entry.num_turns === 'number' ? `${entry.num_turns} langkah` : '';
        const duration = typeof entry.duration_ms === 'number' ? `${Math.round(entry.duration_ms / 1000)} detik` : '';
        const ok = entry.subtype === 'success' && !entry.is_error;
        push({
          at,
          tone: ok ? 'ok' : 'error',
          label,
          title: `${ok ? 'Claude selesai' : 'Claude berhenti'}${[turns, duration].filter(Boolean).length ? ` · ${[turns, duration].filter(Boolean).join(' · ')}` : ''}`,
          detail: typeof entry.result === 'string' ? entry.result : undefined,
        });
        break;
      }
      case 'text':
        if (typeof entry.text === 'string' && entry.text.trim()) push({ at, tone: 'info', label, title: clip(entry.text.trim(), 300), verbose: true });
        break;
      default:
        break;
    }
  }
  return rows;
}

const TONE: Record<Tone, { dot: string; text: string }> = {
  step: { dot: 'bg-blue-400', text: 'text-slate-200' },
  tool: { dot: 'bg-sky-400', text: 'text-slate-200' },
  say: { dot: 'bg-blue-300', text: 'text-blue-100' },
  think: { dot: 'bg-slate-600', text: 'text-slate-400 italic' },
  ok: { dot: 'bg-emerald-400', text: 'text-emerald-200' },
  warn: { dot: 'bg-amber-400', text: 'text-amber-200' },
  error: { dot: 'bg-red-400', text: 'text-red-200' },
  info: { dot: 'bg-slate-500', text: 'text-slate-400' },
};

const STATUS_TEXT: Record<AgentStatus, { label: string; tone: string }> = {
  idle: { label: 'Siap', tone: 'text-slate-400' },
  claude_generating: { label: 'Sedang bekerja', tone: 'text-blue-300' },
  claude_connected: { label: 'Selesai', tone: 'text-emerald-300' },
  claude_disconnected: { label: 'Gagal terhubung', tone: 'text-red-300' },
  fallback_local: { label: 'Pakai fallback lokal', tone: 'text-amber-300' },
};

function clock(ms: number) {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

type Props = { events: RawLogEvent[]; status: AgentStatus; reason: string; running: boolean };

export default function ClaudeLog({ events, status, reason, running }: Props) {
  const [verbose, setVerbose] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const rows = useMemo(() => buildRows(events), [events]);
  const visible = verbose ? rows : rows.filter((row) => !row.verbose);
  const startedAt = events[0]?.at ?? 0;
  const toolCount = rows.filter((row) => row.tone === 'tool').length;
  const effective: AgentStatus = running && status !== 'claude_generating' ? 'claude_generating' : status;
  const meta = STATUS_TEXT[effective] || STATUS_TEXT.idle;

  useEffect(() => {
    const element = scroller.current;
    if (element && stick.current) element.scrollTop = element.scrollHeight;
  }, [visible.length]);

  async function copyAll() {
    const text = rows.map((row) => `[${clock(row.at - startedAt)}]${row.label ? ` ${row.label}` : ''} ${row.title}${row.detail ? `\n${row.detail}` : ''}`).join('\n');
    await navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <section className="flex min-h-0 flex-col">
      <header className="flex items-center gap-3 border-b border-slate-800 px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">Log Claude</h2>
          <p className={`truncate text-xs ${meta.tone}`}>
            {running && <span className="mr-1.5 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-blue-400 align-middle" />}
            {meta.label}{toolCount ? ` · ${toolCount} aksi` : ''}
          </p>
        </div>
        <div className="flex rounded-md border border-slate-700 p-0.5 text-xs">
          <button type="button" onClick={() => setVerbose(false)} className={`rounded px-2 py-1 ${!verbose ? 'bg-slate-800 text-slate-100' : 'text-slate-400'}`}>Ringkas</button>
          <button type="button" onClick={() => setVerbose(true)} className={`rounded px-2 py-1 ${verbose ? 'bg-slate-800 text-slate-100' : 'text-slate-400'}`}>Detail</button>
        </div>
        <button type="button" onClick={copyAll} disabled={!rows.length} className="rounded-md border border-slate-700 px-2 py-1.5 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-40">
          {copied ? 'Tersalin' : 'Salin'}
        </button>
      </header>

      <div
        ref={scroller}
        onScroll={(event) => {
          const element = event.currentTarget;
          stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < 40;
        }}
        className="max-h-[420px] min-h-[200px] flex-1 overflow-auto px-2 py-2 lg:h-0 lg:max-h-none"
      >
        {visible.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-slate-500">
            {effective === 'claude_disconnected' && reason ? reason : 'Belum ada aktivitas. Log muncul di sini saat video dibuat.'}
          </p>
        ) : (
          <ol className="space-y-0.5">
            {visible.map((row) => {
              const tone = TONE[row.tone];
              const expanded = open === row.id;
              return (
                <li key={row.id}>
                  <button
                    type="button"
                    disabled={!row.detail}
                    onClick={() => setOpen(expanded ? null : row.id)}
                    className="flex w-full items-start gap-2 rounded-md px-2 py-1 text-left hover:bg-slate-900 disabled:cursor-default disabled:hover:bg-transparent"
                  >
                    <span className="w-10 shrink-0 pt-px font-mono text-xs text-slate-600">{clock(row.at - startedAt)}</span>
                    <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${tone.dot}`} />
                    {row.label && <span className="shrink-0 rounded bg-slate-800 px-1.5 py-px text-xs text-slate-300">{row.label}</span>}
                    <span className={`min-w-0 flex-1 whitespace-pre-wrap break-words text-xs leading-relaxed ${tone.text}`}>{row.title}</span>
                    {row.detail && <span className="shrink-0 pt-px text-xs text-slate-600">{expanded ? '−' : '+'}</span>}
                  </button>
                  {expanded && row.detail && (
                    <pre className="mb-1 ml-14 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md bg-slate-950 p-2 font-mono text-xs leading-relaxed text-slate-400">{row.detail}</pre>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </section>
  );
}
