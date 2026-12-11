---
name: butter-video-style
description: Recreate the "Butter / Adyaceda Amandelis" reference edit (1080x1920, 38.4s, soft 3D cartoon explainer) in experiment-ai-editor. Use when a brief asks for a calm long-take explainer with a title card, highlighted main points, a mascot on the right with a short speech bubble, one comic punchline and a soft CTA — and when the narration or the composition comes out too short for the target duration.
---

# Butter video style — calm 3D explainer (long take)

Reference analysed: `Butter_3D_AdyacedaAmandelis BARU.mp4`
Frames sampled at 0.3 / 2.5 / 5 / 7.5 / 10 / 12.5 / 15 / 17.5 / 20 / 22.5 / 25 / 27.5 / 30 / 32.5 / 35 / 37.5 s
and stored in `/tmp/butter-ref-frames` (`f_01…f_16.jpg`, plus `contact.jpg`, a 8x2 contact sheet
at one frame per 2.5 s). Re-checked on 2026-12-11 against
`/srv/video-projects/*/reference/Butter_3D_AdyacedaAmandelis BARU.mp4` (ffprobe: 38.37 s, 1080x1920,
30 fps, ~6.9 Mbps; scene>0.15 still finds 0 hard cuts).

## 1. Technical facts (ffprobe)

- 1080x1920 (9:16), 30 fps, H.264 High ~6.7 Mbps, duration **38.37 s**.
- Audio: AAC 48 kHz stereo, ~199 kbps — one continuous voice-over read, no music sting cuts.
- Scene detection at `scene>0.15` returns **no hard cuts**: every change is a motivated camera move,
  a macro insert or a full-bleed card inside the same 3D set.

## 2. What the reference actually does

| Beat | Time | Visual |
| --- | --- | --- |
| 1 | 0.0–4.5 s | Wide/medium kitchen: mint tile wall, butter-yellow counter, chef mascot behind the counter, butter cube on a plate. Title badge on top. |
| 2 | 4.5–9.0 s | Same setup, recipe card prop slides in (checklist), caption chunk changes. |
| 3 | 9.0–13.5 s | Macro insert: mascot leans in, face fills the top half, butter fills the bottom. |
| 4 | 13.5–18.5 s | Full-bleed card: yellow gradient + bubbles, headline `CREAMING` only. |
| 5 | 18.5–22.5 s | Cake reveal on a stand, sparkles, mascot peeking from the left. |
| 6 | 22.5–25.5 s | Warning insert: orange tint, warning triangle, mascot pointing. |
| 7 | 25.5–30.5 s | Thermometer prop in front of the mascot, small sticker callout `dari kulkas ±5°C`. |
| 8 | 30.5–33.5 s | Two cakes side by side, green check `Suhu pas` / red X `Salah suhu`, mascot waving. |
| 9 | 33.5–38.4 s | CTA: shopping bag, `Cari kebutuhan baking kamu di` + stacked brand name, confetti. |

Rhythm: **~9 visual beats in 38.4 s ≈ 4.3 s per beat (≈14 beats/min)**, but each beat is a *hold*,
not a cut: text changes once or twice inside a beat and the camera keeps drifting. Nothing pops,
wipes or spins into frame. The contact sheet shows ~15 distinct framings (fridge, bowl, mixer, oven
inserts) — all reached by camera moves/dissolves, which is why scene detection finds no cut. Our
`slow-explainer` preset keeps the *overlay* tempo at ~5 beats/min (title → POIN 1/2/3 → punchline →
CTA) because the background is one generated scene, not a 3D set with camera moves.

## 3. Visual language

- **Render**: soft 3D clay/toy look, rounded geometry, glossy plastic, pastel palette — mint tile
  wall `#b9d4c4`, butter yellow `#ffd84d`, warm wood floor, white cabinets, sky-blue accents.
- **Lighting**: warm key from the window, soft contact shadows, gentle bloom, no harsh gradients.
- **Headline**: top band, roughly **y 4–11%** from the top, ALL CAPS geometric rounded sans, thick
  black outline + soft drop shadow, white base type with **one or two words in yellow** for emphasis
  (`BUTTER SUHU RUANG?`, `TAPI INGAT!`, `HAL KECIL...`). Brand CTA may stack on two lines at
  y 15–24% under a white pill sticker line.
- **Captions**: lower-centre, **y 74–80%** (above the cabinet line, not at the very bottom), 1–5 words per chunk, max 2 lines, same outlined font,
  **word-level karaoke highlight** — the spoken word is yellow, the rest white.
- **Stickers/props**: small rounded badges (`Suhu pas` ✔ green, `Salah suhu` ✖ red, `dari kulkas
  ±5°C`), a starburst `TOK!`, sparkles on a good result, confetti on the CTA, recipe checklist card.
- **Character**: chef mascot + butter cube with a face, usually centre/left, expressive (X eyes,
  blush, open mouth), wave/point poses. **It is never on the right in the reference** — in
  `experiment-ai-editor` we keep it upper-right so it stays clear of our text lanes.

## 4. Narration

- Calm, warm, conversational Indonesian; **one idea per sentence**, ~4–8 words spoken per shot.
- Hook as a question (`Butter suhu ruang?`), then a warning turn (`Tapi ingat!`), a consequence
  (`Hal kecil seperti ini bisa berpengaruh besar`), then the brand CTA.
- No filler ("jadi pada intinya…"), no fictional storytelling, no shouting.
- A 38 s read needs **≈58–62 words** for edge-tts `id-ID` at the calm rate (measured: ~1.5 words/s
  with sentence pauses; 72 words = 48 s, 60 words = 39.9 s). English calm ≈ 2.1 words/s. A two-line
  brief produces ~25 words on its own — the gap must be filled with **structure** (hook question,
  preview, one restatement per point, transition, recap, consequence line), never with invented facts.

## 5. Using this skill in experiment-ai-editor

### Brief template

```
Buat video explainer motion graphic + kartun, 38 detik, vertikal 9:16.
Topik: <topik>
1) <poin utama 1>
2) <poin utama 2>
3) <poin utama 3>
CTA: <ajakan singkat>
```

### Generation request

`POST /api/projects/:id/options`

```json
{
  "prompt": "…brief di atas…",
  "stylePreset": "slow-explainer",
  "voiceover": { "enabled": true, "language": "id", "style": "hangat" }
}
```

The preset (`lib/style-presets.ts`, `SLOW_EXPLAINER`) compiles the look into numbers: 5 visual
beats/min, 38.4 s default target, 6.4 s title card, calm narration at rate 0.94, 4 words per caption,
cartoon at `x 79 / y 42 / scale 0.58`, palette `#facc15 / #7dd3fc / #f0abfc`, `burst` only on the
punchline. `lib/overlays.ts` builds the slow branch; `lib/options.ts` passes the preset to both
options, the agent prompt and the voice-over budget.

### Narration rules (lib/voiceover.ts)

1. `planVoiceOverScript` budgets `duration × CALM_WORDS_PER_SECOND` (id 1.5 / en 2.1) words for
   `pace: 'calm'`. The brief's lead, **every** point and the CTA are always kept; framing is added by
   priority while it fits (preview → recap/hook question `Topik?` → echoes → bridges → `Hal kecil
   seperti ini bisa berpengaruh besar.`), up to +8%. A brief without points uses topic framing lines.
   All framing sentences are matched by `isNarrationDepthLine`, so `POIN 1/2/3` always shows real
   content.
2. Labelled fields are parsed: `Topik:` is the topic (never point 1), `CTA:` is spoken once, verbatim
   (`Simpan video ini` stays whole), and the CTA is never shown as a POIN.
3. Sync: `generateOptions` measures the real audio (gemini → edge-tts → placeholder) and, for an
   auto script that lands >12% off the target, re-plans once at the measured speed and keeps the closer
   take.
4. Language follows the **brief**: `resolveVoiceOverLanguage` locks an Indonesian brief to `id-ID`
   (and an Indonesian typed script), whatever the UI toggle says; an `en-US` voice override is skipped
   for an Indonesian script, and the AI Director is told to write overlay/caption copy in the same
   language. Never ship an English read over Indonesian on-screen text.
5. Never let a short read shrink the video: `buildLocalOption` holds the closing card towards the
   target (max 15%/6 s past the audio, never past real footage).
6. Captions are timed to the **real audio duration**, not to the padded scene; the CTA card starts
   ~2.6 s before the read ends (`voiceEndFrame`), so it appears while the CTA is spoken.

### Layout budget (1080x1920)

| Layer | Lane |
| --- | --- |
| progress line | y 7 |
| title (`scriptBeats().title`, the hook question) | y 22, 0–6.4 s |
| CTA card (`scriptBeats().cta`, the brief's CTA) | x 34, y 34, last ~4.6 s+ |
| punchline popup + comic-lines | y 18 / on mascot, 3.6 s right before the CTA card |
| point markers (`highlight`) | y 60 / 64 / 68, x 46 |
| mascot + speech bubble | x 79, y 42, scale 0.58 — whole take, bubble only the first ~9 s |
| captions | y 76–96 (never place text there) |

Keep all text between **y 14 and y 72**, never two markers on the same lane at the same time, and
keep the CTA on the left (`x ≈ 34`) so it does not sit on the mascot column.

### QA checklist

- [ ] Duration within ±1 s of the target, captions never run past the audio.
- [ ] One title card at 0–6.4 s with a gentle fade/rise (`entrance: 'gentle'`), no wipe/zoom.
- [ ] One `highlight` per main point, no overlaps, each held ≥ 4 s.
- [ ] Exactly one comic `burst`/`comic-lines` on the punchline, near the end.
- [ ] Narration word count ≈ `target × 1.5` (calm id), real VO within ~±12% of target, CTA spoken once.
- [ ] Title card shows the topic question, CTA card shows the brief's CTA (not a point).
- [ ] `npx tsc --noEmit` and `npm run build` pass; restart the server on port 3000.

### Still to verify against the reference `.mp4`

- Exact caption font/outline weight and the yellow karaoke colour (sampled visually only).
- Whether the reference narration uses a single question hook or two; our planner uses one.
- The real voice is a human-like female read; compare Gemini vs `id-ID-GadisNeural` timing if the
  provider changes (re-measure `CALM_WORDS_PER_SECOND`).
