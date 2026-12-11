import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  ensureRawAssetLibrary as ensureLibraryFolders,
  readAssetManifest,
  rawAssetFolder,
  rawAssetLibraryRoot,
  syncRawAssetManifest,
  type RawAsset,
  type RawAssetManifest,
  type RawAssetRole,
} from './assets';
import { generateSfxLibrary, sfxLibraryEntries, type SfxGenerationReport } from './sfx';

/**
 * Bootstrap for the raw asset library.
 *
 * Overlay stickers are generated as transparent SVG (vector, no binary dependency) and background
 * plates as PNG gradients encoded with `zlib` — both deterministic and offline. Sound effects come
 * from `lib/sfx.ts` (FFmpeg, with a Node fallback). `ensureRawAssetLibrary()` creates the folders,
 * writes what is missing and rebuilds `manifest.json`; `npm run assets:init` wraps it.
 */

export type RawAssetSeed = {
  id: string;
  file: string;
  label: string;
  category: string;
  tags: string[];
  roles: RawAssetRole[];
  width: number;
  height: number;
  description: string;
  content: string;
};

/* ------------------------------------------------------------------ */
/* Overlay stickers (SVG)                                              */
/* ------------------------------------------------------------------ */

const starSvg = (): string => {
  const spikes = 16;
  const outer = 366;
  const inner = 166;
  const points: string[] = [];
  for (let index = 0; index < spikes * 2; index += 1) {
    const angle = (Math.PI / spikes) * index - Math.PI / 2;
    const radius = index % 2 === 0 ? outer : inner;
    points.push(`${(400 + Math.cos(angle) * radius).toFixed(1)},${(400 + Math.sin(angle) * radius).toFixed(1)}`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800" width="800" height="800">
  <defs>
    <linearGradient id="star" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#fde047" stop-opacity="0.95"/>
      <stop offset="1" stop-color="#fb923c" stop-opacity="0.88"/>
    </linearGradient>
  </defs>
  <polygon points="${points.join(' ')}" fill="url(#star)"/>
  <circle cx="400" cy="400" r="118" fill="#0b0b0f" fill-opacity="0.28"/>
</svg>
`;
};

const badgeSvg = (): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 540" width="800" height="540">
  <defs>
    <linearGradient id="badge" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#22d3ee" stop-opacity="0.96"/>
      <stop offset="1" stop-color="#a3e635" stop-opacity="0.94"/>
    </linearGradient>
  </defs>
  <rect x="40" y="150" width="720" height="240" rx="118" fill="url(#badge)"/>
  <rect x="40" y="150" width="720" height="240" rx="118" fill="none" stroke="#f8fafc" stroke-opacity="0.55" stroke-width="10"/>
  <circle cx="188" cy="270" r="62" fill="#0b0b0f" fill-opacity="0.22"/>
  <path d="M158 270 l24 26 l44 -52" fill="none" stroke="#ffffff" stroke-width="22" stroke-linecap="round" stroke-linejoin="round"/>
  <rect x="292" y="236" width="352" height="30" rx="15" fill="#f8fafc" fill-opacity="0.92"/>
  <rect x="292" y="286" width="222" height="22" rx="11" fill="#0b0b0f" fill-opacity="0.35"/>
</svg>
`;

const arrowSvg = (): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800" width="800" height="800">
  <defs>
    <linearGradient id="arrow" x1="0" y1="1" x2="1" y2="0">
      <stop offset="0" stop-color="#f472b6" stop-opacity="0.2"/>
      <stop offset="1" stop-color="#f472b6" stop-opacity="0.98"/>
    </linearGradient>
  </defs>
  <path d="M120 690 C 210 470, 300 360, 520 268" fill="none" stroke="url(#arrow)" stroke-width="34" stroke-linecap="round" stroke-dasharray="58 34" stroke-opacity="0.85"/>
  <path d="M520 268 l86 -66 l-18 108 z" fill="#f472b6" fill-opacity="0.95" transform="rotate(8 520 268)"/>
  <circle cx="120" cy="690" r="26" fill="#f472b6" fill-opacity="0.9"/>
</svg>
`;

const underlineSvg = (): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 220" width="1000" height="220">
  <defs>
    <linearGradient id="swash" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#facc15" stop-opacity="0.15"/>
      <stop offset="0.35" stop-color="#facc15" stop-opacity="0.95"/>
      <stop offset="1" stop-color="#f472b6" stop-opacity="0.85"/>
    </linearGradient>
  </defs>
  <path d="M40 140 C 220 66, 470 178, 690 96 C 820 48, 910 78, 962 108" fill="none" stroke="url(#swash)" stroke-width="30" stroke-linecap="round"/>
  <path d="M70 186 C 260 140, 520 206, 740 154 C 850 128, 918 142, 946 160" fill="none" stroke="#fde047" stroke-opacity="0.4" stroke-width="12" stroke-linecap="round"/>
</svg>
`;

const frameSvg = (): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 1500" width="900" height="1500">
  <defs>
    <linearGradient id="frame" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#c4b5fd" stop-opacity="0.9"/>
      <stop offset="1" stop-color="#22d3ee" stop-opacity="0.7"/>
    </linearGradient>
  </defs>
  <rect x="26" y="26" width="848" height="1448" rx="72" fill="none" stroke="url(#frame)" stroke-width="14" stroke-opacity="0.85"/>
  <rect x="62" y="62" width="776" height="1376" rx="54" fill="none" stroke="#f8fafc" stroke-opacity="0.18" stroke-width="6" stroke-dasharray="26 22"/>
</svg>
`;

export const OVERLAY_SEEDS: RawAssetSeed[] = [
  {
    id: 'sticker-star',
    file: 'overlays/sticker-star.svg',
    label: 'Starburst',
    category: 'sticker',
    tags: ['star', 'burst', 'comic', 'emphasis', 'punchline'],
    roles: ['sticker'],
    width: 800,
    height: 800,
    description: 'Comic starburst behind a punchline or an emphasis word.',
    content: starSvg(),
  },
  {
    id: 'sticker-badge',
    file: 'overlays/sticker-badge.svg',
    label: 'Check badge',
    category: 'sticker',
    tags: ['badge', 'check', 'tip', 'label', 'info'],
    roles: ['sticker'],
    width: 800,
    height: 540,
    description: 'Pill badge with a check mark, for a tip or a confirmed point.',
    content: badgeSvg(),
  },
  {
    id: 'sticker-arrow',
    file: 'overlays/sticker-arrow.svg',
    label: 'Pointer arrow',
    category: 'sticker',
    tags: ['arrow', 'pointer', 'callout', 'direction'],
    roles: ['sticker'],
    width: 800,
    height: 800,
    description: 'Dashed pointer arrow that can point at part of the frame.',
    content: arrowSvg(),
  },
  {
    id: 'sticker-underline',
    file: 'overlays/sticker-underline.svg',
    label: 'Swash underline',
    category: 'sticker',
    tags: ['underline', 'swash', 'title', 'emphasis'],
    roles: ['sticker'],
    width: 1000,
    height: 220,
    description: 'Hand-drawn underline for a title or a highlighted phrase.',
    content: underlineSvg(),
  },
  {
    id: 'frame-soft',
    file: 'overlays/frame-soft.svg',
    label: 'Soft frame',
    category: 'sticker',
    tags: ['frame', 'border', 'layout', 'vignette'],
    roles: ['sticker'],
    width: 900,
    height: 1500,
    description: 'Rounded double frame that gives a card-like layout.',
    content: frameSvg(),
  },
];

/* ------------------------------------------------------------------ */
/* Background plates (PNG, no external encoder)                        */
/* ------------------------------------------------------------------ */

type ImageRecipe = {
  seed: Omit<RawAssetSeed, 'content'>;
  top: [number, number, number];
  bottom: [number, number, number];
  glow: { color: [number, number, number]; x: number; y: number; radius: number; strength: number };
};

const IMAGE_RECIPES: ImageRecipe[] = [
  {
    seed: {
      id: 'bg-ink-cyan',
      file: 'images/bg-ink-cyan.png',
      label: 'Ink cyan backdrop',
      category: 'background',
      tags: ['background', 'dark', 'cyan', 'tech', 'vertical'],
      roles: ['backdrop'],
      width: 1080,
      height: 1920,
      description: 'Dark indigo-to-black vertical gradient with a cyan glow at the top left.',
    },
    top: [24, 26, 60],
    bottom: [6, 7, 14],
    glow: { color: [34, 211, 238], x: 0.3, y: 0.22, radius: 0.62, strength: 0.5 },
  },
  {
    seed: {
      id: 'bg-violet-drift',
      file: 'images/bg-violet-drift.png',
      label: 'Violet drift backdrop',
      category: 'background',
      tags: ['background', 'violet', 'purple', 'gradient', 'vertical'],
      roles: ['backdrop'],
      width: 1080,
      height: 1920,
      description: 'Violet gradient with a soft magenta glow at the lower right.',
    },
    top: [44, 30, 92],
    bottom: [10, 8, 22],
    glow: { color: [168, 85, 247], x: 0.68, y: 0.78, radius: 0.6, strength: 0.45 },
  },
  {
    seed: {
      id: 'bg-ember-rose',
      file: 'images/bg-ember-rose.png',
      label: 'Ember rose backdrop',
      category: 'background',
      tags: ['background', 'warm', 'rose', 'dramatic', 'vertical'],
      roles: ['backdrop'],
      width: 1080,
      height: 1920,
      description: 'Warm rose-to-black gradient, for a dramatic explainer opening.',
    },
    top: [62, 22, 34],
    bottom: [12, 5, 9],
    glow: { color: [251, 113, 133], x: 0.24, y: 0.7, radius: 0.58, strength: 0.45 },
  },
];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

/** Minimal truecolour-8 PNG encoder (zlib + CRC32); keeps the bootstrap dependency-free. */
export function encodePng(width: number, height: number, rgb: Buffer): Buffer {
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let row = 0; row < height; row += 1) {
    raw[row * (stride + 1)] = 0;
    rgb.copy(raw, row * (stride + 1) + 1, row * stride, row * stride + stride);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function renderBackdrop(recipe: ImageRecipe): Buffer {
  const { width, height } = recipe.seed;
  const rgb = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    const ratio = y / Math.max(1, height - 1);
    for (let x = 0; x < width; x += 1) {
      const dx = x / width - recipe.glow.x;
      const dy = y / height - recipe.glow.y;
      const distance = Math.sqrt(dx * dx + dy * dy);
      const glow = Math.max(0, 1 - distance / recipe.glow.radius) ** 2;
      // Soft vignette keeps the frame darker at the edges than the centre.
      const edge = Math.min(1, Math.hypot(x / width - 0.5, y / height - 0.5) / 0.72);
      const vignette = 1 - 0.35 * edge * edge;
      const offset = (y * width + x) * 3;
      for (let channel = 0; channel < 3; channel += 1) {
        const base = recipe.top[channel] * (1 - ratio) + recipe.bottom[channel] * ratio;
        const lit = base + recipe.glow.color[channel] * glow * recipe.glow.strength;
        rgb[offset + channel] = Math.max(0, Math.min(255, Math.round(lit * vignette)));
      }
    }
  }
  return encodePng(width, height, rgb);
}

/* ------------------------------------------------------------------ */
/* Catalog + bootstrap                                                 */
/* ------------------------------------------------------------------ */

/** Metadata the manifest sync attaches to each generated file. */
export function rawAssetCatalog(): Record<string, Partial<RawAsset>> {
  const overlayEntries = OVERLAY_SEEDS.map((seed) => [seed.file, {
    id: seed.id,
    label: seed.label,
    category: seed.category,
    tags: seed.tags,
    roles: seed.roles,
    durationSec: 0,
    width: seed.width,
    height: seed.height,
    description: seed.description,
    generated: true,
  }] as const);
  const imageEntries = IMAGE_RECIPES.map((recipe) => [recipe.seed.file, {
    id: recipe.seed.id,
    label: recipe.seed.label,
    category: recipe.seed.category,
    tags: recipe.seed.tags,
    roles: recipe.seed.roles,
    durationSec: 0,
    width: recipe.seed.width,
    height: recipe.seed.height,
    description: recipe.seed.description,
    generated: true,
  }] as const);
  return Object.fromEntries([...overlayEntries, ...imageEntries, ...Object.entries(sfxLibraryEntries())]);
}

async function writeIfMissing(file: string, content: Buffer | string, force: boolean): Promise<boolean> {
  const target = path.join(rawAssetLibraryRoot(), file);
  if (!force) {
    const existing = await fs.stat(target).catch(() => null);
    if (existing && existing.size > 0) return false;
  }
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, content);
  return true;
}

export type RawAssetBootstrapReport = {
  root: string;
  manifest: RawAssetManifest;
  stickers: string[];
  images: string[];
  sfx: SfxGenerationReport;
};

/**
 * Create the folders, generate the missing stickers/plates/SFX and rebuild the manifest.
 *
 * Everything already in the folder is kept: only missing files are written unless `force` is set,
 * and a hand-added asset keeps its manifest metadata from the previous scan.
 */
export async function ensureRawAssetLibrary(options: { force?: boolean } = {}): Promise<RawAssetBootstrapReport> {
  const force = options.force === true;
  await ensureLibraryFolders();

  const stickers: string[] = [];
  for (const seed of OVERLAY_SEEDS) {
    if (await writeIfMissing(seed.file, seed.content, force)) stickers.push(seed.id);
  }

  const images: string[] = [];
  for (const recipe of IMAGE_RECIPES) {
    const target = path.join(rawAssetLibraryRoot(), recipe.seed.file);
    const existing = force ? null : await fs.stat(target).catch(() => null);
    if (existing && existing.size > 0) continue;
    if (await writeIfMissing(recipe.seed.file, renderBackdrop(recipe), true)) images.push(recipe.seed.id);
  }

  const sfx = await generateSfxLibrary({ directory: rawAssetFolder('sfx'), force });
  const manifest = await syncRawAssetManifest({ catalog: rawAssetCatalog() });
  return { root: rawAssetLibraryRoot(), manifest, stickers, images, sfx };
}

/** Existing catalog without writing anything (used by the CLI `list` command). */
export async function currentRawAssetManifest(): Promise<RawAssetManifest> {
  return readAssetManifest();
}
