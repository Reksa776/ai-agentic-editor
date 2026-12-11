import {
  currentRawAssetManifest,
  ensureRawAssetLibrary,
  rawAssetCatalog,
} from '../lib/asset-bootstrap';
import { generateSfxLibrary } from '../lib/sfx';
import { rawAssetFolder, rawAssetLibraryRoot, syncRawAssetManifest } from '../lib/assets';

/**
 * Raw asset library CLI.
 *
 *   npm run assets:init            generate missing stickers/plates/SFX and rebuild manifest.json
 *   npm run assets:init -- --force regenerate every generated file
 *   npm run assets:sfx             only (re)generate the sound effects
 *   npm run assets:sync            rescan the folders and update the manifest (hand-added assets)
 *   npm run assets:list            print the current catalog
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

  if (command === 'list') {
    const manifest = await currentRawAssetManifest();
    console.log(`Library: ${rawAssetLibraryRoot()} · ${manifest.assets.length} aset`);
    for (const asset of manifest.assets) {
      console.log(`  ${asset.kind.padEnd(7)} ${asset.id.padEnd(22)} ${asset.category.padEnd(10)} ${asset.durationSec ? `${asset.durationSec.toFixed(2)}s` : '  -  '}  ${asset.roles.join('/') || '-'}  [${asset.tags.join(', ')}]`);
    }
    return;
  }

  console.error('Usage: tsx scripts/assets.ts <init|sfx|sync|list> [--force]');
  process.exitCode = 2;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
