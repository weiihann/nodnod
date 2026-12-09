import type {
  ChainAccent,
  FrameTone,
  LiveChainId,
  ProtocolEvent,
  ProtocolFrame,
  ProtocolInspectable,
  ProtocolMeter,
  ProtocolScenario,
} from '../../core/protocol.ts';
import type { LoupePayload } from '../../ui/loupe.ts';
import {
  drawCritter,
  drawSpeechBubble,
  type CritterMood,
} from '../critters.ts';
import {
  MONO_FONT,
  createPaperPattern,
  drawDitherRect,
  drawInkPath,
  drawInkRoundedRect,
  drawPastelCloud,
  drawStenciledTag,
  drawStippledSunburst,
  drawSwayingReed,
  getBoilFrame,
  hashSeed,
  mulberry32,
  type BoilFrame,
  type Point,
} from '../ink.ts';
import { contrastInkFor, hexToRgba, type ThemePalette } from '../themes.ts';

export const SANS_FONT =
  '"Plus Jakarta Sans", "Inter", "Nunito", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

export interface ArchetypeStage {
  setTheme(theme: ThemePalette): void;
  setMoveInput(direction: -1 | 0 | 1): void;
  triggerKeeperHop(): void;
  triggerKeeperChirp(): void;
  announceScenario(scenario: ProtocolScenario): void;
  handleEvents(events: readonly ProtocolEvent[]): void;
  update(dtSeconds: number, frame: ProtocolFrame): void;
  render(frame: ProtocolFrame): void;
  resize(): void;
  destroy(): void;
}

export interface StageCallbacks {
  readonly onHover: (
    payload: LoupePayload | null,
    clientX: number,
    clientY: number,
  ) => void;
  readonly onSelect: (inspectable: ProtocolInspectable) => void;
  readonly onReedPluck?: (index: number) => void;
  readonly onKeeperHop?: () => void;
  readonly onKeeperChirp?: () => void;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface HitRegion {
  readonly key: string;
  readonly rect: Rect;
  readonly inspect: ProtocolInspectable;
  readonly loupe: LoupePayload;
}

export interface SafeBounds {
  readonly width: number;
  readonly height: number;
  readonly safeTop: number;
  readonly safeBottom: number;
  readonly padX: number;
  readonly usableX: number;
  readonly usableY: number;
  readonly usableW: number;
  readonly usableH: number;
  readonly isMobile: boolean;
}

export interface KeeperActor {
  x: number;
  vx: number;
  facing: 1 | -1;
  walkPhase: number;
  flapPhase: number;
  nodTimer: number;
  hopHeight: number;
  hopVel: number;
  bellyLagX: number;
  bellyLagY: number;
  blinkTimer: number;
  blinkDuration: number;
  mood: CritterMood;
  moodTimer: number;
  speechText: string;
  speechAccent: string | null;
  speechTimer: number;
  manualIdleSeconds: number;
  patrolTargetX: number;
  patrolWait: number;
  clickTargetX: number | null;
}

export interface ReedTuft {
  readonly normX: number;
  readonly heightFactor: number;
  readonly seed: number;
  bend: number;
  bendVel: number;
  pluckCooldown: number;
}

export interface SnowMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  phase: number;
  alpha: number;
}

const MOBILE_BREAKPOINT = 860;
const MOTE_COUNT = 20;
const REED_COUNT = 12;
const KEEPER_MANUAL_IDLE_RESUME_SEC = 4.5;

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function easeOutCubic(t: number): number {
  const c = clamp(t, 0, 1);
  return 1 - (1 - c) * (1 - c) * (1 - c);
}

export function quadBezierPoint(p0: Point, p1: Point, p2: Point, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
    y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
  };
}

export function pointInRect(x: number, y: number, rect: Rect): boolean {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}

export function withChainAccent(
  theme: ThemePalette,
  accent: ChainAccent,
): ThemePalette {
  const cobalt = theme.isDark ? accent.primaryDark : accent.primaryLight;
  if (theme.cobalt === cobalt) {
    return theme;
  }
  return {
    ...theme,
    cobalt,
  };
}

export function toneColor(tone: FrameTone, theme: ThemePalette): string {
  switch (tone) {
    case 'neutral':
      return theme.taupe;
    case 'accent':
      return theme.cobalt;
    case 'positive':
      return theme.verdigris;
    case 'warning':
      return theme.ochre;
    case 'danger':
      return theme.vermilion;
    default: {
      const _exhaustive: never = tone;
      return _exhaustive;
    }
  }
}

export function readableToneColor(tone: FrameTone, theme: ThemePalette): string {
  if (!theme.isDark && (tone === 'warning' || tone === 'neutral')) {
    return theme.inkSoft;
  }
  return toneColor(tone, theme);
}

export function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (maxWidth <= 8) {
    return '';
  }
  if (ctx.measureText(text).width <= maxWidth) {
    return text;
  }
  let end = text.length - 1;
  while (end > 1 && ctx.measureText(`${text.slice(0, end)}…`).width > maxWidth) {
    end -= 1;
  }
  return `${text.slice(0, Math.max(1, end))}…`;
}

export function spotlightAlpha(isActive: boolean): number {
  return isActive ? 1 : 0.74;
}

export function buildInspectableLoupe(
  inspectable: ProtocolInspectable,
  badgeOverride?: string,
): LoupePayload {
  const badge = badgeOverride ?? inspectable.badge;
  const rowDigest = inspectable.rows
    .slice(0, 3)
    .map((row) => row.value)
    .join('|');
  return {
    key: `${inspectable.id}:${badge}:${rowDigest}`,
    eyebrow: inspectable.eyebrow,
    title: inspectable.title,
    badge,
    badgeTone: inspectable.badgeTone,
    lines: inspectable.rows.slice(0, 3).map((row) => ({
      label: row.label,
      value: row.value,
    })),
    hint: 'Click to open protocol boarding pass',
  };
}

export function drawPanelCard(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  title: string,
  subtitle: string,
  timing: string,
  active: boolean,
  theme: ThemePalette,
  accentColor: string,
  seed: number,
): number {
  const compact = rect.h < 96 || rect.w < 210;
  const headerH = compact ? 20 : 24;
  const showSubtitle = !compact && rect.h >= 112 && subtitle.length > 0;
  const subtitleH = showSubtitle ? 15 : 0;

  ctx.save();
  if (active) {
    ctx.fillStyle = hexToRgba(accentColor, theme.isDark ? 0.14 : 0.08);
    ctx.beginPath();
    ctx.roundRect(rect.x - 2, rect.y - 2, rect.w + 4, rect.h + 4, 12);
    ctx.fill();
  }

  drawInkRoundedRect(ctx, rect.x, rect.y, rect.w, rect.h, 10, {
    fillStyle: hexToRgba(theme.surface, theme.isDark ? 0.9 : 0.94),
    strokeStyle: active
      ? accentColor
      : hexToRgba(theme.cobalt, theme.isDark ? 0.36 : 0.28),
    lineWidth: active ? 2 : 1.25,
    wobble: 0.45,
    doublePass: false,
    seed,
  });

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(rect.x + 1, rect.y + 1, rect.w - 2, headerH, [9, 9, 0, 0]);
  ctx.fillStyle = active
    ? hexToRgba(accentColor, theme.isDark ? 0.22 : 0.14)
    : hexToRgba(theme.surfaceAlt, theme.isDark ? 0.5 : 0.62);
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = active ? accentColor : hexToRgba(theme.inkMuted, 0.55);
  ctx.beginPath();
  ctx.roundRect(rect.x + 2, rect.y + 3, 3.5, headerH - 5, 2);
  ctx.fill();

  ctx.strokeStyle = hexToRgba(theme.cobalt, 0.18);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(rect.x + 2, rect.y + 1 + headerH);
  ctx.lineTo(rect.x + rect.w - 2, rect.y + 1 + headerH);
  ctx.stroke();

  let timingReserve = 0;
  if (timing.length > 0 && rect.w >= 140) {
    const tagMetrics = drawStenciledTag(
      ctx,
      rect.x + rect.w - 7,
      rect.y + 1 + headerH * 0.5,
      timing,
      theme,
      {
        align: 'right',
        fontSize: compact ? 7.5 : 8.4,
        paddingX: 5,
        paddingY: 1.5,
        bgColor: active
          ? hexToRgba(accentColor, theme.isDark ? 0.3 : 0.18)
          : hexToRgba(theme.bgWarm, 0.8),
        borderColor: active ? accentColor : hexToRgba(theme.inkMuted, 0.35),
      },
    );
    timingReserve = tagMetrics.width + 10;
  }

  ctx.font = `700 ${compact ? 9.5 : 11}px ${SANS_FONT}`;
  ctx.fillStyle = active ? theme.ink : theme.inkSoft;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const titleMaxW = Math.max(24, rect.w - 20 - timingReserve);
  ctx.fillText(
    truncateText(ctx, title, titleMaxW),
    rect.x + 11,
    rect.y + 1 + headerH * 0.5 + 0.5,
  );

  if (showSubtitle) {
    ctx.font = `500 9.5px ${SANS_FONT}`;
    ctx.fillStyle = theme.inkMuted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      truncateText(ctx, subtitle, rect.w - 18),
      rect.x + 10,
      rect.y + 2 + headerH + subtitleH * 0.5,
    );
  }

  ctx.restore();
  return rect.y + 2 + headerH + subtitleH;
}

export function drawCompactMeter(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  meter: ProtocolMeter,
  theme: ThemePalette,
  seed: number,
): void {
  if (w < 28 || h < 14) {
    return;
  }

  const labelFontSize = h < 22 ? 7.5 : 8.5;
  const labelRowH = Math.min(h * 0.52, labelFontSize + 4);
  const barY = y + labelRowH;
  const barH = Math.max(5, h - labelRowH - 1);
  const fillPct = clamp(meter.fillPct, 0, 1);
  const barColor = toneColor(meter.tone, theme);
  const valueColor = readableToneColor(meter.tone, theme);

  ctx.save();
  ctx.font = `700 ${labelFontSize}px ${MONO_FONT}`;
  ctx.textBaseline = 'top';

  const maxValueW = Math.max(28, w * 0.46);
  const valueText = truncateText(ctx, meter.valueText, maxValueW);
  const valueWidth = ctx.measureText(valueText).width;
  const labelMaxW = Math.max(16, w - valueWidth - 8);
  const labelText = truncateText(ctx, meter.label, labelMaxW);

  ctx.fillStyle = theme.inkSoft;
  ctx.textAlign = 'left';
  ctx.fillText(labelText, x, y);

  ctx.fillStyle = valueColor;
  ctx.textAlign = 'right';
  ctx.fillText(valueText, x + w, y);

  ctx.fillStyle = hexToRgba(theme.inkMuted, theme.isDark ? 0.24 : 0.14);
  ctx.beginPath();
  ctx.roundRect(x, barY, w, barH, 3);
  ctx.fill();

  const fillW = Math.max(0, w * fillPct);
  if (fillW > 0.5) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, barY, w, barH, 3);
    ctx.clip();
    drawDitherRect(ctx, x, barY, fillW, barH, barColor, 0.85);
    ctx.restore();
  }

  drawInkRoundedRect(ctx, x, barY, w, barH, 3, {
    strokeStyle: hexToRgba(theme.inkSoft, 0.42),
    lineWidth: 0.9,
    wobble: 0.28,
    doublePass: false,
    seed,
  });

  if (meter.thresholdPct !== undefined) {
    const tPct = clamp(meter.thresholdPct, 0, 1);
    const tx = x + w * tPct;
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(tx, barY - 1.5);
    ctx.lineTo(tx, barY + barH + 1.5);
    ctx.stroke();

    if (
      meter.thresholdLabel !== undefined &&
      meter.thresholdLabel.length > 0 &&
      w >= 110 &&
      barH >= 8
    ) {
      ctx.font = `700 7px ${MONO_FONT}`;
      ctx.fillStyle = theme.ink;
      ctx.textAlign = tPct > 0.78 ? 'right' : 'left';
      ctx.textBaseline = 'middle';
      const txOffset = tPct > 0.78 ? tx - 3 : tx + 3;
      ctx.fillText(meter.thresholdLabel, txOffset, barY + barH * 0.5 + 0.5);
    }
  }

  ctx.restore();
}

export function drawFlyingPulse(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  t: number,
  color: string,
  theme: ThemePalette,
  label?: string,
  arcHeight = 42,
): void {
  const clamped = clamp(t, 0, 1);
  if (clamped <= 0.01 || clamped >= 0.99) {
    return;
  }

  const p0: Point = { x: x0, y: y0 };
  const p2: Point = { x: x1, y: y1 };
  const ctrl: Point = {
    x: (x0 + x1) * 0.5,
    y: Math.min(y0, y1) - arcHeight,
  };

  ctx.save();
  const trailSteps = 4;
  for (let i = trailSteps; i >= 1; i -= 1) {
    const sampleT = Math.max(0, clamped - i * 0.045);
    const pt = quadBezierPoint(p0, ctrl, p2, sampleT);
    const ratio = 1 - i / (trailSteps + 1);
    ctx.fillStyle = hexToRgba(color, ratio * 0.36);
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 2.2 + ratio * 3.2, 0, Math.PI * 2);
    ctx.fill();
  }

  const head = quadBezierPoint(p0, ctrl, p2, clamped);
  ctx.fillStyle = hexToRgba(color, 0.25);
  ctx.beginPath();
  ctx.arc(head.x, head.y, 9.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = color;
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(head.x, head.y, 4.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  if (label !== undefined && label.length > 0) {
    ctx.font = `700 8px ${MONO_FONT}`;
    const short = label.slice(0, 10);
    const pillW = Math.ceil(ctx.measureText(short).width) + 10;
    const pillH = 14;
    const px = head.x - pillW * 0.5;
    const py = head.y - pillH - 7;

    ctx.fillStyle = color;
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.roundRect(px, py, pillW, pillH, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = contrastInkFor(color, theme);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(short, head.x, py + pillH * 0.5 + 0.5);
  }

  ctx.restore();
}

export abstract class BaseArchetypeStage implements ArchetypeStage {
  protected readonly canvas: HTMLCanvasElement;
  protected readonly ctx: CanvasRenderingContext2D;
  protected readonly callbacks: StageCallbacks;
  protected baseTheme: ThemePalette;
  protected activeTheme: ThemePalette;

  protected dpr = 1;
  protected width = 1280;
  protected height = 720;
  protected safeBounds: SafeBounds;
  protected keeperLane: Rect;

  protected elapsedSeconds = 0;
  protected hitRegions: HitRegion[] = [];
  protected hoveredRegionKey: string | null = null;
  protected stampFlashTimer = 0;
  protected verdictFlashTimer = 0;

  protected readonly motes: SnowMote[] = [];
  protected readonly reeds: ReedTuft[] = [];
  protected readonly keeper: KeeperActor;

  private backdropCanvas: HTMLCanvasElement | null = null;
  private backdropKey = '';
  private moveInput: -1 | 0 | 1 = 0;
  private pointerX = -1;
  private pointerY = -1;
  private pointerClientX = 0;
  private pointerClientY = 0;
  private pointerInside = false;

  private lastChainId: LiveChainId | null = null;
  private lastRoundLabel = '';
  private lastDefaultCallout = 'NOD NOD!';
  private lastFrame: ProtocolFrame | null = null;

  private readonly resizeObserver: ResizeObserver | null;
  private readonly onWindowResize: () => void;
  private readonly onPointerMove: (event: PointerEvent) => void;
  private readonly onPointerLeave: () => void;
  private readonly onPointerDown: (event: PointerEvent) => void;

  constructor(
    canvas: HTMLCanvasElement,
    initialTheme: ThemePalette,
    callbacks: StageCallbacks,
  ) {
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error('Failed to acquire 2D rendering context for #stage');
    }
    this.ctx = context;
    this.baseTheme = initialTheme;
    this.activeTheme = initialTheme;
    this.callbacks = callbacks;

    this.safeBounds = this.computeSafeBounds(
      typeof window !== 'undefined' ? window.innerWidth : 1280,
      typeof window !== 'undefined' ? window.innerHeight : 720,
    );
    this.keeperLane = this.defaultKeeperLane(this.safeBounds);

    const rng = mulberry32(hashSeed('nodnod-archetype-sky'));
    for (let i = 0; i < MOTE_COUNT; i += 1) {
      this.motes.push({
        x: rng(),
        y: rng(),
        vx: (rng() - 0.35) * 0.015,
        vy: -(0.005 + rng() * 0.012),
        radius: 1.4 + rng() * 2.4,
        phase: rng() * Math.PI * 2,
        alpha: 0.22 + rng() * 0.42,
      });
    }

    for (let i = 0; i < REED_COUNT; i += 1) {
      const frac = (i + 0.5) / REED_COUNT;
      this.reeds.push({
        normX: 0.04 + frac * 0.92,
        heightFactor: 0.72 + rng() * 0.44,
        seed: 510 + i * 37,
        bend: 0,
        bendVel: 0,
        pluckCooldown: 0,
      });
    }

    this.keeper = {
      x: this.keeperLane.x + this.keeperLane.w * 0.44,
      vx: 0,
      facing: 1,
      walkPhase: 0,
      flapPhase: 0,
      nodTimer: 0.6,
      hopHeight: 0,
      hopVel: 0,
      bellyLagX: 0,
      bellyLagY: 0,
      blinkTimer: 2.2,
      blinkDuration: 0,
      mood: 'happy',
      moodTimer: 1.8,
      speechText: 'NOD NOD!',
      speechAccent: null,
      speechTimer: 2.6,
      manualIdleSeconds: KEEPER_MANUAL_IDLE_RESUME_SEC,
      patrolTargetX: this.keeperLane.x + this.keeperLane.w * 0.68,
      patrolWait: 0.6,
      clickTargetX: null,
    };

    this.onWindowResize = (): void => {
      this.resize();
    };
    this.onPointerMove = (event: PointerEvent): void => {
      this.handlePointerMove(event);
    };
    this.onPointerLeave = (): void => {
      this.pointerInside = false;
      this.hoveredRegionKey = null;
      this.canvas.style.cursor = 'default';
      this.callbacks.onHover(null, 0, 0);
    };
    this.onPointerDown = (event: PointerEvent): void => {
      this.handlePointerDown(event);
    };

    window.addEventListener('resize', this.onWindowResize);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerleave', this.onPointerLeave);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.resize();
      });
      const observedIds = ['hud-top', 'chain-bar', 'scenario-bar', 'phase-banner'] as const;
      for (const id of observedIds) {
        const el = document.getElementById(id);
        if (el !== null) {
          this.resizeObserver.observe(el);
        }
      }
      const colophon = document.querySelector('.colophon');
      if (colophon !== null) {
        this.resizeObserver.observe(colophon);
      }
    } else {
      this.resizeObserver = null;
    }

    this.resize();
  }

  public setTheme(theme: ThemePalette): void {
    if (this.baseTheme.id === theme.id) {
      return;
    }
    this.baseTheme = theme;
    this.activeTheme =
      this.lastFrame !== null ? withChainAccent(theme, this.lastFrame.accent) : theme;
    this.backdropKey = '';
  }

  public setMoveInput(direction: -1 | 0 | 1): void {
    this.moveInput = direction;
    if (direction !== 0) {
      this.keeper.manualIdleSeconds = 0;
      this.keeper.clickTargetX = null;
    }
  }

  public triggerKeeperHop(): void {
    this.keeper.manualIdleSeconds = 0;
    if (this.keeper.hopHeight <= 2) {
      this.keeper.hopVel = 245;
      this.keeper.flapPhase += 1.4;
      this.callbacks.onKeeperHop?.();
    }
  }

  public triggerKeeperChirp(): void {
    this.keeper.manualIdleSeconds = 0;
    this.keeper.nodTimer = 0.85;
    this.keeper.mood = 'celebrate';
    this.keeper.moodTimer = 1.4;
    this.setKeeperSpeech(this.lastDefaultCallout, this.activeTheme.ochre, 2.0);
    if (this.keeper.hopHeight <= 2) {
      this.keeper.hopVel = 185;
    }
    this.callbacks.onKeeperChirp?.();
  }

  public announceScenario(scenario: ProtocolScenario): void {
    this.setKeeperSpeech(
      scenario.shortLabel.toUpperCase(),
      toneColor(scenario.badgeTone, this.activeTheme),
      2.6,
    );
    this.keeper.nodTimer = 0.9;
    this.keeper.mood = 'alert';
    this.keeper.moodTimer = 1.5;
    if (this.keeper.hopHeight <= 2) {
      this.keeper.hopVel = 195;
    }
  }

  public handleEvents(events: readonly ProtocolEvent[]): void {
    for (const event of events) {
      const accent = toneColor(event.tone, this.activeTheme);
      this.setKeeperSpeech(event.callout, accent, 2.4);

      switch (event.kind) {
        case 'PROPOSAL':
          this.stampFlashTimer = 0.9;
          this.keeper.nodTimer = 0.7;
          this.keeper.mood = 'happy';
          this.keeper.moodTimer = 1.3;
          if (this.keeper.hopHeight <= 2) {
            this.keeper.hopVel = 185;
          }
          break;
        case 'QUORUM':
          this.keeper.nodTimer = 1.0;
          this.keeper.mood = 'happy';
          this.keeper.moodTimer = 1.3;
          break;
        case 'FINALIZED':
          this.verdictFlashTimer = 1.0;
          this.keeper.nodTimer = 1.1;
          this.keeper.mood = 'celebrate';
          this.keeper.moodTimer = 1.9;
          if (this.keeper.hopHeight <= 2) {
            this.keeper.hopVel = 230;
          }
          break;
        case 'TIMEOUT':
          this.verdictFlashTimer = 0.85;
          this.keeper.mood = 'worried';
          this.keeper.moodTimer = 1.6;
          break;
        case 'FAULT':
          this.verdictFlashTimer = 1.0;
          this.keeper.mood = 'alert';
          this.keeper.moodTimer = 1.7;
          if (this.keeper.hopHeight <= 2) {
            this.keeper.hopVel = 165;
          }
          break;
        default: {
          const _exhaustive: never = event.kind;
          void _exhaustive;
        }
      }
    }
  }

  public update(dtSeconds: number, frame: ProtocolFrame): void {
    const dt = clamp(dtSeconds, 0, 0.05);
    this.elapsedSeconds += dt;
    this.syncFrameTheme(frame);

    this.stampFlashTimer = Math.max(0, this.stampFlashTimer - dt);
    this.verdictFlashTimer = Math.max(0, this.verdictFlashTimer - dt);

    for (const mote of this.motes) {
      mote.x += mote.vx * dt;
      mote.y += mote.vy * dt;
      if (mote.y < -0.05) {
        mote.y = 1.05;
        mote.x = (mote.x + 0.37) % 1;
      }
      if (mote.x < -0.05) {
        mote.x = 1.05;
      } else if (mote.x > 1.05) {
        mote.x = -0.05;
      }
    }

    this.updateKeeper(dt);
    this.updateReeds(dt);
  }

  public render(frame: ProtocolFrame): void {
    this.syncFrameTheme(frame);
    this.ensureBackdrop();

    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    if (this.backdropCanvas !== null) {
      ctx.drawImage(this.backdropCanvas, 0, 0, this.width, this.height);
    } else {
      ctx.fillStyle = this.activeTheme.bg;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    const boilFrame = getBoilFrame(this.elapsedSeconds, 7);
    this.hitRegions = [];

    this.drawSkyAmbient(ctx, this.safeBounds, this.activeTheme);
    this.drawContent(ctx, this.safeBounds, frame, this.activeTheme, boilFrame);
    this.drawHoverHighlight(ctx);

    ctx.restore();

    if (this.pointerInside) {
      this.syncHoverFeedback();
    }
  }

  public resize(): void {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;

    this.width = Math.max(320, vw);
    this.height = Math.max(420, vh);
    this.dpr = dpr;

    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;

    const prevLane = this.keeperLane;
    const relKeeper =
      prevLane.w > 1 ? clamp((this.keeper.x - prevLane.x) / prevLane.w, 0.08, 0.92) : 0.44;

    this.safeBounds = this.computeSafeBounds(this.width, this.height);
    this.keeperLane = this.defaultKeeperLane(this.safeBounds);
    this.onResize(this.safeBounds);

    const lanePad = this.safeBounds.isMobile ? 20 : 34;
    const minX = this.keeperLane.x + lanePad;
    const maxX = Math.max(minX, this.keeperLane.x + this.keeperLane.w - lanePad);
    this.keeper.x = clamp(this.keeperLane.x + relKeeper * this.keeperLane.w, minX, maxX);
    this.keeper.patrolTargetX = clamp(this.keeper.patrolTargetX, minX, maxX);
    this.backdropKey = '';
  }

  public destroy(): void {
    window.removeEventListener('resize', this.onWindowResize);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.resizeObserver?.disconnect();
  }

  protected abstract drawContent(
    ctx: CanvasRenderingContext2D,
    bounds: SafeBounds,
    frame: ProtocolFrame,
    palette: ThemePalette,
    boilFrame: BoilFrame,
  ): void;

  protected onResize(_bounds: SafeBounds): void {
    return;
  }

  protected onChainChanged(_frame: ProtocolFrame): void {
    return;
  }

  protected registerHit(
    key: string,
    rect: Rect,
    inspect: ProtocolInspectable,
    badgeOverride?: string,
  ): void {
    this.hitRegions.push({
      key,
      rect,
      inspect,
      loupe: buildInspectableLoupe(inspect, badgeOverride),
    });
  }

  protected setKeeperSpeech(text: string, accent: string, durationSec: number): void {
    this.keeper.speechText = text;
    this.keeper.speechAccent = accent;
    this.keeper.speechTimer = durationSec;
  }

  protected drawKeeperAndReeds(
    ctx: CanvasRenderingContext2D,
    laneRect: Rect,
    frame: ProtocolFrame,
    palette: ThemePalette,
    boilFrame: BoilFrame,
  ): void {
    this.keeperLane = laneRect;
    const isMobile = this.safeBounds.isMobile;
    const horizonY = laneRect.y + laneRect.h - (isMobile ? 10 : 20);
    const pad = isMobile ? 18 : 34;
    const minX = laneRect.x + pad;
    const maxX = Math.max(minX, laneRect.x + laneRect.w - pad);
    this.keeper.x = clamp(this.keeper.x, minX, maxX);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(laneRect.x, horizonY - 2);
    ctx.quadraticCurveTo(
      laneRect.x + laneRect.w * 0.28,
      horizonY - 12,
      laneRect.x + laneRect.w * 0.56,
      horizonY - 3,
    );
    ctx.quadraticCurveTo(
      laneRect.x + laneRect.w * 0.82,
      horizonY + 5,
      laneRect.x + laneRect.w,
      horizonY - 6,
    );
    ctx.lineTo(laneRect.x + laneRect.w, laneRect.y + laneRect.h);
    ctx.lineTo(laneRect.x, laneRect.y + laneRect.h);
    ctx.closePath();
    ctx.fillStyle = palette.isDark
      ? hexToRgba(palette.surfaceAlt, 0.5)
      : hexToRgba(palette.surface, 0.72);
    ctx.fill();
    ctx.restore();

    drawInkPath(
      ctx,
      [
        { x: laneRect.x + 2, y: horizonY },
        { x: laneRect.x + laneRect.w * 0.34, y: horizonY - 4 },
        { x: laneRect.x + laneRect.w * 0.68, y: horizonY + 1 },
        { x: laneRect.x + laneRect.w - 2, y: horizonY - 3 },
      ],
      {
        strokeStyle: hexToRgba(palette.cobalt, palette.isDark ? 0.42 : 0.44),
        lineWidth: 1.35,
        wobble: 0.6,
        doublePass: false,
        seed: 709,
      },
    );

    const reedBaseH = isMobile ? 20 : clamp(laneRect.h * 0.44, 24, 42);
    for (let i = 0; i < this.reeds.length; i += 1) {
      if (i % 2 !== 0 || (isMobile && i % 4 !== 0)) {
        continue;
      }
      const reed = this.reeds[i]!;
      const rx = laneRect.x + reed.normX * laneRect.w;
      const ry = horizonY + 3 + (i % 3) * 2;
      drawSwayingReed(
        ctx,
        rx,
        ry,
        reedBaseH * reed.heightFactor,
        reed.bend,
        palette,
        reed.seed,
      );
    }

    const k = this.keeper;
    const keeperScale = isMobile
      ? clamp(laneRect.h / 108, 0.44, 0.58)
      : clamp(laneRect.h / 106, 0.62, 0.92);
    const keeperY = horizonY + 1;
    const nodPhase =
      k.nodTimer > 0
        ? Math.sin(k.nodTimer * Math.PI * 3.5) * 1.15
        : Math.sin(this.elapsedSeconds * 1.9) * 0.12;

    drawCritter(
      ctx,
      {
        x: k.x,
        y: keeperY,
        role: 'keeper',
        species: frame.mascotSpecies,
        facing: k.facing,
        scale: keeperScale,
        accentColor: palette.cobalt,
        mood: k.mood,
        nodPhase,
        walkPhase: k.walkPhase,
        flapPhase: k.flapPhase,
        hopHeight: k.hopHeight,
        blink: k.blinkDuration > 0 ? 1 : 0,
        bellyLagX: k.bellyLagX,
        bellyLagY: k.bellyLagY,
        lanternGlow: 0.72 + 0.28 * Math.sin(this.elapsedSeconds * 3.4),
        lod: isMobile || keeperScale < 0.64 ? 'compact' : 'full',
        boilFrame,
        seed: 777,
        ...(isMobile ? {} : { label: frame.keeperLabel }),
      },
      palette,
    );

    if (k.speechTimer > 0 && k.speechText.length > 0) {
      const alpha = clamp(k.speechTimer * 1.8, 0, 1);
      const bubbleScale = isMobile ? 0.74 : 0.92;
      const maxBubbleOuterW = Math.max(44 * bubbleScale, laneRect.w - 20);
      const maxBubbleTextW = Math.max(24, maxBubbleOuterW / bubbleScale - 24);
      ctx.save();
      ctx.font = `700 10.5px ${MONO_FONT}`;
      const speechText = truncateText(ctx, k.speechText, maxBubbleTextW);
      const measuredW = Math.max(44, Math.ceil(ctx.measureText(speechText).width + 18));
      ctx.restore();
      const halfBubbleW = measuredW * bubbleScale * 0.5 + 3;
      const minBubbleX = laneRect.x + 10 + halfBubbleW;
      const maxBubbleX = laneRect.x + laneRect.w - 10 - halfBubbleW;
      const bubbleX =
        minBubbleX <= maxBubbleX
          ? clamp(k.x, minBubbleX, maxBubbleX)
          : laneRect.x + laneRect.w * 0.5;
      const minBubbleY = laneRect.y + 30 * bubbleScale;
      const desiredBubbleY = keeperY - (isMobile ? 40 : 72) * (keeperScale / 0.86) - k.hopHeight;
      const bubbleY = clamp(desiredBubbleY, minBubbleY, Math.max(minBubbleY, keeperY - 14));
      drawSpeechBubble(
        ctx,
        bubbleX,
        bubbleY,
        speechText,
        palette,
        k.speechAccent ?? palette.ochre,
        {
          scale: bubbleScale,
          alpha,
          tailSide: 'center',
          boilFrame,
          seed: 781,
        },
      );
    }

    for (let i = 0; i < this.reeds.length; i += 1) {
      if (i % 2 !== 1 || (isMobile && i % 4 !== 1)) {
        continue;
      }
      const reed = this.reeds[i]!;
      const rx = laneRect.x + reed.normX * laneRect.w;
      const ry = horizonY + 6 + (i % 2) * 2.5;
      drawSwayingReed(
        ctx,
        rx,
        ry,
        reedBaseH * 0.8 * reed.heightFactor,
        reed.bend,
        palette,
        reed.seed,
      );
    }
  }

  private syncFrameTheme(frame: ProtocolFrame): void {
    this.lastFrame = frame;
    this.lastDefaultCallout = frame.keeperDefaultCallout;
    const nextTheme = withChainAccent(this.baseTheme, frame.accent);
    if (nextTheme.cobalt !== this.activeTheme.cobalt || nextTheme.id !== this.activeTheme.id) {
      this.activeTheme = nextTheme;
      this.backdropKey = '';
    }

    if (frame.chainId !== this.lastChainId) {
      this.lastChainId = frame.chainId;
      this.lastRoundLabel = frame.roundLabel;
      this.stampFlashTimer = 0;
      this.verdictFlashTimer = 0;
      this.setKeeperSpeech(frame.keeperDefaultCallout, this.activeTheme.cobalt, 2.4);
      this.keeper.nodTimer = 0.85;
      this.keeper.mood = 'happy';
      this.keeper.moodTimer = 1.5;
      if (this.keeper.hopHeight <= 2) {
        this.keeper.hopVel = 185;
      }
      this.onChainChanged(frame);
    } else if (frame.roundLabel !== this.lastRoundLabel) {
      this.lastRoundLabel = frame.roundLabel;
      this.stampFlashTimer = 0;
      this.verdictFlashTimer = 0;
    }
  }

  private measureSafeAreas(height: number, isMobile: boolean): {
    readonly safeTop: number;
    readonly safeBottom: number;
  } {
    let safeTop = isMobile ? 142 : 124;
    let safeBottom = 34;

    if (typeof document !== 'undefined') {
      const topIds = ['hud-top', 'chain-bar', 'scenario-bar', 'phase-banner'] as const;
      let maxBottom = 0;
      for (const id of topIds) {
        const el = document.getElementById(id);
        if (el !== null) {
          const rect = el.getBoundingClientRect();
          if (rect.height > 0 && rect.bottom > maxBottom) {
            maxBottom = rect.bottom;
          }
        }
      }
      if (maxBottom > 40) {
        safeTop = Math.ceil(maxBottom + 8);
      }

      const colophon = document.querySelector('.colophon');
      if (colophon !== null) {
        const rect = colophon.getBoundingClientRect();
        if (rect.height > 0 && rect.top < height) {
          safeBottom = Math.ceil(Math.max(28, height - rect.top + 6));
        }
      }
    }

    safeTop = clamp(safeTop, 88, Math.max(88, Math.floor(height * 0.34)));
    safeBottom = clamp(safeBottom, 24, 52);
    return { safeTop, safeBottom };
  }

  private computeSafeBounds(width: number, height: number): SafeBounds {
    const isMobile = width < MOBILE_BREAKPOINT;
    const { safeTop, safeBottom } = this.measureSafeAreas(height, isMobile);
    const padX = isMobile ? 8 : 16;
    const usableW = Math.max(280, width - padX * 2);
    const usableH = Math.max(280, height - safeTop - safeBottom);
    return {
      width,
      height,
      safeTop,
      safeBottom,
      padX,
      usableX: padX,
      usableY: safeTop,
      usableW,
      usableH,
      isMobile,
    };
  }

  private defaultKeeperLane(bounds: SafeBounds): Rect {
    const laneH = bounds.isMobile ? 64 : 92;
    return {
      x: bounds.usableX,
      y: bounds.usableY + bounds.usableH - laneH,
      w: bounds.usableW,
      h: laneH,
    };
  }

  private ensureBackdrop(): void {
    const theme = this.activeTheme;
    const b = this.safeBounds;
    const key = `${this.width}x${this.height}@${this.dpr}:${theme.id}:${theme.cobalt}:${b.safeTop}:${b.safeBottom}`;
    if (this.backdropKey === key && this.backdropCanvas !== null) {
      return;
    }
    this.backdropKey = key;

    if (typeof document === 'undefined') {
      return;
    }
    if (this.backdropCanvas === null) {
      this.backdropCanvas = document.createElement('canvas');
    }
    this.backdropCanvas.width = Math.round(this.width * this.dpr);
    this.backdropCanvas.height = Math.round(this.height * this.dpr);

    const g = this.backdropCanvas.getContext('2d');
    if (g === null) {
      return;
    }

    g.save();
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const pattern = createPaperPattern(g, this.baseTheme);
    if (pattern !== null) {
      g.fillStyle = pattern;
      g.fillRect(0, 0, this.width, this.height);
    } else {
      g.fillStyle = theme.bg;
      g.fillRect(0, 0, this.width, this.height);
    }

    const skyGrad = g.createLinearGradient(0, b.safeTop, 0, this.height);
    skyGrad.addColorStop(0, hexToRgba(theme.cobalt, theme.isDark ? 0.14 : 0.11));
    skyGrad.addColorStop(0.55, hexToRgba(theme.bgWarm, theme.isDark ? 0.06 : 0.08));
    skyGrad.addColorStop(1, hexToRgba(theme.surfaceAlt, theme.isDark ? 0.18 : 0.24));
    g.fillStyle = skyGrad;
    g.fillRect(0, 0, this.width, this.height);

    const driftY = this.height - b.safeBottom - 16;
    g.beginPath();
    g.moveTo(0, driftY - 12);
    g.quadraticCurveTo(this.width * 0.24, driftY - 38, this.width * 0.52, driftY - 18);
    g.quadraticCurveTo(this.width * 0.8, driftY + 4, this.width, driftY - 24);
    g.lineTo(this.width, this.height);
    g.lineTo(0, this.height);
    g.closePath();
    g.fillStyle = hexToRgba(theme.cobalt, theme.isDark ? 0.12 : 0.08);
    g.fill();

    g.beginPath();
    g.moveTo(0, driftY + 4);
    g.quadraticCurveTo(this.width * 0.3, driftY - 16, this.width * 0.62, driftY - 2);
    g.quadraticCurveTo(this.width * 0.86, driftY + 10, this.width, driftY - 8);
    g.lineTo(this.width, this.height);
    g.lineTo(0, this.height);
    g.closePath();
    g.fillStyle = theme.isDark
      ? hexToRgba(theme.surfaceAlt, 0.42)
      : hexToRgba(theme.surface, 0.58);
    g.fill();

    g.restore();
  }

  private drawSkyAmbient(
    ctx: CanvasRenderingContext2D,
    bounds: SafeBounds,
    theme: ThemePalette,
  ): void {
    const sunRadius = bounds.isMobile ? 22 : 34;
    const sunX = bounds.width - bounds.padX - sunRadius - 12;
    const sunY = bounds.safeTop + sunRadius + 8;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, bounds.safeTop, bounds.width, bounds.usableH + bounds.safeBottom);
    ctx.clip();

    const clouds: readonly {
      readonly offset: number;
      readonly speed: number;
      readonly yFrac: number;
      readonly w: number;
      readonly h: number;
      readonly alpha: number;
    }[] = bounds.isMobile
      ? [
          { offset: 0.14, speed: 0.009, yFrac: 0.12, w: 60, h: 22, alpha: 0.6 },
          { offset: 0.64, speed: 0.007, yFrac: 0.26, w: 50, h: 18, alpha: 0.5 },
        ]
      : [
          { offset: 0.12, speed: 0.0085, yFrac: 0.1, w: 94, h: 32, alpha: 0.68 },
          { offset: 0.48, speed: 0.006, yFrac: 0.22, w: 76, h: 26, alpha: 0.58 },
          { offset: 0.8, speed: 0.0075, yFrac: 0.36, w: 84, h: 28, alpha: 0.5 },
        ];

    const span = bounds.width + 130;
    for (const cloud of clouds) {
      const frac = (cloud.offset + this.elapsedSeconds * cloud.speed) % 1;
      const cx = -65 + frac * span;
      const cy = bounds.safeTop + bounds.usableH * cloud.yFrac;
      drawPastelCloud(ctx, cx, cy, cloud.w, cloud.h, theme, cloud.alpha);
    }

    ctx.save();
    ctx.globalAlpha = 0.72;
    drawStippledSunburst(ctx, sunX, sunY, sunRadius, theme, this.elapsedSeconds * 0.12);
    ctx.restore();

    for (let i = 0; i < this.motes.length; i += 1) {
      const mote = this.motes[i]!;
      const mx = bounds.usableX + mote.x * bounds.usableW;
      const my = bounds.safeTop + mote.y * bounds.usableH;
      const shimmer = 0.55 + 0.45 * Math.sin(this.elapsedSeconds * 2.2 + mote.phase);
      const crystalColor =
        i % 3 === 0 ? theme.cobalt : theme.isDark ? theme.ink : theme.surface;
      ctx.fillStyle = hexToRgba(crystalColor, mote.alpha * shimmer);
      if (i % 3 === 0) {
        const r = mote.radius * 1.15;
        ctx.beginPath();
        ctx.moveTo(mx, my - r);
        ctx.lineTo(mx + r * 0.35, my - r * 0.35);
        ctx.lineTo(mx + r, my);
        ctx.lineTo(mx + r * 0.35, my + r * 0.35);
        ctx.lineTo(mx, my + r);
        ctx.lineTo(mx - r * 0.35, my + r * 0.35);
        ctx.lineTo(mx - r, my);
        ctx.lineTo(mx - r * 0.35, my - r * 0.35);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(mx, my, mote.radius * 0.85, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  private updateKeeper(dt: number): void {
    const k = this.keeper;
    const lane = this.keeperLane;
    const pad = this.safeBounds.isMobile ? 18 : 34;
    const minX = lane.x + pad;
    const maxX = Math.max(minX, lane.x + lane.w - pad);
    const speed = this.safeBounds.isMobile ? 96 : 155;

    let desiredVx = 0;
    if (this.moveInput !== 0) {
      k.manualIdleSeconds = 0;
      k.clickTargetX = null;
      desiredVx = this.moveInput * speed;
    } else if (k.clickTargetX !== null) {
      k.manualIdleSeconds = 0;
      const dx = k.clickTargetX - k.x;
      if (Math.abs(dx) < 8) {
        k.clickTargetX = null;
      } else {
        desiredVx = Math.sign(dx) * speed * 0.9;
      }
    } else {
      k.manualIdleSeconds += dt;
      if (k.manualIdleSeconds >= KEEPER_MANUAL_IDLE_RESUME_SEC) {
        const dx = k.patrolTargetX - k.x;
        if (Math.abs(dx) < 10) {
          k.patrolWait -= dt;
          if (k.patrolWait <= 0) {
            const span = Math.max(20, maxX - minX);
            const nextFrac =
              0.14 + (Math.sin(this.elapsedSeconds * 1.73 + k.x * 0.03) + 1) * 0.36;
            k.patrolTargetX = minX + nextFrac * span;
            k.patrolWait = 1.2 + Math.abs(Math.cos(this.elapsedSeconds)) * 1.8;
          }
        } else {
          desiredVx = Math.sign(dx) * speed * 0.45;
        }
      }
    }

    const prevVx = k.vx;
    k.vx = lerp(k.vx, desiredVx, Math.min(1, dt * 9));
    k.x = clamp(k.x + k.vx * dt, minX, maxX);

    if (Math.abs(k.vx) > 6) {
      k.facing = k.vx >= 0 ? 1 : -1;
      k.walkPhase += dt * (4.5 + Math.abs(k.vx) * 0.04);
      k.flapPhase += dt * 5.2;
    } else {
      k.flapPhase += dt * 1.6;
    }

    if (k.hopHeight > 0 || k.hopVel !== 0) {
      k.hopHeight += k.hopVel * dt;
      k.hopVel -= 680 * dt;
      if (k.hopHeight <= 0) {
        k.hopHeight = 0;
        k.hopVel = 0;
      }
    }

    const accelX = (k.vx - prevVx) / Math.max(0.008, dt);
    const targetLagX = clamp(-accelX * 0.004 - k.vx * 0.012, -4.5, 4.5);
    const targetLagY = clamp(k.hopVel * 0.01, -3.5, 3.5);
    k.bellyLagX = lerp(k.bellyLagX, targetLagX, Math.min(1, dt * 11));
    k.bellyLagY = lerp(k.bellyLagY, targetLagY, Math.min(1, dt * 11));

    if (k.nodTimer > 0) {
      k.nodTimer = Math.max(0, k.nodTimer - dt);
    }

    k.blinkTimer -= dt;
    if (k.blinkTimer <= 0) {
      k.blinkDuration = 0.14;
      k.blinkTimer = 2.6 + (Math.sin(this.elapsedSeconds * 2.1) + 1) * 1.4;
    }
    if (k.blinkDuration > 0) {
      k.blinkDuration = Math.max(0, k.blinkDuration - dt);
    }

    if (k.moodTimer > 0) {
      k.moodTimer = Math.max(0, k.moodTimer - dt);
      if (k.moodTimer === 0) {
        k.mood = 'idle';
      }
    }

    if (k.speechTimer > 0) {
      k.speechTimer = Math.max(0, k.speechTimer - dt);
    }
  }

  private updateReeds(dt: number): void {
    const lane = this.keeperLane;
    for (let i = 0; i < this.reeds.length; i += 1) {
      const reed = this.reeds[i]!;
      const rx = lane.x + reed.normX * lane.w;
      const ambient = Math.sin(this.elapsedSeconds * 1.8 + reed.seed * 0.17) * 5.5;

      const dist = rx - this.keeper.x;
      if (Math.abs(dist) < 26 && Math.abs(this.keeper.vx) > 12 && this.keeper.hopHeight < 18) {
        const push = (dist >= 0 ? 1 : -1) * (1 - Math.abs(dist) / 26) * 28;
        reed.bendVel += push * dt * 24;
        if (reed.pluckCooldown <= 0) {
          reed.pluckCooldown = 0.55;
          this.callbacks.onReedPluck?.(i);
        }
      }

      if (reed.pluckCooldown > 0) {
        reed.pluckCooldown = Math.max(0, reed.pluckCooldown - dt);
      }

      const springForce = (ambient - reed.bend) * 28;
      reed.bendVel = (reed.bendVel + springForce * dt) * Math.exp(-5.2 * dt);
      reed.bend = clamp(reed.bend + reed.bendVel * dt, -34, 34);
    }
  }

  private drawHoverHighlight(ctx: CanvasRenderingContext2D): void {
    if (this.hoveredRegionKey === null) {
      return;
    }
    const region = this.hitRegions.find((r) => r.key === this.hoveredRegionKey);
    if (region === undefined) {
      return;
    }

    const { x, y, w, h } = region.rect;
    const arm = Math.min(11, w * 0.35, h * 0.35);
    const pad = 2;

    ctx.save();
    ctx.strokeStyle = this.activeTheme.cobalt;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'square';

    const corners: readonly (readonly [number, number, number, number, number, number])[] = [
      [x - pad, y - pad + arm, x - pad, y - pad, x - pad + arm, y - pad],
      [x + w + pad - arm, y - pad, x + w + pad, y - pad, x + w + pad, y - pad + arm],
      [x - pad, y + h + pad - arm, x - pad, y + h + pad, x - pad + arm, y + h + pad],
      [
        x + w + pad - arm,
        y + h + pad,
        x + w + pad,
        y + h + pad,
        x + w + pad,
        y + h + pad - arm,
      ],
    ];

    for (const [x0, y0, x1, y1, x2, y2] of corners) {
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private findHitAt(x: number, y: number): HitRegion | null {
    for (let i = this.hitRegions.length - 1; i >= 0; i -= 1) {
      const region = this.hitRegions[i]!;
      if (pointInRect(x, y, region.rect)) {
        return region;
      }
    }
    return null;
  }

  private handlePointerMove(event: PointerEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    this.pointerX = event.clientX - rect.left;
    this.pointerY = event.clientY - rect.top;
    this.pointerClientX = event.clientX;
    this.pointerClientY = event.clientY;
    this.pointerInside = true;
    this.syncHoverFeedback();
  }

  private syncHoverFeedback(): void {
    const hit = this.findHitAt(this.pointerX, this.pointerY);
    if (hit !== null) {
      this.hoveredRegionKey = hit.key;
      this.canvas.style.cursor = 'pointer';
      this.callbacks.onHover(hit.loupe, this.pointerClientX, this.pointerClientY);
      return;
    }

    this.hoveredRegionKey = null;
    const onLane = pointInRect(this.pointerX, this.pointerY, this.keeperLane);
    this.canvas.style.cursor = onLane ? 'crosshair' : 'default';
    this.callbacks.onHover(null, 0, 0);
  }

  private handlePointerDown(event: PointerEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    const hit = this.findHitAt(x, y);
    if (hit !== null) {
      this.callbacks.onSelect(hit.inspect);
      return;
    }

    const stageArea: Rect = {
      x: this.safeBounds.usableX,
      y: this.safeBounds.usableY,
      w: this.safeBounds.usableW,
      h: this.safeBounds.usableH,
    };
    if (pointInRect(x, y, stageArea)) {
      const lane = this.keeperLane;
      const pad = this.safeBounds.isMobile ? 18 : 28;
      const minX = lane.x + pad;
      const maxX = Math.max(minX, lane.x + lane.w - pad);
      this.keeper.clickTargetX = clamp(x, minX, maxX);
      this.keeper.manualIdleSeconds = 0;
      this.triggerKeeperHop();
      if (this.lastFrame !== null) {
        this.setKeeperSpeech('ON MY WAY!', this.activeTheme.ochre, 1.5);
      }
    }
  }
}
