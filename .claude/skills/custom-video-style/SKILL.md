---
name: custom-video-style
description: Story-diorama short ("voxel Indonesia") — 9:16, ~1:39, ~21-28 cuts/min, flat doodle actors inside a soft voxel diorama, one-line word-pop captions at 69% height, low male Indonesian narrator reading 2.1 words/s. Use when a brief asks for a sejarah / asal-usul / asal nama / kisah tokoh story told as a narrated vertical episode, and when the topic must get a fresh arc instead of a replay of the reference's beats.
---

# Story-diorama (voxel + doodle) — narrated 9:16 episode

Reference analysed: `/srv/video-projects/kartun-horor-cd7fbd/reference/d8e52f401054c010770ad1dabcfc90e2.mp4`
(re-uploaded TikTok short, `@bcb.co.id`, "Part 2" of a Javanese history series about Pangeran Diponegoro's childhood).
Frames at 0.5 / 2 / 4 … 96 s and every `scene>0.15` hit in `/tmp/bedah-video/a`
(`f_001…f_049.jpg`, `sc_01…sc_63_*.jpg`, `contact.jpg`, `scenes_contact.jpg`, `burst_*.jpg`),
narration transcript from local faster-whisper, caption geometry measured on the extracted frames.
Everything below marked *(measured)* came from ffprobe, the frames or the audio; anything marked
*(direction)* is a rule to apply to new work, not a fact about the reference.

## 0. Read this before anything else

This skill has **two separate jobs**, and confusing them is the failure mode:

1. **Look + rhythm**: the diorama world, the doodle actors, the caption grammar, the cut/beat
   cadence, the narration register. This is the style contract — reproduce it faithfully.
2. **Story**: the arc shape (cold open → lineage → twist → place → texture → training →
   turn → hook). This is a *skeleton*, not content. Every new topic gets its **own** dates,
   people, place, props, reversal and cliffhanger.

Never copy the reference's sentences, its 1785/Tegalrejo/Diponegoro facts, its "Lanjut di Part 3"
line, or its shot list. If a new prompt produces the same beats with the nouns swapped, the skill
was used as a template — redo the story pass with §10.

## 1. Hard facts *(measured)*

| Property | Value |
| --- | --- |
| Frame | 576×1024 (9:16), 30 fps |
| Codec / bitrate | H.264 ~618 kb/s video; AAC 128 kb/s 44.1 kHz stereo |
| Duration | **98.75 s** (1:39) |
| Loudness | mean −16.8 dBFS, peak 0 dBFS (normalised, no dead air) |
| Speech | 203 words over 94.7 s of talking → **2.14 words/s** *(measured, ASR)* |
| Voice | median F0 **136.8 Hz** (p10 110 / p90 205, σ 38) → low male, moderate pitch movement *(measured)* |
| Cuts | 63 `scene>0.15` events; 5 tight clusters are 1–2-frame whip/black transitions → **~34 distinct shots, 21–28 cuts/min**, mean shot 2.1–2.9 s *(measured)* |
| Caption block | centre **68.6–69.2 % of frame height** (i.e. y ≈ 1325 px at 1920), glyph band 1.7–3.0 %H *(measured on 7 frames)* |
| Caption width | short chunks occupy only 16–42 % of the width — a small centred line, never a full-width bar *(measured)* |
| End | 94.7 s → 98.75 s: black platform card with the TikTok mark, silent *(measured)* |

Implication *(direction)*: this is a **fast-caption, medium-cut, narration-first** format. It is the
opposite of the calm `slow-explainer` long take in this repo (5 beats/min) — do not run it through
that preset, see §11.

## 2. The six-phase arc *(measured timings)*

| Phase | Time | Duration | Share | Job | On screen |
| --- | --- | --- | --- | --- | --- |
| 1 Cold open | 0.0–2.9 | 2.9 s | 3 % | Date + place, no logo, no title | Keraton gate at night, star field, moonlit stone, empty |
| 2 Birth | 2.9–9.8 | 6.9 s | 7 % | Who was born, where, what name | Mother in kebaya with the baby, father in peci, close-ups |
| 3 Lineage + stake | 9.8–25.9 | 16.1 s | 16 % | Rank, the twist (not the queen's son), what it could mean | Two-shot of parents, low-angle father, mother alone, palace interior, throne |
| 4 Relocation | 25.9–41.5 | 15.6 s | 16 % | Why he was raised elsewhere; name the place | Boy + great-grandmother, wide palace façade, wooden `TEGALREJO` sign, dirt road |
| 5 Life + training | 41.5–68.0 | 26.5 s | 27 % | The texture: fields, farmers, santri, hardship, discipline | Aerial rice grid, family meal, farmers, boy alone, kitab pages, checkered wall |
| 6 Turn + hook | 68.0–94.7 | 26.7 s | 27 % | Inheritance, "hidup yang aneh", the unanswered question | Open kitab, boy under the pendopo, lamp glowing on a bare table, adult in purple jacket + yellow batik in the fields, volcano at sunset, close-up |
| End card | 94.7–98.75 | 4.0 s | 4 % | Platform mark only | Black + TikTok logo, silent |

Derived targets *(direction)* for any duration `T`:

- cold open **2–3 s** (never more than 3 — the date lands while the first frame is still moving);
- the **twist** at **13–25 %** of `T` (this reference: 14.3 s / 98.7 s = 14.5 %), with the stakes
  raised once more by **26–30 %**;
- the **place-name beat** at **36–42 %** (this reference: 39 %);
- the **densest section** (phase 5) between **42 % and 68 %**;
- the **cliffhanger** starts at **92 %** and must finish before the end card;
- 4–6 phases, not always six: a short 45 s version collapses phases 3+4 and keeps the texture.

Each phase owns **one idea** and 3–8 shots. Every shot inside a phase advances that idea; a shot
that only looks nice is cut.

## 3. Cut rhythm and transition grammar *(measured + direction)*

- Shot lengths cluster at **1.5–4 s**; exactly one long hold (the 7.8 s training montage) and one
  short punch (the 1 s "Bayangin." beat). *(measured)*
- Captions change **2–4× per shot**; the cut and the caption never land on the same frame.
- **Transition vocabulary is three items only**:
  1. **Hard cut** — default, ~90 % of edits, used for every beat change inside a location.
  2. **Whip/black blur, 0.1–0.25 s** — measured clusters at 14.34–14.60, 25.66–25.87,
     44.67–44.80, 65.80–65.93, 68.07–68.20. Used only when the location or time of day changes.
  3. **Cut to black 2–4 frames** — act break between phase 4 and 5.
- No dissolves, no zoom transitions, no spins, no slide wipes, no overlay flash frames. *(measured:
  none visible across 63 sampled frames.)*
- The camera itself supplies motion so the cuts can be plain: every shot has a slow push-in
  (≈2–4 % scale over the shot) or a lateral drift; nothing static for more than ~1 s.

## 4. Camera and staging *(measured look, direction rules)*

- **World**: a soft, toy-like voxel diorama (blocky terrain, cube foliage, plank timber, tiled
  courtyard, thatched joglo roofs, checkered batik-pattern walls). Edges are rounded by soft
  ambient occlusion; no pixel textures, no visible grid, no Minecraft UI.
- **Camera height**: at the actor's eye level (≈0.9–1.1 m in-world) for dialogue shots — this is why
  adults tower and children read as small. Wide establishing shots rise to 3–6 m.
- **Lens**: 27–40 mm equivalent, shallow depth of field — foreground grass blades are blurred and
  large, the background village is softened. *(measured: at 75.9 s the blurred grass blades fill the
  lower third around the walking boy.)*
- **Framing**: hero centred or on the third; head room 8–14 %; the horizon sits at 55–62 % in wides.
- **Light**: one warm key (lamplight / late sun) plus cool ambient fill; night scenes are deep navy
  with a warm practical (oil lamp, window glow). Contact shadows are soft and always present —
  every actor is planted on the ground, never floating.
- **Inserts**: two scales only — the wide diorama (world, weather, scale) and the face/torso
  close-up (emotion, prop). No dutch angles, no crash zooms.

## 5. Palette *(sampled from the frames, quantised ±)*

| Role | Hex | Where |
| --- | --- | --- |
| Night sky | `#010d32` / `#0a163b` | cold open, night village |
| Moonlit stone | `#435580` | gate, courtyard at night |
| Dark timber | `#51301e`, `#3f301c` | pendopo posts, doors, shadows |
| Straw / dry earth | `#96784e`, `#8d724a` | paths, fields, soil |
| Paper cream | `#e9e8e3`, `#d8cfc5` | faces, sky haze, plaster |
| Field green | `#516b20`, `#a6a45f` | rice rows, grass |
| Ink | `#110903` | outlines, pupils, caption stroke |

Rule *(direction)*: warm earth + one saturated costume colour (the boy's emerald sash, the mother's
rose kebaya, the royal blue coat, the purple-and-yellow batik of the adult). Interiors are dominated
by an amber/orange checkered batik wall lit by a single warm source (a lamp on a bare wooden table),
which is the reference's warmest and most graphic frame. Keep every frame inside 4–5 hues; the
caption white is the brightest thing on screen, so the art must never use pure white for large areas.

## 6. The actors — flat doodles on a 3D set *(measured design)*

- **Proportions**: head ≈ 1.2× the torso; total height 45–70 % of frame in close-ups. Big round
  cream head, tiny black dot eyes, thin curved smile, two pink oval blushes, small black nose line.
- **Line**: uniform black outline ≈ 0.35 % of frame width (2 px at 576), **same weight everywhere** —
  no tapering, no sketch texture. Limbs are single-weight noodles with ball hands/feet.
- **Costume is silhouette, not detail**: white shirt + one diagonal sash (boy), kebaya + batik jarik
  (mother), dark coat with gold buttons + black-gold cap (father/officials), brown jacket + peci
  (grandparent), conical hat + sash + rolled trousers (farmer).
- **Props read in one glance**: keris in the sash, kitab/buku, basket, bowl, oil lamp, wooden sign.
- **Expression set**: closed happy eyes, dot eyes, wide-open mouth (surprise), flat mouth (worry),
  sweat drop (effort). Nothing else.
- **Staging**: one to three actors per shot, never a crowd; background actors are the same design at
  0.6 scale so the world feels populated but readable.
- **Blend**: the doodle is always in front of the 3D set, receives the same warm grade, and casts a
  soft shadow. It is never fully flat-lit, and the 3D set is never fully crisp behind it.

## 7. Captions and type *(measured)*

- **One line, 1–3 words**, lowercase, punctuation kept (`1785,` `Ageng.` `selir.` `sendiri,`).
  Names and digits keep their capitals/figures.
- **Style**: heavy rounded sans, pure white fill, thick black stroke (≈0.6× cap height) plus a soft
  drop shadow. No plate, no box, no highlight colour, no karaoke fill, no emoji, no underline.
- **Placement**: block centre at **69 % of frame height**, horizontally centred. It deliberately
  overlaps the actor's torso and ground, and never covers a face.
- **Scale**: cap height ≈ 3 % of frame height (≈58 px at 1920, ≈32 px at 1080 wide). Short chunks
  are 16–42 % of the width; nothing ever wraps to a second line.
- **Timing**: caption appears on the spoken word and changes with the next chunk; a one-word beat
  ("Bayangin.") gets the frame almost to itself.
- **Diegetic type**: location names live in the world as a wooden plank sign with thick black
  block letters (`TEGALREJO`), placed at 40–58 % height so it never competes with the caption lane.
  This is the only "title card" the format uses.

## 8. Safe zone *(measured + platform)*

| Area | Keep clear of | Reason |
| --- | --- | --- |
| top 0–10 % | all text | platform header / status bar |
| y 25–50 % | captions | face and eyes of the actor |
| y 62–76 % | captions (centre 69 %) | reference caption lane |
| bottom 84–100 % | all text | description, progress bar, sound row |
| right x 84–100 %, y 50–84 % | all text | like/comment/share rail |
| bottom-right x 70–100 %, y 86–94 % | captions | source watermark (`@bcb.co.id`) |

Consequences *(direction)*: caption lane is **y 65–73 %**; all other text (diegetic signs, one-word
beats, chapter labels) lives **y 20–60 %**; nothing enters the bottom 16 %. In this repo the caption
track renders lower (y ≈ 76–96), so when building here accept the app's lane and compensate by
keeping diegetic signs and popups at y 24–58 — do not drag the app's caption band upward into the
face.

## 9. Narration *(measured + direction)*

- **Density**: 203 words in 98.75 s; 29 segments, median 2.9 s, range 1.0–7.8 s; only **four**
  internal pauses ≥ 0.35 s (longest 0.50 s) and a 3.0 s silent tail under the end card. The read is
  continuous and conversational, never dramatic-hushed, never shouted.
- **Pitch**: low male, ~137 Hz median with a 110–205 Hz range — animated enough to mark questions
  and lists, never sing-song.
- **Sentence shape**: 5–12 words, one idea each, comma-chained clauses
  ("petani yang pulang dari sawah, santri yang mengaji, dan para kiai yang datang bertemu").
  A **triple list** is the signature move; use at most one per phase.
- **Register**: colloquial Indonesian, spoken to one viewer — "gak", "bayangin", direct address.
  No bureaucratic phrasing, no "pada intinya", no fictional dialogue, no invented quotes.
- **Structural devices, measured in order**: dated cold open → name → lineage → **twist**
  ("bukan permaisuri, tapi selir") → stakes → reversal → place name → sensory contrast
  ("gak ada pesta dansa… yang ada petani") → consequence for character → discipline → inheritance →
  open question → cliffhanger.
- **One-word beat**: exactly one per episode, placed right before a contrast or a reveal
  (reference: "Bayangin." at 40.5 s, 1 s).
- **Ending**: a question plus a series hook ("Apa itu? Lanjut di Part 3.") — not a product CTA, not
  "follow for more". The end card stays silent.
- **Budget** *(direction)*: words ≈ `spoken_seconds × 2.0–2.2` for Indonesian. A 90 s episode is
  180–200 words; a 45 s cut is 90–100. Do not pad with adjectives — add one more concrete detail.

## 10. Freshness protocol — make the skill generate new ideas

Run these seven questions on the topic **before** writing any line. Their answers are the episode;
the reference contributes only the *shape*.

1. **Cold open**: which single date, year, or number can open the film with no preamble? (It must be
   a fact of this topic, not a generic "pada suatu hari".)
2. **Who, concretely**: one person or one object we follow, named within the first 10 s.
3. **The twist at 13–25 %**: what is the surprising, true detail that complicates the obvious
   assumption? (Rank, origin, mistake, coincidence, reversal of expectation.)
4. **The place**: what location can carry a name and a wooden sign? What does it look like at the
   chosen hour?
5. **Three textures**: three physical, filmable details that prove the claim (a tool, a food, a
   sound, a garment, a route, a price).
6. **The cost**: what did it cost someone — time, safety, money, status? One line, no melodrama.
7. **The open question**: what is still unresolved, that the next part could answer?

Rules *(direction)*:

- **Vary the skeleton, not just the nouns**: 4–6 phases, 1–2 or 3 list items, one or two 1-word
  beats, phase 5 can be a single 8 s montage or four 2 s shots.
- **Vary the world**: time of day (night, dawn, noon, dusk), weather, interior/exterior ratio,
  terrain (rice field, market, coast, workshop, forest, city street), season.
- **Vary the cast**: one protagonist + 2–4 supporting silhouettes is enough; never a crowd scene
  with dialogue.
- **Vary the prop**: each episode needs one prop the camera can love (kitab, keris, basket, lamp,
  sign, tool, coin). It is not the same prop twice.
- **Never invent facts** to fill a beat: if a detail is unknown, cut the beat or widen the claim.
  Hearsay gets hedged ("konon", "menurut cerita"), not asserted.
- **Series safety**: if it is a Part N, the hook must follow from this part's content and set up the
  next without spoiling it.
- **Uniqueness check**: list the 5 nouns a viewer would remember. If three of them also appear in
  the reference episode, the idea is not fresh yet.

## 11. Using it in `experiment-ai-editor`

- **Preset**: use `stylePreset: "auto"` with this skill active. The only non-auto preset,
  `slow-explainer`, is built for ~5 visual beats/min and calm 0.94 rate; this style runs 21–28
  cuts/min at 2.1 words/s, so forcing the preset would fight the skill. (`lib/style-presets.ts`
  exposes only `auto | slow-explainer`; anything else falls back to `auto`.)
- **Skill entry**: `lib/skills.ts` reads custom skills from `<PROJECTS_ROOT>/skills.json`
  (`name`, `description`, `rule`). When activating this look through the app rather than through
  Claude Code, set `rule` to §0 + §3 + §7 + §9 in three or four sentences — pacing, caption
  grammar, narration register — and keep the topic lock: the rule must never contain this
  reference's nouns.
- **Captions**: the app already pops captions word-by-word, which is exactly this format's rhythm.
  Use 2–3 words per caption chunk, keep the app's lower lane, and let the diegetic sign carry the
  place name.
- **Overlays** (MCP): `add_motion_graphic` with `preset: "sticker"` for the wooden name sign and a
  `title`/`hook` layer only if a date stamp is needed at 0–2 s; `add_cartoon_animation` for the
  doodle actor (centred, `x ≈ 50`, `y ≈ 58–64`, `scale ≈ 0.85–1.0`, poses `idle`/`point`,
  expression `happy`/`thinking`, no comic `burst` — this style has no impact frames).
- **Honest gap**: the app's cartoon library is the mascot set (`milo`, `luna`, `zap`) and the plates
  are three gradient backgrounds, so an in-app build approximates the look — it cannot draw the
  voxel diorama or the doodle actors pixel-for-pixel. Closest approximation: `sticker`/`image`
  backdrop + one centred cartoon actor + word-pop captions + this narration grammar. Say so in the
  option warnings instead of claiming the reference look.

Brief template *(direction)*:

```
Buat video cerita vertikal 9:16, ~95 detik, gaya diorama voxel + karakter doodle datar.
Topik: <tokoh/peristiwa>
Tahun/peristiwa pembuka: <angka konkret>
Twist: <fakta mengejutkan di ~25% durasi>
Tempat yang dinamai: <lokasi>
Tiga detail fisik: <1> <2> <3>
Cliffhanger: <pertanyaan penutup + part berikutnya>
```

## 12. QA checklist *(all checkable on the render)*

- [ ] Duration 90–110 s (or the brief's target); end card 2.5–4 s and silent.
- [ ] Cold open ≤ 3 s, no logo, no title card, caption already on screen.
- [ ] ~21–28 cuts/min; no shot longer than 7.5 s except one deliberate montage; no dissolve/zoom.
- [ ] Whip/black transition count 3–7, each on a location or time change.
- [ ] Every caption is one line, ≤ 3 words, centre 65–73 %H, never over a face, never in the
      bottom 16 % or the right rail.
- [ ] Exactly one 1-word beat; no karaoke colour, no emoji, no full-width caption bar.
- [ ] Caption white is the brightest element; palette stays in 4–5 hues.
- [ ] Narration ≈ `spoken_seconds × 2.1` words, sentences 5–12 words, ≤ 1 triple list per phase.
- [ ] Voice low-male, conversational, no shouted lines, no dead air > 1 s except the tail.
- [ ] The five memorable nouns are all from this topic — none inherited from the reference.
- [ ] Facts traceable to the brief; unknowns cut or hedged.

## 13. Known limits of this analysis

- The exact font is unidentified (weight, rounded cuts and stroke ratio only); match by weight and
  stroke, not by name.
- Transcript spelling comes from ASR (`Bikraton` = "Di keraton", `Sipangiran` = "Sang Pangeran");
  quote structure and register, not spellings.
- No music bed could be isolated by ear here: the mix is narration-first and never drops below
  −32 dB between sentences, so any bed is continuous and far under the voice. Do not add stingers
  or hit sounds — none are visible in the waveform gaps.
- The reference is a "Part 2" of a series; the hook therefore assumes prior context. A standalone
  episode needs one extra clause of setup in phase 2, not a longer cold open.
