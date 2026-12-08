import { contrastInkFor, hexToRgba, type ThemeId, type ThemePalette } from './themes.ts';

export interface Point {
  readonly x: number;
  readonly y: number;
}

export type BoilFrame = 0 | 1 | 2;

export const MONO_FONT =
  '"JetBrains Mono", "IBM Plex Mono", ui-monospace, monospace';

export interface InkPathOptions {
  readonly seed?: number;
  readonly boilFrame?: BoilFrame;
  readonly wobble?: number;
  readonly stepLength?: number;
  readonly lineWidth?: number;
  readonly strokeStyle?: string;
  readonly fillStyle?: string;
  readonly closed?: boolean;
  readonly doublePass?: boolean;
  readonly alpha?: number;
  readonly dash?: readonly number[];
}

export interface InkRectOptions extends InkPathOptions {
  readonly radius?: number;
  readonly washColor?: string;
  readonly washAlpha?: number;
  readonly washOffsetX?: number;
  readonly washOffsetY?: number;
  readonly theme?: ThemePalette;
}

export interface CircuitRailOptions {
  readonly color?: string;
  readonly pulseColor?: string;
  readonly lineWidth?: number;
  readonly active?: boolean;
  readonly pulseProgress?: number;
  readonly beadCount?: number;
  readonly pinRadius?: number;
  readonly dashed?: boolean;
  readonly alpha?: number;
}

export interface StenciledTagOptions {
  readonly bgColor?: string;
  readonly textColor?: string;
  readonly borderColor?: string;
  readonly fontSize?: number;
  readonly paddingX?: number;
  readonly paddingY?: number;
  readonly chamfer?: number;
  readonly align?: 'left' | 'center' | 'right';
  readonly bold?: boolean;
  readonly dotColor?: string;
  readonly alpha?: number;
}

export interface TagMetrics {
  readonly width: number;
  readonly height: number;
}

const BAYER_4X4: readonly number[] = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
] as const;

const MAX_DITHER_CACHE = 256;

const paperTileCache = new Map<ThemeId, HTMLCanvasElement>();
const paperPatternCache = new WeakMap<
  CanvasRenderingContext2D,
  Map<ThemeId, CanvasPattern | null>
>();
const ditherPatternCache = new WeakMap<
  CanvasRenderingContext2D,
  Map<string, CanvasPattern | null>
>();

export function hashSeed(input: string | number): number {
  if (typeof input === 'number') {
    let x = Math.trunc(input) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
    return (x ^ (x >>> 16)) >>> 0;
  }
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getBoilFrame(timeSeconds: number, fps = 8): BoilFrame {
  const index = Math.floor(Math.max(0, timeSeconds) * fps) % 3;
  if (index === 1) {
    return 1;
  }
  if (index === 2) {
    return 2;
  }
  return 0;
}

export function mixSeed(baseSeed: number, boilFrame?: BoilFrame): number {
  if (boilFrame === undefined) {
    return baseSeed >>> 0;
  }
  return hashSeed((baseSeed >>> 0) ^ Math.imul(boilFrame + 1, 0x9e3779b1));
}

function createOffscreenCanvas(
  width: number,
  height: number,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function buildPaperTile(theme: ThemePalette): HTMLCanvasElement | null {
  const cached = paperTileCache.get(theme.id);
  if (cached !== undefined) {
    return cached;
  }

  const size = 256;
  const tile = createOffscreenCanvas(size, size);
  if (tile === null) {
    return null;
  }
  const g = tile.getContext('2d');
  if (g === null) {
    return null;
  }

  const rng = mulberry32(hashSeed(`paper-${theme.id}`));

  g.fillStyle = theme.bg;
  g.fillRect(0, 0, size, size);

  const cloudCount = theme.isDark ? 14 : 22;
  for (let i = 0; i < cloudCount; i += 1) {
    const cx = rng() * size;
    const cy = rng() * size;
    const radius = 28 + rng() * 58;
    const tint = theme.isDark
      ? i % 3 === 0
        ? theme.cobalt
        : i % 3 === 1
          ? theme.plum
          : theme.surfaceAlt
      : i % 4 === 0
        ? theme.cobalt
        : i % 2 === 0
          ? theme.bgWarm
          : theme.surfaceAlt;
    const peakAlpha = theme.isDark
      ? i % 3 === 2
        ? 0.16
        : 0.08
      : i % 4 === 0
        ? 0.065
        : 0.24;

    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const px = cx + ox;
        const py = cy + oy;
        if (
          px + radius < 0 ||
          px - radius > size ||
          py + radius < 0 ||
          py - radius > size
        ) {
          continue;
        }
        const grad = g.createRadialGradient(px, py, 2, px, py, radius);
        grad.addColorStop(0, hexToRgba(tint, peakAlpha));
        grad.addColorStop(1, hexToRgba(tint, 0));
        g.fillStyle = grad;
        g.beginPath();
        g.arc(px, py, radius, 0, Math.PI * 2);
        g.fill();
      }
    }
  }

  if (theme.isDark) {
    g.lineWidth = 1;
    g.strokeStyle = hexToRgba(theme.cobalt, 0.055);
    g.beginPath();
    for (let p = 0; p < size; p += 16) {
      g.moveTo(p + 0.5, 0);
      g.lineTo(p + 0.5, size);
      g.moveTo(0, p + 0.5);
      g.lineTo(size, p + 0.5);
    }
    g.stroke();

    g.strokeStyle = hexToRgba(theme.cobalt, 0.12);
    g.beginPath();
    for (let p = 0; p < size; p += 64) {
      g.moveTo(p + 0.5, 0);
      g.lineTo(p + 0.5, size);
      g.moveTo(0, p + 0.5);
      g.lineTo(size, p + 0.5);
    }
    g.stroke();

    g.strokeStyle = hexToRgba(theme.plum, 0.2);
    for (let x = 0; x < size; x += 64) {
      for (let y = 0; y < size; y += 64) {
        g.beginPath();
        g.moveTo(x - 3.5, y + 0.5);
        g.lineTo(x + 4.5, y + 0.5);
        g.moveTo(x + 0.5, y - 3.5);
        g.lineTo(x + 0.5, y + 4.5);
        g.stroke();
      }
    }

    for (let i = 0; i < 150; i += 1) {
      const fx = rng() * size;
      const fy = rng() * size;
      const r = 0.6 + rng() * 1.1;
      const starTint = i % 4 === 0 ? theme.cobalt : i % 5 === 0 ? theme.plum : theme.ink;
      g.fillStyle = hexToRgba(starTint, 0.08 + rng() * 0.18);
      g.beginPath();
      g.arc(fx, fy, r * 0.65, 0, Math.PI * 2);
      g.fill();
    }
  } else {
    for (let i = 0; i < 160; i += 1) {
      const fx = rng() * size;
      const fy = rng() * size;
      const speck = 0.7 + rng() * 1.3;
      g.fillStyle = hexToRgba(
        i % 3 === 0 ? theme.surface : i % 3 === 1 ? theme.cobalt : theme.taupe,
        i % 3 === 0 ? 0.45 + rng() * 0.25 : 0.04 + rng() * 0.045,
      );
      g.beginPath();
      g.arc(fx, fy, speck * 0.55, 0, Math.PI * 2);
      g.fill();
    }

    g.lineCap = 'round';
    for (let i = 0; i < 42; i += 1) {
      const fx = rng() * size;
      const fy = rng() * size;
      const angle = rng() * Math.PI * 2;
      const len = 5 + rng() * 11;
      const bend = (rng() - 0.5) * 3.5;
      const ex = fx + Math.cos(angle) * len;
      const ey = fy + Math.sin(angle) * len;
      const cx = (fx + ex) * 0.5 - Math.sin(angle) * bend;
      const cy = (fy + ey) * 0.5 + Math.cos(angle) * bend;

      g.strokeStyle = hexToRgba(
        i % 2 === 0 ? theme.cobalt : theme.taupe,
        0.032 + rng() * 0.035,
      );
      g.lineWidth = 0.5 + rng() * 0.4;

      for (const ox of [-size, 0, size]) {
        for (const oy of [-size, 0, size]) {
          const sx = fx + ox;
          const sy = fy + oy;
          if (sx < -20 || sx > size + 20 || sy < -20 || sy > size + 20) {
            continue;
          }
          g.beginPath();
          g.moveTo(sx, sy);
          g.quadraticCurveTo(cx + ox, cy + oy, ex + ox, ey + oy);
          g.stroke();
        }
      }
    }
  }

  paperTileCache.set(theme.id, tile);
  return tile;
}

export function createPaperPattern(
  ctx: CanvasRenderingContext2D,
  theme: ThemePalette,
): CanvasPattern | null {
  let byTheme = paperPatternCache.get(ctx);
  if (byTheme === undefined) {
    byTheme = new Map<ThemeId, CanvasPattern | null>();
    paperPatternCache.set(ctx, byTheme);
  }
  const existing = byTheme.get(theme.id);
  if (existing !== undefined) {
    return existing;
  }

  const tile = buildPaperTile(theme);
  const pattern = tile === null ? null : ctx.createPattern(tile, 'repeat');
  byTheme.set(theme.id, pattern);
  return pattern;
}

export function buildWobblyPoints(
  points: readonly Point[],
  closed: boolean,
  wobble: number,
  stepLength: number,
  seed: number,
): readonly Point[] {
  if (points.length < 2) {
    return points;
  }

  const rng = mulberry32(seed);
  const safeStep = Math.max(4, stepLength);
  const out: Point[] = [];
  const segCount = closed ? points.length : points.length - 1;

  for (let i = 0; i < segCount; i += 1) {
    const p0 = points[i];
    const p1 = points[(i + 1) % points.length];
    if (p0 === undefined || p1 === undefined) {
      continue;
    }

    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.001) {
      continue;
    }

    const nx = -dy / dist;
    const ny = dx / dist;
    const steps = Math.max(1, Math.round(dist / safeStep));

    for (let s = 0; s < steps; s += 1) {
      const t = s / steps;
      const endFade = s === 0 ? 0.35 : 1;
      const offset = (rng() - 0.5) * 2 * wobble * endFade;
      const along = (rng() - 0.5) * wobble * 0.25 * endFade;
      out.push({
        x: p0.x + dx * t + nx * offset + (dx / dist) * along,
        y: p0.y + dy * t + ny * offset + (dy / dist) * along,
      });
    }
  }

  if (!closed) {
    const last = points[points.length - 1];
    if (last !== undefined) {
      out.push({
        x: last.x + (rng() - 0.5) * wobble * 0.4,
        y: last.y + (rng() - 0.5) * wobble * 0.4,
      });
    }
  }

  return out;
}

function traceSmoothPolyline(
  ctx: CanvasRenderingContext2D,
  points: readonly Point[],
  closed: boolean,
): void {
  const first = points[0];
  if (first === undefined) {
    return;
  }
  if (points.length === 1) {
    ctx.beginPath();
    ctx.moveTo(first.x, first.y);
    return;
  }
  if (points.length === 2) {
    const second = points[1]!;
    ctx.beginPath();
    ctx.moveTo(first.x, first.y);
    ctx.lineTo(second.x, second.y);
    if (closed) {
      ctx.closePath();
    }
    return;
  }

  ctx.beginPath();
  if (closed) {
    const last = points[points.length - 1]!;
    const startMidX = (last.x + first.x) * 0.5;
    const startMidY = (last.y + first.y) * 0.5;
    ctx.moveTo(startMidX, startMidY);
    for (let i = 0; i < points.length; i += 1) {
      const curr = points[i]!;
      const next = points[(i + 1) % points.length]!;
      const midX = (curr.x + next.x) * 0.5;
      const midY = (curr.y + next.y) * 0.5;
      ctx.quadraticCurveTo(curr.x, curr.y, midX, midY);
    }
    ctx.closePath();
    return;
  }

  ctx.moveTo(first.x, first.y);
  for (let i = 1; i < points.length - 1; i += 1) {
    const curr = points[i]!;
    const next = points[i + 1]!;
    const midX = (curr.x + next.x) * 0.5;
    const midY = (curr.y + next.y) * 0.5;
    ctx.quadraticCurveTo(curr.x, curr.y, midX, midY);
  }
  const end = points[points.length - 1]!;
  ctx.lineTo(end.x, end.y);
}

export function drawInkPath(
  ctx: CanvasRenderingContext2D,
  points: readonly Point[],
  options: InkPathOptions = {},
): void {
  if (points.length < 2) {
    return;
  }

  const closed = options.closed ?? false;
  const wobble = options.wobble ?? 1.15;
  const stepLength = options.stepLength ?? 14;
  const lineWidth = options.lineWidth ?? 2;
  const doublePass = options.doublePass ?? true;
  const baseSeed = options.seed ?? 1337;
  const effectiveSeed = mixSeed(baseSeed, options.boilFrame);

  const primary = buildWobblyPoints(
    points,
    closed,
    wobble,
    stepLength,
    effectiveSeed,
  );

  ctx.save();
  if (options.alpha !== undefined) {
    ctx.globalAlpha *= options.alpha;
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (options.dash !== undefined && options.dash.length > 0) {
    ctx.setLineDash([...options.dash]);
  }

  traceSmoothPolyline(ctx, primary, closed);

  if (options.fillStyle !== undefined) {
    ctx.fillStyle = options.fillStyle;
    ctx.fill();
  }

  if (options.strokeStyle !== undefined && lineWidth > 0) {
    ctx.strokeStyle = options.strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.stroke();

    if (doublePass) {
      const whisper = buildWobblyPoints(
        points,
        closed,
        wobble * 1.15,
        stepLength * 1.1,
        hashSeed(effectiveSeed ^ 0x517cc1b7),
      );
      ctx.globalAlpha *= 0.44;
      ctx.lineWidth = Math.max(0.75, lineWidth * 0.55);
      traceSmoothPolyline(ctx, whisper, closed);
      ctx.stroke();
    }
  }

  ctx.restore();
}

export function buildRoundedRectPoints(
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): readonly Point[] {
  const r = Math.max(0, Math.min(radius, Math.abs(w) * 0.5, Math.abs(h) * 0.5));
  if (r < 1) {
    return [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ];
  }

  const pts: Point[] = [];
  const arcSteps = 4;
  const corners: readonly {
    readonly cx: number;
    readonly cy: number;
    readonly start: number;
    readonly end: number;
  }[] = [
    { cx: x + w - r, cy: y + r, start: -Math.PI * 0.5, end: 0 },
    { cx: x + w - r, cy: y + h - r, start: 0, end: Math.PI * 0.5 },
    { cx: x + r, cy: y + h - r, start: Math.PI * 0.5, end: Math.PI },
    { cx: x + r, cy: y + r, start: Math.PI, end: Math.PI * 1.5 },
  ];

  for (const corner of corners) {
    for (let i = 0; i <= arcSteps; i += 1) {
      const a = corner.start + ((corner.end - corner.start) * i) / arcSteps;
      pts.push({
        x: corner.cx + Math.cos(a) * r,
        y: corner.cy + Math.sin(a) * r,
      });
    }
  }

  return pts;
}

export function drawWashShape(
  ctx: CanvasRenderingContext2D,
  points: readonly Point[],
  fillColor: string,
  theme: ThemePalette,
  offsetX = 2.1,
  offsetY = 2.4,
  alpha?: number,
): void {
  if (points.length < 3) {
    return;
  }

  ctx.save();
  ctx.globalCompositeOperation = theme.washBlend;
  ctx.globalAlpha *= alpha ?? (theme.isDark ? 0.84 : 0.9);
  ctx.translate(offsetX, offsetY);
  traceSmoothPolyline(ctx, points, true);
  ctx.fillStyle = fillColor;
  ctx.fill();
  ctx.restore();
}

export function drawInkRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  options: InkRectOptions = {},
): void {
  const pts = buildRoundedRectPoints(x, y, w, h, radius);

  if (options.washColor !== undefined && options.theme !== undefined) {
    drawWashShape(
      ctx,
      pts,
      options.washColor,
      options.theme,
      options.washOffsetX ?? 2.2,
      options.washOffsetY ?? 2.6,
      options.washAlpha,
    );
  }

  const pathOptions: InkPathOptions = {
    ...options,
    closed: true,
    wobble: options.wobble ?? 0.95,
    stepLength: options.stepLength ?? 18,
  };
  drawInkPath(ctx, pts, pathOptions);
}

export function drawInkRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  options: InkRectOptions = {},
): void {
  drawInkRoundedRect(ctx, x, y, w, h, options.radius ?? 0, options);
}

function getDitherPattern(
  ctx: CanvasRenderingContext2D,
  color: string,
  level: number,
  bgColor?: string,
): CanvasPattern | null {
  let cache = ditherPatternCache.get(ctx);
  if (cache === undefined) {
    cache = new Map<string, CanvasPattern | null>();
    ditherPatternCache.set(ctx, cache);
  }

  const key = `${color}|${level}|${bgColor ?? ''}`;
  const cached = cache.get(key);
  if (cached !== undefined) {
    return cached;
  }

  const cell = 2;
  const tile = createOffscreenCanvas(4 * cell, 4 * cell);
  if (tile === null) {
    return null;
  }
  const g = tile.getContext('2d');
  if (g === null) {
    return null;
  }

  if (bgColor !== undefined) {
    g.fillStyle = bgColor;
    g.fillRect(0, 0, tile.width, tile.height);
  }

  g.fillStyle = color;
  for (let row = 0; row < 4; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      const threshold = BAYER_4X4[row * 4 + col] ?? 0;
      if (threshold < level) {
        g.fillRect(col * cell, row * cell, cell, cell);
      }
    }
  }

  const pattern = ctx.createPattern(tile, 'repeat');
  if (cache.size >= MAX_DITHER_CACHE) {
    const oldest = cache.keys().next();
    if (!oldest.done) {
      cache.delete(oldest.value);
    }
  }
  cache.set(key, pattern);
  return pattern;
}

export function drawDitherRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  density: number,
  bgColor?: string,
): void {
  if (w <= 0 || h <= 0) {
    return;
  }

  const clamped = Math.max(0, Math.min(1, density));
  const level = Math.round(clamped * 16);

  ctx.save();
  if (level <= 0) {
    if (bgColor !== undefined) {
      ctx.fillStyle = bgColor;
      ctx.fillRect(x, y, w, h);
    }
    ctx.restore();
    return;
  }

  if (level >= 16) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
    return;
  }

  const pattern = getDitherPattern(ctx, color, level, bgColor);
  if (pattern !== null) {
    ctx.fillStyle = pattern;
    ctx.fillRect(x, y, w, h);
  } else {
    if (bgColor !== undefined) {
      ctx.fillStyle = bgColor;
      ctx.fillRect(x, y, w, h);
    }
    ctx.globalAlpha *= clamped;
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  }
  ctx.restore();
}

function samplePolyline(
  points: readonly Point[],
  distance: number,
  lengths: readonly number[],
  totalLength: number,
): Point {
  const first = points[0] ?? { x: 0, y: 0 };
  if (points.length < 2 || totalLength <= 0.001) {
    return first;
  }
  let target = ((distance % totalLength) + totalLength) % totalLength;
  for (let i = 0; i < lengths.length; i += 1) {
    const segLen = lengths[i] ?? 0;
    const p0 = points[i];
    const p1 = points[i + 1];
    if (p0 === undefined || p1 === undefined) {
      continue;
    }
    if (target <= segLen || i === lengths.length - 1) {
      const t = segLen > 0.001 ? target / segLen : 0;
      return {
        x: p0.x + (p1.x - p0.x) * t,
        y: p0.y + (p1.y - p0.y) * t,
      };
    }
    target -= segLen;
  }
  return points[points.length - 1] ?? first;
}

export function drawCircuitRail(
  ctx: CanvasRenderingContext2D,
  points: readonly Point[],
  theme: ThemePalette,
  options: CircuitRailOptions = {},
): void {
  if (points.length < 2) {
    return;
  }

  const active = options.active ?? true;
  const color = options.color ?? (active ? theme.inkSoft : theme.inkMuted);
  const pulseColor = options.pulseColor ?? theme.ochre;
  const lineWidth = options.lineWidth ?? 1.8;
  const pinRadius = options.pinRadius ?? 3.6;
  const chamfer = 5;

  const lengths: number[] = [];
  let totalLength = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i]!;
    const p1 = points[i + 1]!;
    const len = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    lengths.push(len);
    totalLength += len;
  }

  ctx.save();
  if (options.alpha !== undefined) {
    ctx.globalAlpha *= options.alpha;
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.beginPath();
  const start = points[0]!;
  ctx.moveTo(start.x, start.y);
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = points[i - 1]!;
    const curr = points[i]!;
    const next = points[i + 1]!;
    const dPrev = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    const dNext = Math.hypot(next.x - curr.x, next.y - curr.y);
    const cut = Math.min(chamfer, dPrev * 0.4, dNext * 0.4);
    if (cut > 0.5) {
      const bx = curr.x - ((curr.x - prev.x) / dPrev) * cut;
      const by = curr.y - ((curr.y - prev.y) / dPrev) * cut;
      const ax = curr.x + ((next.x - curr.x) / dNext) * cut;
      const ay = curr.y + ((next.y - curr.y) / dNext) * cut;
      ctx.lineTo(bx, by);
      ctx.lineTo(ax, ay);
    } else {
      ctx.lineTo(curr.x, curr.y);
    }
  }
  const end = points[points.length - 1]!;
  ctx.lineTo(end.x, end.y);

  if (options.dashed === true) {
    ctx.setLineDash([5, 5]);
  }
  ctx.strokeStyle = hexToRgba(color, active ? 0.85 : 0.42);
  ctx.lineWidth = lineWidth;
  ctx.stroke();

  if (active && totalLength > 8) {
    ctx.setLineDash([]);
    const beadCount = options.beadCount ?? Math.max(2, Math.floor(totalLength / 68));
    const progress = options.pulseProgress ?? 0;
    for (let i = 0; i < beadCount; i += 1) {
      const dist = ((progress + i / beadCount) % 1) * totalLength;
      const pt = samplePolyline(points, dist, lengths, totalLength);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, lineWidth * 1.9, 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba(pulseColor, 0.28);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(pt.x, pt.y, lineWidth * 1.15, 0, Math.PI * 2);
      ctx.fillStyle = pulseColor;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = theme.ink;
      ctx.stroke();
    }
  }

  ctx.setLineDash([]);
  const pinPoints: readonly Point[] = [start, end];
  for (const pin of pinPoints) {
    ctx.beginPath();
    ctx.arc(pin.x, pin.y, pinRadius, 0, Math.PI * 2);
    ctx.fillStyle = theme.surface;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = active ? color : theme.inkMuted;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(pin.x, pin.y, pinRadius * 0.38, 0, Math.PI * 2);
    ctx.fillStyle = active ? pulseColor : theme.inkMuted;
    ctx.fill();
  }

  ctx.restore();
}

export function drawStenciledTag(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  theme: ThemePalette,
  options: StenciledTagOptions = {},
): TagMetrics {
  const fontSize = options.fontSize ?? 10.5;
  const paddingX = options.paddingX ?? 8;
  const paddingY = options.paddingY ?? 4;
  const chamfer = options.chamfer ?? 4;
  const align = options.align ?? 'left';
  const bold = options.bold ?? true;
  const hasDot = options.dotColor !== undefined;
  const dotSpace = hasDot ? 10 : 0;

  ctx.save();
  if (options.alpha !== undefined) {
    ctx.globalAlpha *= options.alpha;
  }
  ctx.font = `${bold ? 700 : 500} ${fontSize}px ${MONO_FONT}`;
  const textWidth = ctx.measureText(text).width;
  const width = Math.ceil(textWidth + paddingX * 2 + dotSpace);
  const height = Math.ceil(fontSize + paddingY * 2);

  let left = x;
  if (align === 'center') {
    left = x - width * 0.5;
  } else if (align === 'right') {
    left = x - width;
  }
  const top = y - height * 0.5;
  const c = Math.min(chamfer, height * 0.45, width * 0.25);

  ctx.beginPath();
  ctx.moveTo(left + c, top);
  ctx.lineTo(left + width - c, top);
  ctx.lineTo(left + width, top + c);
  ctx.lineTo(left + width, top + height - c);
  ctx.lineTo(left + width - c, top + height);
  ctx.lineTo(left + c, top + height);
  ctx.lineTo(left, top + height - c);
  ctx.lineTo(left, top + c);
  ctx.closePath();

  ctx.fillStyle = options.bgColor ?? theme.surface;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = options.borderColor ?? theme.inkSoft;
  ctx.stroke();

  if (options.dotColor !== undefined) {
    ctx.beginPath();
    ctx.arc(left + paddingX + 3, y, 3, 0, Math.PI * 2);
    ctx.fillStyle = options.dotColor;
    ctx.fill();
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = theme.ink;
    ctx.stroke();
  }

  ctx.fillStyle = options.textColor ?? theme.ink;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, left + paddingX + dotSpace, y + 0.5);
  ctx.restore();

  return { width, height };
}

export function drawPastelCloud(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  theme: ThemePalette,
  alpha = 0.85,
): void {
  const hw = width * 0.5;
  const hh = height * 0.5;
  const puffPts: readonly Point[] = [
    { x: -hw * 0.82, y: hh * 0.48 },
    { x: -hw * 0.98, y: hh * 0.1 },
    { x: -hw * 0.72, y: -hh * 0.36 },
    { x: -hw * 0.34, y: -hh * 0.44 },
    { x: -hw * 0.06, y: -hh * 0.92 },
    { x: hw * 0.32, y: -hh * 0.78 },
    { x: hw * 0.54, y: -hh * 0.36 },
    { x: hw * 0.88, y: -hh * 0.14 },
    { x: hw * 0.96, y: hh * 0.28 },
    { x: hw * 0.74, y: hh * 0.54 },
    { x: 0, y: hh * 0.58 },
  ];

  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha *= alpha;

  drawWashShape(
    ctx,
    puffPts,
    theme.isDark ? theme.cobalt : theme.wing,
    theme,
    2.2,
    2.8,
    theme.isDark ? 0.18 : 0.55,
  );

  drawInkPath(ctx, puffPts, {
    closed: true,
    fillStyle: theme.isDark
      ? hexToRgba(theme.surfaceAlt, 0.72)
      : hexToRgba(theme.surface, 0.92),
    strokeStyle: hexToRgba(
      theme.isDark ? theme.cobalt : theme.inkMuted,
      theme.isDark ? 0.36 : 0.34,
    ),
    lineWidth: 1.25,
    wobble: 0.7,
    stepLength: 12,
    doublePass: false,
    seed: hashSeed(`cloud-${Math.round(width)}-${Math.round(height)}`),
  });

  ctx.beginPath();
  ctx.moveTo(-hw * 0.58, hh * 0.28);
  ctx.quadraticCurveTo(0, hh * 0.48, hw * 0.58, hh * 0.26);
  ctx.strokeStyle = hexToRgba(theme.cobalt, theme.isDark ? 0.22 : 0.18);
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.stroke();

  ctx.restore();
}

export function drawStippledSunburst(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  theme: ThemePalette,
  angle: number,
): void {
  ctx.save();
  ctx.translate(x, y);

  const washGrad = ctx.createRadialGradient(0, 0, radius * 0.12, 0, 0, radius * 1.55);
  washGrad.addColorStop(0, hexToRgba(theme.cobalt, theme.isDark ? 0.26 : 0.24));
  washGrad.addColorStop(0.5, hexToRgba(theme.gold, theme.isDark ? 0.14 : 0.22));
  washGrad.addColorStop(1, hexToRgba(theme.cobalt, 0));
  ctx.fillStyle = washGrad;
  ctx.beginPath();
  ctx.arc(0, 0, radius * 1.55, 0, Math.PI * 2);
  ctx.fill();

  const corePts: Point[] = [];
  const coreSides = 16;
  const rng = mulberry32(hashSeed('sunburst-core'));
  for (let i = 0; i < coreSides; i += 1) {
    const a = (i / coreSides) * Math.PI * 2;
    const r = radius * 0.42 + (rng() - 0.5) * 1.4;
    corePts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
  }
  drawWashShape(
    ctx,
    corePts,
    theme.isDark ? theme.cobalt : theme.gold,
    theme,
    1.2,
    1.4,
    theme.isDark ? 0.42 : 0.55,
  );
  drawInkPath(ctx, corePts, {
    closed: true,
    fillStyle: hexToRgba(theme.surface, theme.isDark ? 0.22 : 0.65),
    strokeStyle: hexToRgba(theme.cobalt, theme.isDark ? 0.62 : 0.55),
    lineWidth: 1.35,
    wobble: 0.65,
    doublePass: false,
    seed: 901,
  });

  const diaH = radius * 0.28;
  const diaW = radius * 0.17;
  ctx.beginPath();
  ctx.moveTo(0, -diaH);
  ctx.lineTo(diaW, 0);
  ctx.lineTo(0, diaH);
  ctx.lineTo(-diaW, 0);
  ctx.closePath();
  ctx.fillStyle = hexToRgba(theme.cobalt, theme.isDark ? 0.55 : 0.45);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(theme.inkSoft, theme.isDark ? 0.5 : 0.45);
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.rotate(angle);
  const rayCount = 16;
  ctx.lineCap = 'round';
  for (let i = 0; i < rayCount; i += 1) {
    const a = (i / rayCount) * Math.PI * 2;
    const isLong = i % 2 === 0;
    const inner = radius * 0.54;
    const outer = radius * (isLong ? 1.05 : 0.8);
    ctx.strokeStyle = hexToRgba(
      isLong ? theme.cobalt : theme.gold,
      theme.isDark ? 0.48 : 0.54,
    );
    ctx.lineWidth = isLong ? 1.65 : 1.15;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
    ctx.lineTo(Math.cos(a) * outer, Math.sin(a) * outer);
    ctx.stroke();

    const dotR = radius * (isLong ? 1.18 : 0.94);
    ctx.fillStyle = hexToRgba(
      isLong ? theme.plum : theme.cobalt,
      theme.isDark ? 0.55 : 0.52,
    );
    ctx.beginPath();
    ctx.arc(Math.cos(a) * dotR, Math.sin(a) * dotR, isLong ? 1.8 : 1.2, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

export function drawSwayingReed(
  ctx: CanvasRenderingContext2D,
  baseX: number,
  baseY: number,
  height: number,
  bend: number,
  theme: ThemePalette,
  seed: number,
): void {
  const rng = mulberry32(hashSeed(seed));
  const tipX = baseX + bend;
  const tipY = baseY - height;
  const ctrlX = baseX + bend * 0.42;
  const ctrlY = baseY - height * 0.54;

  const evalStem = (t: number): Point => {
    const inv = 1 - t;
    return {
      x: inv * inv * baseX + 2 * inv * t * ctrlX + t * t * tipX,
      y: inv * inv * baseY + 2 * inv * t * ctrlY + t * t * tipY,
    };
  };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = hexToRgba(
    seed % 2 === 0 ? theme.verdigris : theme.cobalt,
    theme.isDark ? 0.58 : 0.68,
  );
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(baseX, baseY);
  ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
  ctx.stroke();

  ctx.strokeStyle = hexToRgba(theme.inkSoft, theme.isDark ? 0.34 : 0.42);
  ctx.lineWidth = 0.95;
  ctx.beginPath();
  ctx.moveTo(baseX + 0.5, baseY);
  ctx.quadraticCurveTo(ctrlX + 0.5, ctrlY, tipX + 0.4, tipY);
  ctx.stroke();

  const leafCount = 3;
  for (let i = 0; i < leafCount; i += 1) {
    const t = 0.24 + i * 0.22;
    const anchor = evalStem(t);
    const side = (i + (seed % 2)) % 2 === 0 ? 1 : -1;
    const leafLen = height * (0.25 - i * 0.04) * (0.85 + rng() * 0.3);
    const lx = anchor.x + side * leafLen + bend * 0.16;
    const ly = anchor.y - leafLen * 0.45;
    const lcx = anchor.x + side * leafLen * 0.45;
    const lcy = anchor.y - leafLen * 0.58;

    ctx.strokeStyle = hexToRgba(
      i % 2 === 0 ? theme.verdigris : theme.cobalt,
      theme.isDark ? 0.52 : 0.62,
    );
    ctx.lineWidth = 1.65;
    ctx.beginPath();
    ctx.moveTo(anchor.x, anchor.y);
    ctx.quadraticCurveTo(lcx, lcy, lx, ly);
    ctx.stroke();
  }

  const tangentX = tipX - ctrlX;
  const tangentY = tipY - ctrlY;
  const tipAngle = Math.atan2(tangentY, tangentX);
  const bloomColor =
    seed % 3 === 0 ? theme.cobalt : seed % 3 === 1 ? theme.ochre : theme.plum;

  ctx.save();
  ctx.translate(tipX, tipY);
  ctx.rotate(tipAngle + Math.PI * 0.5);

  const petalOffsets: readonly (readonly [number, number, number])[] = [
    [-3.1, 1.5, -0.38],
    [0, -0.5, 0],
    [3.1, 1.5, 0.38],
  ];
  for (const [px, py, rot] of petalOffsets) {
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(rot);
    ctx.beginPath();
    ctx.ellipse(0, 0, 2.7, 4.4, 0, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(theme.surface, theme.isDark ? 0.9 : 0.96);
    ctx.fill();
    ctx.fillStyle = hexToRgba(bloomColor, theme.isDark ? 0.48 : 0.42);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(theme.inkSoft, 0.58);
    ctx.lineWidth = 0.95;
    ctx.stroke();
    ctx.restore();
  }

  ctx.beginPath();
  ctx.arc(0, 1.4, 1.7, 0, Math.PI * 2);
  ctx.fillStyle = theme.gold;
  ctx.fill();
  ctx.restore();

  ctx.restore();
}

export function drawWaxSeal(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  label: string,
  fillColor: string,
  theme: ThemePalette,
  pulse = 0,
): void {
  ctx.save();
  ctx.translate(x, y);

  if (pulse > 0.01) {
    const p = Math.max(0, Math.min(1, pulse));
    ctx.beginPath();
    ctx.arc(0, 0, radius * (1.1 + p * 0.55), 0, Math.PI * 2);
    ctx.strokeStyle = hexToRgba(fillColor, (1 - p) * 0.55);
    ctx.lineWidth = 2.2 * (1 - p * 0.5);
    ctx.stroke();
  }

  const lobes = 12;
  const steps = lobes * 3;
  const pts: Point[] = [];
  for (let i = 0; i < steps; i += 1) {
    const a = (i / steps) * Math.PI * 2;
    const wave = 1 + 0.11 * Math.sin(a * lobes);
    pts.push({
      x: Math.cos(a) * radius * wave,
      y: Math.sin(a) * radius * wave,
    });
  }

  drawWashShape(ctx, pts, fillColor, theme, 1.8, 2.2, theme.isDark ? 0.92 : 0.96);
  drawInkPath(ctx, pts, {
    closed: true,
    fillStyle: hexToRgba(fillColor, theme.isDark ? 0.88 : 0.92),
    strokeStyle: theme.ink,
    lineWidth: 1.75,
    wobble: 0.55,
    stepLength: 10,
    doublePass: true,
    seed: hashSeed(`seal-${label}`),
  });

  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.72, 0, Math.PI * 2);
  ctx.strokeStyle = hexToRgba(theme.belly, 0.52);
  ctx.lineWidth = 1.1;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.62, -Math.PI * 0.82, -Math.PI * 0.25);
  ctx.strokeStyle = hexToRgba('#FFFFFF', 0.32);
  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  ctx.stroke();

  const fontSize =
    label.length <= 2
      ? Math.max(9.5, radius * 0.58)
      : label.length <= 5
        ? Math.max(7.5, radius * 0.36)
        : label.length <= 7
          ? Math.max(6.4, radius * 0.26)
          : Math.max(5.8, radius * 0.22);
  ctx.font = `700 ${fontSize}px ${MONO_FONT}`;
  ctx.fillStyle = contrastInkFor(fillColor, theme);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 0, 0.5, radius * 1.55);

  ctx.restore();
}

export function drawEnvelope(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  color: string,
  theme: ThemePalette,
  label?: string,
): void {
  const w = 28;
  const h = 19;
  const hw = w * 0.5;
  const hh = h * 0.5;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  const bodyPts: readonly Point[] = [
    { x: -hw, y: -hh },
    { x: hw, y: -hh },
    { x: hw, y: hh },
    { x: -hw, y: hh },
  ];

  drawWashShape(ctx, bodyPts, color, theme, 2, 2.2, theme.isDark ? 0.45 : 0.32);
  drawInkPath(ctx, bodyPts, {
    closed: true,
    fillStyle: theme.surface,
    strokeStyle: theme.ink,
    lineWidth: 1.5,
    wobble: 0.6,
    stepLength: 10,
    doublePass: false,
    seed: hashSeed(`env-${label ?? color}`),
  });

  drawInkPath(
    ctx,
    [
      { x: -hw + 1, y: -hh + 1 },
      { x: 0, y: 2.5 },
      { x: hw - 1, y: -hh + 1 },
    ],
    {
      closed: false,
      strokeStyle: theme.inkSoft,
      lineWidth: 1.2,
      wobble: 0.45,
      stepLength: 10,
      doublePass: false,
      seed: hashSeed(`env-flap-${color}`),
    },
  );

  ctx.beginPath();
  ctx.arc(0, 2.2, 4.1, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 1.1;
  ctx.strokeStyle = theme.ink;
  ctx.stroke();

  ctx.restore();

  if (label !== undefined && label.length > 0) {
    drawStenciledTag(ctx, x, y - 19, label, theme, {
      align: 'center',
      fontSize: 8.5,
      paddingX: 5,
      paddingY: 2,
      chamfer: 2.5,
      borderColor: color,
    });
  }
}

export function drawPayloadParcel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  blobCount: number,
  theme: ThemePalette,
  scale = 1,
): void {
  const s = Math.max(0.4, scale);
  const w = 36;
  const h = 28;
  const hw = w * 0.5;
  const hh = h * 0.5;

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);

  const boxPts = buildRoundedRectPoints(-hw, -hh, w, h, 4);
  drawWashShape(ctx, boxPts, color, theme, 2.2, 2.6, theme.isDark ? 0.5 : 0.45);
  drawInkPath(ctx, boxPts, {
    closed: true,
    fillStyle: theme.surface,
    strokeStyle: theme.ink,
    lineWidth: 1.7,
    wobble: 0.65,
    stepLength: 12,
    doublePass: true,
    seed: hashSeed(`parcel-${color}`),
  });

  ctx.fillStyle = hexToRgba(color, theme.isDark ? 0.85 : 0.82);
  ctx.fillRect(-3.2, -hh + 1, 6.4, h - 2);
  ctx.fillRect(-hw + 1, -3.2, w - 2, 6.4);

  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = 1.1;
  ctx.strokeRect(-3.2, -hh + 1, 6.4, h - 2);
  ctx.strokeRect(-hw + 1, -3.2, w - 2, 6.4);

  ctx.beginPath();
  ctx.ellipse(-5.5, -hh - 2.5, 5.2, 3, -0.35, 0, Math.PI * 2);
  ctx.ellipse(5.5, -hh - 2.5, 5.2, 3, 0.35, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = theme.ink;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, -hh - 1, 2.8, 0, Math.PI * 2);
  ctx.fillStyle = theme.gold;
  ctx.fill();
  ctx.stroke();

  const visibleBlobs = Math.max(0, Math.min(6, Math.round(blobCount)));
  if (visibleBlobs > 0) {
    const gemPalette: readonly string[] = [
      theme.cobalt,
      theme.verdigris,
      theme.ochre,
      theme.tangerine,
      theme.plum,
      theme.gold,
    ];
    const spacing = 8.2;
    const startX = -((visibleBlobs - 1) * spacing) * 0.5;
    const gemY = hh + 6.5;

    for (let i = 0; i < visibleBlobs; i += 1) {
      const gx = startX + i * spacing;
      const gemColor = gemPalette[i % gemPalette.length] ?? theme.cobalt;
      ctx.beginPath();
      ctx.moveTo(gx, gemY - 4);
      ctx.lineTo(gx + 3.4, gemY);
      ctx.lineTo(gx, gemY + 4);
      ctx.lineTo(gx - 3.4, gemY);
      ctx.closePath();
      ctx.fillStyle = gemColor;
      ctx.fill();
      ctx.lineWidth = 1.05;
      ctx.strokeStyle = theme.ink;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(gx - 0.9, gemY - 1, 0.9, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
      ctx.fill();
    }
  }

  ctx.restore();
}
