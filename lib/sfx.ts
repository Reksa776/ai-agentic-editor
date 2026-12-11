import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveFfmpegTools } from './executables';

/**
 * Local sound-FX generator.
 *
 * Every effect is synthesised from scratch — no sample library, no network call — and written as a
 * mono 44.1 kHz WAV into `<library>/sfx/`. The primary engine is FFmpeg (`/usr/bin/ffmpeg`, or
 * `FFMPEG_BIN`) driven by `lavfi` sources (`sine`, `anoisesrc`) and audio filters (`afade`, `aecho`,
 * `tremolo`, `lowpass`, `amix`). When FFmpeg is not installed on the host a deterministic pure-Node
 * synthesiser writes the same recipes, so the library is never empty and a generation never depends
 * on a binary being present.
 */

export const SFX_SAMPLE_RATE = 44_100;

export type SfxEngine = 'ffmpeg' | 'node';

export type SfxRecipe = {
  /** File name (`<id>.wav`) and manifest id suffix (`sfx-<id>`). */
  id: string;
  label: string;
  /** `transition` | `accent` | `impact` | `ambient` | `notice`. */
  category: string;
  tags: string[];
  /** Beat roles from `lib/assets.ts` this effect is made for. */
  roles: string[];
  /** Nominal length; the real length is measured from the written file. */
  durationSec: number;
  /** Suggested mix level under a voice over. */
  volume: number;
  description: string;
  /** Args after the ffmpeg binary; the output path is appended by the generator. */
  ffmpegArgs: () => string[];
  /** Deterministic fallback (used only when ffmpeg is unavailable or a command fails). */
  synth: (sampleRate: number) => Float32Array;
};

/** Fill a sample buffer from a per-sample generator. */
function render(seconds: number, sampleRate: number, value: (t: number, index: number) => number): Float32Array {
  const length = Math.max(1, Math.round(seconds * sampleRate));
  const samples = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    const sample = value(index / sampleRate, index);
    samples[index] = Number.isFinite(sample) ? Math.max(-1, Math.min(1, sample)) : 0;
  }
  return samples;
}

/** Keep a synthesised effect below full scale; layered echoes must never clip the WAV. */
function normalizeSamples(samples: Float32Array, peak = 0.9): Float32Array {
  let maximum = 0;
  for (const sample of samples) maximum = Math.max(maximum, Math.abs(sample));
  if (maximum === 0 || maximum <= peak) return samples;
  const gain = peak / maximum;
  for (let index = 0; index < samples.length; index += 1) samples[index] *= gain;
  return samples;
}

/** Seeded noise so the generated file is identical on every run. */
function noiseSource(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state / 0xffffffff) * 2 - 1;
  };
}

const pcmArgs = ['-ac', '1', '-ar', String(SFX_SAMPLE_RATE), '-c:a', 'pcm_s16le'];

export const SFX_RECIPES: SfxRecipe[] = [
  {
    id: 'pop',
    label: 'Pop',
    category: 'accent',
    tags: ['pop', 'ui', 'accent', 'short', 'tiktok'],
    roles: ['accent', 'transition'],
    durationSec: 0.3,
    volume: 0.42,
    description: 'Short pitched blip with a fast decay; lands an overlay badge or a caption chunk.',
    ffmpegArgs: () => [
      '-f', 'lavfi', '-i', 'sine=frequency=880:duration=0.30',
      '-af', 'asetrate=44100*1.35,aresample=44100,afade=t=in:st=0:d=0.004,afade=t=out:st=0.05:d=0.25,volume=0.9',
      ...pcmArgs,
    ],
    synth: (sampleRate) => {
      const seconds = 0.3;
      let phase = 0;
      return render(seconds, sampleRate, (t, index) => {
        const progress = index / Math.max(1, Math.round(seconds * sampleRate));
        const frequency = 900 - 660 * Math.min(1, progress * 1.4);
        phase += (2 * Math.PI * frequency) / sampleRate;
        const envelope = Math.exp(-t * 16) * Math.min(1, t / 0.004);
        return Math.sin(phase) * envelope * 0.85;
      });
    },
  },
  {
    id: 'click',
    label: 'Click',
    category: 'accent',
    tags: ['click', 'ui', 'tick', 'beat', 'small'],
    roles: ['notice', 'accent'],
    durationSec: 0.12,
    volume: 0.3,
    description: 'Tiny high tick for a numbered point or a small UI motion.',
    ffmpegArgs: () => [
      '-f', 'lavfi', '-i', 'sine=frequency=2100:duration=0.12',
      '-af', 'highpass=f=900,afade=t=out:st=0.004:d=0.11,volume=0.7',
      ...pcmArgs,
    ],
    synth: (sampleRate) => render(0.12, sampleRate, (t) => {
      const envelope = Math.exp(-t * 55) * Math.min(1, t / 0.001);
      return (Math.sin(2 * Math.PI * 2100 * t) * 0.8 + Math.sin(2 * Math.PI * 3400 * t) * 0.2) * envelope;
    }),
  },
  {
    id: 'whoosh',
    label: 'Whoosh',
    category: 'transition',
    tags: ['whoosh', 'swoosh', 'transition', 'swipe', 'noise'],
    roles: ['intro', 'transition'],
    durationSec: 1.1,
    volume: 0.4,
    description: 'Filtered-noise swell that covers a wipe, a zoom or the opening cut.',
    ffmpegArgs: () => [
      '-f', 'lavfi', '-i', 'anoisesrc=color=pink:duration=1.10:amplitude=0.6:seed=7',
      '-af', 'highpass=f=250,lowpass=f=5200,tremolo=f=7:d=0.35,afade=t=in:st=0:d=0.5,afade=t=out:st=0.72:d=0.38,volume=0.9',
      ...pcmArgs,
    ],
    synth: (sampleRate) => {
      const seconds = 1.1;
      const length = Math.round(seconds * sampleRate);
      const random = noiseSource(7);
      let lowpass = 0;
      const samples = render(seconds, sampleRate, (_t, index) => {
        const progress = index / length;
        const cutoff = 320 + 5200 * Math.sin(Math.PI * Math.min(1, progress * 1.05));
        const alpha = Math.min(0.95, (2 * Math.PI * cutoff) / (sampleRate + 2 * Math.PI * cutoff));
        lowpass += alpha * (random() - lowpass);
        const swell = Math.pow(Math.sin(Math.PI * Math.min(1, progress * 0.95)), 1.6);
        const tail = Math.max(0, 1 - Math.max(0, progress - 0.85) / 0.15);
        return lowpass * swell * tail * 1.6;
      });
      return normalizeSamples(samples, 0.85);
    },
  },
  {
    id: 'punchline',
    label: 'Punchline impact',
    category: 'impact',
    tags: ['impact', 'punch', 'bass', 'punchline', 'hit'],
    roles: ['punchline'],
    durationSec: 0.9,
    volume: 0.38,
    description: 'Low thump plus a short noise burst for the one loud comic beat of the edit.',
    ffmpegArgs: () => [
      '-f', 'lavfi', '-i', 'anoisesrc=color=brown:duration=0.90:amplitude=1:seed=11',
      '-f', 'lavfi', '-i', 'sine=frequency=62:duration=0.90',
      '-filter_complex', '[0:a]lowpass=f=1600,afade=t=out:st=0.03:d=0.85[n];[1:a]afade=t=out:st=0.03:d=0.85[s];[n][s]amix=inputs=2:duration=longest:normalize=0,volume=1.05[a]',
      '-map', '[a]',
      ...pcmArgs,
    ],
    synth: (sampleRate) => {
      const seconds = 0.9;
      const random = noiseSource(11);
      let brown = 0;
      let phase = 0;
      const samples = render(seconds, sampleRate, (t) => {
        brown = (brown + random() * 0.08) * 0.995;
        phase += (2 * Math.PI * 62) / sampleRate;
        const thump = Math.sin(phase) * Math.exp(-t * 7);
        const grit = brown * Math.exp(-t * 11) * 2.2;
        return (thump * 0.75 + grit * 0.5) * Math.min(1, t / 0.006);
      });
      const delay = Math.round(0.16 * sampleRate);
      for (let index = delay; index < samples.length; index += 1) {
        samples[index] += samples[index - delay] * 0.32;
      }
      return normalizeSamples(samples, 0.88);
    },
  },
  {
    id: 'ambient',
    label: 'Ambient bed',
    category: 'ambient',
    tags: ['ambient', 'bed', 'pad', 'soft', 'background', 'explainer'],
    roles: ['ambient'],
    durationSec: 9,
    volume: 0.14,
    description: 'Soft detuned drone with a slow tremolo; a quiet bed under a long-take explanation.',
    ffmpegArgs: () => [
      '-f', 'lavfi', '-i', 'sine=frequency=110:duration=9',
      '-f', 'lavfi', '-i', 'sine=frequency=164.81:duration=9',
      '-f', 'lavfi', '-i', 'sine=frequency=220:duration=9',
      '-filter_complex', '[0:a][1:a][2:a]amix=inputs=3:duration=longest:normalize=0,tremolo=f=0.18:d=0.5,lowpass=f=1200,afade=t=in:st=0:d=1.5,afade=t=out:st=7.4:d=1.6,volume=0.35[a]',
      '-map', '[a]',
      ...pcmArgs,
    ],
    synth: (sampleRate) => {
      const seconds = 9;
      const frequencies = [110, 164.81, 220];
      return render(seconds, sampleRate, (t) => {
        let sum = 0;
        frequencies.forEach((frequency, index) => {
          const detune = 1 + Math.sin(t * 0.11 + index) * 0.0016;
          sum += Math.sin(2 * Math.PI * frequency * detune * t) / (index + 1.6);
        });
        const tremolo = 0.72 + 0.28 * Math.sin(2 * Math.PI * 0.18 * t);
        const fadeIn = Math.min(1, t / 1.5);
        const fadeOut = Math.min(1, Math.max(0, (seconds - t) / 1.6));
        return sum * tremolo * fadeIn * fadeOut * 0.32;
      });
    },
  },
  {
    id: 'ding',
    label: 'Ding',
    category: 'notice',
    tags: ['ding', 'bell', 'notice', 'chime', 'reveal'],
    roles: ['notice', 'accent'],
    durationSec: 2.2,
    volume: 0.28,
    description: 'Bright bell with two echoes; marks a reveal or the last numbered point.',
    ffmpegArgs: () => [
      '-f', 'lavfi', '-i', 'sine=frequency=1318:duration=2.20',
      '-af', 'aecho=0.8:0.75:180|360:0.28|0.16,afade=t=out:st=0.1:d=2.1,volume=0.7',
      ...pcmArgs,
    ],
    synth: (sampleRate) => {
      const seconds = 2.2;
      const samples = render(seconds, sampleRate, (t) => {
        const envelope = Math.exp(-t * 2.1) * Math.min(1, t / 0.003);
        const tone = Math.sin(2 * Math.PI * 1318 * t) + Math.sin(2 * Math.PI * 1976 * t) * 0.4;
        return tone * envelope * 0.45;
      });
      [0.18, 0.36, 0.54].forEach((offset, index) => {
        const delay = Math.round(offset * sampleRate);
        const gain = 0.28 / (index + 1);
        for (let sample = delay; sample < samples.length; sample += 1) {
          samples[sample] += samples[sample - delay] * gain;
        }
      });
      return normalizeSamples(samples, 0.85);
    },
  },
];

/** 16-bit mono WAV container for the fallback synthesiser. */
export function wavFromSamples(samples: Float32Array, sampleRate = SFX_SAMPLE_RATE): Buffer {
  const data = Buffer.alloc(samples.length * 2);
  for (let index = 0; index < samples.length; index += 1) {
    const value = Math.max(-1, Math.min(1, samples[index]));
    data.writeInt16LE(Math.round(value * 32767), index * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

export type SfxGenerationReport = {
  engine: SfxEngine;
  generated: string[];
  skipped: string[];
  warnings: string[];
};

let ffmpegPromise: Promise<string | null> | null = null;

/** Resolve the FFmpeg binary once (`FFMPEG_BIN` → PATH → `/usr/bin/ffmpeg`); null when absent. */
export function resolveSfxFfmpeg(): Promise<string | null> {
  if (!ffmpegPromise) {
    ffmpegPromise = resolveFfmpegTools()
      .then((tools) => tools.ffmpeg)
      .catch(() => null);
  }
  return ffmpegPromise;
}

const execFileAsync = promisify(execFile) as unknown as (
  file: string,
  args: string[],
  options?: { timeout?: number; maxBuffer?: number },
) => Promise<{ stdout: string; stderr: string }>;

function runFfmpeg(binary: string, args: string[]): Promise<void> {
  return execFileAsync(binary, args, { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 }).then(() => undefined);
}

/**
 * Write every recipe that is missing (or all of them with `force`) into `options.directory`.
 *
 * A failing FFmpeg command never fails the run: that recipe falls back to the Node synthesiser and
 * the warning is reported, so a partially installed FFmpeg build cannot break the library.
 */
export async function generateSfxLibrary(options: { directory: string; force?: boolean }): Promise<SfxGenerationReport> {
  await fs.mkdir(options.directory, { recursive: true });
  const ffmpeg = await resolveSfxFfmpeg();
  const report: SfxGenerationReport = {
    engine: ffmpeg ? 'ffmpeg' : 'node',
    generated: [],
    skipped: [],
    warnings: ffmpeg
      ? []
      : ['ffmpeg tidak ditemukan (FFMPEG_BIN/PATH//usr/bin/ffmpeg); SFX dibuat dengan sintesis Node deterministik.'],
  };

  for (const recipe of SFX_RECIPES) {
    const target = path.join(options.directory, `${recipe.id}.wav`);
    if (!options.force) {
      const existing = await fs.stat(target).catch(() => null);
      if (existing && existing.size > 1000) {
        report.skipped.push(recipe.id);
        continue;
      }
    }
    let written = false;
    if (ffmpeg) {
      try {
        await runFfmpeg(ffmpeg, [...recipe.ffmpegArgs(), '-y', target]);
        written = true;
      } catch (error) {
        report.warnings.push(`${recipe.id}: ffmpeg gagal (${error instanceof Error ? error.message.slice(0, 200) : String(error)}); memakai sintesis Node.`);
        report.engine = 'node';
      }
    }
    if (!written) {
      await fs.writeFile(target, wavFromSamples(recipe.synth(SFX_SAMPLE_RATE)));
    }
    const written_stat = await fs.stat(target).catch(() => null);
    if (!written_stat || written_stat.size <= 1000) {
      report.warnings.push(`${recipe.id}: file hasil generate kosong atau hilang.`);
      continue;
    }
    report.generated.push(recipe.id);
  }

  return report;
}

/** Manifest entries for the generated SFX, keyed by library-relative file. */
export function sfxLibraryEntries(): Record<string, {
  id: string;
  label: string;
  category: string;
  tags: string[];
  roles: string[];
  durationSec: number;
  volume: number;
  description: string;
  generated: true;
}> {
  return Object.fromEntries(SFX_RECIPES.map((recipe) => [`sfx/${recipe.id}.wav`, {
    id: `sfx-${recipe.id}`,
    label: recipe.label,
    category: recipe.category,
    tags: [...recipe.tags],
    roles: [...recipe.roles],
    durationSec: recipe.durationSec,
    volume: recipe.volume,
    description: recipe.description,
    generated: true as const,
  }]));
}
