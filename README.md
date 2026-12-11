# Agentic AI Video Editor (LAN starter)

Next.js App Router editor scaffold for an Ubuntu/Debian server and browser clients on a trusted LAN. The project folder is the source of truth; each project stores `timeline.json`, `transcript.json`, original media and `assets/` beneath `PROJECTS_ROOT` (default `/srv/video-projects`).

## Run

1. Install Node.js 20+, FFmpeg, Claude Code CLI, and Samba on the server.
2. `npm install`; create `/srv/video-projects` and grant the service account read/write access.
3. Set `PROJECTS_ROOT=/srv/video-projects` and optionally `CLAUDE_BIN=/path/to/claude`.
4. Authenticate Claude CLI as the service account (`claude` once), then `npm run dev` for development or `npm run build && npm start`.
5. Open `http://SERVER-IP:3000`. Configure firewall for trusted LAN clients only.

`mcp-config.json` launches the stdio MCP server via `npm run --silent mcp` so npm's banner never corrupts the MCP stdout protocol. Claude CLI runs per request with a 14 minute timeout. `POST /api/projects/:id/ingest` accepts `{ "filename": "input.mp4" }` after placing the media file in that project directory. It probes metadata, extracts mono 16 kHz `audio.wav`, and runs word-level STT. The adapter prefers local faster-whisper (`python3 -m pip install faster-whisper`), then uses the configured Whisper-compatible API if `WHISPER_API_KEY` is set. Configure `WHISPER_PROVIDER=api` to skip local inference, `WHISPER_API_URL` for Groq or another compatible endpoint, and `WHISPER_MODEL` for the provider model. The normalized transcript is `{ words: [{ word, start, end }], fullText, language, sttProvider }` in seconds. If STT fails, media files are retained and `transcript.json` records `sttStatus: "error"` and `sttError`; the API responds with status 502.

## Authentication

The editor is login-first. `/login` posts credentials to `/api/auth/login`, which sets a signed, HTTP-only session cookie (`ai-editor-session`). `middleware.ts` blocks every editor page, API route and `/media/*` request without a valid session: pages redirect to `/login?next=…`, API and media requests receive `401 JSON`. Sessions last 12 hours and are signed with `AUTH_SECRET`. The Remotion renderer runs in a headless browser with no session cookie, so the render route signs its `/media/*` URLs with an internal token (`?mediaToken=…`, HMAC keyed by `MEDIA_TOKEN` or `AUTH_SECRET`) that middleware accepts for media only — footage, images and voice-over audio load during a render without exposing any other route.

Credentials come from `AUTH_EMAIL` + `AUTH_PASSWORD` (single user) or `AUTH_USERS="email:password,email2:password2"` (multiple users). If none are configured, the development fallback is `admin@local` / `editor123`. Set `AUTH_SHOW_DEV_CREDENTIALS=1` to show a local dev hint card on the login page (turn it off in production). Set `AUTH_SECRET` to a long random value so sessions survive restarts.

## Editor workflow (top to bottom)

1. **Header & session bar** — project selector/create, active user badge, logout, render status/download, CapCut export.
2. **Referensi (Upload File)** — upload a reference video; `ffprobe` metadata and best-effort scene detection produce hook style, cut pacing and caption style notes (`reference.json`). The **Video → Skill (AI)** card analyses pacing, motion graphics, cartoon style, narration tone and layout, then saves the result as a reusable skill and activates it for the next generation.
3. **Upload Mentahan Video** — file upload, URL import, folder upload (`webkitdirectory`), or server directory import (`showDirectoryPicker()` with a manual path fallback). Detected clips are listed from the project directory so one can be processed.
4. **Prompting / Add Skill** — chat instructions, a **Preset gaya** selector (`Auto` or `Slow explainer · long take`), reusable skills (`<PROJECTS_ROOT>/skills.json`) with toggles and an Add Skill modal, then generation of two distinct outputs.
5. **Video Jadi Ada 2** — Opsi 1 and Opsi 2 side by side with Remotion previews, duration, edit summary, select-to-timeline, and per-option MP4 render/download.
6. **Timeline Editing** — video, B-roll, caption, audio, **motion graphic** and **cartoon animation** tracks; select, drag timing, trim, speed/scale/position/rotation/opacity, split, delete, add clips or overlays, caption editing and overlay preset/pose/expression editing. Saving revises the active option (`options.json`).

Generation uses the local Claude Code + MCP agent when available (an option runs to completion — no turn cap and no watchdog unless `AGENT_OPTION_TIMEOUT_MS` / `AGENT_MAX_TURNS` is set) and falls back to a deterministic local edit otherwise. Selecting an option copies its timeline over `timeline.json`; per-option renders are written to `<project>/outputs/<option-id>.mp4`. Both paths place overlays into Opsi 1 and Opsi 2 from the prompt, reference notes, active skills and transcript.

## Motion graphics & cartoon animation

`timeline.json` and each option in `options.json` store two extra tracks alongside the legacy tracks:

- `tracks.motionGraphics: MotionGraphicClip[]` — animated titles/hooks, callout badges, kinetic text, progress/highlight bars and wipe/zoom transitions. Shared transform fields are `x`/`y` (percent of frame), `scale`, `rotation`, `opacity`, `easing`, optional `keyframes` and `speed`, plus `preset`, `text`, `subtext`, `accent`, `textColor`, `align`, `direction`, `progress` and an optional custom `src`.
- `tracks.cartoons: CartoonClip[]` — layered cartoon characters, props, comic effects and popups with pose, expression, palette, speech timing, optional `src` and optional `sprite` metadata. They share the same transform/keyframe fields.

A style preset can ask for the slower "gentle" entrance (`entrance: 'gentle'`): a ~0.9s fade/rise with a tiny scale settle and no spin, used by the long-take preset below instead of the snappy cut entrance.

Older projects without these tracks are normalized on read and write (`normalizeTimeline()` in `types/timeline.ts`), so `tes-01`, `raw.mp4`, captions, B-roll and audio projects keep working unchanged. The Remotion renderer (`remotion/motion/`, wired through `remotion/TimelineComposition.tsx`) drives the editor preview and MP4 renders with `useCurrentFrame()`, `interpolate()` and `spring()`; all motion is deterministic and there are no CSS transitions. Every overlay picks one of six seeded entrances (rise, pop, slide from either side, drop, horizontal wipe) with a mirrored exit and a slow ambient drift, so consecutive clips never move the same way; characters blink, squash on landing and use varied poses, captions pop word-by-word, and footage-free scenes get an animated gradient backdrop plus a vignette. Text layers stay above the bottom caption band (`y` ≈ 5–10 for the top progress bar, 16–34 for headlines, 56–70 for emphasis).

Built-in skills **Motion Graphics Director** and **Cartoon Animation Director** are always listed in Prompting / Add Skill and can be toggled per generation. Custom **Add Skill** still works; built-in skills cannot be deleted.

## Raw asset library (SFX, overlay stickers, images)

`assets-library/` at the application root (`RAW_ASSETS_ROOT` overrides it) is a reusable, fully offline library of raw assets plus one `manifest.json` catalog:

```
assets-library/
  manifest.json   # id, kind, file, label, category, tags, roles, durationSec, width/height
  sfx/            # pop, click, whoosh, punchline, ambient, ding (mono 44.1 kHz WAV)
  overlays/       # transparent SVG stickers (star, badge, arrow, underline, frame)
  images/         # 1080x1920 PNG background plates
```

Every entry carries `tags`, `category` and `durationSec` (0 for stills), so the local builder and the AI Director can search by beat instead of guessing a path. `roles` map an asset to the narration beat it serves: `intro`, `accent`, `transition`, `punchline`, `ambient`, `notice`, `sticker`, `backdrop`.

```bash
npm run assets:init            # generate what is missing + rebuild manifest.json
npm run assets:init -- --force # regenerate every generated file
npm run assets:sfx             # only (re)generate the sound effects
npm run assets:sync            # rescan the folders (hand-added assets) and update the manifest
npm run assets:list            # print the catalog
```

**Sound FX generator.** `lib/sfx.ts` synthesises each effect from FFmpeg `lavfi` sources (`sine`, `anoisesrc`) and audio filters (`afade`, `aecho`, `tremolo`, `lowpass`, `amix`) into mono 44.1 kHz WAV: `pop`, `click`, `whoosh`, `punchline` (low thump + noise burst), `ambient` (soft 9s bed) and `ding`. FFmpeg is resolved like the rest of the app (`FFMPEG_BIN` → `PATH` → `/usr/bin/ffmpeg`). On a host without FFmpeg (and whenever a command fails) the same recipes are produced by a deterministic pure-Node synthesiser, so the library is never empty and a generation never depends on the binary.

**How an option uses them.** `planRawAssets()` matches the option's beats against the manifest, stages the chosen files into `<project>/assets/<kind>/` and hands the paths to the builder:

- one intro whoosh at frame 0, a soft ambient bed on reads longer than 8s, one accent around the middle beat, one punchline before the closing CTA and (standard pacing only) a light notice on the point list — every clip is clamped to the scene, so audio never runs past the last frame;
- one transparent sticker (`sticker` preset) inside the safe zone, and for footage-free options a full-frame `image` plate behind every other layer instead of the flat gradient backdrop.

Timeline clips reference the project-relative copy (`assets/sfx/pop.wav`) exactly like footage and voice over, so `/media/<project>/…` serves them in the Preview and in the MP4 render with the same `?mediaToken=` signing — no extra route and no 401 for the headless renderer.

**Adding a new raw asset.** Drop the file into the matching folder and run `npm run assets:sync`: the entry is created from the filename (WAV duration is read from the header, other audio via ffprobe) and existing metadata is preserved. To control tags/roles, add the manifest entry yourself, then use it from the timeline:

```json
{ "id": "sfx-riser", "kind": "sfx", "file": "sfx/riser.wav", "label": "Riser",
  "category": "transition", "tags": ["riser", "build", "transition"],
  "roles": ["transition", "punchline"], "durationSec": 1.4, "volume": 0.35 }
```

Stickers and plates are referenced by a clip: `add_motion_graphic` with `preset: "sticker"` (positioned, `x`/`y`/`scale` inside y 14–72) or `preset: "image"` (full-frame) plus `assetFilename: "assets/overlays/sticker-star.svg"`, or the same `src` in the Timeline panel.

## Style presets (slow long take)

`lib/style-presets.ts` holds the style presets. The **Preset gaya** selector in Prompting sends `stylePreset` with the generation (`auto` is the default and keeps pacing inferred from the brief, skills and reference notes; unknown values fall back to `auto`).

`slow-explainer` reproduces a calm reference edit such as `Butter_3D_...mp4` (vertical 1080x1920, ~38.4s):

- **Tempo** — about 5 visual beats per minute (`cutsPerMinute: 5`), a `minHoldSeconds` of 11 and an `overlayCadenceSeconds` of 12, so each take holds for 4–8 seconds inside a 10–14s cadence. Points are spread across the scene (not on a fixed grid) so every point gets exactly one marker and no marker overlaps the closing CTA. No wipe/zoom breaks, no punch-in zoom, and silence trimming is relaxed to 2.6s so pauses survive; without Voice Over the target duration defaults to 38.4s.
- **Motion graphic** — one clean title card that reveals gently and then holds, a full-length top progress line, one `highlight` marker per main point (`POIN 1/2/3` from the narration beats) and a soft closing CTA. All layers use `entrance: 'gentle'` and stay inside the vertical safe zone (y 14–72).
- **Cartoon** — one expressive character on the upper right (`x ≈ 79`, `y ≈ 42`, `scale ≈ 0.58`, clear of the y 58–68 highlight lane) with a wave/point pose, a short speech bubble, and a single comic burst (`popup` + `comic-lines`) on the punchline near the end. Suppressed by a "tanpa kartun" brief.
- **Narration** — the preset sets `pace: 'calm'` on the voice-over: TTS rate 0.94 (instead of the default/energetic 1.0–1.12), clauses capped at ~14 words with a pause between points, and a soft CTA. The script is budgeted at `duration × 1.9` words and filled with the brief's own points plus neutral framing (preview, one restatement per point, transition, recap), so a two-line brief still reads for the full 38s instead of ending after ~13s; the framing lines are filtered out of the on-screen `POIN 1/2/3` beats. When the rendered audio still lands slightly short, the closing card holds to the target (capped at 15%/6s) instead of shrinking the video. Gemini TTS is still preferred when `GEMINI_API_KEY` is set, with automatic `edge-tts` fallback.

The same direction is injected into the AI Director prompt as a `Style preset` block, so the Claude Code/MCP path and the deterministic local fallback produce the same tempo.

The reference analysis behind these numbers lives in `.claude/skills/butter-video-style/SKILL.md`: ffprobe facts (1080x1920, 30 fps, 38.37s), the nine measured beats, the typography/caption/character layout, the narration grammar, and a brief template plus QA checklist for this repo.

MCP tools available to Claude Code:

- `add_motion_graphic` — preset, timing, copy, colour, transform, keyframes and optional `assetFilename` in `assets/`.
- `add_cartoon_animation` — preset, character/pose/expression/effect/palette, speech timing, transform/keyframes, optional transparent PNG/SVG or sprite sheet in `assets/`.
- `get_project_context` now also returns the overlay preset catalog and the raw asset library; `cut_video_segment` ripples the new tracks too.
- `list_raw_assets` — the SFX/sticker/image catalog with `tags`, `category`, `roles` and `durationSec` (filter by `kind`, `role`, `tags`).
- `add_sfx` — place a library sound effect on the audio track by asset id (or by beat role); the clip is capped at the asset's real length and its mix level stays under the narration.

## AI Voice Over (TTS)

Each generation also produces narration by default. When the voice-over script box is left empty, `lib/voiceover.ts` writes the script from the prompt itself — one short sentence naming its topic (a quoted subject if present), then its own numbered/bulleted points spoken as full sentences, then its own CTA only if the brief has one. Nothing fictional is added: story framing ("alkisah", "suatu hari", "once upon a time"), filler lines between points and generic "follow now" closers are stripped, so the narration states the user's actual message. Opsi 1 reads as a structured explanation (ordered points) and Opsi 2 as a direct, punchy read in the selected language/voice. An explicitly typed script is used verbatim instead. The audio is rendered with the first configured provider, written to `<project>/voiceover/`, and attached to both option timelines; scene, captions, motion graphics and cartoons are sized to the true audio length (`scriptSource: 'auto' | 'manual'` records which script was used).

`VO_PROVIDER` picks the voice-over pipeline: `auto` (default), `gemini` or `edge`. With `auto`, a configured `GEMINI_API_KEY` wins, then the legacy chain (`TTS_PROVIDER=auto`): ElevenLabs (`ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`) → OpenAI (`OPENAI_API_KEY`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE`) → local HTTP (`TTS_API_URL`, receives `{text, voice, language, style}` and returns audio bytes, `audio_base64` or `audio_url`) → Edge TTS CLI (`edge-tts`) → placeholder.

The spoken language follows the brief, not the client toggle: `resolveVoiceOverLanguage` detects Indonesian vs English from the brief (and from a typed script, which wins), so an Indonesian brief is always read in Bahasa Indonesia even if a stale page still sends `language: 'en'`; a correction is reported in the option warnings. Voice selection is locked the same way — an `en-US` Voice/TTS override is skipped for an Indonesian script and `id-ID-GadisNeural`/`id-ID-ArdiNeural` (Edge), `Kore`/`Puck` with an explicit “speak Bahasa Indonesia, never translate” instruction (Gemini), an Indonesian `instructions` line (OpenAI) and `language: 'id-ID'` (local HTTP) are used instead. The AI Director is also told to write every overlay/caption line in the narration's language, so English copy cannot appear over an Indonesian read.

Google AI Studio (Gemini API) speech generation sends `responseModalities: ["AUDIO"]` with `speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName` to `/v1beta/models/{model}:generateContent`. Model defaults to `gemini-3.8-flash-tts` (`GEMINI_TTS_MODEL`) and the voice to `Kore` for the warm read / `Puck` for energetic and Opsi 2 (`GEMINI_TTS_VOICE`, then `TTS_VOICE`). The returned base64 `inlineData` (raw `audio/L16` PCM or WAV) is wrapped as WAV and transcoded with ffmpeg to a clean mono 44.1 kHz `.mp3` (192 kbps, `atempo` for the style pacing); the real audio length is measured before transcoding so the composition/scene matches the narration. When the key is missing, the request fails or is rate-limited, the pipeline falls back to `edge-tts` (`id-ID-GadisNeural` / `id-ID-ArdiNeural`) and only then to the placeholder — a generation never fails because of TTS.

The Edge CLI is resolved once per process in this order: `EDGE_TTS_BIN` → `PATH` → `~/.local/bin/edge-tts` (and the pipx venv) → `<app>/.venv/bin/edge-tts`, `venv/bin`, `.venv-tts/bin` → `/opt/edge-tts/bin/edge-tts`. A stale `EDGE_TTS_BIN` falls through to the next location, so a wrong path never silently downgrades generation to placeholder audio. Voice selection defaults to `id-ID-GadisNeural`/`id-ID-ArdiNeural` and `en-US-AriaNeural`/`en-US-GuyNeural` (energetic style and Opsi 2 use the energetic voice); override with `EDGE_TTS_VOICE_ID`, `EDGE_TTS_VOICE_EN`, then `EDGE_TTS_VOICE`, then the shared `TTS_VOICE` — any valid Edge voice works, e.g. `EDGE_TTS_VOICE_EN=en-US-AnaNeural`.

With no provider configured the option still succeeds: a generated WAV placeholder is written with a visible warning, so a missing key never fails generation. `POST /api/projects/:id/options` accepts `voiceover: {enabled, language: 'id'|'en', style: 'hangat'|'energik'|'formal', script?, pace?: 'auto'|'calm'}` and `stylePreset: 'auto'|'slow-explainer'`, and defaults to enabled; the narration is stored as a `kind: 'voiceover'` clip on the audio track and plays in the Player preview and MP4 render. Both option cards show the provider, voice, duration, script and a “track voiceover terpasang” status with an `<audio>` player. Selecting an option and saving a revision keep the same audio clip, and the Timeline panel shows a Voice Over card with its script, status and player.

Agent timelines are post-processed by `attachVoiceOverToTimeline`: the generated clip is always appended after any previously generated one, overlays are extended when the narration is longer, and footage-free options are clamped to the real narration length plus a 0.25s tail. An agent cannot drop or overwrite the Voice Over clip, because the clip is attached after the MCP run finishes and `buildLocalOption` filters only old `kind: 'voiceover'` clips before appending the new one.

## Video → Skill

`POST /api/projects/:id/reference/skill` analyses a reference video and saves a custom skill:

```bash
curl -b "ai-editor-session=…" -X POST "$APP/api/projects/$ID/reference/skill" \
  -H 'content-type: application/json' -d '{"path":"reference/ref.mp4"}'
```

Omit `path` to use the currently uploaded reference. Any project-relative video path (for example `sources/clip.mp4`) can be analysed without uploading it again. The response contains `analysis` (pacing, motion graphics, cartoon style, narration tone, layout cues, sampled frames, warnings), `skill` (the saved entry) and the refreshed `reference` notes.

The analyzer samples up to four frames with ffmpeg. When `OPENAI_API_KEY` is set it sends the frames plus metadata to `SKILL_VISION_MODEL` (default `gpt-4o-mini`) for a multimodal JSON analysis; otherwise it uses a deterministic metadata heuristic and clearly warns about the limitation. Missing ffmpeg/ffprobe never fails the request — the skill is still created from metadata, and the response lists the dependency warning. The new skill appears in **Skills**, is active for the next Opsi 1/Opsi 2 generation, and can be edited or deleted like any custom skill (`PATCH /api/skills`, `DELETE /api/skills?id=…`).

### Try it in the UI

1. In **Prompting**, pick **Preset gaya → Slow explainer · long take** and write a brief such as “video motion graphic + animasi kartun + voice over tentang … dalam 38 detik, 2 poin utama dan CTA di akhir”, then generate both options. Both options should show motion graphics; cartoon clips appear when the brief/skills ask for animation. Reference notes and transcript words are used for hook/emphasis copy.
2. Open an option, then use **+ Motion Graphic** or **+ Cartoon** above the timeline to add an overlay at the playhead. Click its block on the motion/cartoon track to change preset, text, position X/Y, scale, rotation, opacity, easing, speed, colours, character pose/expression/effect/palette or speech timing. Drag the block to move timing, edit Start/Durasi to trim, and press **Simpan & Perbarui Opsi** to save the revision.
3. For a custom asset, drop a transparent PNG/SVG into `<project>/assets/`, set `src` to `assets/<file>`, and use the sprite fields for sheet animation. The `Player` preview and MP4 render resolve the same project-relative path.

## Routes

- `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/session`
- `GET/POST /api/projects` (list/create)
- `GET/PUT /api/projects/:id/timeline`
- `POST /api/projects/:id/agent-edit` with `{prompt, skills?, referenceNotes?}`
- `POST /api/projects/:id/ingest` with `{filename}` (project-relative path, e.g. `sources/clip.mp4`)
- `GET /api/projects/:id/sources`
- `POST /api/projects/:id/upload` (`multipart/form-data`: `files`, `kind=reference|source`, optional `paths` JSON)
- `POST /api/projects/:id/import-url` with `{url, kind}`
- `POST /api/projects/:id/import-path` with `{path, kind}` (server-side file/directory; restrict with `LOCAL_IMPORT_ROOTS`)
- `GET/DELETE /api/projects/:id/reference`
- `GET/POST /api/projects/:id/options` (read/generate two options), `PATCH` with `{optionId, timeline}` to revise
- `POST /api/projects/:id/options/select` with `{optionId}`
- `GET/POST/PATCH/DELETE /api/skills`
- `POST /api/projects/:id/reference/skill` with `{path?}` (analyse a reference and save a new skill)
- `POST /api/projects/:id/export-capcut`
- `POST/GET /api/projects/:id/render` (POST `{optionId?}`, GET `?optionId=`)
- `GET /api/projects/:id/events` (SSE)

CapCut draft generation writes JSON into `<project>/capcut-draft`. CapCut's draft JSON schema varies by desktop release and region; validate with the target CapCut build and adjust the generator before relying on it. Client path mapping assumes the Samba share exposes the project root as `Z:\` and the generated folder at `Z:\<project-id>\capcut-draft`.

## Ingestion CLI check

Copy or point to a sample video and run `npm run ingest:cli -- /path/to/sample.mp4 sample-project`. This copies the video under the configured project root and validates `timeline.json` plus `transcript.json`. For an end-to-end pipeline smoke check without model downloads or API credentials, use `npm run ingest:cli -- /path/to/sample.mp4 sample-project --mock-stt`; the resulting transcript is marked `sttProvider: "mock"`. To verify real transcription, omit `--mock-stt` and configure local faster-whisper or API credentials.

### Linux runtime requirements

Ingest resolves `ffmpeg` and `ffprobe` from the service `PATH`, NVM/system locations, then standard Ubuntu/Debian binary paths. Set `FFMPEG_BIN` or `FFPROBE_BIN` to an absolute path when using a custom build. `PROJECTS_ROOT` is normalized to an absolute path at startup. The ingest route returns 503 with install/config guidance if either binary is missing, 422 for invalid media, and 502 when transcription fails. It writes both timeline and transcript via atomic file replacement.

The faster-whisper adapter decodes the original media to mono 16 kHz signed PCM using FFmpeg, converts the samples to normalized float32 NumPy values, and passes the array to `WhisperModel.transcribe()`. This avoids faster-whisper/PyAV's file-opening path. Set `FASTER_WHISPER_MODEL`, `FASTER_WHISPER_DEVICE`, and `FASTER_WHISPER_COMPUTE_TYPE` as needed; defaults are `small`, `auto`, and `int8`.

Claude Code is resolved from `CLAUDE_BIN`, the inherited `PATH`, `NVM_BIN`/`NVM_DIR`, and common user/system executable directories. The process launches with a PATH that includes those locations, `--verbose` for `stream-json`, and non-interactive permission bypass for the configured local MCP tools. `mcp-config.json` must contain the `video-editor` server using `npm run --silent mcp` and a `PROJECTS_ROOT` environment value. Set `APP_ROOT` if a process manager starts Next.js with a working directory outside the application root.

#### DeepSeek / Anthropic-compatible gateways

Any gateway that speaks the Anthropic API works by configuring Claude Code itself (`~/.claude/settings.json`) rather than this app: set `ANTHROPIC_BASE_URL` to the gateway, `ANTHROPIC_AUTH_TOKEN` to its key, and `ANTHROPIC_MODEL` / `ANTHROPIC_DEFAULT_HAIKU_MODEL` to a model the gateway serves (for example `deepseek-v4.1-flash`). Gateways emit a warning such as `[claude-code:unrecognized_model] {"model":"deepseek-v4.1-flash",...}` when Claude Code does not recognise that model name. The run still completes, so the app records this as a **non-fatal warning** in `agentReason`, the status banner and the log stream — it never marks the connection as failed. Only a spawn error, a non-zero exit, a timeout, or a verified run that never called an MCP tool is reported as `claude_disconnected`. A real timeout reports the elapsed time, the configured budget and the last tool that was called.

Each option runs Claude Code in an MCP-only fast path: built-in file tools are disabled (`--tools ""`), the prompt requires `get_project_context` followed directly by the `mcp__video-editor__*` tools instead of exploring repository source (`remotion/`, `lib/`, …), and there is no tool-call budget or `--max-turns` cap — the agent keeps going until the option is complete. No watchdog kills a run by default either: set `AGENT_OPTION_TIMEOUT_MS` (milliseconds) to add a hard timeout and `AGENT_MAX_TURNS` to cap turns; `0` / `off` disables either one again. Progress is streamed over SSE as `option-progress` / `agent-progress` entries (`agent-start`, `tool`, `heartbeat` every 15s, `timeout`, `done`) with per-option elapsed time, so both generations are easy to monitor.



This is a modular starter, not a production deployment. Session authentication, upload handling and project isolation are implemented, but add per-user authorization, job queueing, process isolation, request rate limits and a hardened reverse proxy before exposing it beyond a trusted LAN. Manual split, clip movement, trimming, speed/scale, adding/deleting clips, caption text edits, and motion-graphic/cartoon overlay editing are implemented. Claude tool changes are synced over SSE after each agent run; independent external file modifications need filesystem watch/poll integration. `import-path` and local faster-whisper run with the service account's filesystem permissions — restrict `LOCAL_IMPORT_ROOTS` and keep `AUTH_SHOW_DEV_CREDENTIALS` off in shared environments.

## MP4 render and CapCut draft

The render API bundles `remotion/index.ts` and renders the current saved timeline through `@remotion/renderer` to `<project>/output.mp4`. The Editor saves its current timeline before starting a render, receives `render-progress` / `render-complete` / `render-error` SSE events, and offers a download link after completion. Set `APP_PUBLIC_URL` to an address reachable from the render process (default `http://127.0.0.1:3000`); install Chromium or set `REMOTION_CHROME_EXECUTABLE` to its absolute path. Remotion also uses FFmpeg/ffprobe for encoding. The render route passes `mediaBaseUrl` plus the internal media token to the composition, so the renderer's `/media/<project>/voiceover/*.mp3` and footage requests are served instead of failing with `401 UNAUTHENTICATED`.

CapCut drafts are generated by `scripts/capcut-draft/export_capcut.py` using `pyJianYingDraft`, with files written to `<project>/capcut-draft/<project-id>`. Set up its isolated Python environment once:

```bash
python3 -m venv .venv-capcut
.venv-capcut/bin/pip install -r scripts/requirements-capcut.txt
```

Choose **Linux** or **Windows** in the selector beside Export to CapCut. `POST /api/projects/:id/export-capcut` accepts `{ "targetOs": "linux" | "windows" }` and defaults to Linux. Set `CLIENT_ROOT_LINUX` and `CLIENT_ROOT_WINDOWS` in `.env.local`; defaults are `/mnt/video-projects` and `Z:/`. The project ID is appended to the configured root, yielding paths such as `/mnt/video-projects/<id>/clip.mp4` or `Z:\<id>\clip.mp4`. The exporter uses POSIX `/` for Linux, Windows `\` for drive/UNC paths, or POSIX `/` when a Windows target uses a POSIX mount path (for Wine/VM setups).

The exporter creates main video, B-roll, captions, and audio tracks and rewrites media references from the project's server-side `linuxRoot` to the selected client root. Motion-graphic and cartoon overlay tracks are Remotion-only and are not mapped into CapCut drafts; use the MP4 render for those. The referenced files must be reachable at those client paths over Samba (or another mounted share); the exporter does not copy media. Copy the generated draft folder into CapCut Desktop's `User Data/Projects/com.lveditor.draft` directory on the editor laptop. pyJianYingDraft supports draft generation on Linux, while its automated GUI export is Windows-only; open and check the generated project in the laptop's CapCut version.
# ai-agentic-editor
