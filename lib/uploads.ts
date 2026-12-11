import fs from 'node:fs/promises';
import path from 'node:path';
import { projectFilePath, isVideoFilename, isAudioFilename, ensureProject } from './projects';

export type UploadKind = 'reference' | 'source';
export const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_BYTES || 4 * 1024 * 1024 * 1024);

export function normalizeUploadKind(value: unknown): UploadKind {
  return value === 'reference' ? 'reference' : 'source';
}

/** Sanitize a browser-provided relative path; keeps folder structure but strips traversal. */
export function sanitizeRelativeUploadPath(input: string): string {
  const segments = input
    .replaceAll('\\', '/')
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment && segment !== '.' && segment !== '..');
  const cleaned = segments.map((segment) => segment.replace(/[^\w.\- ()]/g, '_')).join('/');
  if (!cleaned) throw new Error('File path is empty.');
  return cleaned;
}

export function isAllowedUpload(relativePath: string): boolean {
  return isVideoFilename(relativePath) || isAudioFilename(relativePath);
}

export function destinationRelativePath(kind: UploadKind, relativePath: string): string {
  const safe = sanitizeRelativeUploadPath(relativePath);
  return `${kind === 'reference' ? 'reference' : 'sources'}/${safe}`;
}

export async function saveUploadedFile(
  projectId: string,
  kind: UploadKind,
  relativePath: string,
  data: Uint8Array,
): Promise<{ relativePath: string; size: number; kind: UploadKind }> {
  if (!isAllowedUpload(relativePath)) throw new Error(`Unsupported media type for ${relativePath}. Upload video or audio files.`);
  if (data.byteLength === 0) throw new Error(`${relativePath} is empty.`);
  if (data.byteLength > MAX_UPLOAD_BYTES) throw new Error(`${relativePath} exceeds the ${MAX_UPLOAD_BYTES} byte upload limit.`);
  await ensureProject(projectId);
  const relative = destinationRelativePath(kind, relativePath);
  const absolute = projectFilePath(projectId, relative);
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  const temporary = `${absolute}.${process.pid}-${Date.now()}.part`;
  try {
    await fs.writeFile(temporary, data);
    await fs.rename(temporary, absolute);
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
  return { relativePath: relative, size: data.byteLength, kind };
}

/** Import media from a server-side path (directory or single file). */
export async function importFromServerPath(
  projectId: string,
  kind: UploadKind,
  sourcePath: string,
): Promise<Array<{ relativePath: string; size: number }>> {
  const resolved = path.resolve(sourcePath);
  if (!path.isAbsolute(sourcePath)) throw new Error('Directory path must be absolute.');
  const forbidden = ['/proc', '/sys', '/dev', '/etc', '/root', '/boot'];
  if (forbidden.some((root) => resolved === root || resolved.startsWith(`${root}/`))) {
    throw new Error('Importing from this system location is not allowed.');
  }
  const allowRoots = (process.env.LOCAL_IMPORT_ROOTS || '').split(',').map((entry) => entry.trim()).filter(Boolean);
  if (allowRoots.length && !allowRoots.some((root) => resolved === path.resolve(root) || resolved.startsWith(`${path.resolve(root)}${path.sep}`))) {
    throw new Error(`Path is outside LOCAL_IMPORT_ROOTS (${allowRoots.join(', ')}).`);
  }

  const stat = await fs.stat(resolved).catch(() => null);
  if (!stat) throw new Error(`Path not found: ${resolved}`);

  const files: Array<{ absolute: string; relative: string }> = [];
  if (stat.isFile()) {
    if (!isAllowedUpload(resolved)) throw new Error('Selected file is not a supported media file.');
    files.push({ absolute: resolved, relative: path.basename(resolved) });
  } else if (stat.isDirectory()) {
    const walk = async (directory: string, prefix: string): Promise<void> => {
      if (files.length >= 500) return;
      const entries = await fs.readdir(directory, { withFileTypes: true });
      for (const entry of entries) {
        if (files.length >= 500) break;
        if (entry.name.startsWith('.')) continue;
        const entryPath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          await walk(entryPath, `${prefix}${entry.name}/`);
        } else if (entry.isFile() && isAllowedUpload(entry.name)) {
          files.push({ absolute: entryPath, relative: `${prefix}${entry.name}` });
        }
      }
    };
    await walk(resolved, '');
  } else {
    throw new Error('Path must be a file or directory.');
  }

  if (!files.length) throw new Error('No supported video/audio files were found at this path.');
  const imported: Array<{ relativePath: string; size: number }> = [];
  for (const file of files) {
    const fileStat = await fs.stat(file.absolute);
    if (fileStat.size > MAX_UPLOAD_BYTES) continue;
    const relative = destinationRelativePath(kind, file.relative);
    const destination = projectFilePath(projectId, relative);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.copyFile(file.absolute, destination);
    imported.push({ relativePath: relative, size: fileStat.size });
  }
  if (!imported.length) throw new Error('Every matching file exceeded the upload size limit.');
  return imported;
}
