import {
  ATTESTATION_DUE_MS,
  NUMBER_OF_COLUMNS,
  PAYLOAD_DUE_MS,
  PAYLOAD_TIMELY_THRESHOLD,
  PTC_SIZE,
  type GlamsterdamQuarterId,
} from '../chains/ethereum-glamsterdam/constants.ts';
import type {
  BuilderSnapshot,
  ChainRibbonEntry,
  ConsensusEvent,
  EntityQuery,
  EpochLedgerEntry,
  ForkChoiceVirtualNode,
  GlamsterdamSnapshot,
} from '../chains/ethereum-glamsterdam/engine.ts';
import type { LoupeBadgeTone, LoupePayload } from '../ui/loupe.ts';
import {
  drawCritter,
  drawSpeechBubble,
  type CritterMood,
  type PtcSignState,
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
  getOutcomeColor,
  hexToRgba,
  type ThemePalette,
} from './themes.ts';

export interface StageCallbacks {
  readonly onHover: (
    payload: LoupePayload | null,
    clientX: number,
    clientY: number,
  ) => void;
  readonly onSelect: (query: EntityQuery) => void;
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
  readonly query: EntityQuery;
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
  readonly builderBand: Rect;
  readonly attesterBand: Rect;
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

function quarterIndex(quarter: GlamsterdamQuarterId): 0 | 1 | 2 | 3 {
  switch (quarter) {
    case 'Q1_PROPOSAL':
      return 0;
    case 'Q2_ATTESTATION':
      return 1;
    case 'Q3_PAYLOAD_REVEAL':
      return 2;
    case 'Q4_PTC_VERDICT':
      return 3;
    default: {
      const _exhaustive: never = quarter;
      return _exhaustive;
    }
  }
}

function badgeToneForOutcome(
  badge: ChainRibbonEntry['badge'],
): LoupeBadgeTone {
  switch (badge) {
    case 'FULL':
      return 'positive';
    case 'EMPTY':
      return 'danger';
    case 'MISSED':
      return 'warning';
    case 'REORGED':
      return 'warning';
    case 'PENDING':
      return 'accent';
    default: {
      const _exhaustive: never = badge;
      return _exhaustive;
    }
  }
}

export class ConsensusStage {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly callbacks: StageCallbacks;
  private theme: ThemePalette;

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
  private readonly builderAnchors = new Map<string, Point>();
  private attesterOrigin: Point = { x: 200, y: 320 };
  private tier1Target: Point = { x: 760, y: 180 };
  private tier2AttestTarget: Point = { x: 760, y: 310 };
  private tier2PayloadTarget: Point = { x: 760, y: 365 };

  private lastSlotSeen = -1;
  private stampFlashTimer = 0;
  private verdictFlashTimer = 0;
  private lastSnapshot: GlamsterdamSnapshot | null = null;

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
    this.theme = initialTheme;
    this.callbacks = callbacks;

    this.layout = this.computeLayout(
      typeof window !== 'undefined' ? window.innerWidth : 1280,
      typeof window !== 'undefined' ? window.innerHeight : 720,
    );

    const rng = mulberry32(hashSeed('nodnod-meadow-particles'));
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
      const phaseBanner = document.getElementById('phase-banner');
      const hudTop = document.getElementById('hud-top');
      const chainBar = document.getElementById('chain-bar');
      const scenarioBar = document.getElementById('scenario-bar');
      if (phaseBanner !== null) {
        this.resizeObserver.observe(phaseBanner);
      }
      if (hudTop !== null) {
        this.resizeObserver.observe(hudTop);
      }
      if (chainBar !== null) {
        this.resizeObserver.observe(chainBar);
      }
      if (scenarioBar !== null) {
        this.resizeObserver.observe(scenarioBar);
      }
    } else {
      this.resizeObserver = null;
    }

    this.resize();
  }

  public setTheme(theme: ThemePalette): void {
    if (this.theme.id === theme.id) {
      return;
    }
    this.theme = theme;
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
    this.setKeeperSpeech('NOD NOD!', this.theme.ochre, 2.0);
    if (this.keeper.hopHeight <= 2) {
      this.keeper.hopVel = 185;
    }
    this.callbacks.onKeeperChirp?.();
  }

  public announceScenario(snapshot: GlamsterdamSnapshot): void {
    const labelMap: Readonly<Record<GlamsterdamSnapshot['scenario'], string>> = {
      'live-loop': 'LIVE LOOP!',
      'happy-full': 'HAPPY FULL!',
      'late-payload-empty': 'LATE PAYLOAD!',
      'da-failure-empty': 'DA MISS!',
      'missed-block': 'MISSED SLOT!',
      'proposer-reorg': 'BOOST REORG!',
      'epoch-finality': 'FINALITY TIME!',
    };
    const text = labelMap[snapshot.scenario];
    this.setKeeperSpeech(text, this.theme.tangerine, 2.6);
    this.keeper.nodTimer = 0.9;
    this.keeper.mood = 'alert';
    this.keeper.moodTimer = 1.5;
    if (this.keeper.hopHeight <= 2) {
      this.keeper.hopVel = 195;
    }
  }

  public handleEvents(
    events: readonly ConsensusEvent[],
    snapshot: GlamsterdamSnapshot,
  ): void {
    for (const event of events) {
      switch (event.kind) {
        case 'BID_ACCEPTED':
          this.setKeeperSpeech('BID SOLD!', this.theme.ochre, 2.1);
          this.keeper.nodTimer = 0.7;
          this.keeper.mood = 'happy';
          this.keeper.moodTimer = 1.2;
          break;
        case 'BLOCK_PROPOSED':
          this.stampFlashTimer = 0.9;
          if (event.isReorg) {
            this.setKeeperSpeech('BOOST REORG!', this.theme.tangerine, 2.6);
            this.keeper.mood = 'alert';
          } else if (event.proposerBoostApplied) {
            this.setKeeperSpeech('40% BOOST!', this.theme.plum, 2.3);
            this.keeper.mood = 'happy';
          } else {
            this.setKeeperSpeech('NO BOOST!', this.theme.taupe, 2.2);
            this.keeper.mood = 'alert';
          }
          this.keeper.moodTimer = 1.4;
          if (this.keeper.hopHeight <= 2) {
            this.keeper.hopVel = 190;
          }
          break;
        case 'PROPOSER_REORG_TRIGGERED':
          this.setKeeperSpeech('BOOST REORG!', this.theme.vermilion, 2.8);
          this.keeper.mood = 'alert';
          this.keeper.moodTimer = 1.8;
          break;
        case 'ATTESTATION_QUORUM':
          this.setKeeperSpeech(
            event.builderPaymentQuorumReached ? 'NOD NOD! 60%+' : 'NOD NOD!',
            this.theme.cobalt,
            2.1,
          );
          this.keeper.nodTimer = 1.05;
          this.keeper.mood = 'happy';
          this.keeper.moodTimer = 1.2;
          break;
        case 'PAYLOAD_REVEALED':
          if (event.fullDa) {
            this.setKeeperSpeech('128 SLICES ✓', this.theme.verdigris, 2.1);
            this.keeper.mood = 'happy';
          } else {
            this.setKeeperSpeech('BLOBS MISSING!', this.theme.vermilion, 2.6);
            this.keeper.mood = 'worried';
          }
          this.keeper.moodTimer = 1.4;
          break;
        case 'PTC_VERDICT':
          this.verdictFlashTimer = 1.0;
          if (event.verdict === 'FULL') {
            this.setKeeperSpeech('FULL ✓', this.theme.verdigris, 2.6);
            this.keeper.mood = 'celebrate';
            if (this.keeper.hopHeight <= 2) {
              this.keeper.hopVel = 225;
            }
          } else if (!event.daTimely && event.payloadTimely) {
            this.setKeeperSpeech('BLOBS MISSING!', this.theme.vermilion, 2.8);
            this.keeper.mood = 'worried';
          } else if (snapshot.attestation.builderPaymentQuorumReached) {
            this.setKeeperSpeech('EMPTY! STILL PAYS!', this.theme.vermilion, 2.8);
            this.keeper.mood = 'worried';
          } else {
            this.setKeeperSpeech('EMPTY ✕', this.theme.vermilion, 2.6);
            this.keeper.mood = 'worried';
          }
          this.keeper.moodTimer = 1.8;
          break;
        case 'SLOT_MISSED':
          this.setKeeperSpeech('MISSED! FALLBACK', this.theme.ochre, 2.6);
          this.keeper.mood = 'worried';
          this.keeper.moodTimer = 1.6;
          break;
        case 'EPOCH_TRANSITION':
          this.setKeeperSpeech('FINALIZED ★', this.theme.plum, 3.0);
          this.keeper.mood = 'celebrate';
          this.keeper.moodTimer = 2.2;
          this.keeper.nodTimer = 1.1;
          if (this.keeper.hopHeight <= 2) {
            this.keeper.hopVel = 240;
          }
          break;
        default: {
          const _exhaustive: never = event;
          void _exhaustive;
        }
      }
    }
  }

  public update(dtSeconds: number, snapshot: GlamsterdamSnapshot): void {
    const dt = clamp(dtSeconds, 0, 0.05);
    this.elapsedSeconds += dt;
    this.lastSnapshot = snapshot;

    if (snapshot.slot !== this.lastSlotSeen) {
      this.lastSlotSeen = snapshot.slot;
      this.stampFlashTimer = 0;
      this.verdictFlashTimer = 0;
    }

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

  public render(snapshot: GlamsterdamSnapshot): void {
    this.lastSnapshot = snapshot;
    this.ensureBackdrop();

    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    if (this.backdropCanvas !== null) {
      ctx.drawImage(this.backdropCanvas, 0, 0, this.width, this.height);
    } else {
      ctx.fillStyle = this.theme.bg;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    const boilFrame = getBoilFrame(this.elapsedSeconds, 7);
    this.hitRegions = [];

    this.drawMeadowAmbient(ctx);
    this.drawSpineCircuitRails(ctx, snapshot);
    this.drawTier01BidAndBlock(ctx, snapshot, boilFrame);
    this.drawTier02AttestAndPayload(ctx, snapshot);
    this.drawTier03PtcAndForkTree(ctx, snapshot, boilFrame);
    this.drawTier04RibbonAndFfg(ctx, snapshot, boilFrame);

    this.drawBuilderStalls(ctx, snapshot, boilFrame);
    this.drawAttesterGrove(ctx, snapshot, boilFrame);
    this.drawMeadowReedsAndKeeper(ctx, boilFrame);

    this.drawFlyingChoreography(ctx, snapshot);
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

    safeTop = clamp(safeTop, 88, Math.min(220, height * 0.36));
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
      const builderBand: Rect = {
        x: meadow.x + 4,
        y: meadow.y + 4,
        w: meadow.w - 8,
        h: Math.floor(meadow.h * 0.52),
      };
      const attesterBand: Rect = {
        x: meadow.x + 4,
        y: builderBand.y + builderBand.h + 2,
        w: Math.floor((meadow.w - 8) * 0.56),
        h: Math.max(44, meadow.y + meadow.h - (builderBand.y + builderBand.h) - 6),
      };
      const keeperLaneX = attesterBand.x + attesterBand.w + 4;
      const keeperBand: Rect = {
        x: keeperLaneX,
        y: builderBand.y + builderBand.h + 2,
        w: Math.max(54, meadow.x + meadow.w - 4 - keeperLaneX),
        h: Math.max(44, meadow.y + meadow.h - (builderBand.y + builderBand.h) - 6),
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
        builderBand,
        attesterBand,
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
    const builderH = Math.floor(meadow.h * 0.35);
    const attesterH = Math.floor(meadow.h * 0.30);
    const keeperH = Math.max(100, meadow.h - builderH - attesterH - 12);

    const builderBand: Rect = {
      x: meadow.x + 8,
      y: meadow.y + 8,
      w: meadow.w - 16,
      h: builderH,
    };
    const attesterBand: Rect = {
      x: meadow.x + 8,
      y: builderBand.y + builderBand.h + 6,
      w: meadow.w - 16,
      h: attesterH,
    };
    const keeperBand: Rect = {
      x: meadow.x + 8,
      y: attesterBand.y + attesterBand.h + 6,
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
      builderBand,
      attesterBand,
      keeperBand,
      horizonY,
      spine,
      tiers: [t1, t2, t3, t4],
    };
  }

  private ensureBackdrop(): void {
    const key = `${this.width}x${this.height}@${this.dpr}:${this.theme.id}:${this.layout.safeTop}:${this.layout.safeBottom}`;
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

    const pattern = createPaperPattern(g, this.theme);
    if (pattern !== null) {
      g.fillStyle = pattern;
      g.fillRect(0, 0, this.width, this.height);
    } else {
      g.fillStyle = this.theme.bg;
      g.fillRect(0, 0, this.width, this.height);
    }

    const { meadow, spine, horizonY, isMobile } = this.layout;

    const skyGrad = g.createLinearGradient(meadow.x, meadow.y, meadow.x, meadow.y + meadow.h);
    skyGrad.addColorStop(0, hexToRgba(this.theme.cobalt, this.theme.isDark ? 0.14 : 0.12));
    skyGrad.addColorStop(0.55, hexToRgba(this.theme.bgWarm, this.theme.isDark ? 0.06 : 0.1));
    skyGrad.addColorStop(1, hexToRgba(this.theme.surfaceAlt, this.theme.isDark ? 0.16 : 0.24));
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
    g.fillStyle = hexToRgba(this.theme.cobalt, this.theme.isDark ? 0.15 : 0.13);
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
    g.fillStyle = this.theme.isDark
      ? hexToRgba(this.theme.surfaceAlt, 0.52)
      : hexToRgba(this.theme.surface, 0.76);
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
        strokeStyle: hexToRgba(this.theme.cobalt, this.theme.isDark ? 0.45 : 0.48),
        lineWidth: 1.5,
        wobble: 0.7,
        doublePass: false,
        seed: 702,
      },
    );

    drawInkRoundedRect(g, meadow.x, meadow.y, meadow.w, meadow.h, 10, {
      strokeStyle: hexToRgba(this.theme.cobalt, this.theme.isDark ? 0.34 : 0.28),
      lineWidth: 1.25,
      wobble: 0.65,
      doublePass: false,
      seed: 101,
    });

    if (!isMobile) {
      const divX = meadow.x + meadow.w + (spine.x - (meadow.x + meadow.w)) * 0.5;
      g.strokeStyle = hexToRgba(this.theme.cobalt, 0.26);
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
        fillStyle: hexToRgba(this.theme.surface, this.theme.isDark ? 0.88 : 0.92),
        strokeStyle: hexToRgba(this.theme.cobalt, this.theme.isDark ? 0.38 : 0.32),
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
            const nextFrac = 0.14 + ((Math.sin(this.elapsedSeconds * 1.73 + k.x * 0.03) + 1) * 0.36);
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
      k.blinkTimer = 2.6 + ((Math.sin(this.elapsedSeconds * 2.1) + 1) * 1.4);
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
      drawPastelCloud(ctx, cx, cy, cloud.w, cloud.h, this.theme, cloud.alpha);
    }

    drawStippledSunburst(
      ctx,
      sunX,
      sunY,
      sunRadius,
      this.theme,
      this.elapsedSeconds * 0.14,
    );

    for (let i = 0; i < this.motes.length; i += 1) {
      const mote = this.motes[i]!;
      const mx = meadow.x + 8 + mote.x * (meadow.w - 16);
      const my = meadow.y + 8 + mote.y * (meadow.h - 28);
      const shimmer = 0.55 + 0.45 * Math.sin(this.elapsedSeconds * 2.4 + mote.phase);
      const crystalColor =
        i % 3 === 0
          ? this.theme.cobalt
          : this.theme.isDark
            ? this.theme.ink
            : this.theme.surface;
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

  private drawBuilderStalls(
    ctx: CanvasRenderingContext2D,
    snapshot: GlamsterdamSnapshot,
    boilFrame: BoilFrame,
  ): void {
    const band = this.layout.builderBand;
    const isMobile = this.layout.isMobile;
    const builders = snapshot.builders;
    if (builders.length === 0) {
      return;
    }

    const headerY = band.y + (isMobile ? 9 : 11);
    drawStenciledTag(
      ctx,
      band.x + 2,
      headerY,
      isMobile ? 'BUILDERS' : 'BUILDERS · PRE-SLOT AUCTION (-3s to 0s)',
      this.theme,
      {
        fontSize: isMobile ? 8 : 9.5,
        paddingX: 6,
        paddingY: 2.5,
        dotColor: this.theme.cobalt,
      },
    );

    const showExplainer = !isMobile && band.h >= 120;
    if (showExplainer) {
      ctx.save();
      ctx.font = `500 8.8px ${MONO_FONT}`;
      ctx.fillStyle = this.theme.inkMuted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(
        truncateText(
          ctx,
          'Polar bears compete to supply the transactions for this slot',
          band.w - 8,
        ),
        band.x + 4,
        headerY + 12,
      );
      ctx.restore();
    }

    const topY = headerY + (isMobile ? 12 : showExplainer ? 25 : 15);
    const stallH = Math.max(44, band.y + band.h - topY - 2);
    const gap = isMobile ? 5 : 8;
    const stallW = (band.w - gap * (builders.length - 1)) / builders.length;

    const maxBid = Math.max(
      0.15,
      snapshot.winningBid.valueEth,
      ...builders.map((b) => b.activeBidValueEth ?? 0),
    );

    const lateWithhold =
      snapshot.slotTimeMs >= PAYLOAD_DUE_MS &&
      snapshot.block.proposedInSlot &&
      !snapshot.payload.revealedInSlot;
    const partialDa =
      snapshot.payload.arrived && snapshot.payload.columnsAvailable < NUMBER_OF_COLUMNS;

    for (let i = 0; i < builders.length; i += 1) {
      const builder = builders[i]!;
      const sx = band.x + i * (stallW + gap);
      const sy = topY;
      const color = getBuilderColor(this.theme, builder.colorKey);
      const isWinner = builder.isWinner;

      const stallRect: Rect = { x: sx, y: sy, w: stallW, h: stallH };
      this.builderAnchors.set(builder.id, { x: sx + stallW * 0.5, y: sy + stallH * 0.42 });

      drawInkRoundedRect(ctx, sx, sy, stallW, stallH, 8, {
        fillStyle: hexToRgba(this.theme.surface, this.theme.isDark ? 0.92 : 0.96),
        strokeStyle: isWinner ? this.theme.cobalt : hexToRgba(this.theme.inkSoft, 0.45),
        lineWidth: isWinner ? 2.15 : 1.3,
        ...(isWinner
          ? {
              washColor: this.theme.cobalt,
              washAlpha: this.theme.isDark ? 0.24 : 0.16,
              theme: this.theme,
            }
          : {}),
        wobble: 0.6,
        doublePass: isWinner,
        seed: 310 + i * 23,
      });

      const awningH = isMobile ? 11 : 15;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(sx + 1, sy + 1, stallW - 2, awningH, [7, 7, 0, 0]);
      ctx.fillStyle = hexToRgba(color, this.theme.isDark ? 0.8 : 0.92);
      ctx.fill();

      ctx.font = `700 ${isMobile ? 8 : 9.5}px ${MONO_FONT}`;
      ctx.fillStyle = contrastInkFor(color, this.theme);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const titleText = truncateText(
        ctx,
        isWinner ? `★ ${builder.name.toUpperCase()}` : builder.name.toUpperCase(),
        stallW - 8,
      );
      ctx.fillText(titleText, sx + stallW * 0.5, sy + awningH * 0.5 + 1);
      ctx.restore();

      const bidValue = builder.activeBidValueEth ?? 0;
      const bidRatio = clamp(bidValue / maxBid, 0, 1);
      const barX = sx + 6;
      const barW = Math.max(12, stallW - 12);
      const barH = isMobile ? 6 : 8;
      const barY = sy + stallH - (isMobile ? 18 : 24);

      const showUpperBidBadge = !isMobile && stallH >= 96;
      const upperBidH = showUpperBidBadge ? 14 : 0;
      if (showUpperBidBadge) {
        ctx.save();
        ctx.font = `700 8.5px ${MONO_FONT}`;
        ctx.fillStyle = isWinner ? this.theme.cobalt : this.theme.inkMuted;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const upperText =
          builder.activeBidValueEth !== null
            ? `${builder.activeBidValueEth.toFixed(3)} ETH`
            : builder.isSelfBuild
              ? 'SELF 0.000E'
              : 'NO BID';
        ctx.fillText(
          truncateText(ctx, upperText, stallW - 10),
          sx + stallW * 0.5,
          sy + awningH + 4,
        );
        ctx.restore();
      }

      ctx.fillStyle = hexToRgba(this.theme.inkMuted, 0.16);
      ctx.fillRect(barX, barY, barW, barH);
      drawDitherRect(ctx, barX, barY, barW * bidRatio, barH, color, isWinner ? 0.85 : 0.55);
      ctx.strokeStyle = hexToRgba(this.theme.inkSoft, 0.45);
      ctx.lineWidth = 0.9;
      ctx.strokeRect(barX, barY, barW, barH);

      ctx.save();
      ctx.font = `600 ${isMobile ? 7.5 : 8.8}px ${MONO_FONT}`;
      ctx.fillStyle = this.theme.inkSoft;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const bidText =
        builder.activeBidValueEth !== null
          ? `${builder.activeBidValueEth.toFixed(3)}E`
          : '0.000E';
      ctx.fillText(bidText, barX, barY + barH + 2.5);

      if (!isMobile) {
        ctx.textAlign = 'right';
        ctx.fillStyle = this.theme.inkMuted;
        ctx.fillText(`${builder.balanceEth.toFixed(1)}E`, barX + barW, barY + barH + 2.5);
      }
      ctx.restore();

      const critterSpaceH = Math.max(20, barY - (sy + awningH + upperBidH) - 4);
      const critterScale = isMobile
        ? clamp(critterSpaceH / 64, 0.34, 0.56)
        : clamp((critterSpaceH / 58) * 1.08, 0.54, 0.88);
      const critterX = sx + stallW * 0.5;
      const critterY = barY - 3;

      let mood: CritterMood = 'idle';
      let hopHeight = 0;
      let nodPhase = 0;
      if (isWinner) {
        if (lateWithhold || partialDa) {
          mood = 'worried';
          nodPhase = Math.sin(this.elapsedSeconds * 8) * 0.35;
        } else if (snapshot.slotTimeMs < ATTESTATION_DUE_MS) {
          mood = 'celebrate';
          hopHeight = Math.abs(Math.sin(this.elapsedSeconds * 5.2)) * 8;
          nodPhase = this.elapsedSeconds * 6.5;
        } else {
          mood = 'happy';
          nodPhase = Math.sin(this.elapsedSeconds * 3.1) * 0.6;
        }
      } else if (snapshot.slotTimeMs < 1500) {
        mood = 'determined';
        nodPhase = Math.sin(this.elapsedSeconds * 4.2 + i) * 0.45;
      }

      drawCritter(
        ctx,
        {
          x: critterX,
          y: critterY,
          role: 'builder',
          facing: 1,
          scale: critterScale,
          accentColor: color,
          mood,
          hopHeight,
          nodPhase,
          flapPhase: this.elapsedSeconds * (isWinner ? 5 : 2.2) + i,
          builderProp: i % 2 === 0 ? 'blueprint' : 'pickaxe',
          lod: isMobile || critterScale < 0.58 ? 'compact' : 'full',
          boilFrame,
          seed: 500 + i * 31,
          highlighted: this.hoveredRegionKey === `builder:${builder.id}`,
        },
        this.theme,
      );

      this.registerBuilderHit(builder, stallRect, snapshot);
    }
  }

  private drawAttesterGrove(
    ctx: CanvasRenderingContext2D,
    snapshot: GlamsterdamSnapshot,
    boilFrame: BoilFrame,
  ): void {
    const band = this.layout.attesterBand;
    const isMobile = this.layout.isMobile;
    const att = snapshot.attestation;

    const tagY = band.y + (isMobile ? 8 : 11);
    if (!isMobile) {
      drawStenciledTag(
        ctx,
        band.x + 2,
        tagY,
        att.active
          ? att.isSameSlot
            ? 'VALIDATORS · HEADER VOTE AT 3s'
            : `VALIDATORS · FALLBACK VOTE (${att.targetStatus})`
          : 'VALIDATORS · HEADER VOTE AT 3s',
        this.theme,
        {
          fontSize: 9.5,
          paddingX: 6,
          paddingY: 2.5,
          dotColor: att.active ? this.theme.cobalt : this.theme.inkMuted,
        },
      );
    }

    const groveRect: Rect = {
      x: band.x,
      y: isMobile ? band.y : tagY + 12,
      w: band.w,
      h: Math.max(38, band.y + band.h - (isMobile ? band.y : tagY + 12) - 2),
    };
    this.attesterOrigin = {
      x: groveRect.x + groveRect.w * 0.78,
      y: groveRect.y + groveRect.h * 0.4,
    };

    const count = isMobile ? 4 : 8;
    const cols = isMobile ? 4 : 4;
    const rows = isMobile ? 1 : 2;
    const cellW = groveRect.w / cols;
    const cellH = groveRect.h / rows;
    const scale = clamp(Math.min(cellW / 54, cellH / 64), isMobile ? 0.34 : 0.44, 0.64);

    const voteWaveWindow =
      att.active && snapshot.slotTimeMs >= ATTESTATION_DUE_MS && snapshot.slotTimeMs <= ATTESTATION_DUE_MS + 2400;

    for (let idx = 0; idx < count; idx += 1) {
      const row = Math.floor(idx / cols);
      const col = idx % cols;
      const stagger = row % 2 === 1 ? cellW * 0.14 : -cellW * 0.08;
      const cx = groveRect.x + (col + 0.5) * cellW + stagger;
      const cy = groveRect.y + (row + 0.86) * cellH;

      const waveDelay = idx * 0.14;
      const activeAge = Math.max(0, (snapshot.slotTimeMs - ATTESTATION_DUE_MS) / 1000 - waveDelay);
      const nodPhase = voteWaveWindow && activeAge > 0
        ? Math.sin(activeAge * 7.5) * Math.PI * 0.65
        : Math.sin(this.elapsedSeconds * 1.4 + idx * 0.8) * 0.18;
      const hopHeight = voteWaveWindow && activeAge > 0 && activeAge < 0.55
        ? Math.sin((activeAge / 0.55) * Math.PI) * 6
        : 0;

      const scarfColor =
        idx % 3 === 0
          ? this.theme.cobalt
          : idx % 3 === 1
            ? this.theme.verdigris
            : this.theme.plum;

      drawCritter(
        ctx,
        {
          x: cx,
          y: cy,
          role: 'attester',
          facing: 1,
          scale,
          accentColor: scarfColor,
          mood: att.active ? (att.isSameSlot ? 'happy' : 'alert') : 'idle',
          nodPhase,
          hopHeight,
          flapPhase: this.elapsedSeconds * (att.active ? 4.4 : 1.5) + idx,
          voteSlip: att.active ? att.dataIndex : null,
          lod: 'compact',
          boilFrame,
          seed: 620 + idx * 17,
        },
        this.theme,
      );
    }

    this.hitRegions.push({
      key: 'attesters:grove',
      rect: groveRect,
      query: { kind: 'attesters' },
      loupe: this.buildAttestersLoupe(snapshot),
    });
  }

  private drawMeadowReedsAndKeeper(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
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
        this.theme,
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
        facing: k.facing,
        scale: keeperScale,
        accentColor: this.theme.cobalt,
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
        ...(isMobile ? {} : { label: 'KEEPER' }),
      },
      this.theme,
    );

    if (k.speechTimer > 0 && k.speechText.length > 0) {
      const alpha = clamp(k.speechTimer * 1.8, 0, 1);
      const bubbleScale = isMobile ? 0.76 : 0.96;
      const bubbleX = clamp(k.x, meadow.x + 62, meadow.x + meadow.w - 62);
      const minBubbleTop = isMobile
        ? this.layout.builderBand.y + this.layout.builderBand.h + 2
        : meadow.y + 4;
      const minBubbleY = minBubbleTop + 31 * bubbleScale;
      const desiredBubbleY = keeperY - (isMobile ? 42 : 82) - k.hopHeight;
      const bubbleY = clamp(desiredBubbleY, minBubbleY, Math.max(minBubbleY, keeperY - 14));
      drawSpeechBubble(
        ctx,
        bubbleX,
        bubbleY,
        k.speechText,
        this.theme,
        k.speechAccent ?? this.theme.ochre,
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
        this.theme,
        reed.seed,
      );
    }
  }

  private drawSpineCircuitRails(
    ctx: CanvasRenderingContext2D,
    snapshot: GlamsterdamSnapshot,
  ): void {
    const [t1, t2, t3, t4] = this.layout.tiers;
    const activeQ = quarterIndex(snapshot.quarter);
    const pulse = (this.elapsedSeconds * 0.55) % 1;

    const pairs: readonly {
      readonly from: Rect;
      readonly to: Rect;
      readonly active: boolean;
      readonly color: string;
    }[] = [
      { from: t1, to: t2, active: activeQ >= 1, color: this.theme.cobalt },
      { from: t2, to: t3, active: activeQ >= 2, color: this.theme.cobalt },
      { from: t3, to: t4, active: activeQ >= 3, color: this.theme.verdigris },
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
        this.theme,
        {
          active: p.active,
          color: p.active ? this.theme.cobalt : this.theme.inkMuted,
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
    const isMobile = this.layout.isMobile;
    const headerH = isMobile ? 16 : 20;
    const showSubtitle = !isMobile && rect.h >= 120 && subtitle.length > 0;
    const subtitleH = showSubtitle ? 13 : 0;

    ctx.save();
    if (active) {
      ctx.beginPath();
      ctx.roundRect(rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2, 7);
      ctx.strokeStyle = hexToRgba(accent, this.theme.isDark ? 0.72 : 0.62);
      ctx.lineWidth = 1.75;
      ctx.stroke();
    }

    ctx.fillStyle = active
      ? hexToRgba(accent, this.theme.isDark ? 0.24 : 0.16)
      : hexToRgba(this.theme.surfaceAlt, this.theme.isDark ? 0.5 : 0.65);
    ctx.fillRect(rect.x + 2, rect.y + 2, rect.w - 4, headerH);

    ctx.strokeStyle = hexToRgba(this.theme.cobalt, 0.22);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(rect.x + 2, rect.y + 2 + headerH);
    ctx.lineTo(rect.x + rect.w - 2, rect.y + 2 + headerH);
    ctx.stroke();

    ctx.fillStyle = active ? accent : this.theme.inkMuted;
    ctx.fillRect(rect.x + 2, rect.y + 2, 4, headerH);

    ctx.font = `700 ${isMobile ? 8.5 : 10}px ${MONO_FONT}`;
    ctx.fillStyle = active ? this.theme.ink : this.theme.inkSoft;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const text = truncateText(ctx, title, rect.w - 20);
    ctx.fillText(text, rect.x + 12, rect.y + 2 + headerH * 0.5 + 0.5);

    if (showSubtitle) {
      ctx.font = `500 8.6px ${MONO_FONT}`;
      ctx.fillStyle = this.theme.inkMuted;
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

  private drawTier01BidAndBlock(
    ctx: CanvasRenderingContext2D,
    snapshot: GlamsterdamSnapshot,
    boilFrame: BoilFrame,
  ): void {
    const tier = this.layout.tiers[0];
    const isMobile = this.layout.isMobile;
    const active = snapshot.quarter === 'Q1_PROPOSAL';
    ctx.save();
    ctx.globalAlpha = active ? 1 : 0.78;
    const bodyY = this.drawTierHeader(
      ctx,
      tier,
      '01 BID & BEACON BLOCK · 0s–3s',
      'Builders bid before 0s. The proposer seals the header first and leaves transactions for later.',
      active,
      this.theme.cobalt,
    );
    const bodyH = Math.max(24, tier.y + tier.h - bodyY - 6);
    const pad = isMobile ? 6 : 10;

    const curveW = Math.floor((tier.w - pad * 3) * 0.42);
    const curveRect: Rect = { x: tier.x + pad, y: bodyY + 5, w: curveW, h: bodyH - 4 };

    const anvilX = curveRect.x + curveRect.w + pad;
    const anvilW = Math.max(90, tier.x + tier.w - pad - anvilX);
    const anvilRect: Rect = { x: anvilX, y: bodyY + 5, w: anvilW, h: bodyH - 4 };
    this.tier1Target = { x: anvilRect.x + anvilRect.w * 0.25, y: anvilRect.y + anvilRect.h * 0.5 };

    this.drawBidCurvePlot(ctx, curveRect, snapshot);
    this.drawBeaconBlockAnvil(ctx, anvilRect, snapshot, boilFrame);
    ctx.restore();
  }

  private drawBidCurvePlot(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    snapshot: GlamsterdamSnapshot,
  ): void {
    const isMobile = this.layout.isMobile;
    ctx.save();
    ctx.fillStyle = hexToRgba(this.theme.bgWarm, this.theme.isDark ? 0.55 : 0.75);
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.strokeStyle = hexToRgba(this.theme.inkSoft, 0.35);
    ctx.lineWidth = 1;
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

    const steps = snapshot.bidCurve;
    const maxVal = Math.max(0.12, ...steps.map((s) => s.valueEth)) * 1.15;
    const plotPadX = 6;
    const plotTop = rect.y + (isMobile ? 12 : 16);
    const plotBottom = rect.y + rect.h - (isMobile ? 10 : 14);
    const plotW = Math.max(20, rect.w - plotPadX * 2);
    const plotH = Math.max(14, plotBottom - plotTop);

    ctx.font = `700 ${isMobile ? 7.5 : 8.5}px ${MONO_FONT}`;
    ctx.fillStyle = this.theme.inkMuted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('BID CURVE', rect.x + 5, rect.y + 3);

    ctx.textAlign = 'right';
    ctx.fillStyle = this.theme.cobalt;
    ctx.fillText(`${snapshot.winningBid.valueEth.toFixed(3)} ETH`, rect.x + rect.w - 5, rect.y + 3);

    const builderMap = new Map(snapshot.builders.map((b) => [b.id, b]));
    const winBuilder = builderMap.get(snapshot.winningBid.builderId);
    const winColor = winBuilder
      ? getBuilderColor(this.theme, winBuilder.colorKey)
      : this.theme.tangerine;

    if (steps.length > 0) {
      let prevX = rect.x + plotPadX;
      let prevY = plotBottom;

      for (let i = 0; i < steps.length; i += 1) {
        const step = steps[i]!;
        const xFrac = clamp((step.offsetMs + 3000) / 3000, 0, 1);
        const sx = rect.x + plotPadX + xFrac * plotW;
        const sy = plotBottom - (step.valueEth / maxVal) * plotH;
        const nextFrac =
          i + 1 < steps.length
            ? clamp((steps[i + 1]!.offsetMs + 3000) / 3000, 0, 1)
            : 1;
        const nextX = rect.x + plotPadX + nextFrac * plotW;
        const b = builderMap.get(step.builderId);
        const color = b ? getBuilderColor(this.theme, b.colorKey) : winColor;

        drawDitherRect(ctx, sx, sy, Math.max(2, nextX - sx), plotBottom - sy, color, 0.32);

        ctx.strokeStyle = color;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(prevX, prevY);
        ctx.lineTo(sx, prevY);
        ctx.lineTo(sx, sy);
        ctx.lineTo(nextX, sy);
        ctx.stroke();

        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(sx, sy, 2.2, 0, Math.PI * 2);
        ctx.fill();

        prevX = nextX;
        prevY = sy;
      }
    }

    ctx.font = `500 ${isMobile ? 7 : 8}px ${MONO_FONT}`;
    ctx.fillStyle = this.theme.inkMuted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText('-3.0s', rect.x + 4, rect.y + rect.h - 2);
    ctx.textAlign = 'right';
    ctx.fillText('0.0s', rect.x + rect.w - 4, rect.y + rect.h - 2);
    ctx.restore();
  }

  private drawBeaconBlockAnvil(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    snapshot: GlamsterdamSnapshot,
    boilFrame: BoilFrame,
  ): void {
    const isMobile = this.layout.isMobile;
    const blk = snapshot.block;
    const isMissed = !blk.proposedInSlot;

    const borderColor = isMissed
      ? this.theme.taupe
      : blk.isReorgBlock
        ? this.theme.tangerine
        : blk.visible
          ? this.theme.cobalt
          : this.theme.inkMuted;

    drawInkRoundedRect(ctx, rect.x, rect.y, rect.w, rect.h, 6, {
      fillStyle: hexToRgba(this.theme.bgWarm, this.theme.isDark ? 0.72 : 0.85),
      strokeStyle: borderColor,
      lineWidth: blk.visible ? 1.8 : 1.3,
      ...(isMissed ? { dash: [5, 4] } : {}),
      wobble: 0.55,
      doublePass: blk.visible,
      seed: 412,
    });

    const proposerAreaW = isMobile ? 38 : 66;
    const sealClearance = isMobile ? 22 : 32;
    const infoW = Math.max(56, rect.w - proposerAreaW - sealClearance);
    const tx = rect.x + 8;

    ctx.save();
    ctx.font = `700 ${isMobile ? 9 : 11}px ${MONO_FONT}`;
    ctx.fillStyle = this.theme.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const blockTitle = isMissed
      ? `SLOT #${blk.slot} · MISSED`
      : `Beacon Block #${blk.slot}`;
    ctx.fillText(truncateText(ctx, blockTitle, infoW), tx, rect.y + 6);

    const tagY = rect.y + (isMobile ? 24 : 30);
    const statusText = isMissed ? 'NO BLOCK' : 'HEADER ONLY';
    const tag1 = drawStenciledTag(ctx, tx, tagY, statusText, this.theme, {
      fontSize: isMobile ? 7.5 : 8.8,
      paddingX: 5,
      paddingY: 2,
      bgColor: isMissed
        ? hexToRgba(this.theme.taupe, 0.25)
        : hexToRgba(this.theme.ochre, this.theme.isDark ? 0.28 : 0.35),
      borderColor: isMissed ? this.theme.taupe : this.theme.ochre,
    });

    const boostLabel = isMissed
      ? 'MISSED'
      : blk.isReorgBlock
        ? 'REORG ↺'
        : blk.proposerBoostApplied
          ? '40% BOOST'
          : 'NO BOOST';
    const boostColor = isMissed
      ? this.theme.taupe
      : blk.isReorgBlock
        ? this.theme.tangerine
        : blk.proposerBoostApplied
          ? this.theme.verdigris
          : this.theme.vermilion;

    const tagFontSize = isMobile ? 7.5 : 8.8;
    ctx.font = `700 ${tagFontSize}px ${MONO_FONT}`;
    const tag2EstimatedW = Math.ceil(ctx.measureText(boostLabel).width + 10);
    if (tx + tag1.width + 5 + tag2EstimatedW <= rect.x + infoW) {
      drawStenciledTag(ctx, tx + tag1.width + 5, tagY, boostLabel, this.theme, {
        fontSize: tagFontSize,
        paddingX: 5,
        paddingY: 2,
        bgColor: hexToRgba(boostColor, this.theme.isDark ? 0.28 : 0.2),
        borderColor: boostColor,
      });
    }

    if (!isMobile && rect.h >= 66) {
      ctx.font = `500 8.5px ${MONO_FONT}`;
      ctx.fillStyle = this.theme.inkMuted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      const metaLine = isMissed
        ? `Proposer #${blk.proposerIndex} offline`
        : `Val #${blk.proposerIndex} · ${snapshot.winningBid.builderName} ${snapshot.winningBid.valueEth.toFixed(3)}E`;
      ctx.fillText(truncateText(ctx, metaLine, infoW), tx, rect.y + rect.h - 6);
    }
    ctx.restore();

    const proposerX = rect.x + rect.w - proposerAreaW * 0.56;
    const proposerY = rect.y + rect.h - 7;
    const proposerScale = clamp((rect.h - 14) / 72, isMobile ? 0.38 : 0.52, 0.78);
    const stampProgress =
      blk.visible && blk.arrivedMs !== null
        ? clamp((snapshot.slotTimeMs - blk.arrivedMs) / 700, 0, 1)
        : 0;
    const leapHop =
      !isMissed && blk.visible && stampProgress < 1
        ? Math.sin(stampProgress * Math.PI) * 14
        : 0;

    drawCritter(
      ctx,
      {
        x: proposerX,
        y: proposerY,
        role: 'proposer',
        facing: -1,
        scale: proposerScale,
        accentColor: this.theme.cobalt,
        mood: isMissed ? 'sleepy' : blk.visible ? 'celebrate' : 'determined',
        hopHeight: leapHop,
        stampPhase: blk.visible ? Math.min(1, stampProgress * 1.4) : 0,
        nodPhase: blk.visible ? Math.sin(this.elapsedSeconds * 3.5) * 0.35 : 0,
        lod: isMobile || proposerScale < 0.58 ? 'compact' : 'full',
        boilFrame,
        seed: 805,
        highlighted: this.hoveredRegionKey === 'proposer',
      },
      this.theme,
    );

    if (blk.visible && !isMissed) {
      const sealRadius = isMobile ? 10 : 14;
      const sealX = proposerX - proposerAreaW * 0.48;
      const sealY = rect.y + rect.h - sealRadius - 6;
      drawWaxSeal(
        ctx,
        sealX,
        sealY,
        sealRadius,
        '✓',
        blk.isReorgBlock ? this.theme.tangerine : this.theme.cobalt,
        this.theme,
        this.stampFlashTimer,
      );
    }

    const blockHitRect: Rect = {
      x: rect.x,
      y: rect.y,
      w: Math.max(40, rect.w - proposerAreaW),
      h: rect.h,
    };
    const proposerHitRect: Rect = {
      x: rect.x + rect.w - proposerAreaW,
      y: rect.y,
      w: proposerAreaW,
      h: rect.h,
    };

    this.hitRegions.push({
      key: `block:${blk.slot}`,
      rect: blockHitRect,
      query: { kind: 'block' },
      loupe: this.buildBlockLoupe(snapshot),
    });

    this.hitRegions.push({
      key: 'proposer',
      rect: proposerHitRect,
      query: { kind: 'proposer' },
      loupe: this.buildProposerLoupe(snapshot),
    });
  }

  private drawTier02AttestAndPayload(
    ctx: CanvasRenderingContext2D,
    snapshot: GlamsterdamSnapshot,
  ): void {
    const tier = this.layout.tiers[1];
    const isMobile = this.layout.isMobile;
    const active =
      snapshot.quarter === 'Q2_ATTESTATION' || snapshot.quarter === 'Q3_PAYLOAD_REVEAL';
    ctx.save();
    ctx.globalAlpha = active ? 1 : 0.78;
    const bodyY = this.drawTierHeader(
      ctx,
      tier,
      '02 VOTES (3s) & TRANSACTIONS (≤6s)',
      'Validators vote on the header at 3s. The winning builder reveals transactions before 6s.',
      active,
      this.theme.cobalt,
    );
    const pad = isMobile ? 6 : 10;
    const bodyH = Math.max(30, tier.y + tier.h - bodyY - 5);
    const rowGap = isMobile ? 4 : bodyH < 92 ? 5 : 7;
    const row1H = Math.floor((bodyH - rowGap) * 0.48);
    const row2H = Math.max(18, bodyH - rowGap - row1H);

    const attestRect: Rect = {
      x: tier.x + pad,
      y: bodyY + 3,
      w: tier.w - pad * 2,
      h: row1H,
    };
    const payloadRect: Rect = {
      x: tier.x + pad,
      y: attestRect.y + attestRect.h + rowGap,
      w: tier.w - pad * 2,
      h: row2H,
    };

    this.tier2AttestTarget = {
      x: attestRect.x + 28,
      y: attestRect.y + attestRect.h * 0.5,
    };
    this.tier2PayloadTarget = {
      x: payloadRect.x + (isMobile ? 22 : 34),
      y: payloadRect.y + payloadRect.h * 0.5,
    };

    this.drawAttestationRow(ctx, attestRect, snapshot);
    this.drawPayloadRow(ctx, payloadRect, snapshot);
    ctx.restore();
  }

  private drawAttestationRow(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    snapshot: GlamsterdamSnapshot,
  ): void {
    const isMobile = this.layout.isMobile;
    const att = snapshot.attestation;

    ctx.save();
    ctx.fillStyle = hexToRgba(this.theme.bgWarm, this.theme.isDark ? 0.55 : 0.72);
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.strokeStyle = hexToRgba(this.theme.inkSoft, 0.34);
    ctx.lineWidth = 1;
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

    const barX = rect.x + 6;
    const barW = Math.max(30, rect.w - 12);
    const notchX = barX + barW * 0.6;

    const idxTag = drawStenciledTag(
      ctx,
      rect.x + rect.w - 5,
      rect.y + (isMobile ? 8.5 : 11),
      att.isSameSlot ? 'Header vote' : `Fallback: ${att.targetStatus}`,
      this.theme,
      {
        align: 'right',
        fontSize: isMobile ? 7.2 : 8.5,
        paddingX: isMobile ? 4 : 5,
        paddingY: 1.5,
        bgColor: hexToRgba(
          att.dataIndex === 0 ? this.theme.cobalt : this.theme.verdigris,
          this.theme.isDark ? 0.28 : 0.22,
        ),
        borderColor: att.dataIndex === 0 ? this.theme.cobalt : this.theme.verdigris,
      },
    );

    const labelY = rect.y + (isMobile ? 3 : 5);
    const pctText = att.active ? `${att.participationPct.toFixed(1)}%` : 'WAIT 3.0s';
    const titleStr = `ATTEST WEIGHT ${pctText}`;
    ctx.font = `700 ${isMobile ? 7.5 : 9}px ${MONO_FONT}`;
    ctx.fillStyle = this.theme.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const maxTitleW = Math.max(24, rect.w - idxTag.width - 18);
    const drawnTitle = truncateText(ctx, titleStr, maxTitleW);
    const drawnTitleW = ctx.measureText(drawnTitle).width;
    ctx.fillText(drawnTitle, rect.x + 6, labelY);

    if (!isMobile && att.builderPaymentQuorumReached) {
      const lockText = '60% payment locked';
      ctx.font = `700 8.2px ${MONO_FONT}`;
      const lockTagW = Math.ceil(ctx.measureText(lockText).width + 10);
      const lockRightX = rect.x + rect.w - 10 - idxTag.width;
      const lockLeftX = lockRightX - lockTagW;
      const minSafeLeftX = Math.max(notchX + 26, rect.x + 12 + drawnTitleW);
      if (lockLeftX >= minSafeLeftX) {
        drawStenciledTag(
          ctx,
          lockRightX,
          rect.y + 11,
          lockText,
          this.theme,
          {
            align: 'right',
            fontSize: 8.2,
            paddingX: 5,
            paddingY: 1.5,
            bgColor: hexToRgba(this.theme.verdigris, this.theme.isDark ? 0.28 : 0.22),
            borderColor: this.theme.verdigris,
          },
        );
      }
    }

    const topRowBottom = rect.y + (isMobile ? 14 : rect.h < 46 ? 17 : 20);
    const preferredBarH = Math.max(5, rect.h - (isMobile ? 18 : rect.h < 46 ? 21 : 25));
    const barY = Math.max(topRowBottom + 1, rect.y + rect.h - preferredBarH - 3);
    const barH = Math.max(4, rect.y + rect.h - barY - 2);

    ctx.fillStyle = hexToRgba(this.theme.inkMuted, 0.16);
    ctx.fillRect(barX, barY, barW, barH);

    const fillRatio = clamp((att.participationPct * att.progress) / 100, 0, 1);
    const barColor = att.active ? this.theme.cobalt : this.theme.ochre;
    drawDitherRect(ctx, barX, barY, barW * fillRatio, barH, barColor, 0.85);

    ctx.strokeStyle = hexToRgba(this.theme.inkSoft, 0.45);
    ctx.lineWidth = 0.9;
    ctx.strokeRect(barX, barY, barW, barH);

    ctx.strokeStyle = this.theme.vermilion;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(notchX, barY - 2);
    ctx.lineTo(notchX, barY + barH + 2);
    ctx.stroke();

    if (!isMobile) {
      ctx.font = `700 7.5px ${MONO_FONT}`;
      ctx.fillStyle = this.theme.vermilion;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText('60% PAY', notchX, barY - 1);
    }

    ctx.restore();

    this.hitRegions.push({
      key: 'attesters:gauge',
      rect,
      query: { kind: 'attesters' },
      loupe: this.buildAttestersLoupe(snapshot),
    });
  }

  private drawPayloadRow(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    snapshot: GlamsterdamSnapshot,
  ): void {
    const isMobile = this.layout.isMobile;
    const pay = snapshot.payload;
    const colRatio = clamp(pay.columnsAvailable / Math.max(1, pay.totalColumns), 0, 1);
    const fullDa = pay.columnsAvailable >= NUMBER_OF_COLUMNS;
    const winBuilder = snapshot.builders.find((b) => b.id === pay.builderId);
    const parcelColor = winBuilder
      ? getBuilderColor(this.theme, winBuilder.colorKey)
      : this.theme.tangerine;

    ctx.save();
    ctx.fillStyle = hexToRgba(this.theme.bgWarm, this.theme.isDark ? 0.55 : 0.72);
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.strokeStyle = hexToRgba(this.theme.inkSoft, 0.34);
    ctx.lineWidth = 1;
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

    const padBoxW = isMobile ? 38 : 62;
    const padBoxX = rect.x + 5;
    const padBoxY = rect.y + 4;
    const padBoxH = Math.max(14, rect.h - 8);

    ctx.strokeStyle = pay.arrived
      ? parcelColor
      : hexToRgba(this.theme.inkMuted, 0.5);
    ctx.lineWidth = 1.2;
    if (!pay.arrived) {
      ctx.setLineDash([3, 3]);
    }
    ctx.strokeRect(padBoxX, padBoxY, padBoxW, padBoxH);
    ctx.setLineDash([]);

    if (pay.arrived) {
      const gems = fullDa ? 5 : Math.max(1, Math.round(colRatio * 5));
      drawPayloadParcel(
        ctx,
        padBoxX + padBoxW * 0.5,
        padBoxY + padBoxH * 0.47,
        parcelColor,
        gems,
        this.theme,
        isMobile ? 0.5 : 0.72,
      );
    } else {
      ctx.font = `700 ${isMobile ? 7 : 8}px ${MONO_FONT}`;
      ctx.fillStyle =
        !pay.revealedInSlot && snapshot.slotTimeMs >= PAYLOAD_DUE_MS
          ? this.theme.vermilion
          : this.theme.inkMuted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const padLabel =
        !snapshot.block.proposedInSlot
          ? 'SKIP'
          : !pay.revealedInSlot && snapshot.slotTimeMs >= PAYLOAD_DUE_MS
            ? 'WITHHELD'
            : '< 6.0s';
      ctx.fillText(padLabel, padBoxX + padBoxW * 0.5, padBoxY + padBoxH * 0.5);
    }

    const daX = padBoxX + padBoxW + 8;
    const daW = Math.max(40, rect.x + rect.w - daX - 6);
    let mutationTagW = 0;
    if (!isMobile) {
      const mutationTag = drawStenciledTag(
        ctx,
        rect.x + rect.w - 6,
        rect.y + 11,
        'Deferred state update',
        this.theme,
        {
          align: 'right',
          fontSize: 7.8,
          paddingX: 4.5,
          paddingY: 1.5,
          bgColor: hexToRgba(this.theme.surfaceAlt, 0.9),
          borderColor: this.theme.inkMuted,
        },
      );
      mutationTagW = mutationTag.width + 6;
    }

    ctx.font = `700 ${isMobile ? 7.5 : 9}px ${MONO_FONT}`;
    ctx.fillStyle = this.theme.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const daTitle = `Blob slices ${pay.columnsAvailable}/${pay.totalColumns}`;
    ctx.fillText(
      truncateText(ctx, daTitle, Math.max(24, daW - mutationTagW)),
      daX,
      rect.y + (isMobile ? 3 : 5),
    );

    const payloadTopRowBottom = rect.y + (isMobile ? 13 : rect.h < 46 ? 17 : 20);
    const preferredBarH = Math.max(5, rect.h - (isMobile ? 18 : rect.h < 46 ? 21 : 25));
    const barY = Math.max(payloadTopRowBottom + 1, rect.y + rect.h - preferredBarH - 3);
    const barH = Math.max(4, rect.y + rect.h - barY - 2);
    ctx.fillStyle = hexToRgba(this.theme.inkMuted, 0.16);
    ctx.fillRect(daX, barY, daW, barH);

    const daColor =
      pay.columnsAvailable === 0
        ? this.theme.taupe
        : fullDa
          ? this.theme.verdigris
          : this.theme.vermilion;
    drawDitherRect(ctx, daX, barY, daW * colRatio, barH, daColor, 0.85);
    ctx.strokeStyle = hexToRgba(this.theme.inkSoft, 0.45);
    ctx.lineWidth = 0.9;
    ctx.strokeRect(daX, barY, daW, barH);

    ctx.restore();

    this.hitRegions.push({
      key: `payload:${snapshot.slot}`,
      rect,
      query: { kind: 'block' },
      loupe: this.buildPayloadLoupe(snapshot),
    });
  }

  private drawTier03PtcAndForkTree(
    ctx: CanvasRenderingContext2D,
    snapshot: GlamsterdamSnapshot,
    boilFrame: BoilFrame,
  ): void {
    const tier = this.layout.tiers[2];
    const isMobile = this.layout.isMobile;
    const active = snapshot.quarter === 'Q4_PTC_VERDICT';
    ctx.save();
    ctx.globalAlpha = active ? 1 : 0.78;
    const bodyY = this.drawTierHeader(
      ctx,
      tier,
      '03 TIMELINESS COMMITTEE (512) & FORK CHOICE · 9s–12s',
      '512 inspectors check transactions and blob slices at 9s to pick FULL or EMPTY',
      active,
      this.theme.verdigris,
    );
    const pad = isMobile ? 6 : 10;
    const bodyH = Math.max(40, tier.y + tier.h - bodyY - 6);

    const ptcW = Math.floor((tier.w - pad * 3) * (isMobile ? 0.45 : 0.45));
    const ptcRect: Rect = { x: tier.x + pad, y: bodyY + 4, w: ptcW, h: bodyH - 2 };
    const treeX = ptcRect.x + ptcRect.w + pad;
    const treeRect: Rect = {
      x: treeX,
      y: bodyY + 4,
      w: Math.max(80, tier.x + tier.w - pad - treeX),
      h: bodyH - 2,
    };

    this.drawPtcDesk(ctx, ptcRect, snapshot, boilFrame);
    this.drawVirtualForkTree(ctx, treeRect, snapshot);
    ctx.restore();
  }

  private drawPtcDesk(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    snapshot: GlamsterdamSnapshot,
    boilFrame: BoilFrame,
  ): void {
    const isMobile = this.layout.isMobile;
    const ptc = snapshot.ptc;

    ctx.save();
    ctx.fillStyle = hexToRgba(this.theme.bgWarm, this.theme.isDark ? 0.55 : 0.72);
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.strokeStyle = hexToRgba(this.theme.inkSoft, 0.34);
    ctx.lineWidth = 1;
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

    const sealR = isMobile ? 12 : 16;
    const metersW = Math.max(54, rect.w - sealR * 2 - (isMobile ? 16 : 24));
    const meterX = rect.x + 6;
    const barH = isMobile ? 8 : 10;

    const presentVal = Math.round(ptc.payloadPresentVotes * ptc.progress);
    const daVal = Math.round(ptc.blobDataAvailableVotes * ptc.progress);
    const thresholdFrac = PAYLOAD_TIMELY_THRESHOLD / PTC_SIZE;

    const drawMeter = (
      y: number,
      label: string,
      votes: number,
      timely: boolean,
      untimely: boolean,
    ): void => {
      ctx.font = `700 ${isMobile ? 7.2 : 8.4}px ${MONO_FONT}`;
      ctx.fillStyle = this.theme.ink;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(label, meterX, y);

      ctx.textAlign = 'right';
      ctx.fillStyle = timely
        ? this.theme.verdigris
        : untimely
          ? this.theme.vermilion
          : this.theme.inkMuted;
      ctx.fillText(`${votes}/${PTC_SIZE}`, meterX + metersW, y);

      const by = y + (isMobile ? 10 : 12);
      ctx.fillStyle = hexToRgba(this.theme.inkMuted, 0.16);
      ctx.fillRect(meterX, by, metersW, barH);
      const fillColor = timely
        ? this.theme.verdigris
        : untimely
          ? this.theme.vermilion
          : this.theme.ochre;
      drawDitherRect(
        ctx,
        meterX,
        by,
        metersW * clamp(votes / PTC_SIZE, 0, 1),
        barH,
        fillColor,
        0.85,
      );
      ctx.strokeStyle = hexToRgba(this.theme.inkSoft, 0.45);
      ctx.lineWidth = 0.85;
      ctx.strokeRect(meterX, by, metersW, barH);

      const threshX = meterX + metersW * thresholdFrac;
      ctx.strokeStyle = this.theme.ink;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(threshX, by - 1.5);
      ctx.lineTo(threshX, by + barH + 1.5);
      ctx.stroke();
    };

    const m1Y = rect.y + 4;
    const m2Y = m1Y + (isMobile ? 21 : rect.h < 115 ? 23 : 26);
    drawMeter(m1Y, 'TX PRESENT', presentVal, ptc.payloadTimely, ptc.payloadUntimely);
    drawMeter(m2Y, 'BLOB DATA', daVal, ptc.daTimely, ptc.daUntimely);

    const sealX = rect.x + rect.w - sealR - 7;
    const sealY = rect.y + sealR + 8;
    const sealColor =
      ptc.verdict === 'FULL'
        ? this.theme.verdigris
        : ptc.verdict === 'EMPTY'
          ? this.theme.vermilion
          : ptc.verdict === 'SKIPPED'
            ? this.theme.taupe
            : this.theme.ochre;
    const sealLabel =
      ptc.verdict === 'FULL'
        ? 'FULL ✓'
        : ptc.verdict === 'EMPTY'
          ? 'EMPTY ✕'
          : ptc.verdict === 'SKIPPED'
            ? 'SKIP'
            : '>256';
    drawWaxSeal(ctx, sealX, sealY, sealR, sealLabel, sealColor, this.theme, this.verdictFlashTimer);

    const critterCount = isMobile ? 2 : 3;
    const critterAreaTop = m2Y + (isMobile ? 10 : 12) + barH + (isMobile ? 4 : 6);
    const critterAvailH = rect.y + rect.h - critterAreaTop - 2;
    if (rect.h >= 78 && critterAvailH >= 34) {
      const critterScale = clamp(critterAvailH / 56, 0.34, 0.58);
      const critterBaseY = rect.y + rect.h - 4;
      const ptcSign: PtcSignState =
        ptc.verdict === 'FULL' ? 'full' : ptc.verdict === 'EMPTY' ? 'empty' : 'none';

      for (let i = 0; i < critterCount; i += 1) {
        const cx = rect.x + 22 + i * ((rect.w - 44) / Math.max(1, critterCount - 1));
        drawCritter(
          ctx,
          {
            x: cx,
            y: critterBaseY,
            role: 'ptc',
            facing: 1,
            scale: critterScale,
            accentColor:
              ptc.verdict === 'EMPTY' ? this.theme.vermilion : this.theme.verdigris,
            mood:
              ptc.verdict === 'FULL'
                ? 'celebrate'
                : ptc.verdict === 'EMPTY'
                  ? 'worried'
                  : 'alert',
            nodPhase: ptc.active ? Math.sin(this.elapsedSeconds * 5 + i) * 0.6 : 0,
            flapPhase: this.elapsedSeconds * 3 + i,
            ptcSign,
            lod: 'compact',
            boilFrame,
            seed: 910 + i * 23,
          },
          this.theme,
        );
      }
    }

    ctx.restore();

    this.hitRegions.push({
      key: `ptc:${snapshot.slot}`,
      rect,
      query: { kind: 'ptc' },
      loupe: this.buildPtcLoupe(snapshot),
    });
  }

  private drawVirtualForkTree(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    snapshot: GlamsterdamSnapshot,
  ): void {
    const isMobile = this.layout.isMobile;
    ctx.save();
    ctx.fillStyle = hexToRgba(this.theme.bgWarm, this.theme.isDark ? 0.55 : 0.72);
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.strokeStyle = hexToRgba(this.theme.inkSoft, 0.34);
    ctx.lineWidth = 1;
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

    let ruleTagW = 0;
    if (!isMobile) {
      const ruleText = snapshot.ptc.shouldBuildOnFull
        ? 'Next block: FULL'
        : 'Next block: EMPTY';
      const ruleTag = drawStenciledTag(ctx, rect.x + rect.w - 5, rect.y + 10, ruleText, this.theme, {
        align: 'right',
        fontSize: 7.5,
        paddingX: 4.5,
        paddingY: 1.5,
        bgColor: hexToRgba(
          snapshot.ptc.shouldBuildOnFull ? this.theme.verdigris : this.theme.vermilion,
          this.theme.isDark ? 0.28 : 0.2,
        ),
        borderColor: snapshot.ptc.shouldBuildOnFull ? this.theme.verdigris : this.theme.vermilion,
      });
      ruleTagW = ruleTag.width + 6;
    }

    ctx.font = `700 ${isMobile ? 7.5 : 8.6}px ${MONO_FONT}`;
    ctx.fillStyle = this.theme.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const treeTitleAvailW = Math.max(24, rect.w - 14 - ruleTagW);
    ctx.fillText(truncateText(ctx, '3-State Fork Choice', treeTitleAvailW), rect.x + 6, rect.y + 4);

    const bySlot = new Map<number, ForkChoiceVirtualNode[]>();
    for (const node of snapshot.forkTree) {
      const list = bySlot.get(node.slot);
      if (list === undefined) {
        bySlot.set(node.slot, [node]);
      } else {
        list.push(node);
      }
    }

    const maxSlots = isMobile || rect.w < 240 ? 2 : 3;
    const slots = [...bySlot.keys()].sort((a, b) => a - b).slice(-maxSlots);
    if (slots.length === 0) {
      ctx.restore();
      return;
    }

    const treeTop = rect.y + (isMobile ? 18 : 24);
    const treeH = Math.max(30, rect.y + rect.h - treeTop - 6);
    const colW = (rect.w - 12) / slots.length;

    const pillH = clamp(Math.floor(treeH * 0.3), 15, 22);
    const nodeCenters = new Map<string, Rect>();

    for (let sIdx = 0; sIdx < slots.length; sIdx += 1) {
      const slot = slots[sIdx]!;
      const group = bySlot.get(slot) ?? [];
      const colX = rect.x + 6 + sIdx * colW;
      const pending = group.find((n) => n.status === 'PENDING');
      const full = group.find((n) => n.status === 'FULL');
      const empty = group.find((n) => n.status === 'EMPTY');

      const pillW = Math.max(24, Math.min((colW - 12) * 0.46, 62));
      const leftX = colX + 2;
      const rightX = colX + colW - pillW - 4;
      const midY = treeTop + treeH * 0.5 - pillH * 0.5;
      const topChildY = treeTop + Math.max(2, treeH * 0.2 - pillH * 0.5);
      const botChildY = treeTop + Math.min(treeH - pillH - 2, treeH * 0.8 - pillH * 0.5);

      if (pending !== undefined) {
        nodeCenters.set(pending.nodeId, { x: leftX, y: midY, w: pillW, h: pillH });
      }
      if (full !== undefined) {
        nodeCenters.set(full.nodeId, { x: rightX, y: topChildY, w: pillW, h: pillH });
      }
      if (empty !== undefined) {
        nodeCenters.set(empty.nodeId, { x: rightX, y: botChildY, w: pillW, h: pillH });
      }
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const node of snapshot.forkTree) {
      const childRect = nodeCenters.get(node.nodeId);
      if (childRect === undefined || node.parentNodeId === null) {
        continue;
      }
      const parentRect = nodeCenters.get(node.parentNodeId);
      if (parentRect === undefined) {
        continue;
      }

      const x0 = parentRect.x + parentRect.w;
      const y0 = parentRect.y + parentRect.h * 0.5;
      const x1 = childRect.x;
      const y1 = childRect.y + childRect.h * 0.5;
      const midX = (x0 + x1) * 0.5;

      ctx.strokeStyle = node.isOrphaned
        ? hexToRgba(this.theme.vermilion, 0.45)
        : node.isHead
          ? this.theme.verdigris
          : hexToRgba(this.theme.inkSoft, 0.55);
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
    ctx.setLineDash([]);

    for (const [nodeId, nRect] of nodeCenters) {
      const node = snapshot.forkTree.find((item) => item.nodeId === nodeId);
      if (node === undefined) {
        continue;
      }
      const isHead = node.nodeId === snapshot.headNodeId || node.isHead;
      const statusColor =
        node.status === 'FULL'
          ? this.theme.verdigris
          : node.status === 'EMPTY'
            ? this.theme.vermilion
            : this.theme.ochre;

      ctx.save();
      if (node.isOrphaned) {
        ctx.globalAlpha = 0.52;
      }

      ctx.fillStyle = isHead
        ? hexToRgba(statusColor, this.theme.isDark ? 0.36 : 0.28)
        : hexToRgba(this.theme.surface, 0.94);
      ctx.strokeStyle = isHead ? statusColor : hexToRgba(statusColor, 0.85);
      ctx.lineWidth = isHead ? 2 : 1.15;

      ctx.beginPath();
      ctx.roundRect(nRect.x, nRect.y, nRect.w, nRect.h, 3);
      ctx.fill();
      ctx.stroke();

      const shortTag =
        node.status === 'PENDING'
          ? `S${node.slot} P`
          : node.status === 'FULL'
            ? 'FULL'
            : 'EMPT';
      ctx.font = `700 ${isMobile ? 7 : 8}px ${MONO_FONT}`;
      ctx.fillStyle = this.theme.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        truncateText(ctx, isHead ? `★${shortTag}` : shortTag, nRect.w - 4),
        nRect.x + nRect.w * 0.5,
        nRect.y + nRect.h * 0.5 + 0.5,
      );

      if (node.isOrphaned) {
        ctx.strokeStyle = this.theme.vermilion;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(nRect.x + 2, nRect.y + nRect.h - 2);
        ctx.lineTo(nRect.x + nRect.w - 2, nRect.y + 2);
        ctx.stroke();
      }
      ctx.restore();

      this.hitRegions.push({
        key: `fork:${node.nodeId}`,
        rect: nRect,
        query: { kind: 'fork-node', nodeId: node.nodeId },
        loupe: this.buildForkNodeLoupe(node),
      });
    }

    ctx.restore();
  }

  private drawTier04RibbonAndFfg(
    ctx: CanvasRenderingContext2D,
    snapshot: GlamsterdamSnapshot,
    boilFrame: BoilFrame,
  ): void {
    const tier = this.layout.tiers[3];
    const isMobile = this.layout.isMobile;
    const active = snapshot.ffg.finalizedEpoch > 0 && snapshot.slotInEpoch === 31;
    ctx.save();
    ctx.globalAlpha = active ? 1 : 0.78;
    const bodyY = this.drawTierHeader(
      ctx,
      tier,
      '04 FINALIZED CHAIN & CHECKPOINTS',
      'Chain adds FULL or EMPTY blocks. Two justified epochs lock in finality.',
      active,
      this.theme.plum,
    );
    const pad = isMobile ? 6 : 10;
    const bodyH = Math.max(36, tier.y + tier.h - bodyY - 5);
    const gap = isMobile ? 4 : bodyH < 104 ? 5 : 7;
    const ribbonH = Math.floor((bodyH - gap) * 0.54);
    const ffgH = Math.max(20, bodyH - gap - ribbonH);

    const ribbonRect: Rect = {
      x: tier.x + pad,
      y: bodyY + 3,
      w: tier.w - pad * 2,
      h: ribbonH,
    };
    const ffgRect: Rect = {
      x: tier.x + pad,
      y: ribbonRect.y + ribbonRect.h + gap,
      w: tier.w - pad * 2,
      h: ffgH,
    };

    this.drawChainRibbon(ctx, ribbonRect, snapshot, boilFrame);
    this.drawCasperFfgBar(ctx, ffgRect, snapshot);
    ctx.restore();
  }

  private drawChainRibbon(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    snapshot: GlamsterdamSnapshot,
    boilFrame: BoilFrame,
  ): void {
    const isMobile = this.layout.isMobile;
    const entries = snapshot.chainRibbon.slice(isMobile ? -5 : -6);
    const haulerSpace = isMobile ? 28 : 54;
    const trackX = rect.x + haulerSpace;
    const trackW = Math.max(80, rect.w - haulerSpace - (isMobile ? 2 : 6));
    const cardGap = isMobile ? 4 : 6;
    const cardW = (trackW - cardGap * Math.max(0, entries.length - 1)) / Math.max(1, entries.length);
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
          facing: 1,
          scale: haulerScale,
          accentColor: i === 0 ? this.theme.cobalt : this.theme.plum,
          mood: 'determined',
          lean: 0.16 + heave,
          walkPhase: this.elapsedSeconds * 3.8 + i * 1.4,
          lod: 'compact',
          boilFrame,
          seed: 960 + i * 19,
        },
        this.theme,
      );
    }

    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i]!;
      const cx = trackX + i * (cardW + cardGap);
      const cRect: Rect = { x: cx, y: cardY, w: cardW, h: cardH };
      const outcomeColor = getOutcomeColor(this.theme, entry.badge);

      ctx.save();
      if (entry.badge === 'REORGED') {
        ctx.translate(cx + cardW * 0.5, cardY + cardH * 0.5);
        ctx.rotate(-0.08);
        ctx.translate(-(cx + cardW * 0.5), -(cardY + cardH * 0.5));
        ctx.globalAlpha = 0.62;
      }

      if (entry.badge === 'FULL') {
        ctx.fillStyle = hexToRgba(outcomeColor, this.theme.isDark ? 0.36 : 0.25);
        ctx.fillRect(cx, cardY, cardW, cardH);
        ctx.strokeStyle = outcomeColor;
        ctx.lineWidth = entry.isCurrent ? 2 : 1.3;
        ctx.strokeRect(cx, cardY, cardW, cardH);

        ctx.beginPath();
        ctx.arc(cx + cardW - 7, cardY + 7, 3, 0, Math.PI * 2);
        ctx.fillStyle = this.theme.cobalt;
        ctx.fill();
      } else if (entry.badge === 'EMPTY') {
        const halfH = Math.floor(cardH * 0.5);
        ctx.fillStyle = hexToRgba(this.theme.ochre, this.theme.isDark ? 0.34 : 0.28);
        ctx.fillRect(cx, cardY, cardW, halfH);
        ctx.strokeStyle = outcomeColor;
        ctx.lineWidth = entry.isCurrent ? 2 : 1.3;
        ctx.strokeRect(cx, cardY, cardW, halfH);

        ctx.setLineDash([3, 2]);
        ctx.strokeRect(cx, cardY + halfH, cardW, cardH - halfH);
        ctx.setLineDash([]);
      } else if (entry.badge === 'MISSED') {
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = outcomeColor;
        ctx.lineWidth = 1.4;
        ctx.strokeRect(cx, cardY, cardW, cardH);
        ctx.setLineDash([]);
      } else {
        ctx.fillStyle = hexToRgba(outcomeColor, this.theme.isDark ? 0.24 : 0.18);
        ctx.fillRect(cx, cardY, cardW, cardH);
        ctx.strokeStyle = outcomeColor;
        ctx.lineWidth = entry.isCurrent ? 2 : 1.3;
        ctx.strokeRect(cx, cardY, cardW, cardH);
      }

      if (entry.badge === 'REORGED') {
        ctx.strokeStyle = this.theme.vermilion;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(cx + 3, cardY + cardH - 3);
        ctx.lineTo(cx + cardW - 3, cardY + 3);
        ctx.stroke();
      }

      ctx.font = `700 ${isMobile ? 7.5 : 8.5}px ${MONO_FONT}`;
      ctx.fillStyle = this.theme.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(`S${entry.slot}`, cx + cardW * 0.5, cardY + 3);

      ctx.font = `700 ${isMobile ? 7 : 7.8}px ${MONO_FONT}`;
      ctx.fillStyle = this.theme.isDark ? outcomeColor : this.theme.inkSoft;
      ctx.textBaseline = 'bottom';
      ctx.fillText(
        truncateText(ctx, entry.badge, cardW - 4),
        cx + cardW * 0.5,
        cardY + cardH - 2,
      );
      ctx.restore();

      const matchingNode =
        snapshot.forkTree.find((n) => n.slot === entry.slot && n.status === entry.badge) ??
        snapshot.forkTree.find((n) => n.slot === entry.slot && n.status === 'PENDING');
      const query: EntityQuery =
        matchingNode !== undefined
          ? { kind: 'fork-node', nodeId: matchingNode.nodeId }
          : { kind: 'block' };

      this.hitRegions.push({
        key: `ribbon:${entry.slot}`,
        rect: cRect,
        query,
        loupe: {
          key: `ribbon:${entry.slot}:${entry.badge}`,
          eyebrow: 'CHAIN RIBBON SLOT',
          title: `Slot ${entry.slot}`,
          badge: entry.badge,
          badgeTone: badgeToneForOutcome(entry.badge),
          lines: [
            { label: 'Epoch', value: String(entry.epoch) },
            { label: 'Builder', value: entry.builderName ?? 'None' },
            { label: 'Committed Bid', value: `${entry.bidValueEth.toFixed(3)} ETH` },
          ],
          hint: 'Click to open protocol boarding pass',
        },
      });
    }
  }

  private drawCasperFfgBar(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    snapshot: GlamsterdamSnapshot,
  ): void {
    const isMobile = this.layout.isMobile;
    const epochs = snapshot.epochs.slice(-4);
    if (epochs.length === 0) {
      return;
    }

    const gap = isMobile ? 4 : 6;
    const boxW = (rect.w - gap * (epochs.length - 1)) / epochs.length;

    for (let i = 0; i < epochs.length; i += 1) {
      const ep = epochs[i]!;
      const ex = rect.x + i * (boxW + gap);
      const eRect: Rect = { x: ex, y: rect.y, w: boxW, h: rect.h };
      const isFinalized = ep.justificationState === 'FINALIZED';
      const isJustified = ep.justificationState === 'JUSTIFIED';
      const stateColor = isFinalized
        ? this.theme.plum
        : isJustified
          ? this.theme.ochre
          : this.theme.inkMuted;

      ctx.save();
      ctx.fillStyle = hexToRgba(
        isFinalized ? this.theme.plum : isJustified ? this.theme.ochre : this.theme.bgWarm,
        this.theme.isDark ? 0.24 : 0.16,
      );
      ctx.fillRect(ex, rect.y, boxW, rect.h);
      ctx.strokeStyle = stateColor;
      ctx.lineWidth = isFinalized ? 1.7 : 1.1;
      ctx.strokeRect(ex, rect.y, boxW, rect.h);

      ctx.font = `700 ${isMobile ? 7.5 : 8.6}px ${MONO_FONT}`;
      ctx.fillStyle = this.theme.ink;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(`EP ${ep.epoch}`, ex + 5, rect.y + 3);

      const pipSize = isMobile ? 3.5 : 4.5;
      const pipGap = 2.5;
      const pipY = rect.y + rect.h - pipSize - 4;
      for (let b = 0; b < 4; b += 1) {
        const bit = ep.justificationBits[b] ?? false;
        const px = ex + 5 + b * (pipSize + pipGap);
        ctx.fillStyle = bit ? this.theme.verdigris : hexToRgba(this.theme.inkMuted, 0.28);
        ctx.fillRect(px, pipY, pipSize, pipSize);
      }

      if (!isMobile && boxW >= 104) {
        ctx.font = `600 7.4px ${MONO_FONT}`;
        ctx.fillStyle = this.theme.inkMuted;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        const payLabel =
          ep.settledPayments.length > 0
            ? `${ep.settledPayments.length} pay`
            : `${ep.settledTotalEth.toFixed(1)}E`;
        ctx.fillText(
          truncateText(ctx, payLabel, Math.max(20, boxW - 68)),
          ex + 35,
          rect.y + rect.h - 3,
        );
      }

      if (isFinalized) {
        drawWaxSeal(
          ctx,
          ex + boxW - (isMobile ? 10 : 13),
          rect.y + rect.h * 0.5,
          isMobile ? 8.5 : 11,
          'FIN',
          this.theme.plum,
          this.theme,
          0,
        );
      } else if (isJustified) {
        drawStenciledTag(
          ctx,
          ex + boxW - 4,
          rect.y + rect.h * 0.5,
          isMobile ? 'JUS' : 'JUST',
          this.theme,
          {
            align: 'right',
            fontSize: isMobile ? 7 : 7.8,
            paddingX: 4,
            paddingY: 1.5,
            bgColor: hexToRgba(this.theme.ochre, this.theme.isDark ? 0.34 : 0.36),
            borderColor: this.theme.ochre,
          },
        );
      }

      ctx.restore();

      this.hitRegions.push({
        key: `epoch:${ep.epoch}`,
        rect: eRect,
        query: { kind: 'epoch', epoch: ep.epoch },
        loupe: this.buildEpochLoupe(ep),
      });
    }
  }

  private drawFlyingChoreography(
    ctx: CanvasRenderingContext2D,
    snapshot: GlamsterdamSnapshot,
  ): void {
    const tMs = snapshot.slotTimeMs;

    if (tMs >= 0 && tMs <= 1800) {
      for (let i = 0; i < snapshot.builders.length; i += 1) {
        const builder = snapshot.builders[i]!;
        if (builder.activeBidValueEth === null) {
          continue;
        }
        const origin = this.builderAnchors.get(builder.id);
        if (origin === undefined) {
          continue;
        }
        const delayMs = i * 180;
        const localT = clamp((tMs - delayMs) / 1150, 0, 1);
        if (localT <= 0.01 || localT >= 0.99) {
          continue;
        }
        const eased = easeOutCubic(localT);
        const ctrl: Point = {
          x: (origin.x + this.tier1Target.x) * 0.5,
          y: Math.min(origin.y, this.tier1Target.y) - 52 - i * 10,
        };
        const pt = quadBezierPoint(origin, ctrl, this.tier1Target, eased);
        const color = getBuilderColor(this.theme, builder.colorKey);
        const angle = (eased - 0.5) * 0.45;
        drawEnvelope(
          ctx,
          pt.x,
          pt.y,
          angle,
          color,
          this.theme,
          builder.isWinner ? `${builder.activeBidValueEth.toFixed(2)}E` : undefined,
        );
      }
    }

    if (
      snapshot.attestation.active &&
      tMs >= ATTESTATION_DUE_MS &&
      tMs <= ATTESTATION_DUE_MS + 1400
    ) {
      const slipCount = this.layout.isMobile ? 3 : 5;
      const slipColor =
        snapshot.attestation.dataIndex === 0 ? this.theme.cobalt : this.theme.verdigris;
      for (let i = 0; i < slipCount; i += 1) {
        const localT = clamp((tMs - ATTESTATION_DUE_MS - i * 110) / 850, 0, 1);
        if (localT <= 0.02 || localT >= 0.98) {
          continue;
        }
        const eased = easeOutCubic(localT);
        const start: Point = {
          x: this.attesterOrigin.x - i * 14,
          y: this.attesterOrigin.y + (i % 2) * 10,
        };
        const ctrl: Point = {
          x: (start.x + this.tier2AttestTarget.x) * 0.5,
          y: Math.min(start.y, this.tier2AttestTarget.y) - 36,
        };
        const pt = quadBezierPoint(start, ctrl, this.tier2AttestTarget, eased);
        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.rotate((eased - 0.5) * 0.35);
        ctx.fillStyle = slipColor;
        ctx.strokeStyle = this.theme.ink;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(-6, -7.5, 12, 15, 2);
        ctx.fill();
        ctx.stroke();
        ctx.font = `700 8.5px ${MONO_FONT}`;
        ctx.fillStyle = contrastInkFor(slipColor, this.theme);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(snapshot.attestation.dataIndex), 0, 0.5);
        ctx.restore();
      }
    }

    const pay = snapshot.payload;
    if (
      pay.revealedInSlot &&
      !pay.arrived &&
      pay.deliveryProgress > 0.02 &&
      pay.deliveryProgress < 0.99
    ) {
      const origin = this.builderAnchors.get(pay.builderId);
      if (origin !== undefined) {
        const eased = easeOutCubic(pay.deliveryProgress);
        const ctrl: Point = {
          x: (origin.x + this.tier2PayloadTarget.x) * 0.5,
          y: Math.min(origin.y, this.tier2PayloadTarget.y) - 72,
        };
        const pt = quadBezierPoint(origin, ctrl, this.tier2PayloadTarget, eased);
        const winBuilder = snapshot.builders.find((b) => b.id === pay.builderId);
        const parcelColor = winBuilder
          ? getBuilderColor(this.theme, winBuilder.colorKey)
          : this.theme.tangerine;
        const daRatio = pay.columnsAvailable / Math.max(1, pay.totalColumns);
        const gems = Math.max(1, Math.round(daRatio * 6));
        drawPayloadParcel(
          ctx,
          pt.x,
          pt.y,
          parcelColor,
          gems,
          this.theme,
          this.layout.isMobile ? 0.72 : 0.95,
        );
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
    ctx.strokeStyle = this.theme.cobalt;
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
      this.callbacks.onSelect(hit.query);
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
      if (this.lastSnapshot !== null) {
        this.setKeeperSpeech('ON MY WAY!', this.theme.ochre, 1.5);
      }
    }
  }

  private registerBuilderHit(
    builder: BuilderSnapshot,
    rect: Rect,
    snapshot: GlamsterdamSnapshot,
  ): void {
    this.hitRegions.push({
      key: `builder:${builder.id}`,
      rect,
      query: { kind: 'builder', builderId: builder.id },
      loupe: {
        key: `builder:${builder.id}:${snapshot.slot}:${builder.isWinner}:${builder.pendingPaymentEth.toFixed(3)}`,
        eyebrow: 'ENSHRINED BUILDER BEAR',
        title: builder.label,
        badge: builder.isWinner ? 'WINNER' : builder.isSelfBuild ? 'SELF-BUILD' : 'BIDDER',
        badgeTone: builder.isWinner ? 'positive' : 'neutral',
        lines: [
          {
            label: 'Active Bid',
            value:
              builder.activeBidValueEth !== null
                ? `${builder.activeBidValueEth.toFixed(3)} ETH`
                : 'No bid',
          },
          { label: 'Balance', value: `${builder.balanceEth.toFixed(3)} ETH` },
          { label: 'Pending Escrow', value: `${builder.pendingPaymentEth.toFixed(3)} ETH` },
        ],
        hint: 'Click to inspect builder escrow & Lighthouse refs',
      },
    });
  }

  private buildBlockLoupe(snapshot: GlamsterdamSnapshot): LoupePayload {
    const blk = snapshot.block;
    const badge = !blk.proposedInSlot
      ? 'MISSED'
      : blk.isReorgBlock
        ? 'REORG'
        : snapshot.ptc.verdict;
    return {
      key: `block:${blk.slot}:${badge}:${blk.proposerBoostApplied}`,
      eyebrow: 'BEACON BLOCK · GLOAS',
      title: `Slot ${blk.slot}`,
      badge,
      badgeTone: !blk.proposedInSlot
        ? 'warning'
        : badge === 'FULL'
          ? 'positive'
          : badge === 'EMPTY'
            ? 'danger'
            : 'accent',
      lines: [
        {
          label: 'Proposer Boost',
          value: blk.proposerBoostApplied ? `+${blk.proposerBoostPct}%` : 'Inactive',
        },
        {
          label: 'Winning Bid',
          value: `${snapshot.winningBid.valueEth.toFixed(3)} ETH (${snapshot.winningBid.builderName})`,
        },
        {
          label: 'Arrival',
          value: blk.arrivedMs === null ? 'Not proposed' : `${blk.arrivedMs}ms`,
        },
      ],
      hint: 'Click to inspect this beacon block',
    };
  }

  private buildProposerLoupe(snapshot: GlamsterdamSnapshot): LoupePayload {
    const blk = snapshot.block;
    return {
      key: `proposer:${blk.slot}:${blk.proposerBoostApplied}`,
      eyebrow: 'SLOT PROPOSER',
      title: `Validator #${blk.proposerIndex}`,
      badge: blk.proposerBoostApplied ? '+40% BOOST' : 'NO BOOST',
      badgeTone: blk.proposerBoostApplied ? 'positive' : 'warning',
      lines: [
        { label: 'Slot', value: String(blk.slot) },
        { label: 'Chosen Builder', value: snapshot.winningBid.builderName },
        {
          label: 'Parent Status',
          value: blk.parentPayloadStatus,
        },
      ],
      hint: 'Click to inspect proposer boost and reorg rules',
    };
  }

  private buildAttestersLoupe(snapshot: GlamsterdamSnapshot): LoupePayload {
    const att = snapshot.attestation;
    return {
      key: `attesters:${snapshot.slot}:${att.dataIndex}:${att.builderPaymentQuorumReached}:${att.participationPct.toFixed(1)}`,
      eyebrow: 'VALIDATOR COMMITTEE',
      title: `Validators · Slot ${snapshot.slot}`,
      badge: att.isSameSlot ? 'Header vote' : `Fallback: ${att.targetStatus}`,
      badgeTone: att.isSameSlot ? 'accent' : 'warning',
      lines: [
        { label: 'Participation', value: `${att.participationPct.toFixed(1)}%` },
        {
          label: '60% Payment Lock',
          value: att.builderPaymentQuorumReached ? 'Locked (60%+)' : 'Pending',
        },
        { label: 'Vote Target', value: `Slot ${att.targetSlot} (${att.targetStatus})` },
      ],
      hint: 'Click to inspect validator votes and payment lock',
    };
  }

  private buildPayloadLoupe(snapshot: GlamsterdamSnapshot): LoupePayload {
    const pay = snapshot.payload;
    const fullDa = pay.columnsAvailable >= NUMBER_OF_COLUMNS;
    return {
      key: `payload:${snapshot.slot}:${pay.arrived}:${pay.columnsAvailable}`,
      eyebrow: 'TRANSACTION REVEAL & BLOBS',
      title: `Blob Slices · Slot ${snapshot.slot}`,
      badge: pay.arrived ? (fullDa ? '128/128 SLICES' : 'MISSING SLICES') : 'WAITING',
      badgeTone: pay.arrived ? (fullDa ? 'positive' : 'danger') : 'warning',
      lines: [
        { label: 'Blob Slices', value: `${pay.columnsAvailable} / ${pay.totalColumns}` },
        { label: 'Access List', value: `${pay.blockAccessListEntries} entries` },
        { label: 'State Update', value: 'Deferred to next block' },
      ],
      hint: 'Click to inspect transaction reveal and blob data',
    };
  }

  private buildPtcLoupe(snapshot: GlamsterdamSnapshot): LoupePayload {
    const ptc = snapshot.ptc;
    return {
      key: `ptc:${snapshot.slot}:${ptc.verdict}:${ptc.payloadPresentVotes}`,
      eyebrow: 'TIMELINESS COMMITTEE (512)',
      title: `512 Inspectors · Slot ${snapshot.slot}`,
      badge: ptc.verdict,
      badgeTone:
        ptc.verdict === 'FULL'
          ? 'positive'
          : ptc.verdict === 'EMPTY'
            ? 'danger'
            : 'accent',
      lines: [
        { label: 'Transactions on time', value: `${ptc.payloadPresentVotes} / ${ptc.size} (>256)` },
        { label: 'Blob data on time', value: `${ptc.blobDataAvailableVotes} / ${ptc.size} (>256)` },
        {
          label: 'Next block',
          value: ptc.shouldBuildOnFull ? 'FULL' : 'EMPTY',
        },
      ],
      hint: 'Click to inspect timeliness rules',
    };
  }

  private buildForkNodeLoupe(node: ForkChoiceVirtualNode): LoupePayload {
    return {
      key: `fork:${node.nodeId}:${node.isHead}:${node.isOrphaned}`,
      eyebrow: '3-STATE FORK CHOICE',
      title: `Slot ${node.slot} · ${node.status}`,
      badge: node.isHead ? 'HEAD' : node.isOrphaned ? 'ORPHANED' : node.status,
      badgeTone: node.isHead ? 'positive' : node.isOrphaned ? 'danger' : 'accent',
      lines: [
        { label: 'Effective Weight', value: `${node.effectiveWeightPct.toFixed(1)}%` },
        { label: 'Tiebreaker', value: String(node.tiebreakerScore) },
        { label: 'Root', value: `${node.root.slice(0, 12)}…` },
      ],
      hint: 'Click to inspect 3-state fork choice',
    };
  }

  private buildEpochLoupe(ep: EpochLedgerEntry): LoupePayload {
    return {
      key: `epoch:${ep.epoch}:${ep.justificationState}`,
      eyebrow: 'EPOCH CHECKPOINT',
      title: `Epoch ${ep.epoch}`,
      badge: ep.justificationState,
      badgeTone:
        ep.justificationState === 'FINALIZED'
          ? 'positive'
          : ep.justificationState === 'JUSTIFIED'
            ? 'accent'
            : 'warning',
      lines: [
        { label: 'Slot Span', value: `${ep.startSlot} – ${ep.endSlot}` },
        { label: 'Target Weight', value: `${ep.targetWeightPct.toFixed(1)}%` },
        { label: 'Settled ETH', value: `${ep.settledTotalEth.toFixed(3)} ETH` },
      ],
      hint: 'Click to inspect checkpoints and builder payments',
    };
  }
}
