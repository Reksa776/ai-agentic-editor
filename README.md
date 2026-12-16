# Agentic AI Video Editor (LAN starter)

Next.js App Router editor scaffold for an Ubuntu/Debian server and browser clients on a trusted LAN. The project folder is the source of truth; each project stores `timeline.json`, `transcript.json`, original media and `assets/` beneath `PROJECTS_ROOT` (default `/srv/video-projects`).

## Run

1. Install Node.js 20+, FFmpeg, Claude Code CLI, and Samba on the server.
2. `npm install`; create `/srv/video-projects` and grant the service account read/write access.
3. Set `PROJECTS_ROOT=/srv/video-projects` and optionally `CLAUDE_BIN=/path/to/claude`.
4. Authenticate Claude CLI as the service account (`claude` once), then `npm run dev` for development or `npm run build && npm start`.
5. Open `http://SERVER-IP:3000`. Configure firewall for trusted LAN clients only.

`mcp-config.json` launches the stdio MCP server via `npm run --silent mcp` so npm's banner never corrupts the MCP stdout protocol. `POST /api/projects/:id/options` starts one Claude CLI run per option in the background and answers `202` immediately (see *Generation is a background job* below), so no proxy or browser timeout can cut a generation in half. `POST /api/projects/:id/ingest` accepts `{ "filename": "input.mp4" }` after placing the media file in that project directory. It probes metadata, extracts mono 16 kHz `audio.wav`, and runs word-level STT. The adapter prefers local faster-whisper (`python3 -m pip install faster-whisper`), then uses the configured Whisper-compatible API if `WHISPER_API_KEY` is set. Configure `WHISPER_PROVIDER=api` to skip local inference, `WHISPER_API_URL` for Groq or another compatible endpoint, and `WHISPER_MODEL` for the provider model. The normalized transcript is `{ words: [{ word, start, end }], fullText, language, sttProvider }` in seconds. If STT fails, media files are retained and `transcript.json` records `sttStatus: "error"` and `sttError`; the API responds with status 502.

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

Generation uses the local Claude Code + MCP agent when available (an option runs to completion — no turn cap and no wall-clock watchdog unless `AGENT_OPTION_TIMEOUT_MS` / `AGENT_MAX_TURNS` is set; a run that streams no output at all for `AGENT_STALL_TIMEOUT_MS`, default 10 minutes, is treated as hung and killed) and falls back to a deterministic local edit otherwise. Selecting an option copies its timeline over `timeline.json`; per-option renders are written to `<project>/outputs/<option-id>.mp4`. Both paths place overlays into Opsi 1 and Opsi 2 from the prompt, reference notes, active skills and transcript.

## Motion graphics & cartoon animation

`timeline.json` and each option in `options.json` store two extra tracks alongside the legacy tracks:

- `tracks.motionGraphics: MotionGraphicClip[]` — animated titles/hooks, callout badges, kinetic text, progress/highlight bars and wipe/zoom transitions. Shared transform fields are `x`/`y` (percent of frame), `scale`, `rotation`, `opacity`, `easing`, optional `keyframes` and `speed`, plus `preset`, `text`, `subtext`, `accent`, `textColor`, `align`, `direction`, `progress` and an optional custom `src`.
- `tracks.cartoons: CartoonClip[]` — layered cartoon characters, props, comic effects and popups with pose, expression, palette, speech timing, optional `src` and optional `sprite` metadata. They share the same transform/keyframe fields.

A style preset can ask for the slower "gentle" entrance (`entrance: 'gentle'`): a ~0.9s fade/rise with a tiny scale settle and no spin, used by the long-take preset below instead of the snappy cut entrance.

Older projects without these tracks are normalized on read and write (`normalizeTimeline()` in `types/timeline.ts`), so `tes-01`, `raw.mp4`, captions, B-roll and audio projects keep working unchanged. The Remotion renderer (`remotion/motion/`, wired through `remotion/TimelineComposition.tsx`) drives the editor preview and MP4 renders with `useCurrentFrame()`, `interpolate()` and `spring()`; all motion is deterministic and there are no CSS transitions. Every overlay picks one of six seeded entrances (rise, pop, slide from either side, drop, horizontal wipe) with a mirrored exit and a slow ambient drift, so consecutive clips never move the same way; characters blink, squash on landing and use varied poses, captions pop word-by-word, and footage-free scenes get the topic-derived animated scene described below plus a vignette. Text layers stay above the bottom caption band (`y` ≈ 5–10 for the top progress bar, 16–34 for headlines, 56–70 for emphasis).

Built-in skills **Motion Graphics Director** and **Cartoon Animation Director** are always listed in Prompting / Add Skill and can be toggled per generation. Custom **Add Skill** still works; built-in skills cannot be deleted.

## Scene backdrop, opening hook & layout guard

A footage-free option no longer sits on one plain gradient. `lib/scene.ts` maps the brief's own subject to a motif recipe (`tech`, `money`, `health`, `fitness`, `food`, `travel`, `education`, `creative`, `business`, `default`) and stores `{ motif, bg, glow, accent, seed }` on the timeline as `scene`. Production vocabulary (`video`, `reels`, `editing`, `motion graphic`, `voice over`, `caption`, …) is stripped before matching and the narration's resolved topic is tried before the raw brief, because those words appear in almost every prompt and used to funnel every scene into the same `creative` look. A brief whose subject matches no recipe picks one of three neutral palettes by its own seed instead of one global default. `remotion/scene/SceneBackdrop.tsx` draws it from `useCurrentFrame()`: a colour-blocked palette wash, four glow orbs drifting at different parallax speeds, rising particles, a slow Ken Burns push across the whole scene, a beat pulse every ~2.6s (accent halo + a tiny push), two light sweeps looping in opposite directions, and the motif drawing (grid + nodes, rising bars, pulse rings, waves, horizon, ruled lines, halftone, ascending arrow). Nothing is a still frame, so a 38s take keeps moving and the background never reads as one dark plate behind the copy.

- Both options get their own seed and swapped glow colours, so Opsi 1 and Opsi 2 do not share a colour field.
- A real plate imported with `npm run assets:import` is still used as a full-frame `image` layer (now with a slow push, drift and a top/bottom scrim). The three bundled gradient plates are skipped on purpose: they would paint over the animated scene and bring the template look back.
- `finalizeVisuals()` in `lib/options.ts` runs for the local builder **and** for an AI Director timeline. It attaches the scene and guarantees a visible opener on frame 0: a beat-locked opener that starts within 0.25s is pulled to frame 0, and a timeline whose first frames are empty gets one seeded opener (hook/title, side, alignment, scale and tilt all derived from the brief and the option). Any layer that already covers the opening frame — a wipe, sticker or plate — is left alone. Overlay entrances also start at ~40% opacity, so the first frame of the video and its thumbnail are never empty.
- `settleOverlayLayout()` keeps every text layer between y 15 and 70 and resolves a collision by nudging the layer the smallest offset that clears the other beat (then by releasing it where its blocker ends). It does not snap clips to a fixed lane table, so a composed layout keeps its own anchors. Layers are never dropped, so the composition can never get shorter than the narration.
- `stageCartoonCast()` makes the cartoon track real for **both** options. The local builder already stages a cast, but an AI Director timeline replaced it, and an agent that only called `add_motion_graphic` produced **zero cartoons** — a render of text cards over the backdrop. `finalizeVisuals()` now keeps the agent's own cartoons and fills what is missing: a character on the side with less copy for the rest of the read (y 52–60, clear of the caption band), one comic popup placed on a spoken beat in a free text lane, and one comic effect for scenes over 8s. `tanpa kartun` / `no cartoon` (and `tanpa overlay`) still leave the track untouched, and a cast that already covers ≥85% of the read is never duplicated. The AI Director prompt and `OVERLAY_AGENT_GUIDE` now also state that a text-only frame is a failed composition.
- `enforceOverlayLanguage()` locks on-screen copy to the narration's language: a line that is clearly in the other language (an English brief over an Indonesian read) is replaced with copy taken from the narration's own beats, while same-language lines and brand names are kept. `attachVoiceOverToTimeline()` does the same for captions: agent captions whose text is not in the narration's language are rebuilt from the script (keeping the agent's caption style and chunk size), so an Indonesian read never renders English subtitles.
- `choreographCartoonCast()` turns one long character clip into a per-beat performance. A single `character` clip that held one pose at one x/y made the render look like a sticker parked in the middle of the frame. The clip is split on the narrated beats (or an even 3–4s cadence without a beat plan, max five segments), and each segment gets its own pose, expression, side, lane, scale, rotation, entrance and in-segment x/y keyframes. Only the opening segment keeps the speech bubble, so the character performs instead of covering the frame with copy. Sprite/PNG cartoon assets keep their own drawn animation and are not split.
- `diversifyOverlayComposition()` breaks a repeated anchor, not just a repeated preset: when a text beat sits within a few percent of the previous beat's x/y, it moves to another seeded column and lane and re-aligns the copy. `settleOverlayLayout()` only fixes real collisions, so an AI Director timeline that centred every card used to stay centred. Captions also rotate their highlight accent per chunk inside one tight palette (`remotion/TimelineComposition.tsx`), and each chunk rises into place, so a run of captions is not the same pill on every line.
- `diversifyTextPresets()` rotates a run of more than two identical `title`/`highlight`/`kinetic` cards onto another copy preset (same text, same timing), so the edit cannot repeat one card shape down the whole frame. The `default` scene motif (used by a brief whose subject matches no recipe) was also rebuilt with three brighter drifting blobs, dashed rings and a moving diagonal light band, because the old two faint blobs read as a plain gradient on a phone screen.
- The composition has no built-in top progress bar or fixed card layout any more. `TopProgress` was removed from `remotion/TimelineComposition.tsx`; a progress bar only exists when the timeline contains the `progress` preset. Copy blocks size themselves from their own text and hug their set anchor (`align` `left`/`right` makes `x` the block edge), so a short line and a long line no longer render as the same 86%-wide centred template.

Narration framing was rewritten for short vertical content: openers, questions, bridges, recaps and closers now use natural short-form phrasing instead of the old "Kita bahas …" / "Apa yang membuat … berbeda?" templates, in both Indonesian and English. Framing lines are still excluded from on-screen points.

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
npm run assets:import -- --from <file|folder>  # copy external overlays/SFX into the library + manifest
npm run assets:list            # print the catalog
```

**Sound FX generator.** `lib/sfx.ts` synthesises each effect from FFmpeg `lavfi` sources (`sine`, `anoisesrc`) and audio filters (`afade`, `aecho`, `tremolo`, `lowpass`, `amix`) into mono 44.1 kHz WAV: `pop`, `click`, `whoosh`, `punchline` (low thump + noise burst), `ambient` (soft 9s bed) and `ding`. FFmpeg is resolved like the rest of the app (`FFMPEG_BIN` → `PATH` → `/usr/bin/ffmpeg`). On a host without FFmpeg (and whenever a command fails) the same recipes are produced by a deterministic pure-Node synthesiser, so the library is never empty and a generation never depends on the binary.

**How an option uses them.** `planRawAssets()` matches the option's beats against the manifest, stages the chosen files into `<project>/assets/<kind>/` and hands the paths to the builder:

- one intro hit on the opener, a soft ambient bed on reads longer than 8s, a light notice on the first point, an accent on the middle point, a transition on the story's turn and a punchline on the recap/CTA — all cue times come from the narration's own beat plan (`lib/story.ts`), not fixed percentages, and every clip is clamped to the scene so audio never runs past the last frame;
- one transparent sticker (`sticker` preset) inside the safe zone, and — only when a real plate was imported by hand — a full-frame `image` layer. The bundled gradient plates are skipped: the topic-derived animated scene is the background, and a gradient plate would cover it.

Timeline clips reference the project-relative copy (`assets/sfx/pop.wav`) exactly like footage and voice over, so `/media/<project>/…` serves them in the Preview and in the MP4 render with the same `?mediaToken=` signing — no extra route and no 401 for the headless renderer.

**Importing overlay/SFX assets from outside.** `npm run assets:import` copies a file or a whole folder into the library, measures it, writes its catalog metadata and rebuilds `manifest.json`:

```bash
npm run assets:import -- --from ~/Downloads/my-pack
npm run assets:import -- --from ./brand/mascot.png --kind overlay --tags brand,mascot --category sticker
npm run assets:import -- --from ./brand/whoosh.wav --kind sfx --role transition --volume 0.35
npm run assets:import -- --from ./pack --project <projectId>   # also stage into <project>/assets/
```

Kind is inferred from the extension (`.wav/.mp3/.ogg/.m4a/.aac/.flac` → sfx, `.svg/.png/.webp/.gif` → overlay, `.jpg/.jpeg/.png/.webp/.avif` → image) or forced with `--kind`. Stickers get the `sticker` role, plates get `backdrop`, and SFX roles are guessed from the name (`whoosh`/`riser` → transition, `punch`/`impact` → punchline, `ambient` → ambient, `ding` → notice, `pop`/`click` → accent) unless `--role` is given. Names never overwrite: a collision becomes `name-2.wav`. Audio length is read from the WAV header or ffprobe, and image size from the PNG/JPEG/GIF/SVG header. `--move` deletes the source after copying; `--dry-run` only reports.

Once imported the asset behaves like a generated one: `list_raw_assets` finds it, `planRawAssets` can pick it by role/tag for a beat, and `materializeRawAsset` stages the chosen file into `<project>/assets/<kind>/`. Timeline clips store that project-relative path, so `/media/<project>/…` serves it in Preview and MP4 render with the same `?mediaToken=` signing — no 401.

**Adding a new raw asset by hand.** Drop the file into the matching folder and run `npm run assets:sync`: the entry is created from the filename and existing metadata is preserved. To control tags/roles, add the manifest entry yourself (or use the import command above):

```json
{ "id": "sfx-riser", "kind": "sfx", "file": "sfx/riser.wav", "label": "Riser",
  "category": "transition", "tags": ["riser", "build", "transition"],
  "roles": ["transition", "punchline"], "durationSec": 1.4, "volume": 0.35 }
```

Stickers and plates are referenced by a clip: `add_motion_graphic` with `preset: "sticker"` (positioned, `x`/`y`/`scale` inside y 14–72) or `preset: "image"` (full-frame) plus `assetFilename: "assets/overlays/sticker-star.svg"`, or the same `src` in the Timeline panel.

## Story arc & beat sync

`lib/story.ts` is the single timing model behind narration, overlays and SFX. The brief's own shape picks the arc: a numbered list stays a listicle, `cara/langkah/tips` becomes a how-to (steps are not padded with filler), `sejarah/asal/kisah` gets a story arc with a turn, a `vs/perbedaan` prompt gets a comparison turn, and a one-idea brief is read as that single idea instead of being stretched into a fake list. The brief's own points are the content beats. Framing (opener, optional hook question, turn, recap) is added only while the spoken budget is still short, at most a few beats — there is no fixed "opener + preview + restatement + bridge + recap" stack, so a two-point brief does not get padded into the same outline as a six-point one. Hook wording and turns still come from seeded pools, so two prompts do not compile to the same script.

The plan produces `StoryBeat[]` (hook, context, point, detail, turn, recap, cta) and `timeStoryBeats()` distributes the measured voice-over length across them by spoken word count. `buildLocalOverlays()` then places title/callout/kinetic/highlight/steps/wipe layers on those exact beats (the slow preset puts one `highlight` on each spoken point and the CTA on the CTA beat), comic popups land on the later beats, and `storyCues()` gives `planRawAssets()` the SFX cue times. Overlay placement, SFX hits and the spoken sentence therefore share one clock instead of three percentages. Every anchor (headline column, copy column, beat band, mascot side) is compiled from the brief's seed, narration and option — the old fixed lanes (18/24/30/52/58/64/68 and character at 76/56) are gone — and `attachVoiceOverToTimeline()` no longer duplicates an option's layers down the timeline or injects a default progress bar, so an AI Director edit reaches the render exactly as composed. The AI Director receives the same beat list in seconds, so the MCP path stays in sync too.

Skills and reference notes are style-only input (pacing, layout, safe zone). The topic lock in the agent prompt and the style-only copy filter keep their example wording out of the narration and overlays. Skills are passed to Claude as adaptable creative context ("apply what serves this brief, drop the rest"), not as mandatory rules that would force two different topics into the same edit.

## Brief length & creative control

Any brief up to `MAX_BRIEF_CHARS` (200,000 characters) is accepted, so a full treatment, script, references and timestamp notes fit in one prompt. The whole brief is saved as `<project>/brief.md`. Only the first/last part (24,000 characters, `AGENT_BRIEF_EXCERPT_CHARS`) is inlined into the Claude CLI prompt, with an explicit marker saying the middle is on disk; the agent reads the omitted section through `mcp__video-editor__get_brief` (`offset`/`limit`) before making structural decisions. `lib/agent.ts` also clamps the assembled prompt below the Linux single-argument limit (~128 KB) and cuts on a word boundary instead of failing with `E2BIG`.

Claude is the director: the per-option text is a starting direction, not a shot list. There is no required title card, progress bar, overlay count, SFX count, steps badge, cartoon or recap, and no fixed overlay cadence; the prompt asks for an arc that fits the topic and for Opsi 2 to be a genuinely different edit from Opsi 1. The only hard rules left are readability (text inside y 14–72, no colliding layers, clear of captions), sync (each overlay on the spoken beat it illustrates), topic lock (copy from the brief/voice-over only) and the real media paths that exist in the project.

## Style presets (slow long take)

`lib/style-presets.ts` holds the style presets. The **Preset gaya** selector in Prompting sends `stylePreset` with the generation (`auto` is the default and keeps pacing inferred from the brief, skills and reference notes; unknown values fall back to `auto`).

`slow-explainer` reproduces a calm reference edit such as `Butter_3D_...mp4` (vertical 1080x1920, ~38.4s):

- **Tempo** — about 5 visual beats per minute (`cutsPerMinute: 5`), a `minHoldSeconds` of 11 and an `overlayCadenceSeconds` of 12, so each take holds for 4–8 seconds inside a 10–14s cadence. Points are spread across the scene (not on a fixed grid) so every point gets exactly one marker and no marker overlaps the closing CTA. No wipe/zoom breaks, no punch-in zoom, and silence trimming is relaxed to 2.6s so pauses survive; without Voice Over the target duration defaults to 38.4s.
- **Motion graphic** — one clean title card that reveals gently and then holds, a full-length top progress line, one `highlight` marker per main point (`POIN 1/2/3` from the narration beats) and a soft closing CTA. All layers use `entrance: 'gentle'` and stay inside the vertical safe zone (y 14–72).
- **Cartoon** — one expressive character that moves across the read: `choreographCartoonCast()` splits it on the spoken beats into 2–5 performances with a different pose, expression, side/lane, scale and travel each time, keeps a short speech bubble on the opening segment, and lands a single comic burst (`popup` + `comic-lines`) on the punchline near the end. Suppressed by a "tanpa kartun" brief.
- **Narration** — the preset sets `pace: 'calm'` on the voice-over: TTS rate 0.94 (instead of the default/energetic 1.0–1.12), clauses capped at ~14 words with a pause between points, and a soft CTA. The script starts from the brief's own points and adds at most a few neutral framing beats (opener, question, turn, soft close) only while it is still under the word budget, so a two-line brief reads for the full 38s without every point getting a restatement and a bridge; framing lines are filtered out of the on-screen `POIN 1/2/3` beats. When the rendered audio still lands slightly short, the closing card holds to the target (capped at 15%/6s) instead of shrinking the video. Gemini TTS is still preferred when `GEMINI_API_KEY` is set, with automatic `edge-tts` fallback.

The same direction is injected into the AI Director prompt as a `Style preset` block, so the Claude Code/MCP path and the deterministic local fallback produce the same tempo.

The reference analysis behind these numbers lives in `.claude/skills/butter-video-style/SKILL.md`: ffprobe facts (1080x1920, 30 fps, 38.37s), the nine measured beats, the typography/caption/character layout, the narration grammar, and a brief template plus QA checklist for this repo.

MCP tools available to Claude Code:

- `add_motion_graphic` — preset, timing, copy, colour, transform, keyframes and optional `assetFilename` in `assets/`.
- `add_cartoon_animation` — preset, character/pose/expression/effect/palette, speech timing, transform/keyframes, optional transparent PNG/SVG or sprite sheet in `assets/`.
- `get_project_context` now also returns the overlay preset catalog and the raw asset library; `cut_video_segment` ripples the new tracks too.
- `list_raw_assets` — the SFX/sticker/image catalog with `tags`, `category`, `roles` and `durationSec` (filter by `kind`, `role`, `tags`).
- `add_sfx` — place a library sound effect on the audio track by asset id (or by beat role); the clip is capped at the asset's real length and its mix level stays under the narration.

## AI Voice Over (TTS)

Each generation also produces narration by default. When the voice-over script box is left empty, `lib/narration.ts` has a model **write** the script from the brief's own subject: the brief is passed as `<brief>…</brief>` context with an explicit “this describes the video, it is not narration, never copy or read it” rule, and the writer is asked for plain spoken sentences in the read's language, one per line, at roughly the word count the target duration needs. `NARRATION_PROVIDER=auto` tries Gemini (`GEMINI_API_KEY`), then OpenAI (`OPENAI_API_KEY`), then the Claude Code CLI one-shot (`CLAUDE_BIN`, tools disabled); `off` skips the writer. If every provider fails (no key/CLI, rate limit, unusable text) the deterministic planner in `lib/voiceover.ts` still builds the read from the brief's topic and its own points, so generation never fails. Opsi 1 reads as a structured explanation (ordered points) and Opsi 2 as a direct, punchy read in the selected language/voice.

**Nothing but speech is ever read aloud.** `sanitizeNarrationScript` (applied to every script path, and again inside `synthesizeVoiceOver` right before TTS) drops field lines (`Topik:`, `Durasi:`, `Gaya:`), keeps the content of `Narasi:`/`VO:` labels, removes markdown/bullets/headings, bracketed stage directions, sentences that talk about the prompt/brief/script/voice-over, and sentences pairing a production noun (`video`, `detik`, `9:16`, `caption`, `kartun`, …) with a direction verb (`Buat video 9:16 selama 20 detik …`). When the read is `id`, sentences in another language are dropped too, so an English prompt can never be spoken under an Indonesian voice; a plan whose points are entirely in the wrong language falls back to the project name instead of reading the prompt. A script already written in the brief (`Narasi:`, `VO:`, `Voice over script:`, `Script:`, a fenced block, or a long quoted paragraph) is still used verbatim instead — `resolveVoiceOverScript` returns `{ text, source: 'typed' | 'brief' | 'auto' }`, and a `brief` script is never re-planned, re-worded or translated, even when the surrounding prompt is English. The AI-written (or brief/typed) script is the single source for TTS, the beat plan, captions and the on-screen copy quoted to the AI Director; the audio is written to `<project>/voiceover/` and attached to both option timelines, and scene, captions, motion graphics and cartoons are sized to the true audio length (`scriptSource: 'auto' | 'ai' | 'manual'` records which script was used).

`VO_PROVIDER` picks the voice-over pipeline: `auto` (default), `gemini` or `edge`. With `auto`, a configured `GEMINI_API_KEY` wins, then the legacy chain (`TTS_PROVIDER=auto`): ElevenLabs (`ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`) → OpenAI (`OPENAI_API_KEY`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE`) → local HTTP (`TTS_API_URL`, receives `{text, voice, language, style}` and returns audio bytes, `audio_base64` or `audio_url`) → Edge TTS CLI (`edge-tts`) → placeholder.

The spoken language follows the script, not the prompt language and not the client toggle: `resolveVoiceOverLanguage` checks a typed script first, then the script written inside the brief (`extractBriefScript` + quoted spans + the brief's list items), then the brief's own content, then an explicit language instruction (`Bahasa Indonesia`, `id-ID`, `English`, `en-US`), and only then the requested setting. An English production prompt that carries an Indonesian voice-over script is therefore read as `id-ID` with that exact script, and an Indonesian brief is always read in Bahasa Indonesia even if a stale page still sends `language: 'en'`; a correction is reported in the option warnings. The agent prompt states that every on-screen word must follow the narration's language, even when the brief is in another language. Voice selection is locked the same way — an `en-US` Voice/TTS override is skipped for an Indonesian script and `id-ID-GadisNeural`/`id-ID-ArdiNeural` (Edge), `Kore`/`Puck` with an explicit “speak Bahasa Indonesia, never translate” instruction (Gemini), an Indonesian `instructions` line (OpenAI) and `language: 'id-ID'` (local HTTP) are used instead. The AI Director is also told to write every overlay/caption line in the narration's language, so English copy cannot appear over an Indonesian read.

Google AI Studio (Gemini API) speech generation sends `responseModalities: ["AUDIO"]` with `speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName` to `/v1beta/models/{model}:generateContent`. Model defaults to `gemini-3.8-flash-tts` (`GEMINI_TTS_MODEL`) and the voice to `Kore` for the warm read / `Puck` for energetic and Opsi 2 (`GEMINI_TTS_VOICE`, then `TTS_VOICE`). The returned base64 `inlineData` (raw `audio/L16` PCM or WAV) is wrapped as WAV and transcoded with ffmpeg to a clean mono 44.1 kHz `.mp3` (192 kbps, `atempo` for the style pacing); the real audio length is measured before transcoding so the composition/scene matches the narration. When the key is missing, the request fails or is rate-limited, the pipeline falls back to `edge-tts` (`id-ID-GadisNeural` / `id-ID-ArdiNeural`) and only then to the placeholder — a generation never fails because of TTS.

The Edge CLI is resolved once per process in this order: `EDGE_TTS_BIN` → `PATH` → `~/.local/bin/edge-tts` (and the pipx venv) → `<app>/.venv/bin/edge-tts`, `venv/bin`, `.venv-tts/bin` → `/opt/edge-tts/bin/edge-tts`. A stale `EDGE_TTS_BIN` falls through to the next location, so a wrong path never silently downgrades generation to placeholder audio. Voice selection defaults to `id-ID-GadisNeural`/`id-ID-ArdiNeural` and `en-US-AriaNeural`/`en-US-GuyNeural` (energetic style and Opsi 2 use the energetic voice); override with `EDGE_TTS_VOICE_ID`, `EDGE_TTS_VOICE_EN`, then `EDGE_TTS_VOICE`, then the shared `TTS_VOICE` — any valid Edge voice works, e.g. `EDGE_TTS_VOICE_EN=en-US-AnaNeural`.

With no provider configured the option still succeeds: a generated WAV placeholder is written with a visible warning, so a missing key never fails generation. `POST /api/projects/:id/options` accepts `voiceover: {enabled, language: 'id'|'en', style: 'hangat'|'energik'|'formal', script?, pace?: 'auto'|'calm'}` and `stylePreset: 'auto'|'slow-explainer'`, and defaults to enabled; the narration is stored as a `kind: 'voiceover'` clip on the audio track and plays in the Player preview and MP4 render. Both option cards show the provider, voice, duration, script and a “track voiceover terpasang” status with an `<audio>` player. Selecting an option and saving a revision keep the same audio clip, and the Timeline panel shows a Voice Over card with its script, status and player.

Agent timelines are post-processed by `attachVoiceOverToTimeline`: the generated clip is always appended after any previously generated one, overlays are extended when the narration is longer, and footage-free options are clamped to the real narration length plus a 0.25s tail. An agent cannot drop or overwrite the Voice Over clip, because the clip is attached after the MCP run finishes and `buildLocalOption` filters only old `kind: 'voiceover'` clips before appending the new one.

## Video → Skill

`POST /api/projects/:id/reference/skill` analyses a reference video with **Claude Code reading the extracted frames** and saves the learned look as a custom skill plus a `SKILL.md`:

```bash
# 1. start the analysis (background job: returns 202 immediately)
curl -b "ai-editor-session=…" -X POST "$APP/api/projects/$ID/reference/skill" \
  -H 'content-type: application/json' -d '{"path":"reference/ref.mp4"}'

# 2. poll the snapshot until status is done/error
curl -b "ai-editor-session=…" "$APP/api/projects/$ID/reference/skill" | jq '.status, .message, .skill.name'
```

Omit `path` to use the currently uploaded reference. Any project-relative video path (for example `sources/clip.mp4`) can be analysed without uploading it again. A synchronous response is not used on purpose: the analysis takes minutes and the reverse proxy would cut it at 60s. `GET` returns `{status, running, message, analysis?, skill?, reference?, skillFile?, error?}`; the editor also receives `skill-progress` events on `/events`.

Pipeline:

1. `ffmpeg` samples 9 stills (`SKILL_FRAME_COUNT`, 4–12) at 720 px plus a 3-column **contact sheet** in `<project>/reference/frames/`.
2. Claude Code is spawned with `--tools Read --add-dir <frames>` and `--output-format stream-json`; the prompt lists every frame path and the run only counts as successful when the CLI actually read the images (a zero-read reply is rejected and reported). The JSON answer carries pacing, `beatSeconds`, transitions, motion-graphic devices, cartoon style, narration tone, layout lanes, typography, palette and anti-monotony rules. `SKILL_CLAUDE_IDLE_MS` (default 180s of silence) and `SKILL_CLAUDE_TIMEOUT_MS` (default 10 min) bound a stuck run.
3. `OPENAI_API_KEY` / `SKILL_VISION_MODEL` is only a fallback when Claude Code is unavailable, and the metadata heuristic is the last resort — both are surfaced as warnings, never silently.
4. The rule is compiled in this project's Remotion vocabulary (allowed `add_motion_graphic` presets, `add_cartoon_animation` characters/poses/effects, the y-lanes of `lib/overlays.ts`, captions owned by `TimelineComposition`) and states the reference cadence in seconds per beat plus explicit anti-monotony rules (no two layers in one lane, preset rotation, max one cartoon, wipe/zoom only on chapter breaks). It is saved to `<PROJECTS_ROOT>/skills.json` and written to `.claude/skills/ref-<slug>/SKILL.md`.

The new skill appears in **Skills**, is active for the next Opsi 1/Opsi 2 generation, and can be edited or deleted like any custom skill (`PATCH /api/skills`, `DELETE /api/skills?id=…`).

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
- `POST /api/projects/:id/reference/skill` with `{path?}` (start a frame-reading analysis, 202) and `GET` (poll the analysis snapshot)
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

### Generation is a background job (proxy-safe)

A real generation is two sequential Claude Code runs plus voice over, which takes minutes. `POST /api/projects/:id/options` therefore validates the brief, stores the running state (`agentStatus: "claude_generating"`) and returns `202 { started: true }` at once; the run continues in the Node process. A second POST while a run is active returns `202` for that same run instead of starting another Claude run over the same timeline, and the Editor polls `GET /api/projects/:id/options` every 3s until the stored status is terminal, then renders the saved options. Reloading the page mid-run is safe and keeps showing the generation in progress.

Progress arrives over `GET /api/projects/:id/events` (SSE). That response sends `X-Accel-Buffering: no` and a `: ping` comment every 15s, so an nginx proxy neither buffers events until the buffer fills nor closes the idle stream at its default 60s `proxy_read_timeout`. If you proxy the app yourself, keep those two settings consistent:

```nginx
location /api/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_buffering off;        # SSE events must stream, not accumulate
    proxy_read_timeout 900s;    # ingest, render and export can run for minutes
    proxy_send_timeout 900s;
}
```

An nginx `504 Gateway Time-out` on `POST /options` came from the 60s default `proxy_read_timeout` killing the waiting request while the Node process kept running; the request now finishes in milliseconds, so the 504 cannot happen. Restarting after a change to these routes: stop the old process (`pkill -f 'next-server|next start'`), `rm -rf .next`, `npm run build`, then `npm start` — an in-flight generation is lost with the process, but nothing is left half-written because `saveOptions`/`writeTimeline` replace files atomically.

Each option runs Claude Code in an MCP-only fast path: built-in file tools are disabled (`--tools ""`), the prompt requires `get_project_context` (and `get_brief` for a long brief) followed directly by the `mcp__video-editor__*` tools instead of exploring repository source (`remotion/`, `lib/`, …), and there is no tool-call budget or `--max-turns` cap — the agent keeps going until the option is complete. No watchdog kills a run by default either: set `AGENT_OPTION_TIMEOUT_MS` (milliseconds) to add a hard timeout and `AGENT_MAX_TURNS` to cap turns; `0` / `off` disables either one again. Progress is streamed over SSE as `option-progress` / `agent-progress` entries (`agent-start`, `tool`, `heartbeat` every 15s, `timeout`, `done`) with per-option elapsed time, so both generations are easy to monitor.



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
