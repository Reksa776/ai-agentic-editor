---
name: butter-video-style
description: Recreate the "Butter / Adyaceda Amandelis" reference edit (1080x1920, 38.4s, soft 3D cartoon explainer) in experiment-ai-editor. Use when a brief asks for a calm long-take explainer with a title card, highlighted main points, a mascot on the right with a short speech bubble, one comic punchline and a soft CTA — and when the narration or the composition comes out too short for the target duration.
---

# Butter video style — calm 3D explainer (long take)

Reference analysed: `Butter_3D_AdyacedaAmandelis BARU.mp4`
Frames sampled at 0.3 / 2.5 / 5 / 7.5 / 10 / 12.5 / 15 / 17.5 / 20 / 22.5 / 25 / 27.5 / 30 / 32.5 / 35 / 37.5 s
and stored in `/tmp/butter-ref-frames` (`f-*.jpg`, downscaled copies in `small/`).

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
wipes or spins into frame.

## 3. Visual language

- **Render**: soft 3D clay/toy look, rounded geometry, glossy plastic, pastel palette — mint tile
  wall `#b9d4c4`, butter yellow `#ffd84d`, warm wood floor, white cabinets, sky-blue accents.
- **Lighting**: warm key from the window, soft contact shadows, gentle bloom, no harsh gradients.
- **Headline**: top band, roughly **y 6–13%** from the top, ALL CAPS geometric rounded sans, thick
  black outline + soft drop shadow, white base type with **one or two words in yellow** for emphasis
  (`BUTTER SUHU RUANG?`, `TAPI INGAT!`, `HAL KECIL...`). Brand CTA may stack on two lines at
  y 15–24% under a white pill sticker line.
- **Captions**: bottom-centre, **y 82–89%**, 3–5 words per chunk, max 2 lines, same outlined font,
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
- A 38 s read needs **≈70–75 words** at a calm ~1.9 words/s. A two-line brief produces ~25 words
  on its own — the gap must be filled with **structure** (preview, one restatement per point,
  transition, recap), never with invented facts.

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

1. `planVoiceOverScript` budgets `duration × 1.9` words for `pace: 'calm'` and fills it with the
   brief's own points + neutral framing (`Ada dua hal yang perlu kamu tahu.` → point → restatement →
   `Sekarang, lanjut ke poin berikutnya.` → recap). Framing lines are filtered out of the on-screen
   beats by `isNarrationDepthLine`, so `POIN 1/2/3` always shows real content.
2. The CTA is spoken exactly once, verbatim from the brief.
3. Never let a short brief shrink the video: `buildLocalOption` keeps the scene at the requested
   target (holding the closing card, capped at 15%/6 s) instead of ending with the audio.
4. Captions are timed to the **real audio duration**, not to the padded scene.

### Layout budget (1080x1920)

| Layer | Lane |
| --- | --- |
| progress line | y 7 |
| title / CTA headline | y 18–22 |
| point markers (`highlight`) | y 60 / 64 / 68, x 46 |
| mascot + speech bubble | x 79, y 42, scale 0.58 |
| captions | y 76–96 (never place text there) |

Keep all text between **y 14 and y 72**, never two markers on the same lane at the same time, and
keep the CTA on the left (`x ≈ 34`) so it does not sit on the mascot column.

### QA checklist

- [ ] Duration within ±1 s of the target, captions never run past the audio.
- [ ] One title card at 0–6.4 s with a gentle fade/rise (`entrance: 'gentle'`), no wipe/zoom.
- [ ] One `highlight` per main point, no overlaps, each held ≥ 4 s.
- [ ] Exactly one comic `burst`/`comic-lines` on the punchline, near the end.
- [ ] Narration word count ≈ `target × 1.9` (calm), CTA spoken once.
- [ ] `npx tsc --noEmit` and `npm run build` pass; restart the server on port 3000.
