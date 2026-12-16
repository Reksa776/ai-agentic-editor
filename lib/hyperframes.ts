import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { projectFilePath } from './projects';

/**
 * HyperFrames (HTML + GSAP rendered to MP4, heygen-com/hyperframes) as a shot renderer for the
 * Remotion timeline.
 *
 * Remotion stays the editor: it owns the timeline, the voice over, captions, SFX and the final
 * render. HyperFrames renders the hero shots the Remotion presets cannot draw (a cinematic title, a
 * creature reveal, a battle beat), each as one short silent MP4 that is placed on the B-roll track.
 *
 * The CLI is the launcher shipped with the installed `hyperframes` skill
 * (`.claude/skills/hyperframes/scripts/plugin-cli.mjs`). Usage telemetry is switched off for these
 * server-side renders. Set HYPERFRAMES_ENABLED=0 to turn the feature off.
 */

export const HYPERFRAMES_MAX_SHOT_SECONDS = 12;
const CHECK_TIMEOUT_MS = 3 * 60 * 1000;
const RENDER_TIMEOUT_MS = 8 * 60 * 1000;

export type HyperframesIssue = { severity: 'error' | 'warning'; code: string; message: string; selector?: string };

export type HyperframesShotResult =
  | { ok: true; assetFilename: string; durationSec: number; renderSec: number; cached: boolean; warnings: HyperframesIssue[] }
  | { ok: false; stage: 'check' | 'render'; errors: HyperframesIssue[]; warnings: HyperframesIssue[]; detail?: string };

export function hyperframesLauncher(): string | null {
  if (process.env.HYPERFRAMES_ENABLED === '0') return null;
  const launcher = path.join(process.env.APP_ROOT || process.cwd(), '.claude', 'skills', 'hyperframes', 'scripts', 'plugin-cli.mjs');
  return existsSync(launcher) ? launcher : null;
}

function run(cwd: string, args: string[], timeoutMs: number): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const launcher = hyperframesLauncher();
  if (!launcher) return Promise.reject(new Error('HyperFrames tidak terpasang (npx skills add heygen-com/hyperframes).'));
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [launcher, ...args], {
      cwd,
      env: { ...process.env, HYPERFRAMES_NO_TELEMETRY: '1', DO_NOT_TRACK: '1', HYPERFRAMES_NO_UPDATE_CHECK: '1', HYPERFRAMES_SKIP_SKILLS: '1', CI: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`hyperframes ${args[0]} melewati batas ${Math.round(timeoutMs / 1000)}s`)); }, timeoutMs);
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}

/** One render at a time on this machine: a headless Chrome per shot is heavy. */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
  queue = next.catch(() => undefined);
  return next;
}

/**
 * The agent writes the inside of the root composition: `<style>`, the timed markup, and a
 * `<script>` that builds `const tl = gsap.timeline({ paused: true })`. The document, the root
 * element, its size and duration, GSAP and the timeline registration are added here, so a shot
 * cannot get the render contract's boilerplate wrong.
 */
export function wrapShotDocument(input: string, opts: { durationSec: number; width: number; height: number }): string {
  let body = input;
  if (/data-composition-id\s*=/.test(body) && /<html/i.test(body)) return body;
  let registers = /window\.__timelines\s*\[/.test(body);
  // `check` wants the registration inside the shot's own script, right after its tweens.
  const lastScript = body.lastIndexOf('</script>');
  if (!registers && lastScript >= 0 && /\b(?:const|let|var)\s+tl\s*=/.test(body)) {
    body = `${body.slice(0, lastScript)}\nwindow.__timelines['main'] = tl;\n${body.slice(lastScript)}`;
    registers = true;
  }
  return `<!doctype html>
<html lang="id">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=${opts.width}, height=${opts.height}" />
<script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: ${opts.width}px; height: ${opts.height}px; overflow: hidden; background: #000; }
  #root { position: relative; width: 100%; height: 100%; overflow: hidden; }
</style>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${opts.durationSec}" data-width="${opts.width}" data-height="${opts.height}">
${body}
</div>
${registers ? '' : `<script>
  if (typeof tl !== 'undefined') window.__timelines['main'] = tl;
  else window.__timelines['main'] = gsap.timeline({ paused: true });
</script>`}
</body>
</html>
`;
}

type CheckReport = Record<string, { findings?: Array<{ severity?: string; code?: string; message?: string; selector?: string }> } | unknown>;

/** `check --json` prints its report and saves it; read the saved file (stdout also carries log lines). */
async function readCheck(cwd: string, stdout: string): Promise<CheckReport | null> {
  const saved = /"report":\s*"([^"]+\.json)"/.exec(stdout)?.[1];
  if (saved) {
    const parsed = await fs.readFile(saved, 'utf8').then((raw) => JSON.parse(raw) as CheckReport).catch(() => null);
    if (parsed) return parsed;
  }
  const start = stdout.indexOf('{');
  const end = stdout.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(stdout.slice(start, end + 1)) as CheckReport;
  } catch {
    return null;
  }
}

function issuesFrom(report: CheckReport): HyperframesIssue[] {
  const issues: HyperframesIssue[] = [];
  for (const section of Object.values(report)) {
    if (!section || typeof section !== 'object' || !Array.isArray((section as { findings?: unknown }).findings)) continue;
    for (const finding of (section as { findings: Array<{ severity?: string; code?: string; message?: string; selector?: string }> }).findings) {
      if (finding.severity !== 'error' && finding.severity !== 'warning') continue;
      issues.push({
        severity: finding.severity,
        code: String(finding.code || ''),
        message: String(finding.message || '').replace(/\s+/g, ' ').slice(0, 320),
        ...(finding.selector ? { selector: String(finding.selector) } : {}),
      });
    }
  }
  // The same code repeated per element (one per ember) is one lesson for the director.
  const seen = new Map<string, number>();
  return issues.filter((issue) => {
    const count = seen.get(issue.code) || 0;
    seen.set(issue.code, count + 1);
    return count < 2;
  });
}

/**
 * Check, then render one shot to `assets/hyperframes/<name>-<hash>.mp4`. Errors from `check` are
 * returned (nothing rendered) so the director can fix the HTML and call again; `force` renders anyway.
 */
export function renderHyperframesShot(
  projectId: string,
  input: { name: string; html: string; durationSec: number; width: number; height: number; force?: boolean },
): Promise<HyperframesShotResult> {
  return serial(async () => {
    const durationSec = Math.round(Math.min(HYPERFRAMES_MAX_SHOT_SECONDS, Math.max(0.5, input.durationSec)) * 100) / 100;
    const document = wrapShotDocument(input.html, { durationSec, width: input.width, height: input.height });
    const slug = (input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'shot');
    const hash = createHash('sha1').update(document).digest('hex').slice(0, 8);
    const assetFilename = `hyperframes/${slug}-${hash}.mp4`;
    const output = projectFilePath(projectId, `assets/${assetFilename}`);
    if (existsSync(output)) return { ok: true, assetFilename, durationSec, renderSec: 0, cached: true, warnings: [] };

    const dir = projectFilePath(projectId, `hyperframes/${slug}-${hash}`);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'index.html'), document);

    const checked = await run(dir, ['check', '--json'], CHECK_TIMEOUT_MS);
    const report = await readCheck(dir, checked.stdout);
    const issues = report ? issuesFrom(report) : [];
    const errors = issues.filter((issue) => issue.severity === 'error');
    const warnings = issues.filter((issue) => issue.severity === 'warning');
    if (!report && checked.code !== 0) {
      return { ok: false, stage: 'check', errors: [], warnings: [], detail: (checked.stderr || checked.stdout).slice(-800) };
    }
    if (errors.length && !input.force) return { ok: false, stage: 'check', errors, warnings };

    const startedAt = Date.now();
    await fs.mkdir(path.dirname(output), { recursive: true });
    const rendered = await run(dir, ['render', '--output', output], RENDER_TIMEOUT_MS);
    if (rendered.code !== 0 || !existsSync(output)) {
      return { ok: false, stage: 'render', errors, warnings, detail: (rendered.stderr || rendered.stdout).slice(-800) };
    }
    return { ok: true, assetFilename, durationSec, renderSec: Math.round((Date.now() - startedAt) / 100) / 10, cached: false, warnings };
  });
}

/** Short contract for the AI Director: only what a single-shot body needs. */
export const HYPERFRAMES_AGENT_GUIDE = [
  'HYPERFRAMES SHOTS (tool render_hyperframes_shot): HyperFrames renders HTML + GSAP to a silent MP4 that is placed on the B-roll track above the `scene` backdrop and below text, captions and audio (those stay in Remotion).',
  '- Use it for 3-6 hero shots per video, 3-8s each: the opening title, a creature/character reveal, the climax, the twist, the ending image. The `scene` preset covers everything else. Never put narration captions inside a shot.',
  `- Pass html = the inside of the root composition only: a <style> block, the timed markup, and a <script> that builds const tl = gsap.timeline({ paused: true }). The document, the ${'1080x1920'} root, GSAP and registration are added for you.`,
  '- Every timed element: class="clip" data-start="<s>" data-duration="<s>" (seconds, local to the shot) and a unique id. Only fromTo() tweens. Animate transform/opacity/filter only: never left/top/width/height/letterSpacing.',
  '- Deterministic: no Math.random (use a seeded generator), Date.now, timers, fetches or repeat:-1. No CSS transform on elements GSAP transforms; never tween display/visibility.',
  '- Paint the place with CSS gradients, SVG paths and shapes (silhouettes, mountains, castles, wings, fire, embers, light rays, fog layers, lightning flashes, camera push via a full-frame wrapper scale). No external images.',
  '- Fonts by name only from: Inter, Montserrat, Oswald, League Gothic, Archivo Black, EB Garamond, Playfair Display, Poppins, Roboto, Lato. Text inside x 120-888 px and y 288-1248 px; no two text blocks overlapping.',
  '- The tool runs `hyperframes check`: when it returns errors, fix exactly those and call again (same name). Rendering takes about 4x the shot length.',
].join('\n');
