import type { MascotSpecies } from '../core/protocol.ts';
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
  readonly species?: MascotSpecies;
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

const BEAR_TORSO_OUTLINE: readonly Point[] = [
  { x: 0, y: -36 },
  { x: 11.5, y: -34.5 },
  { x: 18.5, y: -27 },
  { x: 21, y: -17 },
  { x: 18, y: -8.5 },
  { x: 9.5, y: -4.2 },
  { x: 0, y: -3.6 },
  { x: -9.5, y: -4.2 },
  { x: -18, y: -8.5 },
  { x: -21, y: -17 },
  { x: -18.5, y: -27 },
  { x: -11.5, y: -34.5 },
] as const;

const BEAR_HEAD_OUTLINE: readonly Point[] = [
  { x: 1.5, y: -59.5 },
  { x: 11.8, y: -58 },
  { x: 17.5, y: -51 },
  { x: 18.2, y: -43 },
  { x: 14.5, y: -35.5 },
  { x: 7.5, y: -32.2 },
  { x: 1.5, y: -31.8 },
  { x: -6.5, y: -32.5 },
  { x: -13.2, y: -36.5 },
  { x: -15.5, y: -44.2 },
  { x: -14.2, y: -52.2 },
  { x: -8.5, y: -58.2 },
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

function bearFeatureInk(theme: ThemePalette): string {
  return theme.isDark ? '#1B2845' : theme.ink;
}

function bearOutlineInk(theme: ThemePalette): string {
  return theme.isDark ? '#273961' : theme.ink;
}

function defaultRoleAccent(role: CritterRole, theme: ThemePalette): string {
  switch (role) {
    case 'keeper':
      return theme.cobalt;
    case 'builder':
      return theme.tangerine;
    case 'proposer':
      return theme.plum;
    case 'attester':
      return theme.cobalt;
    case 'ptc':
      return theme.verdigris;
    case 'hauler':
      return theme.cobalt;
    default: {
      const _exhaustive: never = role;
      return _exhaustive;
    }
  }
}

function drawBearFoot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  lift: number,
  theme: ThemePalette,
  compact: boolean,
): void {
  const outline = bearOutlineInk(theme);
  ctx.save();
  ctx.translate(x, y - lift);
  ctx.rotate(-lift * 0.045);

  ctx.beginPath();
  ctx.ellipse(1.2, 0, 7.2, 4.4, 0.06, 0, Math.PI * 2);
  ctx.fillStyle = theme.belly;
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(1.2, 1.3, 5.8, 2.2, 0.06, 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(theme.wing, 0.85);
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(1.2, 0, 7.2, 4.4, 0.06, 0, Math.PI * 2);
  ctx.lineWidth = compact ? 1.45 : 1.75;
  ctx.strokeStyle = outline;
  ctx.stroke();

  if (!compact) {
    ctx.fillStyle = hexToRgba(outline, 0.65);
    ctx.beginPath();
    ctx.arc(5.2, -0.5, 0.9, 0, Math.PI * 2);
    ctx.arc(6.6, 0.7, 0.85, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawBearArm(
  ctx: CanvasRenderingContext2D,
  pivotX: number,
  pivotY: number,
  angle: number,
  theme: ThemePalette,
  compact: boolean,
): void {
  const outline = bearOutlineInk(theme);
  ctx.save();
  ctx.translate(pivotX, pivotY);
  ctx.rotate(angle);

  ctx.beginPath();
  ctx.ellipse(4.8, 5.2, 6.2, 8.8, -0.28, 0, Math.PI * 2);
  ctx.fillStyle = theme.belly;
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(3.6, 7.2, 4.6, 5.8, -0.28, 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(theme.wing, 0.7);
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(4.8, 5.2, 6.2, 8.8, -0.28, 0, Math.PI * 2);
  ctx.lineWidth = compact ? 1.45 : 1.75;
  ctx.strokeStyle = outline;
  ctx.stroke();
  ctx.restore();
}

function drawBearTail(
  ctx: CanvasRenderingContext2D,
  theme: ThemePalette,
  compact: boolean,
): void {
  const outline = bearOutlineInk(theme);
  ctx.save();
  ctx.beginPath();
  ctx.arc(-19.5, -12.5, 4.6, 0, Math.PI * 2);
  ctx.fillStyle = theme.belly;
  ctx.fill();
  ctx.lineWidth = compact ? 1.3 : 1.6;
  ctx.strokeStyle = outline;
  ctx.stroke();
  ctx.restore();
}

function drawSmoothBearTorso(
  ctx: CanvasRenderingContext2D,
  theme: ThemePalette,
  squishy: boolean,
  bellyLagX: number,
  bellyLagY: number,
): void {
  const outline = bearOutlineInk(theme);
  const rx = squishy ? 21.8 : 20.4;
  const ry = squishy ? 17.6 : 16.8;

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(0, -19.5, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = theme.belly;
  ctx.fill();

  ctx.save();
  ctx.clip();
  ctx.beginPath();
  ctx.ellipse(-6.5 + bellyLagX * 0.55, -12 + bellyLagY * 0.55, rx * 0.92, ry * 0.86, 0, 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(theme.wing, theme.isDark ? 0.62 : 0.72);
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(4.5 + bellyLagX * 0.4, -22 + bellyLagY * 0.4, rx * 0.74, ry * 0.76, 0, 0, Math.PI * 2);
  ctx.fillStyle = theme.belly;
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  ctx.ellipse(0, -19.5, rx, ry, 0, 0, Math.PI * 2);
  ctx.lineWidth = 1.65;
  ctx.strokeStyle = outline;
  ctx.stroke();
  ctx.restore();
}

function drawBearEar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  theme: ThemePalette,
  compact: boolean,
): void {
  const outline = bearOutlineInk(theme);
  ctx.save();
  ctx.translate(x, y);

  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fillStyle = theme.belly;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(0.4, 0.6, radius * 0.54, 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(theme.tangerine, theme.isDark ? 0.54 : 0.46);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.lineWidth = compact ? 1.45 : 1.75;
  ctx.strokeStyle = outline;
  ctx.stroke();
  ctx.restore();
}

function drawBearHead(
  ctx: CanvasRenderingContext2D,
  theme: ThemePalette,
  compact: boolean,
  bellyLagX: number,
  bellyLagY: number,
  seed: number,
  boilFrame?: BoilFrame,
): void {
  const outline = bearOutlineInk(theme);
  const earR = compact ? 6.0 : 6.4;

  drawBearEar(ctx, -10.5, -55.8, earR, theme, compact);
  drawBearEar(ctx, 12.2, -55.8, earR, theme, compact);

  ctx.save();
  if (compact) {
    ctx.beginPath();
    ctx.ellipse(1.4, -45.4, 16.8, 13.9, 0, 0, Math.PI * 2);
    ctx.fillStyle = theme.belly;
    ctx.fill();

    ctx.save();
    ctx.clip();
    ctx.beginPath();
    ctx.ellipse(-4.8 + bellyLagX * 0.35, -39.5 + bellyLagY * 0.3, 15.5, 11.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(theme.wing, theme.isDark ? 0.56 : 0.65);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(3.5 + bellyLagX * 0.25, -47 + bellyLagY * 0.2, 14.2, 11.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = theme.belly;
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    ctx.ellipse(1.4, -45.4, 16.8, 13.9, 0, 0, Math.PI * 2);
    ctx.lineWidth = 1.65;
    ctx.strokeStyle = outline;
    ctx.stroke();
  } else {
    drawWashShape(
      ctx,
      BEAR_HEAD_OUTLINE,
      theme.wing,
      theme,
      1.6 + bellyLagX * 0.28,
      2.1 + bellyLagY * 0.22,
      theme.isDark ? 0.72 : 0.85,
    );
    const headOpts =
      boilFrame === undefined
        ? {
            closed: true,
            fillStyle: theme.belly,
            strokeStyle: outline,
            lineWidth: 1.9,
            wobble: 0.65,
            stepLength: 11,
            doublePass: true,
            seed: seed + 17,
          }
        : {
            closed: true,
            fillStyle: theme.belly,
            strokeStyle: outline,
            lineWidth: 1.9,
            wobble: 0.65,
            stepLength: 11,
            doublePass: true,
            seed: seed + 17,
            boilFrame,
          };
    drawInkPath(ctx, BEAR_HEAD_OUTLINE, headOpts);

    ctx.beginPath();
    ctx.ellipse(-7.2 + bellyLagX * 0.25, -38.8 + bellyLagY * 0.2, 6.2, 4.6, -0.35, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(theme.wing, theme.isDark ? 0.5 : 0.55);
    ctx.fill();
  }
  ctx.restore();
}

function drawBearFace(
  ctx: CanvasRenderingContext2D,
  mood: CritterMood,
  blink: number,
  theme: ThemePalette,
  compact: boolean,
): void {
  const featureInk = bearFeatureInk(theme);
  const closedEyes = blink > 0.65 || mood === 'sleepy';
  const happyEyes = mood === 'happy' || mood === 'celebrate';
  const eyePositions: readonly { readonly x: number; readonly y: number }[] = [
    { x: -2.6, y: -46.2 },
    { x: 9.6, y: -46.2 },
  ];

  ctx.fillStyle = hexToRgba(theme.tangerine, theme.isDark ? 0.48 : 0.44);
  ctx.beginPath();
  ctx.ellipse(-7.4, -40.8, 3.8, 2.3, 0, 0, Math.PI * 2);
  ctx.ellipse(13.2, -40.8, 3.5, 2.2, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(4.1, -40.2, 6.7, 5.1, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = 1.05;
  ctx.strokeStyle = hexToRgba(theme.wing, 0.95);
  ctx.stroke();

  ctx.lineCap = 'round';
  ctx.strokeStyle = featureInk;

  for (const eye of eyePositions) {
    if (closedEyes) {
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(eye.x, eye.y + 0.5, 2.6, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    } else if (happyEyes) {
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.arc(eye.x, eye.y + 1.5, 2.9, Math.PI * 1.12, Math.PI * 1.88);
      ctx.stroke();
    } else {
      const r = mood === 'alert' ? 3.05 : 2.55;
      ctx.fillStyle = featureInk;
      ctx.beginPath();
      ctx.arc(eye.x, eye.y, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(eye.x + 0.8, eye.y - 0.85, mood === 'alert' ? 1.1 : 0.85, 0, Math.PI * 2);
      ctx.fill();

      if (!compact && mood === 'alert') {
        ctx.beginPath();
        ctx.arc(eye.x - 0.85, eye.y + 0.85, 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  if (mood === 'determined') {
    ctx.lineWidth = 1.75;
    ctx.strokeStyle = featureInk;
    ctx.beginPath();
    ctx.moveTo(-5.6, -50.6);
    ctx.lineTo(0.2, -48.8);
    ctx.moveTo(12.6, -50.6);
    ctx.lineTo(7.2, -48.8);
    ctx.stroke();
  } else if (mood === 'worried') {
    ctx.lineWidth = 1.65;
    ctx.strokeStyle = featureInk;
    ctx.beginPath();
    ctx.moveTo(-5.6, -48.8);
    ctx.lineTo(0.2, -50.6);
    ctx.moveTo(12.4, -48.8);
    ctx.lineTo(7.2, -50.6);
    ctx.stroke();

    if (!compact) {
      ctx.fillStyle = theme.cobalt;
      ctx.beginPath();
      ctx.moveTo(-12.2, -50.8);
      ctx.quadraticCurveTo(-9.4, -46.2, -12.2, -44.8);
      ctx.quadraticCurveTo(-15.0, -46.2, -12.2, -50.8);
      ctx.fill();
    }
  }

  ctx.beginPath();
  ctx.moveTo(1.7, -43.2);
  ctx.quadraticCurveTo(4.3, -44.2, 6.9, -43.2);
  ctx.quadraticCurveTo(6.6, -40.7, 4.3, -40.2);
  ctx.quadraticCurveTo(2.0, -40.7, 1.7, -43.2);
  ctx.closePath();
  ctx.fillStyle = featureInk;
  ctx.fill();

  if (!compact) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.beginPath();
    ctx.ellipse(3.6, -42.6, 1.0, 0.55, -0.2, 0, Math.PI * 2);
    ctx.fill();
  }

  const openMouth = mood === 'celebrate' || mood === 'alert';
  ctx.strokeStyle = featureInk;
  ctx.lineWidth = 1.35;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(4.3, -40.3);
  ctx.lineTo(4.3, -38.6);
  ctx.stroke();

  if (openMouth) {
    ctx.beginPath();
    ctx.arc(4.3, -38.2, 2.35, 0.08 * Math.PI, 0.92 * Math.PI);
    ctx.closePath();
    ctx.fillStyle = theme.tangerine;
    ctx.fill();
    ctx.stroke();
  } else if (mood === 'worried') {
    ctx.beginPath();
    ctx.arc(4.3, -36.5, 2.4, 1.15 * Math.PI, 1.85 * Math.PI);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(2.5, -38.6, 1.85, 0.12 * Math.PI, 0.92 * Math.PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(6.1, -38.6, 1.85, 0.08 * Math.PI, 0.88 * Math.PI);
    ctx.stroke();
  }
}

function drawKeeperScarf(ctx: CanvasRenderingContext2D, theme: ThemePalette): void {
  const outline = bearOutlineInk(theme);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(-14.5, -34.2, 30.5, 6.8, 3.4);
  ctx.fillStyle = theme.cobalt;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = outline;
  ctx.stroke();

  ctx.fillStyle = theme.ochre;
  ctx.fillRect(-5.5, -33.6, 3.8, 5.6);
  ctx.fillRect(5.2, -33.6, 3.8, 5.6);

  ctx.beginPath();
  ctx.moveTo(-10.5, -27.8);
  ctx.lineTo(-15, -16);
  ctx.lineTo(-8.5, -15.5);
  ctx.lineTo(-5.8, -27.8);
  ctx.closePath();
  ctx.fillStyle = theme.cobalt;
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = theme.ochre;
  ctx.fillRect(-13.4, -20.5, 5.2, 2.6);
  ctx.restore();
}

function drawKeeperBeanie(
  ctx: CanvasRenderingContext2D,
  theme: ThemePalette,
  lanternGlow: number,
  compact: boolean,
): void {
  const outline = bearOutlineInk(theme);
  ctx.save();
  ctx.translate(1.0, -56.5);

  ctx.beginPath();
  ctx.arc(0, 0, 9.6, Math.PI, 0);
  ctx.closePath();
  ctx.fillStyle = theme.cobalt;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = outline;
  ctx.stroke();

  ctx.beginPath();
  ctx.rect(-8.6, -5.8, 17.2, 3.1);
  ctx.fillStyle = theme.ochre;
  ctx.fill();

  ctx.beginPath();
  ctx.roundRect(-10.6, -2.2, 21.2, 4.6, 2.3);
  ctx.fillStyle = theme.surface;
  ctx.fill();
  ctx.strokeStyle = outline;
  ctx.lineWidth = 1.45;
  ctx.stroke();

  const glow = Math.max(0.28, Math.min(1, lanternGlow));
  if (!compact) {
    const grad = ctx.createRadialGradient(0, -12.6, 1, 0, -12.6, 15 * glow);
    grad.addColorStop(0, hexToRgba(theme.gold, 0.78 * glow));
    grad.addColorStop(0.55, hexToRgba(theme.ochre, 0.28 * glow));
    grad.addColorStop(1, hexToRgba(theme.ochre, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, -12.6, 15 * glow, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.beginPath();
  ctx.arc(0, -12.6, 3.6, 0, Math.PI * 2);
  ctx.fillStyle = theme.gold;
  ctx.fill();
  ctx.lineWidth = 1.35;
  ctx.strokeStyle = outline;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(-0.8, -13.4, 1.2, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFDF0';
  ctx.fill();

  ctx.restore();
}

function drawKeeperLantern(
  ctx: CanvasRenderingContext2D,
  theme: ThemePalette,
  lanternGlow: number,
  flap: number,
  compact: boolean,
): void {
  const outline = bearOutlineInk(theme);
  const glow = Math.max(0.35, Math.min(1, lanternGlow));
  ctx.save();
  ctx.translate(15.5, -21);
  ctx.rotate(-0.18 + flap * 0.22);

  ctx.strokeStyle = outline;
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(8.5, -4);
  ctx.stroke();

  ctx.save();
  ctx.translate(9.5, 1.5);
  ctx.rotate(-flap * 0.14);

  if (!compact) {
    const grad = ctx.createRadialGradient(0, 5, 1, 0, 5, 15 * glow);
    grad.addColorStop(0, hexToRgba(theme.gold, 0.65 * glow));
    grad.addColorStop(0.55, hexToRgba(theme.ochre, 0.22 * glow));
    grad.addColorStop(1, hexToRgba(theme.ochre, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 5, 15 * glow, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.beginPath();
  ctx.arc(0, -2.5, 2.5, Math.PI, 0);
  ctx.strokeStyle = outline;
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.beginPath();
  ctx.roundRect(-4.6, 0, 9.2, 10.2, 2.2);
  ctx.fillStyle = theme.gold;
  ctx.fill();
  ctx.lineWidth = 1.35;
  ctx.strokeStyle = outline;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 5.1, 2.2, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFDF0';
  ctx.fill();

  ctx.fillStyle = theme.cobalt;
  ctx.fillRect(-5.4, -1.2, 10.8, 2.2);
  ctx.strokeRect(-5.4, -1.2, 10.8, 2.2);
  ctx.fillRect(-5.4, 9.4, 10.8, 2.2);
  ctx.strokeRect(-5.4, 9.4, 10.8, 2.2);
  ctx.restore();

  ctx.restore();
}

function drawBuilderHat(
  ctx: CanvasRenderingContext2D,
  accent: string,
  theme: ThemePalette,
  celebrate: boolean,
): void {
  const outline = bearOutlineInk(theme);
  ctx.save();
  ctx.translate(1.0, -56.5);

  ctx.beginPath();
  ctx.ellipse(1.5, 0.8, 12.2, 3.1, 0.04, 0, Math.PI * 2);
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.lineWidth = 1.45;
  ctx.strokeStyle = outline;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, 9.6, Math.PI, 0);
  ctx.closePath();
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.roundRect(-2.0, -10.5, 4.0, 9.8, 1.8);
  ctx.fillStyle = hexToRgba(theme.surface, 0.5);
  ctx.fill();
  ctx.stroke();

  if (celebrate) {
    ctx.strokeStyle = theme.gold;
    ctx.lineWidth = 1.65;
    ctx.lineCap = 'round';
    const rays: readonly (readonly [number, number, number, number])[] = [
      [-12, -12, -16, -17],
      [0, -14.5, 0, -20],
      [12, -12, 16, -17],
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
  const outline = bearOutlineInk(theme);
  ctx.save();
  ctx.translate(15.5, -22);
  ctx.rotate(-0.18 + flap * 0.25);

  if (prop === 'pickaxe') {
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 5);
    ctx.lineTo(12, -10);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(5.5, -11.5);
    ctx.quadraticCurveTo(13, -13.5, 17.5, -5);
    ctx.strokeStyle = outline;
    ctx.lineWidth = 3.1;
    ctx.stroke();
    ctx.strokeStyle = theme.cobalt;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  } else {
    ctx.rotate(0.38);
    ctx.fillStyle = theme.cobalt;
    ctx.strokeStyle = outline;
    ctx.lineWidth = 1.45;
    ctx.beginPath();
    ctx.roundRect(-2, -11, 6.8, 20, 3);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = theme.ochre;
    ctx.fillRect(-2.5, -1.8, 7.8, 3.0);
    ctx.strokeRect(-2.5, -1.8, 7.8, 3.0);
  }

  ctx.restore();
}

function drawProposerCap(
  ctx: CanvasRenderingContext2D,
  accent: string,
  theme: ThemePalette,
): void {
  const outline = bearOutlineInk(theme);
  ctx.save();
  ctx.translate(1.0, -56.5);

  ctx.beginPath();
  ctx.arc(0, 0, 9.6, Math.PI, 0);
  ctx.closePath();
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = outline;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(2.5, -0.8);
  ctx.quadraticCurveTo(12.5, -1.6, 16.2, 2.2);
  ctx.quadraticCurveTo(8.5, 4.0, 0.8, 1.8);
  ctx.closePath();
  ctx.fillStyle = theme.gold;
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(1.5, -8.2);
  ctx.lineTo(4.0, -4.6);
  ctx.lineTo(1.5, -1.4);
  ctx.lineTo(-1.0, -4.6);
  ctx.closePath();
  ctx.fillStyle = theme.surface;
  ctx.fill();
  ctx.lineWidth = 0.9;
  ctx.stroke();

  ctx.restore();
}

function drawProposerMallet(
  ctx: CanvasRenderingContext2D,
  theme: ThemePalette,
  stampPhase: number,
): void {
  const outline = bearOutlineInk(theme);
  const swing = Math.sin(stampPhase * Math.PI);
  ctx.save();
  ctx.translate(15.5, -23);
  ctx.rotate(-0.52 + swing * 1.12);

  ctx.strokeStyle = outline;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 6);
  ctx.lineTo(13.5, -11.5);
  ctx.stroke();

  ctx.save();
  ctx.translate(14.5, -12.5);
  ctx.rotate(0.68);
  ctx.beginPath();
  ctx.roundRect(-6.8, -5.2, 13.6, 10.4, 3);
  ctx.fillStyle = theme.cobalt;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = outline;
  ctx.stroke();

  ctx.fillStyle = theme.gold;
  ctx.fillRect(-6.8, 2.8, 13.6, 2.6);
  ctx.strokeRect(-6.8, 2.8, 13.6, 2.6);

  ctx.font = `700 8px ${MONO_FONT}`;
  ctx.fillStyle = contrastInkFor(theme.cobalt, theme);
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
  const outline = bearOutlineInk(theme);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(-14.5, -34.2, 30, 6.2, 3.1);
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = outline;
  ctx.stroke();

  ctx.fillStyle = theme.ochre;
  ctx.fillRect(-5, -33.6, 3.6, 5);
  ctx.fillRect(5, -33.6, 3.6, 5);

  ctx.beginPath();
  ctx.moveTo(-10.5, -28.2);
  ctx.lineTo(-14.5, -16.8);
  ctx.lineTo(-8.8, -16.2);
  ctx.lineTo(-6.2, -28.2);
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
  const outline = bearOutlineInk(theme);
  const slipColor = voteSlip === 0 ? theme.cobalt : theme.verdigris;
  ctx.save();
  ctx.translate(19.5, -32 + nodDip * 0.4);
  ctx.rotate(0.12);

  ctx.beginPath();
  ctx.roundRect(-7, -9.5, 14, 16, 2.8);
  ctx.fillStyle = slipColor;
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = outline;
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
  const outline = bearOutlineInk(theme);
  ctx.save();
  ctx.translate(1.2, -55);

  ctx.beginPath();
  ctx.roundRect(-10.5, -3.2, 21, 4.8, 2.4);
  ctx.fillStyle = theme.gold;
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = outline;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(2, -0.8);
  ctx.quadraticCurveTo(13, -1.4, 17.5, 3.0);
  ctx.quadraticCurveTo(9.5, 5.2, 0, 1.8);
  ctx.closePath();
  ctx.fillStyle = hexToRgba(accent, 0.9);
  ctx.fill();
  ctx.stroke();

  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(9.6, -46.2, 4.8, 0, Math.PI * 2);
  ctx.strokeStyle = theme.gold;
  ctx.lineWidth = 1.75;
  ctx.stroke();

  if (!compact) {
    ctx.beginPath();
    ctx.moveTo(13.8, -43.2);
    ctx.quadraticCurveTo(17.2, -35.5, 13.2, -29.5);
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
  const outline = bearOutlineInk(theme);
  ctx.save();
  ctx.translate(16, -23);
  ctx.rotate(-0.2 + flap * 0.2);

  if (ptcSign === 'none') {
    ctx.beginPath();
    ctx.arc(7, -2, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = theme.gold;
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = outline;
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

  ctx.strokeStyle = outline;
  ctx.lineWidth = 2.1;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 5);
  ctx.lineTo(8, -14);
  ctx.stroke();

  ctx.beginPath();
  ctx.roundRect(1, -28, 15, 15, 3.2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 1.45;
  ctx.strokeStyle = outline;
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
  const outline = bearOutlineInk(theme);
  ctx.save();
  ctx.translate(1.0, -56.5);

  ctx.beginPath();
  ctx.arc(0, 0, 9.6, Math.PI, 0);
  ctx.closePath();
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = outline;
  ctx.stroke();

  ctx.fillStyle = theme.ochre;
  ctx.fillRect(-8.6, -5.4, 17.2, 2.8);

  ctx.beginPath();
  ctx.roundRect(-10.6, -2.0, 21.2, 4.6, 2.3);
  ctx.fillStyle = theme.surface;
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, -12.0, 3.5, 0, Math.PI * 2);
  ctx.fillStyle = theme.ochre;
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

type NonBearSpecies = Exclude<MascotSpecies, 'polar-bear'>;

interface SpeciesCoat {
  readonly fur: string;
  readonly furWash: string;
  readonly belly: string;
  readonly paw: string;
  readonly cheek: string;
  readonly earInner: string;
}

const SPECIES_COATS: Readonly<Record<NonBearSpecies, SpeciesCoat>> = {
  hedgehog: {
    fur: '#B99EF5',
    furWash: '#9E81E3',
    belly: '#FFF9F0',
    paw: '#D9CAFA',
    cheek: '#F59CA8',
    earInner: '#FFF2E2',
  },
  shiba: {
    fur: '#F5C99B',
    furWash: '#E6AE78',
    belly: '#FFF4E0',
    paw: '#FFF4E0',
    cheek: '#F59E96',
    earInner: '#F7B7B5',
  },
  bunny: {
    fur: '#FFF8E6',
    furWash: '#F5DA82',
    belly: '#FFFDF5',
    paw: '#FFF8E6',
    cheek: '#F6A5B0',
    earInner: '#F7C6CF',
  },
  finch: {
    fur: '#F7B2A8',
    furWash: '#E69186',
    belly: '#FFF7F4',
    paw: '#F5CF6B',
    cheek: '#F28A88',
    earInner: '#F7B2A8',
  },
  cat: {
    fur: '#F8FBFF',
    furWash: '#D8F2EC',
    belly: '#FFFFFF',
    paw: '#F8FBFF',
    cheek: '#F6A9B6',
    earInner: '#F6BAC4',
  },
  'red-panda': {
    fur: '#EB9A9E',
    furWash: '#D67C85',
    belly: '#FFF6F0',
    paw: '#5C3B47',
    cheek: '#F48B96',
    earInner: '#FFF6F0',
  },
};

function drawSpeciesFoot(
  ctx: CanvasRenderingContext2D,
  species: NonBearSpecies,
  x: number,
  y: number,
  lift: number,
  theme: ThemePalette,
  compact: boolean,
): void {
  const outline = bearOutlineInk(theme);
  const coat = SPECIES_COATS[species];
  ctx.save();
  ctx.translate(x, y - lift);
  ctx.rotate(-lift * 0.045);

  if (species === 'finch') {
    ctx.strokeStyle = outline;
    ctx.lineWidth = compact ? 1.5 : 1.8;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -3.5);
    ctx.lineTo(0.8, 1.5);
    ctx.moveTo(-4.2, 2.2);
    ctx.lineTo(0.8, 1.5);
    ctx.lineTo(5.6, 2.1);
    ctx.moveTo(0.8, 1.5);
    ctx.lineTo(3.2, 3.6);
    ctx.stroke();

    ctx.strokeStyle = coat.paw;
    ctx.lineWidth = compact ? 0.85 : 1.05;
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.ellipse(1.2, 0, 6.8, 4.1, 0.06, 0, Math.PI * 2);
  ctx.fillStyle = coat.paw;
  ctx.fill();

  if (species !== 'red-panda') {
    ctx.beginPath();
    ctx.ellipse(1.2, 1.2, 5.2, 2.0, 0.06, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(coat.furWash, 0.55);
    ctx.fill();
  }

  ctx.beginPath();
  ctx.ellipse(1.2, 0, 6.8, 4.1, 0.06, 0, Math.PI * 2);
  ctx.lineWidth = compact ? 1.45 : 1.75;
  ctx.strokeStyle = outline;
  ctx.stroke();
  ctx.restore();
}

function drawSpeciesArm(
  ctx: CanvasRenderingContext2D,
  species: NonBearSpecies,
  pivotX: number,
  pivotY: number,
  angle: number,
  theme: ThemePalette,
  compact: boolean,
): void {
  const outline = bearOutlineInk(theme);
  const coat = SPECIES_COATS[species];
  ctx.save();
  ctx.translate(pivotX, pivotY);
  ctx.rotate(angle);

  if (species === 'finch') {
    ctx.beginPath();
    ctx.ellipse(4.6, 5.6, 7.2, 10.6, -0.34, 0, Math.PI * 2);
    ctx.fillStyle = coat.fur;
    ctx.fill();

    ctx.beginPath();
    ctx.ellipse(3.6, 8.2, 5.1, 6.4, -0.34, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(coat.furWash, 0.65);
    ctx.fill();

    ctx.beginPath();
    ctx.ellipse(4.6, 5.6, 7.2, 10.6, -0.34, 0, Math.PI * 2);
    ctx.lineWidth = compact ? 1.45 : 1.75;
    ctx.strokeStyle = outline;
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.ellipse(4.5, 5.0, 5.8, 8.2, -0.28, 0, Math.PI * 2);
  ctx.fillStyle = species === 'red-panda' ? coat.paw : coat.fur;
  ctx.fill();

  if (species !== 'red-panda') {
    ctx.beginPath();
    ctx.ellipse(3.4, 6.8, 4.2, 5.4, -0.28, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(coat.furWash, 0.52);
    ctx.fill();
  }

  ctx.beginPath();
  ctx.ellipse(4.5, 5.0, 5.8, 8.2, -0.28, 0, Math.PI * 2);
  ctx.lineWidth = compact ? 1.45 : 1.75;
  ctx.strokeStyle = outline;
  ctx.stroke();
  ctx.restore();
}

function drawSpeciesTail(
  ctx: CanvasRenderingContext2D,
  species: NonBearSpecies,
  theme: ThemePalette,
  compact: boolean,
  flapWave: number,
): void {
  const outline = bearOutlineInk(theme);
  const coat = SPECIES_COATS[species];
  const lw = compact ? 1.35 : 1.65;
  ctx.save();

  switch (species) {
    case 'hedgehog': {
      ctx.beginPath();
      ctx.arc(-19.5, -13, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = coat.furWash;
      ctx.fill();
      ctx.lineWidth = lw;
      ctx.strokeStyle = outline;
      ctx.stroke();
      break;
    }
    case 'shiba': {
      ctx.translate(-16.5, -16.5);
      ctx.rotate(-0.18 + flapWave * 0.14);
      ctx.beginPath();
      ctx.moveTo(0, 4);
      ctx.bezierCurveTo(-13, 2, -16, -12, -5, -14);
      ctx.bezierCurveTo(2, -15, 4, -6, -3, -5);
      ctx.bezierCurveTo(-6, -4, -6, 0, 1, 0);
      ctx.closePath();
      ctx.fillStyle = coat.fur;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(-6.5, -9.2, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = coat.belly;
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(0, 4);
      ctx.bezierCurveTo(-13, 2, -16, -12, -5, -14);
      ctx.bezierCurveTo(2, -15, 4, -6, -3, -5);
      ctx.lineWidth = lw;
      ctx.strokeStyle = outline;
      ctx.stroke();
      break;
    }
    case 'bunny': {
      ctx.translate(-19.5, -13);
      ctx.fillStyle = coat.belly;
      ctx.strokeStyle = outline;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(-2.6, -2.2, 3.4, 0, Math.PI * 2);
      ctx.arc(-2.2, 2.4, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = coat.belly;
      ctx.fill();
      break;
    }
    case 'finch': {
      ctx.translate(-18.5, -14);
      ctx.rotate(flapWave * 0.08);
      ctx.beginPath();
      ctx.moveTo(2, -2);
      ctx.lineTo(-10.5, -7.5);
      ctx.lineTo(-8.5, -1);
      ctx.lineTo(-12, 3);
      ctx.lineTo(1.5, 3.5);
      ctx.closePath();
      ctx.fillStyle = coat.furWash;
      ctx.fill();
      ctx.lineWidth = lw;
      ctx.strokeStyle = outline;
      ctx.stroke();
      break;
    }
    case 'cat': {
      ctx.translate(-16, -12);
      ctx.rotate(flapWave * 0.12);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(-11, -1, -15, -14, -7.5, -20.5);
      ctx.bezierCurveTo(-3.5, -23.5, 0.5, -20.5, -2.5, -16.8);
      ctx.strokeStyle = outline;
      ctx.lineWidth = compact ? 5.6 : 6.4;
      ctx.stroke();

      ctx.strokeStyle = coat.fur;
      ctx.lineWidth = compact ? 3.1 : 3.7;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(-3.8, -18.8, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = coat.furWash;
      ctx.fill();
      break;
    }
    case 'red-panda': {
      ctx.translate(-15.5, -11.5);
      ctx.rotate(-0.1 + flapWave * 0.12);
      ctx.beginPath();
      ctx.ellipse(-9.5, -2.5, 11.5, 6.2, -0.32, 0, Math.PI * 2);
      ctx.fillStyle = coat.fur;
      ctx.fill();

      ctx.save();
      ctx.clip();
      ctx.fillStyle = coat.belly;
      ctx.fillRect(-15.5, -11, 3.6, 18);
      ctx.fillRect(-7.5, -11, 3.6, 18);
      ctx.fillStyle = coat.paw;
      ctx.beginPath();
      ctx.arc(-20.5, 0.5, 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.ellipse(-9.5, -2.5, 11.5, 6.2, -0.32, 0, Math.PI * 2);
      ctx.lineWidth = lw;
      ctx.strokeStyle = outline;
      ctx.stroke();
      break;
    }
    default: {
      const _exhaustive: never = species;
      void _exhaustive;
    }
  }

  ctx.restore();
}

function drawSpeciesTorso(
  ctx: CanvasRenderingContext2D,
  species: NonBearSpecies,
  theme: ThemePalette,
  compact: boolean,
  squishy: boolean,
  bellyLagX: number,
  bellyLagY: number,
  nodDipY: number,
  seed: number,
  boilFrame?: BoilFrame,
): void {
  const outline = bearOutlineInk(theme);
  const coat = SPECIES_COATS[species];

  if (species === 'hedgehog') {
    ctx.save();
    ctx.fillStyle = coat.furWash;
    ctx.strokeStyle = outline;
    ctx.lineWidth = compact ? 1.4 : 1.7;
    const backSpines: readonly (readonly [number, number, number])[] = [
      [-18.5, -27, -2.35],
      [-21.2, -20.5, -2.85],
      [-20.4, -14, -3.35],
    ];
    for (const [sx, sy, rot] of backSpines) {
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(rot);
      ctx.beginPath();
      ctx.moveTo(-4, -3.5);
      ctx.quadraticCurveTo(0, -10.5, 4, -3.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  const rx = species === 'finch' ? 21.8 : squishy ? 21.6 : 20.4;
  const ry = species === 'finch' ? 18.2 : squishy ? 17.4 : 16.8;

  if (compact) {
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(0, -19.5, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = coat.fur;
    ctx.fill();

    ctx.save();
    ctx.clip();
    ctx.beginPath();
    ctx.ellipse(-6.5 + bellyLagX * 0.5, -12.5 + bellyLagY * 0.5, rx * 0.9, ry * 0.85, 0, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(coat.furWash, 0.58);
    ctx.fill();

    ctx.beginPath();
    ctx.ellipse(4.8 + bellyLagX * 0.45, -18.5 + bellyLagY * 0.45, rx * 0.58, ry * 0.68, 0.04, 0, Math.PI * 2);
    ctx.fillStyle = coat.belly;
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    ctx.ellipse(0, -19.5, rx, ry, 0, 0, Math.PI * 2);
    ctx.lineWidth = 1.65;
    ctx.strokeStyle = outline;
    ctx.stroke();
    ctx.restore();
    return;
  }

  drawWashShape(
    ctx,
    BEAR_TORSO_OUTLINE,
    coat.furWash,
    theme,
    2.0 + bellyLagX * 0.3,
    2.2 + bellyLagY * 0.24,
    theme.isDark ? 0.58 : 0.72,
  );
  const bodyOpts =
    boilFrame === undefined
      ? {
          closed: true,
          fillStyle: coat.fur,
          strokeStyle: outline,
          lineWidth: 1.9,
          wobble: 0.7,
          stepLength: 12,
          doublePass: true,
          seed,
        }
      : {
          closed: true,
          fillStyle: coat.fur,
          strokeStyle: outline,
          lineWidth: 1.9,
          wobble: 0.7,
          stepLength: 12,
          doublePass: true,
          seed,
          boilFrame,
        };
  drawInkPath(ctx, BEAR_TORSO_OUTLINE, bodyOpts);

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(
    -6.2 + bellyLagX * 0.5,
    -13 + bellyLagY * 0.45,
    10.5,
    8.2,
    -0.24,
    0,
    Math.PI * 2,
  );
  ctx.fillStyle = hexToRgba(coat.furWash, 0.5);
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(
    4.6 + bellyLagX * 0.55,
    -18 + bellyLagY * 0.48 + nodDipY * 0.2,
    11.4,
    11.8,
    0.04,
    0,
    Math.PI * 2,
  );
  ctx.fillStyle = coat.belly;
  ctx.fill();
  ctx.lineWidth = 1.0;
  ctx.strokeStyle = hexToRgba(coat.furWash, 0.65);
  ctx.stroke();
  ctx.restore();
}

function drawPointedEar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  width: number,
  height: number,
  outerColor: string,
  innerColor: string,
  outline: string,
  compact: boolean,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  ctx.beginPath();
  ctx.moveTo(-width * 0.5, 2.5);
  ctx.quadraticCurveTo(-width * 0.35, -height * 0.65, 0, -height);
  ctx.quadraticCurveTo(width * 0.35, -height * 0.65, width * 0.5, 2.5);
  ctx.closePath();
  ctx.fillStyle = outerColor;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(-width * 0.27, 0.8);
  ctx.quadraticCurveTo(-width * 0.16, -height * 0.45, 0, -height * 0.66);
  ctx.quadraticCurveTo(width * 0.16, -height * 0.45, width * 0.27, 0.8);
  ctx.closePath();
  ctx.fillStyle = innerColor;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(-width * 0.5, 2.5);
  ctx.quadraticCurveTo(-width * 0.35, -height * 0.65, 0, -height);
  ctx.quadraticCurveTo(width * 0.35, -height * 0.65, width * 0.5, 2.5);
  ctx.closePath();
  ctx.lineWidth = compact ? 1.45 : 1.75;
  ctx.strokeStyle = outline;
  ctx.stroke();
  ctx.restore();
}

function drawSpeciesHead(
  ctx: CanvasRenderingContext2D,
  species: NonBearSpecies,
  theme: ThemePalette,
  compact: boolean,
  bellyLagX: number,
  bellyLagY: number,
  nodPhase: number,
  seed: number,
  boilFrame?: BoilFrame,
): void {
  const outline = bearOutlineInk(theme);
  const coat = SPECIES_COATS[species];
  const earBob = Math.sin(nodPhase) * 0.16;

  if (species === 'hedgehog') {
    ctx.save();
    const quillAngles: readonly number[] = [
      -2.75, -2.4, -2.02, -1.65, -1.28, -0.92, -0.58, -0.25,
    ];
    for (let i = 0; i < quillAngles.length; i += 1) {
      const a = quillAngles[i]!;
      const bx = -1 + Math.cos(a) * 16.2;
      const by = -45.5 + Math.sin(a) * 13.8;
      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(a + Math.PI * 0.5);
      ctx.beginPath();
      ctx.moveTo(-4.8, 3);
      ctx.quadraticCurveTo(0, -10.5, 4.8, 3);
      ctx.closePath();
      ctx.fillStyle = i % 2 === 0 ? coat.fur : '#C9B2FF';
      ctx.fill();
      ctx.lineWidth = compact ? 1.35 : 1.65;
      ctx.strokeStyle = outline;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();

    for (const [ex, ey] of [
      [-11.5, -53.5],
      [11.8, -53.8],
    ] as const) {
      ctx.save();
      ctx.translate(ex, ey);
      ctx.beginPath();
      ctx.arc(0, 0, 4.4, 0, Math.PI * 2);
      ctx.fillStyle = coat.furWash;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0.3, 0.4, 2.3, 0, Math.PI * 2);
      ctx.fillStyle = coat.earInner;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, 4.4, 0, Math.PI * 2);
      ctx.lineWidth = compact ? 1.35 : 1.65;
      ctx.strokeStyle = outline;
      ctx.stroke();
      ctx.restore();
    }
  } else if (species === 'shiba') {
    drawPointedEar(ctx, -10.8, -55, -0.34, 11.2, 13.5, coat.fur, coat.earInner, outline, compact);
    drawPointedEar(ctx, 12.2, -55, 0.28, 11.2, 13.5, coat.fur, coat.earInner, outline, compact);
  } else if (species === 'bunny') {
    const drawBunnyEar = (ex: number, ey: number, baseRot: number, flop: number): void => {
      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(baseRot + flop);
      ctx.beginPath();
      ctx.ellipse(0, -11.5, 5.1, 13.8, 0, 0, Math.PI * 2);
      ctx.fillStyle = coat.fur;
      ctx.fill();

      ctx.save();
      ctx.clip();
      ctx.beginPath();
      ctx.ellipse(0, -21, 6.2, 7.2, 0, 0, Math.PI * 2);
      ctx.fillStyle = coat.furWash;
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(0.2, -10.5, 2.6, 8.2, 0, 0, Math.PI * 2);
      ctx.fillStyle = coat.earInner;
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.ellipse(0, -11.5, 5.1, 13.8, 0, 0, Math.PI * 2);
      ctx.lineWidth = compact ? 1.45 : 1.75;
      ctx.strokeStyle = outline;
      ctx.stroke();
      ctx.restore();
    };
    drawBunnyEar(-10.2, -55.5, -0.38, -earBob);
    drawBunnyEar(11.6, -55.5, 0.34, earBob * 1.15);
  } else if (species === 'finch') {
    ctx.save();
    ctx.translate(0.5, -58.5);
    ctx.beginPath();
    ctx.moveTo(-4, 2);
    ctx.quadraticCurveTo(-8, -9.5, -1, -7.5);
    ctx.quadraticCurveTo(2.5, -13, 6.5, -5.5);
    ctx.quadraticCurveTo(3.5, 0, 3, 2);
    ctx.closePath();
    ctx.fillStyle = coat.fur;
    ctx.fill();
    ctx.lineWidth = compact ? 1.35 : 1.65;
    ctx.strokeStyle = outline;
    ctx.stroke();
    ctx.restore();
  } else if (species === 'cat') {
    drawPointedEar(ctx, -10.6, -55.2, -0.3, 10.6, 13.8, coat.fur, coat.earInner, outline, compact);
    drawPointedEar(ctx, 12.2, -55.2, 0.26, 10.6, 13.8, coat.fur, coat.earInner, outline, compact);
  } else if (species === 'red-panda') {
    for (const [ex, ey] of [
      [-11.2, -55.8],
      [12.4, -55.8],
    ] as const) {
      ctx.save();
      ctx.translate(ex, ey);
      ctx.beginPath();
      ctx.arc(0, 0, 6.2, 0, Math.PI * 2);
      ctx.fillStyle = coat.paw;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0.4, 0.5, 3.9, 0, Math.PI * 2);
      ctx.fillStyle = coat.earInner;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, 6.2, 0, Math.PI * 2);
      ctx.lineWidth = compact ? 1.45 : 1.75;
      ctx.strokeStyle = outline;
      ctx.stroke();
      ctx.restore();
    }
  }

  ctx.save();
  if (compact) {
    ctx.beginPath();
    ctx.ellipse(1.4, -45.4, 16.8, 13.9, 0, 0, Math.PI * 2);
    ctx.fillStyle = coat.fur;
    ctx.fill();

    ctx.save();
    ctx.clip();
    ctx.beginPath();
    ctx.ellipse(-4.8 + bellyLagX * 0.35, -39.5 + bellyLagY * 0.3, 15.2, 11.4, 0, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(coat.furWash, 0.56);
    ctx.fill();
    if (species === 'hedgehog' || species === 'shiba' || species === 'red-panda') {
      ctx.beginPath();
      ctx.ellipse(4.2, -41.5, 13.2, 9.6, 0, 0, Math.PI * 2);
      ctx.fillStyle = coat.belly;
      ctx.fill();
    }
    ctx.restore();

    ctx.beginPath();
    ctx.ellipse(1.4, -45.4, 16.8, 13.9, 0, 0, Math.PI * 2);
    ctx.lineWidth = 1.65;
    ctx.strokeStyle = outline;
    ctx.stroke();
  } else {
    drawWashShape(
      ctx,
      BEAR_HEAD_OUTLINE,
      coat.furWash,
      theme,
      1.6 + bellyLagX * 0.26,
      2.0 + bellyLagY * 0.2,
      theme.isDark ? 0.56 : 0.72,
    );
    const headOpts =
      boilFrame === undefined
        ? {
            closed: true,
            fillStyle: coat.fur,
            strokeStyle: outline,
            lineWidth: 1.85,
            wobble: 0.62,
            stepLength: 11,
            doublePass: true,
            seed: seed + 17,
          }
        : {
            closed: true,
            fillStyle: coat.fur,
            strokeStyle: outline,
            lineWidth: 1.85,
            wobble: 0.62,
            stepLength: 11,
            doublePass: true,
            seed: seed + 17,
            boilFrame,
          };
    drawInkPath(ctx, BEAR_HEAD_OUTLINE, headOpts);

    if (species === 'hedgehog') {
      ctx.beginPath();
      ctx.ellipse(3.6, -42.2, 13.4, 10.2, 0, 0, Math.PI * 2);
      ctx.fillStyle = coat.belly;
      ctx.fill();
    } else if (species === 'shiba') {
      ctx.beginPath();
      ctx.ellipse(3.6, -40.2, 13.6, 8.8, 0, 0, Math.PI * 2);
      ctx.fillStyle = coat.belly;
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(-13.8, -41.2, 4.2, 3.0, -0.2, 0, Math.PI * 2);
      ctx.ellipse(16.6, -41.2, 4.0, 2.8, 0.2, 0, Math.PI * 2);
      ctx.fillStyle = coat.belly;
      ctx.fill();
    } else if (species === 'cat') {
      ctx.beginPath();
      ctx.ellipse(-7.8, -39.2, 6.2, 4.4, -0.3, 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba(coat.furWash, 0.72);
      ctx.fill();
    } else if (species === 'red-panda') {
      ctx.beginPath();
      ctx.ellipse(3.6, -39.8, 12.6, 7.6, 0, 0, Math.PI * 2);
      ctx.fillStyle = coat.belly;
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.ellipse(-7.2 + bellyLagX * 0.25, -38.8 + bellyLagY * 0.2, 6.2, 4.6, -0.35, 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba(coat.furWash, 0.55);
      ctx.fill();
    }
  }

  if (species === 'red-panda') {
    ctx.beginPath();
    ctx.roundRect(-13.2, -54.8, 28.8, 3.8, 1.9);
    ctx.fillStyle = '#E35B6E';
    ctx.fill();
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = outline;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-13.2, -53.2);
    ctx.lineTo(-19.5, -55.4);
    ctx.lineTo(-17.8, -50.6);
    ctx.closePath();
    ctx.fillStyle = '#E35B6E';
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();
}

function drawSpeciesFace(
  ctx: CanvasRenderingContext2D,
  species: NonBearSpecies,
  mood: CritterMood,
  blink: number,
  theme: ThemePalette,
  compact: boolean,
): void {
  const featureInk = bearFeatureInk(theme);
  const coat = SPECIES_COATS[species];
  const closedEyes = blink > 0.65 || mood === 'sleepy';
  const happyEyes = mood === 'happy' || mood === 'celebrate';
  const eyePositions: readonly { readonly x: number; readonly y: number }[] = [
    { x: -2.6, y: -46.2 },
    { x: 9.6, y: -46.2 },
  ];

  ctx.fillStyle = hexToRgba(coat.cheek, theme.isDark ? 0.52 : 0.46);
  ctx.beginPath();
  ctx.ellipse(-7.4, -40.8, 3.8, 2.3, 0, 0, Math.PI * 2);
  ctx.ellipse(13.2, -40.8, 3.5, 2.2, 0, 0, Math.PI * 2);
  ctx.fill();

  if (species === 'red-panda') {
    ctx.fillStyle = coat.belly;
    ctx.beginPath();
    ctx.ellipse(-2.8, -50.2, 2.2, 1.35, -0.2, 0, Math.PI * 2);
    ctx.ellipse(9.8, -50.2, 2.2, 1.35, 0.2, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.lineCap = 'round';
  ctx.strokeStyle = featureInk;

  for (const eye of eyePositions) {
    if (closedEyes) {
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(eye.x, eye.y + 0.5, 2.6, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    } else if (happyEyes) {
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.arc(eye.x, eye.y + 1.5, 2.9, Math.PI * 1.12, Math.PI * 1.88);
      ctx.stroke();
    } else if (species === 'cat') {
      const r = mood === 'alert' ? 3.55 : 3.2;
      ctx.fillStyle = '#4BD6B4';
      ctx.beginPath();
      ctx.arc(eye.x, eye.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 1.05;
      ctx.strokeStyle = featureInk;
      ctx.stroke();

      ctx.fillStyle = featureInk;
      ctx.beginPath();
      ctx.ellipse(eye.x, eye.y, r * 0.44, r * 0.68, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(eye.x + 1.0, eye.y - 1.0, 1.05, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const r = mood === 'alert' ? 3.05 : 2.55;
      ctx.fillStyle = featureInk;
      ctx.beginPath();
      ctx.arc(eye.x, eye.y, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(eye.x + 0.8, eye.y - 0.85, mood === 'alert' ? 1.1 : 0.85, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (mood === 'determined') {
    ctx.lineWidth = 1.75;
    ctx.strokeStyle = featureInk;
    ctx.beginPath();
    ctx.moveTo(-5.6, -50.6);
    ctx.lineTo(0.2, -48.8);
    ctx.moveTo(12.6, -50.6);
    ctx.lineTo(7.2, -48.8);
    ctx.stroke();
  } else if (mood === 'worried') {
    ctx.lineWidth = 1.65;
    ctx.strokeStyle = featureInk;
    ctx.beginPath();
    ctx.moveTo(-5.6, -48.8);
    ctx.lineTo(0.2, -50.6);
    ctx.moveTo(12.4, -48.8);
    ctx.lineTo(7.2, -50.6);
    ctx.stroke();

    if (!compact) {
      ctx.fillStyle = theme.cobalt;
      ctx.beginPath();
      ctx.moveTo(-12.2, -50.8);
      ctx.quadraticCurveTo(-9.4, -46.2, -12.2, -44.8);
      ctx.quadraticCurveTo(-15.0, -46.2, -12.2, -50.8);
      ctx.fill();
    }
  }

  if (species === 'finch') {
    const openBeak = mood === 'celebrate' || mood === 'alert';
    ctx.beginPath();
    ctx.moveTo(1.2, -43.5);
    ctx.lineTo(8.2, -41.4);
    ctx.lineTo(1.6, -39.2);
    ctx.closePath();
    ctx.fillStyle = '#F5CF6B';
    ctx.fill();
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = featureInk;
    ctx.stroke();

    if (openBeak) {
      ctx.beginPath();
      ctx.moveTo(1.8, -39.4);
      ctx.lineTo(6.8, -38.0);
      ctx.lineTo(2.4, -36.8);
      ctx.closePath();
      ctx.fillStyle = '#E8A84C';
      ctx.fill();
      ctx.stroke();
    }
    return;
  }

  if (species === 'cat') {
    ctx.strokeStyle = hexToRgba(featureInk, 0.7);
    ctx.lineWidth = 1.0;
    const whiskers: readonly (readonly [number, number, number, number])[] = [
      [-9.5, -42.2, -16.8, -43.5],
      [-9.5, -40.4, -17.2, -40.6],
      [-9.5, -38.6, -16.4, -37.5],
      [14.2, -42.2, 21.2, -43.5],
      [14.2, -40.4, 21.6, -40.6],
      [14.2, -38.6, 20.8, -37.5],
    ];
    for (const [x0, y0, x1, y1] of whiskers) {
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
  }

  if (species === 'bunny' || species === 'cat') {
    ctx.beginPath();
    ctx.moveTo(2.3, -43.2);
    ctx.lineTo(6.1, -43.2);
    ctx.lineTo(4.2, -40.8);
    ctx.closePath();
    ctx.fillStyle = '#F299A6';
    ctx.fill();
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = featureInk;
    ctx.stroke();
  } else if (species === 'hedgehog') {
    ctx.beginPath();
    ctx.ellipse(4.4, -41.4, 3.8, 2.8, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(4.8, -42.2, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = featureInk;
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(1.8, -43.2);
    ctx.quadraticCurveTo(4.3, -44.1, 6.8, -43.2);
    ctx.quadraticCurveTo(6.4, -40.8, 4.3, -40.3);
    ctx.quadraticCurveTo(2.2, -40.8, 1.8, -43.2);
    ctx.closePath();
    ctx.fillStyle = featureInk;
    ctx.fill();
  }

  const openMouth = mood === 'celebrate' || mood === 'alert';
  ctx.strokeStyle = featureInk;
  ctx.lineWidth = 1.3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(4.2, -40.6);
  ctx.lineTo(4.2, -38.7);
  ctx.stroke();

  if (openMouth) {
    ctx.beginPath();
    ctx.arc(4.2, -38.3, 2.3, 0.08 * Math.PI, 0.92 * Math.PI);
    ctx.closePath();
    ctx.fillStyle = '#F497A6';
    ctx.fill();
    ctx.stroke();
  } else if (mood === 'worried') {
    ctx.beginPath();
    ctx.arc(4.2, -36.5, 2.3, 1.15 * Math.PI, 1.85 * Math.PI);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(2.4, -38.6, 1.85, 0.12 * Math.PI, 0.92 * Math.PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(6.0, -38.6, 1.85, 0.08 * Math.PI, 0.88 * Math.PI);
    ctx.stroke();
  }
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
  const species: MascotSpecies = state.species ?? 'polar-bear';
  const nod = computeNodOffset(nodPhase);
  const outline = bearOutlineInk(theme);

  const waddleRock = Math.sin(walkPhase) * 0.055;
  const leftFootLift = Math.max(0, Math.sin(walkPhase)) * 3.8;
  const rightFootLift = Math.max(0, -Math.sin(walkPhase)) * 3.8;
  const flapWave = Math.sin(flapPhase);
  const backArmAngle = 0.25 + flapWave * 0.36;
  const frontArmAngle =
    mood === 'celebrate'
      ? -1.25 - Math.abs(flapWave) * 0.35
      : -0.22 - flapWave * 0.34;

  ctx.save();
  ctx.translate(state.x, state.y);
  ctx.scale(scale, scale);

  const shadowScale = Math.max(0.45, 1 - hopHeight * 0.015);
  ctx.fillStyle = hexToRgba(
    theme.isDark ? '#080D1A' : theme.cobalt,
    theme.isDark ? 0.38 : 0.18,
  );
  ctx.beginPath();
  ctx.ellipse(0, 2, 19.5 * shadowScale, 5.4 * shadowScale, 0, 0, Math.PI * 2);
  ctx.fill();

  if (state.highlighted === true) {
    ctx.beginPath();
    ctx.ellipse(0, 2, 24.5, 7.2, 0, 0, Math.PI * 2);
    ctx.strokeStyle = theme.cobalt;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.scale(facing, 1);
  ctx.translate(0, -hopHeight);

  if (theme.isDark && !compact) {
    const aura = ctx.createRadialGradient(0, -32, 8, 0, -32, 34);
    aura.addColorStop(0, hexToRgba(theme.cobalt, 0.22));
    aura.addColorStop(1, hexToRgba(theme.cobalt, 0));
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, -32, 34, 0, Math.PI * 2);
    ctx.fill();
  }

  if (species === 'polar-bear') {
    drawBearFoot(ctx, -7.2, -2.5, leftFootLift, theme, compact);
    drawBearFoot(ctx, 7.2, -2.5, rightFootLift, theme, compact);
  } else {
    drawSpeciesFoot(ctx, species, -7.2, -2.5, leftFootLift, theme, compact);
    drawSpeciesFoot(ctx, species, 7.2, -2.5, rightFootLift, theme, compact);
  }

  ctx.save();
  ctx.translate(0, -6);
  ctx.rotate(lean + waddleRock);
  ctx.translate(0, 6);

  if (species === 'polar-bear') {
    drawBearTail(ctx, theme, compact);
    drawBearArm(ctx, -16, -27, backArmAngle, theme, compact);
  } else {
    drawSpeciesTail(ctx, species, theme, compact, flapWave);
    drawSpeciesArm(ctx, species, -16, -27, backArmAngle, theme, compact);
  }

  if (species !== 'polar-bear') {
    drawSpeciesTorso(
      ctx,
      species,
      theme,
      compact,
      state.role === 'attester',
      bellyLagX,
      bellyLagY,
      nod.dipY,
      seed,
      state.boilFrame,
    );
  } else if (compact) {
    drawSmoothBearTorso(
      ctx,
      theme,
      state.role === 'attester',
      bellyLagX,
      bellyLagY,
    );
  } else {
    drawWashShape(
      ctx,
      BEAR_TORSO_OUTLINE,
      theme.wing,
      theme,
      2.0 + bellyLagX * 0.32,
      2.2 + bellyLagY * 0.25,
      theme.isDark ? 0.72 : 0.88,
    );
    const bodyOptions =
      state.boilFrame === undefined
        ? {
            closed: true,
            fillStyle: theme.belly,
            strokeStyle: outline,
            lineWidth: 1.95,
            wobble: 0.72,
            stepLength: 12,
            doublePass: true,
            seed,
          }
        : {
            closed: true,
            fillStyle: theme.belly,
            strokeStyle: outline,
            lineWidth: 1.95,
            wobble: 0.72,
            stepLength: 12,
            doublePass: true,
            seed,
            boilFrame: state.boilFrame,
          };
    drawInkPath(ctx, BEAR_TORSO_OUTLINE, bodyOptions);

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(
      -5.8 + bellyLagX * 0.55,
      -12.5 + bellyLagY * 0.45,
      11.5,
      8.5,
      -0.25,
      0,
      Math.PI * 2,
    );
    ctx.fillStyle = hexToRgba(theme.wing, theme.isDark ? 0.58 : 0.65);
    ctx.fill();

    ctx.beginPath();
    ctx.ellipse(
      4.5 + bellyLagX * 0.6,
      -18 + bellyLagY * 0.5 + nod.dipY * 0.2,
      11.2,
      11.6,
      0.04,
      0,
      Math.PI * 2,
    );
    ctx.fillStyle = theme.belly;
    ctx.fill();
    ctx.lineWidth = 1.05;
    ctx.strokeStyle = hexToRgba(theme.wing, 0.9);
    ctx.stroke();
    ctx.restore();
  }

  if (state.role === 'keeper') {
    drawKeeperScarf(ctx, theme);
  } else if (state.role === 'attester') {
    drawAttesterScarf(ctx, accent, theme);
  }

  ctx.save();
  ctx.translate(0, -34);
  ctx.rotate(nod.pitch);
  ctx.translate(0, 34 + nod.dipY);

  if (species === 'polar-bear') {
    drawBearHead(
      ctx,
      theme,
      compact,
      bellyLagX,
      bellyLagY,
      seed,
      state.boilFrame,
    );
    drawBearFace(ctx, mood, blink, theme, compact);
  } else {
    drawSpeciesHead(
      ctx,
      species,
      theme,
      compact,
      bellyLagX,
      bellyLagY,
      nodPhase,
      seed,
      state.boilFrame,
    );
    drawSpeciesFace(ctx, species, mood, blink, theme, compact);
  }

  switch (state.role) {
    case 'keeper':
      drawKeeperBeanie(ctx, theme, state.lanternGlow ?? 0.85, compact);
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

  if (species === 'polar-bear') {
    drawBearArm(ctx, 10.5, -26.5, frontArmAngle, theme, compact);
  } else {
    drawSpeciesArm(ctx, species, 10.5, -26.5, frontArmAngle, theme, compact);
  }

  switch (state.role) {
    case 'keeper':
      drawKeeperLantern(ctx, theme, state.lanternGlow ?? 0.85, flapWave, compact);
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
  const accent = accentColor ?? theme.cobalt;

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
