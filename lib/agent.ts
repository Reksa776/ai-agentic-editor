import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { executableSearchPath, resolveExecutable } from './executables';
import { OVERLAY_AGENT_GUIDE } from './overlays';
import { HYPERFRAMES_AGENT_GUIDE, hyperframesLauncher } from './hyperframes';
import { projectsRoot } from './projects';

const MAX_CAPTURED_OUTPUT = 64_000;
const appendTail = (current: string, chunk: string) => `${current}${chunk}`.slice(-MAX_CAPTURED_OUTPUT);

/** Explicit Claude Code connection / generation states surfaced through the API and UI. */
export type AgentStatus =
  | 'idle'
  | 'claude_generating'
  | 'claude_connected'
  | 'claude_disconnected'
  | 'fallback_local';

export type AgentSkill = { name: string; rule: string; description?: string };

export type AgentRunOptions = {
  projectId: string;
  prompt: string;
  /** Per-option label used in progress logs, e.g. `Opsi 2`. */
  label?: string;
  skills?: AgentSkill[];
  referenceNotes?: string;
  /** The brief rejects cartoon/mascot styling: drop every cast requirement from the directives. */
  noCartoon?: boolean;
  timeoutMs?: number;
  /** Hard cap on agent turns so a single option cannot run away. */
  maxTurns?: number;
  /**
   * Kill the CLI when it produces no output at all for this long (`0` disables the stall watchdog).
   * This catches a hung gateway/MCP server without imposing a wall-clock limit on a healthy run.
   */
  stallTimeoutMs?: number;
  onLog?: (entry: unknown) => void;
};

export type AgentRunResult = {
  ok: boolean;
  status: Extract<AgentStatus, 'claude_connected' | 'claude_disconnected'>;
  /** Human-readable diagnostic explaining exactly why Claude Code succeeded or failed. */
  reason: string;
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  claudeBin?: string;
  error?: string;
  /** Status reported by Claude Code for the `video-editor` MCP server (connected, failed, needs-auth, …). */
  mcpStatus?: string;
  /** MCP tools that were called and returned a non-error result. */
  mcpTools?: string[];
  /** Non-fatal CLI/gateway warnings (e.g. DeepSeek `unrecognized_model`); never a connection failure. */
  warnings?: string[];
  /** Model reported by the CLI init event. */
  model?: string;
  /** Wall-clock duration of this option run. */
  durationMs?: number;
};

export type AgentAvailability = {
  available: boolean;
  status: Extract<AgentStatus, 'idle' | 'claude_disconnected'>;
  reason: string;
  claudeBin?: string;
};

class AgentConfigurationError extends Error {}

const MCP_TOOL_PREFIX = 'mcp__video-editor__';
/**
 * Options run until Claude Code finishes by default (`0` = no watchdog, no turn cap). A hard cap can
 * be put back with `AGENT_OPTION_TIMEOUT_MS` / `AGENT_MAX_TURNS` in `lib/options.ts`.
 */
export const DEFAULT_AGENT_TIMEOUT_MS = 0;
/**
 * A healthy option streams stream-json events continuously, so ten silent minutes means the run is
 * hung (gateway stopped answering, MCP server wedged) rather than just slow. A stalled run is killed
 * and reported with its own diagnostic; `AGENT_STALL_TIMEOUT_MS` overrides it, `0` disables it.
 */
export const DEFAULT_AGENT_STALL_TIMEOUT_MS = 10 * 60 * 1000;
/** How often a running option reports its elapsed time so long generations are easy to monitor. */
const HEARTBEAT_MS = 15_000;

/**
 * Injected into every Claude Code prompt. Built-in file tools are disabled with `--tools ""`, so the
 * agent must edit through the MCP server instead of exploring repository source (remotion/, lib/, …).
 */
/**
 * Concrete anti-monotony targets. Vague "vary it" advice produced 13 near-identical character clips
 * (same character, left/right ping-pong, idle/point only), so the limits are spelled out and
 * `review_edit` checks the same numbers on the server.
 */
const VARIETY_DIRECTIVE = [
  'Variety targets (checked by review_edit):',
  '- Something visible changes at least every 2.5s: a new layer, a pose/expression change, a keyframed move (x/y/scale/rotation) or a transition.',
  'CAST: - Cast: use at least 2 different characters across the video; never the same character + pose in two consecutive clips; use at least 4 different poses (run, jump, celebrate, wave, point, idle) and 3 expressions.',
  'CAST: - Character movement: most character clips longer than 2s need keyframes (walk in, hop, lean, push-in with scale) instead of standing still; do not just ping-pong between left and right.',
  '- Graphics: at least 5 different motion-graphic presets; never the same preset twice in a row; mix lanes (upper band, left column, right column, centre).',
  '- Backdrop: a new painted `scene` (or a camera move on the current one) every 4-7s, matching where the story is; never one backdrop for the whole video.',
  '- Opsi 1 and Opsi 2 must not share the same layer order, characters per beat or positions.',
].join('\n');

/** Remove the cast-specific lines (tagged CAST:/CARTOON_RULE:) when the brief rejects cartoons, and untag them otherwise. */
function castAware(text: string, noCartoon: boolean): string {
  return text
    .split('\n')
    .filter((line) => !(noCartoon && /^(?:'?)(?:CAST|CARTOON_RULE): /.test(line.trim())))
    .map((line) => line.replace(/^(\s*)(?:CAST|CARTOON_RULE): /, '$1'))
    .join('\n');
}

const EXECUTION_DIRECTIVE = [
  'Execution rules (no turn or tool-call limit; the edit must be complete, but stay on the MCP fast path):',
  '1. Your FIRST tool call must be mcp__video-editor__get_project_context. Built-in file tools are disabled — never attempt Read, Glob, Grep, Bash, ls/find or Task, and never explore repository source (remotion/, lib/, app/, components/, mcp-server/, node_modules/).',
  '2. Immediately after that single context call, apply the edit with mcp__video-editor__* tools. Read the brief excerpt first; if the prompt says the brief is longer, call get_brief for the missing section before deciding the structure.',
  '3. You are the creative director. When ACTIVE SKILLS are listed below they are binding: follow their look, rhythm (seconds per change), caption grammar, text lanes, layout and transitions, translated to the tools you have. The subject, wording and facts still come only from the brief — never copy a skill\'s example topic or lines.',
  '4. Before finishing call mcp__video-editor__review_edit. Fix every issue it lists (update_overlay / remove_overlay / add_*), then call it again until it reports ok or only minor notes remain.',
  '5. Only retry a failing tool once with a corrected argument.',
  '6. Finish with one short sentence (max 20 words). No step-by-step summary and no file listings.',
].join('\n');

/**
 * Claude Code receives the prompt as a single CLI argument, and Linux rejects an argument over
 * ~128 KB. Keep a safety margin and cut on a word boundary: the instruction to read the rest of a
 * long brief through `get_brief` is already in the prompt, so nothing important is assumed away.
 */
const MAX_PROMPT_ARG_CHARS = 110_000;
function clampPrompt(value: string): string {
  if (value.length <= MAX_PROMPT_ARG_CHARS) return value;
  const cut = value.slice(0, MAX_PROMPT_ARG_CHARS).replace(/\s+\S*$/, '');
  return `${cut}\n\n[… prompt context dipotong di ${MAX_PROMPT_ARG_CHARS} karakter agar tetap di bawah batas argumen CLI; brief lengkap tersedia lewat get_brief.]`;
}

/**
 * DeepSeek (and other Anthropic-compatible gateways) print a non-fatal warning when Claude Code does
 * not recognise the configured model, e.g. `[claude-code:unrecognized_model] {"model":"deepseek-v4.1-flash"}`.
 * The run still completes, so this is reported for visibility but never treated as a connection error.
 */
const PROXY_WARNING_PATTERN = /\[claude-code:[a-z0-9_]+\]/i;

const isProxyWarning = (line: string) => PROXY_WARNING_PATTERN.test(line);

/** Drop non-fatal proxy warnings so diagnostics only quote real failures. */
function withoutProxyWarnings(text: string): string {
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim() && !isProxyWarning(line))
    .join('\n');
}

/** Record a proxy warning once. Returns true when the line was a warning, so it is never a failure. */
function noteProxyWarning(tracker: StreamTracker, line: string): boolean {
  if (!isProxyWarning(line)) return false;
  const warning = line.trim().slice(0, 300);
  if (!tracker.warningKeys.has(warning)) {
    tracker.warningKeys.add(warning);
    tracker.warnings.push(warning);
  }
  return true;
}

/** Compact duration used by per-option progress logs and timeout diagnostics. */
export function formatAgentDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0s';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}m${seconds ? ` ${seconds}s` : ''}`;
}

/** Accumulates Claude Code `stream-json` events so success depends on real MCP work, not just exit code 0. */
type StreamTracker = {
  mcpStatus?: string;
  mcpConfigError?: string;
  failureDetail?: string;
  /** Model reported by the CLI init event (e.g. `deepseek-v4.1-flash`). */
  model?: string;
  /** Non-fatal CLI/gateway warnings kept for reporting only. */
  warnings: string[];
  warningKeys: Set<string>;
  toolUses: Map<string, string>;
  successfulTools: Set<string>;
};

const createStreamTracker = (): StreamTracker => ({
  warnings: [],
  warningKeys: new Set(),
  toolUses: new Map(),
  successfulTools: new Set(),
});

/** Capture the first explicit MCP connection failure reported in raw stdout/stderr. */
function noteMcpTextFailure(tracker: StreamTracker, text: string) {
  // A DeepSeek `unrecognized_model` warning is not an MCP failure even if its payload says "failed".
  if (noteProxyWarning(tracker, text)) return;
  if (tracker.failureDetail) return;
  const match = /CONNECTION_CLOSED|failed to connect|MCP server[^\n]{0,120}\b(?:failed|error|exited)\b/i.exec(text);
  if (!match) return;
  let detail = match[0].trim();
  try {
    const event = JSON.parse(text);
    const candidate = event?.message ?? event?.error ?? event?.result;
    if (typeof candidate === 'string') detail = candidate;
    else if (typeof candidate?.message === 'string') detail = candidate.message;
  } catch {
    // Plain-text stderr/stdout: the regex match is already readable.
  }
  tracker.failureDetail = detail.slice(0, 300);
}

/** Read MCP/model state plus tool calls from one stream event; returns newly seen MCP tool names. */
function trackStreamEvent(tracker: StreamTracker, event: unknown): string[] {
  const newTools: string[] = [];
  if (!event || typeof event !== 'object') return newTools;
  const record = event as Record<string, any>;
  if (record.type === 'system' && record.subtype === 'init') {
    if (typeof record.model === 'string' && record.model.trim()) tracker.model = record.model.trim();
    if (Array.isArray(record.mcp_servers)) {
      const server = record.mcp_servers.find((entry: any) => entry && entry.name === 'video-editor');
      if (server) tracker.mcpStatus = typeof server.status === 'string' ? server.status : 'unknown';
    }
    if (Array.isArray(record.mcp_server_errors)) {
      const configError = record.mcp_server_errors.find((entry: any) => entry && entry.name === 'video-editor');
      if (configError) {
        tracker.mcpConfigError = [configError.type, configError.message].filter(Boolean).join(': ') || 'konfigurasi ditolak';
      }
    }
  }
  const content = record.message?.content;
  if (!Array.isArray(content)) return newTools;
  for (const item of content) {
    if (!item || typeof item !== 'object') continue;
    if (item.type === 'tool_use' && typeof item.name === 'string' && item.name.startsWith(MCP_TOOL_PREFIX)) {
      const id = String(item.id);
      if (!tracker.toolUses.has(id)) newTools.push(item.name);
      tracker.toolUses.set(id, item.name);
    } else if (item.type === 'tool_result' && item.is_error !== true) {
      const toolName = tracker.toolUses.get(String(item.tool_use_id));
      if (toolName) tracker.successfulTools.add(toolName);
    }
  }
  return newTools;
}

/** Returns a specific reason when a zero-exit run did not actually edit through the MCP server. */
function describeUnverifiedConnection(tracker: StreamTracker): string | undefined {
  if (tracker.mcpConfigError) {
    return `MCP server \`video-editor\` ditolak karena konfigurasi tidak valid (${tracker.mcpConfigError}).`;
  }
  if (tracker.mcpStatus && tracker.mcpStatus !== 'connected') {
    return `MCP server \`video-editor\` tidak terhubung (status: ${tracker.mcpStatus}).`;
  }
  if (tracker.failureDetail) {
    return `Koneksi MCP server \`video-editor\` gagal: ${tracker.failureDetail}`;
  }
  if (!tracker.successfulTools.size) {
    const attempted = [...new Set(tracker.toolUses.values())];
    return attempted.length
      ? `Claude Code memanggil ${attempted.join(', ')}, tetapi tidak ada tool mcp__video-editor__* yang berhasil mengembalikan hasil.`
      : 'Claude Code tidak memanggil tool mcp__video-editor__* sama sekali.';
  }
  return undefined;
}

/** Keep only the last few meaningful lines so diagnostics stay readable in API responses and the UI. */
function tailLines(value: string, count = 8, maxChars = 1600): string {
  const lines = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return '';
  const tail = lines.slice(-count).join('\n');
  return tail.length > maxChars ? `…${tail.slice(-maxChars)}` : tail;
}

function describeExitFailure(input: {
  code: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  timeoutMs: number;
  elapsedMs: number;
  stdout: string;
  stderr: string;
  claudeBin: string;
  warnings?: string[];
}): string {
  // Proxy warnings are non-fatal: never quote them as the cause of a genuine failure.
  const stderr = withoutProxyWarnings(input.stderr);
  const stdout = withoutProxyWarnings(input.stdout);
  const stderrTail = tailLines(stderr);
  const stdoutTail = tailLines(stdout, 4, 800);
  const combined = `${stderr}\n${stdout}`;
  const details = [
    stderrTail && `stderr:\n${stderrTail}`,
    stdoutTail && `stdout (akhir):\n${stdoutTail}`,
  ].filter(Boolean).join('\n\n');
  const warningNote = input.warnings?.length
    ? `\n\nWarning non-fatal diabaikan (bukan penyebab kegagalan): ${input.warnings[0]}` +
      `${input.warnings.length > 1 ? ` (+${input.warnings.length - 1} lainnya)` : ''}`
    : '';

  const withDetails = (message: string) =>
    `${message}${warningNote}\n\n${details || 'Tidak ada output diagnostik lain dari CLI.'}`;

  if (input.timedOut) {
    return withDetails(
      `Claude Code CLI timeout setelah ${formatAgentDuration(input.elapsedMs)} ` +
      `(batas ${formatAgentDuration(input.timeoutMs)}) dan dihentikan. ` +
      `Periksa koneksi/gateway model (mis. DeepSeek), MCP server video-editor, ` +
      `atau naikkan AGENT_OPTION_TIMEOUT_MS.`,
    );
  }
  if (/requires?\s+--?verbose|--?verbose[^\n]*stream-json|stream-json[^\n]*--?verbose/i.test(combined)) {
    return withDetails(
      'Konfigurasi CLI tidak valid: `--output-format stream-json` memerlukan flag `--verbose`. ' +
      'Pastikan argumen runner memakai `claude -p <prompt> --verbose --output-format stream-json`.',
    );
  }
  if (/mcp/i.test(combined) && /(fail|error|enoent|not found|command not found|spawn|exited|invalid)/i.test(combined)) {
    return withDetails(
      'MCP server `video-editor` gagal start. Periksa `mcp-config.json` (command/args) dan dependensi MCP server.',
    );
  }
  if (/(invalid api key|authentication|unauthorized|login|not authenticated|api key)/i.test(combined)) {
    return withDetails(
      'Claude Code CLI tidak terautentikasi (API key / login tidak valid). Jalankan `claude` sekali untuk login atau set kredensial di environment.',
    );
  }
  return withDetails(
    `Claude Code CLI keluar dengan kode ${input.code ?? 'null'}${input.signal ? ` (signal ${input.signal})` : ''} dari ${input.claudeBin}.`,
  );
}

function disconnected(reason: string, extra: Partial<AgentRunResult> = {}): AgentRunResult {
  return { ok: false, status: 'claude_disconnected', reason, code: null, signal: null, stdout: '', stderr: '', ...extra };
}

/** Validate the local MCP config and return a per-run copy pointing at the active projects root. */
async function prepareMcpConfig(appRoot: string): Promise<{ directory: string; file: string; cleanup: () => Promise<void> }> {
  const configured = process.env.MCP_CONFIG || 'mcp-config.json';
  const mcpConfig = path.isAbsolute(configured) ? configured : path.resolve(appRoot, configured);
  let config: any;
  try {
    config = JSON.parse(await fs.readFile(mcpConfig, 'utf8'));
  } catch (error) {
    throw new AgentConfigurationError(`Invalid MCP configuration at ${mcpConfig}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const server = config.mcpServers?.['video-editor'];
  if (!server || typeof server.command !== 'string' || !Array.isArray(server.args) || server.args.some((arg: unknown) => typeof arg !== 'string')) {
    throw new AgentConfigurationError('mcp-config.json must define video-editor with a command and string args array.');
  }
  server.env = {
    ...(server.env || {}),
    PROJECTS_ROOT: projectsRoot(),
    APP_ROOT: appRoot,
  };
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'video-editor-mcp-'));
  const file = path.join(directory, 'mcp-config.json');
  await fs.writeFile(file, JSON.stringify(config));
  return {
    directory,
    file,
    cleanup: () => fs.rm(directory, { recursive: true, force: true }).catch(() => {}),
  };
}

async function resolveClaudeBin(): Promise<{ claudeBin?: string; reason?: string }> {
  try {
    const claudeBin = await resolveExecutable('claude', process.env.CLAUDE_BIN, { searchPath: await executableSearchPath() });
    return { claudeBin };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const hint = process.env.CLAUDE_BIN
      ? `CLAUDE_BIN diatur ke "${process.env.CLAUDE_BIN}" tetapi tidak bisa dieksekusi.`
      : '`claude` tidak ditemukan di PATH server dan CLAUDE_BIN belum diatur.';
    return { reason: `Claude Code CLI tidak tersedia: ${hint} ${message}` };
  }
}

/** Cheap preflight so the UI can show Claude connectivity before a generation runs. */
export async function checkAgentAvailability(): Promise<AgentAvailability> {
  const appRoot = process.env.APP_ROOT || process.cwd();
  const { claudeBin, reason } = await resolveClaudeBin();
  if (!claudeBin) {
    return { available: false, status: 'claude_disconnected', reason: reason || 'Claude Code CLI tidak tersedia.' };
  }
  let mcp: Awaited<ReturnType<typeof prepareMcpConfig>> | null = null;
  try {
    mcp = await prepareMcpConfig(appRoot);
    return { available: true, status: 'idle', reason: `Claude Code CLI terdeteksi di ${claudeBin} dan MCP config valid.`, claudeBin };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      available: false,
      status: 'claude_disconnected',
      reason: `Claude Code CLI ditemukan di ${claudeBin}, tetapi konfigurasi MCP tidak valid: ${message}`,
      claudeBin,
    };
  } finally {
    if (mcp) await mcp.cleanup();
  }
}

export async function runAgentEdit(options: AgentRunOptions): Promise<AgentRunResult> {
  const appRoot = process.env.APP_ROOT || process.cwd();
  const label = options.label || options.projectId;
  const resolved = await resolveClaudeBin();
  if (!resolved.claudeBin) {
    return disconnected(resolved.reason || 'Claude Code CLI tidak tersedia.');
  }
  const claudeBin = resolved.claudeBin;

  let mcp: Awaited<ReturnType<typeof prepareMcpConfig>>;
  try {
    mcp = await prepareMcpConfig(appRoot);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return disconnected(
      `Konfigurasi MCP/Claude tidak valid (${message}). Periksa mcp-config.json dan CLAUDE_BIN.`,
      { claudeBin },
    );
  }

  // Skills are creative context, not a straitjacket: the director applies what serves this brief and
  // adapts the rest, otherwise every video would inherit the same structure.
  const skillBlock = (options.skills || []).length
    ? [
        '',
        '=== ACTIVE SKILLS (binding style contract for this video) ===',
        'Apply every rule below that the editor tools can express: tempo, change rate, text lanes and sizes, caption style, palette/accents, character staging, transitions, SFX use and the closing. Where a skill describes something the tools cannot render (e.g. a real 3D set), approximate it with backdrop plates, stickers, cartoon staging and camera keyframes instead of ignoring it.',
        'Content still comes from the brief: a skill\'s reference topic, example lines and beat wording are never content.',
        ...options.skills!.map((skill) => `\n--- SKILL: ${skill.name} ---\n${skill.rule.trim()}`),
        '=== END ACTIVE SKILLS ===',
      ].join('\n')
    : '';
  const referenceBlock = options.referenceNotes
    ? `\nReference style notes (STYLE ONLY — never reuse their wording, examples or subject as content): ${options.referenceNotes}`
    : '';
  const system = clampPrompt(
    `You are the director and editor of this short. Use the video-editor MCP tools to edit project ${options.projectId}. Never modify files directly.\n${EXECUTION_DIRECTIVE}\n${castAware(VARIETY_DIRECTIVE, Boolean(options.noCartoon))}\n${castAware(OVERLAY_AGENT_GUIDE, Boolean(options.noCartoon))}${hyperframesLauncher() ? `\n${HYPERFRAMES_AGENT_GUIDE}` : ''}${options.noCartoon ? '\nNO CARTOONS: this brief rejects cartoon/mascot styling. Never call add_cartoon_animation; stage characters and creatures as `scene` silhouettes.' : ''}${skillBlock}${referenceBlock}\nUser request: ${options.prompt}`,
  );
  // 0 = run to completion: no kill timer and no `--max-turns` flag.
  const timeoutMs = typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs)
    ? Math.max(0, Math.round(options.timeoutMs))
    : DEFAULT_AGENT_TIMEOUT_MS;
  const maxTurns = typeof options.maxTurns === 'number' && Number.isFinite(options.maxTurns)
    ? Math.max(0, Math.round(options.maxTurns))
    : 0;
  // 0 = no stall watchdog either: the run is only limited by the CLI itself.
  const stallMs = typeof options.stallTimeoutMs === 'number' && Number.isFinite(options.stallTimeoutMs)
    ? Math.max(0, Math.round(options.stallTimeoutMs))
    : DEFAULT_AGENT_STALL_TIMEOUT_MS;
  const timeoutLabel = timeoutMs > 0 ? formatAgentDuration(timeoutMs) : 'tanpa batas waktu';
  const turnsLabel = maxTurns > 0 ? `maks ${maxTurns} turn` : 'tanpa batas turn';
  const args = [
    '-p', system,
    '--verbose', '--output-format', 'stream-json',
    '--mcp-config', mcp.file,
    // Built-in tools off keeps the agent on the MCP fast path instead of exploring repository source.
    '--tools', '',
    ...(maxTurns > 0 ? ['--max-turns', String(maxTurns)] : []),
    '--dangerously-skip-permissions',
  ];
  const searchPath = await executableSearchPath();
  // A HyperFrames render is a tool call of a minute or more: give MCP tools room before the CLI gives up.
  const env = { ...process.env, PATH: searchPath, MCP_TOOL_TIMEOUT: process.env.MCP_TOOL_TIMEOUT || '600000' };
  const startedAt = Date.now();

  try {
    return await new Promise<AgentRunResult>((resolve) => {
      const child = spawn(claudeBin, args, { cwd: appRoot, env, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      let pendingLine = '';
      let done = false;
      let timedOut = false;
      let stalled = false;
      /** Timestamp of the last CLI output; the stall watchdog measures silence from here. */
      let lastActivityAt = Date.now();
      let lastTool = '';
      let loggedModel = '';
      const loggedWarnings = new Set<string>();
      const tracker = createStreamTracker();
      const stallLabel = stallMs > 0 ? formatAgentDuration(stallMs) : 'tanpa deteksi macet';
      const elapsedMs = () => Date.now() - startedAt;
      /** Human-readable cause for a run that stopped streaming output and had to be killed. */
      const stallReason = () =>
        `Claude Code CLI tidak menghasilkan output selama ${formatAgentDuration(Date.now() - lastActivityAt)} ` +
        `(batas macet ${stallLabel}) pada ${label}, jadi prosesnya dihentikan. Ini biasanya berarti gateway/model ` +
        `berhenti merespons atau MCP server \`video-editor\` macet — bukan warning non-fatal. ` +
        `Periksa koneksi model/gateway, lalu set AGENT_STALL_TIMEOUT_MS untuk mengubah batasnya.`;
      const log = (stage: string, message: string, extra: Record<string, unknown> = {}) =>
        options.onLog?.({ type: 'agent-progress', label, stage, message, elapsedMs: elapsedMs(), timeoutMs, ...extra });

      /** Report a non-fatal CLI/gateway warning once. Returns true when the line was a warning. */
      const reportWarning = (line: string): boolean => {
        if (!noteProxyWarning(tracker, line)) return false;
        const warning = line.trim().slice(0, 300);
        if (!loggedWarnings.has(warning)) {
          loggedWarnings.add(warning);
          log('warning', `${label} · warning non-fatal diabaikan (bukan gagal koneksi): ${warning}`);
        }
        return true;
      };

      const emit = (line: string) => {
        try {
          const event = JSON.parse(line);
          for (const tool of trackStreamEvent(tracker, event)) {
            lastTool = tool;
            log('tool', `${label} · tool #${tracker.toolUses.size}: ${tool.replace(MCP_TOOL_PREFIX, '')} · ${formatAgentDuration(elapsedMs())}`);
          }
          if (tracker.model && tracker.model !== loggedModel) {
            loggedModel = tracker.model;
            log('model', `${label} · model CLI: ${tracker.model}`);
          }
          // Tag raw stream events with the option label so the UI log can group Opsi 1 / Opsi 2.
          options.onLog?.(event && typeof event === 'object' ? { ...event, label } : event);
        } catch {
          options.onLog?.({ type: 'text', text: line, label });
        }
      };

      const consume = (line: string) => {
        if (!line.trim()) return;
        // Warnings are reported here and must never be classified as an MCP/connection failure.
        if (reportWarning(line)) return;
        noteMcpTextFailure(tracker, line);
        emit(line);
      };

      log('start', `${label} · mulai · ${timeoutLabel} · ${turnsLabel} · ${stallLabel === 'tanpa deteksi macet' ? stallLabel : `macet ${stallLabel}`} · tool file dinonaktifkan (MCP only)`);

      const heartbeat = setInterval(() => {
        // Silence is the only reliable hang signal: a slow-but-working run still streams events.
        if (!done && !stalled && stallMs > 0 && Date.now() - lastActivityAt >= stallMs) {
          stalled = true;
          log(
            'timeout',
            `${label} · MACET: tidak ada output ${formatAgentDuration(Date.now() - lastActivityAt)} ` +
            `(batas ${stallLabel}); proses dihentikan.`,
          );
          child.kill('SIGTERM');
          setTimeout(() => child.kill('SIGKILL'), 5_000).unref?.();
          // Escalate if the child never closes, so the caller is never left waiting forever.
          setTimeout(settleStalled, 12_000).unref?.();
        }
        log(
          'heartbeat',
          `${label} · berjalan ${formatAgentDuration(elapsedMs())}` +
          `${timeoutMs > 0 ? ` dari batas ${timeoutLabel}` : ' (tanpa batas waktu)'} · ` +
          `${tracker.toolUses.size} tool MCP${lastTool ? ` · terakhir: ${lastTool.replace(MCP_TOOL_PREFIX, '')}` : ''}`,
        );
      }, HEARTBEAT_MS);
      heartbeat.unref?.();

      // Only armed when a hard cap is configured; the default run is unbounded.
      const timeout = timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            log(
              'timeout',
              `${label} · TIMEOUT setelah ${formatAgentDuration(elapsedMs())} (batas ${timeoutLabel}); ` +
              `proses dihentikan${lastTool ? ` saat ${lastTool.replace(MCP_TOOL_PREFIX, '')}` : ''}.`,
            );
            child.kill('SIGTERM');
            setTimeout(() => child.kill('SIGKILL'), 5_000).unref?.();
          }, timeoutMs)
        : null;

      /** Settle a stalled run even if the killed child never emits `close`. */
      const settleStalled = () => {
        if (done) return;
        done = true;
        if (timeout) clearTimeout(timeout);
        clearInterval(heartbeat);
        const reason = stallReason();
        log('failed', `${label} · gagal setelah ${formatAgentDuration(elapsedMs())}: proses macet tanpa output`);
        resolve(disconnected(reason, {
          stdout,
          stderr,
          claudeBin,
          mcpStatus: tracker.mcpStatus,
          mcpTools: [...tracker.successfulTools],
          warnings: [...tracker.warnings],
          model: tracker.model,
          durationMs: elapsedMs(),
          error: 'Claude Code CLI stalled (no output)',
        }));
      };

      const emitLines = (chunk: string) => {
        pendingLine += chunk;
        const lines = pendingLine.split(/\r?\n/);
        pendingLine = lines.pop() || '';
        for (const line of lines) consume(line);
      };

      child.stdout.on('data', (buffer: Buffer) => {
        const chunk = buffer.toString();
        lastActivityAt = Date.now();
        stdout = appendTail(stdout, chunk);
        emitLines(chunk);
      });
      child.stderr.on('data', (buffer: Buffer) => {
        const chunk = buffer.toString();
        lastActivityAt = Date.now();
        stderr = appendTail(stderr, chunk);
        // stderr carries gateway warnings (e.g. unrecognized_model): report, never fail on them.
        for (const line of chunk.split(/\r?\n/)) reportWarning(line);
      });
      child.on('error', (error) => {
        if (done) return;
        done = true;
        if (timeout) clearTimeout(timeout);
        clearInterval(heartbeat);
        const reason =
          `Gagal menjalankan (spawn) Claude Code CLI di ${claudeBin} dari cwd ${appRoot}: ${error.message}. ` +
          'Periksa CLAUDE_BIN, PATH server, APP_ROOT (working directory) dan izin eksekusi file.';
        log('failed', `${label} · gagal spawn setelah ${formatAgentDuration(elapsedMs())}: ${error.message}`);
        resolve(disconnected(reason, {
          stdout,
          stderr,
          claudeBin,
          warnings: [...tracker.warnings],
          durationMs: elapsedMs(),
          error: `Could not start Claude Code CLI at ${claudeBin}: ${error.message}. Check CLAUDE_BIN and the server PATH.`,
        }));
      });
      child.on('close', (code, signal) => {
        if (done) return;
        done = true;
        if (timeout) clearTimeout(timeout);
        clearInterval(heartbeat);
        if (pendingLine.trim()) {
          const tail = pendingLine;
          pendingLine = '';
          consume(tail);
        }
        const mcpTools = [...tracker.successfulTools];
        const warnings = [...tracker.warnings];
        const durationMs = elapsedMs();
        const model = tracker.model;
        const warningNote = warnings.length
          ? `\n\nWarning non-fatal diabaikan (bukan gagal koneksi): ${warnings[0]}` +
            `${warnings.length > 1 ? ` (+${warnings.length - 1} lainnya)` : ''}`
          : '';
        if (code === 0) {
          const unverified = describeUnverifiedConnection(tracker);
          if (unverified) {
            const stderrTail = tailLines(withoutProxyWarnings(stderr));
            const reason =
              `Claude Code CLI keluar dengan exit code 0, tetapi ${unverified} ` +
              'Hasil edit tidak dianggap valid.' +
              (stderrTail ? `\n\nstderr:\n${stderrTail}` : '') + warningNote;
            log('failed', `${label} · exit 0 tanpa edit MCP valid setelah ${formatAgentDuration(durationMs)}`);
            resolve(disconnected(reason, {
              code,
              signal,
              stdout,
              stderr,
              claudeBin,
              mcpStatus: tracker.mcpStatus,
              mcpTools,
              warnings,
              model,
              durationMs,
              error: `Claude Code exited 0 without a verified video-editor MCP connection: ${unverified}`,
            }));
            return;
          }
          const status = tracker.mcpStatus || 'connected';
          log(
            'done',
            `${label} · selesai ${formatAgentDuration(durationMs)} · ${mcpTools.length} tool MCP` +
            `${warnings.length ? ` · ${warnings.length} warning non-fatal` : ''}`,
          );
          resolve({
            ok: true,
            status: 'claude_connected',
            reason:
              `Claude Code terhubung ke MCP \`video-editor\` (status: ${status}${model ? `, model ${model}` : ''}) ` +
              `dan berhasil memakai ${mcpTools.join(', ')} (exit code 0, ${formatAgentDuration(durationMs)}, ${claudeBin}).` +
              warningNote,
            code,
            signal,
            stdout,
            stderr,
            claudeBin,
            mcpStatus: status,
            mcpTools,
            warnings,
            model,
            durationMs,
          });
          return;
        }
        const diagnostic = stalled
          ? stallReason()
          : describeExitFailure({
              code, signal, timedOut, timeoutMs, elapsedMs: durationMs, stdout, stderr, claudeBin, warnings,
            });
        log(
          'failed',
          `${label} · gagal dalam ${formatAgentDuration(durationMs)} · exit ${code ?? 'null'}${signal ? ` (${signal})` : ''}` +
          `${timedOut ? ' · TIMEOUT' : ''}: ${diagnostic.split('\n')[0]}`,
        );
        resolve({
          ok: false,
          status: 'claude_disconnected',
          reason: diagnostic,
          code,
          signal,
          stdout,
          stderr,
          claudeBin,
          mcpStatus: tracker.mcpStatus,
          mcpTools,
          warnings,
          model,
          durationMs,
          error: stalled ? 'Claude Code CLI stalled (no output)' : timedOut ? 'Claude Code CLI timed out' : diagnostic,
        });
      });
    });
  } finally {
    await mcp.cleanup();
  }
}
