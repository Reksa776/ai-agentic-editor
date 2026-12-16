import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { projectFilePath } from './projects';
import { resolveFfmpegTools } from './executables';
import type { StoryCue } from './story';

/**
 * Raw asset library (SFX, overlay stickers, background images).
 *
 * The library is a local folder tree (`assets-library/` by default) plus one `manifest.json`
 * catalog. Every entry carries `tags`, `category` and `durationSec`, so the local option builder
 * and the AI Director can search it by beat instead of inventing a file path. Nothing here calls an
 * external API: the assets are generated locally (see `lib/sfx.ts` and `lib/asset-bootstrap.ts`).
 *
 * Timeline clips never point at the library directly. `materializeRawAsset()` copies the chosen file
 * into `<project>/assets/<kind>/` and the timeline stores that project-relative path, so the existing
 * `/media/<project>/<path>` route (with the render `mediaToken`) serves it in the preview and in the
 * MP4 render without a 401.
 */

export const RAW_ASSET_KINDS = ['sfx', 'overlay', 'image'] as const;
export type RawAssetKind = (typeof RAW_ASSET_KINDS)[number];

/** Manifest kind → folder under the library root. */
export const RAW_ASSET_FOLDERS: Record<RawAssetKind, string> = {
  sfx: 'sfx',
  overlay: 'overlays',
  image: 'images',
};

/**
 * Beat a raw asset is designed for. The planner matches narration beats against roles, then tags.
 * `intro` = opening hit, `accent` = a normal overlay beat, `transition` = wipe/zoom break,
 * `punchline` = the one loud comic beat, `ambient` = soft bed under the whole read,
 * `notice` = a light UI ding, `sticker` = transparent overlay layer, `backdrop` = full-frame still.
 */
export const RAW_ASSET_ROLES = [
  'intro', 'accent', 'transition', 'punchline', 'ambient', 'notice', 'sticker', 'backdrop',
] as const;
export type RawAssetRole = (typeof RAW_ASSET_ROLES)[number];

export type RawAsset = {
  /** Stable id used by the manifest, the MCP tools and the prompt (`sfx-pop`). */
  id: string;
  kind: RawAssetKind;
  /** Library-relative path, e.g. `sfx/pop.wav`. */
  file: string;
  label: string;
  /** Free-form grouping used by the UI/MCP filter, e.g. `transition`, `sticker`, `background`. */
  category: string;
  tags: string[];
  roles: RawAssetRole[];
  /** Measured length in seconds; `0` for stills. */
  durationSec: number;
  /** Intrinsic pixel size, for image/sticker assets. */
  width?: number;
  height?: number;
  /** Suggested mix level (0..1) for an SFX clip. */
  description?: string;
  volume?: number;
  /** True when the file was produced by the local generator rather than added by hand. */
  generated?: boolean;
};

export type RawAssetManifest = {
  version: 1;
  updatedAt: string;
  /** Absolute library root that produced this manifest (documentation only). */
  root?: string;
  assets: RawAsset[];
};

export function rawAssetLibraryRoot(): string {
  const configured = process.env.RAW_ASSETS_ROOT?.trim();
  return configured ? path.resolve(configured) : path.join(process.cwd(), 'assets-library');
}

export function rawAssetManifestPath(): string {
  return path.join(rawAssetLibraryRoot(), 'manifest.json');
}

export function rawAssetFolder(kind: RawAssetKind): string {
  return path.join(rawAssetLibraryRoot(), RAW_ASSET_FOLDERS[kind]);
}

/** Create the `sfx/`, `overlays/` and `images/` folders (idempotent). */
export async function ensureRawAssetLibrary(): Promise<void> {
  await fs.mkdir(rawAssetLibraryRoot(), { recursive: true });
  await Promise.all(Object.values(RAW_ASSET_FOLDERS).map((folder) => fs.mkdir(path.join(rawAssetLibraryRoot(), folder), { recursive: true })));
}

const execFileAsync = promisify(execFile) as unknown as (file: string, args: string[]) => Promise<{ stdout: string }>;

const isKind = (value: unknown): value is RawAssetKind =>
  typeof value === 'string' && (RAW_ASSET_KINDS as readonly string[]).includes(value);

const asText = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

const asNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const asStrings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())).map((item) => item.trim()) : [];

const unique = (values: string[]): string[] => [...new Set(values.filter(Boolean))];

const isRole = (value: unknown): value is RawAssetRole =>
  typeof value === 'string' && (RAW_ASSET_ROLES as readonly string[]).includes(value);

function normalizeAsset(raw: unknown): RawAsset | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const entry = raw as Record<string, unknown>;
  const file = asText(entry.file)?.replaceAll('\\', '/');
  const id = asText(entry.id);
  const kind = entry.kind;
  if (!file || !id || !isKind(kind)) return null;
  // The manifest never points outside its own tree.
  if (file.startsWith('/') || file.split('/').some((segment) => segment === '..')) return null;
  return {
    id,
    kind,
    file,
    label: asText(entry.label) || id,
    category: asText(entry.category) || kind,
    tags: unique(asStrings(entry.tags)),
    roles: asStrings(entry.roles).filter(isRole),
    durationSec: Math.max(0, asNumber(entry.durationSec) ?? 0),
    ...(asNumber(entry.width) ? { width: Math.max(1, Math.round(asNumber(entry.width) as number)) } : {}),
    ...(asNumber(entry.height) ? { height: Math.max(1, Math.round(asNumber(entry.height) as number)) } : {}),
    ...(asText(entry.description) ? { description: asText(entry.description) } : {}),
    ...(asNumber(entry.volume) ? { volume: Math.min(1, Math.max(0, asNumber(entry.volume) as number)) } : {}),
    ...(entry.generated === true ? { generated: true } : {}),
  };
}

function normalizeManifest(raw: unknown): RawAssetManifest {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const assets = Array.isArray(source.assets)
    ? source.assets.map(normalizeAsset).filter((asset): asset is RawAsset => Boolean(asset))
    : [];
  return {
    version: 1,
    updatedAt: asText(source.updatedAt) || new Date().toISOString(),
    ...(asText(source.root) ? { root: asText(source.root) } : {}),
    assets: assets.sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id)),
  };
}

/** Read the catalog; a missing or broken manifest is an empty library, never an error. */
export async function readAssetManifest(): Promise<RawAssetManifest> {
  try {
    return normalizeManifest(JSON.parse(await fs.readFile(rawAssetManifestPath(), 'utf8')));
  } catch {
    return { version: 1, updatedAt: new Date().toISOString(), assets: [] };
  }
}

export async function writeAssetManifest(manifest: RawAssetManifest): Promise<RawAssetManifest> {
  const root = rawAssetLibraryRoot();
  await fs.mkdir(root, { recursive: true });
  const next = normalizeManifest({ ...manifest, root, updatedAt: new Date().toISOString() });
  const destination = rawAssetManifestPath();
  const temporary = `${destination}.${process.pid}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`);
  await fs.rename(temporary, destination);
  return next;
}

/**
 * WAV `data` size → seconds, so a generated/added sound needs no ffprobe. Chunks are walked instead
 * of assuming data starts at byte 40: files written by ffmpeg carry a LIST/INFO chunk before it.
 */
function wavDurationFromHeader(header: Buffer): number {
  if (header.length < 44 || header.toString('ascii', 0, 4) !== 'RIFF' || header.toString('ascii', 8, 12) !== 'WAVE') return 0;
  let offset = 12;
  let bytesPerSecond = 0;
  let guard = 0;
  while (offset + 8 <= header.length && guard < 32) {
    guard += 1;
    const id = header.toString('ascii', offset, offset + 4);
    const size = header.readUInt32LE(offset + 4);
    if (id === 'fmt ' && offset + 8 + 16 <= header.length) {
      const channels = header.readUInt16LE(offset + 10);
      const sampleRate = header.readUInt32LE(offset + 12);
      const bitsPerSample = header.readUInt16LE(offset + 22);
      bytesPerSecond = sampleRate * channels * (bitsPerSample / 8);
    } else if (id === 'data') {
      return bytesPerSecond > 0 ? size / bytesPerSecond : 0;
    }
    // Odd-sized chunks are padded to an even boundary.
    offset += 8 + size + (size % 2);
    if (size === 0) break;
  }
  return 0;
}

async function probeDuration(file: string): Promise<number> {
  const handle = await fs.open(file, 'r').catch(() => null);
  if (handle) {
    try {
      const header = Buffer.alloc(64);
      const { bytesRead } = await handle.read(header, 0, header.length, 0);
      const seconds = wavDurationFromHeader(header.subarray(0, bytesRead));
      if (seconds > 0) return seconds;
    } finally {
      await handle.close();
    }
  }
  try {
    const { ffprobe } = await resolveFfmpegTools();
    const { stdout } = await execFileAsync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]);
    const seconds = Number.parseFloat(stdout.trim());
    return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  } catch {
    return 0;
  }
}

/** Human label for a hand-dropped file: `soft-whoosh.wav` → "Soft whoosh". */
function humanize(filename: string): string {
  const base = path.basename(filename, path.extname(filename)).replace(/[-_]+/g, ' ').trim();
  return base ? `${base.charAt(0).toUpperCase()}${base.slice(1)}` : filename;
}

/**
 * Rescan the library folders and rebuild `manifest.json`.
 *
 * Files without catalog metadata still get an entry (id from the filename, kind tag, measured
 * duration), and the metadata already present in the manifest is preserved. That is the whole
 * "add a new raw asset" flow: drop the file in a folder, run `npm run assets:sync`.
 */
export async function syncRawAssetManifest(options: { catalog?: Record<string, Partial<RawAsset>> } = {}): Promise<RawAssetManifest> {
  const root = rawAssetLibraryRoot();
  const previous = await readAssetManifest();
  const knownByFile = new Map(previous.assets.map((asset) => [asset.file, asset]));
  const assets: RawAsset[] = [];

  for (const kind of RAW_ASSET_KINDS) {
    const folder = RAW_ASSET_FOLDERS[kind];
    const directory = path.join(root, folder);
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isFile() || entry.name.startsWith('.')) continue;
      const file = `${folder}/${entry.name}`;
      const full = path.join(directory, entry.name);
      const stat = await fs.stat(full).catch(() => null);
      if (!stat || stat.size === 0) continue;
      const known = knownByFile.get(file);
      const meta = options.catalog?.[file] ?? {};
      const merged = normalizeAsset({
        id: meta.id || known?.id || path.basename(entry.name, path.extname(entry.name)),
        kind,
        file,
        label: meta.label || known?.label || humanize(entry.name),
        category: meta.category || known?.category || kind,
        tags: unique([...(meta.tags || known?.tags || []), kind]),
        roles: meta.roles || known?.roles || [],
        durationSec: kind === 'sfx' ? await probeDuration(full) : 0,
        ...((meta.width ?? known?.width) ? { width: meta.width ?? known?.width } : {}),
        ...((meta.height ?? known?.height) ? { height: meta.height ?? known?.height } : {}),
        ...(meta.description || known?.description ? { description: meta.description || known?.description } : {}),
        ...((meta.volume ?? known?.volume) !== undefined ? { volume: meta.volume ?? known?.volume } : {}),
        generated: meta.generated ?? known?.generated ?? false,
      });
      if (merged) assets.push(merged);
    }
  }

  return writeAssetManifest({ version: 1, updatedAt: new Date().toISOString(), root, assets });
}

export type RawAssetQuery = {
  kind?: RawAssetKind;
  category?: string;
  role?: RawAssetRole;
  tags?: string[];
  /** Deterministic tie-breaker so one brief always picks the same asset of a role. */
  seed?: number;
};

/** Stable hash (FNV-1a) so asset selection is deterministic per brief. */
function hash(value: string): number {
  let result = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return Math.abs(result);
}

/** Score an asset against a query: role match dominates, then tag overlap, then category. */
function scoreOf(asset: RawAsset, query: RawAssetQuery): number {
  let score = 0;
  // The first role is the asset's primary purpose: a `pop` is an accent first, a `ding` only second.
  if (query.role) score += asset.roles[0] === query.role ? 10 : asset.roles.includes(query.role) ? 6 : 0;
  if (query.category && asset.category === query.category) score += 3;
  for (const tag of query.tags || []) {
    if (asset.tags.some((candidate) => candidate.toLowerCase() === tag.toLowerCase())) score += 2;
  }
  return score;
}

/** Filter the catalog (used by the MCP `list_raw_assets` tool and the manifest viewer). */
export function listRawAssets(manifest: RawAssetManifest, query: RawAssetQuery = {}): RawAsset[] {
  const tags = (query.tags || []).map((tag) => tag.toLowerCase());
  return manifest.assets.filter((asset) => {
    if (query.kind && asset.kind !== query.kind) return false;
    if (query.category && asset.category !== query.category) return false;
    if (query.role && !asset.roles.includes(query.role)) return false;
    if (tags.length && !tags.every((tag) => asset.tags.some((candidate) => candidate.toLowerCase() === tag))) return false;
    return true;
  });
}

/** Best asset for a beat role; `undefined` when the library has nothing suitable. */
export function pickRawAsset(manifest: RawAssetManifest, query: RawAssetQuery): RawAsset | undefined {
  const candidates = listRawAssets(manifest, { kind: query.kind });
  if (!candidates.length) return undefined;
  const scored = candidates.map((asset) => ({ asset, score: scoreOf(asset, query) }));
  const best = Math.max(...scored.map((entry) => entry.score));
  const pool = scored.filter((entry) => entry.score === best).map((entry) => entry.asset);
  return pool[Math.abs(query.seed ?? 0) % pool.length];
}

/** Find one asset by its manifest id (MCP `add_sfx`). */
export function findRawAsset(manifest: RawAssetManifest, id: string): RawAsset | undefined {
  return manifest.assets.find((asset) => asset.id === id);
}

/**
 * Copy a library asset into `<project>/assets/<kind>/` and return the project-relative path.
 *
 * Timeline clips store this path, so `TimelineComposition` resolves it through `/media/<project>/…`
 * with the render token exactly like footage and voice over — no new route, no 401.
 */
export async function materializeRawAsset(projectId: string, asset: RawAsset): Promise<string> {
  const folder = RAW_ASSET_FOLDERS[asset.kind];
  const relative = `assets/${folder}/${path.basename(asset.file)}`;
  const source = path.join(rawAssetLibraryRoot(), asset.file);
  const destination = projectFilePath(projectId, relative);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  const [sourceStat, destinationStat] = await Promise.all([
    fs.stat(source),
    fs.stat(destination).catch(() => null),
  ]);
  if (!destinationStat || destinationStat.size !== sourceStat.size || destinationStat.mtimeMs < sourceStat.mtimeMs) {
    await fs.copyFile(source, destination);
  }
  return relative;
}

export type PlannedSfx = {
  asset: RawAsset;
  /** Project-relative path after staging, e.g. `assets/sfx/pop.wav`. */
  src: string;
  startFrame: number;
  durationInFrames: number;
  volume: number;
};

export type RawAssetPlan = {
  sfx: PlannedSfx[];
  sticker?: { asset: RawAsset; src: string };
  /** Full-frame still for footage-free scenes (replaces the flat gradient backdrop). */
  backdrop?: { asset: RawAsset; src: string };
  /** Ids of every asset this option uses, for the progress log. */
  used: string[];
};

export type RawAssetPlanInput = {
  projectId: string;
  brief: string;
  fps: number;
  /** Real scene length (voice-over duration when there is narration). */
  durationSeconds: number;
  variant: 'opsi-1' | 'opsi-2';
  pacing?: 'standard' | 'slow';
  hasFootage: boolean;
  /** Beat-aligned hit points from `storyCues`; when present they replace the fixed percentages. */
  cues?: StoryCue[];
};

/** Newest user-uploaded overlay (tag `upload`), or the one whose name the brief mentions. */
async function pickUploadedOverlay(manifest: RawAssetManifest, brief: string): Promise<RawAsset | undefined> {
  const uploads = manifest.assets.filter((asset) => asset.kind === 'overlay' && asset.tags.includes('upload'));
  if (!uploads.length) return undefined;
  const text = brief.toLowerCase();
  const named = uploads.find((asset) => {
    const words = [asset.label, ...asset.tags.filter((tag) => !['upload', 'overlay', 'sticker', 'sticker-3d'].includes(tag))]
      .join(' ').toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 4 && !/^\d+$/.test(word));
    return words.some((word) => text.includes(word));
  });
  if (named) return named;
  const dated = await Promise.all(uploads.map(async (asset) => ({
    asset,
    mtime: (await fs.stat(path.join(rawAssetLibraryRoot(), asset.file)).catch(() => null))?.mtimeMs ?? 0,
  })));
  return dated.sort((a, b) => b.mtime - a.mtime)[0]?.asset;
}

/**
 * Choose the raw assets that fit this option's beats and stage them in the project.
 *
 * SFX follow the narration grammar instead of a fixed grid: one intro hit, a soft ambient bed on
 * long reads, one accent on the middle beat, one punchline before the closing CTA and (standard
 * pacing only) a light notice on the point list. Every clip is clamped to the scene inside
 * `buildLocalOption`, so a short scene never plays audio past its last frame.
 */
export async function planRawAssets(input: RawAssetPlanInput): Promise<RawAssetPlan> {
  const manifest = await readAssetManifest();
  if (!manifest.assets.length) return { sfx: [], used: [] };

  const fps = input.fps > 0 ? input.fps : 30;
  const duration = Math.max(1, input.durationSeconds);
  const slow = input.pacing === 'slow';
  const seed = hash(`${input.brief}|${input.variant}|${input.pacing || 'standard'}`);
  const staged: Array<{ asset: RawAsset; startSec: number; volume: number }> = [];

  const addSfx = (role: RawAssetRole, startSec: number, volume: number) => {
    if (startSec >= duration - 0.3) return;
    const asset = pickRawAsset(manifest, { kind: 'sfx', role, seed: seed + staged.length });
    if (!asset) return;
    // Never stack two of the same hit on the same beat.
    if (staged.some((entry) => entry.asset.id === asset.id && Math.abs(entry.startSec - startSec) < 0.5)) return;
    staged.push({ asset, startSec: Math.max(0, startSec), volume });
  };

  if (input.cues?.length) {
    // Every hit lands on a spoken beat, so the mix follows the voice over instead of a percentage
    // of the runtime. The cue list is already ordered and deduped by `storyCues`.
    for (const cue of input.cues) {
      if (cue.atSec >= duration - 0.3) continue;
      const asset = pickRawAsset(manifest, { kind: 'sfx', role: cue.role, seed: seed + staged.length });
      if (!asset) continue;
      if (staged.some((entry) => entry.asset.id === asset.id && Math.abs(entry.startSec - cue.atSec) < 0.5)) continue;
      staged.push({ asset, startSec: Math.max(0, cue.atSec), volume: cue.volume });
    }
  } else {
    addSfx('intro', 0, 0.4);
    if (duration >= 8) addSfx('ambient', 0, 0.14);
    if (slow) {
      addSfx('accent', duration * 0.45, 0.32);
      addSfx('punchline', Math.max(0.8, duration - 5.2), 0.4);
    } else {
      addSfx('accent', duration * 0.4, 0.42);
      // A light notice only on a long standard edit; at most four hits keeps the mix readable.
      if (duration >= 20) addSfx('notice', duration * 0.62, 0.28);
      addSfx('punchline', Math.max(0.8, duration * 0.82), 0.38);
    }
  }

  const sfx: PlannedSfx[] = [];
  for (const entry of staged.sort((a, b) => a.startSec - b.startSec)) {
    const src = await materializeRawAsset(input.projectId, entry.asset);
    const startFrame = Math.max(0, Math.min(Math.round(duration * fps) - 1, Math.round(entry.startSec * fps)));
    sfx.push({
      asset: entry.asset,
      src,
      startFrame,
      durationInFrames: Math.max(1, Math.round((entry.asset.durationSec || 0.35) * fps)),
      volume: entry.volume,
    });
  }

  // A file the user uploaded themselves (logo, product shot) always wins over a random library
  // sticker: a brief mention of its name picks it, otherwise the newest upload is used. The
  // fallback pool is the small hand-made sticker set, not the 1,600 3D emoji of the asset pack.
  const stickerAsset = (await pickUploadedOverlay(manifest, input.brief))
    ?? pickRawAsset({ ...manifest, assets: manifest.assets.filter((asset) => asset.kind !== 'overlay' || asset.category === 'sticker') }, { kind: 'overlay', role: 'sticker', seed });
  const sticker = stickerAsset ? { asset: stickerAsset, src: await materializeRawAsset(input.projectId, stickerAsset) } : undefined;
  // Only a real, user-supplied plate is used. The bundled "backdrop" images are flat gradients, and
  // the topic-derived animated scene (`lib/scene.ts`) is a better background than any of them — using
  // the gradient plate would paint over it and bring the template look back.
  const candidatePlate = input.hasFootage ? undefined : pickRawAsset(manifest, { kind: 'image', role: 'backdrop', seed });
  const backdropAsset = candidatePlate && candidatePlate.generated !== true ? candidatePlate : undefined;
  const backdrop = backdropAsset ? { asset: backdropAsset, src: await materializeRawAsset(input.projectId, backdropAsset) } : undefined;

  return {
    sfx,
    ...(sticker ? { sticker } : {}),
    ...(backdrop ? { backdrop } : {}),
    used: [...new Set([...sfx.map((entry) => entry.asset.id), ...(sticker ? [sticker.asset.id] : []), ...(backdrop ? [backdrop.asset.id] : [])])],
  };
}

/**
 * One-line note for the AI Director prompt: only paths that were actually staged are offered, so
 * the agent cannot invent a media path.
 */
export function rawAssetPromptNote(plan: RawAssetPlan): string | null {
  if (!plan.used.length) return null;
  const parts: string[] = [];
  if (plan.sfx.length) {
    parts.push(`SFX already staged at ${plan.sfx.map((entry) => entry.src).join(', ')} (ids: ${plan.sfx.map((entry) => entry.asset.id).join(', ')})`);
  }
  if (plan.sticker) parts.push(`sticker overlay at ${plan.sticker.src}`);
  if (plan.backdrop) parts.push(`background plate at ${plan.backdrop.src}`);
  return [
    `Raw assets are already available in this project: ${parts.join('; ')}.`,
    'Call list_raw_assets for the full catalog (tags/category/durationSec).',
    'Add at most 3 SFX with add_sfx on the hook, the middle point and the punchline at volume 0.3-0.5 so the narration stays on top, never past the timeline end.',
    plan.sticker?.asset.tags.includes('upload') ? `The user uploaded "${plan.sticker.asset.label}" on purpose (logo/product): it MUST appear on screen, large enough to read, for at least 2 seconds.` : '',
    plan.sticker ? `Place the sticker with add_motion_graphic (preset "sticker", assetFilename "${plan.sticker.src}") inside the y 14-72 safe zone.` : '',
  ].filter(Boolean).join(' ');
}
