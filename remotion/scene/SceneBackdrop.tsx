import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import type { SceneMotif, SceneSpec } from '../../types/timeline';

/**
 * Topic-aware animated backdrop.
 *
 * Replaces the old one-size indigo gradient: the brief picks a palette and a drawing motif
 * (`lib/scene.ts`), and this component keeps that scene moving for the whole duration — a slow Ken
 * Burns push, three glow orbs drifting at different parallax speeds, a moving motif layer and a
 * light sweep. Everything is derived from `useCurrentFrame()`, so the preview and the MP4 render are
 * identical and no media file is needed.
 */
export const FALLBACK_SCENE: SceneSpec = {
  motif: 'default',
  bg: ['#141024', '#06050d'],
  glow: ['#8b5cf6', '#22d3ee'],
  accent: '#c4b5fd',
  seed: 0.37,
};

export function SceneBackdrop({ scene }: { scene?: SceneSpec }) {
  const frame = useCurrentFrame();
  const { durationInFrames, fps } = useVideoConfig();
  const spec = scene || FALLBACK_SCENE;
  const total = Math.max(1, durationInFrames);
  const progress = Math.min(1, frame / total);
  const seed = spec.seed;
  const phase = seed * Math.PI * 2;

  // Beat pulse: every ~2.6s the backdrop takes a soft breath (halo flash + tiny push). Two options,
  // two topics and two durations never share the same accent rhythm, so the background stops reading
  // as one dark, unchanging plate behind the copy.
  const beatDuration = Math.max(1, Math.round(fps * 2.6));
  const beatPhase = (frame % beatDuration) / beatDuration;
  const beatFlash = Math.pow(1 - beatPhase, 3);
  // Two looping light sweeps crossing the frame in opposite directions, instead of a single pass.
  const sweepA = ((frame / (fps * 6.5)) % 1 + 1) % 1;
  const sweepB = ((frame / (fps * 9.5) + 0.5) % 1 + 1) % 1;

  // Ken Burns push + a slow two-axis sway: the frame is never a frozen still, even on a 40s take.
  const push = 1.06 + progress * 0.1 + beatFlash * 0.012;
  const sway = Math.sin(frame / 210 + phase) * 1.9;
  const rise = Math.cos(frame / 260 + phase * 1.4) * 1.5;

  const orbs = [
    { x: 24 + seed * 14, y: 20, size: 120, colour: spec.glow[0], speed: 1, opacity: 0.46 },
    { x: 76 - seed * 12, y: 40, size: 100, colour: spec.glow[1], speed: 0.72, opacity: 0.38 },
    { x: 46 + seed * 10, y: 78, size: 140, colour: spec.glow[0], speed: 1.35, opacity: 0.3 },
    { x: 58 - seed * 8, y: 58, size: 72, colour: spec.accent, speed: 1.7, opacity: 0.26 },
  ];

  return (
    <AbsoluteFill style={{ backgroundColor: spec.bg[1], overflow: 'hidden' }}>
      <AbsoluteFill style={{ background: `linear-gradient(168deg, ${spec.bg[0]} 0%, ${spec.bg[1]} 64%, #040309 100%)` }} />
      {/* A second, colour-blocked wash so the field is never one flat dark gradient. */}
      <AbsoluteFill
        style={{
          background: `linear-gradient(118deg, ${spec.glow[0]}22 0%, transparent 48%, ${spec.glow[1]}1c 100%)`,
          opacity: 0.9,
        }}
      />
      {orbs.map((orb, index) => {
        const drift = Math.sin(frame / (150 * orb.speed) + phase + index) * 4.5;
        const lift = Math.cos(frame / (190 * orb.speed) + phase + index) * 3.4;
        return (
          <div
            key={`orb-${index}`}
            style={{
              position: 'absolute',
              left: `${orb.x}%`,
              top: `${orb.y}%`,
              width: `${orb.size}%`,
              aspectRatio: '1 / 1',
              borderRadius: '50%',
              transform: `translate(-50%, -50%) translate(${drift}%, ${lift}%)`,
              background: `radial-gradient(circle at 50% 50%, ${orb.colour} 0%, transparent 68%)`,
              opacity: orb.opacity,
            }}
          />
        );
      })}
      <AbsoluteFill style={{ transform: `scale(${push}) translate(${sway}%, ${rise}%)` }}>
        <Motif motif={spec.motif} accent={spec.accent} frame={frame} total={total} seed={seed} />
      </AbsoluteFill>
      {/* Fine particles rising through the frame: constant parallax motion at every moment. */}
      {Array.from({ length: 18 }).map((_, index) => {
        const speed = 0.22 + ((index * 37) % 9) * 0.05;
        const top = 100 - ((frame * speed + index * 53) % 120);
        const left = 2 + ((seed * 1000 + index * 97) % 96);
        const size = 2 + ((index * 13) % 4);
        return (
          <div
            key={`mote-${index}`}
            style={{
              position: 'absolute',
              left: `${left}%`,
              top: `${top}%`,
              width: size,
              height: size,
              borderRadius: '50%',
              background: index % 3 ? spec.accent : spec.glow[0],
              opacity: 0.16 + beatFlash * 0.14,
            }}
          />
        );
      })}
      {/* Beat halo: a soft accent bloom that lands with the pulse instead of a static glow. */}
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at ${46 + seed * 10}% ${34 + seed * 8}%, ${spec.accent} 0%, transparent 56%)`,
          opacity: 0.05 + beatFlash * 0.1,
          mixBlendMode: 'screen',
        }}
      />
      {/* Two light sweeps looping in opposite directions, so the light is never parked. */}
      <AbsoluteFill
        style={{
          background: `linear-gradient(104deg, transparent 38%, ${spec.accent} 50%, transparent 62%)`,
          opacity: 0.12 + beatFlash * 0.05,
          transform: `translateX(${-60 + sweepA * 120}%)`,
          mixBlendMode: 'screen',
        }}
      />
      <AbsoluteFill
        style={{
          background: `linear-gradient(76deg, transparent 40%, ${spec.glow[1]} 50%, transparent 60%)`,
          opacity: 0.09,
          transform: `translateX(${60 - sweepB * 120}%)`,
          mixBlendMode: 'screen',
        }}
      />
      <AbsoluteFill style={{ background: 'linear-gradient(to bottom, rgba(0,0,0,.38) 0%, transparent 28%)' }} />
      <AbsoluteFill
        style={{
          backgroundImage: 'repeating-linear-gradient(0deg, rgba(255,255,255,.05) 0 1px, transparent 1px 3px)',
          opacity: 0.18,
          mixBlendMode: 'overlay',
        }}
      />
    </AbsoluteFill>
  );
}

type MotifProps = { motif: SceneMotif; accent: string; frame: number; total: number; seed: number };

function Motif({ motif, accent, frame, total, seed }: MotifProps) {
  switch (motif) {
    case 'tech':
      return <TechMotif accent={accent} frame={frame} seed={seed} />;
    case 'money':
      return <MoneyMotif accent={accent} frame={frame} total={total} />;
    case 'health':
    case 'fitness':
      return <PulseMotif accent={accent} frame={frame} seed={seed} speed={motif === 'fitness'} />;
    case 'food':
      return <WaveMotif accent={accent} frame={frame} />;
    case 'travel':
      return <HorizonMotif accent={accent} frame={frame} seed={seed} />;
    case 'education':
      return <RuledMotif accent={accent} frame={frame} seed={seed} />;
    case 'creative':
      return <DotMotif accent={accent} frame={frame} seed={seed} />;
    case 'business':
      return <AscentMotif accent={accent} frame={frame} />;
    default:
      return <BlobMotif accent={accent} frame={frame} seed={seed} />;
  }
}

/** Faint grid + connected nodes: reads "digital" without any image asset. */
function TechMotif({ accent, frame, seed }: { accent: string; frame: number; seed: number }) {
  const nodes = Array.from({ length: 8 }, (_, index) => {
    const column = index % 4;
    const row = Math.floor(index / 4);
    const x = 150 + column * 250 + ((seed * 1000 + index * 137) % 90) - 45;
    const y = 420 + row * 780 + ((seed * 700 + index * 211) % 160);
    return { x, y, radius: 6 + ((index + Math.floor(seed * 10)) % 4) * 2 };
  });
  return (
    <>
      <AbsoluteFill
        style={{
          backgroundImage: `repeating-linear-gradient(0deg, ${accent}1f 0 1px, transparent 1px 150px), repeating-linear-gradient(90deg, ${accent}14 0 1px, transparent 1px 118px)`,
          opacity: 0.75,
        }}
      />
      <svg viewBox="0 0 1080 1920" preserveAspectRatio="xMidYMid slice" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
        <polyline
          points={nodes.map((node) => `${node.x},${node.y}`).join(' ')}
          fill="none"
          stroke={accent}
          strokeWidth={2}
          strokeOpacity={0.4}
          strokeDasharray="12 16"
          strokeDashoffset={-frame * 1.4}
        />
        {nodes.map((node, index) => (
          <circle
            key={`node-${index}`}
            cx={node.x}
            cy={node.y}
            r={node.radius + Math.sin(frame / 32 + index) * 1.6}
            fill={accent}
            fillOpacity={0.5}
          />
        ))}
      </svg>
    </>
  );
}

/** Rising bars + an ascending line, drawn from the topic instead of a decorative gradient. */
function MoneyMotif({ accent, frame, total }: { accent: string; frame: number; total: number }) {
  const heights = [16, 24, 20, 34, 44, 56];
  const grow = Math.min(1, frame / Math.max(1, total * 0.45));
  return (
    <>
      <AbsoluteFill
        style={{
          backgroundImage: `repeating-linear-gradient(0deg, ${accent}12 0 1px, transparent 1px 240px)`,
        }}
      />
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: '12%', height: '58%', display: 'flex', alignItems: 'flex-end', justifyContent: 'center', gap: '3.2%', padding: '0 8%' }}>
        {heights.map((height, index) => (
          <div
            key={`bar-${index}`}
            style={{
              flex: 1,
              height: `${height * grow * (1 + Math.sin(frame / 120 + index) * 0.03)}%`,
              borderRadius: '14px 14px 4px 4px',
              background: `linear-gradient(to top, ${accent}22 0%, ${accent}aa 100%)`,
              boxShadow: `0 0 40px ${accent}33`,
            }}
          />
        ))}
      </div>
      <svg viewBox="0 0 1080 1920" preserveAspectRatio="xMidYMid slice" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
        <polyline
          points="140,1400 300,1250 460,1180 620,980 800,860 990,620"
          fill="none"
          stroke={accent}
          strokeWidth={5}
          strokeOpacity={0.55}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray="1400"
          strokeDashoffset={1400 - 1400 * Math.min(1, frame / Math.max(1, total * 0.6))}
        />
        <circle cx={990} cy={620} r={12 + Math.sin(frame / 26) * 3} fill={accent} fillOpacity={0.8} />
      </svg>
    </>
  );
}

/** Concentric pulse rings + a marching heartbeat line (health / fitness). */
function PulseMotif({ accent, frame, seed, speed }: { accent: string; frame: number; seed: number; speed: boolean }) {
  const rings = [0, 1, 2, 3];
  return (
    <>
      {rings.map((ring) => {
        const pulse = (Math.sin(frame / (52 + ring * 14) + ring) + 1) / 2;
        const size = 26 + ring * 18 + pulse * 4;
        return (
          <div
            key={`ring-${ring}`}
            style={{
              position: 'absolute',
              left: `${50 + (seed - 0.5) * 10}%`,
              top: '44%',
              width: `${size}%`,
              aspectRatio: '1 / 1',
              transform: 'translate(-50%, -50%)',
              borderRadius: '50%',
              border: `2px solid ${accent}`,
              opacity: 0.3 - ring * 0.05,
            }}
          />
        );
      })}
      {speed ? (
        <AbsoluteFill
          style={{
            backgroundImage: `repeating-linear-gradient(118deg, ${accent}16 0 2px, transparent 2px 120px)`,
            opacity: 0.9,
          }}
        />
      ) : null}
      <svg viewBox="0 0 1080 260" preserveAspectRatio="none" style={{ position: 'absolute', left: 0, right: 0, top: '58%', width: '100%', height: '14%' }}>
        <g transform={`translate(${-((frame * 2.4) % 360)}, 0)`}>
          {[0, 360, 720, 1080].map((offset) => (
            <path
              key={`beat-${offset}`}
              d={`M${offset},150 L${offset + 60},150 L${offset + 80},120 L${offset + 100},180 L${offset + 120},150 L${offset + 180},150 L${offset + 200},104 L${offset + 220},182 L${offset + 240},150 L${offset + 360},150`}
              fill="none"
              stroke={accent}
              strokeWidth={4}
              strokeOpacity={0.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
        </g>
      </svg>
    </>
  );
}

/** Soft layered waves: organic, warm, never a hard geometric template. */
function WaveMotif({ accent, frame }: { accent: string; frame: number }) {
  return (
    <svg viewBox="0 0 1080 1920" preserveAspectRatio="xMidYMid slice" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
      {[0, 1, 2, 3].map((band) => {
        const offset = Math.sin(frame / (140 + band * 30) + band) * 60;
        const y = 620 + band * 260 + offset;
        return (
          <path
            key={`wave-${band}`}
            d={`M-120,${y} C 220,${y - 140} 420,${y + 120} 700,${y - 30} S 1080,${y + 90} 1220,${y - 60} L1220,1920 L-120,1920 Z`}
            fill={accent}
            fillOpacity={0.07 + band * 0.02}
          />
        );
      })}
    </svg>
  );
}

/** Sun glow above layered horizon curves (travel). */
function HorizonMotif({ accent, frame, seed }: { accent: string; frame: number; seed: number }) {
  const sunX = 62 + Math.sin(frame / 400) * 3;
  const sunY = 30 + (seed - 0.5) * 6;
  return (
    <>
      <div
        style={{
          position: 'absolute',
          left: `${sunX}%`,
          top: `${sunY}%`,
          width: '42%',
          aspectRatio: '1 / 1',
          transform: `translate(-50%, -50%) scale(${1 + Math.sin(frame / 220) * 0.03})`,
          borderRadius: '50%',
          background: `radial-gradient(circle at 50% 50%, ${accent} 0%, ${accent}44 34%, transparent 66%)`,
          opacity: 0.7,
        }}
      />
      <svg viewBox="0 0 1080 1920" preserveAspectRatio="xMidYMid slice" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
        {[0, 1, 2].map((layer) => {
          const y = 1180 + layer * 150 + Math.sin(frame / (210 + layer * 40) + layer) * 22;
          return (
            <path
              key={`horizon-${layer}`}
              d={`M-120,${y} C 240,${y - 90} 520,${y + 70} 760,${y - 20} S 1080,${y + 80} 1220,${y - 40} L1220,1920 L-120,1920 Z`}
              fill={accent}
              fillOpacity={0.16 - layer * 0.04}
            />
          );
        })}
      </svg>
    </>
  );
}

/** Ruled "notebook" lines with a highlight that walks along one rule (education). */
function RuledMotif({ accent, frame, seed }: { accent: string; frame: number; seed: number }) {
  const sweep = ((frame * 1.6) % 1400) - 200;
  return (
    <>
      <AbsoluteFill
        style={{
          backgroundImage: `repeating-linear-gradient(0deg, ${accent}1c 0 2px, transparent 2px 154px)`,
          opacity: 0.85,
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: `${sweep}px`,
          top: `${44 + seed * 6}%`,
          width: '34%',
          height: '9%',
          borderRadius: '999px',
          background: `linear-gradient(90deg, transparent, ${accent}55, transparent)`,
        }}
      />
    </>
  );
}

/** Halftone dot field + slowly turning outlined rings (creative). */
function DotMotif({ accent, frame, seed }: { accent: string; frame: number; seed: number }) {
  const turn = frame / 900;
  return (
    <>
      <AbsoluteFill
        style={{
          backgroundImage: `radial-gradient(${accent}55 1.6px, transparent 1.8px)`,
          backgroundSize: '54px 54px',
          opacity: 0.5,
        }}
      />
      {[0, 1].map((ring) => (
        <div
          key={`ring-${ring}`}
          style={{
            position: 'absolute',
            left: `${34 + ring * 30 + seed * 6}%`,
            top: `${38 + ring * 22}%`,
            width: `${44 - ring * 14}%`,
            aspectRatio: '1 / 1',
            transform: `translate(-50%, -50%) rotate(${turn * (ring ? -1 : 1) * 360}deg)`,
            borderRadius: '50%',
            border: `2px dashed ${accent}`,
            opacity: 0.22,
            borderTopColor: `${accent}`,
          }}
        />
      ))}
    </>
  );
}

/** Diagonal bands + an ascending arrow (business / productivity). */
function AscentMotif({ accent, frame }: { accent: string; frame: number }) {
  return (
    <>
      <AbsoluteFill
        style={{
          backgroundImage: `repeating-linear-gradient(112deg, ${accent}12 0 2px, transparent 2px 96px)`,
        }}
      />
      <svg viewBox="0 0 1080 1920" preserveAspectRatio="xMidYMid slice" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
        <path
          d="M120,1500 L360,1280 L560,1360 L800,940 L980,780"
          fill="none"
          stroke={accent}
          strokeWidth={6}
          strokeOpacity={0.5}
          strokeLinecap="round"
          strokeDasharray="18 12"
          strokeDashoffset={-frame * 1.1}
        />
        <path d="M900,760 L990,770 L970,860" fill="none" stroke={accent} strokeWidth={6} strokeOpacity={0.6} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </>
  );
}

/**
 * Default: three drifting organic blobs, a halftone field and a slow diagonal light band.
 *
 * This is the motif an unmatched brief gets, and the old two faint blobs read as a plain gradient on
 * a phone screen. The shapes are larger, brighter and move at three different speeds, so an unknown
 * topic still opens on a layered, moving frame instead of a flat colour field.
 */
function BlobMotif({ accent, frame, seed }: { accent: string; frame: number; seed: number }) {
  const blobs = [
    { x: 26 + seed * 12, y: 30, size: 108, speed: 1, opacity: 0.5 },
    { x: 78, y: 58, size: 88, speed: 0.68, opacity: 0.42 },
    { x: 44 + seed * 8, y: 82, size: 72, speed: 1.4, opacity: 0.3 },
  ];
  const band = ((frame * 0.6) % 220) - 60;
  return (
    <>
      <AbsoluteFill
        style={{
          backgroundImage: `radial-gradient(${accent}55 1.8px, transparent 2px)`,
          backgroundSize: '58px 58px',
          opacity: 0.42,
        }}
      />
      {blobs.map((blob, index) => (
        <div
          key={`blob-${index}`}
          style={{
            position: 'absolute',
            left: `${blob.x + Math.sin(frame / (240 * blob.speed) + index) * 4}%`,
            top: `${blob.y + Math.cos(frame / (280 * blob.speed) + index) * 3}%`,
            width: `${blob.size}%`,
            aspectRatio: '1 / 1',
            transform: `translate(-50%, -50%) rotate(${Math.sin(frame / (420 * blob.speed) + index) * 12}deg)`,
            borderRadius: '46% 54% 58% 42% / 52% 44% 56% 48%',
            background: `radial-gradient(circle at 40% 35%, ${accent}66 0%, ${accent}22 46%, transparent 72%)`,
            opacity: blob.opacity,
          }}
        />
      ))}
      {[0, 1].map((ring) => (
        <div
          key={`blob-ring-${ring}`}
          style={{
            position: 'absolute',
            left: `${52 + ring * 16 + seed * 6}%`,
            top: `${46 + ring * 18}%`,
            width: `${58 - ring * 18}%`,
            aspectRatio: '1 / 1',
            transform: `translate(-50%, -50%) rotate(${(frame / (900 - ring * 260)) * 360}deg)`,
            borderRadius: '50%',
            border: `2px dashed ${accent}`,
            opacity: 0.2,
          }}
        />
      ))}
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: `${band}%`,
          width: '140%',
          height: '26%',
          marginLeft: '-20%',
          transform: 'rotate(-14deg)',
          background: `linear-gradient(90deg, transparent 0%, ${accent}12 34%, ${accent}22 50%, ${accent}12 66%, transparent 100%)`,
        }}
      />
    </>
  );
}
