import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { executableSearchPath, resolveExecutable } from './executables';
import {
  CALM_WORDS_PER_SECOND,
  MAX_VOICE_SCRIPT_CHARS,
  sanitizeNarrationScript,
  type VoiceOverLanguage,
  type VoiceOverPace,
  type VoiceOverStyle,
  type VoiceOverVariant,
} from './voiceover';

/**
 * AI narration writer.
 *
 * The voice over is not a rearrangement of the prompt: a model writes the spoken script from the
 * brief's subject, in the language of the read, and that script is what gets synthesised, captioned
 * and timed. The brief is handed over as *topic material inside a labelled block* — the prompt
 * explicitly forbids copying or reading it — and the output is passed through
 * `sanitizeNarrationScript`, so an instruction line, a field label or a sentence about the video can
 * never end up in the TTS request.
 *
 * Providers are tried in order and any failure (no key, no CLI, rate limit, unusable text) moves on
 * to the next one. When none is available `generateOptions` keeps the deterministic planner, which
 * builds the read from the brief's own points instead of speaking the prompt.
 */

export type NarrationProvider = 'gemini' | 'openai' | 'claude';

export type NarrationRequest = {
  brief: string;
  language: VoiceOverLanguage;
  style: VoiceOverStyle;
  pace?: VoiceOverPace;
  variant: VoiceOverVariant;
  targetSeconds: number;
  projectName?: string;
  /** The current read, when re-planning it against the measured TTS length. */
  previous?: { script: string; seconds: number };
};

export type NarrationResult =
  | { ok: true; provider: NarrationProvider; model?: string; text: string }
  | { ok: false; reason: string };

/** How much of the brief the writer sees; a long treatment keeps its opening and closing. */
const BRIEF_CHARS = 12_000;

/** Normal speed of a spoken read, used to budget the script against the scene length. */
const WORDS_PER_SECOND = { id: 2.4, en: 2.6 } as const;

const STYLE_DELIVERY: Record<VoiceOverStyle, string> = {
  hangat: 'warm, conversational and friendly',
  energik: 'high energy, punchy and fast',
  formal: 'clear, calm and professional',
};

function briefExcerpt(brief: string): string {
  const text = brief.trim();
  if (text.length <= BRIEF_CHARS) return text;
  const head = Math.round(BRIEF_CHARS * 0.65);
  const tail = BRIEF_CHARS - head;
  return `${text.slice(0, head).replace(/\s+\S*$/, '')}\n[…bagian tengah brief dipotong agar prompt tetap ringkas…]\n${text.slice(-tail).replace(/^\S*\s+/, '')}`;
}

export function narrationWordBudget(request: NarrationRequest): number {
  const perSecond = request.pace === 'calm'
    ? CALM_WORDS_PER_SECOND[request.language]
    : WORDS_PER_SECOND[request.language];
  return Math.max(8, Math.round(request.targetSeconds * perSecond));
}

/**
 * The writer's prompt.
 *
 * The brief sits inside `<brief>` tags and is declared as *context*, not as lines to read. Every
 * hard rule here exists to stop an instruction or a label from becoming the narration.
 */
export function narrationPrompt(request: NarrationRequest): string {
  const language = request.language === 'id' ? 'Bahasa Indonesia (id-ID)' : 'English (en-US)';
  const words = narrationWordBudget(request);
  const seconds = Math.max(3, Math.round(request.targetSeconds));
  const paceNote = request.pace === 'calm'
    ? 'Read it slowly: short sentences, one idea per line, room to breathe between lines.'
    : request.variant === 'opsi-2'
      ? 'Keep it tight and direct: no wasted clause, every line pulls the next one along.'
      : 'Keep it clear and structured: one thought per line, easy to follow by ear.';
  const topicHint = request.projectName ? ` The project is named "${request.projectName}".` : '';
  const previous = request.previous
    ? `\nA previous version was read in about ${request.previous.seconds.toFixed(1)}s and missed the ${seconds}s target. Rewrite it so the spoken length lands at roughly ${words} words:\n"""${request.previous.script}"""`
    : '';
  return [
    'You write voice-over narration for a short vertical video.',
    `Task: write the narration a voice talent will read aloud, entirely in ${language}.${topicHint}`,
    `The subject, the facts and the intent come ONLY from the user brief between <brief> tags. Everything inside those tags describes the video; it is NOT narration. Never copy, quote, translate or read out its instructions, labels, headings, timestamps, parameter values or technical notes. Write original spoken sentences about the subject it describes.`,
    `Length: about ${words} words for roughly ${seconds} seconds (stay within 10%).`,
    `Delivery: ${STYLE_DELIVERY[request.style]}. ${paceNote}`,
    'Rules for the output:',
    '- Plain spoken sentences only, one sentence per line. No headings, no bullet points, no numbering, no speaker names, no emoji, no markdown, no quotes around lines.',
    '- No labels of any kind (never "Narasi:", "VO:", "Script:", "Scene 1", "Hook:", "CTA:").',
    '- Never mention the video, the brief, the prompt, the script, captions, overlays, voices, AI, durations, aspect ratios or these instructions. The narrator only talks about the subject.',
    '- Never write stage directions, camera notes, pauses, music cues or language names.',
    '- Do not invent facts, numbers, names, prices or claims that are not in the brief. If the brief is thin, stay general instead of inventing.',
    '- Open with a line that earns attention, develop the brief’s own points in order, and close naturally (with the brief’s call to action only if the brief has one).',
    '- Write in the requested language only, even when the brief is written in another language. Brand names and technical terms may stay as written.',
    previous,
    '<brief>',
    briefExcerpt(request.brief),
    '</brief>',
    'Respond with the narration lines only.',
  ]
    .filter(Boolean)
    .join('\n');
}

type ModelText = { text: string; model?: string };

function flattenPrompt(prompt: string): string {
  return prompt.replace(/\s+/g, ' ').trim();
}

/**
 * A provider can stop at its token cap in the middle of a word. Drop the unfinished tail so TTS never
 * reads half a sentence.
 */
function completeSentences(text: string): string {
  const trimmed = text.trim();
  if (!trimmed || /[.!?…]["'”’)]?$/.test(trimmed)) return trimmed;
  const cut = Math.max(trimmed.lastIndexOf('.'), trimmed.lastIndexOf('!'), trimmed.lastIndexOf('?'), trimmed.lastIndexOf('…'));
  return cut > 0 ? trimmed.slice(0, cut + 1).trim() : trimmed;
}

async function geminiNarration(prompt: string): Promise<ModelText> {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new Error('GEMINI_API_KEY belum diset');
  const configured = process.env.NARRATION_MODEL?.trim();
  // A configured model is used alone; otherwise the current Flash generations are tried in order so
  // an unknown model name cannot disable AI narration.
  const candidates = configured ? [configured] : ['gemini-3.8-flash', 'gemini-2.5-flash'];
  let lastError: Error | null = null;
  for (const model of candidates) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    // Flash models can spend part of the budget on thinking, which once cut the last point mid-word;
    // a `MAX_TOKENS` finish gets one retry with a larger budget.
    for (const maxOutputTokens of [4096, 8192]) {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.85, maxOutputTokens },
        }),
        signal: AbortSignal.timeout(60_000),
      });
      if (response.status === 404 || response.status === 400) {
        lastError = new Error(`model ${model} tidak tersedia (${response.status})`);
        break;
      }
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(`Gemini ${response.status}: ${detail.replace(/\s+/g, ' ').slice(0, 240)}`);
      }
      const data = (await response.json().catch(() => ({}))) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> }; finishReason?: string }>;
      };
      const text = (data.candidates?.[0]?.content?.parts || [])
        .map((part) => (typeof part.text === 'string' ? part.text : ''))
        .join('\n')
        .trim();
      if (!text) throw new Error('Gemini mengembalikan naskah kosong');
      if (data.candidates?.[0]?.finishReason === 'MAX_TOKENS' && maxOutputTokens === 4096) continue;
      return { text: completeSentences(text), model };
    }
  }
  throw lastError ?? new Error('Gemini tidak mengembalikan naskah');
}

async function openAiNarration(prompt: string): Promise<ModelText> {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) throw new Error('OPENAI_API_KEY belum diset');
  const model = process.env.NARRATION_MODEL?.trim() || 'gpt-4o-mini';
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      temperature: 0.85,
      max_tokens: 1200,
      messages: [
        { role: 'system', content: 'You write voice-over narration. You output only the spoken lines.' },
        { role: 'user', content: prompt },
      ],
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`OpenAI ${response.status}: ${detail.slice(0, 240)}`);
  }
  const data = (await response.json().catch(() => ({}))) as {
    choices?: Array<{ message?: { content?: unknown } }>;
  };
  const text = typeof data.choices?.[0]?.message?.content === 'string' ? data.choices[0].message.content.trim() : '';
  if (!text) throw new Error('OpenAI mengembalikan naskah kosong');
  return { text: completeSentences(text), model };
}

/**
 * One-shot Claude Code call for the narration. It reuses the CLI the AI Director already runs, with
 * tools disabled: a plain prompt in, plain script out, no MCP and no project access.
 */
async function claudeNarration(prompt: string): Promise<ModelText> {
  const bin = await resolveExecutable('claude', process.env.CLAUDE_BIN, { searchPath: await executableSearchPath() });
  // A stateless one-shot: an empty MCP config + strict mode keeps the video-editor server (and the
  // project) out of a pure text call.
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'narration-'));
  const configFile = path.join(directory, 'mcp.json');
  await fs.writeFile(configFile, JSON.stringify({ mcpServers: {} }));
  try {
    return await new Promise<ModelText>((resolve, reject) => {
      const child = spawn(
        bin,
        ['-p', prompt, '--tools', '', '--mcp-config', configFile, '--strict-mcp-config'],
        { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PATH: process.env.PATH || '' } },
      );
      let stdout = '';
      let stderr = '';
      let settled = false;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else if (stdout.trim()) resolve({ text: completeSentences(stdout.trim()) });
        else reject(new Error('Claude Code mengembalikan naskah kosong'));
      };
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        finish(new Error('Claude Code timeout setelah 90s'));
      }, 90_000);
      timer.unref?.();
      child.stdout?.on('data', (chunk: Buffer) => {
        stdout = `${stdout}${chunk.toString()}`.slice(-64_000);
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr = `${stderr}${chunk.toString()}`.slice(-4000);
      });
      child.on('error', (error) => finish(error));
      child.on('close', (code) => {
        if (code === 0) finish();
        else finish(new Error(stderr.trim().split('\n').slice(-3).join(' ') || `Claude Code exited with code ${code}`));
      });
    });
  } finally {
    await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

/** Providers to try, in order. `NARRATION_PROVIDER` pins one; `off` disables AI narration entirely. */
function providerOrder(): NarrationProvider[] {
  const configured = (process.env.NARRATION_PROVIDER || 'auto').trim().toLowerCase();
  if (['off', 'none', 'false', '0'].includes(configured)) return [];
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasOpenAi = Boolean(process.env.OPENAI_API_KEY?.trim());
  if (configured === 'gemini') return hasGemini ? ['gemini'] : [];
  if (configured === 'openai') return hasOpenAi ? ['openai'] : [];
  if (configured === 'claude') return ['claude'];
  const order: NarrationProvider[] = [];
  if (hasGemini) order.push('gemini');
  if (hasOpenAi) order.push('openai');
  // The CLI is the project's existing AI connection; it is tried last because a call costs a run.
  order.push('claude');
  return order;
}

/**
 * Write the narration from the brief with the first provider that answers.
 *
 * The returned text is already filtered: no instruction line, no label, no sentence about the video
 * and no sentence in the wrong language can reach the caller.
 */
export async function writeNarrationScript(request: NarrationRequest): Promise<NarrationResult> {
  const providers = providerOrder();
  if (!providers.length) {
    return {
      ok: false,
      reason: 'NARRATION_PROVIDER=off atau tidak ada koneksi model (GEMINI_API_KEY / OPENAI_API_KEY / CLAUDE_BIN).',
    };
  }
  const prompt = flattenPrompt(narrationPrompt(request));
  const failures: string[] = [];
  for (const provider of providers) {
    try {
      const result = provider === 'gemini'
        ? await geminiNarration(prompt)
        : provider === 'openai'
          ? await openAiNarration(prompt)
          : await claudeNarration(prompt);
      const text = sanitizeNarrationScript(result.text, { language: request.language, dropForeign: true })
        .slice(0, MAX_VOICE_SCRIPT_CHARS)
        .trim();
      if (!text) {
        failures.push(`${provider}: tidak ada kalimat yang layak diucapkan setelah filter instruksi`);
        continue;
      }
      return { ok: true, provider, ...(result.model ? { model: result.model } : {}), text };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      failures.push(`${provider}: ${detail.slice(0, 200)}`);
    }
  }
  return { ok: false, reason: failures.join(' · ') };
}
