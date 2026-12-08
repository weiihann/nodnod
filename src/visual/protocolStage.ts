import type {
  ChainAccent,
  FrameTone,
  LiveChainId,
  ProtocolEvent,
  ProtocolFrame,
  ProtocolGraphNode,
  ProtocolInspectable,
  ProtocolMeter,
  ProtocolScenario,
} from '../core/protocol.ts';
import type { LoupePayload } from '../ui/loupe.ts';
import {
  drawCritter,
  drawSpeechBubble,
  type CritterMood,
} from './critters.ts';
import {
  MONO_FONT,
  createPaperPattern,
  drawCircuitRail,
  drawDitherRect,
  drawEnvelope,
  drawInkPath,
  drawInkRoundedRect,
  drawPastelCloud,
  drawPayloadParcel,
  drawStenciledTag,
  drawStippledSunburst,
  drawSwayingReed,
  drawWaxSeal,
  getBoilFrame,
  hashSeed,
  mulberry32,
  type BoilFrame,
  type Point,
} from './ink.ts';
import {
  contrastInkFor,
  getBuilderColor,
  hexToRgba,
  type ThemePalette,
} from './themes.ts';

export interface ProtocolStageCallbacks {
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

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface HitRegion {
  readonly key: string;
  readonly rect: Rect;
  readonly inspect: ProtocolInspectable;
  readonly loupe: LoupePayload;
}

interface MoteParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  phase: number;
  alpha: number;
}

interface ReedState {
  readonly normX: number;
  readonly heightFactor: number;
  readonly seed: number;
  bend: number;
  bendVel: number;
  pluckCooldown: number;
}

interface KeeperState {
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

interface StageLayout {
  readonly width: number;
  readonly height: number;
  readonly isMobile: boolean;
  readonly safeTop: number;
  readonly safeBottom: number;
  readonly meadow: Rect;
  readonly producerBand: Rect;
  readonly voterBand: Rect;
  readonly keeperBand: Rect;
  readonly horizonY: number;
  readonly spine: Rect;
  readonly tiers: readonly [Rect, Rect, Rect, Rect];
}

const MOBILE_BREAKPOINT = 860;
const MOTE_COUNT = 18;
const REED_COUNT = 11;
const KEEPER_MANUAL_IDLE_RESUME_SEC = 4.5;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  const c = clamp(t, 0, 1);
  return 1 - (1 - c) * (1 - c) * (1 - c);
}

function quadBezierPoint(p0: Point, p1: Point, p2: Point, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
    y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
  };
}

function pointInRect(x: number, y: number, rect: Rect): boolean {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}

function truncateText(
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

function toneColor(tone: FrameTone, theme: ThemePalette): string {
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

function inspectableToLoupe(inspect: ProtocolInspectable): LoupePayload {
  const rowDigest = inspect.rows
    .slice(0, 3)
    .map((row) => row.value)
    .join('|');
  return {
    key: `${inspect.id}:${inspect.badge}:${rowDigest}`,
    eyebrow: inspect.eyebrow,
    title: inspect.title,
    badge: inspect.badge,
    badgeTone: inspect.badgeTone,
    lines: inspect.rows.slice(0, 3).map((row) => ({
      label: row.label,
      value: row.value,
    })),
    hint: 'Click to open protocol boarding pass',
  };
}

export class ProtocolStage {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly callbacks: ProtocolStageCallbacks;
  private baseTheme: ThemePalette;
  private activeTheme: ThemePalette;

  private dpr = 1;
  private width = 1280;
  private height = 720;
  private layout: StageLayout;
  private backdropCanvas: HTMLCanvasElement | null = null;
  private backdropKey = '';

  private elapsedSeconds = 0;
  private moveInput: -1 | 0 | 1 = 0;
  private hitRegions: HitRegion[] = [];
  private hoveredRegionKey: string | null = null;
  private pointerX = -1;
  private pointerY = -1;
  private pointerClientX = 0;
  private pointerClientY = 0;
  private pointerInside = false;

  private readonly motes: MoteParticle[] = [];
  private readonly reeds: ReedState[] = [];
  private readonly keeper: KeeperState;
  private readonly producerAnchors = new Map<number, Point>();
  private voterOrigin: Point = { x: 200, y: 320 };
  private tierTargets: Record<1 | 2 | 3, Point> = {
    1: { x: 760, y: 180 },
    2: { x: 760, y: 310 },
    3: { x: 760, y: 490 },
  };
  private tier2ParcelTarget: Point = { x: 760, y: 365 };

  private lastChainId: LiveChainId | null = null;
  private lastRoundLabel = '';
  private lastDefaultCallout = 'NOD NOD!';
  private stampFlashTimer = 0;
  private verdictFlashTimer = 0;
  private lastFrame: ProtocolFrame | null = null;

  private readonly resizeObserver: ResizeObserver | null;
  private readonly onWindowResize: () => void;
  private readonly onPointerMove: (event: PointerEvent) => void;
  private readonly onPointerLeave: () => void;
  private readonly onPointerDown: (event: PointerEvent) => void;

  constructor(
    canvas: HTMLCanvasElement,
    initialTheme: ThemePalette,
    callbacks: ProtocolStageCallbacks,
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

    this.layout = this.computeLayout(
      typeof window !== 'undefined' ? window.innerWidth : 1280,
      typeof window !== 'undefined' ? window.innerHeight : 720,
    );

    const rng = mulberry32(hashSeed('nodnod-protocol-meadow'));
    for (let i = 0; i < MOTE_COUNT; i += 1) {
      this.motes.push({
        x: rng(),
        y: rng(),
        vx: (rng() - 0.35) * 0.018,
        vy: -(0.006 + rng() * 0.014),
        radius: 1.5 + rng() * 2.6,
        phase: rng() * Math.PI * 2,
        alpha: 0.25 + rng() * 0.45,
      });
    }

    for (let i = 0; i < REED_COUNT; i += 1) {
      const frac = (i + 0.5) / REED_COUNT;
      this.reeds.push({
        normX: 0.05 + frac * 0.9,
        heightFactor: 0.72 + rng() * 0.45,
        seed: 400 + i * 37,
        bend: 0,
        bendVel: 0,
        pluckCooldown: 0,
      });
    }

    const startX = this.layout.meadow.x + this.layout.meadow.w * 0.42;
    this.keeper = {
      x: startX,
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
      speechTimer: 2.8,
      manualIdleSeconds: KEEPER_MANUAL_IDLE_RESUME_SEC,
      patrolTargetX: this.layout.meadow.x + this.layout.meadow.w * 0.66,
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

    this.drawMeadowAmbient(ctx);
    this.drawSpineCircuitRails(ctx, frame);
    this.drawTier01(ctx, frame, boilFrame);
    this.drawTier02(ctx, frame);
    this.drawTier03(ctx, frame, boilFrame);
    this.drawTier04(ctx, frame, boilFrame);

    this.drawProducerStalls(ctx, frame, boilFrame);
    this.drawVoterGrove(ctx, frame, boilFrame);
    this.drawMeadowReedsAndKeeper(ctx, frame, boilFrame);

    this.drawFlyingPackets(ctx, frame);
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

    const prevLane = this.layout.isMobile ? this.layout.keeperBand : this.layout.meadow;
    const relKeeper =
      prevLane.w > 1 ? clamp((this.keeper.x - prevLane.x) / prevLane.w, 0.08, 0.92) : 0.42;

    this.layout = this.computeLayout(this.width, this.height);
    const nextLane = this.layout.isMobile ? this.layout.keeperBand : this.layout.meadow;
    const lanePad = this.layout.isMobile ? 18 : 36;
    this.keeper.x = clamp(
      nextLane.x + relKeeper * nextLane.w,
      nextLane.x + lanePad,
      Math.max(nextLane.x + lanePad, nextLane.x + nextLane.w - lanePad),
    );
    this.keeper.patrolTargetX = clamp(
      this.keeper.patrolTargetX,
      nextLane.x + lanePad,
      Math.max(nextLane.x + lanePad, nextLane.x + nextLane.w - lanePad),
    );
    this.backdropKey = '';
  }

  public destroy(): void {
    window.removeEventListener('resize', this.onWindowResize);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.resizeObserver?.disconnect();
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
    } else if (frame.roundLabel !== this.lastRoundLabel) {
      this.lastRoundLabel = frame.roundLabel;
      this.stampFlashTimer = 0;
      this.verdictFlashTimer = 0;
    }
  }

  private setKeeperSpeech(text: string, accent: string, durationSec: number): void {
    this.keeper.speechText = text;
    this.keeper.speechAccent = accent;
    this.keeper.speechTimer = durationSec;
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
        safeTop = Math.ceil(maxBottom + 6);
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

  private computeLayout(width: number, height: number): StageLayout {
    const isMobile = width < MOBILE_BREAKPOINT;
    const { safeTop, safeBottom } = this.measureSafeAreas(height, isMobile);
    const padX = isMobile ? 8 : 14;
    const usableW = Math.max(280, width - padX * 2);
    const usableH = Math.max(300, height - safeTop - safeBottom);

    if (isMobile) {
      const gap = 8;
      const meadowH = Math.max(132, Math.floor(usableH * 0.34));
      const spineH = Math.max(160, usableH - meadowH - gap);

      const meadow: Rect = { x: padX, y: safeTop, w: usableW, h: meadowH };
      const producerBand: Rect = {
        x: meadow.x + 4,
        y: meadow.y + 4,
        w: meadow.w - 8,
        h: Math.floor(meadow.h * 0.52),
      };
      const voterBand: Rect = {
        x: meadow.x + 4,
        y: producerBand.y + producerBand.h + 2,
        w: Math.floor((meadow.w - 8) * 0.56),
        h: Math.max(44, meadow.y + meadow.h - (producerBand.y + producerBand.h) - 6),
      };
      const keeperLaneX = voterBand.x + voterBand.w + 4;
      const keeperBand: Rect = {
        x: keeperLaneX,
        y: producerBand.y + producerBand.h + 2,
        w: Math.max(54, meadow.x + meadow.w - 4 - keeperLaneX),
        h: Math.max(44, meadow.y + meadow.h - (producerBand.y + producerBand.h) - 6),
      };
      const horizonY = meadow.y + meadow.h - 10;

      const spine: Rect = {
        x: padX,
        y: meadow.y + meadow.h + gap,
        w: usableW,
        h: spineH,
      };
      const tierGap = 6;
      const totalInner = spine.h - tierGap * 3;
      const t1H = Math.floor(totalInner * 0.23);
      const t2H = Math.floor(totalInner * 0.22);
      const t3H = Math.floor(totalInner * 0.29);
      const t4H = Math.max(52, totalInner - t1H - t2H - t3H);

      const t1: Rect = { x: spine.x, y: spine.y, w: spine.w, h: t1H };
      const t2: Rect = { x: spine.x, y: t1.y + t1.h + tierGap, w: spine.w, h: t2H };
      const t3: Rect = { x: spine.x, y: t2.y + t2.h + tierGap, w: spine.w, h: t3H };
      const t4: Rect = { x: spine.x, y: t3.y + t3.h + tierGap, w: spine.w, h: t4H };

      return {
        width,
        height,
        isMobile,
        safeTop,
        safeBottom,
        meadow,
        producerBand,
        voterBand,
        keeperBand,
        horizonY,
        spine,
        tiers: [t1, t2, t3, t4],
      };
    }

    const gutter = 16;
    const meadowW = Math.floor((usableW - gutter) * 0.485);
    const spineW = usableW - gutter - meadowW;

    const meadow: Rect = { x: padX, y: safeTop, w: meadowW, h: usableH };
    const producerH = Math.floor(meadow.h * 0.35);
    const voterH = Math.floor(meadow.h * 0.3);
    const keeperH = Math.max(100, meadow.h - producerH - voterH - 12);

    const producerBand: Rect = {
      x: meadow.x + 8,
      y: meadow.y + 8,
      w: meadow.w - 16,
      h: producerH,
    };
    const voterBand: Rect = {
      x: meadow.x + 8,
      y: producerBand.y + producerBand.h + 6,
      w: meadow.w - 16,
      h: voterH,
    };
    const keeperBand: Rect = {
      x: meadow.x + 8,
      y: voterBand.y + voterBand.h + 6,
      w: meadow.w - 16,
      h: keeperH,
    };
    const horizonY = meadow.y + meadow.h - 22;

    const spine: Rect = {
      x: meadow.x + meadow.w + gutter,
      y: safeTop,
      w: spineW,
      h: usableH,
    };
    const tierGap = 11;
    const totalInner = spine.h - tierGap * 3;
    const t1H = Math.floor(totalInner * 0.235);
    const t2H = Math.floor(totalInner * 0.225);
    const t3H = Math.floor(totalInner * 0.285);
    const t4H = Math.max(96, totalInner - t1H - t2H - t3H);

    const t1: Rect = { x: spine.x, y: spine.y, w: spine.w, h: t1H };
    const t2: Rect = { x: spine.x, y: t1.y + t1.h + tierGap, w: spine.w, h: t2H };
    const t3: Rect = { x: spine.x, y: t2.y + t2.h + tierGap, w: spine.w, h: t3H };
    const t4: Rect = { x: spine.x, y: t3.y + t3.h + tierGap, w: spine.w, h: t4H };

    return {
      width,
      height,
      isMobile,
      safeTop,
      safeBottom,
      meadow,
      producerBand,
      voterBand,
      keeperBand,
      horizonY,
      spine,
      tiers: [t1, t2, t3, t4],
    };
  }

  private ensureBackdrop(): void {
    const theme = this.activeTheme;
    const key = `${this.width}x${this.height}@${this.dpr}:${theme.id}:${theme.cobalt}:${this.layout.safeTop}:${this.layout.safeBottom}`;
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

    const { meadow, spine, horizonY, isMobile } = this.layout;

    const skyGrad = g.createLinearGradient(meadow.x, meadow.y, meadow.x, meadow.y + meadow.h);
    skyGrad.addColorStop(0, hexToRgba(theme.cobalt, theme.isDark ? 0.16 : 0.14));
    skyGrad.addColorStop(0.55, hexToRgba(theme.bgWarm, theme.isDark ? 0.06 : 0.1));
    skyGrad.addColorStop(1, hexToRgba(theme.surfaceAlt, theme.isDark ? 0.16 : 0.24));
    g.fillStyle = skyGrad;
    g.fillRect(meadow.x, meadow.y, meadow.w, meadow.h);

    g.save();
    g.beginPath();
    g.moveTo(meadow.x, horizonY - 4);
    g.quadraticCurveTo(
      meadow.x + meadow.w * 0.22,
      horizonY - 26,
      meadow.x + meadow.w * 0.5,
      horizonY - 12,
    );
    g.quadraticCurveTo(
      meadow.x + meadow.w * 0.78,
      horizonY + 2,
      meadow.x + meadow.w,
      horizonY - 18,
    );
    g.lineTo(meadow.x + meadow.w, meadow.y + meadow.h);
    g.lineTo(meadow.x, meadow.y + meadow.h);
    g.closePath();
    g.fillStyle = hexToRgba(theme.cobalt, theme.isDark ? 0.16 : 0.14);
    g.fill();

    g.beginPath();
    g.moveTo(meadow.x, horizonY + 4);
    g.quadraticCurveTo(
      meadow.x + meadow.w * 0.28,
      horizonY - 13,
      meadow.x + meadow.w * 0.56,
      horizonY - 2,
    );
    g.quadraticCurveTo(
      meadow.x + meadow.w * 0.82,
      horizonY + 8,
      meadow.x + meadow.w,
      horizonY - 7,
    );
    g.lineTo(meadow.x + meadow.w, meadow.y + meadow.h);
    g.lineTo(meadow.x, meadow.y + meadow.h);
    g.closePath();
    g.fillStyle = theme.isDark
      ? hexToRgba(theme.surfaceAlt, 0.52)
      : hexToRgba(theme.surface, 0.76);
    g.fill();
    g.restore();

    drawInkPath(
      g,
      [
        { x: meadow.x + 2, y: horizonY },
        { x: meadow.x + meadow.w * 0.32, y: horizonY - 6 },
        { x: meadow.x + meadow.w * 0.68, y: horizonY + 2 },
        { x: meadow.x + meadow.w - 2, y: horizonY - 4 },
      ],
      {
        strokeStyle: hexToRgba(theme.cobalt, theme.isDark ? 0.48 : 0.5),
        lineWidth: 1.5,
        wobble: 0.7,
        doublePass: false,
        seed: 702,
      },
    );

    drawInkRoundedRect(g, meadow.x, meadow.y, meadow.w, meadow.h, 10, {
      strokeStyle: hexToRgba(theme.cobalt, theme.isDark ? 0.36 : 0.3),
      lineWidth: 1.25,
      wobble: 0.65,
      doublePass: false,
      seed: 101,
    });

    if (!isMobile) {
      const divX = meadow.x + meadow.w + (spine.x - (meadow.x + meadow.w)) * 0.5;
      g.strokeStyle = hexToRgba(theme.cobalt, 0.26);
      g.lineWidth = 1;
      g.setLineDash([4, 5]);
      g.beginPath();
      g.moveTo(divX, meadow.y + 8);
      g.lineTo(divX, meadow.y + meadow.h - 8);
      g.stroke();
      g.setLineDash([]);
    }

    for (let i = 0; i < this.layout.tiers.length; i += 1) {
      const tier = this.layout.tiers[i]!;
      drawInkRoundedRect(g, tier.x, tier.y, tier.w, tier.h, 8, {
        fillStyle: hexToRgba(theme.surface, theme.isDark ? 0.88 : 0.92),
        strokeStyle: hexToRgba(theme.cobalt, theme.isDark ? 0.4 : 0.34),
        lineWidth: 1.35,
        wobble: 0.6,
        doublePass: false,
        seed: 210 + i * 19,
      });
    }

    g.restore();
  }

  private updateKeeper(dt: number): void {
    const k = this.keeper;
    const lane = this.layout.isMobile ? this.layout.keeperBand : this.layout.meadow;
    const pad = this.layout.isMobile ? 18 : 34;
    const minX = lane.x + pad;
    const maxX = Math.max(minX, lane.x + lane.w - pad);
    const speed = this.layout.isMobile ? 96 : 155;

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
    const meadow = this.layout.meadow;
    for (let i = 0; i < this.reeds.length; i += 1) {
      const reed = this.reeds[i]!;
      const rx = meadow.x + reed.normX * meadow.w;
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

  private drawMeadowAmbient(ctx: CanvasRenderingContext2D): void {
    const theme = this.activeTheme;
    const { meadow, isMobile } = this.layout;
    const sunRadius = isMobile ? 20 : 32;
    const sunX = meadow.x + meadow.w - sunRadius - 10;
    const sunY = meadow.y + sunRadius + 8;

    ctx.save();
    ctx.beginPath();
    ctx.rect(meadow.x + 2, meadow.y + 2, meadow.w - 4, meadow.h - 4);
    ctx.clip();

    const clouds: readonly {
      readonly offset: number;
      readonly speed: number;
      readonly yFrac: number;
      readonly w: number;
      readonly h: number;
      readonly alpha: number;
    }[] = isMobile
      ? [
          { offset: 0.18, speed: 0.012, yFrac: 0.18, w: 54, h: 20, alpha: 0.68 },
          { offset: 0.66, speed: 0.009, yFrac: 0.34, w: 46, h: 17, alpha: 0.56 },
        ]
      : [
          { offset: 0.14, speed: 0.011, yFrac: 0.14, w: 84, h: 30, alpha: 0.72 },
          { offset: 0.52, speed: 0.0075, yFrac: 0.27, w: 68, h: 24, alpha: 0.62 },
          { offset: 0.82, speed: 0.0095, yFrac: 0.42, w: 74, h: 26, alpha: 0.54 },
        ];

    const span = meadow.w + 110;
    for (const cloud of clouds) {
      const frac = (cloud.offset + this.elapsedSeconds * cloud.speed) % 1;
      const cx = meadow.x - 55 + frac * span;
      const cy = meadow.y + meadow.h * cloud.yFrac;
      drawPastelCloud(ctx, cx, cy, cloud.w, cloud.h, theme, cloud.alpha);
    }

    drawStippledSunburst(ctx, sunX, sunY, sunRadius, theme, this.elapsedSeconds * 0.14);

    for (let i = 0; i < this.motes.length; i += 1) {
      const mote = this.motes[i]!;
      const mx = meadow.x + 8 + mote.x * (meadow.w - 16);
      const my = meadow.y + 8 + mote.y * (meadow.h - 28);
      const shimmer = 0.55 + 0.45 * Math.sin(this.elapsedSeconds * 2.4 + mote.phase);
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

  private drawProducerStalls(
    ctx: CanvasRenderingContext2D,
    frame: ProtocolFrame,
    boilFrame: BoilFrame,
  ): void {
    const theme = this.activeTheme;
    const band = this.layout.producerBand;
    const isMobile = this.layout.isMobile;
    const producers = frame.producers;
    if (producers.length === 0) {
      return;
    }

    const headerY = band.y + (isMobile ? 9 : 11);
    ctx.save();
    ctx.font = `700 ${isMobile ? 8 : 9.5}px ${MONO_FONT}`;
    const headerTitle = truncateText(ctx, frame.meadowTitle, band.w - 28);
    ctx.restore();

    drawStenciledTag(ctx, band.x + 2, headerY, headerTitle, theme, {
      fontSize: isMobile ? 8 : 9.5,
      paddingX: 6,
      paddingY: 2.5,
      dotColor: theme.cobalt,
    });

    const showExplainer = !isMobile && band.h >= 120 && frame.meadowSubtitle.length > 0;
    if (showExplainer) {
      ctx.save();
      ctx.font = `500 8.8px ${MONO_FONT}`;
      ctx.fillStyle = theme.inkMuted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(
        truncateText(ctx, frame.meadowSubtitle, band.w - 8),
        band.x + 4,
        headerY + 12,
      );
      ctx.restore();
    }

    const topY = headerY + (isMobile ? 12 : showExplainer ? 25 : 15);
    const stallH = Math.max(44, band.y + band.h - topY - 2);
    const gap = isMobile ? 5 : 8;
    const stallW = (band.w - gap * (producers.length - 1)) / producers.length;

    this.producerAnchors.clear();

    for (let i = 0; i < producers.length; i += 1) {
      const producer = producers[i]!;
      const sx = band.x + i * (stallW + gap);
      const sy = topY;
      const color = getBuilderColor(theme, producer.colorKey);
      const isLeader = producer.isLeader;
      const isFaulty = producer.isFaulty;

      const stallRect: Rect = { x: sx, y: sy, w: stallW, h: stallH };
      this.producerAnchors.set(i, { x: sx + stallW * 0.5, y: sy + stallH * 0.42 });

      const borderColor = isFaulty
        ? theme.vermilion
        : isLeader
          ? theme.cobalt
          : hexToRgba(theme.inkSoft, 0.45);

      drawInkRoundedRect(ctx, sx, sy, stallW, stallH, 8, {
        fillStyle: hexToRgba(theme.surface, theme.isDark ? 0.92 : 0.96),
        strokeStyle: borderColor,
        lineWidth: isLeader || isFaulty ? 2.15 : 1.3,
        ...(isLeader || isFaulty
          ? {
              washColor: isFaulty ? theme.vermilion : theme.cobalt,
              washAlpha: theme.isDark ? 0.24 : 0.16,
              theme,
            }
          : {}),
        ...(isFaulty ? { dash: [4, 3] } : {}),
        wobble: 0.6,
        doublePass: isLeader,
        seed: 310 + i * 23,
      });

      const awningH = isMobile ? 11 : 15;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(sx + 1, sy + 1, stallW - 2, awningH, [7, 7, 0, 0]);
      ctx.fillStyle = hexToRgba(
        isFaulty ? theme.vermilion : color,
        theme.isDark ? 0.8 : 0.92,
      );
      ctx.fill();

      ctx.font = `700 ${isMobile ? 8 : 9.5}px ${MONO_FONT}`;
      ctx.fillStyle = contrastInkFor(isFaulty ? theme.vermilion : color, theme);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const prefix = isFaulty ? '✕ ' : isLeader ? '★ ' : '';
      const titleText = truncateText(ctx, `${prefix}${producer.name.toUpperCase()}`, stallW - 8);
      ctx.fillText(titleText, sx + stallW * 0.5, sy + awningH * 0.5 + 1);
      ctx.restore();

      const barRatio = clamp(producer.barPct / 100, 0, 1);
      const barX = sx + 6;
      const barW = Math.max(12, stallW - 12);
      const barH = isMobile ? 6 : 8;
      const barY = sy + stallH - (isMobile ? 18 : 24);

      const showUpperBadge = !isMobile && stallH >= 96 && producer.sublabel.length > 0;
      const upperBadgeH = showUpperBadge ? 14 : 0;
      if (showUpperBadge) {
        ctx.save();
        ctx.font = `700 8.4px ${MONO_FONT}`;
        ctx.fillStyle = isFaulty ? theme.vermilion : isLeader ? theme.cobalt : theme.inkMuted;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(
          truncateText(ctx, producer.sublabel, stallW - 10),
          sx + stallW * 0.5,
          sy + awningH + 4,
        );
        ctx.restore();
      }

      ctx.fillStyle = hexToRgba(theme.inkMuted, 0.16);
      ctx.fillRect(barX, barY, barW, barH);
      drawDitherRect(
        ctx,
        barX,
        barY,
        barW * barRatio,
        barH,
        isFaulty ? theme.vermilion : color,
        isLeader ? 0.85 : 0.55,
      );
      ctx.strokeStyle = hexToRgba(theme.inkSoft, 0.45);
      ctx.lineWidth = 0.9;
      ctx.strokeRect(barX, barY, barW, barH);

      ctx.save();
      ctx.font = `600 ${isMobile ? 7.5 : 8.6}px ${MONO_FONT}`;
      ctx.fillStyle = theme.inkSoft;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const rightLabelSpace = !isMobile && producer.metricRight.length > 0 ? barW * 0.45 : 0;
      ctx.fillText(
        truncateText(ctx, producer.metricLeft, Math.max(18, barW - rightLabelSpace)),
        barX,
        barY + barH + 2.5,
      );

      if (!isMobile && producer.metricRight.length > 0) {
        ctx.textAlign = 'right';
        ctx.fillStyle = theme.inkMuted;
        ctx.fillText(
          truncateText(ctx, producer.metricRight, Math.max(18, barW * 0.48)),
          barX + barW,
          barY + barH + 2.5,
        );
      }
      ctx.restore();

      const critterSpaceH = Math.max(20, barY - (sy + awningH + upperBadgeH) - 4);
      const critterScale = isMobile
        ? clamp(critterSpaceH / 64, 0.34, 0.56)
        : clamp((critterSpaceH / 58) * 1.06, 0.52, 0.86);
      const critterX = sx + stallW * 0.5;
      const critterY = barY - 3;

      let mood: CritterMood = 'idle';
      let hopHeight = 0;
      let nodPhase = 0;
      if (isFaulty) {
        mood = 'worried';
        nodPhase = Math.sin(this.elapsedSeconds * 8 + i) * 0.35;
      } else if (isLeader) {
        if (frame.activePhaseIndex === 0) {
          mood = 'celebrate';
          hopHeight = Math.abs(Math.sin(this.elapsedSeconds * 5.2)) * 7;
          nodPhase = this.elapsedSeconds * 6.0;
        } else {
          mood = 'happy';
          nodPhase = Math.sin(this.elapsedSeconds * 3.1) * 0.55;
        }
      } else if (frame.activePhaseIndex === 0) {
        mood = 'determined';
        nodPhase = Math.sin(this.elapsedSeconds * 4.2 + i) * 0.4;
      }

      const hitKey = `producer:${producer.id}`;
      drawCritter(
        ctx,
        {
          x: critterX,
          y: critterY,
          role: 'builder',
          species: frame.mascotSpecies,
          facing: 1,
          scale: critterScale,
          accentColor: color,
          mood,
          hopHeight,
          nodPhase,
          flapPhase: this.elapsedSeconds * (isLeader ? 5 : 2.2) + i,
          builderProp: producer.prop,
          lod: isMobile || critterScale < 0.58 ? 'compact' : 'full',
          boilFrame,
          seed: 500 + i * 31,
          highlighted: this.hoveredRegionKey === hitKey,
        },
        theme,
      );

      this.hitRegions.push({
        key: hitKey,
        rect: stallRect,
        inspect: producer.inspect,
        loupe: inspectableToLoupe(producer.inspect),
      });
    }
  }

  private drawVoterGrove(
    ctx: CanvasRenderingContext2D,
    frame: ProtocolFrame,
    boilFrame: BoilFrame,
  ): void {
    const theme = this.activeTheme;
    const band = this.layout.voterBand;
    const isMobile = this.layout.isMobile;
    const voters = frame.voters;

    const tagY = band.y + (isMobile ? 8 : 11);
    if (!isMobile) {
      ctx.save();
      ctx.font = `700 9.5px ${MONO_FONT}`;
      const tagLabel = truncateText(
        ctx,
        `${voters.title} · ${voters.badgeText}`,
        band.w - 28,
      );
      ctx.restore();
      drawStenciledTag(ctx, band.x + 2, tagY, tagLabel, theme, {
        fontSize: 9.5,
        paddingX: 6,
        paddingY: 2.5,
        dotColor: voters.active ? theme.cobalt : theme.inkMuted,
      });
    }

    const groveRect: Rect = {
      x: band.x,
      y: isMobile ? band.y : tagY + 12,
      w: band.w,
      h: Math.max(38, band.y + band.h - (isMobile ? band.y : tagY + 12) - 2),
    };
    this.voterOrigin = {
      x: groveRect.x + groveRect.w * 0.78,
      y: groveRect.y + groveRect.h * 0.4,
    };

    const count = isMobile
      ? clamp(voters.count, 1, 4)
      : clamp(voters.count, 1, 8);
    const cols = Math.min(4, count);
    const rows = isMobile ? 1 : Math.max(1, Math.ceil(count / cols));
    const cellW = groveRect.w / cols;
    const cellH = groveRect.h / rows;
    const scale = clamp(Math.min(cellW / 54, cellH / 64), isMobile ? 0.34 : 0.44, 0.64);

    for (let idx = 0; idx < count; idx += 1) {
      const row = Math.floor(idx / cols);
      const col = idx % cols;
      const stagger = row % 2 === 1 ? cellW * 0.12 : -cellW * 0.06;
      const cx = groveRect.x + (col + 0.5) * cellW + stagger;
      const cy = groveRect.y + (row + 0.86) * cellH;

      const wave = this.elapsedSeconds * 6.5 - idx * 0.55;
      const nodPhase = voters.nodding
        ? Math.sin(wave) * Math.PI * 0.55
        : Math.sin(this.elapsedSeconds * 1.4 + idx * 0.8) * 0.18;
      const hopHeight =
        voters.nodding && Math.sin(wave) > 0.55 ? (Math.sin(wave) - 0.55) * 11 : 0;

      const scarfColor =
        idx % 3 === 0 ? theme.cobalt : idx % 3 === 1 ? theme.verdigris : theme.plum;

      drawCritter(
        ctx,
        {
          x: cx,
          y: cy,
          role: 'attester',
          species: frame.mascotSpecies,
          facing: 1,
          scale,
          accentColor: scarfColor,
          mood: voters.mood,
          nodPhase,
          hopHeight,
          flapPhase: this.elapsedSeconds * (voters.active ? 4.4 : 1.5) + idx,
          lod: 'compact',
          boilFrame,
          seed: 620 + idx * 17,
        },
        theme,
      );
    }

    this.hitRegions.push({
      key: `voters:${voters.inspect.id}`,
      rect: groveRect,
      inspect: voters.inspect,
      loupe: inspectableToLoupe(voters.inspect),
    });
  }

  private drawMeadowReedsAndKeeper(
    ctx: CanvasRenderingContext2D,
    frame: ProtocolFrame,
    boilFrame: BoilFrame,
  ): void {
    const theme = this.activeTheme;
    const { meadow, horizonY, isMobile } = this.layout;
    const reedBaseH = isMobile ? 24 : 46;

    for (let i = 0; i < this.reeds.length; i += 1) {
      if (i % 2 !== 0 || (isMobile && i % 4 !== 0)) {
        continue;
      }
      const reed = this.reeds[i]!;
      const rx = meadow.x + reed.normX * meadow.w;
      const ry = horizonY + 4 + (i % 3) * 2.5;
      drawSwayingReed(
        ctx,
        rx,
        ry,
        reedBaseH * reed.heightFactor,
        reed.bend,
        theme,
        reed.seed,
      );
    }

    const k = this.keeper;
    const keeperScale = isMobile ? 0.56 : 0.94;
    const keeperY = horizonY + 2;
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
        accentColor: theme.cobalt,
        mood: k.mood,
        nodPhase,
        walkPhase: k.walkPhase,
        flapPhase: k.flapPhase,
        hopHeight: k.hopHeight,
        blink: k.blinkDuration > 0 ? 1 : 0,
        bellyLagX: k.bellyLagX,
        bellyLagY: k.bellyLagY,
        lanternGlow: 0.72 + 0.28 * Math.sin(this.elapsedSeconds * 3.4),
        lod: isMobile ? 'compact' : 'full',
        boilFrame,
        seed: 777,
        ...(isMobile ? {} : { label: frame.keeperLabel }),
      },
      theme,
    );

    if (k.speechTimer > 0 && k.speechText.length > 0) {
      const alpha = clamp(k.speechTimer * 1.8, 0, 1);
      const bubbleScale = isMobile ? 0.76 : 0.96;
      const maxBubbleOuterW = Math.max(44 * bubbleScale, meadow.w - 20);
      const maxBubbleTextW = Math.max(24, maxBubbleOuterW / bubbleScale - 24);
      ctx.save();
      ctx.font = `700 10.5px ${MONO_FONT}`;
      const speechText = truncateText(ctx, k.speechText, maxBubbleTextW);
      const measuredW = Math.max(44, Math.ceil(ctx.measureText(speechText).width + 18));
      ctx.restore();
      const halfBubbleW = measuredW * bubbleScale * 0.5 + 3;
      const minBubbleX = meadow.x + 10 + halfBubbleW;
      const maxBubbleX = meadow.x + meadow.w - 10 - halfBubbleW;
      const bubbleX =
        minBubbleX <= maxBubbleX
          ? clamp(k.x, minBubbleX, maxBubbleX)
          : meadow.x + meadow.w * 0.5;
      const minBubbleTop = isMobile
        ? this.layout.producerBand.y + this.layout.producerBand.h + 2
        : meadow.y + 4;
      const minBubbleY = minBubbleTop + 31 * bubbleScale;
      const desiredBubbleY = keeperY - (isMobile ? 42 : 82) - k.hopHeight;
      const bubbleY = clamp(desiredBubbleY, minBubbleY, Math.max(minBubbleY, keeperY - 14));
      drawSpeechBubble(
        ctx,
        bubbleX,
        bubbleY,
        speechText,
        theme,
        k.speechAccent ?? theme.ochre,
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
      const rx = meadow.x + reed.normX * meadow.w;
      const ry = horizonY + 8 + (i % 2) * 3;
      drawSwayingReed(
        ctx,
        rx,
        ry,
        reedBaseH * 0.82 * reed.heightFactor,
        reed.bend,
        theme,
        reed.seed,
      );
    }
  }

  private drawSpineCircuitRails(
    ctx: CanvasRenderingContext2D,
    frame: ProtocolFrame,
  ): void {
    const theme = this.activeTheme;
    const [t1, t2, t3, t4] = this.layout.tiers;
    const pulse = (this.elapsedSeconds * 0.55) % 1;

    const pairs: readonly {
      readonly from: Rect;
      readonly to: Rect;
      readonly active: boolean;
      readonly color: string;
    }[] = [
      {
        from: t1,
        to: t2,
        active: frame.tier2.active || frame.activePhaseIndex >= 1,
        color: theme.cobalt,
      },
      {
        from: t2,
        to: t3,
        active: frame.tier3.active || frame.activePhaseIndex >= 2,
        color: theme.cobalt,
      },
      {
        from: t3,
        to: t4,
        active: frame.tier4.active || frame.activePhaseIndex >= 3,
        color: theme.verdigris,
      },
    ];

    for (let i = 0; i < pairs.length; i += 1) {
      const p = pairs[i]!;
      const xA = p.from.x + p.from.w * (i === 1 ? 0.68 : 0.32);
      const yA = p.from.y + p.from.h;
      const yB = p.to.y;
      const midY = (yA + yB) * 0.5;
      const xB = p.to.x + p.to.w * (i === 1 ? 0.68 : 0.32);
      drawCircuitRail(
        ctx,
        [
          { x: xA, y: yA },
          { x: xA, y: midY },
          { x: xB, y: midY },
          { x: xB, y: yB },
        ],
        theme,
        {
          active: p.active,
          color: p.active ? theme.cobalt : theme.inkMuted,
          pulseColor: p.color,
          pulseProgress: (pulse + i * 0.27) % 1,
          beadCount: 2,
          pinRadius: 2.8,
        },
      );
    }
  }

  private drawTierHeader(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    title: string,
    subtitle: string,
    active: boolean,
    accent: string,
  ): number {
    const theme = this.activeTheme;
    const isMobile = this.layout.isMobile;
    const headerH = isMobile ? 16 : 20;
    const showSubtitle = !isMobile && rect.h >= 120 && subtitle.length > 0;
    const subtitleH = showSubtitle ? 13 : 0;

    ctx.save();
    if (active) {
      ctx.beginPath();
      ctx.roundRect(rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2, 7);
      ctx.strokeStyle = hexToRgba(accent, theme.isDark ? 0.72 : 0.62);
      ctx.lineWidth = 1.75;
      ctx.stroke();
    }

    ctx.fillStyle = active
      ? hexToRgba(accent, theme.isDark ? 0.24 : 0.16)
      : hexToRgba(theme.surfaceAlt, theme.isDark ? 0.5 : 0.65);
    ctx.fillRect(rect.x + 2, rect.y + 2, rect.w - 4, headerH);

    ctx.strokeStyle = hexToRgba(theme.cobalt, 0.22);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(rect.x + 2, rect.y + 2 + headerH);
    ctx.lineTo(rect.x + rect.w - 2, rect.y + 2 + headerH);
    ctx.stroke();

    ctx.fillStyle = active ? accent : theme.inkMuted;
    ctx.fillRect(rect.x + 2, rect.y + 2, 4, headerH);

    ctx.font = `700 ${isMobile ? 8.5 : 10}px ${MONO_FONT}`;
    ctx.fillStyle = active ? theme.ink : theme.inkSoft;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      truncateText(ctx, title, rect.w - 20),
      rect.x + 12,
      rect.y + 2 + headerH * 0.5 + 0.5,
    );

    if (showSubtitle) {
      ctx.font = `500 8.6px ${MONO_FONT}`;
      ctx.fillStyle = theme.inkMuted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        truncateText(ctx, subtitle, rect.w - 20),
        rect.x + 10,
        rect.y + 2 + headerH + subtitleH * 0.5 + 0.5,
      );
    }
    ctx.restore();

    return rect.y + 2 + headerH + subtitleH;
  }

  private drawTier01(
    ctx: CanvasRenderingContext2D,
    frame: ProtocolFrame,
    boilFrame: BoilFrame,
  ): void {
    const theme = this.activeTheme;
    const tier = this.layout.tiers[0];
    const isMobile = this.layout.isMobile;
    const t1 = frame.tier1;
    const headerTitle = t1.timing.length > 0 ? `${t1.title} · ${t1.timing}` : t1.title;

    const bodyY = this.drawTierHeader(
      ctx,
      tier,
      headerTitle,
      t1.subtitle,
      t1.active,
      theme.cobalt,
    );
    const bodyH = Math.max(24, tier.y + tier.h - bodyY - 6);
    const pad = isMobile ? 6 : 10;

    const chartW = Math.floor((tier.w - pad * 3) * 0.42);
    const chartRect: Rect = { x: tier.x + pad, y: bodyY + 5, w: chartW, h: bodyH - 4 };

    const cardX = chartRect.x + chartRect.w + pad;
    const cardW = Math.max(90, tier.x + tier.w - pad - cardX);
    const cardRect: Rect = { x: cardX, y: bodyY + 5, w: cardW, h: bodyH - 4 };
    this.tierTargets[1] = {
      x: cardRect.x + cardRect.w * 0.25,
      y: cardRect.y + cardRect.h * 0.5,
    };

    this.drawTier1StepChart(ctx, chartRect, frame);
    this.drawTier1ProposalCard(ctx, cardRect, frame, boilFrame);
  }

  private drawTier1StepChart(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
  ): void {
    const theme = this.activeTheme;
    const isMobile = this.layout.isMobile;
    const t1 = frame.tier1;

    ctx.save();
    ctx.fillStyle = hexToRgba(theme.bgWarm, theme.isDark ? 0.55 : 0.75);
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.strokeStyle = hexToRgba(theme.inkSoft, 0.35);
    ctx.lineWidth = 1;
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

    ctx.font = `700 ${isMobile ? 7.4 : 8.5}px ${MONO_FONT}`;
    ctx.textBaseline = 'top';
    const rightText = t1.chartRightLabel;
    const rightW = rightText.length > 0 ? Math.min(rect.w * 0.48, ctx.measureText(rightText).width + 6) : 0;

    ctx.fillStyle = theme.inkMuted;
    ctx.textAlign = 'left';
    ctx.fillText(
      truncateText(ctx, t1.chartTitle, Math.max(20, rect.w - rightW - 10)),
      rect.x + 5,
      rect.y + 3,
    );

    if (rightText.length > 0) {
      ctx.textAlign = 'right';
      ctx.fillStyle = theme.cobalt;
      ctx.fillText(truncateText(ctx, rightText, rightW), rect.x + rect.w - 5, rect.y + 3);
    }

    const bars = t1.stepBars;
    const plotPadX = 6;
    const plotTop = rect.y + (isMobile ? 14 : 18);
    const showLabels = !isMobile && rect.h >= 54;
    const plotBottom = rect.y + rect.h - (showLabels ? 13 : 5);
    const plotW = Math.max(20, rect.w - plotPadX * 2);
    const plotH = Math.max(12, plotBottom - plotTop);

    if (bars.length > 0) {
      const gap = bars.length > 5 ? 2 : 4;
      const barW = Math.max(4, (plotW - gap * (bars.length - 1)) / bars.length);

      for (let i = 0; i < bars.length; i += 1) {
        const bar = bars[i]!;
        const frac = clamp(bar.pct / 100, 0, 1);
        const bx = rect.x + plotPadX + i * (barW + gap);
        const bh = Math.max(2, plotH * frac);
        const by = plotBottom - bh;
        const color = getBuilderColor(theme, bar.colorKey);
        const highlighted = bar.highlight === true;

        drawDitherRect(ctx, bx, by, barW, bh, color, highlighted ? 0.85 : 0.48);

        ctx.strokeStyle = highlighted ? color : hexToRgba(theme.inkSoft, 0.48);
        ctx.lineWidth = highlighted ? 1.6 : 0.9;
        ctx.strokeRect(bx, by, barW, bh);

        if (showLabels && barW >= 18) {
          ctx.font = `600 7.4px ${MONO_FONT}`;
          ctx.fillStyle = highlighted ? theme.ink : theme.inkMuted;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(
            truncateText(ctx, bar.label, barW + 2),
            bx + barW * 0.5,
            rect.y + rect.h - 2,
          );
        }
      }
    }

    ctx.restore();
  }

  private drawTier1ProposalCard(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    boilFrame: BoilFrame,
  ): void {
    const theme = this.activeTheme;
    const isMobile = this.layout.isMobile;
    const t1 = frame.tier1;
    const sealColor = toneColor(t1.sealTone, theme);
    const borderColor = t1.sealStamped ? sealColor : hexToRgba(theme.inkSoft, 0.45);

    drawInkRoundedRect(ctx, rect.x, rect.y, rect.w, rect.h, 6, {
      fillStyle: hexToRgba(theme.bgWarm, theme.isDark ? 0.72 : 0.85),
      strokeStyle: borderColor,
      lineWidth: t1.sealStamped ? 1.8 : 1.3,
      wobble: 0.55,
      doublePass: t1.sealStamped,
      seed: 412,
    });

    const proposerAreaW = isMobile ? 38 : 66;
    const sealClearance = isMobile ? 22 : 32;
    const infoW = Math.max(56, rect.w - proposerAreaW - sealClearance);
    const tx = rect.x + 8;

    ctx.save();
    ctx.font = `700 ${isMobile ? 9 : 11}px ${MONO_FONT}`;
    ctx.fillStyle = theme.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(truncateText(ctx, t1.cardHeadline, infoW), tx, rect.y + 6);

    const tagY = rect.y + (isMobile ? 24 : 30);
    const tagFontSize = isMobile ? 7.5 : 8.6;
    let cursorX = tx;
    const maxTagRight = rect.x + infoW + 4;

    for (const tag of t1.cardTags) {
      ctx.font = `700 ${tagFontSize}px ${MONO_FONT}`;
      const estW = Math.ceil(ctx.measureText(tag.text).width + 10);
      if (cursorX > tx && cursorX + estW > maxTagRight) {
        break;
      }
      const color = toneColor(tag.tone, theme);
      const metrics = drawStenciledTag(ctx, cursorX, tagY, tag.text, theme, {
        fontSize: tagFontSize,
        paddingX: 5,
        paddingY: 2,
        bgColor: hexToRgba(color, theme.isDark ? 0.28 : 0.22),
        borderColor: color,
      });
      cursorX += metrics.width + 5;
    }

    if (!isMobile && rect.h >= 66 && t1.cardFooter.length > 0) {
      ctx.font = `500 8.5px ${MONO_FONT}`;
      ctx.fillStyle = theme.inkMuted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(truncateText(ctx, t1.cardFooter, infoW), tx, rect.y + rect.h - 6);
    }
    ctx.restore();

    const proposerX = rect.x + rect.w - proposerAreaW * 0.56;
    const proposerY = rect.y + rect.h - 7;
    const proposerScale = clamp((rect.h - 14) / 72, isMobile ? 0.38 : 0.52, 0.78);
    const stampProgress = t1.sealStamped
      ? clamp(1 - this.stampFlashTimer, 0, 1)
      : 0;
    const leapHop =
      this.stampFlashTimer > 0.05 ? Math.sin(this.stampFlashTimer * Math.PI) * 12 : 0;

    const hitKey = `tier1:${t1.inspect.id}`;
    drawCritter(
      ctx,
      {
        x: proposerX,
        y: proposerY,
        role: 'proposer',
        species: frame.mascotSpecies,
        facing: -1,
        scale: proposerScale,
        accentColor: theme.cobalt,
        mood: t1.proposerMood,
        hopHeight: leapHop,
        stampPhase: t1.sealStamped ? Math.min(1, stampProgress * 1.4) : 0,
        nodPhase: t1.sealStamped ? Math.sin(this.elapsedSeconds * 3.5) * 0.35 : 0,
        lod: isMobile || proposerScale < 0.58 ? 'compact' : 'full',
        boilFrame,
        seed: 805,
        highlighted: this.hoveredRegionKey === hitKey,
      },
      theme,
    );

    if (t1.sealStamped) {
      const sealRadius = isMobile ? 10 : 14;
      const sealX = proposerX - proposerAreaW * 0.48;
      const sealY = rect.y + rect.h - sealRadius - 6;
      drawWaxSeal(
        ctx,
        sealX,
        sealY,
        sealRadius,
        t1.sealLabel,
        sealColor,
        theme,
        this.stampFlashTimer,
      );
    }

    this.hitRegions.push({
      key: hitKey,
      rect,
      inspect: t1.inspect,
      loupe: inspectableToLoupe(t1.inspect),
    });
  }

  private drawTier02(ctx: CanvasRenderingContext2D, frame: ProtocolFrame): void {
    const theme = this.activeTheme;
    const tier = this.layout.tiers[1];
    const isMobile = this.layout.isMobile;
    const t2 = frame.tier2;
    const headerTitle = t2.timing.length > 0 ? `${t2.title} · ${t2.timing}` : t2.title;

    const bodyY = this.drawTierHeader(
      ctx,
      tier,
      headerTitle,
      t2.subtitle,
      t2.active,
      theme.cobalt,
    );
    const pad = isMobile ? 6 : 10;
    const bodyH = Math.max(30, tier.y + tier.h - bodyY - 5);
    const rowGap = isMobile ? 4 : bodyH < 92 ? 5 : 7;
    const row1H = Math.floor((bodyH - rowGap) * 0.48);
    const row2H = Math.max(18, bodyH - rowGap - row1H);

    const topRect: Rect = {
      x: tier.x + pad,
      y: bodyY + 3,
      w: tier.w - pad * 2,
      h: row1H,
    };
    const bottomRect: Rect = {
      x: tier.x + pad,
      y: topRect.y + topRect.h + rowGap,
      w: tier.w - pad * 2,
      h: row2H,
    };

    this.tierTargets[2] = {
      x: topRect.x + 28,
      y: topRect.y + topRect.h * 0.5,
    };
    this.tier2ParcelTarget = {
      x: bottomRect.x + (isMobile ? 22 : 34),
      y: bottomRect.y + bottomRect.h * 0.5,
    };

    this.drawMeterRow(ctx, topRect, t2.topMeter, t2.topBadge, false, 'none', 0);
    this.drawMeterRow(
      ctx,
      bottomRect,
      t2.bottomMeter,
      t2.bottomBadge,
      t2.parcelState !== 'none',
      t2.parcelState,
      t2.parcelBlobs,
    );

    this.hitRegions.push({
      key: `tier2:${t2.inspect.id}`,
      rect: {
        x: topRect.x,
        y: topRect.y,
        w: topRect.w,
        h: bottomRect.y + bottomRect.h - topRect.y,
      },
      inspect: t2.inspect,
      loupe: inspectableToLoupe(t2.inspect),
    });
  }

  private drawMeterRow(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    meter: ProtocolMeter,
    badge: { readonly text: string; readonly tone: FrameTone } | undefined,
    showParcelPad: boolean,
    parcelState: 'none' | 'arriving' | 'delivered' | 'withheld',
    parcelBlobs: number,
  ): void {
    const theme = this.activeTheme;
    const isMobile = this.layout.isMobile;
    const fillColor = toneColor(meter.tone, theme);

    ctx.save();
    ctx.fillStyle = hexToRgba(theme.bgWarm, theme.isDark ? 0.55 : 0.72);
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.strokeStyle = hexToRgba(theme.inkSoft, 0.34);
    ctx.lineWidth = 1;
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

    let contentX = rect.x + 6;
    if (showParcelPad) {
      const padBoxW = isMobile ? 38 : 62;
      const padBoxX = rect.x + 5;
      const padBoxY = rect.y + 4;
      const padBoxH = Math.max(14, rect.h - 8);
      const delivered = parcelState === 'delivered';

      ctx.strokeStyle = delivered
        ? fillColor
        : parcelState === 'withheld'
          ? theme.vermilion
          : hexToRgba(theme.inkMuted, 0.55);
      ctx.lineWidth = 1.2;
      if (!delivered) {
        ctx.setLineDash([3, 3]);
      }
      ctx.strokeRect(padBoxX, padBoxY, padBoxW, padBoxH);
      ctx.setLineDash([]);

      if (delivered) {
        drawPayloadParcel(
          ctx,
          padBoxX + padBoxW * 0.5,
          padBoxY + padBoxH * 0.47,
          fillColor,
          parcelBlobs,
          theme,
          isMobile ? 0.5 : 0.72,
        );
      } else {
        ctx.font = `700 ${isMobile ? 6.8 : 7.8}px ${MONO_FONT}`;
        ctx.fillStyle =
          parcelState === 'withheld' ? theme.vermilion : theme.inkMuted;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const padText = parcelState === 'withheld' ? 'WITHHELD' : 'IN FLIGHT';
        ctx.fillText(
          truncateText(ctx, padText, padBoxW - 4),
          padBoxX + padBoxW * 0.5,
          padBoxY + padBoxH * 0.5,
        );
      }
      contentX = padBoxX + padBoxW + 8;
    }

    const contentW = Math.max(30, rect.x + rect.w - contentX - 6);
    let badgeReservedW = 0;
    if (badge !== undefined && badge.text.length > 0 && (!isMobile || contentW >= 150)) {
      const badgeColor = toneColor(badge.tone, theme);
      const tag = drawStenciledTag(
        ctx,
        rect.x + rect.w - 6,
        rect.y + (isMobile ? 8.5 : 11),
        badge.text,
        theme,
        {
          align: 'right',
          fontSize: isMobile ? 7.1 : 8.2,
          paddingX: isMobile ? 4 : 5,
          paddingY: 1.5,
          bgColor: hexToRgba(badgeColor, theme.isDark ? 0.28 : 0.22),
          borderColor: badgeColor,
        },
      );
      badgeReservedW = tag.width + 8;
    }

    const labelText =
      meter.valueText.length > 0 ? `${meter.label} ${meter.valueText}` : meter.label;
    ctx.font = `700 ${isMobile ? 7.5 : 8.9}px ${MONO_FONT}`;
    ctx.fillStyle = theme.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const maxTitleW = Math.max(24, contentW - badgeReservedW);
    const drawnTitle = truncateText(ctx, labelText, maxTitleW);
    const drawnTitleW = ctx.measureText(drawnTitle).width;
    ctx.fillText(drawnTitle, contentX, rect.y + (isMobile ? 3 : 5));

    const topRowBottom = rect.y + (isMobile ? 14 : rect.h < 46 ? 17 : 20);
    const preferredBarH = Math.max(5, rect.h - (isMobile ? 18 : rect.h < 46 ? 21 : 25));
    const barY = Math.max(topRowBottom + 1, rect.y + rect.h - preferredBarH - 3);
    const barH = Math.max(4, rect.y + rect.h - barY - 2);

    ctx.fillStyle = hexToRgba(theme.inkMuted, 0.16);
    ctx.fillRect(contentX, barY, contentW, barH);
    drawDitherRect(
      ctx,
      contentX,
      barY,
      contentW * clamp(meter.fillPct / 100, 0, 1),
      barH,
      fillColor,
      0.85,
    );
    ctx.strokeStyle = hexToRgba(theme.inkSoft, 0.45);
    ctx.lineWidth = 0.9;
    ctx.strokeRect(contentX, barY, contentW, barH);

    if (meter.thresholdPct !== undefined) {
      const threshFrac = clamp(meter.thresholdPct / 100, 0, 1);
      const notchX = contentX + contentW * threshFrac;
      ctx.strokeStyle = theme.vermilion;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(notchX, barY - 2);
      ctx.lineTo(notchX, barY + barH + 2);
      ctx.stroke();

      if (!isMobile && meter.thresholdLabel !== undefined && meter.thresholdLabel.length > 0) {
        ctx.font = `700 7.4px ${MONO_FONT}`;
        const tLabelW = ctx.measureText(meter.thresholdLabel).width;
        const leftClear = notchX - tLabelW * 0.5 > contentX + drawnTitleW + 6;
        const rightClear =
          notchX + tLabelW * 0.5 < rect.x + rect.w - 8 - badgeReservedW;
        if (leftClear && rightClear) {
          ctx.fillStyle = theme.vermilion;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(meter.thresholdLabel, notchX, barY - 1);
        }
      }
    }

    ctx.restore();
  }

  private drawTier03(
    ctx: CanvasRenderingContext2D,
    frame: ProtocolFrame,
    boilFrame: BoilFrame,
  ): void {
    const theme = this.activeTheme;
    const tier = this.layout.tiers[2];
    const isMobile = this.layout.isMobile;
    const t3 = frame.tier3;
    const headerTitle = t3.timing.length > 0 ? `${t3.title} · ${t3.timing}` : t3.title;

    const bodyY = this.drawTierHeader(
      ctx,
      tier,
      headerTitle,
      t3.subtitle,
      t3.active,
      theme.verdigris,
    );
    const pad = isMobile ? 6 : 10;
    const bodyH = Math.max(40, tier.y + tier.h - bodyY - 6);

    const deskW = Math.floor((tier.w - pad * 3) * 0.45);
    const deskRect: Rect = { x: tier.x + pad, y: bodyY + 4, w: deskW, h: bodyH - 2 };
    const graphX = deskRect.x + deskRect.w + pad;
    const graphRect: Rect = {
      x: graphX,
      y: bodyY + 4,
      w: Math.max(80, tier.x + tier.w - pad - graphX),
      h: bodyH - 2,
    };

    this.tierTargets[3] = {
      x: deskRect.x + deskRect.w * 0.35,
      y: deskRect.y + deskRect.h * 0.5,
    };

    this.drawInspectorDesk(ctx, deskRect, frame, boilFrame);
    this.drawConsensusGraph(ctx, graphRect, frame);
  }

  private drawInspectorDesk(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    boilFrame: BoilFrame,
  ): void {
    const theme = this.activeTheme;
    const isMobile = this.layout.isMobile;
    const t3 = frame.tier3;

    ctx.save();
    ctx.fillStyle = hexToRgba(theme.bgWarm, theme.isDark ? 0.55 : 0.72);
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.strokeStyle = hexToRgba(theme.inkSoft, 0.34);
    ctx.lineWidth = 1;
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

    const sealR = isMobile ? 12 : 16;
    const metersW = Math.max(54, rect.w - sealR * 2 - (isMobile ? 16 : 24));
    const meterX = rect.x + 6;
    const visibleMeters = t3.meters.slice(0, 3);
    const barH = isMobile ? 7 : visibleMeters.length >= 3 ? 7 : 9;
    const labelOffset = isMobile ? 9.5 : 11.5;
    const stepY = isMobile
      ? 20
      : visibleMeters.length >= 3
        ? 21
        : rect.h < 115
          ? 23
          : 26;

    let lastMeterBottom = rect.y + 4;
    for (let i = 0; i < visibleMeters.length; i += 1) {
      const meter = visibleMeters[i]!;
      const y = rect.y + 4 + i * stepY;
      const color = toneColor(meter.tone, theme);

      ctx.font = `700 ${isMobile ? 7.1 : 8.3}px ${MONO_FONT}`;
      ctx.textBaseline = 'top';

      const maxHalfW = Math.max(16, metersW * 0.48);
      const valText = truncateText(ctx, meter.valueText, maxHalfW);
      const valColor =
        !theme.isDark && (meter.tone === 'warning' || meter.tone === 'neutral')
          ? theme.inkSoft
          : color;
      ctx.textAlign = 'right';
      ctx.fillStyle = valColor;
      ctx.fillText(valText, meterX + metersW, y);

      ctx.textAlign = 'left';
      ctx.fillStyle = theme.ink;
      ctx.fillText(
        truncateText(ctx, meter.label, maxHalfW),
        meterX,
        y,
      );

      const by = y + labelOffset;
      ctx.fillStyle = hexToRgba(theme.inkMuted, 0.16);
      ctx.fillRect(meterX, by, metersW, barH);
      drawDitherRect(
        ctx,
        meterX,
        by,
        metersW * clamp(meter.fillPct / 100, 0, 1),
        barH,
        color,
        0.85,
      );
      ctx.strokeStyle = hexToRgba(theme.inkSoft, 0.45);
      ctx.lineWidth = 0.85;
      ctx.strokeRect(meterX, by, metersW, barH);

      if (meter.thresholdPct !== undefined) {
        const threshX = meterX + metersW * clamp(meter.thresholdPct / 100, 0, 1);
        ctx.strokeStyle = theme.ink;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(threshX, by - 1.5);
        ctx.lineTo(threshX, by + barH + 1.5);
        ctx.stroke();
      }
      lastMeterBottom = by + barH;
    }

    const sealX = rect.x + rect.w - sealR - 7;
    const sealY = rect.y + sealR + 8;
    const sealColor = toneColor(t3.sealTone, theme);
    drawWaxSeal(
      ctx,
      sealX,
      sealY,
      sealR,
      t3.sealLabel,
      sealColor,
      theme,
      this.verdictFlashTimer,
    );

    const critterCount = isMobile ? 2 : 3;
    const critterAreaTop = lastMeterBottom + (isMobile ? 4 : 6);
    const critterAvailH = rect.y + rect.h - critterAreaTop - 2;
    if (rect.h >= 78 && critterAvailH >= 34) {
      const critterScale = clamp(critterAvailH / 56, 0.34, 0.58);
      const critterBaseY = rect.y + rect.h - 4;
      const mood: CritterMood =
        t3.inspectorSign === 'full'
          ? 'celebrate'
          : t3.inspectorSign === 'empty'
            ? 'worried'
            : 'alert';

      for (let i = 0; i < critterCount; i += 1) {
        const cx = rect.x + 22 + i * ((rect.w - 44) / Math.max(1, critterCount - 1));
        drawCritter(
          ctx,
          {
            x: cx,
            y: critterBaseY,
            role: 'ptc',
            species: frame.mascotSpecies,
            facing: 1,
            scale: critterScale,
            accentColor: t3.inspectorSign === 'empty' ? theme.vermilion : theme.verdigris,
            mood,
            nodPhase: t3.active ? Math.sin(this.elapsedSeconds * 5 + i) * 0.6 : 0,
            flapPhase: this.elapsedSeconds * 3 + i,
            ptcSign: t3.inspectorSign,
            lod: 'compact',
            boilFrame,
            seed: 910 + i * 23,
          },
          theme,
        );
      }
    }

    ctx.restore();

    this.hitRegions.push({
      key: `tier3:${t3.inspect.id}`,
      rect,
      inspect: t3.inspect,
      loupe: inspectableToLoupe(t3.inspect),
    });
  }

  private drawConsensusGraph(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
  ): void {
    const theme = this.activeTheme;
    const isMobile = this.layout.isMobile;
    const t3 = frame.tier3;

    ctx.save();
    ctx.fillStyle = hexToRgba(theme.bgWarm, theme.isDark ? 0.55 : 0.72);
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.strokeStyle = hexToRgba(theme.inkSoft, 0.34);
    ctx.lineWidth = 1;
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

    let badgeW = 0;
    if (!isMobile && t3.graphBadge.text.length > 0) {
      const bColor = toneColor(t3.graphBadge.tone, theme);
      const tag = drawStenciledTag(
        ctx,
        rect.x + rect.w - 5,
        rect.y + 10,
        t3.graphBadge.text,
        theme,
        {
          align: 'right',
          fontSize: 7.5,
          paddingX: 4.5,
          paddingY: 1.5,
          bgColor: hexToRgba(bColor, theme.isDark ? 0.28 : 0.2),
          borderColor: bColor,
        },
      );
      badgeW = tag.width + 6;
    }

    ctx.font = `700 ${isMobile ? 7.4 : 8.5}px ${MONO_FONT}`;
    ctx.fillStyle = theme.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(
      truncateText(ctx, t3.graphTitle, Math.max(24, rect.w - 14 - badgeW)),
      rect.x + 6,
      rect.y + 4,
    );

    const byColumn = new Map<number, ProtocolGraphNode[]>();
    for (const node of t3.graphNodes) {
      const list = byColumn.get(node.column);
      if (list === undefined) {
        byColumn.set(node.column, [node]);
      } else {
        list.push(node);
      }
    }

    const maxCols = isMobile || rect.w < 240 ? 3 : 4;
    const sortedColumns = [...byColumn.keys()].sort((a, b) => a - b);
    const columns =
      sortedColumns.length > maxCols
        ? [sortedColumns[0]!, ...sortedColumns.slice(-(maxCols - 1))]
        : sortedColumns;
    if (columns.length === 0) {
      ctx.restore();
      return;
    }

    const visibleNodes: ProtocolGraphNode[] = [];
    let minRow = Number.POSITIVE_INFINITY;
    let maxRow = Number.NEGATIVE_INFINITY;
    for (const col of columns) {
      const group = byColumn.get(col) ?? [];
      for (const node of group) {
        visibleNodes.push(node);
        if (node.row < minRow) {
          minRow = node.row;
        }
        if (node.row > maxRow) {
          maxRow = node.row;
        }
      }
    }

    const treeTop = rect.y + (isMobile ? 18 : 24);
    const treeH = Math.max(28, rect.y + rect.h - treeTop - 6);
    const colW = (rect.w - 12) / columns.length;
    const rowSpan = Math.max(1, maxRow - minRow + 1);
    const pillH = clamp(
      Math.floor((treeH - Math.max(0, rowSpan - 1) * 4) / rowSpan),
      14,
      22,
    );
    const pillW = clamp(colW - (isMobile ? 8 : 14), 26, 76);

    const nodeRects = new Map<string, Rect>();
    for (let cIdx = 0; cIdx < columns.length; cIdx += 1) {
      const col = columns[cIdx]!;
      const group = [...(byColumn.get(col) ?? [])].sort((a, b) => a.row - b.row);
      const colX = rect.x + 6 + cIdx * colW;
      const nx = colX + (colW - pillW) * 0.5;

      for (const node of group) {
        const ny =
          rowSpan === 1
            ? treeTop + (treeH - pillH) * 0.5
            : treeTop +
              ((node.row - minRow) / Math.max(1, rowSpan - 1)) * Math.max(0, treeH - pillH);
        nodeRects.set(node.id, { x: nx, y: ny, w: pillW, h: pillH });
      }
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const node of visibleNodes) {
      const childRect = nodeRects.get(node.id);
      if (childRect === undefined) {
        continue;
      }
      const parentIds =
        node.parentIds !== undefined && node.parentIds.length > 0
          ? node.parentIds
          : node.parentId !== null
            ? [node.parentId]
            : [];
      for (const parentId of parentIds) {
        const parentRect = nodeRects.get(parentId);
        if (parentRect === undefined) {
          continue;
        }

        const x0 = parentRect.x + parentRect.w;
        const y0 = parentRect.y + parentRect.h * 0.5;
        const x1 = childRect.x;
        const y1 = childRect.y + childRect.h * 0.5;
        const midX = (x0 + x1) * 0.5;

        ctx.strokeStyle = node.isOrphaned
          ? hexToRgba(theme.vermilion, 0.45)
          : node.isHead
            ? theme.verdigris
            : hexToRgba(theme.inkSoft, 0.55);
        ctx.lineWidth = node.isHead ? 2 : 1.2;
        if (node.isOrphaned) {
          ctx.setLineDash([3, 3]);
        } else {
          ctx.setLineDash([]);
        }
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(midX, y0);
        ctx.lineTo(midX, y1);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);

    for (const node of visibleNodes) {
      const nRect = nodeRects.get(node.id);
      if (nRect === undefined) {
        continue;
      }
      const color = toneColor(node.tone, theme);

      ctx.save();
      if (node.isOrphaned) {
        ctx.globalAlpha = 0.52;
      }

      if (node.isHead) {
        ctx.fillStyle = hexToRgba(color, theme.isDark ? 0.2 : 0.16);
        ctx.beginPath();
        ctx.roundRect(nRect.x - 2, nRect.y - 2, nRect.w + 4, nRect.h + 4, 4.5);
        ctx.fill();
      }

      ctx.fillStyle = node.isHead
        ? hexToRgba(color, theme.isDark ? 0.36 : 0.28)
        : hexToRgba(theme.surface, 0.94);
      ctx.strokeStyle = node.isHead ? color : hexToRgba(color, 0.85);
      ctx.lineWidth = node.isHead ? 2 : 1.15;

      ctx.beginPath();
      ctx.roundRect(nRect.x, nRect.y, nRect.w, nRect.h, 3);
      ctx.fill();
      ctx.stroke();

      ctx.font = `700 ${isMobile ? 7 : 8}px ${MONO_FONT}`;
      ctx.fillStyle = theme.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        truncateText(ctx, node.isHead ? `★${node.label}` : node.label, nRect.w - 4),
        nRect.x + nRect.w * 0.5,
        nRect.y + nRect.h * 0.5 + 0.5,
      );

      if (node.isOrphaned) {
        ctx.strokeStyle = theme.vermilion;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(nRect.x + 2, nRect.y + nRect.h - 2);
        ctx.lineTo(nRect.x + nRect.w - 2, nRect.y + 2);
        ctx.stroke();
      }
      ctx.restore();

      this.hitRegions.push({
        key: `graph:${node.id}`,
        rect: nRect,
        inspect: node.inspect,
        loupe: inspectableToLoupe(node.inspect),
      });
    }

    ctx.restore();
  }

  private drawTier04(
    ctx: CanvasRenderingContext2D,
    frame: ProtocolFrame,
    boilFrame: BoilFrame,
  ): void {
    const theme = this.activeTheme;
    const tier = this.layout.tiers[3];
    const isMobile = this.layout.isMobile;
    const t4 = frame.tier4;

    const bodyY = this.drawTierHeader(
      ctx,
      tier,
      t4.title,
      t4.subtitle,
      t4.active,
      theme.plum,
    );
    const pad = isMobile ? 6 : 10;
    const bodyH = Math.max(36, tier.y + tier.h - bodyY - 5);
    const gap = isMobile ? 4 : bodyH < 104 ? 5 : 7;
    const hasFooter = t4.footerCells.length > 0;
    const ribbonH = hasFooter ? Math.floor((bodyH - gap) * 0.54) : bodyH;
    const footerH = hasFooter ? Math.max(20, bodyH - gap - ribbonH) : 0;

    const ribbonRect: Rect = {
      x: tier.x + pad,
      y: bodyY + 3,
      w: tier.w - pad * 2,
      h: ribbonH,
    };
    this.drawChainRibbon(ctx, ribbonRect, frame, boilFrame);

    if (hasFooter) {
      const footerRect: Rect = {
        x: tier.x + pad,
        y: ribbonRect.y + ribbonRect.h + gap,
        w: tier.w - pad * 2,
        h: footerH,
      };
      this.drawFooterCells(ctx, footerRect, frame);
    }
  }

  private drawChainRibbon(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    boilFrame: BoilFrame,
  ): void {
    const theme = this.activeTheme;
    const isMobile = this.layout.isMobile;
    const entries = frame.tier4.ribbon.slice(isMobile ? -5 : -6);
    const haulerSpace = isMobile ? 28 : 54;
    const trackX = rect.x + haulerSpace;
    const trackW = Math.max(80, rect.w - haulerSpace - (isMobile ? 2 : 6));
    const cardGap = isMobile ? 4 : 6;
    const cardW =
      (trackW - cardGap * Math.max(0, entries.length - 1)) / Math.max(1, entries.length);
    const cardH = Math.max(22, rect.h - 6);
    const cardY = rect.y + 3;

    const haulerScale = clamp(rect.h / 66, 0.34, 0.56);
    const heave = Math.sin(this.elapsedSeconds * 4.2) * 0.08;
    const haulerCount = isMobile ? 1 : 2;
    for (let i = 0; i < haulerCount; i += 1) {
      drawCritter(
        ctx,
        {
          x: rect.x + 14 + i * 22,
          y: rect.y + rect.h - 3,
          role: 'hauler',
          species: frame.mascotSpecies,
          facing: 1,
          scale: haulerScale,
          accentColor: i === 0 ? theme.cobalt : theme.plum,
          mood: 'determined',
          lean: 0.16 + heave,
          walkPhase: this.elapsedSeconds * 3.8 + i * 1.4,
          lod: 'compact',
          boilFrame,
          seed: 960 + i * 19,
        },
        theme,
      );
    }

    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i]!;
      const cx = trackX + i * (cardW + cardGap);
      const cRect: Rect = { x: cx, y: cardY, w: cardW, h: cardH };
      const color = toneColor(entry.tone, theme);

      ctx.save();
      if (entry.isOrphaned) {
        ctx.translate(cx + cardW * 0.5, cardY + cardH * 0.5);
        ctx.rotate(-0.08);
        ctx.translate(-(cx + cardW * 0.5), -(cardY + cardH * 0.5));
        ctx.globalAlpha = 0.62;
      }

      if (entry.isSplitEmpty) {
        const halfH = Math.floor(cardH * 0.5);
        ctx.fillStyle = hexToRgba(theme.ochre, theme.isDark ? 0.34 : 0.28);
        ctx.fillRect(cx, cardY, cardW, halfH);
        ctx.strokeStyle = color;
        ctx.lineWidth = entry.isCurrent ? 2 : 1.3;
        ctx.strokeRect(cx, cardY, cardW, halfH);

        ctx.setLineDash([3, 2]);
        ctx.strokeRect(cx, cardY + halfH, cardW, cardH - halfH);
        ctx.setLineDash([]);
      } else if (entry.tone === 'neutral' && !entry.isCurrent) {
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.4;
        ctx.strokeRect(cx, cardY, cardW, cardH);
        ctx.setLineDash([]);
      } else {
        ctx.fillStyle = hexToRgba(color, theme.isDark ? 0.32 : 0.22);
        ctx.fillRect(cx, cardY, cardW, cardH);
        ctx.strokeStyle = color;
        ctx.lineWidth = entry.isCurrent ? 2 : 1.3;
        ctx.strokeRect(cx, cardY, cardW, cardH);

        if (entry.tone === 'positive') {
          ctx.beginPath();
          ctx.arc(cx + cardW - 7, cardY + 7, 3, 0, Math.PI * 2);
          ctx.fillStyle = theme.cobalt;
          ctx.fill();
        }
      }

      if (entry.isOrphaned) {
        ctx.strokeStyle = theme.vermilion;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(cx + 3, cardY + cardH - 3);
        ctx.lineTo(cx + cardW - 3, cardY + 3);
        ctx.stroke();
      }

      ctx.font = `700 ${isMobile ? 7.4 : 8.4}px ${MONO_FONT}`;
      ctx.fillStyle = theme.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(truncateText(ctx, entry.label, cardW - 6), cx + cardW * 0.5, cardY + 3);

      ctx.font = `700 ${isMobile ? 6.9 : 7.8}px ${MONO_FONT}`;
      ctx.fillStyle = theme.isDark ? color : theme.inkSoft;
      ctx.textBaseline = 'bottom';
      ctx.fillText(
        truncateText(ctx, entry.badge, cardW - 4),
        cx + cardW * 0.5,
        cardY + cardH - 2,
      );
      ctx.restore();

      this.hitRegions.push({
        key: `ribbon:${entry.id}`,
        rect: cRect,
        inspect: entry.inspect,
        loupe: inspectableToLoupe(entry.inspect),
      });
    }
  }

  private drawFooterCells(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
  ): void {
    const theme = this.activeTheme;
    const isMobile = this.layout.isMobile;
    const cells = frame.tier4.footerCells.slice(-4);
    if (cells.length === 0) {
      return;
    }

    const gap = isMobile ? 4 : 6;
    const boxW = (rect.w - gap * (cells.length - 1)) / cells.length;

    for (let i = 0; i < cells.length; i += 1) {
      const cell = cells[i]!;
      const ex = rect.x + i * (boxW + gap);
      const eRect: Rect = { x: ex, y: rect.y, w: boxW, h: rect.h };
      const stateColor = toneColor(cell.tone, theme);
      const isStrong = cell.tone === 'positive' || cell.tone === 'accent';

      ctx.save();
      ctx.fillStyle = hexToRgba(
        cell.tone === 'neutral' ? theme.bgWarm : stateColor,
        theme.isDark ? 0.24 : 0.16,
      );
      ctx.fillRect(ex, rect.y, boxW, rect.h);
      ctx.strokeStyle = stateColor;
      ctx.lineWidth = isStrong ? 1.65 : 1.1;
      ctx.strokeRect(ex, rect.y, boxW, rect.h);

      const useSeal = isStrong && cell.badge.length > 0 && cell.badge.length <= 4;
      let badgeReserve = 6;
      if (useSeal) {
        badgeReserve = isMobile ? 22 : 28;
      } else if (cell.badge.length > 0) {
        ctx.font = `700 ${isMobile ? 6.8 : 7.6}px ${MONO_FONT}`;
        badgeReserve = Math.max(38, Math.ceil(ctx.measureText(cell.badge).width) + 14);
      }

      ctx.font = `700 ${isMobile ? 7.4 : 8.5}px ${MONO_FONT}`;
      ctx.fillStyle = theme.ink;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const labelAvailW = boxW - badgeReserve - 8;
      if (labelAvailW > 12) {
        ctx.fillText(
          truncateText(ctx, cell.label, labelAvailW),
          ex + 5,
          rect.y + 3,
        );
      }

      const pipSize = isMobile ? 3.5 : 4.5;
      const pipGap = 2.5;
      const pipY = rect.y + rect.h - pipSize - 4;
      const pipCount = Math.min(5, cell.pips.length);
      for (let b = 0; b < pipCount; b += 1) {
        const bit = cell.pips[b] ?? false;
        const px = ex + 5 + b * (pipSize + pipGap);
        ctx.fillStyle = bit ? theme.verdigris : hexToRgba(theme.inkMuted, 0.28);
        ctx.fillRect(px, pipY, pipSize, pipSize);
      }

      const pipsEndX = ex + 5 + pipCount * (pipSize + pipGap) + 4;
      const metaAvailW = ex + boxW - badgeReserve - pipsEndX;
      if (!isMobile && boxW >= 104 && cell.meta.length > 0 && metaAvailW >= 18) {
        ctx.font = `600 7.4px ${MONO_FONT}`;
        ctx.fillStyle = theme.inkMuted;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(
          truncateText(ctx, cell.meta, metaAvailW),
          pipsEndX,
          rect.y + rect.h - 3,
        );
      }

      if (useSeal) {
        drawWaxSeal(
          ctx,
          ex + boxW - (isMobile ? 10 : 13),
          rect.y + rect.h * 0.5,
          isMobile ? 8.5 : 11,
          cell.badge,
          stateColor,
          theme,
          0,
        );
      } else if (cell.badge.length > 0) {
        drawStenciledTag(
          ctx,
          ex + boxW - 4,
          rect.y + rect.h * 0.5,
          cell.badge,
          theme,
          {
            align: 'right',
            fontSize: isMobile ? 6.8 : 7.6,
            paddingX: 4,
            paddingY: 1.5,
            bgColor: hexToRgba(stateColor, theme.isDark ? 0.3 : 0.28),
            borderColor: stateColor,
          },
        );
      }

      ctx.restore();

      this.hitRegions.push({
        key: `footer:${cell.id}`,
        rect: eRect,
        inspect: cell.inspect,
        loupe: inspectableToLoupe(cell.inspect),
      });
    }
  }

  private drawFlyingPackets(ctx: CanvasRenderingContext2D, frame: ProtocolFrame): void {
    const theme = this.activeTheme;
    const meadowFallback: Point = {
      x: this.layout.meadow.x + this.layout.meadow.w * 0.72,
      y: this.layout.meadow.y + this.layout.meadow.h * 0.32,
    };

    for (let i = 0; i < frame.flyingPackets.length; i += 1) {
      const packet = frame.flyingPackets[i]!;
      if (packet.progress <= 0.01 || packet.progress >= 0.99) {
        continue;
      }

      const origin =
        packet.fromZone === 'voters'
          ? {
              x: this.voterOrigin.x - (i % 4) * 12,
              y: this.voterOrigin.y + (i % 2) * 8,
            }
          : this.producerAnchors.get(packet.producerIndex) ?? meadowFallback;
      const target =
        packet.kind === 'parcel' && packet.toTier === 2
          ? this.tier2ParcelTarget
          : this.tierTargets[packet.toTier];
      const eased = easeOutCubic(packet.progress);
      const lift = packet.kind === 'parcel' ? 72 : packet.kind === 'vote' ? 38 : 54;
      const ctrl: Point = {
        x: (origin.x + target.x) * 0.5,
        y: Math.min(origin.y, target.y) - lift - (i % 3) * 8,
      };
      const pt = quadBezierPoint(origin, ctrl, target, eased);
      const color = getBuilderColor(theme, packet.colorKey);

      if (packet.kind === 'envelope') {
        drawEnvelope(
          ctx,
          pt.x,
          pt.y,
          (eased - 0.5) * 0.45,
          color,
          theme,
          packet.label.length > 0 ? packet.label : undefined,
        );
      } else if (packet.kind === 'parcel') {
        drawPayloadParcel(
          ctx,
          pt.x,
          pt.y,
          color,
          packet.blobCount ?? 4,
          theme,
          this.layout.isMobile ? 0.72 : 0.95,
        );
      } else {
        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.rotate((eased - 0.5) * 0.35);
        const text = packet.label.slice(0, 4);
        const w = Math.max(14, text.length * 6.2 + 6);
        ctx.fillStyle = color;
        ctx.strokeStyle = theme.ink;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(-w * 0.5, -7.5, w, 15, 2.5);
        ctx.fill();
        ctx.stroke();
        ctx.font = `700 8px ${MONO_FONT}`;
        ctx.fillStyle = contrastInkFor(color, theme);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, 0, 0.5);
        ctx.restore();
      }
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
    const onMeadow = pointInRect(this.pointerX, this.pointerY, this.layout.meadow);
    this.canvas.style.cursor = onMeadow ? 'crosshair' : 'default';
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

    if (pointInRect(x, y, this.layout.meadow)) {
      const lane = this.layout.isMobile ? this.layout.keeperBand : this.layout.meadow;
      const pad = this.layout.isMobile ? 18 : 28;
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
