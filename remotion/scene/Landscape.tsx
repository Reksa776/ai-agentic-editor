import React, { createContext, useContext } from 'react';

/** Per-instance prefix for SVG ids: two scenes on one page must not share `#skyGrad`. */
const UidContext = createContext('ls');
import type { SceneMood, SceneSetting, SceneSubject, SceneWeather } from '../../types/timeline';

/**
 * Painted environment for the `scene` motion-graphic preset.
 *
 * The raw asset library only ships a few abstract gradient plates, so a story brief (a castle under a
 * red sky, a foggy forest, a city at night) used to get the same colour wash as an explainer about
 * money. This draws the place itself as layered SVG silhouettes — sky, far range, the setting, the
 * ground, an optional subject and the weather — with parallax and a slow camera push. Everything is
 * seeded and deterministic so the Player preview and the MP4 render match frame for frame.
 */

type Props = {
  setting: SceneSetting;
  mood: SceneMood;
  weather: SceneWeather;
  subject: SceneSubject;
  /** Optional accent (windows, embers, eyes). */
  accent?: string;
  /** Frames since the clip started and the clip length (for the camera push). */
  frame: number;
  duration: number;
  /** Extra camera from the clip's own keyframes: pan in % of width, zoom multiplier. */
  panX: number;
  zoom: number;
  opacity: number;
  seed: string;
};

const W = 1080;
const H = 1920;

type Palette = { sky: [string, string, string]; far: string; mid: string; near: string; light: string; glow: string; disc?: 'sun' | 'moon' };

const PALETTES: Record<SceneMood, Palette> = {
  dawn: { sky: ['#283a6b', '#c86b5a', '#f3c98b'], far: '#5a5878', mid: '#3a3556', near: '#1c1a2e', light: '#ffd9a0', glow: '#ffb27a', disc: 'sun' },
  day: { sky: ['#3d7cc9', '#8fc0ee', '#e3f1ff'], far: '#7d9bb8', mid: '#4b6a6a', near: '#22342f', light: '#fff7d6', glow: '#ffffff', disc: 'sun' },
  sunset: { sky: ['#2a1846', '#b8461b', '#f6b13d'], far: '#6b3a55', mid: '#3d1f36', near: '#170b17', light: '#ffcf7a', glow: '#ff8a3d', disc: 'sun' },
  golden: { sky: ['#5a3a1c', '#d98b2b', '#fbe2a0'], far: '#9a6a3c', mid: '#5c3d21', near: '#2a1a0d', light: '#fff0c2', glow: '#ffc35a', disc: 'sun' },
  night: { sky: ['#01040f', '#0b1a40', '#1b3478'], far: '#14224a', mid: '#0b1430', near: '#03060f', light: '#cfe0ff', glow: '#7aa2ff', disc: 'moon' },
  storm: { sky: ['#07090f', '#1b2230', '#3e4757'], far: '#252c3a', mid: '#151a24', near: '#05070b', light: '#dbe6ff', glow: '#9fb3d9' },
  blood: { sky: ['#0e0207', '#4f0c12', '#b2201d'], far: '#3a0b10', mid: '#21060a', near: '#090103', light: '#ffb199', glow: '#ff3b1f', disc: 'moon' },
  mist: { sky: ['#1d2633', '#5d6b7c', '#c3ccd6'], far: '#7d8896', mid: '#4f5a68', near: '#252c35', light: '#f1f5f9', glow: '#e2e8f0' },
};

/** Blend two hex colours (0 = a, 1 = b). */
function mix(a: string, b: string, amount: number): string {
  const parse = (hex: string) => [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
  const [x, y] = [parse(a), parse(b)];
  return `#${x.map((value, index) => Math.round(value + (y[index] - value) * amount).toString(16).padStart(2, '0')).join('')}`;
}

/** mulberry32: tiny seeded PRNG so every element is stable across renders. */
function rng(seedText: string) {
  let a = 2166136261;
  for (const char of seedText) a = Math.imul(a ^ char.charCodeAt(0), 16777619);
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Jagged ridge from left to right, closed to the bottom of the frame. */
function ridge(rand: () => number, baseY: number, amplitude: number, steps: number, sharp = true): string {
  const points: string[] = [`M -80 ${H}`, `L -80 ${baseY}`];
  for (let index = 0; index <= steps; index += 1) {
    const x = -80 + (index / steps) * (W + 160);
    const y = baseY - (sharp ? (index % 2 ? 1 : 0.35) : 0.6) * amplitude * (0.45 + rand() * 0.75);
    points.push(`L ${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  points.push(`L ${W + 80} ${H}`, 'Z');
  return points.join(' ');
}

function rollingHills(rand: () => number, baseY: number, amplitude: number): string {
  let path = `M -80 ${H} L -80 ${baseY}`;
  const steps = 4;
  for (let index = 0; index < steps; index += 1) {
    const x0 = -80 + (index / steps) * (W + 160);
    const x1 = -80 + ((index + 1) / steps) * (W + 160);
    const peak = baseY - amplitude * (0.4 + rand() * 0.6);
    path += ` Q ${((x0 + x1) / 2).toFixed(1)} ${peak.toFixed(1)} ${x1.toFixed(1)} ${baseY + (rand() - 0.5) * 30}`;
  }
  return `${path} L ${W + 80} ${H} Z`;
}

function Castle({ x, ground, scale, color, light }: { x: number; ground: number; scale: number; color: string; light: string }) {
  const s = scale;
  const tower = (tx: number, w: number, h: number, roof: boolean) => (
    <g key={`${tx}-${h}`}>
      <rect x={tx} y={ground - h} width={w} height={h} fill={color} />
      {roof
        ? <polygon points={`${tx - w * 0.15},${ground - h} ${tx + w / 2},${ground - h - w * 1.1} ${tx + w * 1.15},${ground - h}`} fill={color} />
        : Array.from({ length: 4 }, (_, index) => <rect key={index} x={tx + index * (w / 4)} y={ground - h - w * 0.18} width={w / 7} height={w * 0.18} fill={color} />)}
      <rect x={tx + w * 0.4} y={ground - h * 0.7} width={w * 0.2} height={w * 0.3} rx={w * 0.1} fill={light} opacity={0.55} />
    </g>
  );
  return (
    <g transform={`translate(${x} ${ground}) scale(${s}) translate(${-x} ${-ground})`}>
      <rect x={x - 260} y={ground - 170} width={520} height={170} fill={color} />
      {Array.from({ length: 13 }, (_, index) => <rect key={index} x={x - 260 + index * 40} y={ground - 196} width={22} height={28} fill={color} />)}
      {tower(x - 300, 90, 330, true)}
      {tower(x + 210, 90, 300, false)}
      {tower(x - 70, 140, 520, true)}
      {tower(x - 160, 70, 260, false)}
      {tower(x + 110, 70, 380, true)}
      <path d={`M ${x - 40} ${ground} L ${x - 40} ${ground - 90} Q ${x} ${ground - 140} ${x + 40} ${ground - 90} L ${x + 40} ${ground} Z`} fill="#000" opacity={0.5} />
    </g>
  );
}

function Ruins({ ground, color, rand }: { ground: number; color: string; rand: () => number }) {
  return (
    <g>
      {Array.from({ length: 6 }, (_, index) => {
        const x = 80 + index * 170 + rand() * 40;
        const h = 160 + rand() * 360;
        return (
          <g key={index}>
            <rect x={x} y={ground - h} width={60} height={h} fill={color} />
            <polygon points={`${x - 6},${ground - h} ${x + 66},${ground - h} ${x + 40 + rand() * 20},${ground - h - 40 - rand() * 50}`} fill={color} />
          </g>
        );
      })}
      <rect x={60} y={ground - 40} width={W - 120} height={40} fill={color} />
    </g>
  );
}

function Forest({ ground, color, rand, count, scale }: { ground: number; color: string; rand: () => number; count: number; scale: number }) {
  return (
    <g>
      {Array.from({ length: count }, (_, index) => {
        const x = -40 + (index / (count - 1)) * (W + 80) + (rand() - 0.5) * 60;
        const h = (260 + rand() * 260) * scale;
        const w = h * 0.38;
        return (
          <g key={index}>
            <polygon points={`${x},${ground - h} ${x - w / 2},${ground - h * 0.35} ${x + w / 2},${ground - h * 0.35}`} fill={color} />
            <polygon points={`${x},${ground - h * 0.75} ${x - w * 0.62},${ground - h * 0.05} ${x + w * 0.62},${ground - h * 0.05}`} fill={color} />
            <rect x={x - w * 0.05} y={ground - h * 0.08} width={w * 0.1} height={h * 0.1} fill={color} />
          </g>
        );
      })}
    </g>
  );
}

function City({ ground, color, light, rand, frame }: { ground: number; color: string; light: string; rand: () => number; frame: number }) {
  let x = -40;
  const buildings: React.ReactNode[] = [];
  let index = 0;
  while (x < W + 40) {
    const w = 90 + rand() * 120;
    const h = 260 + rand() * 620;
    const windows: React.ReactNode[] = [];
    for (let row = 0; row < Math.floor(h / 60) - 1; row += 1) {
      for (let col = 0; col < Math.floor(w / 36) - 1; col += 1) {
        const on = rand() > 0.55;
        const flicker = rand() > 0.93 ? 0.4 + 0.6 * Math.abs(Math.sin(frame / 9 + col)) : 1;
        if (on) windows.push(<rect key={`${row}-${col}`} x={x + 18 + col * 36} y={ground - h + 30 + row * 60} width={14} height={22} fill={light} opacity={0.6 * flicker} />);
      }
    }
    buildings.push(<g key={index}><rect x={x} y={ground - h} width={w} height={h} fill={color} />{windows}</g>);
    x += w + 8;
    index += 1;
  }
  return <g>{buildings}</g>;
}

function Village({ ground, color, light, rand }: { ground: number; color: string; light: string; rand: () => number }) {
  return (
    <g>
      {Array.from({ length: 7 }, (_, index) => {
        const x = 20 + index * 150 + rand() * 30;
        const w = 110 + rand() * 40;
        const h = 90 + rand() * 50;
        return (
          <g key={index}>
            <rect x={x} y={ground - h} width={w} height={h} fill={color} />
            <polygon points={`${x - 16},${ground - h} ${x + w / 2},${ground - h - 80} ${x + w + 16},${ground - h}`} fill={color} />
            <rect x={x + w * 0.35} y={ground - h * 0.6} width={w * 0.22} height={h * 0.3} fill={light} opacity={0.6} />
          </g>
        );
      })}
    </g>
  );
}

function Sea({ horizon, colors, frame }: { horizon: number; colors: Palette; frame: number }) {
  return (
    <g>
      <rect x={-80} y={horizon} width={W + 160} height={H - horizon} fill={colors.mid} />
      {Array.from({ length: 14 }, (_, index) => {
        const y = horizon + 20 + index * index * 6;
        const phase = frame / (30 - index) + index;
        return (
          <path
            key={index}
            d={`M -80 ${y} Q ${W * 0.25} ${y - 8 - index} ${W * 0.5} ${y} T ${W + 80} ${y}`}
            stroke={colors.light}
            strokeOpacity={0.08 + index * 0.012}
            strokeWidth={2 + index * 0.5}
            fill="none"
            transform={`translate(${Math.sin(phase) * 20} 0)`}
          />
        );
      })}
      <rect x={W * 0.42} y={horizon} width={W * 0.16} height={H - horizon} fill={colors.light} opacity={0.08} />
    </g>
  );
}

function Interior({ colors }: { colors: Palette }) {
  const uid = useContext(UidContext);
  return (
    <g>
      <rect x={0} y={0} width={W} height={H} fill={colors.near} opacity={0.82} />
      <path d={`M 300 1250 L 300 620 Q 540 380 780 620 L 780 1250 Z`} fill={`url(#${uid}-skyGrad)`} />
      <path d={`M 300 1250 L 300 620 Q 540 380 780 620 L 780 1250 Z`} fill="none" stroke={colors.mid} strokeWidth={26} />
      <rect x={530} y={560} width={20} height={690} fill={colors.near} />
      <rect x={300} y={900} width={480} height={18} fill={colors.near} />
      {[90, 900].map((x) => <rect key={x} x={x} y={300} width={90} height={1300} fill={colors.mid} />)}
      <rect x={0} y={1420} width={W} height={500} fill={colors.mid} />
      <polygon points={`300,1250 780,1250 1000,1900 80,1900`} fill={colors.light} opacity={0.05} />
    </g>
  );
}

const CAVE_MOUTH = 'M 140 1500 Q 100 900 300 620 Q 540 360 790 600 Q 990 900 940 1500 Q 540 1580 140 1500 Z';

/** Inside of the cave mouth: deep rock lit by a glow from below, never the sky behind the hill. */
function CaveDepth({ colors }: { colors: Palette }) {
  const uid = useContext(UidContext);
  return (
    <g>
      <defs>
        <radialGradient id={`${uid}-cave`} cx="50%" cy="88%" r="75%">
          <stop offset="0%" stopColor={colors.glow} stopOpacity={0.85} />
          <stop offset="35%" stopColor={mix(colors.glow, colors.near, 0.6)} stopOpacity={0.9} />
          <stop offset="100%" stopColor={colors.near} stopOpacity={1} />
        </radialGradient>
      </defs>
      <path d={CAVE_MOUTH} fill={mix(colors.near, '#000000', 0.4)} />
      <path d={CAVE_MOUTH} fill={`url(#${uid}-cave)`} />
      <path d="M 300 700 Q 360 900 330 1100 M 760 680 Q 700 880 760 1120 M 540 520 Q 520 700 560 820" stroke={colors.mid} strokeOpacity={0.35} strokeWidth={14} fill="none" />
    </g>
  );
}

function Cave({ colors }: { colors: Palette }) {
  return (
    <path
      d={`M 0 0 L ${W} 0 L ${W} ${H} L 0 ${H} Z ${CAVE_MOUTH}`}
      fill={colors.near}
      fillRule="evenodd"
    />
  );
}

function Planet({ colors }: { colors: Palette }) {
  return (
    <g>
      <circle cx={760} cy={620} r={300} fill={colors.mid} />
      <circle cx={700} cy={560} r={300} fill={colors.far} opacity={0.5} />
      <ellipse cx={760} cy={640} rx={470} ry={70} fill="none" stroke={colors.light} strokeOpacity={0.35} strokeWidth={10} transform="rotate(-14 760 640)" />
    </g>
  );
}

/** Silhouette subjects. Drawn in the near colour so they read as figures inside the place. */
function Subject({ kind, ground, color, eye, frame, inCave = false }: { kind: SceneSubject; ground: number; color: string; eye: string; frame: number; inCave?: boolean }) {
  const sway = Math.sin(frame / 14);
  switch (kind) {
    case 'knight':
    case 'king':
    case 'figure': {
      const cape = kind === 'figure' ? 0 : 1;
      return (
        <g transform={`translate(540 ${ground}) scale(1.25)`}>
          {cape ? <path d={`M -38 -250 Q ${-90 + sway * 12} -120 ${-70 + sway * 18} 0 L 70 0 Q ${90 + sway * 8} -120 38 -250 Z`} fill={color} /> : null}
          <rect x={-30} y={-255} width={60} height={150} rx={14} fill={color} />
          <rect x={-26} y={-110} width={22} height={110} fill={color} />
          <rect x={4} y={-110} width={22} height={110} fill={color} />
          <circle cx={0} cy={-285} r={30} fill={color} />
          {kind === 'king'
            ? <polygon points="-28,-308 -28,-338 -14,-322 0,-345 14,-322 28,-338 28,-308" fill={eye} opacity={0.9} />
            : kind === 'knight'
              ? <>
                  <rect x={-34} y={-300} width={68} height={10} fill={eye} opacity={0.75} />
                  <rect x={46} y={-200} width={10} height={210} fill={color} />
                  <rect x={30} y={-210} width={42} height={10} fill={color} />
                </>
              : null}
        </g>
      );
    }
    case 'horse-rider':
      return (
        <g transform={`translate(${540 + sway * 6} ${ground}) scale(1.3)`} fill={color}>
          <ellipse cx={0} cy={-170} rx={140} ry={60} />
          <path d="M 110 -200 L 190 -300 L 215 -285 L 160 -170 Z" />
          {[-100, -60, 60, 100].map((x, index) => <rect key={x} x={x} y={-130} width={18} height={130} transform={`rotate(${Math.sin(frame / 5 + index) * 14} ${x + 9} -130)`} />)}
          <rect x={-25} y={-310} width={50} height={130} rx={12} />
          <circle cx={0} cy={-335} r={26} />
          <rect x={20} y={-420} width={8} height={240} transform="rotate(25 24 -300)" />
        </g>
      );
    case 'dragon': {
      const flap = Math.sin(frame / 7);
      // In a cave the dragon is coiled inside the mouth (slower, smaller wing beat), not in the sky.
      const cx = 540 + Math.sin(frame / 40) * (inCave ? 30 : 90);
      const cy = inCave ? 1080 + Math.cos(frame / 33) * 20 : ground * 0.36 + Math.cos(frame / 33) * 40;
      return (
        <g transform={`translate(${cx} ${cy}) scale(${inCave ? 0.95 : 1.05})`} fill={color}>
          <path d={`M -10 0 Q -180 ${-150 - flap * 90} -380 ${-80 - flap * 150} Q -280 ${-40 - flap * 40} -300 ${30 - flap * 30} Q -200 ${-10} -120 40 Q -60 10 -10 0 Z`} />
          <path d={`M 10 0 Q 180 ${-150 - flap * 90} 380 ${-80 - flap * 150} Q 280 ${-40 - flap * 40} 300 ${30 - flap * 30} Q 200 ${-10} 120 40 Q 60 10 10 0 Z`} />
          <ellipse cx={0} cy={20} rx={70} ry={34} />
          <path d="M 50 10 Q 120 -30 150 -10 L 175 -6 L 150 8 Q 120 14 60 36 Z" />
          <path d={`M -60 30 Q -160 ${80 + flap * 20} -260 ${60 + flap * 30} Q -170 ${100} -60 50 Z`} />
          <circle cx={150} cy={-6} r={5} fill={eye} />
        </g>
      );
    }
    case 'army':
    case 'crowd':
      return (
        <g fill={color}>
          {Array.from({ length: 34 }, (_, index) => {
            const row = index % 3;
            const x = 20 + ((index * 97) % (W - 40));
            const y = ground + row * 26;
            const s = 0.7 + row * 0.2;
            return (
              <g key={index} transform={`translate(${x} ${y}) scale(${s})`}>
                <rect x={-14} y={-110} width={28} height={80} rx={8} />
                <circle cx={0} cy={-125} r={15} />
                <rect x={-12} y={-32} width={10} height={32} />
                <rect x={2} y={-32} width={10} height={32} />
                {kind === 'army' ? <rect x={18} y={-220} width={5} height={190} /> : null}
                {kind === 'army' && index % 5 === 0 ? <polygon points="23,-220 70,-205 23,-190" fill={eye} opacity={0.8} /> : null}
              </g>
            );
          })}
        </g>
      );
    case 'birds':
      return (
        <g stroke={color} strokeWidth={6} fill="none" strokeLinecap="round">
          {Array.from({ length: 9 }, (_, index) => {
            const x = ((index * 133 + frame * (2 + (index % 3))) % (W + 200)) - 100;
            const y = 420 + ((index * 71) % 380);
            const f = Math.sin(frame / 4 + index) * 14;
            return <path key={index} d={`M ${x - 26} ${y - f} Q ${x - 12} ${y - 10} ${x} ${y} Q ${x + 12} ${y - 10} ${x + 26} ${y - f}`} />;
          })}
        </g>
      );
    case 'ship':
      return (
        <g transform={`translate(${540 + Math.sin(frame / 50) * 40} ${ground + Math.sin(frame / 12) * 6}) scale(1.4)`} fill={color}>
          <path d="M -220 0 L 220 0 L 170 70 L -170 70 Z" />
          <rect x={-6} y={-360} width={12} height={360} />
          <path d="M 8 -340 Q 150 -230 8 -60 Z" />
          <path d="M -8 -300 Q -130 -210 -8 -80 Z" />
        </g>
      );
    case 'tree':
      return (
        <g transform={`translate(540 ${ground})`} fill={color}>
          <path d="M -30 0 L -18 -340 L 18 -340 L 30 0 Z" />
          {[-1, 1].map((side) => <path key={side} d={`M 0 -260 Q ${side * 160} -360 ${side * 260} -330`} stroke={color} strokeWidth={22} fill="none" />)}
          <ellipse cx={0} cy={-470} rx={300} ry={190} />
        </g>
      );
    default:
      return null;
  }
}

function Weather({ kind, frame, colors, rand }: { kind: SceneWeather; frame: number; colors: Palette; rand: () => number }) {
  const uid = useContext(UidContext);
  switch (kind) {
    case 'rain':
      return (
        <g stroke={colors.light} strokeOpacity={0.35} strokeWidth={3}>
          {Array.from({ length: 110 }, (_, index) => {
            const x = (rand() * (W + 300) - 150 + frame * 6) % (W + 300) - 150;
            const y = ((rand() * H + frame * 70) % (H + 200)) - 100;
            return <line key={index} x1={x} y1={y} x2={x - 14} y2={y + 70} />;
          })}
        </g>
      );
    case 'snow':
    case 'ash':
      return (
        <g fill={kind === 'snow' ? '#ffffff' : '#9ca3af'}>
          {Array.from({ length: 90 }, (_, index) => {
            const x = (rand() * W + Math.sin(frame / 30 + index) * 40 + frame * (kind === 'ash' ? 1.4 : 0.4)) % W;
            const y = (rand() * H + frame * (kind === 'snow' ? 3 + (index % 4) : 1.6)) % H;
            return <circle key={index} cx={x} cy={y} r={2 + (index % 4)} opacity={0.4 + (index % 3) * 0.2} />;
          })}
        </g>
      );
    case 'embers':
    case 'fireflies':
      return (
        <g>
          {Array.from({ length: 70 }, (_, index) => {
            const baseX = rand() * W;
            const speed = 1.2 + rand() * 2.6;
            const y = H - ((rand() * H + frame * speed * (kind === 'embers' ? 3 : 0.6)) % (H + 100));
            const x = baseX + Math.sin(frame / 18 + index) * 30;
            const twinkle = 0.4 + 0.6 * Math.abs(Math.sin(frame / 7 + index));
            const color = kind === 'embers' ? (index % 3 ? '#ff7a1a' : '#ffd166') : '#e8ff8a';
            return <circle key={index} cx={x} cy={y} r={2 + (index % 3) * 1.6} fill={color} opacity={twinkle} filter={`url(#${uid}-soft)`} />;
          })}
        </g>
      );
    case 'stars':
      return (
        <g fill="#ffffff">
          {Array.from({ length: 130 }, (_, index) => (
            <circle key={index} cx={rand() * W} cy={rand() * H * 0.55} r={rand() * 2.4 + 0.6} opacity={0.3 + 0.7 * Math.abs(Math.sin(frame / (12 + (index % 9)) + index))} />
          ))}
        </g>
      );
    case 'fog':
      return (
        <g>
          {Array.from({ length: 5 }, (_, index) => (
            <ellipse key={index} cx={(index * 300 + frame * (1 + index * 0.3)) % (W + 800) - 400} cy={1150 + index * 120} rx={700} ry={110} fill={colors.light} opacity={0.09} filter={`url(#${uid}-blur)`} />
          ))}
        </g>
      );
    default:
      return null;
  }
}

/** Lightning: a bolt plus a full-frame flash on a seeded cadence (~every 2.5-4s). */
function Lightning({ frame, light, seed }: { frame: number; light: string; seed: number }) {
  const uid = useContext(UidContext);
  const period = 75 + Math.floor(seed * 45);
  const local = (frame + Math.floor(seed * period)) % period;
  if (local > 9) return null;
  const strength = local < 2 ? 1 : local < 4 ? 0.35 : local < 6 ? 0.8 : Math.max(0, 1 - (local - 6) / 4);
  const rand = rng(`bolt-${Math.floor((frame + seed * period) / period)}`);
  let x = 200 + rand() * 680;
  let y = 0;
  let d = `M ${x} ${y}`;
  while (y < 900) {
    x += (rand() - 0.5) * 120;
    y += 60 + rand() * 80;
    d += ` L ${x.toFixed(0)} ${y.toFixed(0)}`;
  }
  return (
    <g opacity={strength}>
      <rect x={0} y={0} width={W} height={H} fill={light} opacity={0.35} />
      <path d={d} stroke="#ffffff" strokeWidth={7} fill="none" filter={`url(#${uid}-soft)`} />
      <path d={d} stroke={light} strokeWidth={18} strokeOpacity={0.4} fill="none" filter={`url(#${uid}-blur)`} />
    </g>
  );
}

export function Landscape({ setting, mood, weather, subject, accent, frame, duration, panX, zoom, opacity, seed }: Props) {
  const colors = PALETTES[mood] || PALETTES.night;
  const eye = accent || colors.glow;
  const progress = Math.min(1, Math.max(0, frame / Math.max(1, duration)));
  // Slow camera push for the whole beat: a still painting reads as frozen, a moving one as a shot.
  const push = (1.04 + 0.08 * progress) * zoom;
  const drift = (layer: number) => (progress - 0.5) * 40 * layer + panX * 6 * layer;
  const seedNumber = rng(seed)();
  const uid = `ls${Math.floor(seedNumber * 1e9).toString(36)}`;
  const rand = (salt: string) => rng(`${seed}-${salt}`);
  const horizon = setting === 'sea' ? 1180 : setting === 'sky' || setting === 'space' ? 1900 : 1320;
  const ground = 1560;
  const stormy = weather === 'lightning' || mood === 'storm';
  // Buildings and trees sit between the mid range and the ground: darker than the range behind them
  // so the castle/village reads as its own shape instead of melting into the mountains.
  const structure = mix(colors.mid, colors.near, 0.65);

  return (
    <UidContext.Provider value={uid}>
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', opacity }}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" style={{ width: '100%', height: '100%', transform: `scale(${push})`, transformOrigin: '50% 60%' }}>
        <defs>
          <linearGradient id={`${uid}-skyGrad`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={colors.sky[0]} />
            <stop offset="0.55" stopColor={colors.sky[1]} />
            <stop offset="1" stopColor={colors.sky[2]} />
          </linearGradient>
          <radialGradient id={`${uid}-discGlow`}>
            <stop offset="0" stopColor={colors.light} stopOpacity="0.9" />
            <stop offset="1" stopColor={colors.glow} stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`${uid}-hazeGrad`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={colors.sky[2]} stopOpacity="0" />
            <stop offset="1" stopColor={colors.sky[2]} stopOpacity="0.45" />
          </linearGradient>
          <linearGradient id={`${uid}-scrim`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#000" stopOpacity="0.45" />
            <stop offset="0.3" stopColor="#000" stopOpacity="0" />
            <stop offset="0.68" stopColor="#000" stopOpacity="0.05" />
            <stop offset="1" stopColor="#000" stopOpacity="0.6" />
          </linearGradient>
          <filter id={`${uid}-soft`}><feGaussianBlur stdDeviation="2" /></filter>
          <filter id={`${uid}-blur`}><feGaussianBlur stdDeviation="30" /></filter>
        </defs>

        <rect x={-100} y={-100} width={W + 200} height={H + 200} fill={`url(#${uid}-skyGrad)`} />
        {setting === 'space' || mood === 'night' || weather === 'stars' ? <Weather kind="stars" frame={frame} colors={colors} rand={rand('stars')} /> : null}
        {colors.disc && !stormy && setting !== 'interior' && setting !== 'cave' ? (
          <g transform={`translate(${drift(0.1)} 0)`}>
            <circle cx={720} cy={colors.disc === 'moon' ? 520 : 980} r={420} fill={`url(#${uid}-discGlow)`} opacity={0.6} />
            <circle cx={720} cy={colors.disc === 'moon' ? 520 : 980} r={colors.disc === 'moon' ? 110 : 150} fill={colors.light} opacity={0.92} />
          </g>
        ) : null}
        {stormy || mood === 'blood' ? (
          <g opacity={0.55}>
            {Array.from({ length: 6 }, (_, index) => (
              <ellipse key={index} cx={(index * 260 + frame * (0.6 + index * 0.15)) % (W + 600) - 300} cy={180 + index * 90} rx={420} ry={70} fill={colors.far} filter={`url(#${uid}-blur)`} />
            ))}
          </g>
        ) : null}
        {setting === 'space' ? <Planet colors={colors} /> : null}

        {setting !== 'interior' && setting !== 'space' && setting !== 'sky' ? (
          <>
            <path d={ridge(rand('far'), horizon - 380, 420, 9)} fill={colors.far} transform={`translate(${drift(0.25)} 0)`} />
            <rect x={-100} y={horizon - 700} width={W + 200} height={700} fill={`url(#${uid}-hazeGrad)`} />
            <path d={setting === 'desert' || setting === 'field' ? rollingHills(rand('mid'), horizon - 120, 220) : ridge(rand('mid'), horizon - 160, 300, 7)} fill={colors.mid} transform={`translate(${drift(0.45)} 0)`} />
          </>
        ) : null}
        {setting === 'sky' ? (
          <g opacity={0.8}>
            {Array.from({ length: 7 }, (_, index) => (
              <ellipse key={index} cx={(index * 210 + frame * 1.2) % (W + 500) - 250} cy={700 + index * 160} rx={360} ry={90} fill={colors.light} opacity={0.16} filter={`url(#${uid}-blur)`} />
            ))}
          </g>
        ) : null}

        <g transform={`translate(${drift(0.7)} 0)`}>
          {setting === 'castle' ? <Castle x={560} ground={ground - 60} scale={1.25} color={structure} light={eye} /> : null}
          {setting === 'ruins' || setting === 'battlefield' ? <Ruins ground={ground - 40} color={structure} rand={rand('ruins')} /> : null}
          {setting === 'forest' ? <Forest ground={ground - 80} color={structure} rand={rand('forest-far')} count={14} scale={0.8} /> : null}
          {setting === 'city' ? <City ground={ground - 40} color={structure} light={eye} rand={rand('city')} frame={frame} /> : null}
          {setting === 'village' ? <Village ground={ground - 40} color={structure} light={eye} rand={rand('village')} /> : null}
          {setting === 'sea' ? <Sea horizon={horizon} colors={colors} frame={frame} /> : null}
          {setting === 'mountains' ? <path d={ridge(rand('near-m'), ground - 120, 380, 5)} fill={colors.mid} /> : null}
        </g>

        {setting === 'interior' ? <Interior colors={colors} /> : null}
        {setting !== 'sea' && setting !== 'interior' && setting !== 'space' && setting !== 'sky' ? (
          <g transform={`translate(${drift(1)} 0)`}>
            {setting === 'forest' ? <Forest ground={H + 60} color={colors.near} rand={rand('forest-near')} count={7} scale={1.6} /> : null}
            <path d={rollingHills(rand('ground'), ground, 70)} fill={colors.near} />
          </g>
        ) : null}

        {setting === 'cave' ? <CaveDepth colors={colors} /> : null}
        {subject !== 'none' ? <Subject kind={subject} ground={setting === 'sea' ? horizon + 40 : ground + 20} color={colors.near} eye={eye} frame={frame} inCave={setting === 'cave'} /> : null}

        {setting === 'cave' ? <Cave colors={colors} /> : null}
        {weather !== 'lightning' && weather !== 'stars' ? <Weather kind={weather} frame={frame} colors={colors} rand={rand('weather')} /> : null}
        {weather === 'lightning' ? <Lightning frame={frame} light={colors.light} seed={seedNumber} /> : null}

        {/* Readability scrim: titles at the top and captions at the bottom stay legible over any place. */}
        <rect x={0} y={0} width={W} height={H} fill={`url(#${uid}-scrim)`} />
      </svg>
    </div>
    </UidContext.Provider>
  );
}
