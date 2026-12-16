import React from 'react';
import { Img, interpolate, spring } from 'remotion';
import type { CSSProperties } from 'react';
import type { MotionGraphicClip } from '../../types/timeline';
import { clamp, overlayTransform, snapIn, useOverlayMotion } from './anim';
import { Landscape } from '../scene/Landscape';

type Props = {
  clip: MotionGraphicClip;
  resolveSrc: (src: string) => string;
};

const SANS = 'Arial, Helvetica, sans-serif';

export function MotionGraphic({ clip, resolveSrc }: Props) {
  const motion = useOverlayMotion(clip);
  const unit = Math.min(motion.width, motion.height);
  const accent = clip.accent || '#fde047';
  const textColor = clip.textColor || '#ffffff';
  const align = clip.align || 'center';
  const body = (clip.text || '').trim();
  const sub = (clip.subtext || '').trim();
  /** Text presets never render an empty/placeholder layer: no default copy, ever. */
  const TEXT_PRESETS = ['title', 'hook', 'callout', 'kinetic', 'highlight', 'steps'];
  if (TEXT_PRESETS.includes(clip.preset) && !body) return null;
  // A backdrop plate without a real image must not paint an opaque dark slab over the frame.
  if (clip.preset === 'image' && !clip.src) return null;
  /** Some entrances wipe the overlay in horizontally; keep the effect on the wrapper only. */
  const reveal: CSSProperties | undefined = motion.reveal < 0.999
    ? { clipPath: `inset(0 ${Math.round((1 - motion.reveal) * 100)}% 0 0 round ${unit * 0.02}px)` }
    : undefined;

  if (clip.preset === 'wipe' || clip.preset === 'zoom') {
    return (
      <FullFrameTransition
        preset={clip.preset}
        accent={accent}
        direction={clip.direction}
        opacity={motion.opacity}
        progress={clamp(motion.frame / Math.max(1, clip.durationInFrames), 0, 1)}
        t={motion.t}
      />
    );
  }

  // Painted environment for story beats: place, sky, weather and silhouette from the clip itself.
  if (clip.preset === 'scene') {
    const fade = Math.min(8, Math.floor(clip.durationInFrames / 4));
    const local = motion.frame;
    const fadeIn = fade ? clamp(local / fade, 0, 1) : 1;
    const fadeOut = fade ? clamp((clip.durationInFrames - local) / fade, 0, 1) : 1;
    return (
      <Landscape
        setting={clip.setting || 'mountains'}
        mood={clip.mood || 'night'}
        weather={clip.weather || 'none'}
        subject={clip.subject || 'none'}
        accent={clip.accent}
        frame={motion.t}
        duration={clip.durationInFrames}
        panX={(motion.x - 50) / 50}
        zoom={clamp(motion.scale / Math.max(0.05, clip.scale || 1), 0.5, 3)}
        opacity={Math.min(fadeIn, fadeOut) * clip.opacity}
        seed={clip.id}
      />
    );
  }

  // Full-frame still from the raw asset library (footage-free scenes): cover the frame and drift
  // slowly so the plate reads as a moving background instead of a frozen screenshot.
  if (clip.preset === 'image') {
    const driftX = Math.sin(motion.t / 150) * 16;
    const driftY = Math.cos(motion.t / 190) * 12;
    // A real Ken Burns push over the clip's own length, so a still plate never reads as frozen.
    const zoom = (1.02 + 0.07 * clamp(motion.t / Math.max(1, clip.durationInFrames), 0, 1)) * motion.scale;
    return (
      <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', opacity: motion.opacity, backgroundColor: '#0b0a17' }}>
        {clip.src ? (
          <Img
            src={resolveSrc(clip.src)}
            style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `translate(${driftX}px, ${driftY}px) scale(${zoom})` }}
          />
        ) : null}
        {/* Scrim: keeps the headline, captions and the TikTok/IG UI band readable over any plate. */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background:
              'linear-gradient(to bottom, rgba(4,3,9,.62) 0%, rgba(4,3,9,.06) 30%, rgba(4,3,9,.14) 60%, rgba(4,3,9,.66) 100%)',
          }}
        />
      </div>
    );
  }

  // Copy blocks are sized by their own content and hug their anchor: a short line stays a compact
  // block on one side, a long one grows across the frame. The old fixed 86%/centred block is what
  // made every card read as the same template regardless of what it said.
  const banner = clip.preset === 'progress' || clip.preset === 'steps';
  const blockWidth = banner ? 86 : Math.round(Math.min(88, Math.max(38, 26 + body.length * 2.6)));
  const anchorX = align === 'left' ? '0%' : align === 'right' ? '-100%' : '-50%';
  // Longer copy steps down in size so it still fits the block it now defines.
  const fit = body.length <= 12 ? 1.1 : body.length <= 20 ? 1 : body.length <= 32 ? 0.9 : 0.8;
  const wrapper: CSSProperties = {
    position: 'absolute',
    left: `${motion.x}%`,
    top: `${motion.y}%`,
    width: `${blockWidth}%`,
    transform: `translate(${anchorX}, -50%) ${overlayTransform(motion)}`,
    opacity: motion.opacity,
    textAlign: align,
    color: textColor,
    fontFamily: SANS,
    pointerEvents: 'none',
    ...reveal,
  };

  // Transparent sticker from the raw asset library (SVG/PNG): positioned like any overlay, so x/y keep
  // it inside the vertical safe zone and the badge never covers the caption band.
  if (clip.preset === 'sticker') {
    const visible = clamp(motion.enter, 0, 1);
    return (
      <div style={{ ...wrapper, width: 'auto', textAlign: 'center' }}>
        {clip.src ? (
          <Img
            src={resolveSrc(clip.src)}
            style={{
              display: 'block',
              width: unit * 0.3,
              height: 'auto',
              objectFit: 'contain',
              opacity: visible,
              transform: `translateY(${(1 - visible) * unit * 0.02}px)`,
            }}
          />
        ) : null}
      </div>
    );
  }

  // Short, snappy beats: a badge/card lands in ~0.3s so the edit keeps the pacing of the voice over.
  const punch = spring({
    frame: motion.t,
    fps: motion.fps,
    config: { damping: 12, stiffness: 210, mass: 0.5 },
    durationInFrames: Math.max(4, Math.round(motion.fps * 0.32)),
  });
  const bar = interpolate(motion.t, [0, 10], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const barLate = interpolate(motion.t, [4, 18], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  // Responsive cut snap for the weighty presets (the layer punches in as its beat starts).
  const snap = snapIn(motion.t, motion.fps, 0.06);
  const itemsAlignment = align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center';

  return (
    <div style={wrapper}>
      {clip.src ? (
        <Img
          src={resolveSrc(clip.src)}
          style={{ display: 'block', maxWidth: `${unit * 0.5}px`, maxHeight: `${unit * 0.5}px`, margin: align === 'left' ? '0 auto 0 0' : align === 'right' ? '0 0 0 auto' : '0 auto', objectFit: 'contain' }}
        />
      ) : null}

      {clip.preset === 'title' && (
        <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: itemsAlignment, gap: unit * 0.014 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: unit * 0.01 }}>
            <div style={{ height: Math.max(6, unit * 0.014), width: unit * 0.2 * bar, background: accent, borderRadius: 99, boxShadow: `0 0 ${unit * 0.05}px ${accent}` }} />
            <div style={{ height: Math.max(3, unit * 0.006), width: unit * 0.07 * barLate, background: 'rgba(255,255,255,.72)', borderRadius: 99 }} />
          </div>
          <div
            style={{
              fontSize: unit * 0.095 * fit,
              fontWeight: 900,
              lineHeight: 1.04,
              letterSpacing: -1,
              textTransform: 'uppercase',
              textShadow: `0 4px 18px rgba(0,0,0,.65), 0 0 ${unit * 0.05}px ${accent}55`,
              transform: `scale(${0.94 + 0.06 * clamp(punch, 0, 1)})`,
            }}
          >
            {body}
          </div>
          {sub ? (
            <div
              style={{
                display: 'inline-block',
                padding: `${unit * 0.008}px ${unit * 0.018}px`,
                border: `2px solid ${accent}`,
                borderRadius: 99,
                fontSize: unit * 0.03,
                fontWeight: 800,
                letterSpacing: 2 + barLate * 3,
                textTransform: 'uppercase',
                color: accent,
                opacity: clamp(punch, 0, 1),
                background: 'rgba(5,8,15,.45)',
              }}
            >
              {sub}
            </div>
          ) : null}
        </div>
      )}

      {clip.preset === 'hook' && (
        <div style={{ display: 'inline-block', position: 'relative', padding: `${unit * 0.022}px ${unit * 0.036}px`, transform: `rotate(-2.5deg) scale(${0.9 + 0.1 * clamp(punch, 0, 1)})` }}>
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: accent,
              borderRadius: unit * 0.02,
              transform: `rotate(${2.4 + Math.sin(motion.t / 18) * 1.2}deg) translate(${(1 - clamp(punch, 0, 1)) * 10}px, 0)`,
              boxShadow: `0 0 ${unit * 0.06}px ${accent}66`,
            }}
          />
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(9,11,16,.9)', borderRadius: unit * 0.02, transform: 'rotate(-1.2deg)' }} />
          <div
            style={{
              position: 'relative',
              fontSize: unit * 0.105 * fit,
              fontWeight: 900,
              lineHeight: 0.98,
              letterSpacing: -2,
              textTransform: 'uppercase',
              color: textColor,
              textShadow: `0 3px 10px rgba(0,0,0,.5), 2px 0 0 ${accent}55, -2px 0 0 ${accent}33`,
              whiteSpace: 'pre-wrap',
            }}
          >
            {body}
          </div>
          <Sparkle unit={unit} accent={accent} t={motion.t} />
        </div>
      )}

      {clip.preset === 'callout' && (
        <Callout clip={clip} unit={unit} accent={accent} textColor={textColor} body={body} sub={sub} t={motion.t} enter={punch} pulse={motion.pulse} />
      )}

      {clip.preset === 'kinetic' && (
        <Kinetic body={body} unit={unit} accent={accent} textColor={textColor} align={align} t={motion.t} fps={motion.fps} durationInFrames={clip.durationInFrames} />
      )}

      {clip.preset === 'steps' && (
        <Steps items={stepItems(body)} unit={unit} accent={accent} textColor={textColor} align={align} t={motion.t} fps={motion.fps} />
      )}

      {clip.preset === 'progress' && (
        <div style={{ width: '100%', margin: '0 auto', textAlign: 'left', transform: `scale(${snap})` }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: unit * 0.008, fontSize: unit * 0.024, fontWeight: 800, letterSpacing: 2, textTransform: 'uppercase', color: accent }}>
            <span style={{ textShadow: '0 2px 8px rgba(0,0,0,.55)' }}>{body}</span>
            <span>{Math.round(clamp(clip.progress ?? 1, 0, 1) * interpolate(motion.t, [0, 18], [0, 100], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }))}%</span>
          </div>
          <ProgressBar clip={clip} unit={unit} accent={accent} t={motion.t} />
        </div>
      )}

      {clip.preset === 'highlight' && (
        <div style={{ position: 'relative', display: 'inline-block', padding: `${unit * 0.006}px ${unit * 0.022}px` }}>
          <div
            style={{
              position: 'absolute',
              left: 0,
              bottom: unit * 0.006,
              height: unit * 0.052,
              width: `${interpolate(motion.t, [2, 14], [0, 100], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })}%`,
              background: `linear-gradient(90deg, ${accent}, ${accent}aa)`,
              opacity: 0.85,
              borderRadius: unit * 0.01,
              transform: 'skewX(-9deg)',
              boxShadow: `0 0 ${unit * 0.035}px ${accent}66`,
            }}
          />
          <div
            style={{
              position: 'absolute',
              right: -unit * 0.006,
              bottom: unit * 0.006,
              width: unit * 0.018,
              height: unit * 0.018,
              borderRadius: '50%',
              background: accent,
              opacity: clamp((motion.t - 18) / 6, 0, 0.9),
            }}
          />
          <div style={{ position: 'relative', fontSize: unit * 0.075 * fit, fontWeight: 900, lineHeight: 1.05, textTransform: 'uppercase', textShadow: '0 3px 12px rgba(0,0,0,.5)' }}>
            {body}
          </div>
          {sub ? (
            <div style={{ position: 'relative', marginTop: unit * 0.008, fontSize: unit * 0.022, fontWeight: 800, letterSpacing: 2, textTransform: 'uppercase', color: accent, opacity: barLate }}>
              {sub}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Small twinkles that follow the hook card so the headline never sits still. */
function Sparkle({ unit, accent, t }: { unit: number; accent: string; t: number }) {
  return (
    <>
      {[{ x: -6, y: -12, d: 0 }, { x: 96, y: 8, d: 1.4 }, { x: 20, y: 104, d: 2.6 }].map((dot) => {
        const scale = 0.4 + Math.abs(Math.sin(t / 7 + dot.d)) * 0.6;
        return (
          <div
            key={dot.d}
            style={{
              position: 'absolute',
              left: `${dot.x}%`,
              top: `${dot.y}%`,
              width: unit * 0.016,
              height: unit * 0.016,
              background: accent,
              opacity: 0.8,
              transform: `scale(${scale}) rotate(45deg)`,
              boxShadow: `0 0 ${unit * 0.02}px ${accent}`,
            }}
          />
        );
      })}
    </>
  );
}

function Kinetic({ body, unit, accent, textColor, align, t, fps, durationInFrames }: {
  body: string;
  unit: number;
  accent: string;
  textColor: string;
  align: string;
  t: number;
  fps: number;
  durationInFrames: number;
}) {
  const words = body.split(/\s+/).filter(Boolean);
  // The spoken/reading emphasis walks through the words as the clip plays (kinetic emphasis).
  const progress = clamp(t / Math.max(1, durationInFrames * 0.85), 0, 1);
  const active = Math.min(words.length - 1, Math.floor(progress * words.length));
  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center',
        gap: `${unit * 0.006}px ${unit * 0.022}px`,
        background: 'rgba(5,8,15,.55)',
        padding: `${unit * 0.02}px ${unit * 0.024}px`,
        borderRadius: unit * 0.018,
        border: `2px solid ${accent}44`,
      }}
    >
      {words.map((word, index) => {
        const springIn = spring({
          frame: t - index * 3,
          fps,
          config: { damping: 12, stiffness: 160, mass: 0.55 },
          durationInFrames: 12,
        });
        const focused = index === active;
        const tilt = Math.sin(t / 14 + index) * (index % 2 ? 1.2 : -1.2);
        return (
          <span
            key={`${word}-${index}`}
            style={{
              display: 'inline-block',
              fontSize: unit * 0.082 * (focused ? 1.06 : 1),
              fontWeight: 900,
              lineHeight: 1,
              textTransform: 'uppercase',
              color: focused || index === words.length - 1 ? accent : textColor,
              opacity: clamp(springIn, 0, 1),
              transform: `translateY(${(1 - clamp(springIn, 0, 1)) * 44}px) rotate(${(index % 2 ? 2 : -2) + tilt}deg)`,
              textShadow: focused ? `0 0 ${unit * 0.045}px ${accent}88` : '0 3px 10px rgba(0,0,0,.5)',
            }}
          >
            {word}
          </span>
        );
      })}
    </div>
  );
}

/** Numbered badges (poin 1/2/3). `text` is `"label | label | label"` (newlines work too). */
function stepItems(body: string): string[] {
  return body.split(/\s*\|\s*|\n+/).map((item) => item.trim()).filter(Boolean).slice(0, 3);
}

function Steps({ items, unit, accent, textColor, align, t, fps }: {
  items: string[];
  unit: number;
  accent: string;
  textColor: string;
  align: string;
  t: number;
  fps: number;
}) {
  if (!items.length) return null;
  const rowAlign = align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: rowAlign, gap: unit * 0.014 }}>
      {items.map((item, index) => {
        // Each row lands on its own beat (a sixteenth of the clip apart) so the list builds, not pops at once.
        const pop = spring({
          frame: t - index * Math.max(2, Math.round(fps * 0.14)),
          fps,
          config: { damping: 13, stiffness: 180, mass: 0.55 },
          durationInFrames: Math.max(5, Math.round(fps * 0.34)),
        });
        const visible = clamp(pop, 0, 1);
        return (
          <div
            key={`${item}-${index}`}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: unit * 0.014,
              padding: `${unit * 0.008}px ${unit * 0.02}px ${unit * 0.008}px ${unit * 0.008}px`,
              background: 'rgba(7,10,16,.62)',
              border: `2px solid ${accent}55`,
              borderRadius: 99,
              opacity: Math.min(1, visible * 1.2),
              transform: `translateX(${(1 - visible) * (align === 'right' ? 26 : -26)}px) scale(${0.92 + 0.08 * visible})`,
              boxShadow: `0 ${unit * 0.006}px ${unit * 0.02}px rgba(0,0,0,.38)`,
            }}
          >
            <div
              style={{
                flex: '0 0 auto',
                width: unit * 0.042,
                height: unit * 0.042,
                borderRadius: '50%',
                background: accent,
                color: '#0b0b0f',
                fontSize: unit * 0.026,
                fontWeight: 900,
                lineHeight: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                transform: `scale(${1 + (1 - visible) * 0.25})`,
              }}
            >
              {index + 1}
            </div>
            <div style={{ fontSize: unit * 0.034, fontWeight: 900, lineHeight: 1.1, textTransform: 'uppercase', color: textColor, textShadow: '0 2px 8px rgba(0,0,0,.55)' }}>
              {item}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ProgressBar({ clip, unit, accent, t }: { clip: MotionGraphicClip; unit: number; accent: string; t: number }) {
  const target = clamp(clip.progress ?? 1, 0, 1);
  const fill = target * interpolate(t, [0, Math.min(24, clip.durationInFrames)], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const segments = 12;
  return (
    <div
      style={{
        position: 'relative',
        // Thin TikTok/Reels-style progress line, not a chunky block.
        height: Math.max(4, unit * 0.009),
        borderRadius: 99,
        background: 'rgba(255,255,255,.16)',
        overflow: 'hidden',
        boxShadow: `0 4px 18px rgba(0,0,0,.4), inset 0 0 0 1px rgba(255,255,255,.08)`,
      }}
    >
      <div style={{ height: '100%', width: `${fill * 100}%`, background: `linear-gradient(90deg, ${accent}aa, ${accent})`, borderRadius: 99, boxShadow: `0 0 ${unit * 0.03}px ${accent}` }} />
      <div style={{ position: 'absolute', inset: 0, display: 'flex' }}>
        {Array.from({ length: segments }).map((_, index) => (
          <div
            key={index}
            style={{
              flex: 1,
              borderRight: index === segments - 1 ? 'none' : '1px solid rgba(0,0,0,.28)',
              opacity: index / segments < fill ? 0.35 : 0,
            }}
          />
        ))}
      </div>
    </div>
  );
}

function Callout({ clip, unit, accent, textColor, body, sub, t, enter, pulse }: {
  clip: MotionGraphicClip;
  unit: number;
  accent: string;
  textColor: string;
  body: string;
  sub: string;
  t: number;
  enter: number;
  pulse: number;
}) {
  const direction = clip.direction || 'right';
  const pointerRotation = { down: 0, right: -90, up: 180, left: 90 }[direction] ?? 0;
  const tilt = Math.sin(t / 15) * 1.4;
  return (
    <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', position: 'relative', transform: `rotate(${tilt}deg)` }}>
      <div style={{ position: 'absolute', inset: -unit * 0.014, borderRadius: unit * 0.032, border: `2px solid ${accent}`, opacity: 0.14 + pulse * 0.26, transform: `scale(${1 + pulse * 0.035})` }} />
      <div style={{ position: 'absolute', inset: -unit * 0.026, borderRadius: unit * 0.04, border: `1px dashed rgba(255,255,255,.35)`, opacity: 0.25 + pulse * 0.15, transform: `rotate(${-tilt * 0.6}deg)` }} />
      <div
        style={{
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          gap: unit * 0.018,
          padding: `${unit * 0.018}px ${unit * 0.026}px`,
          borderRadius: unit * 0.022,
          background: accent,
          color: '#090b10',
          transform: `scale(${0.86 + 0.14 * clamp(enter, 0, 1)})`,
          boxShadow: `0 ${unit * 0.008}px 0 rgba(9,11,16,.75), 0 0 ${unit * 0.05}px ${accent}55`,
        }}
      >
        <span style={{ fontSize: unit * 0.05, lineHeight: 1, transform: `scale(${1 + pulse * 0.12})` }}>★</span>
        <span style={{ textAlign: 'left' }}>
          {sub ? <span style={{ display: 'block', fontSize: unit * 0.018, fontWeight: 800, letterSpacing: 2, textTransform: 'uppercase', opacity: 0.7 }}>{sub}</span> : null}
          <span style={{ display: 'block', fontSize: unit * 0.041, fontWeight: 900, lineHeight: 1.05, textTransform: 'uppercase', color: textColor === '#ffffff' ? '#090b10' : textColor }}>{body}</span>
        </span>
        <span style={{ width: unit * 0.022, height: unit * 0.022, borderRadius: '50%', background: '#090b10', opacity: 0.25 + pulse * 0.4 }} />
      </div>
      <div style={{ width: 0, height: 0, borderLeft: `${unit * 0.018}px solid transparent`, borderRight: `${unit * 0.018}px solid transparent`, borderTop: `${unit * 0.024}px solid ${accent}`, transform: `rotate(${pointerRotation}deg)` }} />
    </div>
  );
}

function FullFrameTransition({ preset, accent, direction, opacity, progress, t }: {
  preset: 'wipe' | 'zoom';
  accent: string;
  direction?: string;
  opacity: number;
  progress: number;
  t: number;
}) {
  if (preset === 'wipe') {
    const from = direction === 'left' || direction === 'up' ? 130 : -130;
    const to = -from;
    const translate = interpolate(progress, [0, 1], [from, to]);
    return (
      <div style={{ position: 'absolute', inset: 0, opacity: clamp(opacity, 0, 1), overflow: 'hidden' }}>
        <div style={{ position: 'absolute', inset: '-20%', width: '160%', background: `linear-gradient(100deg, ${accent} 0%, #090b10 62%)`, transform: `translateX(${translate}%) skewX(-9deg)`, boxShadow: '0 0 90px rgba(0,0,0,.55)' }} />
        <div style={{ position: 'absolute', inset: '-20%', width: '160%', background: 'rgba(255,255,255,.18)', transform: `translateX(${translate + 18}%) skewX(-9deg)` }} />
        {Array.from({ length: 5 }).map((_, index) => (
          <div
            key={index}
            style={{
              position: 'absolute',
              top: `${14 + index * 17}%`,
              left: 0,
              width: '100%',
              height: Math.max(2, 3 + index),
              background: 'rgba(255,255,255,.18)',
              transform: `translateX(${translate * 1.15}%) skewX(-9deg)`,
              opacity: 0.3,
            }}
          />
        ))}
      </div>
    );
  }
  const zoom = interpolate(progress, [0, 0.5, 1], [1.8, 1.06, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const flash = Math.sin(clamp(progress, 0, 1) * Math.PI);
  return (
    <div style={{ position: 'absolute', inset: 0, opacity: clamp(opacity, 0, 1), overflow: 'hidden' }}>
      <div style={{ position: 'absolute', inset: 0, background: `radial-gradient(circle at 50% 50%, ${accent} 0%, transparent 62%)`, opacity: 0.35 + flash * 0.45, transform: `scale(${zoom})` }} />
      <div style={{ position: 'absolute', inset: 0, border: `${Math.max(2, 10 * flash)}px solid ${accent}`, opacity: 0.25 + flash * 0.4, transform: `scale(${1.1 - flash * 0.08})` }} />
      <div style={{ position: 'absolute', left: '50%', top: '50%', width: `${flash * 55}%`, aspectRatio: '1', borderRadius: '50%', border: `2px solid rgba(255,255,255,.4)`, transform: 'translate(-50%, -50%)', opacity: flash * 0.35 }} />
      <div style={{ position: 'absolute', left: '50%', top: '50%', width: `${flash * 30}%`, aspectRatio: '1', borderRadius: '50%', background: accent, filter: 'blur(30px)', transform: 'translate(-50%, -50%)', opacity: flash * 0.3 + Math.abs(Math.sin(t / 8)) * 0.1 }} />
    </div>
  );
}
