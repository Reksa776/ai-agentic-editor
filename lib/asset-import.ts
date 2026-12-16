import fs from 'node:fs/promises';
import path from 'node:path';
import {
  materializeRawAsset,
  rawAssetFolder,
  rawAssetLibraryRoot,
  readAssetManifest,
  RAW_ASSET_FOLDERS,
  syncRawAssetManifest,
  type RawAsset,
  type RawAssetKind,
  type RawAssetManifest,
  type RawAssetRole,
} from './assets';

/**
 * Bring overlay/sticker images and sound FX in from outside the app.
 *
 * A file or a whole folder is copied into `assets-library/<kind>/`, the catalog entry is written
 * with tags/roles/duration/size, and `manifest.json` is rebuilt. From that point the asset behaves
 * exactly like a generated one: `list_raw_assets` finds it, `planRawAssets` can pick it for a beat,
 * and `materializeRawAsset` stages it into `<project>/assets/<kind>/`, which `/media/...` serves
 * with the render token (no 401).
 */

const SFX_EXTENSIONS = new Set(['.wav', '.mp3', '.ogg', '.m4a', '.aac', '.flac']);
const OVERLAY_EXTENSIONS = new Set(['.png', '.svg', '.webp', '.gif']);
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif']);

const ID_PREFIX: Record<RawAssetKind, string> = { sfx: 'sfx', overlay: 'ovl', image: 'img' };

export function detectRawAssetKind(filename: string): RawAssetKind | null {
  const extension = path.extname(filename).toLowerCase();
  if (SFX_EXTENSIONS.has(extension)) return 'sfx';
  if (OVERLAY_EXTENSIONS.has(extension)) return 'overlay';
  if (IMAGE_EXTENSIONS.has(extension)) return 'image';
  return null;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'asset';
}

function humanize(filename: string): string {
  const base = path.basename(filename, path.extname(filename)).replace(/[-_]+/g, ' ').trim();
  return base ? `${base.charAt(0).toUpperCase()}${base.slice(1)}` : filename;
}

async function collectFiles(source: string): Promise<string[]> {
  const stat = await fs.stat(source);
  if (stat.isFile()) return [source];
  if (!stat.isDirectory()) return [];
  const entries = await fs.readdir(source, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(source, entry.name);
    if (entry.isDirectory()) files.push(...await collectFiles(full));
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

/** PNG/GIF/JPEG/SVG intrinsic size, so the manifest can report a real pixel size. */
export function readImageSize(buffer: Buffer, extension: string): { width: number; height: number } | null {
  if (extension === '.png' && buffer.length >= 24 && buffer.toString('ascii', 1, 4) === 'PNG') {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (extension === '.gif' && buffer.length >= 10 && buffer.toString('ascii', 0, 3) === 'GIF') {
    return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
  }
  if (extension === '.svg') {
    const text = buffer.toString('utf8');
    const viewBox = /viewBox=["']\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)/i.exec(text);
    if (viewBox) return { width: Math.round(Number(viewBox[1])), height: Math.round(Number(viewBox[2])) };
    const width = /\bwidth=["']([\d.]+)(?:px)?["']/i.exec(text);
    const height = /\bheight=["']([\d.]+)(?:px)?["']/i.exec(text);
    if (width && height) return { width: Math.round(Number(width[1])), height: Math.round(Number(height[1])) };
    return null;
  }
  if (extension === '.jpg' || extension === '.jpeg') {
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) { offset += 1; continue; }
      const marker = buffer[offset + 1];
      const length = buffer.readUInt16BE(offset + 2);
      // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: buffer.readUInt16BE(offset + 7), height: buffer.readUInt16BE(offset + 5) };
      }
      offset += 2 + length;
    }
  }
  return null;
}

const ROLE_HINTS: Array<{ pattern: RegExp; roles: RawAssetRole[]; category: string }> = [
  { pattern: /whoosh|swoosh|swipe|riser|build|transition/i, roles: ['transition', 'intro'], category: 'transition' },
  { pattern: /punch|impact|hit|boom|bass/i, roles: ['punchline'], category: 'impact' },
  { pattern: /ambient|bed|loop|drone/i, roles: ['ambient'], category: 'ambient' },
  { pattern: /ding|notice|notify|alert|bell/i, roles: ['notice'], category: 'notice' },
  { pattern: /click|tick|pop|blip|beep/i, roles: ['accent', 'notice'], category: 'accent' },
];

function defaultsFor(filename: string, kind: RawAssetKind, explicit: { roles?: RawAssetRole[]; category?: string }): { roles: RawAssetRole[]; category: string } {
  // Stickers and plates have fixed roles (they are placed by preset, not by beat), so an SFX role
  // passed for a mixed folder can never make an overlay look like a sound cue.
  if (kind === 'overlay') return { roles: ['sticker'], category: explicit.category || 'sticker' };
  if (kind === 'image') return { roles: ['backdrop'], category: explicit.category || 'background' };
  if (explicit.roles?.length || explicit.category) {
    return {
      roles: explicit.roles?.length ? explicit.roles : ['accent'],
      category: explicit.category || 'accent',
    };
  }
  const hint = ROLE_HINTS.find((entry) => entry.pattern.test(filename));
  return hint ? { roles: hint.roles, category: hint.category } : { roles: ['accent'], category: 'accent' };
}

export type ImportExternalAssetsInput = {
  /** File or directory outside the library (or inside it, to just rescan). */
  source: string;
  /** Force a kind; otherwise it is inferred from each file's extension. */
  kind?: RawAssetKind;
  tags?: string[];
  roles?: RawAssetRole[];
  category?: string;
  label?: string;
  /** Only valid when importing a single file. */
  id?: string;
  volume?: number;
  /** Move instead of copy; default false (the source stays untouched). */
  move?: boolean;
  /** Also stage each imported asset into this project's `assets/` folder. */
  projectId?: string;
  /** Report what would happen without writing anything. */
  dryRun?: boolean;
  /** Per-file metadata (label, tags, id, category) so a pack with its own catalog keeps its keywords. */
  meta?: (sourceFile: string) => { id?: string; label?: string; tags?: string[]; category?: string } | undefined;
  /** Skip files this returns false for (e.g. a pack's `_daftar.json`). */
  filter?: (sourceFile: string) => boolean;
};

export type ImportedAsset = {
  asset: RawAsset;
  /** Library path after import, e.g. `sfx/riser.wav`. */
  file: string;
  /** Project-relative path when `projectId` was given. */
  staged?: string;
  sourcePath: string;
};

export type ImportExternalAssetsReport = {
  root: string;
  imported: ImportedAsset[];
  skipped: Array<{ file: string; reason: string }>;
  manifest?: RawAssetManifest;
};

/**
 * Copy external assets into the library, write their catalog metadata and rebuild the manifest.
 * Names never overwrite an existing file: a collision gets a `-2`, `-3`, … suffix.
 */
export async function importExternalAssets(input: ImportExternalAssetsInput): Promise<ImportExternalAssetsReport> {
  const root = rawAssetLibraryRoot();
  const files = await collectFiles(path.resolve(input.source));
  const skipped: Array<{ file: string; reason: string }> = [];
  const stagedEntries: Array<{ asset: RawAsset; sourcePath: string; file: string }> = [];
  const catalog: Record<string, Partial<RawAsset>> = {};
  const usedFiles = new Set<string>();
  const usedIds = new Set<string>();

  // Existing manifest ids/files, so an import never duplicates a catalog key.
  const previous = await readAssetManifest().catch(() => null);
  for (const asset of previous?.assets || []) {
    usedIds.add(asset.id);
    usedFiles.add(asset.file);
  }

  for (const sourceFile of files) {
    if (input.filter && !input.filter(sourceFile)) continue;
    const fileMeta = input.meta?.(sourceFile);
    const kind = input.kind || detectRawAssetKind(sourceFile);
    if (!kind) {
      skipped.push({ file: sourceFile, reason: 'ekstensi tidak didukung (sfx: wav/mp3/ogg/m4a/aac/flac, overlay: png/svg/webp/gif, image: jpg/png/webp/avif)' });
      continue;
    }
    if (input.kind && detectRawAssetKind(sourceFile) !== input.kind) {
      // A forced kind still accepts any extension the kind covers; otherwise it is a mistake.
      const extension = path.extname(sourceFile).toLowerCase();
      const allowed = input.kind === 'sfx' ? SFX_EXTENSIONS : input.kind === 'overlay' ? OVERLAY_EXTENSIONS : IMAGE_EXTENSIONS;
      if (!allowed.has(extension)) {
        skipped.push({ file: sourceFile, reason: `bukan file ${input.kind}` });
        continue;
      }
    }
    const stat = await fs.stat(sourceFile).catch(() => null);
    if (!stat || stat.size === 0) {
      skipped.push({ file: sourceFile, reason: 'file kosong atau tidak terbaca' });
      continue;
    }

    const extension = path.extname(sourceFile).toLowerCase();
    const baseSlug = slugify(path.basename(sourceFile, extension));
    const folder = RAW_ASSET_FOLDERS[kind];
    let name = `${baseSlug}${extension}`;
    let counter = 2;
    while (usedFiles.has(`${folder}/${name}`)) {
      name = `${baseSlug}-${counter}${extension}`;
      counter += 1;
    }
    const relative = `${folder}/${name}`;
    const destination = path.join(rawAssetFolder(kind), name);
    const idBase = fileMeta?.id ? slugify(fileMeta.id) : input.id && files.length === 1 ? slugify(input.id) : `${ID_PREFIX[kind]}-${baseSlug}`;
    let id = idBase;
    counter = 2;
    while (usedIds.has(id)) {
      id = `${idBase}-${counter}`;
      counter += 1;
    }
    usedFiles.add(relative);
    usedIds.add(id);

    const { roles, category } = defaultsFor(name, kind, { roles: input.roles, category: fileMeta?.category || input.category });
    const tags = [...new Set([kind, category, ...(fileMeta?.tags || []), ...(input.tags || []).map((tag) => tag.trim().toLowerCase()).filter(Boolean)])];
    const label = (fileMeta?.label || (input.label && files.length === 1 ? input.label : humanize(name))).trim();
    let size: { width: number; height: number } | null = null;
    if (kind !== 'sfx') {
      const head = Buffer.alloc(256 * 1024);
      const handle = await fs.open(sourceFile, 'r');
      try {
        const { bytesRead } = await handle.read(head, 0, head.length, 0);
        size = readImageSize(head.subarray(0, bytesRead), extension);
      } finally {
        await handle.close();
      }
    }

    if (!input.dryRun) {
      await fs.mkdir(rawAssetFolder(kind), { recursive: true });
      if (input.move) {
        try {
          await fs.rename(sourceFile, destination);
        } catch (error) {
          // /tmp and the project can sit on different devices (EXDEV): copy, then remove the source.
          if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
          await fs.copyFile(sourceFile, destination);
          await fs.unlink(sourceFile);
        }
      } else await fs.copyFile(sourceFile, destination);
    }

    const asset: RawAsset = {
      id,
      kind,
      file: relative,
      label,
      category,
      tags,
      roles,
      durationSec: 0,
      ...(size ? { width: size.width, height: size.height } : {}),
      ...(input.volume !== undefined ? { volume: Math.min(1, Math.max(0, input.volume)) } : {}),
      description: `External ${kind} imported from ${path.basename(sourceFile)}.`,
    };
    catalog[relative] = {
      id,
      label,
      category,
      tags,
      roles,
      ...(size ? { width: size.width, height: size.height } : {}),
      ...(input.volume !== undefined ? { volume: asset.volume } : {}),
      description: asset.description,
    };
    stagedEntries.push({ asset, sourcePath: sourceFile, file: relative });
  }

  if (input.dryRun) {
    return {
      root,
      imported: stagedEntries.map((entry) => ({ asset: entry.asset, file: entry.file, sourcePath: entry.sourcePath })),
      skipped,
    };
  }

  // The rescan measures WAV/audio durations and merges the metadata written above.
  const manifest = await syncRawAssetManifest({ catalog });
  const byFile = new Map(manifest.assets.map((asset) => [asset.file, asset]));
  const imported: ImportedAsset[] = [];
  for (const entry of stagedEntries) {
    const asset = byFile.get(entry.file) || entry.asset;
    const staged = input.projectId ? await materializeRawAsset(input.projectId, asset) : undefined;
    imported.push({ asset, file: entry.file, sourcePath: entry.sourcePath, ...(staged ? { staged } : {}) });
  }

  return { root, imported, skipped, manifest };
}
