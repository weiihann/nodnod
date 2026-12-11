import type {
  FrameTone,
  LiveChainId,
  ProtocolFooterCell,
  ProtocolFrame,
  ProtocolMeter,
  ProtocolProducer,
  ProtocolRibbonBlock,
  ProtocolTier2Badge,
} from '../../core/protocol.ts';
import {
  drawCritter,
  type CritterMood,
  type CritterRole,
} from '../critters.ts';
import {
  MONO_FONT,
  drawInkRoundedRect,
  drawStenciledTag,
  drawWaxSeal,
  type BoilFrame,
} from '../ink.ts';
import {
  contrastInkFor,
  getBuilderColor,
  hexToRgba,
  type ThemePalette,
} from '../themes.ts';
import {
  BaseArchetypeStage,
  SANS_FONT,
  clamp,
  drawCompactMeter,
  drawFlyingPulse,
  drawPanelCard,
  easeOutCubic,
  readableToneColor,
  spotlightAlpha,
  toneColor,
  truncateText,
  type Rect,
  type SafeBounds,
} from './shared.ts';

interface DesktopLayout {
  readonly ringRect: Rect;
  readonly quorumRect: Rect;
  readonly signatureRect: Rect;
  readonly meadowRect: Rect;
  readonly keeperLane: Rect;
  readonly pipelineRect: Rect;
}

interface MobileLayout {
  readonly ringRect: Rect;
  readonly quorumSealRect: Rect;
  readonly keeperLane: Rect;
  readonly pipelineRect: Rect;
}

interface RingNodePlacement {
  readonly index: number;
  readonly producer: ProtocolProducer;
  readonly cx: number;
  readonly cy: number;
  readonly footY: number;
  readonly scale: number;
  readonly ringR: number;
  readonly uiScale: number;
  readonly facing: 1 | -1;
  readonly hitRect: Rect;
}

interface ChainHubProfile {
  readonly broadcastLabel: string;
  readonly voteLabel: string;
  readonly signatureTitle: string;
  readonly signatureSubtitle?: string;
  readonly bracketLabel: string;
  readonly pipelineTag: string;
  readonly sequentialFooter: boolean;
}

const COMPASS_ANGLES: readonly number[] = [
  -Math.PI * 0.5,
  0,
  Math.PI * 0.5,
  Math.PI,
] as const;

function resolveChainHubProfile(chainId: LiveChainId): ChainHubProfile {
  switch (chainId) {
    case 'monad-bft':
      return {
        broadcastLabel: 'Chunks',
        voteLabel: 'Vote',
        signatureTitle: '2-Block Finality & Tail-Fork Guard',
        bracketLabel: '2-BLOCK FINALITY',
        pipelineTag: 'Runs 3 blocks behind',
        sequentialFooter: true,
      };
    case 'hyperliquid-bft':
      return {
        broadcastLabel: 'Block',
        voteLabel: 'Vote',
        signatureTitle: 'No Fixed Timer · 2-Step Finality',
        signatureSubtitle: 'Two back-to-back confirmations lock the block',
        bracketLabel: '2-STEP FINALITY',
        pipelineTag: 'Orderbook + EVM',
        sequentialFooter: false,
      };
    case 'tempo-simplex':
      return {
        broadcastLabel: 'Block',
        voteLabel: 'Vote',
        signatureTitle: 'Safety Rule & 1-Round Finality',
        bracketLabel: '1-ROUND FINALITY',
        pipelineTag: 'Payment Lanes',
        sequentialFooter: false,
      };
    default:
      return {
        broadcastLabel: 'Block',
        voteLabel: 'Vote',
        signatureTitle: 'Consensus Finality & Safety',
        bracketLabel: 'FINALITY',
        pipelineTag: 'PIPELINE',
        sequentialFooter: false,
      };
  }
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

function computeDesktopLayout(bounds: SafeBounds): DesktopLayout {
  const gap = clamp(Math.round(bounds.usableW * 0.011), 10, 14);
  const cardGap = clamp(Math.round(gap * 0.85), 8, 12);

  const topH = Math.round((bounds.usableH - gap) * 0.58);
  const bottomH = bounds.usableH - topH - gap;
  const bottomY = bounds.usableY + topH + gap;

  const ringW = Math.round((bounds.usableW - gap) * 0.56);
  const rightX = bounds.usableX + ringW + gap;
  const rightW = bounds.usableW - ringW - gap;

  const quorumH = Math.round((topH - cardGap) * 0.48);
  const signatureH = topH - quorumH - cardGap;

  const meadowW = Math.round((bounds.usableW - gap) * 0.26);
  const pipelineX = bounds.usableX + meadowW + gap;
  const pipelineW = bounds.usableW - meadowW - gap;

  const meadowRect: Rect = {
    x: bounds.usableX,
    y: bottomY,
    w: meadowW,
    h: bottomH,
  };

  const keeperLane: Rect = {
    x: meadowRect.x + 6,
    y: meadowRect.y + 24,
    w: Math.max(80, meadowRect.w - 12),
    h: Math.max(56, meadowRect.h - 28),
  };

  return {
    ringRect: {
      x: bounds.usableX,
      y: bounds.usableY,
      w: ringW,
      h: topH,
    },
    quorumRect: {
      x: rightX,
      y: bounds.usableY,
      w: rightW,
      h: quorumH,
    },
    signatureRect: {
      x: rightX,
      y: bounds.usableY + quorumH + cardGap,
      w: rightW,
      h: signatureH,
    },
    meadowRect,
    keeperLane,
    pipelineRect: {
      x: pipelineX,
      y: bottomY,
      w: pipelineW,
      h: bottomH,
    },
  };
}

function computeMobileLayout(bounds: SafeBounds): MobileLayout {
  const gap = 7;
  const availH = Math.max(240, bounds.usableH - gap * 3);
  const ringH = Math.round(availH * 0.38);
  const quorumH = Math.round(availH * 0.24);
  const keeperH = Math.round(availH * 0.16);
  const pipelineH = Math.max(64, availH - ringH - quorumH - keeperH);

  const y0 = bounds.usableY;
  const y1 = y0 + ringH + gap;
  const y2 = y1 + quorumH + gap;
  const y3 = y2 + keeperH + gap;

  return {
    ringRect: {
      x: bounds.usableX,
      y: y0,
      w: bounds.usableW,
      h: ringH,
    },
    quorumSealRect: {
      x: bounds.usableX,
      y: y1,
      w: bounds.usableW,
      h: quorumH,
    },
    keeperLane: {
      x: bounds.usableX,
      y: y2,
      w: bounds.usableW,
      h: keeperH,
    },
    pipelineRect: {
      x: bounds.usableX,
      y: y3,
      w: bounds.usableW,
      h: pipelineH,
    },
  };
}

function compactRoundText(roundLabel: string): string {
  return roundLabel
    .replace('Round #', 'R#')
    .replace('Height #', 'H#')
    .replace('View #', 'v#')
    .replace('Block #', 'B#');
}

function formatConveyorBlockLabel(
  chainId: LiveChainId,
  block: ProtocolRibbonBlock,
): string {
  if (chainId === 'monad-bft' && block.label.startsWith('R#')) {
    return `B(${block.label.slice(2)})`;
  }
  return block.label;
}

function resolveVoteOrbLabel(frame: ProtocolFrame, defaultLabel: string): string {
  const seal = frame.tier3.sealLabel.toUpperCase();
  if (
    frame.scenarioId === 'timeout-tc' ||
    seal === 'TC' ||
    seal === 'WAIT' ||
    seal === 'TIMEOUT'
  ) {
    if (frame.tier3.sealTone === 'warning' || frame.tier3.sealTone === 'danger') {
      return 'Timeout';
    }
  }
  if (seal === 'JAIL' || seal === 'JAILED') {
    return 'Jailed';
  }
  if (
    frame.scenarioId === 'nec-recovery' ||
    frame.scenarioId === 'offline-nullify' ||
    seal === 'NEC' ||
    seal === 'NULL' ||
    seal === 'SKIP' ||
    seal === 'GUARD' ||
    seal === 'FAULT'
  ) {
    return 'Skip';
  }
  return defaultLabel;
}

function resolveVoteOrbColor(frame: ProtocolFrame, palette: ThemePalette): string {
  if (frame.tier3.sealTone === 'danger') {
    return palette.vermilion;
  }
  if (frame.tier3.sealTone === 'warning') {
    return palette.ochre;
  }
  if (frame.voters.nodding) {
    return palette.verdigris;
  }
  return palette.cobalt;
}

function drawDirectionalArrow(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: string,
  headSize = 4.5,
): void {
  const angle = Math.atan2(y1 - y0, x1 - x0);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(
    x1 - headSize * Math.cos(angle - Math.PI / 6),
    y1 - headSize * Math.sin(angle - Math.PI / 6),
  );
  ctx.lineTo(
    x1 - headSize * Math.cos(angle + Math.PI / 6),
    y1 - headSize * Math.sin(angle + Math.PI / 6),
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export class HubConveyorStage extends BaseArchetypeStage {
  protected override onResize(bounds: SafeBounds): void {
    if (bounds.isMobile) {
      this.keeperLane = computeMobileLayout(bounds).keeperLane;
    } else {
      this.keeperLane = computeDesktopLayout(bounds).keeperLane;
    }
  }

  protected override drawContent(
    ctx: CanvasRenderingContext2D,
    bounds: SafeBounds,
    frame: ProtocolFrame,
    palette: ThemePalette,
    boilFrame: BoilFrame,
  ): void {
    const profile = resolveChainHubProfile(frame.chainId);
    if (bounds.isMobile) {
      const layout = computeMobileLayout(bounds);
      this.drawValidatorRingPanel(ctx, layout.ringRect, frame, profile, palette, boilFrame, true);
      this.drawMobileQuorumSealCard(ctx, layout.quorumSealRect, frame, palette);
      this.drawKeeperMeadowPanel(ctx, layout.keeperLane, layout.keeperLane, frame, palette, boilFrame, true);
      this.drawMobilePipelinePanel(ctx, layout.pipelineRect, frame, profile, palette);
      return;
    }

    const layout = computeDesktopLayout(bounds);
    this.drawValidatorRingPanel(ctx, layout.ringRect, frame, profile, palette, boilFrame, false);
    this.drawQuorumCard(ctx, layout.quorumRect, frame, palette);
    this.drawSignatureCard(ctx, layout.signatureRect, frame, profile, palette);
    this.drawKeeperMeadowPanel(
      ctx,
      layout.meadowRect,
      layout.keeperLane,
      frame,
      palette,
      boilFrame,
      false,
    );
    this.drawDesktopPipelinePanel(ctx, layout.pipelineRect, frame, profile, palette);
  }

  private drawValidatorRingPanel(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    profile: ChainHubProfile,
    palette: ThemePalette,
    boilFrame: BoilFrame,
    compact: boolean,
  ): void {
    const ringActive = frame.activePhaseIndex <= 2;
    const headerTitle = compact ? `${frame.shortName} Validator Ring` : frame.meadowTitle;
    const contentTop = drawPanelCard(
      ctx,
      rect,
      headerTitle,
      compact ? '' : frame.meadowSubtitle,
      frame.realCadenceTag,
      ringActive,
      palette,
      palette.cobalt,
      107,
    );

    const footerBandH = compact ? 18 : 24;
    const innerTop = contentTop + (compact ? 4 : 6);
    const innerBottom = rect.y + rect.h - footerBandH - 4;
    const innerH = Math.max(84, innerBottom - innerTop);
    const innerW = Math.max(180, rect.w - 16);

    const nodeScale = compact
      ? clamp(Math.min(innerH / 400, innerW / 540), 0.32, 0.42)
      : clamp(Math.min(innerH / 380, innerW / 800), 0.44, 1.0);
    const uiScale = compact ? 1 : clamp(nodeScale / 0.56, 0.94, 1.46);
    const ringR = Math.round(nodeScale * (compact ? 42 : 45));

    const topPad = ringR + (compact ? 11 : Math.round(16 * uiScale));
    const bottomPad = Math.round(26 * nodeScale + (compact ? 12 : 17 * uiScale));
    const maxSafeRy = Math.max(compact ? 34 : 52, (innerH - topPad - bottomPad - 4) * 0.5);
    const ry = compact
      ? clamp(innerH * 0.35, 34, maxSafeRy)
      : clamp(maxSafeRy, 52, Math.min(maxSafeRy, innerH * 0.42));

    const cx = rect.x + rect.w * 0.5;
    const cy = innerTop + topPad + (innerH - topPad - bottomPad) * 0.5;

    const sidePad = Math.max(ringR + 12, compact ? 40 : Math.round(70 * uiScale));
    const maxSafeRx = Math.max(ry * 1.15, innerW * 0.5 - sidePad);
    const rx = clamp(
      innerW * (compact ? 0.36 : 0.4),
      Math.min(ry * 1.25, maxSafeRx),
      Math.min(maxSafeRx, ry * (compact ? 2.25 : 2.75)),
    );

    const haloRadius = Math.max(rx, ry) * 1.18;
    const haloGrad = ctx.createRadialGradient(cx, cy, Math.min(rx, ry) * 0.22, cx, cy, haloRadius);
    haloGrad.addColorStop(0, hexToRgba(palette.cobalt, palette.isDark ? 0.16 : 0.12));
    haloGrad.addColorStop(0.62, hexToRgba(palette.cobalt, palette.isDark ? 0.06 : 0.05));
    haloGrad.addColorStop(1, hexToRgba(palette.cobalt, 0));
    ctx.save();
    ctx.fillStyle = haloGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, haloRadius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = hexToRgba(palette.cobalt, palette.isDark ? 0.22 : 0.2);
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 6]);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * 0.68, ry * 0.68, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = hexToRgba(palette.cobalt, palette.isDark ? 0.44 : 0.38);
    ctx.lineWidth = 1.65;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    const producers = frame.producers.slice(0, 4);
    const placements: RingNodePlacement[] = producers.map((producer, index) => {
      const angle = COMPASS_ANGLES[index] ?? 0;
      const nx = cx + Math.cos(angle) * rx;
      const ny = cy + Math.sin(angle) * ry;
      const footY = ny + 26 * nodeScale;
      const facing: 1 | -1 = Math.cos(angle) > 0.15 ? -1 : 1;
      const hitW = Math.max(compact ? 64 : 96, Math.round(ringR * 2.9));
      const hitH = Math.max(compact ? 50 : 76, Math.round(ringR * 2.6));
      return {
        index,
        producer,
        cx: nx,
        cy: ny,
        footY,
        scale: nodeScale,
        ringR,
        uiScale,
        facing,
        hitRect: {
          x: nx - hitW * 0.5,
          y: ny - hitH * 0.52,
          w: hitW,
          h: hitH,
        },
      };
    });

    const leaderPlacement = placements.find((p) => p.producer.isLeader) ?? placements[0];
    const normT =
      frame.visualDurationMs > 0
        ? clamp(frame.visualTimeMs / frame.visualDurationMs, 0, 1)
        : 0;

    if (leaderPlacement !== undefined) {
      this.drawOrbitalChords(ctx, placements, leaderPlacement, cx, cy, normT, palette);
    }

    if (normT >= 0.74 && frame.tier3.sealTone === 'positive') {
      const rippleProgress = easeOutCubic(clamp((normT - 0.74) / 0.24, 0, 1));
      ctx.save();
      ctx.strokeStyle = hexToRgba(palette.verdigris, (1 - rippleProgress) * 0.55);
      ctx.lineWidth = 2.4 * (1 - rippleProgress * 0.5);
      ctx.beginPath();
      ctx.ellipse(
        cx,
        cy,
        rx * (0.36 + rippleProgress * 0.68),
        ry * (0.36 + rippleProgress * 0.68),
        0,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
      ctx.restore();
    }

    const topInnerLimit = cy - ry + Math.round(26 * nodeScale + (compact ? 15 : 19 * uiScale));
    const bottomInnerLimit = cy + ry - (ringR + (compact ? 14 : Math.round(18 * uiScale)));
    const innerVerticalGap = Math.max(36, bottomInnerLimit - topInnerLimit);
    const medCy = (topInnerLimit + bottomInnerLimit) * 0.5;
    const medW = compact
      ? clamp(rx * 0.9, 78, 114)
      : clamp(rx * 0.78, 122, Math.round(192 * uiScale));
    const medH = compact
      ? clamp(innerVerticalGap - 8, 34, 46)
      : clamp(Math.min(innerVerticalGap - 12, innerVerticalGap * 0.78), 44, Math.round(82 * uiScale));
    this.drawCenterMedallion(ctx, cx, medCy, medW, medH, uiScale, frame, palette, compact);

    for (const node of placements) {
      this.drawRingValidatorNode(ctx, node, frame, palette, boilFrame, compact);
    }

    if (leaderPlacement !== undefined) {
      this.drawRadialPulses(
        ctx,
        placements,
        leaderPlacement,
        cx,
        medCy,
        ringR,
        medW * 0.5,
        medH * 0.5,
        normT,
        frame,
        profile,
        palette,
        compact,
      );
    }

    this.drawCommitteeCaption(ctx, rect, footerBandH, frame, palette, compact);
  }

  private drawOrbitalChords(
    ctx: CanvasRenderingContext2D,
    placements: readonly RingNodePlacement[],
    leader: RingNodePlacement,
    cx: number,
    cy: number,
    normT: number,
    palette: ThemePalette,
  ): void {
    const isFaulty = leader.producer.isFaulty;
    const broadcastBright = !isFaulty && normT < 0.45;
    const voteBright = normT >= 0.26 && normT <= 0.86;

    ctx.save();
    for (const peer of placements) {
      if (peer.index === leader.index) {
        continue;
      }
      const midX = (leader.cx + peer.cx) * 0.5;
      const midY = (leader.cy + peer.cy) * 0.5;
      const ctrlX = midX + (cx - midX) * 0.35;
      const ctrlY = midY + (cy - midY) * 0.35;

      ctx.strokeStyle = isFaulty
        ? hexToRgba(palette.vermilion, 0.24)
        : hexToRgba(palette.cobalt, broadcastBright ? 0.34 : 0.14);
      ctx.lineWidth = broadcastBright ? 1.5 : 1;
      ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.moveTo(leader.cx, leader.cy);
      ctx.quadraticCurveTo(ctrlX, ctrlY, peer.cx, peer.cy);
      ctx.stroke();

      if (voteBright && !peer.producer.isFaulty) {
        ctx.strokeStyle = hexToRgba(palette.verdigris, 0.22);
        ctx.lineWidth = 1.1;
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.moveTo(peer.cx, peer.cy);
        ctx.lineTo(cx, cy);
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  private drawRadialPulses(
    ctx: CanvasRenderingContext2D,
    placements: readonly RingNodePlacement[],
    leader: RingNodePlacement,
    cx: number,
    cy: number,
    ringR: number,
    medHalfW: number,
    medHalfH: number,
    normT: number,
    frame: ProtocolFrame,
    profile: ChainHubProfile,
    palette: ThemePalette,
    compact: boolean,
  ): void {
    const leaderColor = getBuilderColor(palette, leader.producer.colorKey);
    const isEquivocating = leader.producer.metricLeft === 'EQUIVOC';
    const nodeRimOffset = ringR + 4;

    if (!leader.producer.isFaulty || isEquivocating) {
      const peers = placements.filter((p) => p.index !== leader.index);
      for (let i = 0; i < peers.length; i += 1) {
        const peer = peers[i]!;
        const startT = 0.02 + i * 0.045;
        const endT = startT + 0.3;
        const p = clamp((normT - startT) / (endT - startT), 0, 1);
        if (p > 0.02 && p < 0.98) {
          const dx = peer.cx - leader.cx;
          const dy = peer.cy - leader.cy;
          const dist = Math.hypot(dx, dy) || 1;
          const ux = dx / dist;
          const uy = dy / dist;
          const pad = Math.min(nodeRimOffset, dist * 0.28);
          const arcH = peer.cy < leader.cy ? Math.max(18, ringR * 0.65) : Math.max(12, ringR * 0.45);
          const orbColor = isEquivocating ? palette.vermilion : leaderColor;
          const orbLabel =
            compact
              ? undefined
              : isEquivocating
                ? i === 0
                  ? 'Fork A!'
                  : i === 1
                    ? 'Fork B!'
                    : undefined
                : i === 0
                  ? profile.broadcastLabel
                  : undefined;
          drawFlyingPulse(
            ctx,
            leader.cx + ux * pad,
            leader.cy + uy * pad,
            peer.cx - ux * pad,
            peer.cy - uy * pad,
            easeOutCubic(p),
            orbColor,
            palette,
            orbLabel,
            arcH,
          );
        }
      }
    }

    const voteColor = resolveVoteOrbColor(frame, palette);
    const voteLabel = resolveVoteOrbLabel(frame, profile.voteLabel);

    for (let i = 0; i < placements.length; i += 1) {
      const node = placements[i]!;
      if (node.producer.isFaulty) {
        continue;
      }

      const dx = cx - node.cx;
      const dy = cy - node.cy;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;
      const startPad = Math.min(nodeRimOffset, dist * 0.32);
      const endPad = Math.min(
        Math.hypot(ux * medHalfW, uy * medHalfH) + 3,
        dist * 0.42,
      );
      const x0 = node.cx + ux * startPad;
      const y0 = node.cy + uy * startPad;
      const x1 = cx - ux * endPad;
      const y1 = cy - uy * endPad;

      const wave1Start = 0.28 + i * 0.045;
      const wave1End = wave1Start + 0.24;
      const p1 = clamp((normT - wave1Start) / (wave1End - wave1Start), 0, 1);
      if (p1 > 0.02 && p1 < 0.98) {
        drawFlyingPulse(
          ctx,
          x0,
          y0,
          x1,
          y1,
          easeOutCubic(p1),
          voteColor,
          palette,
          !compact && i === 1 ? voteLabel : undefined,
          10,
        );
      }

      const wave2Start = 0.53 + i * 0.04;
      const wave2End = wave2Start + 0.22;
      const p2 = clamp((normT - wave2Start) / (wave2End - wave2Start), 0, 1);
      if (p2 > 0.02 && p2 < 0.98) {
        drawFlyingPulse(
          ctx,
          x0,
          y0,
          x1,
          y1,
          easeOutCubic(p2),
          voteColor,
          palette,
          !compact && i === 0 ? voteLabel : undefined,
          8,
        );
      }
    }
  }

  private drawCenterMedallion(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    w: number,
    h: number,
    uiScale: number,
    frame: ProtocolFrame,
    palette: ThemePalette,
    compact: boolean,
  ): void {
    const sealColor = toneColor(frame.tier3.sealTone, palette);
    const rect: Rect = {
      x: cx - w * 0.5,
      y: cy - h * 0.5,
      w,
      h,
    };

    ctx.save();
    ctx.fillStyle = hexToRgba(sealColor, palette.isDark ? 0.16 : 0.12);
    ctx.beginPath();
    ctx.roundRect(rect.x - 4, rect.y - 4, rect.w + 8, rect.h + 8, Math.min(22, rect.h * 0.5 + 4));
    ctx.fill();

    drawInkRoundedRect(ctx, rect.x, rect.y, rect.w, rect.h, Math.min(20, rect.h * 0.45), {
      fillStyle: hexToRgba(palette.surface, palette.isDark ? 0.94 : 0.97),
      strokeStyle: sealColor,
      lineWidth: compact ? 2 : 2.2,
      wobble: 0.4,
      doublePass: false,
      seed: 211,
    });

    const roundText = compactRoundText(frame.roundLabel);
    const roundFont = compact ? 7.8 : Math.round(9.2 * uiScale * 10) / 10;
    const tagFont = compact ? 8 : Math.round(9.6 * uiScale * 10) / 10;
    const timeFont = compact ? 7 : Math.round(8.4 * uiScale * 10) / 10;

    ctx.font = `700 ${roundFont}px ${MONO_FONT}`;
    ctx.fillStyle = palette.inkSoft;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      truncateText(ctx, roundText, rect.w - 18),
      cx,
      rect.y + Math.max(compact ? 10 : 12, rect.h * 0.21),
    );

    const statusY = rect.y + rect.h * 0.51;
    drawStenciledTag(ctx, cx, statusY, frame.tier3.sealLabel, palette, {
      align: 'center',
      fontSize: tagFont,
      paddingX: compact ? 6 : Math.round(9 * uiScale),
      paddingY: compact ? 1.5 : Math.round(2.4 * uiScale * 10) / 10,
      chamfer: 3,
      bgColor: sealColor,
      textColor: contrastInkFor(sealColor, palette),
      borderColor: palette.ink,
    });

    ctx.font = `700 ${timeFont}px ${MONO_FONT}`;
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      truncateText(ctx, frame.realTimeDisplay, rect.w - 18),
      cx,
      rect.y + rect.h - Math.max(compact ? 7.5 : 9, rect.h * 0.17),
    );
    ctx.restore();

    this.registerHit('hub-center-medallion', rect, frame.tier1.inspect, frame.tier3.sealLabel);
  }

  private drawRingValidatorNode(
    ctx: CanvasRenderingContext2D,
    node: RingNodePlacement,
    frame: ProtocolFrame,
    palette: ThemePalette,
    boilFrame: BoilFrame,
    compact: boolean,
  ): void {
    const { producer, cx, cy, footY, scale, ringR, uiScale, facing } = node;
    const nodeAccent = getBuilderColor(palette, producer.colorKey);
    const pulse = 0.5 + 0.5 * Math.sin(this.elapsedSeconds * 3.4 + node.index * 1.1);

    ctx.save();
    if (producer.isFaulty) {
      ctx.fillStyle = hexToRgba(palette.vermilion, 0.14 + pulse * 0.08);
      ctx.beginPath();
      ctx.arc(cx, cy, ringR + 5, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = palette.vermilion;
      ctx.lineWidth = 1.9;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(cx, cy, ringR + 1, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (producer.isLeader) {
      ctx.fillStyle = hexToRgba(palette.cobalt, palette.isDark ? 0.24 : 0.16);
      ctx.beginPath();
      ctx.arc(cx, cy, ringR + 6 + pulse * 3, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = hexToRgba(palette.surface, palette.isDark ? 0.88 : 0.92);
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = palette.cobalt;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.fillStyle = hexToRgba(palette.surface, palette.isDark ? 0.82 : 0.9);
      ctx.beginPath();
      ctx.arc(cx, cy, ringR - 2, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = hexToRgba(nodeAccent, frame.voters.nodding ? 0.72 : 0.42);
      ctx.lineWidth = frame.voters.nodding ? 1.65 : 1.2;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR - 2, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    const role: CritterRole = producer.isLeader ? 'proposer' : 'attester';
    const mood: CritterMood = producer.isFaulty
      ? 'alert'
      : producer.isLeader
        ? frame.tier1.proposerMood
        : frame.voters.nodding
          ? 'happy'
          : frame.voters.mood;
    const isVotingActive =
      !producer.isFaulty && (frame.voters.nodding || frame.activePhaseIndex === 1 || frame.activePhaseIndex === 2);
    const nodPhase = isVotingActive
      ? this.elapsedSeconds * 5.2 + node.index * 0.9
      : Math.sin(this.elapsedSeconds * 1.6 + node.index) * 0.15;

    drawCritter(
      ctx,
      {
        x: cx,
        y: footY,
        role,
        species: frame.mascotSpecies,
        facing,
        scale,
        accentColor: producer.isFaulty ? palette.vermilion : nodeAccent,
        mood,
        nodPhase,
        flapPhase: this.elapsedSeconds * 2.4 + node.index,
        hopHeight:
          producer.isLeader && !producer.isFaulty && frame.activePhaseIndex === 0
            ? Math.abs(Math.sin(this.elapsedSeconds * 4.5)) * 4.5
            : 0,
        stampPhase: producer.isLeader ? this.stampFlashTimer : 0,
        lod: compact || scale < 0.48 ? 'compact' : 'full',
        boilFrame,
        seed: 310 + node.index * 47,
      },
      palette,
    );

    if (producer.isLeader || producer.isFaulty) {
      const crownText = producer.isFaulty
        ? producer.metricLeft === 'JAILED'
          ? '✕ JAILED'
          : producer.metricLeft === 'EQUIVOC'
            ? '✕ FAULT'
            : '✕ STALL'
        : '★ LEADER';
      const crownBg = producer.isFaulty ? palette.vermilion : palette.cobalt;
      const crownY = cy - ringR - (compact ? 6 : Math.round(8 * uiScale));
      drawStenciledTag(ctx, cx, crownY, crownText, palette, {
        align: 'center',
        fontSize: compact ? 6.8 : Math.round(8.2 * uiScale * 10) / 10,
        paddingX: compact ? 4 : Math.round(6.5 * uiScale),
        paddingY: compact ? 1.5 : Math.round(1.8 * uiScale * 10) / 10,
        chamfer: 2.5,
        bgColor: crownBg,
        textColor: contrastInkFor(crownBg, palette),
        borderColor: palette.ink,
      });
    }

    const pillText = compact
      ? producer.name.slice(0, 7)
      : `${producer.name.slice(0, 9)} · ${producer.metricLeft}`;
    const pillY = footY + (compact ? 9 : Math.round(12 * uiScale));
    drawStenciledTag(ctx, cx, pillY, pillText, palette, {
      align: 'center',
      fontSize: compact ? 7 : Math.round(8.4 * uiScale * 10) / 10,
      paddingX: compact ? 4 : Math.round(6.5 * uiScale),
      paddingY: compact ? 1.5 : Math.round(1.8 * uiScale * 10) / 10,
      chamfer: 2.5,
      bgColor: hexToRgba(palette.surface, 0.96),
      textColor: producer.isFaulty ? palette.vermilion : palette.ink,
      borderColor: producer.isFaulty
        ? palette.vermilion
        : producer.isLeader
          ? palette.cobalt
          : hexToRgba(nodeAccent, 0.72),
    });

    this.registerHit(
      `hub-validator-${producer.id}`,
      node.hitRect,
      producer.inspect,
      producer.isFaulty ? producer.metricLeft : producer.metricRight,
    );
  }

  private drawCommitteeCaption(
    ctx: CanvasRenderingContext2D,
    ringRect: Rect,
    footerBandH: number,
    frame: ProtocolFrame,
    palette: ThemePalette,
    compact: boolean,
  ): void {
    const captionRect: Rect = {
      x: ringRect.x + 8,
      y: ringRect.y + ringRect.h - footerBandH - 2,
      w: ringRect.w - 16,
      h: footerBandH,
    };
    const cy = captionRect.y + captionRect.h * 0.5;
    const badgeColor = toneColor(frame.voters.inspect.badgeTone, palette);

    ctx.save();
    ctx.fillStyle = hexToRgba(palette.surfaceAlt, palette.isDark ? 0.35 : 0.45);
    ctx.beginPath();
    ctx.roundRect(captionRect.x, captionRect.y, captionRect.w, captionRect.h, 6);
    ctx.fill();

    const badgeMetrics = drawStenciledTag(
      ctx,
      captionRect.x + captionRect.w - 4,
      cy,
      frame.voters.badgeText,
      palette,
      {
        align: 'right',
        fontSize: compact ? 7 : 7.8,
        paddingX: 5,
        paddingY: 1.5,
        chamfer: 2.5,
        bgColor: hexToRgba(badgeColor, palette.isDark ? 0.28 : 0.18),
        textColor: readableToneColor(frame.voters.inspect.badgeTone, palette),
        borderColor: badgeColor,
      },
    );

    ctx.font = `700 ${compact ? 7.8 : 8.8}px ${MONO_FONT}`;
    ctx.fillStyle = palette.inkSoft;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const maxTitleW = Math.max(40, captionRect.w - badgeMetrics.width - 18);
    ctx.fillText(
      truncateText(ctx, `${frame.voters.title} · click to inspect`, maxTitleW),
      captionRect.x + 8,
      cy + 0.5,
    );
    ctx.restore();

    this.registerHit('hub-voters-caption', captionRect, frame.voters.inspect, frame.voters.badgeText);
  }

  private drawQuorumCard(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    palette: ThemePalette,
  ): void {
    ctx.save();
    ctx.globalAlpha = spotlightAlpha(frame.tier2.active || frame.activePhaseIndex === 1 || frame.activePhaseIndex === 2);
    const contentTop = drawPanelCard(
      ctx,
      rect,
      frame.tier2.title,
      frame.tier2.subtitle,
      frame.tier2.timing,
      frame.tier2.active,
      palette,
      palette.cobalt,
      311,
    );

    const padX = 11;
    const innerTop = contentTop + 6;
    const innerH = Math.max(44, rect.y + rect.h - innerTop - 8);
    const rowGap = 8;
    const rowH = Math.max(18, (innerH - rowGap) * 0.5);

    this.drawMeterWithOptionalBadge(
      ctx,
      rect.x + padX,
      innerTop,
      rect.w - padX * 2,
      rowH,
      frame.tier2.topMeter,
      frame.tier2.topBadge,
      palette,
      331,
    );

    this.drawMeterWithOptionalBadge(
      ctx,
      rect.x + padX,
      innerTop + rowH + rowGap,
      rect.w - padX * 2,
      rowH,
      frame.tier2.bottomMeter,
      frame.tier2.bottomBadge,
      palette,
      353,
    );
    ctx.restore();

    this.registerHit('hub-quorum-card', rect, frame.tier2.inspect);
  }

  private drawMeterWithOptionalBadge(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    meter: ProtocolMeter,
    badge: ProtocolTier2Badge | undefined,
    palette: ThemePalette,
    seed: number,
  ): void {
    let badgeReserve = 0;
    if (badge !== undefined && w >= 165) {
      const badgeColor = toneColor(badge.tone, palette);
      const metrics = drawStenciledTag(ctx, x + w, y + h * 0.52, badge.text, palette, {
        align: 'right',
        fontSize: 7.6,
        paddingX: 5,
        paddingY: 2,
        chamfer: 2.5,
        bgColor: hexToRgba(badgeColor, palette.isDark ? 0.28 : 0.18),
        textColor: readableToneColor(badge.tone, palette),
        borderColor: badgeColor,
      });
      badgeReserve = metrics.width + 8;
    }

    drawCompactMeter(
      ctx,
      x,
      y,
      Math.max(48, w - badgeReserve),
      h,
      normalizeMeter(meter),
      palette,
      seed,
    );
  }

  private drawSignatureCard(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    profile: ChainHubProfile,
    palette: ThemePalette,
  ): void {
    const sealColor = toneColor(frame.tier3.sealTone, palette);
    ctx.save();
    ctx.globalAlpha = spotlightAlpha(frame.tier3.active || frame.activePhaseIndex >= 2);
    const contentTop = drawPanelCard(
      ctx,
      rect,
      profile.signatureTitle,
      profile.signatureSubtitle ?? frame.tier3.subtitle,
      frame.tier3.timing,
      frame.tier3.active,
      palette,
      sealColor,
      419,
    );

    const padX = 11;
    const innerTop = contentTop + 6;
    const innerH = Math.max(48, rect.y + rect.h - innerTop - 8);
    const sealColW = clamp(rect.w * 0.21, 56, 76);
    const leftW = Math.max(100, rect.w - padX * 2 - sealColW - 8);
    const leftX = rect.x + padX;

    if (frame.chainId === 'monad-bft') {
      this.drawMonadSignatureBody(ctx, leftX, innerTop, leftW, innerH, frame, palette);
    } else if (frame.chainId === 'hyperliquid-bft') {
      this.drawHyperliquidSignatureBody(ctx, leftX, innerTop, leftW, innerH, frame, palette);
    } else if (frame.chainId === 'tempo-simplex') {
      this.drawTempoSignatureBody(ctx, leftX, innerTop, leftW, innerH, frame, palette);
    } else {
      const m0 = frame.tier3.meters[0];
      if (m0 !== undefined) {
        drawCompactMeter(ctx, leftX, innerTop, leftW, Math.min(34, innerH), normalizeMeter(m0), palette, 461);
      }
    }

    const sealCx = rect.x + rect.w - padX - sealColW * 0.5;
    const sealCy = innerTop + innerH * 0.5;
    const sealR = clamp(Math.min(sealColW * 0.44, innerH * 0.42), 18, 28);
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
    ctx.restore();

    this.registerHit('hub-signature-card', rect, frame.tier3.inspect, frame.tier3.sealLabel);
  }

  private drawMonadSignatureBody(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    frame: ProtocolFrame,
    palette: ThemePalette,
  ): void {
    const chipRowH = 20;
    const chipY = y + chipRowH * 0.5;
    const graphBadgeColor = toneColor(frame.tier3.graphBadge.tone, palette);
    const badgeMetrics = drawStenciledTag(
      ctx,
      x + w,
      chipY,
      frame.tier3.graphBadge.text,
      palette,
      {
        align: 'right',
        fontSize: 7.8,
        paddingX: 6,
        paddingY: 2,
        chamfer: 2.5,
        bgColor: hexToRgba(graphBadgeColor, palette.isDark ? 0.28 : 0.18),
        textColor: readableToneColor(frame.tier3.graphBadge.tone, palette),
        borderColor: graphBadgeColor,
      },
    );

    const guardLabel =
      frame.scenarioId === 'tail-fork-repropose'
        ? 'TAIL-FORK GUARD · RE-PROPOSE'
        : 'TAIL-FORK GUARD';
    ctx.font = `700 8.5px ${MONO_FONT}`;
    ctx.fillStyle = palette.inkSoft;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateText(ctx, guardLabel, Math.max(40, w - badgeMetrics.width - 10)), x, chipY);

    const m0 = frame.tier3.meters[0];
    const meterY = y + chipRowH + 6;
    const remH = Math.max(22, h - chipRowH - 6);
    if (m0 !== undefined) {
      drawCompactMeter(ctx, x, meterY, w, Math.min(34, remH), normalizeMeter(m0), palette, 431);
    }

    if (remH >= 46) {
      const pillY = meterY + 38;
      ctx.font = `600 8.2px ${SANS_FONT}`;
      ctx.fillStyle = palette.inkMuted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(
        truncateText(ctx, 'Tie-break: Confirmed beats unconfirmed', w),
        x,
        pillY,
      );
    }
  }

  private drawHyperliquidSignatureBody(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    frame: ProtocolFrame,
    palette: ThemePalette,
  ): void {
    const chipRowH = 20;
    const chipY = y + chipRowH * 0.5;
    const isStall = frame.tier3.sealTone === 'danger';
    const timerTagText = isStall ? 'TIMEOUT FALLBACK' : 'NO SLOT TIMER';
    const timerTagTone: FrameTone = isStall ? 'danger' : 'positive';
    const timerTagColor = toneColor(timerTagTone, palette);

    const tagMetrics = drawStenciledTag(ctx, x + w, chipY, timerTagText, palette, {
      align: 'right',
      fontSize: 7.5,
      paddingX: 5,
      paddingY: 2,
      chamfer: 2.5,
      bgColor: hexToRgba(timerTagColor, palette.isDark ? 0.28 : 0.18),
      textColor: readableToneColor(timerTagTone, palette),
      borderColor: timerTagColor,
    });

    ctx.font = `700 8.4px ${SANS_FONT}`;
    ctx.fillStyle = palette.inkSoft;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      truncateText(ctx, 'Step 1 Confirm -> Step 2 Lock', Math.max(40, w - tagMetrics.width - 10)),
      x,
      chipY,
    );

    const metersTop = y + chipRowH + 5;
    const metersAvailH = Math.max(22, h - chipRowH - 5);
    const m0 = frame.tier3.meters[0];
    const m1 = frame.tier3.meters[1];

    if (m0 !== undefined && m1 !== undefined && metersAvailH >= 52) {
      const mGap = 6;
      const mh = Math.max(22, (metersAvailH - mGap) * 0.5);
      drawCompactMeter(ctx, x, metersTop, w, mh, normalizeMeter(m0), palette, 443);
      drawCompactMeter(ctx, x, metersTop + mh + mGap, w, mh, normalizeMeter(m1), palette, 449);
    } else if (m0 !== undefined) {
      drawCompactMeter(ctx, x, metersTop, w, Math.min(34, metersAvailH), normalizeMeter(m0), palette, 443);
    }
  }

  private drawTempoSignatureBody(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    frame: ProtocolFrame,
    palette: ThemePalette,
  ): void {
    const m0 = frame.tier3.meters[0];
    const finalizeSafe = m0 === undefined || m0.tone === 'positive';
    const isFault = frame.tier3.sealTone === 'danger';

    const showMicroNote = h >= 58;
    const wallH = clamp(h * (showMicroNote ? 0.35 : 0.42), 22, showMicroNote ? 28 : 32);
    const halfW = (w - 10) * 0.5;
    const leftBg = !finalizeSafe
      ? hexToRgba(isFault ? palette.vermilion : palette.ochre, palette.isDark ? 0.34 : 0.26)
      : hexToRgba(palette.surfaceAlt, palette.isDark ? 0.32 : 0.48);
    const rightBg = finalizeSafe
      ? hexToRgba(palette.verdigris, palette.isDark ? 0.34 : 0.24)
      : hexToRgba(palette.surfaceAlt, palette.isDark ? 0.26 : 0.38);

    ctx.save();
    drawInkRoundedRect(ctx, x, y, halfW, wallH, 6, {
      fillStyle: leftBg,
      strokeStyle: !finalizeSafe ? (isFault ? palette.vermilion : palette.ochre) : hexToRgba(palette.inkMuted, 0.35),
      lineWidth: !finalizeSafe ? 1.7 : 1,
      wobble: 0.3,
      doublePass: false,
      seed: 479,
    });

    const rightX = x + halfW + 10;
    drawInkRoundedRect(ctx, rightX, y, halfW, wallH, 6, {
      fillStyle: rightBg,
      strokeStyle: finalizeSafe ? palette.verdigris : hexToRgba(palette.inkMuted, 0.35),
      lineWidth: finalizeSafe ? 1.7 : 1,
      wobble: 0.3,
      doublePass: false,
      seed: 487,
    });

    const wallCenterX = x + halfW + 5;
    ctx.strokeStyle = palette.ink;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(wallCenterX, y - 2);
    ctx.lineTo(wallCenterX, y + wallH + 2);
    ctx.stroke();

    ctx.fillStyle = palette.cobalt;
    ctx.strokeStyle = palette.ink;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(wallCenterX, y + wallH * 0.5 - 5);
    ctx.lineTo(wallCenterX + 4.5, y + wallH * 0.5);
    ctx.lineTo(wallCenterX, y + wallH * 0.5 + 5);
    ctx.lineTo(wallCenterX - 4.5, y + wallH * 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.font = `700 ${w < 210 ? 7.4 : 8.4}px ${MONO_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.fillStyle = !finalizeSafe
      ? readableToneColor(isFault ? 'danger' : 'warning', palette)
      : palette.inkMuted;
    ctx.fillText(truncateText(ctx, 'SKIP ROUND ✕', halfW - 8), x + halfW * 0.5, y + wallH * 0.5 + 0.5);

    ctx.fillStyle = finalizeSafe ? readableToneColor('positive', palette) : palette.inkMuted;
    ctx.fillText(
      truncateText(ctx, '✓ FINALIZE', halfW - 8),
      rightX + halfW * 0.5,
      y + wallH * 0.5 + 0.5,
    );

    let noteReserve = 0;
    if (showMicroNote) {
      noteReserve = 13;
      ctx.font = `600 8px ${SANS_FONT}`;
      ctx.fillStyle = palette.inkMuted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        truncateText(ctx, 'Validators never pick both in one round', w),
        x + w * 0.5,
        y + wallH + 7,
      );
    }
    ctx.restore();

    const meterY = y + wallH + noteReserve + 5;
    const remH = Math.max(18, h - wallH - noteReserve - 5);
    if (m0 !== undefined) {
      drawCompactMeter(ctx, x, meterY, w, Math.min(32, remH), normalizeMeter(m0), palette, 491);
    }
  }

  private drawKeeperMeadowPanel(
    ctx: CanvasRenderingContext2D,
    panelRect: Rect,
    laneRect: Rect,
    frame: ProtocolFrame,
    palette: ThemePalette,
    boilFrame: BoilFrame,
    compact: boolean,
  ): void {
    ctx.save();
    drawInkRoundedRect(ctx, panelRect.x, panelRect.y, panelRect.w, panelRect.h, 10, {
      fillStyle: hexToRgba(palette.surface, palette.isDark ? 0.78 : 0.84),
      strokeStyle: hexToRgba(palette.cobalt, palette.isDark ? 0.34 : 0.28),
      lineWidth: 1.25,
      wobble: 0.45,
      doublePass: false,
      seed: 509,
    });

    if (!compact) {
      const hintReserve = panelRect.w >= 245 ? 88 : 0;
      ctx.font = `700 9.5px ${SANS_FONT}`;
      ctx.fillStyle = palette.inkSoft;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        truncateText(ctx, frame.keeperLabel, Math.max(40, panelRect.w - 18 - hintReserve)),
        panelRect.x + 10,
        panelRect.y + 13,
      );

      if (hintReserve > 0) {
        ctx.font = `700 7.4px ${MONO_FONT}`;
        ctx.fillStyle = palette.inkMuted;
        ctx.textAlign = 'right';
        ctx.fillText('A/D · SPACE · E', panelRect.x + panelRect.w - 9, panelRect.y + 13);
      }
    }

    ctx.beginPath();
    ctx.roundRect(panelRect.x + 1, panelRect.y + 1, panelRect.w - 2, panelRect.h - 2, 9);
    ctx.clip();
    this.drawKeeperAndReeds(ctx, laneRect, frame, palette, boilFrame);
    ctx.restore();
  }

  private drawDesktopPipelinePanel(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    profile: ChainHubProfile,
    palette: ThemePalette,
  ): void {
    const contentTop = drawPanelCard(
      ctx,
      rect,
      frame.tier4.title,
      frame.tier4.subtitle,
      profile.pipelineTag,
      frame.tier4.active,
      palette,
      palette.cobalt,
      523,
    );

    const padX = 11;
    const innerTop = contentTop + 6;
    const innerW = Math.max(160, rect.w - padX * 2);
    const innerH = Math.max(80, rect.y + rect.h - innerTop - 8);
    const trackGap = 10;
    const upperH = Math.round((innerH - trackGap) * 0.5);
    const lowerH = innerH - upperH - trackGap;

    const conveyorRect: Rect = {
      x: rect.x + padX,
      y: innerTop,
      w: innerW,
      h: upperH,
    };
    const footerRect: Rect = {
      x: rect.x + padX,
      y: innerTop + upperH + trackGap,
      w: innerW,
      h: lowerH,
    };

    this.drawConveyorTrack(ctx, conveyorRect, frame, profile, palette, false);
    this.drawCompanionFooterTrack(ctx, footerRect, frame.tier4.footerCells, profile, palette, false);
  }

  private drawConveyorTrack(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    profile: ChainHubProfile,
    palette: ThemePalette,
    compact: boolean,
  ): void {
    const blocks = compact ? frame.tier4.ribbon.slice(-4) : frame.tier4.ribbon.slice(-6);
    if (blocks.length === 0) {
      return;
    }

    const bracketReserve = compact ? 0 : 14;
    const cardY = rect.y + bracketReserve;
    const cardH = Math.max(26, rect.h - bracketReserve);
    const arrowGap = compact ? 10 : 18;
    const cardW = (rect.w - arrowGap * (blocks.length - 1)) / blocks.length;

    const cardRects: Rect[] = [];
    for (let i = 0; i < blocks.length; i += 1) {
      const block = blocks[i]!;
      const bx = rect.x + i * (cardW + arrowGap);
      const bRect: Rect = { x: bx, y: cardY, w: cardW, h: cardH };
      cardRects.push(bRect);

      if (i > 0) {
        const prev = cardRects[i - 1]!;
        const ay = cardY + cardH * 0.5;
        drawDirectionalArrow(
          ctx,
          prev.x + prev.w + 2,
          ay,
          bx - 2,
          ay,
          block.isOrphaned
            ? hexToRgba(palette.inkMuted, 0.45)
            : hexToRgba(palette.cobalt, 0.72),
          compact ? 3.5 : 4.5,
        );
      }

      this.drawConveyorBlockCard(ctx, bRect, block, frame.chainId, palette, compact, i);
    }

    if (!compact && blocks.length >= 2) {
      const nonOrphanIndices: number[] = [];
      for (let i = 0; i < blocks.length; i += 1) {
        const b = blocks[i]!;
        if (!b.isOrphaned && !b.isSplitEmpty) {
          nonOrphanIndices.push(i);
        }
      }
      if (nonOrphanIndices.length >= 2) {
        const rightIdx = nonOrphanIndices[nonOrphanIndices.length - 1]!;
        const leftIdx = nonOrphanIndices[nonOrphanIndices.length - 2]!;
        const leftCard = cardRects[leftIdx]!;
        const rightCard = cardRects[rightIdx]!;
        const bx0 = leftCard.x + leftCard.w * 0.35;
        const bx1 = rightCard.x + rightCard.w * 0.65;
        const by = rect.y + 8;

        ctx.save();
        ctx.strokeStyle = hexToRgba(palette.cobalt, 0.72);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(bx0, by + 5);
        ctx.lineTo(bx0, by);
        ctx.lineTo(bx1, by);
        ctx.lineTo(bx1, by + 5);
        ctx.stroke();

        ctx.font = `700 7.2px ${MONO_FONT}`;
        const labelW = ctx.measureText(profile.bracketLabel).width + 8;
        const midX = (bx0 + bx1) * 0.5;
        ctx.fillStyle = palette.surface;
        ctx.fillRect(midX - labelW * 0.5, by - 5, labelW, 10);

        ctx.fillStyle = palette.cobalt;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(profile.bracketLabel, midX, by);
        ctx.restore();
      }
    }

    if (!compact) {
      const faultBranch = frame.tier3.graphNodes.find(
        (node) => node.isOrphaned && node.tone === 'danger',
      );
      if (faultBranch !== undefined) {
        const tagY = rect.y + 7;
        const metrics = drawStenciledTag(
          ctx,
          rect.x + rect.w,
          tagY,
          `✕ ${faultBranch.label}`,
          palette,
          {
            align: 'right',
            fontSize: 7.2,
            paddingX: 5,
            paddingY: 1,
            chamfer: 2,
            bgColor: hexToRgba(palette.vermilion, palette.isDark ? 0.3 : 0.2),
            textColor: readableToneColor('danger', palette),
            borderColor: palette.vermilion,
          },
        );
        this.registerHit(
          `hub-branch-${faultBranch.id}`,
          {
            x: rect.x + rect.w - metrics.width,
            y: tagY - metrics.height * 0.5,
            w: metrics.width,
            h: metrics.height,
          },
          faultBranch.inspect,
          faultBranch.inspect.badge,
        );
      }
    }
  }

  private drawConveyorBlockCard(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    block: ProtocolRibbonBlock,
    chainId: LiveChainId,
    palette: ThemePalette,
    compact: boolean,
    index: number,
  ): void {
    const toneCol = toneColor(block.tone, palette);
    const struck = block.isOrphaned || block.isSplitEmpty;
    const fill = block.isCurrent
      ? hexToRgba(toneCol, palette.isDark ? 0.22 : 0.16)
      : struck
        ? hexToRgba(palette.surfaceAlt, palette.isDark ? 0.32 : 0.55)
        : hexToRgba(palette.surface, palette.isDark ? 0.88 : 0.94);

    ctx.save();
    drawInkRoundedRect(ctx, rect.x, rect.y, rect.w, rect.h, compact ? 5 : 7, {
      fillStyle: fill,
      strokeStyle: block.isCurrent
        ? toneCol
        : struck
          ? hexToRgba(palette.vermilion, 0.55)
          : hexToRgba(toneCol, 0.62),
      lineWidth: block.isCurrent ? 1.9 : 1.15,
      wobble: 0.32,
      doublePass: false,
      seed: 613 + index * 29,
      ...(struck ? { dash: [4, 3] as readonly number[] } : {}),
    });

    const formatted = formatConveyorBlockLabel(chainId, block);
    const titleText = block.isCurrent ? `★ ${formatted}` : formatted;
    const titleY = rect.y + (compact ? rect.h * 0.34 : Math.min(15, rect.h * 0.32));

    ctx.font = `700 ${compact ? 7.6 : 9}px ${MONO_FONT}`;
    ctx.fillStyle = struck ? palette.inkMuted : palette.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const shownTitle = truncateText(ctx, titleText, rect.w - 8);
    ctx.fillText(shownTitle, rect.x + rect.w * 0.5, titleY);

    if (struck) {
      const tw = Math.min(rect.w - 12, ctx.measureText(shownTitle).width + 4);
      ctx.strokeStyle = hexToRgba(palette.vermilion, 0.8);
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(rect.x + rect.w * 0.5 - tw * 0.5, titleY);
      ctx.lineTo(rect.x + rect.w * 0.5 + tw * 0.5, titleY);
      ctx.stroke();
    }

    const badgeY = rect.y + rect.h - (compact ? 9 : Math.min(14, rect.h * 0.32));
    drawStenciledTag(ctx, rect.x + rect.w * 0.5, badgeY, block.badge, palette, {
      align: 'center',
      fontSize: compact ? 6.4 : 7.4,
      paddingX: compact ? 3 : 5,
      paddingY: 1,
      chamfer: 2,
      bgColor: hexToRgba(toneCol, palette.isDark ? 0.28 : 0.2),
      textColor: readableToneColor(block.tone, palette),
      borderColor: toneCol,
    });
    ctx.restore();

    this.registerHit(`hub-ribbon-${block.id}`, rect, block.inspect, block.badge);
  }

  private drawCompanionFooterTrack(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    cells: readonly ProtocolFooterCell[],
    profile: ChainHubProfile,
    palette: ThemePalette,
    compact: boolean,
  ): void {
    const visible = cells.slice(0, 4);
    if (visible.length === 0) {
      return;
    }

    const gap = compact ? 5 : profile.sequentialFooter ? 14 : 8;
    const cellW = (rect.w - gap * (visible.length - 1)) / visible.length;

    for (let i = 0; i < visible.length; i += 1) {
      const cell = visible[i]!;
      const cx = rect.x + i * (cellW + gap);
      const cellRect: Rect = { x: cx, y: rect.y, w: cellW, h: rect.h };

      if (i > 0 && profile.sequentialFooter && !compact) {
        const ay = rect.y + rect.h * 0.5;
        drawDirectionalArrow(
          ctx,
          cx - gap + 2,
          ay,
          cx - 2,
          ay,
          hexToRgba(palette.cobalt, 0.56),
          3.8,
        );
      }

      this.drawCompanionCell(ctx, cellRect, cell, palette, compact, i);
    }
  }

  private drawCompanionCell(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    cell: ProtocolFooterCell,
    palette: ThemePalette,
    compact: boolean,
    index: number,
  ): void {
    const toneCol = toneColor(cell.tone, palette);

    ctx.save();
    drawInkRoundedRect(ctx, rect.x, rect.y, rect.w, rect.h, compact ? 5 : 7, {
      fillStyle: hexToRgba(palette.surfaceAlt, palette.isDark ? 0.36 : 0.45),
      strokeStyle: hexToRgba(toneCol, 0.52),
      lineWidth: 1.15,
      wobble: 0.28,
      doublePass: false,
      seed: 701 + index * 31,
    });

    if (compact) {
      ctx.font = `700 7.2px ${MONO_FONT}`;
      ctx.fillStyle = palette.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(truncateText(ctx, cell.label, rect.w - 6), rect.x + rect.w * 0.5, rect.y + rect.h * 0.34);

      ctx.font = `700 6.5px ${MONO_FONT}`;
      ctx.fillStyle = readableToneColor(cell.tone, palette);
      ctx.fillText(truncateText(ctx, cell.badge, rect.w - 6), rect.x + rect.w * 0.5, rect.y + rect.h * 0.72);
      ctx.restore();
      this.registerHit(`hub-footer-${cell.id}`, rect, cell.inspect, cell.badge);
      return;
    }

    const topRowY = rect.y + Math.min(15, rect.h * 0.34);
    const badgeFontSize = 7.2;
    ctx.font = `700 ${badgeFontSize}px ${MONO_FONT}`;
    const maxBadgeTextW = Math.max(24, rect.w * 0.46);
    const badgeText = truncateText(ctx, cell.badge, maxBadgeTextW);
    const badgeMetrics = drawStenciledTag(
      ctx,
      rect.x + rect.w - 6,
      topRowY,
      badgeText,
      palette,
      {
        align: 'right',
        fontSize: badgeFontSize,
        paddingX: 4,
        paddingY: 1.5,
        chamfer: 2,
        bgColor: hexToRgba(toneCol, palette.isDark ? 0.28 : 0.2),
        textColor: readableToneColor(cell.tone, palette),
        borderColor: toneCol,
      },
    );

    const labelMaxW = Math.max(24, rect.w - 14 - badgeMetrics.width - 6);
    ctx.font = `700 8.8px ${SANS_FONT}`;
    ctx.fillStyle = palette.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateText(ctx, cell.label, labelMaxW), rect.x + 7, topRowY);

    const bottomRowY = rect.y + rect.h - Math.min(12, rect.h * 0.28);
    const pipCount = Math.min(4, cell.pips.length);
    const pipSpace = pipCount > 0 ? pipCount * 8 + 6 : 0;

    ctx.font = `500 7.6px ${MONO_FONT}`;
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      truncateText(ctx, cell.meta, Math.max(20, rect.w - 14 - pipSpace)),
      rect.x + 7,
      bottomRowY,
    );

    for (let p = 0; p < pipCount; p += 1) {
      const filled = cell.pips[p] ?? false;
      const px = rect.x + rect.w - 8 - (pipCount - 1 - p) * 8;
      ctx.beginPath();
      ctx.arc(px, bottomRowY, 2.7, 0, Math.PI * 2);
      if (filled) {
        ctx.fillStyle = toneCol;
        ctx.fill();
      } else {
        ctx.fillStyle = hexToRgba(palette.inkMuted, 0.22);
        ctx.fill();
      }
      ctx.strokeStyle = hexToRgba(palette.inkSoft, 0.5);
      ctx.lineWidth = 0.85;
      ctx.stroke();
    }
    ctx.restore();

    this.registerHit(`hub-footer-${cell.id}`, rect, cell.inspect, cell.badge);
  }

  private drawMobileQuorumSealCard(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    palette: ThemePalette,
  ): void {
    const sealColor = toneColor(frame.tier3.sealTone, palette);
    const contentTop = drawPanelCard(
      ctx,
      rect,
      `${frame.tier2.title}`,
      '',
      frame.tier2.timing,
      frame.tier2.active || frame.tier3.active,
      palette,
      palette.cobalt,
      809,
    );

    const padX = 8;
    const innerTop = contentTop + 4;
    const innerH = Math.max(42, rect.y + rect.h - innerTop - 6);
    const sealColW = clamp(rect.w * 0.24, 58, 76);
    const metersW = Math.max(96, rect.w - padX * 2 - sealColW - 8);
    const mGap = 5;
    const meterH = Math.max(18, (innerH - mGap) * 0.5);

    drawCompactMeter(
      ctx,
      rect.x + padX,
      innerTop,
      metersW,
      meterH,
      normalizeMeter(frame.tier2.topMeter),
      palette,
      821,
    );
    drawCompactMeter(
      ctx,
      rect.x + padX,
      innerTop + meterH + mGap,
      metersW,
      meterH,
      normalizeMeter(frame.tier2.bottomMeter),
      palette,
      827,
    );

    const sealCx = rect.x + rect.w - padX - sealColW * 0.5;
    const sealCy = innerTop + innerH * 0.5;
    const sealR = clamp(Math.min(sealColW * 0.42, innerH * 0.44), 16, 24);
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
      'hub-mobile-quorum',
      { x: rect.x, y: rect.y, w: rect.w - sealColW - padX, h: rect.h },
      frame.tier2.inspect,
    );
    this.registerHit(
      'hub-mobile-seal',
      { x: rect.x + rect.w - sealColW - padX, y: rect.y, w: sealColW + padX, h: rect.h },
      frame.tier3.inspect,
      frame.tier3.sealLabel,
    );
  }

  private drawMobilePipelinePanel(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    frame: ProtocolFrame,
    profile: ChainHubProfile,
    palette: ThemePalette,
  ): void {
    const contentTop = drawPanelCard(
      ctx,
      rect,
      `${frame.shortName} Pipeline`,
      '',
      profile.pipelineTag,
      frame.tier4.active,
      palette,
      palette.cobalt,
      857,
    );

    const padX = 7;
    const innerTop = contentTop + 4;
    const innerW = Math.max(120, rect.w - padX * 2);
    const innerH = Math.max(46, rect.y + rect.h - innerTop - 6);
    const trackGap = 5;
    const upperH = Math.round((innerH - trackGap) * 0.54);
    const lowerH = Math.max(20, innerH - upperH - trackGap);

    this.drawConveyorTrack(
      ctx,
      { x: rect.x + padX, y: innerTop, w: innerW, h: upperH },
      frame,
      profile,
      palette,
      true,
    );
    this.drawCompanionFooterTrack(
      ctx,
      { x: rect.x + padX, y: innerTop + upperH + trackGap, w: innerW, h: lowerH },
      frame.tier4.footerCells,
      profile,
      palette,
      true,
    );
  }
}
