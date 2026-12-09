import type {
  ProducerColorKey,
  ProtocolFooterCell,
  ProtocolFrame,
  ProtocolGraphNode,
  ProtocolMeter,
  ProtocolProducer,
  ProtocolRibbonBlock,
} from '../../core/protocol.ts';
import { drawCritter, type CritterMood } from '../critters.ts';
import {
  MONO_FONT,
  drawInkPath,
  drawInkRoundedRect,
  drawStenciledTag,
  drawWaxSeal,
  hashSeed,
  type BoilFrame,
  type Point,
} from '../ink.ts';
import { contrastInkFor, hexToRgba, type ThemePalette } from '../themes.ts';
import {
  BaseArchetypeStage,
  SANS_FONT,
  clamp,
  drawCompactMeter,
  drawFlyingPulse,
  drawPanelCard,
  lerp,
  quadBezierPoint,
  readableToneColor,
  spotlightAlpha,
  toneColor,
  truncateText,
  type Rect,
  type SafeBounds,
  type StageCallbacks,
} from './shared.ts';

interface StageLayout {
  readonly wheelPanel: Rect;
  readonly keeperPanel: Rect;
  readonly archPanel: Rect;
  readonly telemetryPanel: Rect;
}

interface DerivedBscState {
  readonly voteCount: number;
  readonly quorumRequired: number;
  readonly cabinetTotal: number;
  readonly voteFraction: number;
  readonly quorumFraction: number;
  readonly quorumReached: boolean;
  readonly isInTurn: boolean;
  readonly isSlash: boolean;
  readonly isReorg: boolean;
  readonly depthCount: number;
  readonly turnLabel: string;
  readonly backoffLabel: string;
  readonly leaderIndex: number;
  readonly scheduledIndex: number;
  readonly orphanNode: ProtocolGraphNode | null;
}

interface BlockAnchor {
  readonly rect: Rect;
  readonly topCenter: Point;
  readonly bottomCenter: Point;
  readonly block: ProtocolRibbonBlock;
}

const CABINET_PIP_COUNT = 21;
const DEFAULT_QUORUM_COUNT = 14;
const CARDINAL_ANGLES: readonly number[] = [
  -Math.PI * 0.5,
  0,
  Math.PI * 0.5,
  Math.PI,
] as const;

function producerAccent(colorKey: ProducerColorKey, palette: ThemePalette): string {
  return palette.builderColors[colorKey];
}

function shortestAngleDelta(from: number, to: number): number {
  let diff = (to - from) % (Math.PI * 2);
  if (diff > Math.PI) {
    diff -= Math.PI * 2;
  } else if (diff < -Math.PI) {
    diff += Math.PI * 2;
  }
  return diff;
}

function normalizeMeter(meter: ProtocolMeter): ProtocolMeter {
  const isPercentScale =
    meter.fillPct > 1 || (meter.thresholdPct !== undefined && meter.thresholdPct > 1);
  if (!isPercentScale) {
    return meter;
  }
  const normalizedFill = clamp(meter.fillPct / 100, 0, 1);
  if (meter.thresholdPct !== undefined) {
    return {
      ...meter,
      fillPct: normalizedFill,
      thresholdPct: clamp(meter.thresholdPct / 100, 0, 1),
    };
  }
  return {
    ...meter,
    fillPct: normalizedFill,
  };
}

function parseVoteFraction(frame: ProtocolFrame): {
  readonly voteCount: number;
  readonly cabinetTotal: number;
  readonly quorumRequired: number;
} {
  const total = Math.max(1, frame.voters.count || CABINET_PIP_COUNT);
  const ratioMatch = /(\d+)\s*\/\s*(\d+)/.exec(frame.voters.badgeText);
  const rawFill = frame.tier2.topMeter.fillPct;
  const fillUnit = rawFill > 1 ? clamp(rawFill / 100, 0, 1) : clamp(rawFill, 0, 1);
  const voteCount =
    ratioMatch !== null && ratioMatch[1] !== undefined
      ? clamp(Number.parseInt(ratioMatch[1], 10), 0, total)
      : Math.round(fillUnit * total);

  const reqMatch = /(\d+)\s*req/i.exec(frame.voters.badgeText);
  const quorumRequired =
    reqMatch !== null && reqMatch[1] !== undefined
      ? clamp(Number.parseInt(reqMatch[1], 10), 1, total)
      : Math.min(total, DEFAULT_QUORUM_COUNT);

  return {
    voteCount,
    cabinetTotal: total,
    quorumRequired,
  };
}

function deriveBscState(frame: ProtocolFrame): DerivedBscState {
  const { voteCount, cabinetTotal, quorumRequired } = parseVoteFraction(frame);
  const sealUpper = frame.tier1.sealLabel.toUpperCase();
  const isInTurn =
    frame.scenarioId !== 'noturn-wiggle' &&
    !sealUpper.includes('DIFF=1') &&
    !sealUpper.includes('BACKUP') &&
    !sealUpper.includes('NO-TURN');
  const orphanNode =
    frame.tier3.graphNodes.find((node) => node.row > 0 || node.isOrphaned) ?? null;
  const isSlash =
    frame.scenarioId === 'epoch-slash' ||
    frame.tier3.sealLabel === 'SLASH' ||
    (orphanNode !== null && orphanNode.id.includes('slash'));
  const isReorg =
    !isSlash &&
    (frame.scenarioId === 'justified-beats-td' ||
      frame.tier3.sealLabel === 'REORG' ||
      (orphanNode !== null && orphanNode.id.includes('fork')));

  let leaderIndex = frame.producers.findIndex((producer) => producer.isLeader);
  if (leaderIndex < 0) {
    leaderIndex = 0;
  }

  let scheduledIndex = leaderIndex;
  if (!isInTurn) {
    const stalledIdx = frame.producers.findIndex(
      (producer) =>
        producer.isFaulty &&
        (producer.metricLeft.toUpperCase().includes('STALLED') ||
          producer.metricRight.toUpperCase().includes('MISSED')),
    );
    if (stalledIdx >= 0) {
      scheduledIndex = stalledIdx;
    }
  }

  const depthCount = clamp(frame.tier2.parcelBlobs || 1, 1, 3);
  const turnLabel =
    frame.tier1.chartRightLabel.length > 0 ? frame.tier1.chartRightLabel : frame.epochLabel;
  const backoffLabel = frame.tier1.timing.length > 0 ? frame.tier1.timing : '0ms';

  return {
    voteCount,
    quorumRequired,
    cabinetTotal,
    voteFraction: clamp(voteCount / cabinetTotal, 0, 1),
    quorumFraction: clamp(quorumRequired / cabinetTotal, 0, 1),
    quorumReached: voteCount >= quorumRequired,
    isInTurn,
    isSlash,
    isReorg,
    depthCount,
    turnLabel,
    backoffLabel,
    leaderIndex,
    scheduledIndex,
    orphanNode,
  };
}

function sampleQuadraticCurve(
  p0: Point,
  ctrl: Point,
  p2: Point,
  segments: number,
): readonly Point[] {
  const pts: Point[] = [];
  for (let i = 0; i <= segments; i += 1) {
    pts.push(quadBezierPoint(p0, ctrl, p2, i / segments));
  }
  return pts;
}

function resolveProducerMood(
  producer: ProtocolProducer,
  frame: ProtocolFrame,
  state: DerivedBscState,
): CritterMood {
  if (producer.isFaulty) {
    return state.isSlash ? 'alert' : 'worried';
  }
  if (producer.isLeader) {
    if (frame.activePhaseIndex >= 3) {
      return 'celebrate';
    }
    if (!state.isInTurn) {
      return 'determined';
    }
    return 'happy';
  }
  if (state.quorumReached && frame.activePhaseIndex >= 1) {
    return 'happy';
  }
  return 'idle';
}

export class WheelArchStage extends BaseArchetypeStage {
  private pointerAngle = CARDINAL_ANGLES[0] ?? -Math.PI * 0.5;
  private displayedVotes = 0;
  private pointerInitialized = false;

  public constructor(
    canvas: HTMLCanvasElement,
    initialTheme: ThemePalette,
    callbacks: StageCallbacks,
  ) {
    super(canvas, initialTheme, callbacks);
  }

  public override update(dtSeconds: number, frame: ProtocolFrame): void {
    super.update(dtSeconds, frame);
    const dt = clamp(dtSeconds, 0, 0.05);
    const state = deriveBscState(frame);
    const targetAngle =
      CARDINAL_ANGLES[state.leaderIndex % CARDINAL_ANGLES.length] ?? -Math.PI * 0.5;

    if (!this.pointerInitialized) {
      this.pointerAngle = targetAngle;
      this.displayedVotes = state.voteCount;
      this.pointerInitialized = true;
      return;
    }

    const delta = shortestAngleDelta(this.pointerAngle, targetAngle);
    this.pointerAngle += delta * Math.min(1, dt * 8.5);
    this.displayedVotes = lerp(this.displayedVotes, state.voteCount, Math.min(1, dt * 10));
  }

  protected override onChainChanged(_frame: ProtocolFrame): void {
    this.pointerInitialized = false;
  }

  protected override onResize(bounds: SafeBounds): void {
    const layout = this.computeLayout(bounds);
    this.keeperLane = layout.keeperPanel;
  }

  protected override drawContent(
    ctx: CanvasRenderingContext2D,
    bounds: SafeBounds,
    frame: ProtocolFrame,
    palette: ThemePalette,
    boilFrame: BoilFrame,
  ): void {
    const layout = this.computeLayout(bounds);
    const state = deriveBscState(frame);

    this.drawCabinetWheelPanel(
      ctx,
      layout.wheelPanel,
      frame,
      state,
      palette,
      boilFrame,
      bounds.isMobile,
    );
    this.drawArchChainPanel(
      ctx,
      layout.archPanel,
      frame,
      state,
      palette,
      boilFrame,
      bounds.isMobile,
    );
    this.drawTelemetryPanel(
      ctx,
      layout.telemetryPanel,
      frame,
      state,
      palette,
      bounds.isMobile,
    );
    this.drawKeeperMeadow(
      ctx,
      layout.keeperPanel,
      frame,
      palette,
      boilFrame,
      bounds.isMobile,
    );
    this.drawCrossColumnPackets(ctx, layout, frame, state, palette, bounds.isMobile);
  }

  private computeLayout(bounds: SafeBounds): StageLayout {
    if (bounds.isMobile) {
      const gap = 6;
      const netH = Math.max(240, bounds.usableH - gap * 3);
      const wheelH = Math.round(netH * 0.36);
      const archH = Math.round(netH * 0.28);
      const keeperH = Math.round(netH * 0.14);
      const telemetryH = Math.max(82, netH - wheelH - archH - keeperH);

      const y0 = bounds.usableY;
      const y1 = y0 + wheelH + gap;
      const y2 = y1 + archH + gap;
      const y3 = y2 + keeperH + gap;

      return {
        wheelPanel: { x: bounds.usableX, y: y0, w: bounds.usableW, h: wheelH },
        archPanel: { x: bounds.usableX, y: y1, w: bounds.usableW, h: archH },
        keeperPanel: { x: bounds.usableX, y: y2, w: bounds.usableW, h: keeperH },
        telemetryPanel: { x: bounds.usableX, y: y3, w: bounds.usableW, h: telemetryH },
      };
    }

    const colGap = 12;
    const rowGap = 10;
    const leftW = Math.round((bounds.usableW - colGap) * 0.44);
    const rightW = bounds.usableW - colGap - leftW;
    const rightX = bounds.usableX + leftW + colGap;

    const leftNetH = Math.max(240, bounds.usableH - rowGap);
    const wheelH = Math.round(leftNetH * 0.72);
    const keeperH = leftNetH - wheelH;

    const rightNetH = Math.max(240, bounds.usableH - rowGap);
    const archH = Math.round(rightNetH * 0.58);
    const telemetryH = rightNetH - archH;

    return {
      wheelPanel: {
        x: bounds.usableX,
        y: bounds.usableY,
        w: leftW,
        h: wheelH,
      },
      keeperPanel: {
        x: bounds.usableX,
        y: bounds.usableY + wheelH + rowGap,
        w: leftW,
        h: keeperH,
      },
      archPanel: {
        x: rightX,
        y: bounds.usableY,
        w: rightW,
        h: archH,
      },
      telemetryPanel: {
        x: rightX,
        y: bounds.usableY + archH + rowGap,
        w: rightW,
        h: telemetryH,
      },
    };
  }

  private drawCabinetWheelPanel(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    state: DerivedBscState,
    palette: ThemePalette,
    boilFrame: BoilFrame,
    isMobile: boolean,
  ): void {
    const wheelActive = frame.activePhaseIndex === 0 || frame.activePhaseIndex === 1;
    const accent = state.isInTurn ? palette.cobalt : palette.tangerine;

    ctx.save();
    ctx.globalAlpha = spotlightAlpha(wheelActive || frame.activePhaseIndex === 3);

    const bodyTop = drawPanelCard(
      ctx,
      rect,
      '21-Validator Turn Wheel',
      isMobile
        ? ''
        : state.isInTurn
          ? '450ms blocks · 16-block turns · 14/21 validator quorum'
          : `Backup turn · waited ${state.backoffLabel} · 14/21 validator quorum`,
      state.turnLabel,
      wheelActive,
      palette,
      accent,
      401,
    );

    const bodyRect: Rect = {
      x: rect.x + 8,
      y: bodyTop + 4,
      w: Math.max(40, rect.w - 16),
      h: Math.max(40, rect.y + rect.h - bodyTop - 10),
    };

    const bunnyScale = isMobile
      ? clamp(bodyRect.h / 560, 0.28, 0.36)
      : clamp(Math.min(bodyRect.w, bodyRect.h) / 680, 0.36, 0.5);
    const sideReserve = isMobile
      ? Math.max(54, 72 * bunnyScale + 24)
      : Math.max(78, 96 * bunnyScale + 34);
    const topReserve = Math.ceil(74 * bunnyScale + (isMobile ? 16 : 22));
    const bottomReserve = Math.ceil(86 * bunnyScale + (isMobile ? 14 : 20));

    const maxRFromH = (bodyRect.h - topReserve - bottomReserve) * 0.5;
    const maxRFromW = (bodyRect.w - sideReserve * 2) * 0.5;
    const wheelR = clamp(
      Math.min(maxRFromH, maxRFromW),
      isMobile ? 32 : 52,
      isMobile ? 56 : 114,
    );

    const cx = bodyRect.x + bodyRect.w * 0.5;
    const cy =
      bodyRect.y +
      topReserve +
      (bodyRect.h - topReserve - bottomReserve) * 0.5;

    this.drawWheelRingAndPips(ctx, cx, cy, wheelR, frame, state, palette, isMobile);
    this.drawTurnPointer(ctx, cx, cy, wheelR, frame, state, palette, isMobile);
    this.drawWheelHub(ctx, cx, cy, wheelR, frame, state, palette, isMobile);
    this.drawCardinalBunnies(
      ctx,
      bodyRect,
      cx,
      cy,
      wheelR,
      bunnyScale,
      frame,
      state,
      palette,
      boilFrame,
      isMobile,
    );

    const quorumPillText = state.quorumReached
      ? `${state.voteCount}/${state.cabinetTotal} QUORUM`
      : `${state.voteCount}/${state.cabinetTotal} VOTES (${state.quorumRequired} NEED)`;
    const quorumPillColor = state.isSlash
      ? palette.vermilion
      : state.quorumReached
        ? palette.verdigris
        : palette.gold;
    const pillX = rect.x + rect.w - 10;
    const pillY = bodyTop + (isMobile ? 12 : 15);
    const pillMetrics = drawStenciledTag(ctx, pillX, pillY, quorumPillText, palette, {
      align: 'right',
      fontSize: isMobile ? 7.4 : 8.5,
      paddingX: isMobile ? 5 : 7,
      paddingY: isMobile ? 2 : 3,
      bgColor: hexToRgba(quorumPillColor, palette.isDark ? 0.28 : 0.24),
      borderColor: quorumPillColor,
      dotColor: quorumPillColor,
    });

    this.registerHit(
      'bsc-wheel-voters-ring',
      {
        x: pillX - pillMetrics.width - 2,
        y: pillY - pillMetrics.height * 0.5 - 2,
        w: pillMetrics.width + 4,
        h: pillMetrics.height + 4,
      },
      frame.voters.inspect,
      state.quorumReached ? `${state.voteCount}/21 QUORUM` : `${state.voteCount}/21 VOTING`,
    );

    if (!isMobile) {
      const legendY = rect.y + rect.h - 13;
      const legendText = state.isInTurn
        ? '450ms blocks · 16-block turns · 21 of 45 active'
        : 'Backup waits 2s+ · lower priority (+1)';
      ctx.font = `600 8.2px ${MONO_FONT}`;
      ctx.fillStyle = palette.inkMuted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(truncateText(ctx, legendText, rect.w * 0.62), rect.x + 10, legendY);
    }

    ctx.restore();
  }

  private drawWheelRingAndPips(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    wheelR: number,
    frame: ProtocolFrame,
    state: DerivedBscState,
    palette: ThemePalette,
    isMobile: boolean,
  ): void {
    const trackThickness = clamp(wheelR * 0.24, isMobile ? 9 : 13, 22);
    const innerR = Math.max(18, wheelR - trackThickness);
    const pipOrbitR = (wheelR + innerR) * 0.5;
    const butterGold = palette.gold;

    ctx.save();
    const glowGrad = ctx.createRadialGradient(cx, cy, innerR * 0.6, cx, cy, wheelR + 12);
    glowGrad.addColorStop(
      0,
      hexToRgba(state.isInTurn ? butterGold : palette.tangerine, palette.isDark ? 0.16 : 0.22),
    );
    glowGrad.addColorStop(1, hexToRgba(butterGold, 0));
    ctx.fillStyle = glowGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, wheelR + 12, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, wheelR, 0, Math.PI * 2);
    ctx.arc(cx, cy, innerR, 0, Math.PI * 2, true);
    ctx.fillStyle = hexToRgba(butterGold, palette.isDark ? 0.16 : 0.26);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, wheelR, 0, Math.PI * 2);
    ctx.strokeStyle = hexToRgba(palette.cobalt, palette.isDark ? 0.55 : 0.5);
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
    ctx.strokeStyle = hexToRgba(palette.inkSoft, 0.32);
    ctx.lineWidth = 1.1;
    ctx.stroke();

    const startAngle = -Math.PI * 0.5;
    const quorumSpan = state.quorumFraction * Math.PI * 2;
    const voteSpan = clamp(this.displayedVotes / state.cabinetTotal, 0, 1) * Math.PI * 2;

    ctx.beginPath();
    ctx.arc(cx, cy, wheelR + 4, startAngle, startAngle + quorumSpan);
    ctx.strokeStyle = hexToRgba(palette.inkMuted, 0.35);
    ctx.lineWidth = isMobile ? 2 : 2.6;
    ctx.lineCap = 'round';
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    if (voteSpan > 0.02) {
      ctx.beginPath();
      ctx.arc(cx, cy, wheelR + 4, startAngle, startAngle + voteSpan);
      ctx.strokeStyle = state.quorumReached ? palette.verdigris : palette.ochre;
      ctx.lineWidth = isMobile ? 2.6 : 3.4;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    const qAngle = startAngle + quorumSpan;
    const qx0 = cx + Math.cos(qAngle) * (innerR - 1);
    const qy0 = cy + Math.sin(qAngle) * (innerR - 1);
    const qx1 = cx + Math.cos(qAngle) * (wheelR + 9);
    const qy1 = cy + Math.sin(qAngle) * (wheelR + 9);
    ctx.beginPath();
    ctx.moveTo(qx0, qy0);
    ctx.lineTo(qx1, qy1);
    ctx.strokeStyle = palette.ink;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    if (!isMobile && wheelR >= 68) {
      const tagX = cx + Math.cos(qAngle) * (wheelR + 22);
      const tagY = cy + Math.sin(qAngle) * (wheelR + 18);
      ctx.font = `700 7.5px ${MONO_FONT}`;
      ctx.fillStyle = palette.inkSoft;
      ctx.textAlign = Math.cos(qAngle) < 0 ? 'right' : 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('14/21', tagX, tagY);
    }

    const pipR = clamp(wheelR * 0.068, isMobile ? 2.5 : 3.4, 5.4);
    const litCount = Math.round(clamp(this.displayedVotes, 0, CABINET_PIP_COUNT));
    const activeTurnPip = Math.round(
      ((state.leaderIndex % 4) / 4) * CABINET_PIP_COUNT,
    );

    for (let i = 0; i < CABINET_PIP_COUNT; i += 1) {
      const a = startAngle + (i / CABINET_PIP_COUNT) * Math.PI * 2;
      const px = cx + Math.cos(a) * pipOrbitR;
      const py = cy + Math.sin(a) * pipOrbitR;
      const isLit = i < litCount;
      const isSlashedPip = state.isSlash && i === CABINET_PIP_COUNT - 1;
      const isActiveSlot = i === activeTurnPip;

      if (isActiveSlot) {
        const pulse = 0.72 + 0.28 * Math.sin(this.elapsedSeconds * 4.5);
        ctx.beginPath();
        ctx.arc(px, py, pipR + 2.8, 0, Math.PI * 2);
        ctx.fillStyle = hexToRgba(
          state.isInTurn ? palette.gold : palette.tangerine,
          0.35 * pulse,
        );
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(px, py, pipR, 0, Math.PI * 2);
      if (isSlashedPip) {
        ctx.fillStyle = palette.vermilion;
      } else if (isLit) {
        ctx.fillStyle = state.quorumReached
          ? i < state.quorumRequired
            ? palette.verdigris
            : palette.gold
          : palette.ochre;
      } else {
        ctx.fillStyle = hexToRgba(palette.surface, palette.isDark ? 0.55 : 0.85);
      }
      ctx.fill();

      ctx.lineWidth = isActiveSlot ? 1.4 : 0.95;
      ctx.strokeStyle = isSlashedPip
        ? palette.ink
        : isLit
          ? palette.inkSoft
          : hexToRgba(palette.inkMuted, 0.55);
      ctx.stroke();
    }

    if (frame.activePhaseIndex === 1 && state.voteCount > 0) {
      const sparkAngle = startAngle + ((this.elapsedSeconds * 1.4) % 1) * voteSpan;
      const sx = cx + Math.cos(sparkAngle) * (wheelR + 4);
      const sy = cy + Math.sin(sparkAngle) * (wheelR + 4);
      ctx.beginPath();
      ctx.arc(sx, sy, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = palette.verdigris;
      ctx.fill();
      ctx.strokeStyle = palette.ink;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawTurnPointer(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    wheelR: number,
    frame: ProtocolFrame,
    state: DerivedBscState,
    palette: ThemePalette,
    isMobile: boolean,
  ): void {
    const hubR = wheelR * 0.58;
    const tipR = wheelR + (isMobile ? 8 : 13);
    const pointerColor = state.isInTurn ? palette.cobalt : palette.tangerine;

    ctx.save();

    if (!state.isInTurn && state.scheduledIndex !== state.leaderIndex) {
      const fromAngle =
        CARDINAL_ANGLES[state.scheduledIndex % CARDINAL_ANGLES.length] ?? -Math.PI * 0.5;
      const toAngle =
        CARDINAL_ANGLES[state.leaderIndex % CARDINAL_ANGLES.length] ?? 0;
      const arcR = wheelR + (isMobile ? 9 : 13);
      ctx.beginPath();
      ctx.arc(cx, cy, arcR, fromAngle, toAngle);
      ctx.strokeStyle = palette.tangerine;
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.translate(cx, cy);
    ctx.rotate(this.pointerAngle);

    const pulseScale =
      frame.activePhaseIndex === 0
        ? 1 + 0.05 * Math.sin(this.elapsedSeconds * 7)
        : 1;
    const length = tipR * pulseScale;
    const halfBase = isMobile ? 4.2 : 5.6;

    ctx.beginPath();
    ctx.moveTo(hubR * 0.65, -halfBase);
    ctx.lineTo(length, 0);
    ctx.lineTo(hubR * 0.65, halfBase);
    ctx.closePath();
    ctx.fillStyle = pointerColor;
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = palette.ink;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(length - 2, 0, isMobile ? 2.3 : 3.1, 0, Math.PI * 2);
    ctx.fillStyle = palette.gold;
    ctx.fill();
    ctx.strokeStyle = palette.ink;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.restore();
  }

  private drawWheelHub(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    wheelR: number,
    frame: ProtocolFrame,
    state: DerivedBscState,
    palette: ThemePalette,
    isMobile: boolean,
  ): void {
    const hubR = clamp(wheelR * 0.58, isMobile ? 22 : 34, 68);
    const ringColor = state.isInTurn ? palette.gold : palette.tangerine;

    ctx.save();

    const hubGrad = ctx.createRadialGradient(cx, cy - hubR * 0.25, 2, cx, cy, hubR);
    hubGrad.addColorStop(0, palette.surface);
    hubGrad.addColorStop(
      1,
      hexToRgba(ringColor, palette.isDark ? 0.24 : 0.34),
    );
    ctx.beginPath();
    ctx.arc(cx, cy, hubR, 0, Math.PI * 2);
    ctx.fillStyle = hubGrad;
    ctx.fill();

    ctx.lineWidth = 1.8;
    ctx.strokeStyle = state.isInTurn ? palette.cobalt : palette.tangerine;
    ctx.stroke();

    if (!state.isInTurn) {
      const countdownFrac =
        frame.activePhaseIndex === 0
          ? clamp(frame.visualTimeMs / Math.max(1, frame.phases[0]?.endMs ?? 1800), 0.12, 1)
          : 1;
      ctx.beginPath();
      ctx.arc(
        cx,
        cy,
        hubR - 3.2,
        -Math.PI * 0.5,
        -Math.PI * 0.5 + countdownFrac * Math.PI * 2,
      );
      ctx.strokeStyle = palette.vermilion;
      ctx.lineWidth = isMobile ? 2.4 : 3.2;
      ctx.lineCap = 'round';
      ctx.stroke();
    } else {
      const glowPulse = 0.55 + 0.45 * Math.sin(this.elapsedSeconds * 3.2);
      ctx.beginPath();
      ctx.arc(cx, cy, hubR - 3.2, 0, Math.PI * 2);
      ctx.strokeStyle = hexToRgba(palette.gold, 0.55 * glowPulse);
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }

    const modeTitle = state.isInTurn ? 'IN-TURN' : 'BACKUP';
    const diffLine = state.isInTurn ? 'Priority (+2) · 0ms' : 'Wait 2s+ (+1)';

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (isMobile) {
      ctx.font = `800 8px ${MONO_FONT}`;
      ctx.fillStyle = state.isInTurn ? palette.cobalt : palette.vermilion;
      ctx.fillText(modeTitle, cx, cy - 7);

      ctx.font = `700 7.2px ${SANS_FONT}`;
      ctx.fillStyle = palette.ink;
      ctx.fillText(state.isInTurn ? '+2 · 0ms' : 'Wait 2s+', cx, cy + 3);

      ctx.font = `600 6.8px ${MONO_FONT}`;
      ctx.fillStyle = palette.inkMuted;
      ctx.fillText(truncateText(ctx, state.turnLabel, hubR * 1.7), cx, cy + 12);
    } else {
      ctx.font = `800 ${clamp(hubR * 0.21, 9, 12)}px ${MONO_FONT}`;
      ctx.fillStyle = state.isInTurn ? palette.cobalt : palette.vermilion;
      ctx.fillText(modeTitle, cx, cy - hubR * 0.34);

      ctx.font = `700 ${clamp(hubR * 0.16, 7.8, 10)}px ${SANS_FONT}`;
      ctx.fillStyle = palette.ink;
      ctx.fillText(truncateText(ctx, diffLine, hubR * 1.84), cx, cy + 1);

      ctx.font = `700 ${clamp(hubR * 0.155, 7.6, 9.5)}px ${MONO_FONT}`;
      ctx.fillStyle = palette.inkSoft;
      ctx.fillText(truncateText(ctx, state.turnLabel, hubR * 1.72), cx, cy + hubR * 0.36);
    }

    ctx.restore();

    this.registerHit(
      'bsc-wheel-hub',
      {
        x: cx - hubR,
        y: cy - hubR,
        w: hubR * 2,
        h: hubR * 2,
      },
      frame.tier1.inspect,
      state.isInTurn ? 'IN-TURN · PRIORITY (+2)' : 'BACKUP · WAIT 2S+ (+1)',
    );
  }

  private drawCardinalBunnies(
    ctx: CanvasRenderingContext2D,
    bodyRect: Rect,
    cx: number,
    cy: number,
    wheelR: number,
    bunnyScale: number,
    frame: ProtocolFrame,
    state: DerivedBscState,
    palette: ThemePalette,
    boilFrame: BoilFrame,
    isMobile: boolean,
  ): void {
    const producers = frame.producers.slice(0, 4);
    const orbitX = wheelR + (isMobile ? 40 : Math.max(48, 60 * bunnyScale + 24));
    const topFootY = Math.max(
      bodyRect.y + 72 * bunnyScale + 4,
      cy - wheelR - (isMobile ? 16 : 22),
    );
    const bottomFootY = Math.min(
      bodyRect.y + bodyRect.h - (isMobile ? 14 : 20),
      cy + wheelR + 72 * bunnyScale + (isMobile ? 8 : 12),
    );
    const sideFootY = cy + 20 * bunnyScale;

    const anchors: readonly {
      readonly x: number;
      readonly y: number;
      readonly facing: 1 | -1;
    }[] = [
      { x: cx, y: topFootY, facing: 1 },
      {
        x: Math.min(bodyRect.x + bodyRect.w - (isMobile ? 28 : 42), cx + orbitX),
        y: sideFootY,
        facing: -1,
      },
      { x: cx, y: bottomFootY, facing: -1 },
      {
        x: Math.max(bodyRect.x + (isMobile ? 28 : 42), cx - orbitX),
        y: sideFootY,
        facing: 1,
      },
    ];

    for (let i = 0; i < producers.length; i += 1) {
      const producer = producers[i];
      const anchor = anchors[i];
      if (producer === undefined || anchor === undefined) {
        continue;
      }

      const accent = producerAccent(producer.colorKey, palette);
      const isLeader = producer.isLeader;
      const isFaulty = producer.isFaulty;
      const mood = resolveProducerMood(producer, frame, state);
      const hopHeight =
        isLeader && frame.activePhaseIndex === 0
          ? Math.abs(Math.sin(this.elapsedSeconds * 5.2)) * (isMobile ? 5 : 9)
          : 0;
      const nodPhase =
        isLeader || (state.quorumReached && frame.activePhaseIndex >= 1)
          ? this.elapsedSeconds * 4.4 + i * 0.9
          : this.elapsedSeconds * 1.4 + i * 1.1;

      ctx.save();
      if (isLeader || isFaulty) {
        ctx.beginPath();
        ctx.ellipse(
          anchor.x,
          anchor.y - 2,
          24 * bunnyScale + 10,
          9 * bunnyScale + 4,
          0,
          0,
          Math.PI * 2,
        );
        ctx.fillStyle = hexToRgba(
          isFaulty ? palette.vermilion : state.isInTurn ? palette.gold : palette.tangerine,
          palette.isDark ? 0.34 : 0.42,
        );
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = isFaulty
          ? palette.vermilion
          : state.isInTurn
            ? palette.cobalt
            : palette.tangerine;
        ctx.stroke();
      }
      ctx.restore();

      const shortName = isMobile ? producer.name.slice(0, 8) : producer.name;
      drawCritter(
        ctx,
        {
          x: anchor.x,
          y: anchor.y,
          role: isLeader ? 'proposer' : 'attester',
          species: 'bunny',
          facing: anchor.facing,
          scale: bunnyScale,
          accentColor: isFaulty ? palette.vermilion : accent,
          mood,
          nodPhase,
          hopHeight,
          flapPhase: this.elapsedSeconds * 2.4 + i,
          highlighted: isLeader,
          lod: isMobile || bunnyScale < 0.44 ? 'compact' : 'full',
          boilFrame,
          seed: 410 + i * 31,
          label: shortName,
        },
        palette,
      );

      if (isLeader || isFaulty) {
        const roleTag = isFaulty
          ? state.isSlash
            ? 'SLASH'
            : 'MISSED'
          : state.isInTurn
            ? 'IN-TURN'
            : 'BACKUP';
        const roleColor = isFaulty
          ? palette.vermilion
          : state.isInTurn
            ? palette.verdigris
            : palette.tangerine;
        if (i === 0) {
          drawStenciledTag(
            ctx,
            anchor.x + 22 * bunnyScale + 8,
            Math.max(bodyRect.y + 10, anchor.y - 36 * bunnyScale - hopHeight),
            roleTag,
            palette,
            {
              align: 'left',
              fontSize: isMobile ? 6.8 : 7.6,
              paddingX: 4,
              paddingY: 1.5,
              bgColor: roleColor,
              textColor: contrastInkFor(roleColor, palette),
              borderColor: palette.ink,
            },
          );
        } else {
          const badgeY = Math.max(
            bodyRect.y + 10,
            anchor.y - 68 * bunnyScale - hopHeight - 4,
          );
          drawStenciledTag(ctx, anchor.x, badgeY, roleTag, palette, {
            align: 'center',
            fontSize: isMobile ? 6.8 : 7.6,
            paddingX: 4,
            paddingY: 1.5,
            bgColor: roleColor,
            textColor: contrastInkFor(roleColor, palette),
            borderColor: palette.ink,
          });
        }
      }

      const hitW = Math.max(46, 56 * bunnyScale + 20);
      const hitH = Math.max(46, 72 * bunnyScale + 18);
      this.registerHit(
        `bsc-bunny-${producer.id}`,
        {
          x: anchor.x - hitW * 0.5,
          y: anchor.y - hitH + 16,
          w: hitW,
          h: hitH,
        },
        producer.inspect,
      );
    }
  }

  private drawArchChainPanel(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    state: DerivedBscState,
    palette: ThemePalette,
    boilFrame: BoilFrame,
    isMobile: boolean,
  ): void {
    const archActive = frame.activePhaseIndex >= 2;
    const accent = state.isSlash
      ? palette.vermilion
      : state.isReorg
        ? palette.tangerine
        : palette.verdigris;

    ctx.save();
    ctx.globalAlpha = spotlightAlpha(archActive || frame.activePhaseIndex === 1);

    const bodyTop = drawPanelCard(
      ctx,
      rect,
      isMobile ? 'Fast-Finality Arches' : 'Live Chain & Fast-Finality Arches',
      isMobile
        ? ''
        : '14/21 validator votes lock blocks in ~900ms (up to 3 blocks back)',
      frame.tier3.timing,
      archActive,
      palette,
      accent,
      509,
    );

    const body: Rect = {
      x: rect.x + 10,
      y: bodyTop + 4,
      w: Math.max(60, rect.w - 20),
      h: Math.max(48, rect.y + rect.h - bodyTop - 10),
    };

    const fullRibbon = frame.tier4.ribbon;
    const visibleRibbon = isMobile ? fullRibbon.slice(-4) : fullRibbon.slice(-6);
    if (visibleRibbon.length === 0) {
      ctx.restore();
      return;
    }

    const hasForkBranch = state.orphanNode !== null && (state.isReorg || state.isSlash);
    const archZoneFrac = hasForkBranch ? (isMobile ? 0.36 : 0.41) : isMobile ? 0.44 : 0.48;
    const chainTopY = body.y + body.h * archZoneFrac;
    const blockH = clamp(
      hasForkBranch
        ? body.h * (isMobile ? 0.28 : 0.25)
        : body.h * (isMobile ? 0.42 : 0.38),
      isMobile ? 34 : 44,
      isMobile ? 54 : 74,
    );

    const gap = isMobile ? 10 : 16;
    const count = visibleRibbon.length;
    const blockW = clamp(
      (body.w - gap * (count - 1)) / count,
      isMobile ? 56 : 74,
      isMobile ? 96 : 122,
    );
    const totalChainW = count * blockW + (count - 1) * gap;
    const startX = body.x + (body.w - totalChainW) * 0.5;

    const anchors: BlockAnchor[] = [];
    for (let i = 0; i < count; i += 1) {
      const block = visibleRibbon[i]!;
      const bx = startX + i * (blockW + gap);
      const blockRect: Rect = { x: bx, y: chainTopY, w: blockW, h: blockH };
      anchors.push({
        rect: blockRect,
        topCenter: { x: bx + blockW * 0.5, y: chainTopY },
        bottomCenter: { x: bx + blockW * 0.5, y: chainTopY + blockH },
        block,
      });
    }

    for (let i = 0; i < anchors.length - 1; i += 1) {
      const curr = anchors[i]!;
      const next = anchors[i + 1]!;
      const linkY = curr.rect.y + curr.rect.h * 0.5;
      const x0 = curr.rect.x + curr.rect.w + 1;
      const x1 = next.rect.x - 2;
      ctx.strokeStyle = hexToRgba(palette.inkSoft, 0.52);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x0, linkY);
      ctx.lineTo(x1, linkY);
      ctx.stroke();

      ctx.fillStyle = hexToRgba(palette.inkSoft, 0.65);
      ctx.beginPath();
      ctx.moveTo(x1 + 1, linkY);
      ctx.lineTo(x1 - 4.5, linkY - 3);
      ctx.lineTo(x1 - 4.5, linkY + 3);
      ctx.closePath();
      ctx.fill();
    }

    this.drawOverheadBlsArches(ctx, body, anchors, frame, state, palette, boilFrame, isMobile);

    for (let i = 0; i < anchors.length; i += 1) {
      const anchor = anchors[i]!;
      this.drawRibbonBlockCard(ctx, anchor, palette, isMobile, i);
    }

    const finalizedIdx = anchors.length >= 2 ? anchors.length - 2 : anchors.length - 1;
    const finalizedAnchor = anchors[finalizedIdx];
    const finalizedNow = frame.activePhaseIndex >= 3 || frame.tier3.sealLabel === 'FINAL';
    if (finalizedAnchor !== undefined && finalizedNow && !state.isSlash) {
      const sealR = isMobile ? 12 : 16;
      const sealX = finalizedAnchor.rect.x + finalizedAnchor.rect.w - (isMobile ? 4 : 6);
      const sealY = finalizedAnchor.rect.y + (isMobile ? 4 : 6);
      drawWaxSeal(
        ctx,
        sealX,
        sealY,
        sealR,
        'FINAL',
        palette.verdigris,
        palette,
        this.verdictFlashTimer,
      );
      if (!isMobile && !hasForkBranch) {
        drawStenciledTag(
          ctx,
          finalizedAnchor.bottomCenter.x,
          finalizedAnchor.bottomCenter.y + 13,
          '~900ms · 2-Block Final',
          palette,
          {
            align: 'center',
            fontSize: 7.6,
            paddingX: 6,
            paddingY: 2,
            bgColor: hexToRgba(palette.verdigris, palette.isDark ? 0.26 : 0.2),
            borderColor: palette.verdigris,
          },
        );
      }
    }

    if (hasForkBranch && state.orphanNode !== null) {
      this.drawForkOrSlashBranch(
        ctx,
        body,
        anchors,
        state.orphanNode,
        state,
        palette,
        isMobile,
      );
    } else if (state.isSlash) {
      const headAnchor = anchors[anchors.length - 1];
      if (headAnchor !== undefined) {
        drawStenciledTag(
          ctx,
          headAnchor.bottomCenter.x,
          Math.min(body.y + body.h - 10, headAnchor.bottomCenter.y + 12),
          isMobile ? 'SLASHED' : 'DOUBLE-VOTE SLASHED',
          palette,
          {
            align: 'center',
            fontSize: isMobile ? 7.2 : 8.2,
            paddingX: 6,
            paddingY: 2,
            bgColor: palette.vermilion,
            textColor: contrastInkFor(palette.vermilion, palette),
            borderColor: palette.ink,
          },
        );
      }
    }

    ctx.restore();
  }

  private drawOverheadBlsArches(
    ctx: CanvasRenderingContext2D,
    body: Rect,
    anchors: readonly BlockAnchor[],
    frame: ProtocolFrame,
    state: DerivedBscState,
    palette: ThemePalette,
    boilFrame: BoilFrame,
    isMobile: boolean,
  ): void {
    if (anchors.length < 2) {
      return;
    }

    const headroom = Math.max(24, anchors[0]!.topCenter.y - body.y);

    for (let i = 0; i < anchors.length - 2; i += 1) {
      const src = anchors[i]!;
      const dst = anchors[i + 1]!;
      const histH = Math.min(headroom * 0.42, isMobile ? 18 : 28);
      const ctrl: Point = {
        x: (src.topCenter.x + dst.topCenter.x) * 0.5,
        y: Math.min(src.topCenter.y, dst.topCenter.y) - histH,
      };
      const pts = sampleQuadraticCurve(src.topCenter, ctrl, dst.topCenter, 12);
      drawInkPath(ctx, pts, {
        strokeStyle: hexToRgba(palette.verdigris, 0.42),
        lineWidth: 1.5,
        wobble: 0.45,
        doublePass: false,
        seed: 610 + i * 17,
      });
    }

    const targetIdx = anchors.length - 1;
    const spanSteps = clamp(state.depthCount, 1, anchors.length - 1);
    const sourceIdx = Math.max(0, targetIdx - spanSteps);
    const srcAnchor = anchors[sourceIdx]!;
    const dstAnchor = anchors[targetIdx]!;

    const archPeakY = body.y + (isMobile ? 16 : 22);
    const ctrlY = Math.min(
      srcAnchor.topCenter.y - headroom * 0.72,
      archPeakY * 2 - srcAnchor.topCenter.y,
    );
    const ctrl: Point = {
      x: (srcAnchor.topCenter.x + dstAnchor.topCenter.x) * 0.5,
      y: ctrlY,
    };

    const archColor = state.isSlash
      ? palette.vermilion
      : state.quorumReached
        ? palette.verdigris
        : palette.cobalt;

    const archPts = sampleQuadraticCurve(srcAnchor.topCenter, ctrl, dstAnchor.topCenter, 22);

    ctx.save();
    drawInkPath(ctx, archPts, {
      strokeStyle: hexToRgba(archColor, 0.22),
      lineWidth: isMobile ? 5.5 : 7.5,
      wobble: 0.4,
      doublePass: false,
      seed: 641,
    });

    drawInkPath(ctx, archPts, {
      strokeStyle: archColor,
      lineWidth: isMobile ? 2.1 : 2.6,
      wobble: 0.65,
      doublePass: true,
      boilFrame,
      seed: 643,
      ...(state.quorumReached ? {} : { dash: [6, 4] }),
    });

    const endEndpoints: readonly Point[] = [srcAnchor.topCenter, dstAnchor.topCenter];
    for (const pt of endEndpoints) {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, isMobile ? 3.2 : 4.2, 0, Math.PI * 2);
      ctx.fillStyle = archColor;
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = palette.ink;
      ctx.stroke();
    }

    const archHeightForPulse = Math.max(
      18,
      Math.min(srcAnchor.topCenter.y, dstAnchor.topCenter.y) - ctrl.y,
    );
    const cycleFrac =
      frame.visualDurationMs > 0
        ? (frame.visualTimeMs % frame.visualDurationMs) / frame.visualDurationMs
        : (this.elapsedSeconds * 0.35) % 1;
    const orbBase = (cycleFrac * 2.2 + this.elapsedSeconds * 0.28) % 1;

    const depthTag = state.depthCount === 1 ? '1 blk' : `${state.depthCount} blks`;
    const orbCount = isMobile ? 2 : 3;
    for (let k = 0; k < orbCount; k += 1) {
      const t = (orbBase + k / orbCount) % 1;
      const orbColor = k === 0 ? palette.gold : archColor;
      drawFlyingPulse(
        ctx,
        srcAnchor.topCenter.x,
        srcAnchor.topCenter.y,
        dstAnchor.topCenter.x,
        dstAnchor.topCenter.y,
        t,
        orbColor,
        palette,
        k === 0 && !isMobile ? depthTag : undefined,
        archHeightForPulse,
      );
    }

    const apex = quadBezierPoint(srcAnchor.topCenter, ctrl, dstAnchor.topCenter, 0.5);
    const pillLabel = state.quorumReached
      ? `${state.voteCount}/${state.cabinetTotal} Votes · Confirmed (${depthTag})`
      : `${state.voteCount}/${state.cabinetTotal} Votes · ${depthTag}`;
    const shortPillLabel = state.quorumReached
      ? `${state.voteCount}/${state.cabinetTotal} Confirmed`
      : `${state.voteCount}/${state.cabinetTotal} Votes`;
    const tagY = Math.max(body.y + 9, apex.y - (isMobile ? 2 : 5));
    const tagMetrics = drawStenciledTag(
      ctx,
      clamp(apex.x, body.x + 68, body.x + body.w - 68),
      tagY,
      isMobile ? shortPillLabel : pillLabel,
      palette,
      {
        align: 'center',
        fontSize: isMobile ? 7.4 : 8.5,
        paddingX: isMobile ? 5 : 7,
        paddingY: isMobile ? 1.8 : 2.6,
        bgColor: hexToRgba(archColor, palette.isDark ? 0.3 : 0.22),
        borderColor: archColor,
        dotColor: archColor,
      },
    );

    const pillCenterX = clamp(apex.x, body.x + 68, body.x + body.w - 68);
    this.registerHit(
      'bsc-bls-arch-apex',
      {
        x: pillCenterX - tagMetrics.width * 0.5 - 2,
        y: tagY - tagMetrics.height * 0.5 - 2,
        w: tagMetrics.width + 4,
        h: tagMetrics.height + 4,
      },
      frame.tier2.inspect,
      state.quorumReached ? 'FAST-FINALITY ARCH' : 'GATHERING VOTES',
    );

    ctx.restore();
  }

  private drawRibbonBlockCard(
    ctx: CanvasRenderingContext2D,
    anchor: BlockAnchor,
    palette: ThemePalette,
    isMobile: boolean,
    index: number,
  ): void {
    const { rect, block } = anchor;
    const toneCol = toneColor(block.tone, palette);

    ctx.save();
    if (block.isCurrent) {
      ctx.fillStyle = hexToRgba(toneCol, palette.isDark ? 0.22 : 0.14);
      ctx.beginPath();
      ctx.roundRect(rect.x - 2, rect.y - 2, rect.w + 4, rect.h + 4, 9);
      ctx.fill();
    }

    drawInkRoundedRect(ctx, rect.x, rect.y, rect.w, rect.h, 7, {
      fillStyle: block.isCurrent
        ? hexToRgba(toneCol, palette.isDark ? 0.22 : 0.16)
        : hexToRgba(palette.surface, palette.isDark ? 0.88 : 0.96),
      strokeStyle: block.isCurrent ? toneCol : hexToRgba(toneCol, 0.72),
      lineWidth: block.isCurrent ? 2 : 1.3,
      wobble: 0.45,
      doublePass: false,
      seed: hashSeed(`bsc-blk-${block.id}-${index}`),
    });

    ctx.fillStyle = toneCol;
    ctx.beginPath();
    ctx.roundRect(rect.x + 1, rect.y + 1, rect.w - 2, 4.5, [6, 6, 0, 0]);
    ctx.fill();

    ctx.font = `800 ${isMobile ? 9 : 10.5}px ${MONO_FONT}`;
    ctx.fillStyle = palette.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const labelY = rect.y + rect.h * 0.38;
    ctx.fillText(truncateText(ctx, block.label, rect.w - 10), rect.x + rect.w * 0.5, labelY);

    const badgeText = block.badge.slice(0, 8);
    drawStenciledTag(
      ctx,
      rect.x + rect.w * 0.5,
      rect.y + rect.h * 0.74,
      badgeText,
      palette,
      {
        align: 'center',
        fontSize: isMobile ? 6.8 : 7.6,
        paddingX: 4,
        paddingY: 1.5,
        bgColor: hexToRgba(toneCol, palette.isDark ? 0.34 : 0.24),
        textColor: readableToneColor(block.tone, palette),
        borderColor: hexToRgba(toneCol, 0.75),
      },
    );

    ctx.restore();

    this.registerHit(`bsc-ribbon-${block.id}`, rect, block.inspect);
  }

  private drawForkOrSlashBranch(
    ctx: CanvasRenderingContext2D,
    body: Rect,
    anchors: readonly BlockAnchor[],
    orphanNode: ProtocolGraphNode,
    state: DerivedBscState,
    palette: ThemePalette,
    isMobile: boolean,
  ): void {
    const parentIdx = Math.max(0, anchors.length - 3);
    const parentAnchor = anchors[parentIdx] ?? anchors[0]!;
    const headAnchor = anchors[anchors.length - 1]!;

    const forkW = Math.min(body.w * 0.44, isMobile ? 116 : 148);
    const forkH = clamp(
      body.y + body.h - headAnchor.bottomCenter.y - (isMobile ? 8 : 12),
      isMobile ? 24 : 30,
      isMobile ? 36 : 44,
    );
    const forkX = clamp(
      headAnchor.rect.x + headAnchor.rect.w - forkW,
      body.x + 8,
      body.x + body.w - forkW - 2,
    );
    const forkY = body.y + body.h - forkH - 2;
    const forkRect: Rect = { x: forkX, y: forkY, w: forkW, h: forkH };

    ctx.save();
    const startPt: Point = {
      x: parentAnchor.bottomCenter.x,
      y: parentAnchor.bottomCenter.y + 1,
    };
    const endPt: Point = {
      x: forkRect.x,
      y: forkRect.y + forkRect.h * 0.5,
    };
    const elbowPt: Point = {
      x: startPt.x + (endPt.x - startPt.x) * 0.35,
      y: endPt.y,
    };

    ctx.strokeStyle = hexToRgba(palette.vermilion, 0.72);
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(startPt.x, startPt.y);
    ctx.quadraticCurveTo(elbowPt.x, elbowPt.y, endPt.x, endPt.y);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.globalAlpha = state.isReorg ? 0.72 : 0.94;
    drawInkRoundedRect(ctx, forkRect.x, forkRect.y, forkRect.w, forkRect.h, 6, {
      fillStyle: hexToRgba(palette.vermilion, palette.isDark ? 0.2 : 0.12),
      strokeStyle: palette.vermilion,
      lineWidth: 1.5,
      wobble: 0.4,
      doublePass: false,
      seed: 713,
      dash: state.isReorg ? [4, 3] : [],
    });

    ctx.font = `700 ${isMobile ? 7.8 : 8.8}px ${MONO_FONT}`;
    ctx.fillStyle = palette.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      truncateText(ctx, orphanNode.label, forkRect.w - 12),
      forkRect.x + forkRect.w * 0.5,
      forkRect.y + forkRect.h * 0.5,
    );

    if (state.isReorg) {
      ctx.strokeStyle = palette.vermilion;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(forkRect.x + 6, forkRect.y + forkRect.h - 4);
      ctx.lineTo(forkRect.x + forkRect.w - 6, forkRect.y + 4);
      ctx.stroke();
    }

    ctx.globalAlpha = 1;
    const calloutText = state.isSlash
      ? isMobile
        ? 'SLASHED'
        : 'DOUBLE-VOTE SLASHED'
      : 'CONFIRMED BEATS WEIGHT';
    const calloutColor = state.isSlash ? palette.vermilion : palette.tangerine;
    const calloutX = Math.max(body.x + 4, forkRect.x - 10);
    const calloutY = forkRect.y + forkRect.h * 0.5;
    drawStenciledTag(ctx, calloutX, calloutY, calloutText, palette, {
      align: 'right',
      fontSize: isMobile ? 7.2 : 8.4,
      paddingX: isMobile ? 5 : 7,
      paddingY: isMobile ? 2 : 3,
      bgColor: calloutColor,
      textColor: contrastInkFor(calloutColor, palette),
      borderColor: palette.ink,
    });

    ctx.restore();

    this.registerHit(`bsc-fork-${orphanNode.id}`, forkRect, orphanNode.inspect);
  }

  private drawTelemetryPanel(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    state: DerivedBscState,
    palette: ThemePalette,
    isMobile: boolean,
  ): void {
    const active = frame.activePhaseIndex === 1 || frame.activePhaseIndex === 3;
    const accent = state.isSlash
      ? palette.vermilion
      : state.quorumReached
        ? palette.verdigris
        : palette.cobalt;

    ctx.save();
    ctx.globalAlpha = spotlightAlpha(active || frame.activePhaseIndex === 2);

    const bodyTop = drawPanelCard(
      ctx,
      rect,
      isMobile ? 'Votes & Epoch' : 'Validator Votes & Epoch Progress',
      '',
      frame.tier2.timing,
      active,
      palette,
      accent,
      809,
    );

    const body: Rect = {
      x: rect.x + 10,
      y: bodyTop + 5,
      w: Math.max(60, rect.w - 20),
      h: Math.max(36, rect.y + rect.h - bodyTop - 10),
    };

    const topSectionH = isMobile
      ? Math.round(body.h * 0.4)
      : Math.round(body.h * 0.5);
    const sealSize = clamp(topSectionH - 6, isMobile ? 28 : 44, isMobile ? 42 : 64);
    const sealReserve = sealSize + (isMobile ? 10 : 16);
    const metersW = Math.max(60, body.w - sealReserve);

    const topMeterNorm = normalizeMeter(frame.tier2.topMeter);
    const bottomMeterNorm = normalizeMeter(frame.tier2.bottomMeter);

    if (isMobile) {
      drawCompactMeter(
        ctx,
        body.x,
        body.y + 2,
        metersW,
        Math.max(18, topSectionH - 6),
        topMeterNorm,
        palette,
        821,
      );
    } else {
      const meterGap = 7;
      const singleMeterH = Math.max(18, (topSectionH - meterGap - 4) * 0.5);
      drawCompactMeter(
        ctx,
        body.x,
        body.y + 1,
        metersW,
        singleMeterH,
        topMeterNorm,
        palette,
        821,
      );
      drawCompactMeter(
        ctx,
        body.x,
        body.y + 1 + singleMeterH + meterGap,
        metersW,
        singleMeterH,
        bottomMeterNorm,
        palette,
        829,
      );
    }

    this.registerHit(
      'bsc-telemetry-meters',
      { x: body.x, y: body.y, w: metersW, h: topSectionH },
      frame.tier2.inspect,
    );

    const sealCx = body.x + metersW + sealReserve * 0.5 + 2;
    const sealCy = body.y + topSectionH * 0.5;
    const sealColor = toneColor(frame.tier3.sealTone, palette);
    const sealR = sealSize * 0.44;
    drawWaxSeal(
      ctx,
      sealCx,
      sealCy,
      sealR,
      frame.tier3.sealLabel,
      sealColor,
      palette,
      this.verdictFlashTimer,
    );

    this.registerHit(
      'bsc-telemetry-seal',
      {
        x: sealCx - sealR - 4,
        y: sealCy - sealR - 4,
        w: (sealR + 4) * 2,
        h: (sealR + 4) * 2,
      },
      frame.tier3.inspect,
      frame.tier3.sealLabel,
    );

    const footerY = body.y + topSectionH + (isMobile ? 4 : 8);
    const footerH = Math.max(28, body.y + body.h - footerY);
    this.drawFooterStrip(
      ctx,
      { x: body.x, y: footerY, w: body.w, h: footerH },
      frame.tier4.footerCells,
      palette,
      isMobile,
    );

    ctx.restore();
  }

  private drawFooterStrip(
    ctx: CanvasRenderingContext2D,
    stripRect: Rect,
    cells: readonly ProtocolFooterCell[],
    palette: ThemePalette,
    isMobile: boolean,
  ): void {
    const visible = cells.slice(0, 4);
    if (visible.length === 0) {
      return;
    }

    const gap = isMobile ? 5 : 8;
    const cardW = (stripRect.w - gap * (visible.length - 1)) / visible.length;

    for (let i = 0; i < visible.length; i += 1) {
      const cell = visible[i]!;
      const cardRect: Rect = {
        x: stripRect.x + i * (cardW + gap),
        y: stripRect.y,
        w: cardW,
        h: stripRect.h,
      };
      const cellAccent = toneColor(cell.tone, palette);

      ctx.save();
      drawInkRoundedRect(ctx, cardRect.x, cardRect.y, cardRect.w, cardRect.h, 6, {
        fillStyle: hexToRgba(palette.surfaceAlt, palette.isDark ? 0.42 : 0.48),
        strokeStyle: hexToRgba(cellAccent, palette.isDark ? 0.56 : 0.52),
        lineWidth: 1.15,
        wobble: 0.35,
        doublePass: false,
        seed: 851 + i * 19,
      });

      const padX = isMobile ? 5 : 7;
      const topRowY = cardRect.y + (isMobile ? 10 : 12);

      let badgeReserve = 0;
      if (cell.badge.length > 0 && cardRect.w >= 68) {
        const badgeFont = isMobile ? 6.5 : 7.4;
        const badgeMetrics = drawStenciledTag(
          ctx,
          cardRect.x + cardRect.w - padX,
          topRowY,
          cell.badge,
          palette,
          {
            align: 'right',
            fontSize: badgeFont,
            paddingX: isMobile ? 3 : 4.5,
            paddingY: 1.2,
            bgColor: hexToRgba(cellAccent, palette.isDark ? 0.32 : 0.22),
            textColor: readableToneColor(cell.tone, palette),
            borderColor: hexToRgba(cellAccent, 0.72),
          },
        );
        badgeReserve = badgeMetrics.width + 5;
      }

      ctx.font = `700 ${isMobile ? 7.6 : 9}px ${SANS_FONT}`;
      ctx.fillStyle = palette.ink;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const labelMaxW = Math.max(18, cardRect.w - padX * 2 - badgeReserve);
      ctx.fillText(
        truncateText(ctx, cell.label, labelMaxW),
        cardRect.x + padX,
        topRowY + 0.5,
      );

      const pipCount = Math.min(4, cell.pips.length);
      const pipY = cardRect.y + cardRect.h * (isMobile ? 0.56 : 0.54);
      const pipSize = isMobile ? 4.5 : 6;
      const pipGap = isMobile ? 3.5 : 4.5;
      for (let p = 0; p < pipCount; p += 1) {
        const filled = cell.pips[p] ?? false;
        const px = cardRect.x + padX + p * (pipSize + pipGap);
        ctx.fillStyle = filled
          ? cellAccent
          : hexToRgba(palette.inkMuted, palette.isDark ? 0.28 : 0.2);
        ctx.beginPath();
        ctx.roundRect(px, pipY - pipSize * 0.5, pipSize, pipSize, 1.5);
        ctx.fill();
      }

      ctx.font = `600 ${isMobile ? 7 : 8.2}px ${MONO_FONT}`;
      ctx.fillStyle = palette.inkSoft;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(
        truncateText(ctx, cell.meta, cardRect.w - padX * 2),
        cardRect.x + padX,
        cardRect.y + cardRect.h - (isMobile ? 4 : 6),
      );

      ctx.restore();

      this.registerHit(`bsc-footer-${cell.id}`, cardRect, cell.inspect);
    }
  }

  private drawKeeperMeadow(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    palette: ThemePalette,
    boilFrame: BoilFrame,
    isMobile: boolean,
  ): void {
    ctx.save();
    drawInkRoundedRect(ctx, rect.x, rect.y, rect.w, rect.h, 10, {
      fillStyle: hexToRgba(palette.surface, palette.isDark ? 0.62 : 0.72),
      strokeStyle: hexToRgba(palette.cobalt, palette.isDark ? 0.34 : 0.28),
      lineWidth: 1.2,
      wobble: 0.45,
      doublePass: false,
      seed: 911,
    });

    ctx.beginPath();
    ctx.roundRect(rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2, 9);
    ctx.clip();

    if (!isMobile) {
      ctx.font = `700 8.5px ${MONO_FONT}`;
      ctx.fillStyle = palette.inkMuted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('VALIDATOR MEADOW · WASD / CLICK TO HOP', rect.x + 10, rect.y + 7);
    }

    this.drawKeeperAndReeds(ctx, rect, frame, palette, boilFrame);
    ctx.restore();
  }

  private drawCrossColumnPackets(
    ctx: CanvasRenderingContext2D,
    layout: StageLayout,
    frame: ProtocolFrame,
    state: DerivedBscState,
    palette: ThemePalette,
    isMobile: boolean,
  ): void {
    if (isMobile || frame.flyingPackets.length === 0) {
      return;
    }

    const wheelRightX = layout.wheelPanel.x + layout.wheelPanel.w - 14;
    const wheelMidY = layout.wheelPanel.y + layout.wheelPanel.h * 0.5;
    const archLeftX = layout.archPanel.x + 18;
    const archMidY = layout.archPanel.y + layout.archPanel.h * 0.46;
    const teleLeftX = layout.telemetryPanel.x + 18;
    const teleMidY = layout.telemetryPanel.y + layout.telemetryPanel.h * 0.36;

    for (const pkt of frame.flyingPackets) {
      const color =
        pkt.kind === 'vote'
          ? state.quorumReached
            ? palette.verdigris
            : palette.gold
          : producerAccent(pkt.colorKey, palette);
      const targetX = pkt.toTier === 2 ? teleLeftX : archLeftX;
      const targetY = pkt.toTier === 2 ? teleMidY : archMidY;
      const pulseLabel =
        pkt.kind === 'vote' || pkt.label.toLowerCase().startsWith('attest')
          ? 'Votes'
          : pkt.label;
      drawFlyingPulse(
        ctx,
        wheelRightX,
        wheelMidY,
        targetX,
        targetY,
        pkt.progress,
        color,
        palette,
        pulseLabel,
        pkt.toTier === 2 ? 24 : 36,
      );
    }
  }
}
