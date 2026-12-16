import React from 'react';
import { Img, interpolate, spring } from 'remotion';
import type { CSSProperties } from 'react';
import type { CartoonClip, CartoonEffect } from '../../types/timeline';
import { clamp, overlayTransform, useOverlayMotion } from './anim';

type Props = {
  clip: CartoonClip;
  resolveSrc: (src: string) => string;
};

type Palette = { skin: string; hair: string; outfit: string; accent: string; ink: string; bubble: string; cheek: string };

const PALETTES: Record<string, Palette> = {
  sunset: { skin: '#ffcfa3', hair: '#5b2a1e', outfit: '#f97316', accent: '#fde047', ink: '#20130f', bubble: '#fff7ed', cheek: '#fb7185' },
  neon: { skin: '#ffd7b0', hair: '#1e1b4b', outfit: '#22d3ee', accent: '#a3e635', ink: '#071016', bubble: '#ecfeff', cheek: '#f472b6' },
  candy: { skin: '#ffd9c2', hair: '#7c2d12', outfit: '#ec4899', accent: '#fbbf24', ink: '#2a0f1c', bubble: '#fdf2f8', cheek: '#fb7185' },
  comic: { skin: '#ffe0b2', hair: '#111827', outfit: '#ef4444', accent: '#facc15', ink: '#111827', bubble: '#ffffff', cheek: '#f87171' },
};

/** Deterministic pseudo-noise from frame/index so effects never use Math.random. */
const wave = (index: number, t: number) => Math.sin(index * 1.7 + t / 10);

export function Cartoon({ clip, resolveSrc }: Props) {
  const motion = useOverlayMotion(clip);
  const unit = Math.min(motion.width, motion.height);
  const palette = PALETTES[clip.palette || 'sunset'] || PALETTES.sunset;
  const hasAsset = Boolean(clip.src);
  const showCharacter = !hasAsset && (clip.preset === 'character' || clip.preset === 'prop');
  // Natural spring entrance/exit: the character pops in with a soft overshoot and lifts away on its
  // last frames, so it never blinks in or out on top of another layer.
  const appear = clamp(
    spring({
      frame: motion.t,
      fps: motion.fps,
      config: { damping: 13, stiffness: 165, mass: 0.6 },
      durationInFrames: Math.max(6, Math.round(motion.fps * 0.45)),
    }),
    0,
    1,
  );
  const exitStart = Math.max(0, clip.durationInFrames - Math.max(4, Math.round(motion.fps * 0.22)));
  const exitLift = interpolate(motion.frame, [exitStart, Math.max(exitStart + 1, clip.durationInFrames)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const wrapper: CSSProperties = {
    position: 'absolute',
    left: `${motion.x}%`,
    top: `${motion.y}%`,
    width: `${unit * 0.7}px`,
    transform: `translate(-50%, -50%) translateY(${(1 - appear) * 28 + exitLift * 22}px) ${overlayTransform(motion)} scale(${0.82 + 0.18 * appear})`,
    opacity: motion.opacity * (1 - exitLift * 0.65),
    pointerEvents: 'none',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    ...(motion.reveal < 0.999 ? { clipPath: `inset(0 ${Math.round((1 - motion.reveal) * 100)}% 0 0)` } : {}),
  };

  if (clip.preset === 'popup') {
    // No placeholder copy: an empty popup renders nothing instead of a default "WOW!".
    if (!clip.text?.trim()) return null;
    return (
      <div style={wrapper}>
        <ComicBurst effect={clip.effect || 'burst'} palette={palette} t={motion.t} size={unit * 0.42} />
        <SpeechBubble
          text={clip.text}
          subtext={clip.subtext}
          palette={palette}
          unit={unit}
          progress={motion.enter}
          style={{ position: 'relative', zIndex: 2 }}
        />
      </div>
    );
  }

  return (
    <div style={wrapper}>
      <div style={{ position: 'relative', width: '100%', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
        {clip.effect && clip.effect !== 'none' ? (
          <ComicBurst effect={clip.effect} palette={palette} t={motion.t} size={unit * 0.42} />
        ) : null}

        {clip.preset === 'effect' ? (
          <div style={{ height: unit * 0.34 }} />
        ) : hasAsset ? (
          <CustomAsset clip={clip} resolveSrc={resolveSrc} unit={unit} />
        ) : clip.preset === 'prop' ? (
          <ComicProp palette={palette} t={motion.t} unit={unit} />
        ) : showCharacter ? (
          <Character
            clip={clip}
            palette={palette}
            t={motion.t}
            frame={motion.frame}
            fps={motion.fps}
            unit={unit}
            enter={motion.enter}
          />
        ) : null}

        {clip.text ? (
          <SpeechBubble
            text={clip.text}
            subtext={clip.subtext}
            palette={palette}
            unit={unit}
            progress={speechProgress(clip, motion.frame, motion.fps)}
            style={{ position: 'absolute', left: '50%', bottom: '96%', transform: 'translateX(-50%)', zIndex: 3 }}
          />
        ) : null}
      </div>
    </div>
  );
}

function speechProgress(clip: CartoonClip, frame: number, fps: number) {
  const start = clip.speechStartFrame ?? Math.round(fps * 0.2);
  const end = clip.speechEndFrame ?? Math.max(start + 1, clip.durationInFrames - Math.round(fps * 0.3));
  return clamp(interpolate(frame, [start, Math.max(start + 1, end)], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }), 0, 1);
}

function CustomAsset({ clip, resolveSrc, unit }: { clip: CartoonClip; resolveSrc: (src: string) => string; unit: number }) {
  const motion = useOverlayMotion(clip);
  const size = unit * 0.5;
  if (clip.sprite) {
    const { columns, rows, fps = 12 } = clip.sprite;
    const totalFrames = Math.max(1, columns * rows);
    const index = Math.floor((motion.frame / Math.max(1, motion.fps)) * fps) % totalFrames;
    const column = index % columns;
    const row = Math.floor(index / columns) % rows;
    return (
      <div style={{ position: 'relative', width: size, height: size, overflow: 'hidden', filter: 'drop-shadow(0 10px 18px rgba(0,0,0,.35))' }}>
        <Img
          src={resolveSrc(clip.src!)}
          style={{
            position: 'absolute',
            width: `${columns * 100}%`,
            height: `${rows * 100}%`,
            left: `-${column * 100}%`,
            top: `-${row * 100}%`,
            objectFit: 'fill',
          }}
        />
      </div>
    );
  }
  return (
    <Img
      src={resolveSrc(clip.src!)}
      style={{ width: size, height: size, objectFit: 'contain', filter: 'drop-shadow(0 10px 18px rgba(0,0,0,.35))' }}
    />
  );
}

function Character({ clip, palette, t, frame, fps, unit, enter }: {
  clip: CartoonClip;
  palette: Palette;
  t: number;
  frame: number;
  fps: number;
  unit: number;
  enter: number;
}) {
  const pose = clip.pose || 'idle';
  const expression = clip.expression || 'happy';
  const bob = Math.sin(t / 9) * (pose === 'run' ? 1.5 : 4);
  const breathe = 1 + Math.sin(t / 13) * 0.015;
  const jumpPhase = Math.sin((frame / Math.max(1, fps)) * Math.PI * 2);
  const hop = pose === 'jump' ? Math.abs(jumpPhase) * 26 : 0;
  const entrance = clamp(enter, 0, 1);
  // Squash on landing plus a constant sway keeps the body from reading as a frozen drawing.
  const squash = pose === 'jump' ? 1 + (1 - Math.abs(jumpPhase)) * 0.07 : 1 + Math.sin(t / 11) * 0.008;
  const sway = pose === 'run' ? Math.sin(t / 5) * 3 : Math.sin(t / 21) * 1.1;
  const blinkClock = (frame / Math.max(1, fps)) % 3.4;
  const blink = blinkClock > 3.22 ? clamp(Math.sin(((blinkClock - 3.22) / 0.18) * Math.PI), 0, 1) : 0;
  const waveArm = pose === 'wave' ? -115 + Math.sin(t / 4) * 26 : pose === 'celebrate' ? -140 + Math.sin(t / 6) * 10 : pose === 'point' ? -76 + Math.sin(t / 4) * 8 : pose === 'jump' ? -120 : 14 + Math.sin(t / 12) * 6;
  const leftArm = pose === 'celebrate' ? -140 - Math.sin(t / 6) * 8 : pose === 'run' ? -Math.sin(t / 5) * 55 : pose === 'point' ? 12 : 10 + Math.sin(t / 11 + 1) * 4;
  const rightArm = pose === 'run' ? Math.sin(t / 5) * 55 : waveArm;
  const legSwing = pose === 'run' ? Math.sin(t / 5) * 24 : pose === 'jump' ? -18 : pose === 'celebrate' ? -6 : 0;
  const bolt = clip.character === 'zap';
  // Continuous locomotion: even a held pose drifts, leans and steps inside its own column. Without
  // this a character clip that spans several seconds reads as one frozen drawing between cuts.
  const travel = pose === 'run' ? Math.sin(t / 12) * 16
    : pose === 'jump' ? Math.sin(t / 26) * 5
      : Math.sin(t / 34) * 6;
  const lean = pose === 'run' ? 4 : pose === 'celebrate' ? Math.sin(t / 18) * 2 : 0;

  return (
    <div style={{ position: 'relative', width: unit * 0.5, height: unit * 0.62, transform: `translate(${travel}px, ${hop - (1 - entrance) * 20}px) rotate(${sway + lean}deg) scale(${1 / squash}, ${squash})` }}>
      {clip.effect === 'impact' && (clip.subtext || clip.text)
        ? <ImpactBanner palette={palette} unit={unit} t={t} text={clip.subtext || clip.text!} />
        : null}
      {pose === 'celebrate' ? <CelebrationSparks palette={palette} unit={unit} t={t} /> : null}
      <svg viewBox="0 0 240 340" width="100%" height="100%" style={{ overflow: 'visible', filter: 'drop-shadow(0 12px 20px rgba(0,0,0,.35))' }}>
        <ellipse cx="120" cy="316" rx={58 - hop * 0.25} ry="12" fill="rgba(0,0,0,.22)" />
        <g transform={`translate(0 ${bob})`}>
          <g transform={`translate(120 250) scale(1 ${breathe}) translate(-120 -250)`}>
            {/* legs */}
            <g transform={`rotate(${legSwing} 94 244)`}>
              <rect x="82" y="236" width="24" height="58" rx="12" fill={palette.outfit} />
              <ellipse cx="91" cy="294" rx="21" ry="10" fill={palette.ink} />
            </g>
            <g transform={`rotate(${-legSwing} 146 244)`}>
              <rect x="134" y="236" width="24" height="58" rx="12" fill={palette.outfit} />
              <ellipse cx="151" cy="294" rx="21" ry="10" fill={palette.ink} />
            </g>
            {/* body */}
            <rect x="66" y="158" width="108" height="106" rx="44" fill={palette.outfit} />
            <ellipse cx="120" cy="222" rx="34" ry="30" fill="rgba(255,255,255,.18)" />
            {bolt ? (
              <path d="M126 174 L108 216 L124 216 L112 252 L146 204 L128 204 Z" fill={palette.accent} stroke={palette.ink} strokeWidth="3" strokeLinejoin="round" />
            ) : (
              <circle cx="120" cy="212" r="15" fill={palette.accent} opacity=".9" />
            )}
            {/* arms */}
            <g transform={`rotate(${leftArm} 72 184)`}>
              <rect x="42" y="174" width="34" height="18" rx="9" fill={palette.outfit} />
              <circle cx="40" cy="183" r="14" fill={palette.skin} stroke={palette.ink} strokeWidth="2.5" />
            </g>
            <g transform={`rotate(${rightArm} 168 184)`}>
              <rect x="164" y="174" width="34" height="18" rx="9" fill={palette.outfit} />
              <circle cx="200" cy="183" r="14" fill={palette.skin} stroke={palette.ink} strokeWidth="2.5" />
            </g>
            {/* head */}
            <circle cx="120" cy="105" r="64" fill={palette.skin} stroke={palette.ink} strokeWidth="3" />
            <path d="M60 96 Q66 36 120 34 Q176 36 180 98 Q162 70 120 70 Q80 70 60 100 Z" fill={palette.hair} />
            {clip.character === 'luna' ? (
              <>
                <path d="M58 92 Q38 152 64 184 Q74 142 76 108 Z" fill={palette.hair} />
                <path d="M182 92 Q202 152 176 184 Q166 142 164 108 Z" fill={palette.hair} />
                <circle cx="72" cy="72" r="10" fill={palette.accent} />
              </>
            ) : (
              <path d="M104 40 Q120 16 136 40 Q124 34 114 44 Z" fill={palette.hair} />
            )}
            <Face expression={expression} palette={palette} blink={blink} t={t} />
            <ellipse cx="72" cy="132" rx="10" ry="6" fill={palette.cheek} opacity=".55" />
            <ellipse cx="168" cy="132" rx="10" ry="6" fill={palette.cheek} opacity=".55" />
          </g>
        </g>
      </svg>
    </div>
  );
}

function Face({ expression, palette, blink, t }: { expression: string; palette: Palette; blink: number; t: number }) {
  const ink = palette.ink;
  const eyeRy = 10 * (1 - blink * 0.92);
  const brow = Math.sin(t / 12) * 2;
  if (expression === 'wink') {
    return (
      <g>
        <path d="M82 108 Q96 98 110 108" stroke={ink} strokeWidth="5" fill="none" strokeLinecap="round" />
        <circle cx="146" cy="106" r="9" fill={ink} />
        <circle cx="149" cy="103" r="3" fill="#fff" />
        <path d="M104 138 Q120 150 138 136" stroke={ink} strokeWidth="5" fill="none" strokeLinecap="round" />
      </g>
    );
  }
  if (expression === 'thinking') {
    return (
      <g>
        <path d="M82 104 Q96 98 110 104" stroke={ink} strokeWidth="4" fill="none" strokeLinecap="round" />
        <ellipse cx="148" cy="106" rx="8" ry={8 * (1 - blink * 0.92)} fill={ink} />
        <path d="M104 140 Q120 136 136 140" stroke={ink} strokeWidth="4" fill="none" strokeLinecap="round" />
        <path d="M140 84 Q150 76 160 84" stroke={ink} strokeWidth="4" fill="none" strokeLinecap="round" />
      </g>
    );
  }
  const big = expression === 'excited' || expression === 'surprised';
  const radius = big ? 13 : 10;
  return (
    <g>
      <ellipse cx={96} cy={106} rx={radius} ry={big ? radius * (1 - blink * 0.9) : eyeRy} fill={ink} />
      <ellipse cx={146} cy={106} rx={radius} ry={big ? radius * (1 - blink * 0.9) : eyeRy} fill={ink} />
      <circle cx={100} cy={101} r="3.5" fill="#fff" />
      <circle cx={150} cy={101} r="3.5" fill="#fff" />
      {expression === 'surprised' ? (
        <ellipse cx="121" cy="142" rx="9" ry="12" fill={ink} />
      ) : expression === 'excited' ? (
        <path d="M98 134 Q121 162 144 134 Q121 148 98 134 Z" fill={ink} />
      ) : (
        <path d="M100 136 Q121 152 142 136" stroke={ink} strokeWidth="5" fill="none" strokeLinecap="round" />
      )}
      <path d={`M80 ${88 - brow} Q96 ${80 - brow} 110 88`} stroke={ink} strokeWidth="4" fill="none" strokeLinecap="round" />
      <path d={`M134 ${88 - brow} Q148 ${80 - brow} 162 88`} stroke={ink} strokeWidth="4" fill="none" strokeLinecap="round" />
      {big ? <circle cx={122} cy={70} r="6" fill={palette.accent} opacity={0.85} /> : null}
    </g>
  );
}

/** Party sparks around a celebrating mascot, so the pose change is visible at a glance. */
function CelebrationSparks({ palette, unit, t }: { palette: Palette; unit: number; t: number }) {
  return (
    <>
      {Array.from({ length: 6 }).map((_, index) => {
        const angle = (index / 6) * Math.PI * 2 + t / 22;
        const radius = unit * (0.24 + Math.abs(wave(index, t)) * 0.06);
        const scale = 0.35 + Math.abs(Math.sin(t / 6 + index)) * 0.55;
        return (
          <div
            key={index}
            style={{
              position: 'absolute',
              left: `calc(50% + ${Math.cos(angle) * radius}px)`,
              top: `calc(42% + ${Math.sin(angle) * radius * 0.7}px)`,
              width: unit * 0.02,
              height: unit * 0.02,
              background: index % 2 ? palette.accent : palette.bubble,
              transform: `translate(-50%, -50%) scale(${scale}) rotate(${angle * 28}deg)`,
              borderRadius: 2,
              opacity: 0.85,
            }}
          />
        );
      })}
    </>
  );
}

function ComicProp({ palette, t, unit }: { palette: Palette; t: number; unit: number }) {
  const bounce = Math.abs(Math.sin(t / 8)) * 18;
  const rotate = Math.sin(t / 14) * 10;
  const squash = 1 + Math.sin(t / 8) * 0.05;
  return (
    <div style={{ position: 'relative', width: unit * 0.36, height: unit * 0.36, transform: `translateY(${-bounce}px) rotate(${rotate}deg) scale(${squash}, ${2 - squash})` }}>
      <ComicBurst effect="burst" palette={palette} t={t} size={unit * 0.4} />
      <svg viewBox="0 0 200 200" width="100%" height="100%" style={{ position: 'relative', filter: 'drop-shadow(0 10px 16px rgba(0,0,0,.3))' }}>
        <polygon points={starPoints(100, 100, 74, 34, 5)} fill={palette.accent} stroke={palette.ink} strokeWidth="5" strokeLinejoin="round" />
        <circle cx="84" cy="94" r="7" fill={palette.ink} />
        <circle cx="118" cy="94" r="7" fill={palette.ink} />
        <path d="M82 116 Q101 132 120 116" stroke={palette.ink} strokeWidth="5" fill="none" strokeLinecap="round" />
      </svg>
    </div>
  );
}

function starPoints(cx: number, cy: number, outer: number, inner: number, points: number): string {
  return Array.from({ length: points * 2 }, (_, index) => {
    const radius = index % 2 === 0 ? outer : inner;
    const angle = (Math.PI * index) / points - Math.PI / 2;
    return `${(cx + Math.cos(angle) * radius).toFixed(2)},${(cy + Math.sin(angle) * radius).toFixed(2)}`;
  }).join(' ');
}

function ComicBurst({ effect, palette, t, size }: { effect: CartoonEffect; palette: Palette; t: number; size: number }) {
  if (effect === 'none') return null;
  if (effect === 'comic-lines') {
    return (
      <svg viewBox="0 0 400 400" width={size * 1.7} height={size * 1.7} style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%,-50%)', overflow: 'visible' }}>
        {Array.from({ length: 16 }).map((_, index) => {
          const angle = (index / 16) * Math.PI * 2 + wave(index, t) * 0.04;
          const inner = 88 + Math.sin(t / 7 + index) * 6;
          const outer = 168 + Math.sin(t / 9 + index * 2) * 16;
          const x1 = 200 + Math.cos(angle) * inner;
          const y1 = 200 + Math.sin(angle) * inner;
          const x2 = 200 + Math.cos(angle) * outer;
          const y2 = 200 + Math.sin(angle) * outer;
          return <line key={index} x1={x1} y1={y1} x2={x2} y2={y2} stroke={index % 2 ? palette.ink : palette.accent} strokeWidth={index % 2 ? 5 : 3} strokeLinecap="round" opacity={0.5 + Math.abs(wave(index, t)) * 0.4} />;
        })}
      </svg>
    );
  }
  if (effect === 'sparkle') {
    return (
      <div style={{ position: 'absolute', inset: 0 }}>
        {Array.from({ length: 7 }).map((_, index) => {
          const angle = (index / 7) * Math.PI * 2 + 0.4;
          const radius = size * (0.55 + Math.abs(wave(index + 4, t)) * 0.18);
          const scale = 0.35 + Math.abs(Math.sin(t / 6 + index * 1.3)) * 0.55;
          return (
            <svg key={index} viewBox="0 0 100 100" width={size * 0.16} height={size * 0.16} style={{ position: 'absolute', left: `calc(50% + ${Math.cos(angle) * radius}px)`, top: `calc(50% + ${Math.sin(angle) * radius}px)`, transform: `translate(-50%,-50%) scale(${scale})`, opacity: 0.85 }}>
              <polygon points={starPoints(50, 50, 46, 18, 4)} fill={index % 2 ? palette.accent : palette.bubble} stroke={palette.ink} strokeWidth="4" />
            </svg>
          );
        })}
      </div>
    );
  }
  const grow = interpolate(t, [0, 12], [0.5, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <div
      style={{
        position: 'absolute',
        left: '50%',
        top: '50%',
        width: size * 1.4,
        height: size * 1.4,
        transform: `translate(-50%,-50%) scale(${grow}) rotate(${effect === 'burst' ? t * 0.6 : 0}deg)`,
        clipPath: 'polygon(50% 0%, 60% 26%, 82% 8%, 78% 34%, 100% 50%, 76% 62%, 90% 92%, 62% 76%, 50% 100%, 38% 76%, 10% 92%, 24% 62%, 0% 50%, 22% 34%, 18% 8%, 40% 26%)',
        background: `radial-gradient(circle, ${palette.accent} 0%, ${palette.accent} 58%, rgba(0,0,0,0) 74%)`,
        opacity: effect === 'impact' ? 0.55 : 0.9,
      }}
    />
  );
}

function ImpactBanner({ palette, unit, t, text }: { palette: Palette; unit: number; t: number; text: string }) {
  const pop = interpolate(t, [0, 10], [0.4, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <div style={{ position: 'absolute', left: '50%', top: '44%', transform: `translate(-50%,-50%) rotate(-9deg) scale(${pop})`, zIndex: 4, background: palette.accent, color: palette.ink, border: `6px solid ${palette.ink}`, padding: `${unit * 0.01}px ${unit * 0.026}px`, fontSize: unit * 0.058, fontWeight: 900, textTransform: 'uppercase', letterSpacing: 1, whiteSpace: 'nowrap' }}>
      {text}
    </div>
  );
}

function SpeechBubble({ text, subtext, palette, unit, progress, style }: {
  text: string;
  subtext?: string;
  palette: Palette;
  unit: number;
  progress: number;
  style?: CSSProperties;
}) {
  const pop = clamp(progress, 0, 1);
  const visible = Math.max(0, Math.ceil(text.length * pop));
  return (
    <div
      style={{
        ...style,
        maxWidth: unit * 0.42,
        background: palette.bubble,
        color: palette.ink,
        border: `4px solid ${palette.ink}`,
        borderRadius: unit * 0.025,
        padding: `${unit * 0.014}px ${unit * 0.02}px`,
        boxShadow: `${unit * 0.008}px ${unit * 0.008}px 0 ${palette.ink}`,
        opacity: pop,
        // Overshoot slightly on land so the bubble pops instead of fading in like a box.
        transform: `${style?.transform || ''} scale(${0.5 + 0.5 * clamp(pop * 1.35, 0, 1) + Math.sin(clamp(pop, 0, 1) * Math.PI) * 0.09}) rotate(${Math.sin(progress * 3.4) * 1.4}deg)`,
      }}
    >
      <div style={{ fontSize: unit * 0.032, fontWeight: 800, lineHeight: 1.15, textAlign: 'center' }}>{text.slice(0, visible)}</div>
      {subtext ? <div style={{ fontSize: unit * 0.018, fontWeight: 900, letterSpacing: 1.5, textTransform: 'uppercase', textAlign: 'center', color: palette.ink, opacity: 0.6, marginTop: unit * 0.008 }}>{subtext}</div> : null}
      <div style={{ position: 'absolute', left: '50%', bottom: -unit * 0.025, width: 0, height: 0, transform: 'translateX(-50%)', borderLeft: `${unit * 0.018}px solid transparent`, borderRight: `${unit * 0.018}px solid transparent`, borderTop: `${unit * 0.025}px solid ${palette.ink}` }} />
    </div>
  );
}
