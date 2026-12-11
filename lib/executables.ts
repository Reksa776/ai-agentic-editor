import fs from 'node:fs/promises';
import {constants as fsConstants} from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const FALLBACK_BIN_DIRS = ['/usr/local/bin', '/usr/bin', '/bin', '/snap/bin', '/opt/ffmpeg/bin'];

export async function executableSearchPath(): Promise<string> {
  const dirs = new Set<string>();
  const add = (value?: string) => {
    if (value) dirs.add(value);
  };

  for (const entry of (process.env.PATH || '').split(path.delimiter)) add(entry);
  add(process.env.NVM_BIN);
  add(process.env.PNPM_HOME);
  if (process.env.NPM_CONFIG_PREFIX) add(path.join(process.env.NPM_CONFIG_PREFIX, 'bin'));
  add(path.dirname(process.execPath));
  add(path.join(os.homedir(), '.local', 'bin'));
  add(path.join(os.homedir(), '.npm-global', 'bin'));
  for (const entry of FALLBACK_BIN_DIRS) add(entry);

  const nvmRoot = process.env.NVM_DIR || path.join(os.homedir(), '.nvm');
  const nvmNodeVersions = path.join(nvmRoot, 'versions', 'node');
  try {
    const versions = await fs.readdir(nvmNodeVersions, {withFileTypes: true});
    for (const version of versions.filter((item) => item.isDirectory()).sort((a, b) => b.name.localeCompare(a.name))) {
      add(path.join(nvmNodeVersions, version.name, 'bin'));
    }
  } catch {
    // NVM is optional; the usual PATH and system locations remain available.
  }

  return [...dirs].join(path.delimiter);
}

async function isExecutable(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export async function resolveExecutable(
  binaryName: string,
  configuredPath: string | undefined,
  options: {fallbackPaths?: string[]; searchPath?: string} = {},
): Promise<string> {
  const searchPath = options.searchPath ?? await executableSearchPath();
  const requested = configuredPath?.trim() || binaryName;
  const candidates: string[] = [];

  if (requested.includes(path.sep)) {
    candidates.push(path.resolve(requested.replace(/^~(?=$|\/)/, os.homedir())));
  } else {
    for (const dir of searchPath.split(path.delimiter)) {
      if (dir) candidates.push(path.join(dir, requested));
    }
  }
  for (const fallbackPath of options.fallbackPaths ?? []) candidates.push(fallbackPath);

  for (const candidate of [...new Set(candidates)]) {
    if (await isExecutable(candidate)) return candidate;
  }

  const locations = [...new Set(candidates)].join(', ');
  const setting=binaryName==='ffmpeg'?'FFMPEG_BIN':binaryName==='ffprobe'?'FFPROBE_BIN':binaryName==='python3'?'PYTHON_BIN':binaryName==='edge-tts'?'EDGE_TTS_BIN':'CLAUDE_BIN';
  const install=binaryName==='ffmpeg'||binaryName==='ffprobe'?' On Ubuntu/Debian, install both with `sudo apt-get install ffmpeg`.':'';
  throw new Error(`${binaryName} executable was not found.${install} Otherwise set ${setting} to its absolute path. Checked: ${locations}`);
}

export async function resolveFfmpegTools() {
  const searchPath = await executableSearchPath();
  const ffmpeg = await resolveExecutable('ffmpeg', process.env.FFMPEG_BIN, {
    searchPath,
    fallbackPaths: ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/bin/ffmpeg', '/snap/bin/ffmpeg', '/opt/ffmpeg/bin/ffmpeg'],
  });
  const ffprobe = await resolveExecutable('ffprobe', process.env.FFPROBE_BIN, {
    searchPath,
    fallbackPaths: ['/usr/bin/ffprobe', '/usr/local/bin/ffprobe', '/bin/ffprobe', '/snap/bin/ffprobe', '/opt/ffmpeg/bin/ffprobe'],
  });
  return {ffmpeg, ffprobe, searchPath};
}
