import {
  currentRawAssetManifest,
  ensureRawAssetLibrary,
  rawAssetCatalog,
} from '../lib/asset-bootstrap';
import { generateSfxLibrary } from '../lib/sfx';
import { rawAssetFolder, rawAssetLibraryRoot, syncRawAssetManifest, RAW_ASSET_KINDS, RAW_ASSET_ROLES, type RawAssetKind, type RawAssetRole } from '../lib/assets';
import { detectRawAssetKind, importExternalAssets } from '../lib/asset-import';
import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Raw asset library CLI.
 *
 *   npm run assets:init            generate missing stickers/plates/SFX and rebuild manifest.json
 *   npm run assets:init -- --force regenerate every generated file
 *   npm run assets:sfx             only (re)generate the sound effects
 *   npm run assets:sync            rescan the folders and update the manifest (hand-added assets)
 *   npm run assets:list            print the current catalog
 *   npm run assets:import -- --from <file|folder> [--kind sfx|overlay|image] [--tags a,b]
 *                               [--role accent] [--category sticker] [--volume 0.4]
 *                               [--project <id>] [--move] [--dry-run]
 */
async function main() {
  const command = process.argv[2] || 'init';
  const force = process.argv.includes('--force');

  if (command === 'init') {
    const report = await ensureRawAssetLibrary({ force });
    console.log(`Library: ${report.root}`);
    console.log(`Manifest: ${report.manifest.assets.length} aset (${report.manifest.assets.filter((asset) => asset.kind === 'sfx').length} SFX, ${report.manifest.assets.filter((asset) => asset.kind === 'overlay').length} overlay, ${report.manifest.assets.filter((asset) => asset.kind === 'image').length} gambar)`);
    console.log(`Sticker baru: ${report.stickers.length ? report.stickers.join(', ') : '-'}`);
    console.log(`Gambar baru: ${report.images.length ? report.images.join(', ') : '-'}`);
    console.log(`SFX engine: ${report.sfx.engine} · baru: ${report.sfx.generated.length ? report.sfx.generated.join(', ') : '-'} · dilewati: ${report.sfx.skipped.length}`);
    for (const warning of report.sfx.warnings) console.warn(`  ! ${warning}`);
    return;
  }

  if (command === 'sfx') {
    const report = await generateSfxLibrary({ directory: rawAssetFolder('sfx'), force });
    const manifest = await syncRawAssetManifest({ catalog: rawAssetCatalog() });
    console.log(`SFX engine: ${report.engine}`);
    console.log(`Baru: ${report.generated.length ? report.generated.join(', ') : '-'}`);
    console.log(`Dilewati: ${report.skipped.length ? report.skipped.join(', ') : '-'}`);
    for (const warning of report.warnings) console.warn(`  ! ${warning}`);
    console.log(`Manifest: ${manifest.assets.length} aset di ${rawAssetLibraryRoot()}`);
    return;
  }

  if (command === 'sync') {
    const manifest = await syncRawAssetManifest({ catalog: rawAssetCatalog() });
    console.log(`Manifest diperbarui: ${manifest.assets.length} aset di ${rawAssetLibraryRoot()}`);
    for (const asset of manifest.assets) {
      console.log(`  ${asset.kind.padEnd(7)} ${asset.id.padEnd(22)} ${asset.durationSec ? `${asset.durationSec.toFixed(2)}s` : '  -  '}  ${asset.tags.join(', ')}`);
    }
    return;
  }

  if (command === 'import') {
    const args = process.argv.slice(3);
    const flag = (name: string): string | undefined => {
      const index = args.indexOf(`--${name}`);
      return index >= 0 ? args[index + 1] : undefined;
    };
    const source = flag('from');
    if (!source) {
      console.error('Usage: tsx scripts/assets.ts import --from <file|folder> [--kind sfx|overlay|image] [--tags a,b] [--role accent] [--category sticker] [--volume 0.4] [--project <id>] [--move] [--dry-run]');
      process.exitCode = 2;
      return;
    }
    const kindArg = flag('kind');
    if (kindArg && !(RAW_ASSET_KINDS as readonly string[]).includes(kindArg)) {
      console.error(`--kind harus salah satu dari: ${RAW_ASSET_KINDS.join(', ')}`);
      process.exitCode = 2;
      return;
    }
    const roleArg = flag('role');
    if (roleArg && !(RAW_ASSET_ROLES as readonly string[]).includes(roleArg)) {
      console.error(`--role harus salah satu dari: ${RAW_ASSET_ROLES.join(', ')}`);
      process.exitCode = 2;
      return;
    }
    const volume = Number(flag('volume'));
    const report = await importExternalAssets({
      source,
      ...(kindArg ? { kind: kindArg as RawAssetKind } : {}),
      ...(roleArg ? { roles: [roleArg as RawAssetRole] } : {}),
      ...(flag('category') ? { category: flag('category') } : {}),
      ...(flag('label') ? { label: flag('label') } : {}),
      ...(flag('id') ? { id: flag('id') } : {}),
      ...(flag('tags') ? { tags: (flag('tags') as string).split(',').map((tag) => tag.trim()).filter(Boolean) } : {}),
      ...(flag('volume') && Number.isFinite(volume) ? { volume } : {}),
      ...(flag('project') ? { projectId: flag('project') } : {}),
      move: args.includes('--move'),
      dryRun: args.includes('--dry-run'),
    });
    console.log(`Library: ${report.root}${args.includes('--dry-run') ? ' (dry run, tidak ada file ditulis)' : ''}`);
    for (const entry of report.imported) {
      const detail = entry.asset.durationSec ? `${entry.asset.durationSec.toFixed(2)}s` : entry.asset.width ? `${entry.asset.width}x${entry.asset.height}` : '-';
      console.log(`  + ${entry.asset.kind.padEnd(7)} ${entry.asset.id.padEnd(24)} ${detail.padEnd(9)} ${entry.file}${entry.staged ? ` → project ${entry.staged}` : ''}`);
    }
    for (const skip of report.skipped) console.warn(`  ! ${skip.file}: ${skip.reason}`);
    if (report.manifest) {
      console.log(`Manifest: ${report.manifest.assets.length} aset (${report.imported.length} baru)`);
    }
    return;
  }

  if (command === 'import-gudang') {
    const args = process.argv.slice(3);
    const dryRun = args.includes('--dry-run');
    const root = path.resolve(args.find((arg) => !arg.startsWith('--')) || 'Gudang Aset Editor Brain/aset');
    // Folder → label prefix. mp4 (overlay/transisi), font and ikon are not library kinds, so they are left out.
    const packs: Array<{ folder: string; prefix: string }> = [
      { folder: 'efek-suara', prefix: 'gsfx' },
      { folder: 'elemen', prefix: 'gel' },
      { folder: 'stiker-3d', prefix: 'gst' },
      { folder: 'overlay', prefix: 'gov' },
    ];
    for (const pack of packs) {
      const directory = path.join(root, pack.folder);
      const list = JSON.parse(await fs.readFile(path.join(directory, '_daftar.json'), 'utf8')) as Array<{ file: string; nama?: string; kata?: string[] }>;
      const byPath = new Map(list.map((entry) => [path.resolve(root, entry.file), entry]));
      const report = await importExternalAssets({
        source: directory,
        dryRun,
        filter: (file) => !path.basename(file).startsWith('_') && detectRawAssetKind(file) !== null,
        meta: (file) => {
          const entry = byPath.get(file);
          const sub = path.basename(path.dirname(file));
          const name = path.basename(file, path.extname(file));
          return {
            id: `${pack.prefix}-${sub === pack.folder ? '' : `${sub}-`}${name}`,
            ...(entry?.nama ? { label: entry.nama } : {}),
            tags: [...new Set([pack.folder, sub, ...(entry?.kata || [])].map((tag) => tag.toLowerCase().trim()).filter(Boolean))],
            ...(pack.folder === 'efek-suara' ? {} : { category: pack.folder === 'stiker-3d' ? 'sticker-3d' : pack.folder === 'elemen' ? 'elemen' : 'overlay-frame' }),
          };
        },
      });
      console.log(`${pack.folder}: ${report.imported.length} masuk, ${report.skipped.length} dilewati${dryRun ? ' (dry run)' : ''}`);
      for (const skip of report.skipped.slice(0, 5)) console.warn(`  ! ${skip.file}: ${skip.reason}`);
      if (report.manifest) console.log(`  manifest: ${report.manifest.assets.length} aset`);
    }
    return;
  }

  if (command === 'list') {
    const manifest = await currentRawAssetManifest();
    console.log(`Library: ${rawAssetLibraryRoot()} · ${manifest.assets.length} aset`);
    for (const asset of manifest.assets) {
      console.log(`  ${asset.kind.padEnd(7)} ${asset.id.padEnd(22)} ${asset.category.padEnd(10)} ${asset.durationSec ? `${asset.durationSec.toFixed(2)}s` : '  -  '}  ${asset.roles.join('/') || '-'}  [${asset.tags.join(', ')}]`);
    }
    return;
  }

  console.error('Usage: tsx scripts/assets.ts <init|sfx|sync|list|import|import-gudang> [--force] [--from <file|folder> ...]');
  process.exitCode = 2;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
