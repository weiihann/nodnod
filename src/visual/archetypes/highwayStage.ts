import type {
  FrameTone,
  ProtocolFooterCell,
  ProtocolFrame,
  ProtocolInspectable,
  ProtocolMeter,
  ProtocolProducer,
  ProtocolRibbonBlock,
} from '../../core/protocol.ts';
import { drawCritter, type CritterMood } from '../critters.ts';
import {
  MONO_FONT,
  drawDitherRect,
  drawInkPath,
  drawInkRoundedRect,
  drawStenciledTag,
  drawWaxSeal,
  hashSeed,
  type BoilFrame,
} from '../ink.ts';
import { contrastInkFor, getBuilderColor, hexToRgba, type ThemePalette } from '../themes.ts';
import {
  BaseArchetypeStage,
  SANS_FONT,
  clamp,
  drawCompactMeter,
  drawFlyingPulse,
  drawPanelCard,
  readableToneColor,
  spotlightAlpha,
  toneColor,
  truncateText,
  type Rect,
  type SafeBounds,
} from './shared.ts';

interface SeiLaneModel {
  readonly index: number;
  readonly producer: ProtocolProducer;
  readonly color: string;
  readonly certified: boolean;
  readonly stalledLeader: boolean;
  readonly clamped: boolean;
  readonly rangeText: string;
  readonly statusBadge: string;
  readonly statusTone: FrameTone;
  readonly laneInspect: ProtocolInspectable;
}

interface SolanaVotorTrackModel {
  readonly id: 'fast' | 'slow' | 'fallback';
  readonly title: string;
  readonly badge: string;
  readonly tone: FrameTone;
  readonly active: boolean;
  readonly won: boolean;
  readonly bypassed: boolean;
  readonly primaryPct: number;
  readonly secondaryPct: number;
  readonly thresholdPct: number;
  readonly thresholdLabel: string;
  readonly detailText: string;
  readonly sealLabel: string | null;
  readonly inspect: ProtocolInspectable;
}

function normalizeMeter(meter: ProtocolMeter): ProtocolMeter {
  const fillPct = clamp(meter.fillPct / 100, 0, 1);
  return {
    label: meter.label,
    valueText: meter.valueText,
    fillPct,
    tone: meter.tone,
    ...(meter.thresholdPct !== undefined
      ? { thresholdPct: clamp(meter.thresholdPct / 100, 0, 1) }
      : {}),
    ...(meter.thresholdLabel !== undefined
      ? { thresholdLabel: meter.thresholdLabel }
      : {}),
  };
}

function extractSeiCutLabel(frame: ProtocolFrame): string {
  const cutMatch = /Cut\s*#(\d+)/i.exec(frame.roundLabel);
  if (cutMatch !== null && cutMatch[1] !== undefined) {
    return `Cut #${cutMatch[1]}`;
  }
  return 'Batch Cut';
}

function isSeiCutStalled(frame: ProtocolFrame): boolean {
  return (
    frame.scenarioId === 'stalled-cut-lanes-live' ||
    frame.tier2.parcelState === 'withheld' ||
    frame.tier3.sealLabel === 'TMOQC' ||
    frame.tier3.sealLabel === 'STALLED' ||
    frame.tier3.sealLabel === 'TIMEOUT' ||
    frame.tier3.subtitle.includes('TimeoutQC')
  );
}

function buildSeiLaneModels(
  frame: ProtocolFrame,
  palette: ThemePalette,
): readonly SeiLaneModel[] {
  const cutStalled = isSeiCutStalled(frame);
  const models: SeiLaneModel[] = [];

  for (let i = 0; i < frame.producers.length; i += 1) {
    const producer = frame.producers[i];
    if (producer === undefined) {
      continue;
    }
    const dagNode = frame.tier3.graphNodes.find(
      (node) => node.column === 0 && node.row === i,
    );
    const certified =
      dagNode !== undefined
        ? !dagNode.isOrphaned
        : !producer.isFaulty && !producer.metricLeft.includes('NO PoA');
    const stalledLeader = cutStalled && producer.isLeader;
    const clamped =
      producer.metricRight.includes('CAP') ||
      (dagNode?.label.includes('CAP') ?? false);

    let rangeText = dagNode?.label ?? `L${i}`;
    if (rangeText.startsWith(`L${i} `)) {
      rangeText = rangeText.slice(`L${i} `.length);
    }

    const statusBadge = !certified
      ? 'Missing'
      : stalledLeader
        ? 'Stalled · Stored ✓'
        : clamped
          ? 'Capped · Stored ✓'
          : 'Stored ✓';
    const statusTone: FrameTone = !certified
      ? 'danger'
      : stalledLeader
        ? 'warning'
        : clamped
          ? 'accent'
          : 'positive';

    models.push({
      index: i,
      producer,
      color: getBuilderColor(palette, producer.colorKey),
      certified,
      stalledLeader,
      clamped,
      rangeText,
      statusBadge,
      statusTone,
      laneInspect: dagNode?.inspect ?? producer.inspect,
    });
  }

  return models;
}

function buildSolanaTracks(frame: ProtocolFrame): readonly SolanaVotorTrackModel[] {
  const meters = frame.tier3.meters;
  const meter0 = meters[0];
  const meter1 = meters[1];
  const meter2 = meters[2];

  const fastNode = frame.tier3.graphNodes.find((n) => n.id === 'sol-g-fast');
  const slowNode = frame.tier3.graphNodes.find((n) => n.id === 'sol-g-slow');
  const fbNode = frame.tier3.graphNodes.find((n) => n.id === 'sol-g-fb');
  const certNode = frame.tier3.graphNodes.find((n) => n.id === 'sol-g-cert');

  const isEquivocating = frame.tier3.graphNodes.some(
    (n) => n.id === 'sol-g-prop-b',
  );
  const isSkipTrack =
    !isEquivocating &&
    (frame.scenarioId === 'skip-cert' ||
      meter1?.label.toLowerCase().includes('skip') === true ||
      frame.tier3.sealLabel === 'SKIP');
  const isFastBypass =
    (meter1?.valueText.toUpperCase().includes('BYPASS') ?? false) ||
    (meter1?.valueText.toUpperCase().includes('SKIPPED') ?? false);

  const notarPct = clamp((meter0?.fillPct ?? 0) / 100, 0, 1);
  const isFastWon =
    frame.tier3.sealLabel === 'FAST' || isFastBypass || notarPct >= 0.8;

  const r2FinalPct =
    !isSkipTrack && !isEquivocating && !isFastBypass
      ? clamp((meter1?.fillPct ?? 0) / 100, 0, 1)
      : 0;
  const isSlowWon = frame.tier3.sealLabel === 'SLOW';
  const isSlowActive =
    !isFastWon &&
    !isSkipTrack &&
    !isEquivocating &&
    (notarPct >= 0.6 || r2FinalPct > 0 || isSlowWon);

  const fallbackPct =
    isSkipTrack || isEquivocating
      ? clamp((meter1?.fillPct ?? 0) / 100, 0, 1)
      : 0;
  const safePct = isEquivocating
    ? clamp((meter2?.fillPct ?? 0) / 100, 0, 1)
    : 0;
  const isFallbackWon =
    frame.tier3.sealLabel === 'SKIP' || frame.tier3.sealLabel === 'FB';
  const isFallbackActive =
    isSkipTrack || isEquivocating || isFallbackWon;

  const votingLive = frame.tier3.active;

  const fastTrack: SolanaVotorTrackModel = {
    id: 'fast',
    title: 'FAST TRACK · 80%+ IN 1 ROUND (~100–150ms)',
    badge: isFastWon
      ? 'FAST ✓'
      : `${Math.round(notarPct * 100)}% / 80%`,
    tone: isFastWon
      ? 'positive'
      : notarPct >= 0.6
        ? 'accent'
        : isFallbackActive
          ? 'neutral'
          : 'accent',
    active: isFastWon || (votingLive && !isSlowActive && !isFallbackActive),
    won: isFastWon,
    bypassed: false,
    primaryPct: notarPct,
    secondaryPct: 0,
    thresholdPct: 0.8,
    thresholdLabel: '80% FAST',
    detailText: isFastWon
      ? `${Math.round(notarPct * 100)}% voted -> Instant finality!`
      : `Round 1 votes: ${Math.round(notarPct * 100)}% (need 80% for fast track)`,
    sealLabel: isFastWon ? 'FAST ✓' : null,
    inspect: fastNode?.inspect ?? frame.tier3.inspect,
  };

  const slowTrack: SolanaVotorTrackModel = {
    id: 'slow',
    title: 'SLOW TRACK · 60%+ IN 2 ROUNDS (~150–200ms)',
    badge: isFastWon
      ? 'SKIPPED (FAST WON)'
      : isSlowWon
        ? 'FINAL ✓'
        : isSlowActive
          ? `ROUND 2: ${Math.round(r2FinalPct * 100)}%`
          : '2-ROUND BACKUP',
    tone: isFastWon
      ? 'neutral'
      : isSlowWon
        ? 'positive'
        : isSlowActive
          ? 'accent'
          : 'neutral',
    active: isSlowActive || isSlowWon,
    won: isSlowWon,
    bypassed: isFastWon,
    primaryPct: notarPct,
    secondaryPct: r2FinalPct,
    thresholdPct: 0.6,
    thresholdLabel: '60% ROUND 1',
    detailText: isFastWon
      ? 'Skipped · Fast track already finalized in 1 round'
      : `Round 1: ${Math.round(notarPct * 100)}% (60%+) -> Round 2: ${Math.round(r2FinalPct * 100)}% (60%+)`,
    sealLabel: isSlowWon ? 'SLOW ✓' : null,
    inspect: slowNode?.inspect ?? frame.tier3.inspect,
  };

  const fallbackTrack: SolanaVotorTrackModel = {
    id: 'fallback',
    title: isEquivocating
      ? 'SAFETY TRACK · SPLIT BLOCKS · 40% FALLBACK -> 60% LOCK'
      : 'SAFETY TRACK · 60%+ SKIP OR SPLIT FALLBACK',
    badge: isFallbackWon
      ? frame.tier3.sealLabel === 'SKIP'
        ? 'SLOT SKIPPED'
        : 'FALLBACK ✓'
      : isEquivocating
        ? `FALLBACK ${Math.round(fallbackPct * 100)}%`
        : isSkipTrack
          ? `SKIP ${Math.round(fallbackPct * 100)}%`
          : 'STANDBY',
    tone:
      frame.tier3.sealLabel === 'SKIP' || isSkipTrack
        ? 'danger'
        : isEquivocating
          ? 'warning'
          : 'neutral',
    active: isFallbackActive,
    won: isFallbackWon,
    bypassed: isFastWon || isSlowWon,
    primaryPct: fallbackPct,
    secondaryPct: safePct,
    thresholdPct: 0.6,
    thresholdLabel: isEquivocating ? '60% FALLBACK' : '60% SKIP',
    detailText: isEquivocating
      ? `Split check: ${Math.round(safePct * 100)}% (40%+) · Fallback votes: ${Math.round(fallbackPct * 100)}%`
      : isSkipTrack
        ? `400ms timeout · Skip votes: ${Math.round(fallbackPct * 100)}% (need 60%)`
        : 'Skips offline leaders (60%+) or resolves split blocks (40%+)',
    sealLabel: isFallbackWon
      ? frame.tier3.sealLabel === 'FB'
        ? 'SAVED'
        : frame.tier3.sealLabel
      : null,
    inspect: fbNode?.inspect ?? certNode?.inspect ?? frame.tier3.inspect,
  };

  return [fastTrack, slowTrack, fallbackTrack];
}

function drawProducerDriverMood(
  producer: ProtocolProducer,
  frameActive: boolean,
): CritterMood {
  if (producer.isFaulty) {
    return 'worried';
  }
  if (producer.isLeader && frameActive) {
    return 'happy';
  }
  return 'idle';
}

export class HighwayStage extends BaseArchetypeStage {
  protected override drawContent(
    ctx: CanvasRenderingContext2D,
    bounds: SafeBounds,
    frame: ProtocolFrame,
    palette: ThemePalette,
    boilFrame: BoilFrame,
  ): void {
    if (bounds.isMobile) {
      this.drawMobileLayout(ctx, bounds, frame, palette, boilFrame);
      return;
    }

    if (frame.chainId === 'sei-giga') {
      this.drawSeiDesktop(ctx, bounds, frame, palette, boilFrame);
    } else {
      this.drawSolanaDesktop(ctx, bounds, frame, palette, boilFrame);
    }
  }

  private drawSeiDesktop(
    ctx: CanvasRenderingContext2D,
    bounds: SafeBounds,
    frame: ProtocolFrame,
    palette: ThemePalette,
    boilFrame: BoilFrame,
  ): void {
    const gap = 12;
    const topH = Math.round((bounds.usableH - gap) * 0.64);
    const bottomH = bounds.usableH - topH - gap;
    const topY = bounds.usableY;
    const bottomY = topY + topH + gap;

    const highwayW = Math.round((bounds.usableW - gap) * 0.73);
    const chamberW = bounds.usableW - highwayW - gap;
    const highwayRect: Rect = {
      x: bounds.usableX,
      y: topY,
      w: highwayW,
      h: topH,
    };
    const chamberRect: Rect = {
      x: highwayRect.x + highwayRect.w + gap,
      y: topY,
      w: chamberW,
      h: topH,
    };

    const meadowW = Math.round((bounds.usableW - gap) * 0.36);
    const ribbonW = bounds.usableW - meadowW - gap;
    const meadowRect: Rect = {
      x: bounds.usableX,
      y: bottomY,
      w: meadowW,
      h: bottomH,
    };
    const ribbonRect: Rect = {
      x: meadowRect.x + meadowRect.w + gap,
      y: bottomY,
      w: ribbonW,
      h: bottomH,
    };

    const lanes = buildSeiLaneModels(frame, palette);
    const cutStalled = isSeiCutStalled(frame);
    const cutActive = frame.tier2.active || frame.tier3.active;

    const laneAreaTop = drawPanelCard(
      ctx,
      highwayRect,
      '4 Parallel Data Lanes (150ms each)',
      frame.tier1.subtitle,
      frame.tier1.timing,
      frame.tier1.active || frame.tier2.active,
      palette,
      palette.cobalt,
      101,
    );

    this.registerHit(
      'sei-highway-header',
      {
        x: highwayRect.x,
        y: highwayRect.y,
        w: highwayRect.w,
        h: Math.max(24, laneAreaTop - highwayRect.y),
      },
      frame.tier1.inspect,
      frame.tier1.sealLabel,
    );

    const innerPadX = 10;
    const innerTop = laneAreaTop + 6;
    const innerBottom = highwayRect.y + highwayRect.h - 10;
    const innerH = Math.max(120, innerBottom - innerTop);

    const laneCount = Math.max(1, lanes.length);
    const laneGap = 6;
    const laneH = (innerH - laneGap * (laneCount - 1)) / laneCount;

    const tollW = clamp(Math.round(highwayRect.w * 0.25), 144, 212);
    const trackX = highwayRect.x + innerPadX + tollW + 8;
    const trackRight = highwayRect.x + highwayRect.w - innerPadX;
    const trackW = Math.max(120, trackRight - trackX);
    const beamX = trackX + Math.round(trackW * 0.72);
    const sliceZoneX = beamX + 12;
    const sliceZoneW = Math.max(54, trackRight - sliceZoneX - 4);

    for (let i = 0; i < lanes.length; i += 1) {
      const lane = lanes[i];
      if (lane === undefined) {
        continue;
      }
      const ly = innerTop + i * (laneH + laneGap);
      const tollRect: Rect = {
        x: highwayRect.x + innerPadX,
        y: ly,
        w: tollW,
        h: laneH,
      };
      const roadRect: Rect = {
        x: trackX,
        y: ly,
        w: trackW,
        h: laneH,
      };

      this.drawSeiHighwayLane(
        ctx,
        lane,
        tollRect,
        roadRect,
        beamX,
        sliceZoneX,
        sliceZoneW,
        cutStalled,
        cutActive,
        frame,
        palette,
        boilFrame,
      );

      if (i < lanes.length - 1) {
        const divY = ly + laneH + laneGap * 0.5;
        ctx.save();
        ctx.strokeStyle = hexToRgba(palette.inkMuted, 0.28);
        ctx.lineWidth = 1.2;
        ctx.setLineDash([7, 6]);
        ctx.beginPath();
        ctx.moveTo(trackX + 4, divY);
        ctx.lineTo(trackRight - 4, divY);
        ctx.stroke();
        ctx.restore();
      }
    }

    this.drawSeiCutBeam(
      ctx,
      beamX,
      trackX,
      trackRight,
      innerTop - 4,
      innerBottom + 2,
      lanes,
      innerTop,
      laneH,
      laneGap,
      cutStalled,
      cutActive,
      frame,
      palette,
    );

    this.drawSeiMergeChamber(
      ctx,
      chamberRect,
      lanes,
      innerTop,
      laneH,
      laneGap,
      cutStalled,
      frame,
      palette,
      boilFrame,
    );

    this.drawMeadowAndVoters(ctx, meadowRect, frame, palette, boilFrame);
    this.drawRibbonAndFooterPanel(ctx, ribbonRect, frame, palette, boilFrame);
  }

  private drawSeiHighwayLane(
    ctx: CanvasRenderingContext2D,
    lane: SeiLaneModel,
    tollRect: Rect,
    roadRect: Rect,
    beamX: number,
    sliceZoneX: number,
    sliceZoneW: number,
    cutStalled: boolean,
    cutActive: boolean,
    frame: ProtocolFrame,
    palette: ThemePalette,
    boilFrame: BoilFrame,
  ): void {
    const laneBg = lane.certified
      ? hexToRgba(lane.color, palette.isDark ? 0.1 : 0.08)
      : hexToRgba(palette.vermilion, palette.isDark ? 0.14 : 0.1);
    const laneBorder = lane.certified
      ? hexToRgba(lane.color, 0.45)
      : hexToRgba(palette.vermilion, 0.6);

    drawInkRoundedRect(ctx, tollRect.x, tollRect.y, tollRect.w, tollRect.h, 8, {
      fillStyle: hexToRgba(palette.surface, 0.96),
      strokeStyle: lane.producer.isLeader ? palette.cobalt : laneBorder,
      lineWidth: lane.producer.isLeader ? 1.7 : 1.15,
      wobble: 0.35,
      doublePass: false,
      seed: 200 + lane.index * 17,
    });

    const showCritter = tollRect.h >= 44;
    const critterSlotW = showCritter ? clamp(tollRect.h * 0.72, 34, 48) : 8;
    if (showCritter) {
      const critterScale = clamp((tollRect.h - 10) / 68, 0.42, 0.62);
      const cx = tollRect.x + critterSlotW * 0.52;
      const cy = tollRect.y + tollRect.h - 6;
      const nodPhase = lane.certified
        ? Math.sin(this.elapsedSeconds * 3.1 + lane.index * 1.1) * 0.35
        : 0;
      drawCritter(
        ctx,
        {
          x: cx,
          y: cy,
          role: lane.producer.isLeader ? 'proposer' : 'builder',
          species: 'red-panda',
          facing: 1,
          scale: critterScale,
          accentColor: lane.color,
          mood: drawProducerDriverMood(lane.producer, frame.tier1.active),
          nodPhase,
          flapPhase: this.elapsedSeconds * 2.2 + lane.index,
          builderProp: lane.producer.prop,
          lod: 'compact',
          boilFrame,
          seed: 310 + lane.index * 29,
          highlighted: lane.producer.isLeader,
        },
        palette,
      );
    }

    const textX = tollRect.x + critterSlotW + 4;
    const textW = Math.max(36, tollRect.x + tollRect.w - textX - 6);
    const midY = tollRect.y + tollRect.h * 0.5;

    ctx.save();
    ctx.font = `700 ${tollRect.h < 50 ? 9.5 : 10.5}px ${SANS_FONT}`;
    ctx.fillStyle = palette.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const nameY = tollRect.h >= 54 ? tollRect.y + 13 : midY - 8;
    ctx.fillText(truncateText(ctx, lane.producer.name, textW), textX, nameY);

    ctx.font = `600 8px ${MONO_FONT}`;
    ctx.fillStyle = palette.inkMuted;
    const metaLabel = lane.producer.isLeader
      ? `Lane ${lane.index + 1} · Cut Leader`
      : `Lane ${lane.index + 1} · 25% stake`;
    if (tollRect.h >= 54) {
      ctx.fillText(truncateText(ctx, metaLabel, textW), textX, midY);
    }
    ctx.restore();

    const badgeColor = toneColor(lane.statusTone, palette);
    const badgeY = tollRect.h >= 54 ? tollRect.y + tollRect.h - 13 : midY + 9;
    drawStenciledTag(
      ctx,
      textX,
      badgeY,
      truncateText(ctx, lane.statusBadge, textW - 10),
      palette,
      {
        align: 'left',
        fontSize: 7.4,
        paddingX: 4.5,
        paddingY: 1.5,
        bgColor: hexToRgba(badgeColor, palette.isDark ? 0.24 : 0.16),
        borderColor: badgeColor,
        textColor: readableToneColor(lane.statusTone, palette),
      },
    );

    this.registerHit(
      `sei-driver-${lane.producer.id}`,
      tollRect,
      lane.producer.inspect,
      lane.statusBadge,
    );

    drawInkRoundedRect(ctx, roadRect.x, roadRect.y + 3, roadRect.w, roadRect.h - 6, 8, {
      fillStyle: laneBg,
      strokeStyle: laneBorder,
      lineWidth: 1.05,
      wobble: 0.3,
      doublePass: false,
      ...(lane.certified ? {} : { dash: [5, 4] }),
      seed: 420 + lane.index * 19,
    });

    const roadMidY = roadRect.y + roadRect.h * 0.5;
    ctx.save();
    ctx.strokeStyle = hexToRgba(palette.inkMuted, 0.2);
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.moveTo(roadRect.x + 8, roadMidY);
    ctx.lineTo(beamX - 8, roadMidY);
    ctx.stroke();
    ctx.restore();

    const flowStart = roadRect.x + 10;
    const flowEnd = beamX - 16;
    const flowSpan = Math.max(40, flowEnd - flowStart);
    const carW = clamp(Math.round(flowSpan * 0.24), 48, 72);
    const carH = clamp(Math.round(roadRect.h * 0.56), 20, 30);
    const carCount = flowSpan >= 190 ? 3 : 2;
    const baseSpeed = lane.certified ? 0.26 : 0.13;

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(roadRect.x + 3, roadRect.y + 4, beamX - roadRect.x - 8, roadRect.h - 8, 6);
    ctx.clip();

    for (let c = 0; c < carCount; c += 1) {
      const phase =
        (this.elapsedSeconds * baseSpeed + c / carCount + lane.index * 0.19) % 1;
      const cx = flowStart - carW * 0.4 + phase * (flowSpan + carW * 0.5);
      const cy = roadMidY - carH * 0.5;
      const carFill = lane.certified
        ? hexToRgba(palette.surface, 0.96)
        : hexToRgba(palette.vermilion, 0.14);
      const carStroke = lane.certified ? palette.verdigris : palette.vermilion;

      drawInkRoundedRect(ctx, cx, cy, carW, carH, 7, {
        fillStyle: carFill,
        strokeStyle: carStroke,
        lineWidth: 1.35,
        wobble: 0.25,
        doublePass: false,
        ...(lane.certified ? {} : { dash: [4, 3] }),
        seed: 500 + lane.index * 31 + c * 7,
      });

      ctx.fillStyle = lane.certified ? lane.color : palette.vermilion;
      ctx.beginPath();
      ctx.roundRect(cx + 3, cy + 4, 4, carH - 8, 2);
      ctx.fill();

      ctx.fillStyle = hexToRgba(palette.ink, 0.72);
      ctx.beginPath();
      ctx.arc(cx + 12, cy + carH, 2.2, 0, Math.PI * 2);
      ctx.arc(cx + carW - 10, cy + carH, 2.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = `700 ${carH < 24 ? 7.2 : 8}px ${MONO_FONT}`;
      ctx.fillStyle = lane.certified
        ? readableToneColor('positive', palette)
        : readableToneColor('danger', palette);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const carLabel = lane.certified ? 'Stored ✓' : 'No proof';
      ctx.fillText(carLabel, cx + carW * 0.5 + 2, cy + carH * 0.5 + 0.5);
    }
    ctx.restore();

    const slicePillH = clamp(roadRect.h * 0.62, 22, 34);
    const slicePillY = roadMidY - slicePillH * 0.5;
    const sliceRect: Rect = {
      x: sliceZoneX,
      y: slicePillY,
      w: sliceZoneW,
      h: slicePillH,
    };

    const sliceTone: FrameTone = !lane.certified
      ? 'danger'
      : cutStalled
        ? 'warning'
        : cutActive
          ? 'positive'
          : 'accent';
    const sliceColor = toneColor(sliceTone, palette);
    const sliceHighlight = lane.certified && cutActive && !cutStalled;

    ctx.save();
    ctx.globalAlpha = spotlightAlpha(lane.certified || !cutActive);
    drawInkRoundedRect(
      ctx,
      sliceRect.x,
      sliceRect.y,
      sliceRect.w,
      sliceRect.h,
      7,
      {
        fillStyle: sliceHighlight
          ? hexToRgba(sliceColor, palette.isDark ? 0.26 : 0.18)
          : hexToRgba(palette.surface, 0.94),
        strokeStyle: sliceColor,
        lineWidth: sliceHighlight ? 1.7 : 1.15,
        wobble: 0.28,
        doublePass: false,
        ...(lane.certified ? {} : { dash: [4, 3] }),
        seed: 610 + lane.index * 23,
      },
    );

    ctx.font = `700 8px ${MONO_FONT}`;
    ctx.fillStyle = readableToneColor(sliceTone, palette);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const sliceText = !lane.certified ? 'SKIPPED' : lane.rangeText;
    ctx.fillText(
      truncateText(ctx, sliceText, sliceRect.w - 8),
      sliceRect.x + sliceRect.w * 0.5,
      sliceRect.y + sliceRect.h * 0.5 + 0.5,
    );
    ctx.restore();

    const laneTrackHit: Rect = {
      x: roadRect.x,
      y: roadRect.y,
      w: roadRect.w,
      h: roadRect.h,
    };
    this.registerHit(
      `sei-lane-track-${lane.index}`,
      laneTrackHit,
      lane.laneInspect,
      lane.rangeText,
    );
  }

  private drawSeiCutBeam(
    ctx: CanvasRenderingContext2D,
    beamX: number,
    minTagLeft: number,
    maxTagRight: number,
    topY: number,
    bottomY: number,
    lanes: readonly SeiLaneModel[],
    lanesTop: number,
    laneH: number,
    laneGap: number,
    cutStalled: boolean,
    cutActive: boolean,
    frame: ProtocolFrame,
    palette: ThemePalette,
  ): void {
    const beamTone: FrameTone = cutStalled
      ? 'warning'
      : cutActive
        ? 'positive'
        : 'accent';
    const beamColor = toneColor(beamTone, palette);
    const beamH = Math.max(40, bottomY - topY);

    ctx.save();
    const glowW = cutActive ? 18 : 11;
    const beamGrad = ctx.createLinearGradient(
      beamX - glowW,
      topY,
      beamX + glowW,
      topY,
    );
    beamGrad.addColorStop(0, hexToRgba(beamColor, 0));
    beamGrad.addColorStop(0.5, hexToRgba(beamColor, cutActive ? 0.34 : 0.16));
    beamGrad.addColorStop(1, hexToRgba(beamColor, 0));
    ctx.fillStyle = beamGrad;
    ctx.fillRect(beamX - glowW, topY, glowW * 2, beamH);

    ctx.strokeStyle = beamColor;
    ctx.lineWidth = cutActive ? 2.6 : 1.9;
    if (cutStalled) {
      ctx.setLineDash([6, 5]);
    }
    ctx.beginPath();
    ctx.moveTo(beamX, topY + 14);
    ctx.lineTo(beamX, bottomY);
    ctx.stroke();
    ctx.setLineDash([]);

    const scanY =
      topY + 18 + ((this.elapsedSeconds * 0.42) % 1) * Math.max(20, beamH - 24);
    ctx.fillStyle = beamColor;
    ctx.beginPath();
    ctx.arc(beamX, scanY, cutActive ? 4.2 : 3.2, 0, Math.PI * 2);
    ctx.fill();

    for (let i = 0; i < lanes.length; i += 1) {
      const lane = lanes[i];
      if (lane === undefined) {
        continue;
      }
      const cy = lanesTop + i * (laneH + laneGap) + laneH * 0.5;
      ctx.beginPath();
      ctx.arc(beamX, cy, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = lane.certified ? beamColor : palette.surface;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = lane.certified ? palette.ink : palette.vermilion;
      ctx.stroke();
    }
    ctx.restore();

    const headerLabel = cutStalled
      ? 'Leader Stalled · Lanes Still Running!'
      : `${extractSeiCutLabel(frame)} · 2/3+ Votes`;
    ctx.save();
    ctx.font = `700 8.2px ${MONO_FONT}`;
    const estHalfW = Math.ceil(ctx.measureText(headerLabel).width * 0.5) + 10;
    ctx.restore();
    const clampedTagX = clamp(
      beamX,
      minTagLeft + estHalfW,
      Math.max(minTagLeft + estHalfW, maxTagRight - estHalfW),
    );
    const tagMetrics = drawStenciledTag(
      ctx,
      clampedTagX,
      topY + 6,
      headerLabel,
      palette,
      {
        align: 'center',
        fontSize: 8.2,
        paddingX: 7,
        paddingY: 2.5,
        bgColor: cutStalled
          ? hexToRgba(palette.ochre, 0.94)
          : hexToRgba(beamColor, 0.94),
        borderColor: palette.ink,
        textColor: contrastInkFor(cutStalled ? palette.ochre : beamColor, palette),
      },
    );

    const beamHitRect: Rect = {
      x: Math.min(beamX - 14, clampedTagX - tagMetrics.width * 0.5),
      y: topY - 4,
      w: Math.max(28, tagMetrics.width),
      h: beamH + 8,
    };
    this.registerHit(
      'sei-cut-beam',
      beamHitRect,
      frame.tier2.inspect,
      cutStalled ? 'LEADER STALLED' : frame.tier3.sealLabel,
    );
  }

  private drawSeiMergeChamber(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    lanes: readonly SeiLaneModel[],
    lanesTop: number,
    laneH: number,
    laneGap: number,
    cutStalled: boolean,
    frame: ProtocolFrame,
    palette: ThemePalette,
    boilFrame: BoilFrame,
  ): void {
    const chamberTone = frame.tier3.sealTone;
    const chamberAccent = toneColor(chamberTone, palette);

    const contentTop = drawPanelCard(
      ctx,
      rect,
      'Ordered Merge & Execution',
      cutStalled ? 'Lanes keep saving data for next cut' : 'Merges lanes by fee tip & runs in parallel',
      frame.tier3.timing,
      frame.tier3.active,
      palette,
      chamberAccent,
      680,
    );

    for (let i = 0; i < lanes.length; i += 1) {
      const lane = lanes[i];
      if (lane === undefined || !lane.certified || cutStalled) {
        continue;
      }
      const cy = lanesTop + i * (laneH + laneGap) + laneH * 0.5;
      const targetY = clamp(cy, contentTop + 14, rect.y + rect.h - 24);
      drawInkPath(
        ctx,
        [
          { x: rect.x - 12, y: cy },
          { x: rect.x - 5, y: (cy + targetY) * 0.5 },
          { x: rect.x + 2, y: targetY },
        ],
        {
          strokeStyle: hexToRgba(chamberAccent, frame.tier3.active ? 0.65 : 0.34),
          lineWidth: frame.tier3.active ? 1.8 : 1.2,
          wobble: 0.3,
          doublePass: false,
          seed: 695 + i * 7,
        },
      );
    }

    const padX = 11;
    const innerW = rect.w - padX * 2;
    let cursorY = contentTop + 8;

    const meters = frame.tier3.meters.slice(0, 2);
    const meterH = clamp(Math.round((rect.h - (cursorY - rect.y)) * 0.19), 26, 36);
    for (let i = 0; i < meters.length; i += 1) {
      const meter = meters[i];
      if (meter === undefined) {
        continue;
      }
      drawCompactMeter(
        ctx,
        rect.x + padX,
        cursorY,
        innerW,
        meterH,
        normalizeMeter(meter),
        palette,
        710 + i * 19,
      );
      cursorY += meterH + 10;
    }

    const remainingH = rect.y + rect.h - cursorY - 10;
    const sealR = clamp(Math.min(remainingH * 0.34, innerW * 0.19), 20, 31);
    const showInspector = remainingH >= 66 && innerW >= 150;
    const sealX = showInspector
      ? rect.x + rect.w * 0.34
      : rect.x + rect.w * 0.5;
    const sealY = cursorY + remainingH * 0.52;

    const sealPulse =
      this.verdictFlashTimer > 0
        ? clamp(1 - this.verdictFlashTimer, 0, 1)
        : frame.tier3.active
          ? (Math.sin(this.elapsedSeconds * 3.6) + 1) * 0.22
          : 0;

    drawWaxSeal(
      ctx,
      sealX,
      sealY,
      sealR,
      frame.tier3.sealLabel,
      chamberAccent,
      palette,
      sealPulse,
    );

    if (showInspector) {
      const critterScale = clamp(remainingH / 108, 0.5, 0.72);
      const critterX = rect.x + rect.w * 0.72;
      const critterY = rect.y + rect.h - 14;
      drawCritter(
        ctx,
        {
          x: critterX,
          y: critterY,
          role: 'ptc',
          species: 'red-panda',
          facing: -1,
          scale: critterScale,
          accentColor: chamberAccent,
          mood: cutStalled
            ? 'worried'
            : frame.tier3.active
              ? 'celebrate'
              : 'happy',
          nodPhase: Math.sin(this.elapsedSeconds * 2.8) * 0.4,
          ptcSign: frame.tier3.inspectorSign,
          lod: critterScale < 0.6 ? 'compact' : 'full',
          boilFrame,
          seed: 745,
        },
        palette,
      );
    }

    this.registerHit(
      'sei-merge-chamber',
      rect,
      frame.tier3.inspect,
      frame.tier3.sealLabel,
    );
  }

  private drawSolanaDesktop(
    ctx: CanvasRenderingContext2D,
    bounds: SafeBounds,
    frame: ProtocolFrame,
    palette: ThemePalette,
    boilFrame: BoilFrame,
  ): void {
    const gap = 12;
    const topH = Math.round((bounds.usableH - gap) * 0.64);
    const bottomH = bounds.usableH - topH - gap;
    const topY = bounds.usableY;
    const bottomY = topY + topH + gap;

    const hubW = Math.round((bounds.usableW - gap) * 0.28);
    const tracksW = bounds.usableW - hubW - gap;
    const hubRect: Rect = {
      x: bounds.usableX,
      y: topY,
      w: hubW,
      h: topH,
    };
    const tracksRect: Rect = {
      x: hubRect.x + hubRect.w + gap,
      y: topY,
      w: tracksW,
      h: topH,
    };

    const meadowW = Math.round((bounds.usableW - gap) * 0.36);
    const ribbonW = bounds.usableW - meadowW - gap;
    const meadowRect: Rect = {
      x: bounds.usableX,
      y: bottomY,
      w: meadowW,
      h: bottomH,
    };
    const ribbonRect: Rect = {
      x: meadowRect.x + meadowRect.w + gap,
      y: bottomY,
      w: ribbonW,
      h: bottomH,
    };

    const blasterOrigin = this.drawSolanaLeaderHub(
      ctx,
      hubRect,
      frame,
      palette,
      boilFrame,
    );
    const trackEntries = this.drawSolanaVotorTracks(
      ctx,
      tracksRect,
      frame,
      palette,
      boilFrame,
    );

    this.drawSolanaFanOutPulses(
      ctx,
      blasterOrigin,
      trackEntries,
      frame,
      palette,
    );

    this.drawMeadowAndVoters(ctx, meadowRect, frame, palette, boilFrame);
    this.drawRibbonAndFooterPanel(ctx, ribbonRect, frame, palette, boilFrame);
  }

  private drawSolanaLeaderHub(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    palette: ThemePalette,
    boilFrame: BoilFrame,
  ): { readonly x: number; readonly y: number } {
    const leader =
      frame.producers.find((p) => p.isLeader) ?? frame.producers[0];
    const peers = frame.producers.filter((p) => p !== leader);
    const hubActive = frame.tier1.active || frame.tier2.active;

    const contentTop = drawPanelCard(
      ctx,
      rect,
      'Leader & 64 Data Pieces (Rotor)',
      frame.tier1.cardHeadline,
      frame.tier1.timing,
      hubActive,
      palette,
      palette.cobalt,
      801,
    );

    this.registerHit(
      'sol-hub-header',
      {
        x: rect.x,
        y: rect.y,
        w: rect.w,
        h: Math.max(24, contentTop - rect.y),
      },
      frame.tier1.inspect,
      frame.tier1.sealLabel,
    );

    const padX = 10;
    const innerW = rect.w - padX * 2;
    const winY = contentTop + 6;
    const winH = 22;
    const windowCells = frame.tier4.footerCells.slice(0, 4);
    const cellGap = 5;
    const cellW =
      windowCells.length > 0
        ? (innerW - cellGap * (windowCells.length - 1)) / windowCells.length
        : innerW;

    for (let i = 0; i < windowCells.length; i += 1) {
      const cell = windowCells[i];
      if (cell === undefined) {
        continue;
      }
      const cx = rect.x + padX + i * (cellW + cellGap);
      const isNow = cell.badge === 'NOW' || cell.badge === 'LIVE' || cell.tone === 'accent';
      const cellColor = toneColor(cell.tone, palette);
      drawInkRoundedRect(ctx, cx, winY, cellW, winH, 5, {
        fillStyle: isNow
          ? hexToRgba(palette.cobalt, palette.isDark ? 0.28 : 0.18)
          : hexToRgba(palette.surfaceAlt, 0.72),
        strokeStyle: isNow ? palette.cobalt : hexToRgba(cellColor, 0.55),
        lineWidth: isNow ? 1.6 : 1,
        wobble: 0.2,
        doublePass: false,
        seed: 820 + i * 11,
      });

      ctx.save();
      ctx.font = `700 8px ${MONO_FONT}`;
      ctx.fillStyle = isNow ? palette.ink : palette.inkSoft;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        cellW >= 46 ? `Slot ${i + 1}` : `S${i + 1}`,
        cx + cellW * 0.5,
        winY + winH * 0.5 + 0.5,
      );
      ctx.restore();

      this.registerHit(
        `sol-hub-win-${cell.id}`,
        { x: cx, y: winY, w: cellW, h: winH },
        cell.inspect,
        cell.badge,
      );
    }

    const rotorH = 34;
    const peerRowH = rect.h >= 270 ? 52 : 36;
    const leaderTop = winY + winH + 6;
    const leaderH = Math.max(
      62,
      rect.y + rect.h - leaderTop - rotorH - peerRowH - 22,
    );
    const leaderRect: Rect = {
      x: rect.x + padX,
      y: leaderTop,
      w: innerW,
      h: leaderH,
    };

    if (leader !== undefined) {
      const leaderColor = getBuilderColor(palette, leader.colorKey);
      const leaderMood: CritterMood =
        frame.tier1.proposerMood === 'alert'
          ? 'worried'
          : frame.tier1.proposerMood === 'happy'
            ? 'happy'
            : 'idle';
      const centerX = leaderRect.x + leaderRect.w * 0.34;
      const footY = leaderRect.y + leaderRect.h - 6;

      if (hubActive && !leader.isFaulty) {
        const ringPulse = (this.elapsedSeconds * 1.1) % 1;
        ctx.save();
        ctx.strokeStyle = hexToRgba(palette.cobalt, (1 - ringPulse) * 0.45);
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(
          centerX + 12,
          footY - leaderRect.h * 0.42,
          14 + ringPulse * 24,
          -Math.PI * 0.35,
          Math.PI * 0.35,
        );
        ctx.stroke();
        ctx.restore();
      }

      if (leaderRect.h >= 54) {
        const leaderScale = clamp((leaderRect.h - 8) / 76, 0.56, 0.88);
        drawCritter(
          ctx,
          {
            x: centerX,
            y: footY,
            role: 'proposer',
            species: 'shiba',
            facing: 1,
            scale: leaderScale,
            accentColor: leaderColor,
            mood: leaderMood,
            nodPhase: Math.sin(this.elapsedSeconds * 2.8) * 0.35,
            flapPhase: this.elapsedSeconds * 3.1,
            lod: leaderScale < 0.64 ? 'compact' : 'full',
            boilFrame,
            seed: 855,
            highlighted: true,
          },
          palette,
        );
      }

      const infoX = leaderRect.x + leaderRect.w * 0.54;
      const infoW = Math.max(54, leaderRect.x + leaderRect.w - infoX - 2);
      ctx.save();
      ctx.font = `700 11px ${SANS_FONT}`;
      ctx.fillStyle = palette.ink;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        truncateText(ctx, leader.name, infoW),
        infoX,
        leaderRect.y + leaderRect.h * 0.28,
      );

      ctx.font = `600 8.5px ${MONO_FONT}`;
      ctx.fillStyle = palette.inkMuted;
      ctx.fillText(
        truncateText(ctx, leader.sublabel, infoW),
        infoX,
        leaderRect.y + leaderRect.h * 0.5,
      );
      ctx.restore();

      const badgeTone = leader.isFaulty ? 'danger' : 'accent';
      const badgeColor = toneColor(badgeTone, palette);
      drawStenciledTag(
        ctx,
        infoX,
        leaderRect.y + leaderRect.h * 0.76,
        truncateText(ctx, leader.metricLeft, infoW - 8),
        palette,
        {
          align: 'left',
          fontSize: 7.5,
          paddingX: 5,
          paddingY: 2,
          bgColor: hexToRgba(badgeColor, palette.isDark ? 0.26 : 0.16),
          borderColor: badgeColor,
          textColor: readableToneColor(badgeTone, palette),
        },
      );

      this.registerHit(
        `sol-leader-${leader.id}`,
        leaderRect,
        leader.inspect,
        leader.metricLeft,
      );
    }

    const rotorY = leaderRect.y + leaderRect.h + 6;
    const rotorRect: Rect = {
      x: rect.x + padX,
      y: rotorY,
      w: innerW,
      h: rotorH,
    };
    drawCompactMeter(
      ctx,
      rotorRect.x,
      rotorRect.y,
      rotorRect.w,
      rotorRect.h,
      normalizeMeter(frame.tier2.topMeter),
      palette,
      880,
    );
    this.registerHit(
      'sol-rotor-gauge',
      rotorRect,
      frame.tier2.inspect,
      frame.tier2.topBadge?.text ?? frame.tier2.topMeter.valueText,
    );

    const peersY = rotorRect.y + rotorRect.h + 8;
    const peerGap = 5;
    const peerW =
      peers.length > 0
        ? (innerW - peerGap * (peers.length - 1)) / peers.length
        : innerW;
    const showPeerCritter = peerRowH >= 44 && peerW >= 54;

    for (let i = 0; i < peers.length; i += 1) {
      const peer = peers[i];
      if (peer === undefined) {
        continue;
      }
      const px = rect.x + padX + i * (peerW + peerGap);
      const peerRect: Rect = {
        x: px,
        y: peersY,
        w: peerW,
        h: peerRowH,
      };
      const peerColor = getBuilderColor(palette, peer.colorKey);
      drawInkRoundedRect(ctx, peerRect.x, peerRect.y, peerRect.w, peerRect.h, 7, {
        fillStyle: peer.isFaulty
          ? hexToRgba(palette.vermilion, 0.12)
          : hexToRgba(palette.surface, 0.92),
        strokeStyle: peer.isFaulty
          ? palette.vermilion
          : hexToRgba(peerColor, 0.55),
        lineWidth: 1.05,
        wobble: 0.25,
        doublePass: false,
        seed: 910 + i * 17,
      });

      if (showPeerCritter) {
        drawCritter(
          ctx,
          {
            x: peerRect.x + peerRect.w * 0.5,
            y: peerRect.y + peerRect.h - 14,
            role: 'builder',
            species: 'shiba',
            facing: 1,
            scale: 0.38,
            accentColor: peerColor,
            mood: peer.isFaulty ? 'worried' : 'idle',
            nodPhase: Math.sin(this.elapsedSeconds * 2.2 + i) * 0.2,
            lod: 'compact',
            boilFrame,
            seed: 940 + i * 13,
          },
          palette,
        );
      }

      ctx.save();
      ctx.font = `700 7.4px ${MONO_FONT}`;
      ctx.fillStyle = peer.isFaulty
        ? readableToneColor('danger', palette)
        : palette.inkSoft;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const labelY = showPeerCritter
        ? peerRect.y + peerRect.h - 7
        : peerRect.y + peerRect.h * 0.36;
      ctx.fillText(
        truncateText(ctx, peer.name, peerRect.w - 6),
        peerRect.x + peerRect.w * 0.5,
        labelY,
      );
      if (!showPeerCritter) {
        ctx.font = `600 7px ${MONO_FONT}`;
        ctx.fillStyle = palette.inkMuted;
        ctx.fillText(
          peer.metricRight,
          peerRect.x + peerRect.w * 0.5,
          peerRect.y + peerRect.h * 0.72,
        );
      }
      ctx.restore();

      this.registerHit(
        `sol-peer-${peer.id}`,
        peerRect,
        peer.inspect,
        peer.metricLeft,
      );
    }

    return {
      x: rect.x + rect.w - 6,
      y: leaderRect.y + leaderRect.h * 0.55,
    };
  }

  private drawSolanaVotorTracks(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    palette: ThemePalette,
    boilFrame: BoilFrame,
  ): readonly { readonly x: number; readonly y: number; readonly id: 'fast' | 'slow' | 'fallback'; readonly active: boolean }[] {
    const contentTop = drawPanelCard(
      ctx,
      rect,
      'Dual-Path Voting Race (Votor)',
      frame.tier3.subtitle,
      frame.tier3.timing,
      frame.tier3.active,
      palette,
      toneColor(frame.tier3.sealTone, palette),
      1001,
    );

    const tracks = buildSolanaTracks(frame);
    const padX = 12;
    const innerTop = contentTop + 8;
    const innerH = Math.max(120, rect.y + rect.h - innerTop - 10);
    const trackGap = 10;
    const trackH = (innerH - trackGap * 2) / 3;
    const innerW = rect.w - padX * 2;
    const entries: { readonly x: number; readonly y: number; readonly id: 'fast' | 'slow' | 'fallback'; readonly active: boolean }[] = [];

    for (let i = 0; i < tracks.length; i += 1) {
      const track = tracks[i];
      if (track === undefined) {
        continue;
      }
      const ty = innerTop + i * (trackH + trackGap);
      const trackRect: Rect = {
        x: rect.x + padX,
        y: ty,
        w: innerW,
        h: trackH,
      };
      entries.push({
        x: trackRect.x + 8,
        y: trackRect.y + trackRect.h * 0.55,
        id: track.id,
        active: track.active,
      });

      this.drawSingleSolanaRaceTrack(
        ctx,
        track,
        trackRect,
        palette,
        boilFrame,
      );
    }

    return entries;
  }

  private drawSingleSolanaRaceTrack(
    ctx: CanvasRenderingContext2D,
    track: SolanaVotorTrackModel,
    rect: Rect,
    palette: ThemePalette,
    boilFrame: BoilFrame,
  ): void {
    const accent = toneColor(track.tone, palette);
    const alpha = track.bypassed ? 0.56 : spotlightAlpha(track.active || track.won);

    ctx.save();
    ctx.globalAlpha = alpha;

    if (track.won) {
      ctx.fillStyle = hexToRgba(accent, palette.isDark ? 0.16 : 0.1);
      ctx.beginPath();
      ctx.roundRect(rect.x - 2, rect.y - 2, rect.w + 4, rect.h + 4, 11);
      ctx.fill();
    }

    drawInkRoundedRect(ctx, rect.x, rect.y, rect.w, rect.h, 9, {
      fillStyle: hexToRgba(palette.surface, 0.95),
      strokeStyle:
        track.won || track.active
          ? accent
          : hexToRgba(palette.inkMuted, 0.35),
      lineWidth: track.won ? 2.1 : track.active ? 1.6 : 1.1,
      wobble: 0.35,
      doublePass: false,
      seed: 1050 + hashSeed(track.id),
    });

    const headerY = rect.y + 13;
    const badgeMetrics = drawStenciledTag(
      ctx,
      rect.x + rect.w - 8,
      headerY,
      track.badge,
      palette,
      {
        align: 'right',
        fontSize: 7.8,
        paddingX: 5.5,
        paddingY: 1.8,
        bgColor: hexToRgba(accent, palette.isDark ? 0.26 : 0.16),
        borderColor: accent,
        textColor: readableToneColor(track.tone, palette),
      },
    );

    ctx.font = `700 9.5px ${SANS_FONT}`;
    ctx.fillStyle = track.won || track.active ? palette.ink : palette.inkSoft;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const titleMaxW = Math.max(60, rect.w - badgeMetrics.width - 28);
    ctx.fillText(
      truncateText(ctx, track.title, titleMaxW),
      rect.x + 10,
      headerY + 0.5,
    );

    const sealReserve = rect.h >= 62 ? 54 : 38;
    const laneX = rect.x + 10;
    const laneW = Math.max(100, rect.w - sealReserve - 20);
    const barY = rect.y + 26;
    const barH = clamp(rect.h - 42, 14, 24);

    if (track.id === 'slow') {
      const stageGap = 12;
      const stageW = (laneW - stageGap) * 0.5;
      this.drawRaceBar(
        ctx,
        laneX,
        barY,
        stageW,
        barH,
        track.primaryPct,
        0.6,
        '60% ROUND 1',
        track.bypassed ? palette.taupe : palette.cobalt,
        palette,
        1111,
      );

      const batonX = laneX + stageW + stageGap * 0.5;
      const batonMidY = barY + barH * 0.5;
      ctx.fillStyle =
        !track.bypassed && track.primaryPct >= 0.6
          ? palette.verdigris
          : palette.inkMuted;
      ctx.beginPath();
      ctx.moveTo(batonX - 3, batonMidY - 4);
      ctx.lineTo(batonX + 4, batonMidY);
      ctx.lineTo(batonX - 3, batonMidY + 4);
      ctx.closePath();
      ctx.fill();

      this.drawRaceBar(
        ctx,
        laneX + stageW + stageGap,
        barY,
        stageW,
        barH,
        track.secondaryPct,
        0.6,
        '60% FINAL',
        track.bypassed ? palette.taupe : accent,
        palette,
        1123,
      );
    } else if (track.id === 'fallback') {
      this.drawRaceBar(
        ctx,
        laneX,
        barY,
        laneW,
        barH,
        track.primaryPct,
        0.6,
        track.thresholdLabel,
        accent,
        palette,
        1141,
        0.4,
        '40% FALLBACK',
      );
    } else {
      this.drawRaceBar(
        ctx,
        laneX,
        barY,
        laneW,
        barH,
        track.primaryPct,
        track.thresholdPct,
        track.thresholdLabel,
        accent,
        palette,
        1153,
      );

      if (!track.bypassed && track.primaryPct > 0.04 && rect.h >= 64) {
        const sprinterX = clamp(
          laneX + laneW * track.primaryPct,
          laneX + 14,
          laneX + laneW - 10,
        );
        drawCritter(
          ctx,
          {
            x: sprinterX,
            y: barY + barH - 2,
            role: 'hauler',
            species: 'shiba',
            facing: 1,
            scale: clamp(barH / 58, 0.28, 0.36),
            accentColor: accent,
            mood: track.won ? 'celebrate' : 'determined',
            walkPhase: this.elapsedSeconds * 9,
            lod: 'compact',
            boilFrame,
            seed: 1177,
          },
          palette,
        );
      }
    }

    ctx.font = `600 8px ${MONO_FONT}`;
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(
      truncateText(ctx, track.detailText, laneW),
      laneX,
      rect.y + rect.h - 4,
    );

    const sealCenterX = rect.x + rect.w - sealReserve * 0.5 - 4;
    const sealCenterY = barY + barH * 0.5 + 2;
    const sealR = clamp(Math.min(sealReserve * 0.36, rect.h * 0.24), 14, 21);

    if (track.sealLabel !== null) {
      const pulse =
        this.verdictFlashTimer > 0
          ? clamp(1 - this.verdictFlashTimer, 0, 1)
          : (Math.sin(this.elapsedSeconds * 4) + 1) * 0.22;
      drawWaxSeal(
        ctx,
        sealCenterX,
        sealCenterY,
        sealR,
        track.sealLabel,
        accent,
        palette,
        pulse,
      );
    } else {
      ctx.strokeStyle = hexToRgba(palette.inkMuted, 0.32);
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(sealCenterX, sealCenterY, sealR * 0.85, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = `700 7.2px ${MONO_FONT}`;
      ctx.fillStyle = palette.inkMuted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        track.bypassed ? 'SKIP' : 'WAIT',
        sealCenterX,
        sealCenterY + 0.5,
      );
    }

    ctx.restore();

    this.registerHit(
      `sol-track-${track.id}`,
      rect,
      track.inspect,
      track.badge,
    );
  }

  private drawRaceBar(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    fillFraction: number,
    thresholdFraction: number,
    thresholdLabel: string,
    color: string,
    palette: ThemePalette,
    seed: number,
    secondaryThreshold?: number,
    secondaryLabel?: string,
  ): void {
    const pct = clamp(fillFraction, 0, 1);

    ctx.save();
    ctx.fillStyle = hexToRgba(palette.inkMuted, palette.isDark ? 0.22 : 0.12);
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 5);
    ctx.fill();

    const fillW = Math.max(0, w * pct);
    if (fillW > 1) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 5);
      ctx.clip();
      drawDitherRect(ctx, x, y, fillW, h, color, 0.86);
      ctx.restore();
    }

    drawInkRoundedRect(ctx, x, y, w, h, 5, {
      strokeStyle: hexToRgba(palette.inkSoft, 0.42),
      lineWidth: 1,
      wobble: 0.24,
      doublePass: false,
      seed,
    });

    if (secondaryThreshold !== undefined) {
      const sx = x + w * clamp(secondaryThreshold, 0, 1);
      ctx.strokeStyle = hexToRgba(palette.ochre, 0.9);
      ctx.lineWidth = 1.4;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(sx, y - 2);
      ctx.lineTo(sx, y + h + 2);
      ctx.stroke();
      ctx.setLineDash([]);

      if (secondaryLabel !== undefined && w >= 160) {
        ctx.font = `700 7px ${MONO_FONT}`;
        ctx.fillStyle = palette.inkSoft;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(secondaryLabel, sx - 4, y + h * 0.5 + 0.5);
      }
    }

    const tx = x + w * clamp(thresholdFraction, 0, 1);
    ctx.strokeStyle = palette.ink;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(tx, y - 2.5);
    ctx.lineTo(tx, y + h + 2.5);
    ctx.stroke();

    if (w >= 96) {
      ctx.font = `700 7.4px ${MONO_FONT}`;
      ctx.fillStyle = palette.ink;
      const placeLeft = thresholdFraction > 0.72;
      ctx.textAlign = placeLeft ? 'right' : 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        thresholdLabel,
        placeLeft ? tx - 4 : tx + 4,
        y + h * 0.5 + 0.5,
      );
    }

    ctx.restore();
  }

  private drawSolanaFanOutPulses(
    ctx: CanvasRenderingContext2D,
    origin: { readonly x: number; readonly y: number },
    targets: readonly { readonly x: number; readonly y: number; readonly id: 'fast' | 'slow' | 'fallback'; readonly active: boolean }[],
    frame: ProtocolFrame,
    palette: ThemePalette,
  ): void {
    const isShredPhase = frame.visualTimeMs < 4_200;
    const shredPackets = frame.flyingPackets.filter(
      (p) => p.kind === 'envelope' || p.kind === 'parcel',
    );
    const votePackets = frame.flyingPackets.filter((p) => p.kind === 'vote');

    if (isShredPhase || shredPackets.length > 0) {
      const baseT =
        shredPackets[0]?.progress ?? ((this.elapsedSeconds * 0.55) % 1);
      for (let i = 0; i < targets.length; i += 1) {
        const target = targets[i];
        if (target === undefined) {
          continue;
        }
        const staggeredT = (baseT + i * 0.18) % 1;
        drawFlyingPulse(
          ctx,
          origin.x,
          origin.y,
          target.x,
          target.y,
          staggeredT,
          i === 0 ? palette.verdigris : i === 1 ? palette.cobalt : palette.ochre,
          palette,
          i === 0 ? '32/64 Pieces' : undefined,
          16 + i * 6,
        );
      }
    }

    for (const pkt of votePackets) {
      const activeTarget =
        targets.find((t) => t.active) ?? targets[0];
      if (activeTarget === undefined) {
        continue;
      }
      drawFlyingPulse(
        ctx,
        origin.x,
        origin.y + 38,
        activeTarget.x,
        activeTarget.y,
        pkt.progress,
        getBuilderColor(palette, pkt.colorKey),
        palette,
        pkt.label,
        18,
      );
    }
  }

  private drawMeadowAndVoters(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    palette: ThemePalette,
    boilFrame: BoilFrame,
  ): void {
    const contentTop = drawPanelCard(
      ctx,
      rect,
      frame.voters.title,
      '',
      frame.voters.badgeText,
      frame.voters.active,
      palette,
      palette.cobalt,
      1201,
    );

    const innerY = contentTop + 2;
    const innerH = Math.max(42, rect.y + rect.h - innerY - 4);
    const keeperW = Math.round(rect.w * 0.52);
    const committeeX = rect.x + keeperW + 4;
    const committeeW = Math.max(60, rect.x + rect.w - committeeX - 8);

    const keeperSubRect: Rect = {
      x: rect.x + 6,
      y: innerY,
      w: Math.max(80, keeperW - 8),
      h: innerH,
    };
    this.drawKeeperAndReeds(ctx, keeperSubRect, frame, palette, boilFrame);

    const committeeRect: Rect = {
      x: committeeX,
      y: innerY + 2,
      w: committeeW,
      h: Math.max(36, innerH - 6),
    };

    drawInkRoundedRect(
      ctx,
      committeeRect.x,
      committeeRect.y,
      committeeRect.w,
      committeeRect.h,
      8,
      {
        fillStyle: hexToRgba(palette.surfaceAlt, palette.isDark ? 0.34 : 0.44),
        strokeStyle: frame.voters.active
          ? hexToRgba(palette.cobalt, 0.55)
          : hexToRgba(palette.inkMuted, 0.28),
        lineWidth: 1.1,
        wobble: 0.3,
        doublePass: false,
        seed: 1234,
      },
    );

    const voterCount = 4;
    const stepX = committeeRect.w / (voterCount + 0.4);
    const voterScale = clamp(committeeRect.h / 98, 0.38, 0.56);
    const voterY = committeeRect.y + committeeRect.h - 10;

    if (committeeRect.h >= 42) {
      for (let i = 0; i < voterCount; i += 1) {
        const vx = committeeRect.x + stepX * (i + 0.7);
        const nodPhase = frame.voters.nodding
          ? this.elapsedSeconds * 5.2 + i * 0.45
          : Math.sin(this.elapsedSeconds * 1.6 + i) * 0.14;
        drawCritter(
          ctx,
          {
            x: vx,
            y: voterY,
            role: 'attester',
            species: frame.mascotSpecies,
            facing: -1,
            scale: voterScale,
            accentColor: palette.cobalt,
            mood: frame.voters.mood,
            nodPhase,
            lod: 'compact',
            boilFrame,
            seed: 1260 + i * 23,
          },
          palette,
        );
      }
    }

    this.registerHit(
      'highway-voters-committee',
      committeeRect,
      frame.voters.inspect,
      frame.voters.badgeText,
    );
  }

  private drawRibbonAndFooterPanel(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    palette: ThemePalette,
    _boilFrame: BoilFrame,
  ): void {
    const contentTop = drawPanelCard(
      ctx,
      rect,
      frame.tier4.title,
      frame.tier4.subtitle,
      frame.realCadenceTag,
      frame.tier4.active,
      palette,
      palette.cobalt,
      1301,
    );

    const padX = 10;
    const innerW = rect.w - padX * 2;
    const availH = Math.max(64, rect.y + rect.h - contentTop - 10);
    const rowGap = 8;
    const ribbonH = Math.max(28, Math.round((availH - rowGap) * 0.44));
    const footerH = Math.max(30, availH - ribbonH - rowGap);
    const ribbonY = contentTop + 5;
    const footerY = ribbonY + ribbonH + rowGap;

    this.drawRibbonRow(
      ctx,
      { x: rect.x + padX, y: ribbonY, w: innerW, h: ribbonH },
      frame.tier4.ribbon,
      palette,
    );

    this.drawFooterCellsRow(
      ctx,
      { x: rect.x + padX, y: footerY, w: innerW, h: footerH },
      frame.tier4.footerCells,
      palette,
    );
  }

  private drawRibbonRow(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    ribbon: readonly ProtocolRibbonBlock[],
    palette: ThemePalette,
  ): void {
    if (ribbon.length === 0) {
      return;
    }
    const gap = 7;
    const itemW = (rect.w - gap * (ribbon.length - 1)) / ribbon.length;
    const midY = rect.y + rect.h * 0.5;

    ctx.save();
    ctx.strokeStyle = hexToRgba(palette.inkMuted, 0.34);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(rect.x + 8, midY);
    ctx.lineTo(rect.x + rect.w - 8, midY);
    ctx.stroke();
    ctx.restore();

    for (let i = 0; i < ribbon.length; i += 1) {
      const block = ribbon[i];
      if (block === undefined) {
        continue;
      }
      const bx = rect.x + i * (itemW + gap);
      const blockRect: Rect = { x: bx, y: rect.y, w: itemW, h: rect.h };
      const color = toneColor(block.tone, palette);

      drawInkRoundedRect(ctx, bx, rect.y, itemW, rect.h, 7, {
        fillStyle: block.isCurrent
          ? hexToRgba(color, palette.isDark ? 0.24 : 0.16)
          : block.isOrphaned || block.isSplitEmpty
            ? hexToRgba(palette.ochre, 0.12)
            : hexToRgba(palette.surface, 0.96),
        strokeStyle: block.isCurrent ? color : hexToRgba(color, 0.65),
        lineWidth: block.isCurrent ? 1.85 : 1.15,
        wobble: 0.25,
        doublePass: false,
        ...(block.isOrphaned || block.isSplitEmpty ? { dash: [4, 3] } : {}),
        seed: 1400 + i * 19,
      });

      ctx.save();
      ctx.font = `700 ${rect.h < 34 ? 8.2 : 9.2}px ${MONO_FONT}`;
      ctx.fillStyle = palette.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        truncateText(ctx, block.label, itemW - 8),
        bx + itemW * 0.5,
        rect.y + rect.h * 0.34,
      );

      ctx.font = `700 ${rect.h < 34 ? 7.2 : 8}px ${MONO_FONT}`;
      ctx.fillStyle = readableToneColor(block.tone, palette);
      ctx.fillText(
        truncateText(ctx, block.badge, itemW - 8),
        bx + itemW * 0.5,
        rect.y + rect.h * 0.72,
      );
      ctx.restore();

      this.registerHit(`ribbon-${block.id}`, blockRect, block.inspect, block.badge);
    }
  }

  private drawFooterCellsRow(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    cells: readonly ProtocolFooterCell[],
    palette: ThemePalette,
  ): void {
    if (cells.length === 0) {
      return;
    }
    const gap = 7;
    const itemW = (rect.w - gap * (cells.length - 1)) / cells.length;

    for (let i = 0; i < cells.length; i += 1) {
      const cell = cells[i];
      if (cell === undefined) {
        continue;
      }
      const cx = rect.x + i * (itemW + gap);
      const cellRect: Rect = { x: cx, y: rect.y, w: itemW, h: rect.h };
      const color = toneColor(cell.tone, palette);

      drawInkRoundedRect(ctx, cx, rect.y, itemW, rect.h, 7, {
        fillStyle: hexToRgba(palette.surface, 0.94),
        strokeStyle: hexToRgba(color, 0.62),
        lineWidth: 1.15,
        wobble: 0.25,
        doublePass: false,
        seed: 1500 + i * 23,
      });

      ctx.save();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(cx + 2, rect.y + 4, 3, rect.h - 8, 1.5);
      ctx.fill();

      const innerX = cx + 9;
      const innerW = Math.max(24, itemW - 15);
      const showThreeRows = rect.h >= 44;

      ctx.font = `700 ${showThreeRows ? 8.8 : 8}px ${SANS_FONT}`;
      ctx.fillStyle = palette.ink;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const topLineY = showThreeRows ? rect.y + 11 : rect.y + rect.h * 0.34;
      ctx.fillText(truncateText(ctx, cell.label, innerW), innerX, topLineY);

      const midLineY = showThreeRows ? rect.y + rect.h * 0.52 : rect.y + rect.h * 0.72;
      ctx.font = `700 7.6px ${MONO_FONT}`;
      ctx.fillStyle = readableToneColor(cell.tone, palette);
      ctx.fillText(truncateText(ctx, cell.badge, innerW * 0.6), innerX, midLineY);

      const pipCount = Math.min(4, cell.pips.length);
      if (pipCount > 0 && itemW >= 78) {
        const pipSpacing = 8;
        const pipStartX = cx + itemW - 8 - (pipCount - 1) * pipSpacing;
        for (let p = 0; p < pipCount; p += 1) {
          const lit = cell.pips[p] ?? false;
          ctx.beginPath();
          ctx.arc(pipStartX + p * pipSpacing, midLineY, 2.5, 0, Math.PI * 2);
          ctx.fillStyle = lit ? color : hexToRgba(palette.inkMuted, 0.26);
          ctx.fill();
        }
      }

      if (showThreeRows) {
        ctx.font = `500 7.6px ${MONO_FONT}`;
        ctx.fillStyle = palette.inkMuted;
        ctx.fillText(
          truncateText(ctx, cell.meta, innerW),
          innerX,
          rect.y + rect.h - 9,
        );
      }
      ctx.restore();

      this.registerHit(`footer-${cell.id}`, cellRect, cell.inspect, cell.badge);
    }
  }

  private drawMobileLayout(
    ctx: CanvasRenderingContext2D,
    bounds: SafeBounds,
    frame: ProtocolFrame,
    palette: ThemePalette,
    boilFrame: BoilFrame,
  ): void {
    const gap = 8;
    const topH = Math.round((bounds.usableH - gap * 2) * 0.46);
    const midH = Math.round((bounds.usableH - gap * 2) * 0.22);
    const bottomH = bounds.usableH - topH - midH - gap * 2;

    const topRect: Rect = {
      x: bounds.usableX,
      y: bounds.usableY,
      w: bounds.usableW,
      h: topH,
    };
    const midRect: Rect = {
      x: bounds.usableX,
      y: topRect.y + topRect.h + gap,
      w: bounds.usableW,
      h: midH,
    };
    const bottomRect: Rect = {
      x: bounds.usableX,
      y: midRect.y + midRect.h + gap,
      w: bounds.usableW,
      h: bottomH,
    };

    if (frame.chainId === 'sei-giga') {
      this.drawSeiMobileTop(ctx, topRect, frame, palette);
    } else {
      this.drawSolanaMobileTop(ctx, topRect, frame, palette);
    }

    this.drawMobileMeadowStrip(ctx, midRect, frame, palette, boilFrame);
    this.drawMobileRibbonFooter(ctx, bottomRect, frame, palette);
  }

  private drawSeiMobileTop(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    palette: ThemePalette,
  ): void {
    const cutStalled = isSeiCutStalled(frame);
    const cutTone = frame.tier3.sealTone;
    const cutColor = toneColor(cutTone, palette);
    const contentTop = drawPanelCard(
      ctx,
      rect,
      '4 Parallel Lanes -> Cut & Merge',
      '',
      cutStalled ? 'STALLED' : frame.tier3.sealLabel,
      frame.tier1.active || frame.tier2.active || frame.tier3.active,
      palette,
      cutColor,
      1601,
    );

    const lanes = buildSeiLaneModels(frame, palette);
    const padX = 8;
    const innerW = rect.w - padX * 2;
    const summaryH = 24;
    const lanesTop = contentTop + 4;
    const lanesH = Math.max(88, rect.y + rect.h - lanesTop - summaryH - 10);
    const laneGap = 4;
    const laneH = (lanesH - laneGap * Math.max(0, lanes.length - 1)) / Math.max(1, lanes.length);

    const nameColW = clamp(Math.round(innerW * 0.28), 76, 108);
    const roadX = rect.x + padX + nameColW + 5;
    const roadW = Math.max(96, rect.x + rect.w - padX - roadX);
    const beamX = roadX + Math.round(roadW * 0.72);

    for (let i = 0; i < lanes.length; i += 1) {
      const lane = lanes[i];
      if (lane === undefined) {
        continue;
      }
      const ly = lanesTop + i * (laneH + laneGap);
      const rowRect: Rect = { x: rect.x + padX, y: ly, w: innerW, h: laneH };

      drawInkRoundedRect(ctx, rowRect.x, rowRect.y, nameColW, laneH, 5, {
        fillStyle: hexToRgba(palette.surface, 0.94),
        strokeStyle: lane.producer.isLeader
          ? palette.cobalt
          : hexToRgba(lane.color, 0.55),
        lineWidth: lane.producer.isLeader ? 1.4 : 0.95,
        wobble: 0.2,
        doublePass: false,
        seed: 1620 + i * 11,
      });

      ctx.save();
      ctx.fillStyle = lane.color;
      ctx.beginPath();
      ctx.arc(rowRect.x + 8, ly + laneH * 0.5, 3, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = `700 8px ${SANS_FONT}`;
      ctx.fillStyle = palette.ink;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        truncateText(ctx, lane.producer.name, nameColW - 18),
        rowRect.x + 15,
        ly + laneH * 0.5 + 0.5,
      );
      ctx.restore();

      this.registerHit(
        `sei-mob-driver-${lane.producer.id}`,
        { x: rowRect.x, y: ly, w: nameColW, h: laneH },
        lane.producer.inspect,
        lane.statusBadge,
      );

      drawInkRoundedRect(ctx, roadX, ly + 1, roadW, laneH - 2, 5, {
        fillStyle: lane.certified
          ? hexToRgba(lane.color, 0.1)
          : hexToRgba(palette.vermilion, 0.12),
        strokeStyle: lane.certified
          ? hexToRgba(lane.color, 0.45)
          : palette.vermilion,
        lineWidth: 0.9,
        wobble: 0.2,
        doublePass: false,
        ...(lane.certified ? {} : { dash: [3, 3] }),
        seed: 1650 + i * 13,
      });

      const carSpan = Math.max(32, beamX - roadX - 10);
      const carW = clamp(Math.round(carSpan * 0.34), 28, 44);
      const carH = Math.max(12, laneH - 8);
      for (let c = 0; c < 2; c += 1) {
        const phase = (this.elapsedSeconds * 0.24 + c * 0.5 + i * 0.17) % 1;
        const cx = roadX + 4 + phase * Math.max(4, carSpan - carW);
        const cy = ly + (laneH - carH) * 0.5;
        ctx.save();
        ctx.fillStyle = hexToRgba(palette.surface, 0.95);
        ctx.strokeStyle = lane.certified ? palette.verdigris : palette.vermilion;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(cx, cy, carW, carH, 4);
        ctx.fill();
        ctx.stroke();

        ctx.font = `700 6.8px ${MONO_FONT}`;
        ctx.fillStyle = lane.certified
          ? readableToneColor('positive', palette)
          : readableToneColor('danger', palette);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          lane.certified ? 'OK ✓' : 'NONE',
          cx + carW * 0.5,
          cy + carH * 0.5 + 0.5,
        );
        ctx.restore();
      }

      ctx.save();
      ctx.font = `700 7px ${MONO_FONT}`;
      ctx.fillStyle = readableToneColor(lane.statusTone, palette);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const rightMidX = beamX + (roadX + roadW - beamX) * 0.5;
      ctx.fillText(
        truncateText(ctx, lane.certified ? lane.rangeText : 'SKIP', roadX + roadW - beamX - 6),
        rightMidX,
        ly + laneH * 0.5 + 0.5,
      );
      ctx.restore();

      this.registerHit(
        `sei-mob-lane-${lane.index}`,
        { x: roadX, y: ly, w: roadW, h: laneH },
        lane.laneInspect,
        lane.rangeText,
      );
    }

    ctx.save();
    ctx.strokeStyle = cutStalled ? palette.ochre : cutColor;
    ctx.lineWidth = 2;
    if (cutStalled) {
      ctx.setLineDash([4, 3]);
    }
    ctx.beginPath();
    ctx.moveTo(beamX, lanesTop - 2);
    ctx.lineTo(beamX, lanesTop + lanesH + 2);
    ctx.stroke();
    ctx.restore();

    const summaryY = lanesTop + lanesH + 6;
    const summaryRect: Rect = {
      x: rect.x + padX,
      y: summaryY,
      w: innerW,
      h: summaryH,
    };
    const cutMeter = frame.tier3.meters[0];
    if (cutMeter !== undefined) {
      drawCompactMeter(
        ctx,
        summaryRect.x,
        summaryRect.y,
        summaryRect.w,
        summaryRect.h,
        normalizeMeter(cutMeter),
        palette,
        1690,
      );
    }
    this.registerHit(
      'sei-mob-cut-summary',
      summaryRect,
      frame.tier3.inspect,
      frame.tier3.sealLabel,
    );
  }

  private drawSolanaMobileTop(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    palette: ThemePalette,
  ): void {
    const leader =
      frame.producers.find((p) => p.isLeader) ?? frame.producers[0];
    const contentTop = drawPanelCard(
      ctx,
      rect,
      'Data Pieces -> Dual-Path Voting',
      '',
      frame.tier3.sealLabel,
      frame.tier1.active || frame.tier2.active || frame.tier3.active,
      palette,
      toneColor(frame.tier3.sealTone, palette),
      1701,
    );

    const padX = 8;
    const innerW = rect.w - padX * 2;
    const headerStripH = 38;
    const stripY = contentTop + 4;
    const stripRect: Rect = {
      x: rect.x + padX,
      y: stripY,
      w: innerW,
      h: headerStripH,
    };

    drawInkRoundedRect(ctx, stripRect.x, stripRect.y, stripRect.w, stripRect.h, 7, {
      fillStyle: hexToRgba(palette.surfaceAlt, 0.45),
      strokeStyle: hexToRgba(palette.cobalt, 0.4),
      lineWidth: 1,
      wobble: 0.2,
      doublePass: false,
      seed: 1715,
    });

    const leftW = Math.round(innerW * 0.46);
    if (leader !== undefined) {
      ctx.save();
      ctx.font = `700 8.5px ${SANS_FONT}`;
      ctx.fillStyle = palette.ink;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        truncateText(ctx, `Leader: ${leader.name}`, leftW - 10),
        stripRect.x + 8,
        stripRect.y + 12,
      );

      ctx.font = `700 7.2px ${MONO_FONT}`;
      ctx.fillStyle = palette.inkMuted;
      ctx.fillText(
        truncateText(ctx, leader.metricLeft, leftW - 10),
        stripRect.x + 8,
        stripRect.y + 27,
      );
      ctx.restore();

      this.registerHit(
        `sol-mob-leader-${leader.id}`,
        { x: stripRect.x, y: stripRect.y, w: leftW, h: headerStripH },
        leader.inspect,
        leader.metricLeft,
      );
    }

    const rotorX = stripRect.x + leftW + 4;
    const rotorW = Math.max(80, innerW - leftW - 10);
    drawCompactMeter(
      ctx,
      rotorX,
      stripRect.y + 6,
      rotorW,
      headerStripH - 12,
      normalizeMeter(frame.tier2.topMeter),
      palette,
      1730,
    );
    this.registerHit(
      'sol-mob-rotor',
      { x: rotorX, y: stripRect.y, w: rotorW, h: headerStripH },
      frame.tier2.inspect,
      frame.tier2.topMeter.valueText,
    );

    const tracks = buildSolanaTracks(frame);
    const tracksTop = stripY + headerStripH + 6;
    const tracksAvailH = Math.max(84, rect.y + rect.h - tracksTop - 6);
    const trackGap = 5;
    const trackH = (tracksAvailH - trackGap * 2) / 3;

    for (let i = 0; i < tracks.length; i += 1) {
      const track = tracks[i];
      if (track === undefined) {
        continue;
      }
      const ty = tracksTop + i * (trackH + trackGap);
      const tRect: Rect = { x: rect.x + padX, y: ty, w: innerW, h: trackH };
      const accent = toneColor(track.tone, palette);

      ctx.save();
      ctx.globalAlpha = track.bypassed ? 0.56 : spotlightAlpha(track.active || track.won);
      drawInkRoundedRect(ctx, tRect.x, tRect.y, tRect.w, tRect.h, 7, {
        fillStyle: hexToRgba(palette.surface, 0.95),
        strokeStyle: track.won || track.active ? accent : hexToRgba(palette.inkMuted, 0.35),
        lineWidth: track.won ? 1.7 : 1,
        wobble: 0.2,
        doublePass: false,
        seed: 1750 + i * 19,
      });

      ctx.font = `700 7.6px ${SANS_FONT}`;
      ctx.fillStyle = palette.ink;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const shortTitle =
        track.id === 'fast'
          ? 'FAST · 80%+ (1 Round)'
          : track.id === 'slow'
            ? 'SLOW · 60%+ (2 Rounds)'
            : 'SAFETY · 60% Skip / 40% Split';
      ctx.fillText(truncateText(ctx, shortTitle, innerW * 0.62), tRect.x + 8, ty + 9);

      ctx.font = `700 7.2px ${MONO_FONT}`;
      ctx.fillStyle = readableToneColor(track.tone, palette);
      ctx.textAlign = 'right';
      ctx.fillText(
        truncateText(ctx, track.badge, innerW * 0.36),
        tRect.x + tRect.w - 8,
        ty + 9,
      );

      const barY = ty + 18;
      const barH = Math.max(8, trackH - 23);
      const barW = tRect.w - 16;
      if (track.id === 'slow') {
        const halfW = (barW - 6) * 0.5;
        this.drawRaceBar(
          ctx,
          tRect.x + 8,
          barY,
          halfW,
          barH,
          track.primaryPct,
          0.6,
          '60%',
          track.bypassed ? palette.taupe : palette.cobalt,
          palette,
          1780,
        );
        this.drawRaceBar(
          ctx,
          tRect.x + 8 + halfW + 6,
          barY,
          halfW,
          barH,
          track.secondaryPct,
          0.6,
          '60%',
          track.bypassed ? palette.taupe : accent,
          palette,
          1785,
        );
      } else {
        this.drawRaceBar(
          ctx,
          tRect.x + 8,
          barY,
          barW,
          barH,
          track.primaryPct,
          track.thresholdPct,
          track.id === 'fast' ? '80%' : '60%',
          accent,
          palette,
          1790 + i * 7,
          track.id === 'fallback' ? 0.4 : undefined,
        );
      }
      ctx.restore();

      this.registerHit(`sol-mob-track-${track.id}`, tRect, track.inspect, track.badge);
    }
  }

  private drawMobileMeadowStrip(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    palette: ThemePalette,
    boilFrame: BoilFrame,
  ): void {
    const contentTop = drawPanelCard(
      ctx,
      rect,
      frame.voters.title,
      '',
      frame.voters.badgeText,
      frame.voters.active,
      palette,
      palette.cobalt,
      1801,
    );

    const innerY = contentTop + 2;
    const innerH = Math.max(36, rect.y + rect.h - innerY - 4);
    const keeperW = Math.round(rect.w * 0.64);
    this.drawKeeperAndReeds(
      ctx,
      { x: rect.x + 4, y: innerY, w: keeperW, h: innerH },
      frame,
      palette,
      boilFrame,
    );

    const votersRect: Rect = {
      x: rect.x + keeperW + 8,
      y: innerY + 2,
      w: Math.max(54, rect.w - keeperW - 14),
      h: Math.max(30, innerH - 6),
    };
    drawInkRoundedRect(ctx, votersRect.x, votersRect.y, votersRect.w, votersRect.h, 6, {
      fillStyle: hexToRgba(palette.surfaceAlt, 0.48),
      strokeStyle: hexToRgba(palette.cobalt, 0.42),
      lineWidth: 1,
      wobble: 0.2,
      doublePass: false,
      seed: 1825,
    });

    if (votersRect.h >= 34) {
      const voterScale = clamp(votersRect.h / 108, 0.3, 0.42);
      const count = 3;
      const step = votersRect.w / (count + 0.4);
      for (let i = 0; i < count; i += 1) {
        drawCritter(
          ctx,
          {
            x: votersRect.x + step * (i + 0.7),
            y: votersRect.y + votersRect.h - 6,
            role: 'attester',
            species: frame.mascotSpecies,
            facing: -1,
            scale: voterScale,
            accentColor: palette.cobalt,
            mood: frame.voters.mood,
            nodPhase: frame.voters.nodding ? this.elapsedSeconds * 5 + i : 0,
            lod: 'compact',
            boilFrame,
            seed: 1840 + i * 11,
          },
          palette,
        );
      }
    }

    this.registerHit(
      'mob-voters-committee',
      votersRect,
      frame.voters.inspect,
      frame.voters.badgeText,
    );
  }

  private drawMobileRibbonFooter(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    palette: ThemePalette,
  ): void {
    const contentTop = drawPanelCard(
      ctx,
      rect,
      frame.tier4.title,
      '',
      frame.realCadenceTag,
      frame.tier4.active,
      palette,
      palette.cobalt,
      1901,
    );

    const padX = 8;
    const innerW = rect.w - padX * 2;
    const availH = Math.max(60, rect.y + rect.h - contentTop - 8);
    const rowGap = 6;
    const ribbonH = Math.max(26, Math.round((availH - rowGap) * 0.42));
    const footerH = Math.max(30, availH - ribbonH - rowGap);

    const mobileRibbon = frame.tier4.ribbon.slice(-4);
    this.drawRibbonRow(
      ctx,
      { x: rect.x + padX, y: contentTop + 4, w: innerW, h: ribbonH },
      mobileRibbon,
      palette,
    );

    const cells = frame.tier4.footerCells.slice(0, 4);
    if (cells.length === 0) {
      return;
    }

    const footerY = contentTop + 4 + ribbonH + rowGap;
    const cols = 2;
    const rows = Math.ceil(cells.length / cols);
    const cellGap = 5;
    const cellW = (innerW - cellGap * (cols - 1)) / cols;
    const cellH = (footerH - cellGap * Math.max(0, rows - 1)) / rows;

    for (let i = 0; i < cells.length; i += 1) {
      const cell = cells[i];
      if (cell === undefined) {
        continue;
      }
      const col = i % cols;
      const row = Math.floor(i / cols);
      const cx = rect.x + padX + col * (cellW + cellGap);
      const cy = footerY + row * (cellH + cellGap);
      const color = toneColor(cell.tone, palette);

      drawInkRoundedRect(ctx, cx, cy, cellW, cellH, 6, {
        fillStyle: hexToRgba(palette.surface, 0.94),
        strokeStyle: hexToRgba(color, 0.58),
        lineWidth: 1,
        wobble: 0.2,
        doublePass: false,
        seed: 1950 + i * 17,
      });

      ctx.save();
      ctx.font = `700 7.6px ${SANS_FONT}`;
      ctx.fillStyle = palette.ink;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        truncateText(ctx, cell.label, Math.max(24, cellW - 56)),
        cx + 7,
        cy + cellH * 0.5 + 0.5,
      );

      ctx.font = `700 7.2px ${MONO_FONT}`;
      ctx.fillStyle = readableToneColor(cell.tone, palette);
      ctx.textAlign = 'right';
      ctx.fillText(
        truncateText(ctx, cell.badge, 50),
        cx + cellW - 7,
        cy + cellH * 0.5 + 0.5,
      );
      ctx.restore();

      this.registerHit(
        `mob-footer-${cell.id}`,
        { x: cx, y: cy, w: cellW, h: cellH },
        cell.inspect,
        cell.badge,
      );
    }
  }
}
