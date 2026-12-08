import {
  MONO_FONT,
  buildRoundedRectPoints,
  drawInkPath,
  drawStenciledTag,
  drawWashShape,
  hashSeed,
  type BoilFrame,
  type Point,
} from './ink.ts';
import { contrastInkFor, hexToRgba, type ThemePalette } from './themes.ts';

export type CritterRole =
  | 'keeper'
  | 'builder'
  | 'proposer'
  | 'attester'
  | 'ptc'
  | 'hauler';

export type CritterMood =
  | 'idle'
  | 'happy'
  | 'alert'
  | 'celebrate'
  | 'worried'
  | 'determined'
  | 'sleepy';

export type CritterLod = 'full' | 'compact';

export type PtcSignState = 'none' | 'full' | 'empty';

export interface NodOffset {
  readonly pitch: number;
  readonly dipY: number;
}

export interface CritterDrawState {
  readonly x: number;
  readonly y: number;
  readonly role: CritterRole;
  readonly facing?: 1 | -1;
  readonly scale?: number;
  readonly accentColor?: string;
  readonly mood?: CritterMood;
  readonly nodPhase?: number;
  readonly walkPhase?: number;
  readonly flapPhase?: number;
  readonly hopHeight?: number;
  readonly blink?: number;
  readonly bellyLagX?: number;
  readonly bellyLagY?: number;
  readonly lean?: number;
  readonly stampPhase?: number;
  readonly voteSlip?: 0 | 1 | null;
  readonly ptcSign?: PtcSignState;
  readonly lanternGlow?: number;
  readonly builderProp?: 'blueprint' | 'pickaxe';
  readonly lod?: CritterLod;
  readonly boilFrame?: BoilFrame;
  readonly seed?: number;
  readonly label?: string;
  readonly highlighted?: boolean;
}

export interface SpeechBubbleOptions {
  readonly scale?: number;
  readonly alpha?: number;
  readonly tailSide?: 'left' | 'center' | 'right';
  readonly boilFrame?: BoilFrame;
  readonly seed?: number;
}

const BODY_OUTLINE: readonly Point[] = [
  { x: 0, y: -59 },
  { x: 11, y: -57 },
  { x: 16.5, y: -48 },
  { x: 17.5, y: -36 },
  { x: 20.5, y: -22 },
  { x: 18.5, y: -9 },
  { x: 10, y: -4.5 },
  { x: 0, y: -4 },
  { x: -10, y: -4.5 },
  { x: -18.5, y: -9 },
  { x: -20.5, y: -22 },
  { x: -17.5, y: -36 },
  { x: -16.5, y: -48 },
  { x: -11, y: -57 },
] as const;

export function computeNodOffset(nodPhase: number): NodOffset {
  const wave = Math.sin(nodPhase);
  if (wave >= 0) {
    return {
      pitch: wave * 0.24,
      dipY: wave * 4.2,
    };
  }
  return {
    pitch: wave * 0.09,
    dipY: -wave * 1.1,
  };
}

function defaultRoleAccent(role: CritterRole, theme: ThemePalette): string {
  switch (role) {
    case 'keeper':
      return theme.ochre;
    case 'builder':
      return theme.tangerine;
    case 'proposer':
      return theme.plum;
    case 'attester':
      return theme.cobalt;
    case 'ptc':
      return theme.verdigris;
    case 'hauler':
      return theme.taupe;
    default: {
      const _exhaustive: never = role;
      return _exhaustive;
    }
  }
}

function drawFoot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  lift: number,
  theme: ThemePalette,
): void {
  ctx.save();
  ctx.translate(x, y - lift);
  ctx.rotate(-lift * 0.05);
  ctx.beginPath();
  ctx.ellipse(2.5, 0, 7.2, 3.3, 0.08, 0, Math.PI * 2);
  ctx.fillStyle = theme.tangerine;
  ctx.fill();
  ctx.lineWidth = 1.65;
  ctx.strokeStyle = theme.ink;
  ctx.stroke();
  ctx.restore();
}

function drawFlipper(
  ctx: CanvasRenderingContext2D,
  pivotX: number,
  pivotY: number,
  angle: number,
  theme: ThemePalette,
  compact: boolean,
): void {
  ctx.save();
  ctx.translate(pivotX, pivotY);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, -3);
  ctx.quadraticCurveTo(9, 2, 11, 14);
  ctx.quadraticCurveTo(6, 18.5, 0, 14);
  ctx.quadraticCurveTo(-4, 6, 0, -3);
  ctx.closePath();
  ctx.fillStyle = theme.wing;
  ctx.fill();
  ctx.lineWidth = compact ? 1.5 : 1.85;
  ctx.strokeStyle = theme.ink;
  ctx.stroke();
  ctx.restore();
}

function drawSmoothBody(
  ctx: CanvasRenderingContext2D,
  fillStyle: string,
  strokeStyle: string,
  lineWidth: number,
): void {
  ctx.beginPath();
  ctx.moveTo(0, -59);
  ctx.bezierCurveTo(14.5, -59, 17.5, -47, 17.8, -35);
  ctx.bezierCurveTo(21.8, -23, 20.5, -8.5, 10, -4.5);
  ctx.bezierCurveTo(4, -3.6, -4, -3.6, -10, -4.5);
  ctx.bezierCurveTo(-20.5, -8.5, -21.8, -23, -17.8, -35);
  ctx.bezierCurveTo(-17.5, -47, -14.5, -59, 0, -59);
  ctx.closePath();
  ctx.fillStyle = fillStyle;
  ctx.fill();
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = strokeStyle;
  ctx.stroke();
}

function drawFace(
  ctx: CanvasRenderingContext2D,
  mood: CritterMood,
  blink: number,
  theme: ThemePalette,
  compact: boolean,
): void {
  const closedEyes = blink > 0.65 || mood === 'sleepy';
  const happyEyes = mood === 'happy' || mood === 'celebrate';
  const eyePositions: readonly { readonly x: number; readonly y: number }[] = [
    { x: 0.5, y: -44.5 },
    { x: 10.5, y: -44.5 },
  ];

  ctx.fillStyle = hexToRgba(theme.tangerine, theme.isDark ? 0.36 : 0.34);
  ctx.beginPath();
  ctx.ellipse(-2.2, -39.5, 3.6, 2.1, 0, 0, Math.PI * 2);
  ctx.ellipse(12.8, -39.5, 3.2, 2.0, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.lineCap = 'round';
  ctx.strokeStyle = theme.ink;

  for (const eye of eyePositions) {
    if (closedEyes) {
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(eye.x, eye.y + 0.5, 2.7, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    } else if (happyEyes) {
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(eye.x, eye.y + 1.5, 3, Math.PI * 1.12, Math.PI * 1.88);
      ctx.stroke();
    } else {
      const r = mood === 'alert' ? 3.2 : 2.65;
      ctx.fillStyle = theme.ink;
      ctx.beginPath();
      ctx.arc(eye.x, eye.y, r, 0, Math.PI * 2);
      ctx.fill();

      if (!compact) {
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(eye.x + 0.85, eye.y - 0.9, mood === 'alert' ? 1.15 : 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  if (mood === 'determined') {
    ctx.lineWidth = 1.9;
    ctx.strokeStyle = theme.ink;
    ctx.beginPath();
    ctx.moveTo(-2.5, -49.2);
    ctx.lineTo(3.4, -47.2);
    ctx.moveTo(13.5, -49.2);
    ctx.lineTo(8.2, -47.2);
    ctx.stroke();
  } else if (mood === 'worried') {
    ctx.lineWidth = 1.7;
    ctx.strokeStyle = theme.ink;
    ctx.beginPath();
    ctx.moveTo(-2.5, -47.4);
    ctx.lineTo(3.2, -49.3);
    ctx.moveTo(13.2, -47.4);
    ctx.lineTo(8.2, -49.3);
    ctx.stroke();

    if (!compact) {
      ctx.fillStyle = theme.cobalt;
      ctx.beginPath();
      ctx.moveTo(-10.5, -50);
      ctx.quadraticCurveTo(-7.5, -45, -10.5, -43.5);
      ctx.quadraticCurveTo(-13.5, -45, -10.5, -50);
      ctx.fill();
    }
  }

  const openMouth = mood === 'celebrate' || mood === 'alert';
  ctx.beginPath();
  ctx.moveTo(3.5, -41.5);
  ctx.quadraticCurveTo(11.5, -41.2, 12.2, -39.2);
  ctx.quadraticCurveTo(8.5, openMouth ? -35.8 : -37.2, 3.5, -38.8);
  ctx.closePath();
  ctx.fillStyle = theme.gold;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = theme.ink;
  ctx.stroke();

  if (openMouth && !compact) {
    ctx.beginPath();
    ctx.moveTo(5.2, -39.4);
    ctx.lineTo(10.4, -39.2);
    ctx.strokeStyle = theme.vermilion;
    ctx.lineWidth = 1.3;
    ctx.stroke();
  }
}

function drawKeeperCollar(ctx: CanvasRenderingContext2D, theme: ThemePalette): void {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(-15.5, -33.5);
  ctx.quadraticCurveTo(0, -26.5, 16, -33.5);
  ctx.lineTo(18, -26);
  ctx.quadraticCurveTo(8, -21, 3, -24.5);
  ctx.lineTo(0, -21.5);
  ctx.lineTo(-3, -24.5);
  ctx.quadraticCurveTo(-9, -21, -18, -26);
  ctx.closePath();
  ctx.fillStyle = theme.ochre;
  ctx.fill();
  ctx.lineWidth = 1.65;
  ctx.strokeStyle = theme.ink;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, -26.2, 2.2, 0, Math.PI * 2);
  ctx.fillStyle = theme.tangerine;
  ctx.fill();
  ctx.lineWidth = 1.1;
  ctx.stroke();
  ctx.restore();
}

function drawKeeperHat(
  ctx: CanvasRenderingContext2D,
  theme: ThemePalette,
  lanternGlow: number,
  compact: boolean,
): void {
  ctx.save();
  ctx.translate(0, -56);

  ctx.beginPath();
  ctx.ellipse(0, 1, 13.5, 3.5, 0, 0, Math.PI * 2);
  ctx.fillStyle = theme.vermilion;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = theme.ink;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-7.2, 0);
  ctx.lineTo(-5.2, -13);
  ctx.lineTo(5.2, -13);
  ctx.lineTo(7.2, 0);
  ctx.closePath();
  ctx.fillStyle = theme.surface;
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = theme.vermilion;
  ctx.fillRect(-6.1, -6.5, 12.2, 4);

  ctx.fillStyle = theme.gold;
  ctx.fillRect(-4.6, -18, 9.2, 5.2);
  ctx.strokeRect(-4.6, -18, 9.2, 5.2);

  const glow = Math.max(0.25, Math.min(1, lanternGlow));
  if (!compact) {
    const grad = ctx.createRadialGradient(0, -15.5, 1, 0, -15.5, 17 * glow);
    grad.addColorStop(0, hexToRgba(theme.gold, 0.72 * glow));
    grad.addColorStop(0.55, hexToRgba(theme.ochre, 0.25 * glow));
    grad.addColorStop(1, hexToRgba(theme.ochre, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, -15.5, 17 * glow, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.beginPath();
  ctx.arc(0, -15.5, 2.3, 0, Math.PI * 2);
  ctx.fillStyle = '#FFF7D6';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(-6, -18);
  ctx.quadraticCurveTo(0, -24.5, 6, -18);
  ctx.closePath();
  ctx.fillStyle = theme.vermilion;
  ctx.fill();
  ctx.lineWidth = 1.45;
  ctx.strokeStyle = theme.ink;
  ctx.stroke();

  ctx.restore();
}

function drawKeeperPaddle(
  ctx: CanvasRenderingContext2D,
  theme: ThemePalette,
  accent: string,
  flap: number,
): void {
  ctx.save();
  ctx.translate(15, -24);
  ctx.rotate(-0.42 + flap * 0.35);

  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 6);
  ctx.lineTo(13, -10);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(15.5, -13.5, 6.8, 0, Math.PI * 2);
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(15.5, -13.5, 3, 0, Math.PI * 2);
  ctx.fillStyle = theme.surface;
  ctx.fill();
  ctx.restore();
}

function drawBuilderHat(
  ctx: CanvasRenderingContext2D,
  accent: string,
  theme: ThemePalette,
  celebrate: boolean,
): void {
  ctx.save();
  ctx.translate(0, -54.5);

  ctx.beginPath();
  ctx.ellipse(2, 1, 15.8, 3.6, 0.05, 0, Math.PI * 2);
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = theme.ink;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, 12.2, Math.PI, 0);
  ctx.closePath();
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.roundRect(-2.4, -13.2, 4.8, 12.2, 2);
  ctx.fillStyle = hexToRgba(theme.surface, 0.32);
  ctx.fill();
  ctx.stroke();

  if (celebrate) {
    ctx.strokeStyle = theme.gold;
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    const rays: readonly (readonly [number, number, number, number])[] = [
      [-14, -14, -18, -19],
      [0, -17, 0, -23],
      [14, -14, 18, -19],
    ];
    for (const [x0, y0, x1, y1] of rays) {
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
  }

  ctx.restore();
}

function drawBuilderProp(
  ctx: CanvasRenderingContext2D,
  prop: 'blueprint' | 'pickaxe',
  theme: ThemePalette,
  flap: number,
): void {
  ctx.save();
  ctx.translate(15, -24);
  ctx.rotate(-0.2 + flap * 0.28);

  if (prop === 'pickaxe') {
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 6);
    ctx.lineTo(13, -10);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(6, -12);
    ctx.quadraticCurveTo(14, -14, 19, -5);
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 3.2;
    ctx.stroke();
    ctx.strokeStyle = theme.belly;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  } else {
    ctx.rotate(0.4);
    ctx.fillStyle = theme.cobalt;
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(-2, -12, 7, 22, 3);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = theme.ochre;
    ctx.fillRect(-2.5, -2, 8, 3.2);
    ctx.strokeRect(-2.5, -2, 8, 3.2);
  }

  ctx.restore();
}

function drawProposerCap(
  ctx: CanvasRenderingContext2D,
  accent: string,
  theme: ThemePalette,
): void {
  ctx.save();
  ctx.translate(0, -54.5);

  ctx.beginPath();
  ctx.arc(0, 0, 12.2, Math.PI, 0);
  ctx.closePath();
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.lineWidth = 1.65;
  ctx.strokeStyle = theme.ink;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(3, -1);
  ctx.quadraticCurveTo(15, -2, 19.5, 2.5);
  ctx.quadraticCurveTo(10, 4.5, 1, 2.2);
  ctx.closePath();
  ctx.fillStyle = theme.gold;
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, -12.6, 2.2, 0, Math.PI * 2);
  ctx.fillStyle = theme.gold;
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

function drawProposerMallet(
  ctx: CanvasRenderingContext2D,
  theme: ThemePalette,
  stampPhase: number,
): void {
  const swing = Math.sin(stampPhase * Math.PI);
  ctx.save();
  ctx.translate(15, -25);
  ctx.rotate(-0.55 + swing * 1.15);

  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 6);
  ctx.lineTo(14, -12);
  ctx.stroke();

  ctx.save();
  ctx.translate(15, -13);
  ctx.rotate(0.68);
  ctx.beginPath();
  ctx.roundRect(-7, -5.5, 14, 11, 3);
  ctx.fillStyle = theme.plum;
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = theme.ink;
  ctx.stroke();

  ctx.fillStyle = theme.gold;
  ctx.fillRect(-7, 3, 14, 2.8);
  ctx.strokeRect(-7, 3, 14, 2.8);

  ctx.font = `700 8px ${MONO_FONT}`;
  ctx.fillStyle = contrastInkFor(theme.plum, theme);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('✓', 0, -0.5);
  ctx.restore();

  ctx.restore();
}

function drawAttesterScarf(
  ctx: CanvasRenderingContext2D,
  accent: string,
  theme: ThemePalette,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(-15.5, -34, 31, 6.2, 3.1);
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.lineWidth = 1.45;
  ctx.strokeStyle = theme.ink;
  ctx.stroke();

  ctx.fillStyle = theme.ochre;
  ctx.fillRect(-5, -33.4, 4, 5);
  ctx.fillRect(5, -33.4, 4, 5);

  ctx.beginPath();
  ctx.moveTo(-11, -28);
  ctx.lineTo(-15.5, -16);
  ctx.lineTo(-9.5, -15.5);
  ctx.lineTo(-6.5, -28);
  ctx.closePath();
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawVoteSlip(
  ctx: CanvasRenderingContext2D,
  voteSlip: 0 | 1,
  theme: ThemePalette,
  nodDip: number,
): void {
  const slipColor = voteSlip === 0 ? theme.ochre : theme.verdigris;
  ctx.save();
  ctx.translate(19.5, -34 + nodDip * 0.4);
  ctx.rotate(0.12);

  ctx.beginPath();
  ctx.roundRect(-7, -9.5, 14, 16, 2.5);
  ctx.fillStyle = slipColor;
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = theme.ink;
  ctx.stroke();

  ctx.font = `700 10px ${MONO_FONT}`;
  ctx.fillStyle = contrastInkFor(slipColor, theme);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(voteSlip), 0, -1);
  ctx.restore();
}

function drawPtcVisorAndMonocle(
  ctx: CanvasRenderingContext2D,
  accent: string,
  theme: ThemePalette,
  compact: boolean,
): void {
  ctx.save();
  ctx.translate(0, -53);

  ctx.beginPath();
  ctx.roundRect(-13.5, -3.5, 27, 5.2, 2.6);
  ctx.fillStyle = theme.gold;
  ctx.fill();
  ctx.lineWidth = 1.45;
  ctx.strokeStyle = theme.ink;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(2, -1);
  ctx.quadraticCurveTo(15, -1.5, 20, 3.2);
  ctx.quadraticCurveTo(11, 5.5, 0, 2);
  ctx.closePath();
  ctx.fillStyle = hexToRgba(accent, 0.88);
  ctx.fill();
  ctx.stroke();

  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(10.5, -44.5, 4.9, 0, Math.PI * 2);
  ctx.strokeStyle = theme.gold;
  ctx.lineWidth = 1.7;
  ctx.stroke();

  if (!compact) {
    ctx.beginPath();
    ctx.moveTo(14.5, -41.5);
    ctx.quadraticCurveTo(18, -34, 13.5, -28);
    ctx.strokeStyle = hexToRgba(theme.gold, 0.85);
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.restore();
}

function drawPtcSign(
  ctx: CanvasRenderingContext2D,
  ptcSign: PtcSignState,
  theme: ThemePalette,
  flap: number,
): void {
  ctx.save();
  ctx.translate(16, -24);
  ctx.rotate(-0.22 + flap * 0.2);

  if (ptcSign === 'none') {
    ctx.beginPath();
    ctx.arc(7, -2, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = theme.gold;
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = theme.ink;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(7, -2);
    ctx.lineTo(7, -5.2);
    ctx.moveTo(7, -2);
    ctx.lineTo(9.5, -1.2);
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.restore();
    return;
  }

  const isFull = ptcSign === 'full';
  const fill = isFull ? theme.verdigris : theme.vermilion;
  const glyph = isFull ? '✓' : '✕';

  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 5);
  ctx.lineTo(8, -14);
  ctx.stroke();

  ctx.beginPath();
  ctx.roundRect(1, -28, 15, 15, 3);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = theme.ink;
  ctx.stroke();

  ctx.font = `700 10px ${MONO_FONT}`;
  ctx.fillStyle = contrastInkFor(fill, theme);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(glyph, 8.5, -20);
  ctx.restore();
}

function drawHaulerBeanie(
  ctx: CanvasRenderingContext2D,
  accent: string,
  theme: ThemePalette,
): void {
  ctx.save();
  ctx.translate(0, -54.5);

  ctx.beginPath();
  ctx.arc(0, 0, 12.2, Math.PI, 0);
  ctx.closePath();
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = theme.ink;
  ctx.stroke();

  ctx.fillStyle = theme.ochre;
  ctx.fillRect(-10.8, -6.2, 21.6, 3.2);

  ctx.beginPath();
  ctx.roundRect(-13.2, -2, 26.4, 5.2, 2.5);
  ctx.fillStyle = theme.surface;
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, -14.2, 3.8, 0, Math.PI * 2);
  ctx.fillStyle = theme.ochre;
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

export function drawCritter(
  ctx: CanvasRenderingContext2D,
  state: CritterDrawState,
  theme: ThemePalette,
): void {
  const scale = state.scale ?? 1;
  const facing = state.facing ?? 1;
  const mood = state.mood ?? 'idle';
  const nodPhase = state.nodPhase ?? 0;
  const walkPhase = state.walkPhase ?? 0;
  const flapPhase = state.flapPhase ?? 0;
  const hopHeight = Math.max(0, state.hopHeight ?? 0);
  const blink = state.blink ?? 0;
  const bellyLagX = Math.max(-5, Math.min(5, state.bellyLagX ?? 0));
  const bellyLagY = Math.max(-4, Math.min(4, state.bellyLagY ?? 0));
  const defaultLean = state.role === 'hauler' ? 0.14 : 0;
  const lean = state.lean ?? defaultLean;
  const accent = state.accentColor ?? defaultRoleAccent(state.role, theme);
  const compact = (state.lod ?? (scale < 0.62 ? 'compact' : 'full')) === 'compact';
  const seed = state.seed ?? hashSeed(`${state.role}-${Math.round(state.x)}`);
  const nod = computeNodOffset(nodPhase);

  const waddleRock = Math.sin(walkPhase) * 0.055;
  const leftFootLift = Math.max(0, Math.sin(walkPhase)) * 3.8;
  const rightFootLift = Math.max(0, -Math.sin(walkPhase)) * 3.8;
  const flapWave = Math.sin(flapPhase);
  const backFlipperAngle = -0.35 - flapWave * 0.45;
  const frontFlipperAngle =
    mood === 'celebrate'
      ? -1.15 - Math.abs(flapWave) * 0.4
      : 0.25 + flapWave * 0.42;

  ctx.save();
  ctx.translate(state.x, state.y);
  ctx.scale(scale, scale);

  const shadowScale = Math.max(0.45, 1 - hopHeight * 0.015);
  ctx.fillStyle = hexToRgba(theme.ink, theme.isDark ? 0.28 : 0.14);
  ctx.beginPath();
  ctx.ellipse(0, 2, 18.5 * shadowScale, 5.2 * shadowScale, 0, 0, Math.PI * 2);
  ctx.fill();

  if (state.highlighted === true) {
    ctx.beginPath();
    ctx.ellipse(0, 2, 23, 7, 0, 0, Math.PI * 2);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.scale(facing, 1);
  ctx.translate(0, -hopHeight);

  drawFoot(ctx, -6.5, -1, leftFootLift, theme);
  drawFoot(ctx, 6.5, -1, rightFootLift, theme);

  ctx.save();
  ctx.translate(0, -6);
  ctx.rotate(lean + waddleRock);
  ctx.translate(0, 6);

  drawFlipper(ctx, -15, -30, backFlipperAngle, theme, compact);

  if (compact) {
    drawSmoothBody(ctx, theme.wing, theme.ink, 1.7);
  } else {
    drawWashShape(ctx, BODY_OUTLINE, theme.wing, theme, 2.2, 2.3, theme.isDark ? 0.9 : 0.94);
    const bodyOptions =
      state.boilFrame === undefined
        ? {
            closed: true,
            fillStyle: theme.wing,
            strokeStyle: theme.ink,
            lineWidth: 2,
            wobble: 0.8,
            stepLength: 12,
            doublePass: true,
            seed,
          }
        : {
            closed: true,
            fillStyle: theme.wing,
            strokeStyle: theme.ink,
            lineWidth: 2,
            wobble: 0.8,
            stepLength: 12,
            doublePass: true,
            seed,
            boilFrame: state.boilFrame,
          };
    drawInkPath(ctx, BODY_OUTLINE, bodyOptions);
  }

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(
    3.5 + bellyLagX,
    -21 + bellyLagY + nod.dipY * 0.25,
    12.5,
    16.2,
    0.05,
    0,
    Math.PI * 2,
  );
  ctx.fillStyle = theme.belly;
  ctx.fill();
  if (!compact) {
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = hexToRgba(theme.inkSoft, 0.38);
    ctx.stroke();
  }
  ctx.restore();

  if (state.role === 'keeper') {
    drawKeeperCollar(ctx, theme);
  } else if (state.role === 'attester') {
    drawAttesterScarf(ctx, accent, theme);
  }

  ctx.save();
  ctx.translate(0, -36);
  ctx.rotate(nod.pitch);
  ctx.translate(0, 36 + nod.dipY);

  ctx.beginPath();
  ctx.ellipse(5, -43.5, 11.2, 9.6, 0, 0, Math.PI * 2);
  ctx.fillStyle = theme.belly;
  ctx.fill();

  drawFace(ctx, mood, blink, theme, compact);

  switch (state.role) {
    case 'keeper':
      drawKeeperHat(ctx, theme, state.lanternGlow ?? 0.85, compact);
      break;
    case 'builder':
      drawBuilderHat(ctx, accent, theme, mood === 'celebrate');
      break;
    case 'proposer':
      drawProposerCap(ctx, accent, theme);
      break;
    case 'ptc':
      drawPtcVisorAndMonocle(ctx, accent, theme, compact);
      break;
    case 'hauler':
      drawHaulerBeanie(ctx, accent, theme);
      break;
    case 'attester':
      break;
    default: {
      const _exhaustive: never = state.role;
      void _exhaustive;
    }
  }

  ctx.restore();

  drawFlipper(ctx, 11, -30, frontFlipperAngle, theme, compact);

  switch (state.role) {
    case 'keeper':
      drawKeeperPaddle(ctx, theme, accent, flapWave);
      break;
    case 'builder':
      drawBuilderProp(ctx, state.builderProp ?? 'blueprint', theme, flapWave);
      break;
    case 'proposer':
      drawProposerMallet(ctx, theme, state.stampPhase ?? 0);
      break;
    case 'attester':
      if (state.voteSlip === 0 || state.voteSlip === 1) {
        drawVoteSlip(ctx, state.voteSlip, theme, nod.dipY);
      }
      break;
    case 'ptc':
      drawPtcSign(ctx, state.ptcSign ?? 'none', theme, flapWave);
      break;
    case 'hauler':
      break;
    default: {
      const _exhaustive: never = state.role;
      void _exhaustive;
    }
  }

  ctx.restore();
  ctx.restore();

  if (state.label !== undefined && state.label.length > 0) {
    drawStenciledTag(ctx, state.x, state.y + 13 * scale, state.label, theme, {
      align: 'center',
      fontSize: Math.max(8.5, 9.5 * scale),
      paddingX: 5,
      paddingY: 2,
      chamfer: 2.5,
      borderColor: accent,
    });
  }
}

export function drawSpeechBubble(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  theme: ThemePalette,
  accentColor?: string,
  options: SpeechBubbleOptions = {},
): void {
  const scale = options.scale ?? 1;
  const tailSide = options.tailSide ?? 'center';
  const accent = accentColor ?? theme.ochre;

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  if (options.alpha !== undefined) {
    ctx.globalAlpha *= options.alpha;
  }

  const fontSize = 10.5;
  ctx.font = `700 ${fontSize}px ${MONO_FONT}`;
  const textWidth = ctx.measureText(text).width;
  const w = Math.max(44, Math.ceil(textWidth + 18));
  const h = 24;
  const tailH = 7;

  let left = -w * 0.5;
  if (tailSide === 'left') {
    left = -12;
  } else if (tailSide === 'right') {
    left = -(w - 12);
  }
  const top = -(h + tailH);

  const pillPts = buildRoundedRectPoints(left, top, w, h, 8);
  drawWashShape(ctx, pillPts, accent, theme, 2.2, 2.6, theme.isDark ? 0.55 : 0.42);

  const pathOpts =
    options.boilFrame === undefined
      ? {
          closed: true,
          fillStyle: theme.surface,
          strokeStyle: theme.ink,
          lineWidth: 1.75,
          wobble: 0.65,
          stepLength: 14,
          doublePass: true,
          seed: options.seed ?? hashSeed(`bubble-${text}`),
        }
      : {
          closed: true,
          fillStyle: theme.surface,
          strokeStyle: theme.ink,
          lineWidth: 1.75,
          wobble: 0.65,
          stepLength: 14,
          doublePass: true,
          seed: options.seed ?? hashSeed(`bubble-${text}`),
          boilFrame: options.boilFrame,
        };
  drawInkPath(ctx, pillPts, pathOpts);

  ctx.beginPath();
  ctx.moveTo(-4.5, -tailH - 1.5);
  ctx.lineTo(0, 0);
  ctx.lineTo(4.5, -tailH - 1.5);
  ctx.closePath();
  ctx.fillStyle = theme.surface;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(-4.5, -tailH);
  ctx.lineTo(0, 0);
  ctx.lineTo(4.5, -tailH);
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = 1.65;
  ctx.lineJoin = 'round';
  ctx.stroke();

  ctx.fillStyle = accent;
  ctx.fillRect(left + 6, top + 3.5, 3, h - 7);

  ctx.fillStyle = theme.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, left + w * 0.5 + 1.5, top + h * 0.5 + 0.5);

  ctx.restore();
}
