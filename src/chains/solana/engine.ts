import type {
  FrameTone,
  ProtocolEngine,
  ProtocolEvent,
  ProtocolFlyingPacket,
  ProtocolFooterCell,
  ProtocolFrame,
  ProtocolGraphNode,
  ProtocolInspectable,
  ProtocolMeter,
  ProtocolProducer,
  ProtocolRibbonBlock,
  ProtocolScenario,
  ProtocolStepBar,
  ProtocolStepResult,
  ProtocolTier1Tag,
  ProtocolTier2Badge,
  ProtocolVoterGroup,
} from '../../core/protocol.ts';
import {
  BYZANTINE_TOLERANCE_PCT,
  CODING_SHREDS_COUNT,
  CRASH_TOLERANCE_PCT,
  DATA_SHREDS_THRESHOLD,
  DELTA_MS,
  DELTA_STANDSTILL_MS,
  DELTA_TIMEOUT_MS,
  FAST_FINALIZE_THRESHOLD_PCT,
  MAX_ACTIVE_VALIDATORS,
  MAX_FALLBACK_BLOCKS,
  NOTAR_FALLBACK_THRESHOLD_PCT,
  NUM_CONSECUTIVE_LEADER_SLOTS,
  OFFLINE_TOLERANCE_PCT,
  REAL_CADENCE_TAG,
  REWARD_SETTLEMENT_SLOT_DELAY,
  SHREDS_PER_SLICE,
  SKIP_THRESHOLD_PCT,
  SLOTS_PER_EPOCH,
  SLOT_DURATION_MS,
  SLOW_FINALIZE_THRESHOLD_PCT,
  SLOW_NOTARIZE_THRESHOLD_PCT,
  SOLANA_ACCENT,
  SOLANA_CHAIN_ID,
  SOLANA_CHAIN_NAME,
  SOLANA_FORK_NAME,
  SOLANA_GUIDE,
  SOLANA_MASCOT_SPECIES,
  SOLANA_PHASES,
  SOLANA_REFS,
  SOLANA_SHORT_NAME,
  SOLANA_SPEC,
  SOLANA_VALIDATORS,
  VALIDATOR_ADMISSION_TICKET_SOL,
  VISUAL_SLOT_DURATION_MS,
} from './constants.ts';
import {
  canReconstructSlice,
  computeStandstillTimeoutMs,
  resolveVotorOutcome,
  type VotorCertificateType,
  type VotorResolution,
} from './rules.ts';
import {
  SOLANA_SCENARIOS,
  SOLANA_SCENARIO_MAP,
  isSolanaScenarioId,
  resolveSlotScript,
  type SolanaScenarioId,
  type SolanaSlotScript,
} from './scenarios.ts';

interface SettledSlotRecord {
  readonly slot: number;
  readonly leaderIndex: number;
  readonly certificate: VotorCertificateType;
  readonly notarPct: number;
  readonly finalVotePct: number;
  readonly skipPct: number;
  readonly shredsReceived: number;
  readonly latencyMs: number;
}

const INITIAL_SLOT = 320_400_000;

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function ramp(timeMs: number, startMs: number, endMs: number): number {
  if (timeMs <= startMs) {
    return 0;
  }
  if (timeMs >= endMs) {
    return 1;
  }
  return (timeMs - startMs) / (endMs - startMs);
}

function phaseIndexForTime(visualTimeMs: number): number {
  for (let i = 0; i < SOLANA_PHASES.length; i += 1) {
    const phase = SOLANA_PHASES[i]!;
    if (visualTimeMs < phase.endMs) {
      return i;
    }
  }
  return SOLANA_PHASES.length - 1;
}

function certificateTone(cert: VotorCertificateType): FrameTone {
  switch (cert) {
    case 'FinalizeFast':
      return 'positive';
    case 'Finalize':
    case 'Notarize':
      return 'accent';
    case 'NotarizeFallback':
      return 'warning';
    case 'Skip':
      return 'danger';
    case 'None':
      return 'neutral';
    default: {
      const _exhaustive: never = cert;
      return _exhaustive;
    }
  }
}

function certificateShortBadge(cert: VotorCertificateType): string {
  switch (cert) {
    case 'FinalizeFast':
      return 'FAST';
    case 'Finalize':
      return 'SLOW';
    case 'Notarize':
      return 'NOTR';
    case 'NotarizeFallback':
      return 'FB';
    case 'Skip':
      return 'SKIP';
    case 'None':
      return 'WAIT';
    default: {
      const _exhaustive: never = cert;
      return _exhaustive;
    }
  }
}

function leaderIndexForSlot(slot: number): number {
  const windowNumber = Math.floor(slot / NUM_CONSECUTIVE_LEADER_SLOTS);
  return Math.abs(windowNumber) % SOLANA_VALIDATORS.length;
}

function formatShortSlot(slot: number): string {
  return `s#${String(Math.abs(slot) % 10_000).padStart(4, '0')}`;
}

export class SolanaSimulation implements ProtocolEngine {
  readonly chainId = SOLANA_CHAIN_ID;
  readonly scenarios: readonly ProtocolScenario[] = SOLANA_SCENARIOS;

  private readonly rng: () => number;
  private scenarioId: SolanaScenarioId;
  private slot: number;
  private slotCounter: number;
  private visualTimeMs: number;
  private script: SolanaSlotScript;
  private history: SettledSlotRecord[];
  private consecutiveStandstillWindows: number;
  private emittedProposal: boolean;
  private emittedQuorum: boolean;
  private emittedFinal: boolean;

  constructor(initialScenario = 'live-loop', seed = 20260326) {
    this.rng = createSeededRng(seed);
    this.scenarioId = isSolanaScenarioId(initialScenario)
      ? initialScenario
      : 'live-loop';
    this.slot = INITIAL_SLOT;
    this.slotCounter = 0;
    this.visualTimeMs = 0;
    this.consecutiveStandstillWindows = 0;
    this.emittedProposal = false;
    this.emittedQuorum = false;
    this.emittedFinal = false;
    this.history = this.buildInitialHistory();
    this.script = resolveSlotScript(
      this.scenarioId,
      this.slotCounter,
      this.rng(),
    );
  }

  private buildInitialHistory(): SettledSlotRecord[] {
    const records: SettledSlotRecord[] = [];
    for (let offset = 4; offset >= 1; offset -= 1) {
      const pastSlot = INITIAL_SLOT - offset;
      const isSlow = offset === 2;
      records.push({
        slot: pastSlot,
        leaderIndex: leaderIndexForSlot(pastSlot),
        certificate: isSlow ? 'Finalize' : 'FinalizeFast',
        notarPct: isSlow ? 74 : 88,
        finalVotePct: isSlow ? 71 : 0,
        skipPct: isSlow ? 6 : 3,
        shredsReceived: isSlow ? 44 : 58,
        latencyMs: isSlow ? 182 : 124,
      });
    }
    return records;
  }

  private computeInstantResolution(visualMs: number): {
    readonly shredsNow: number;
    readonly notarNow: number;
    readonly skipNow: number;
    readonly finalNow: number;
    readonly fallbackNotarNow: number;
    readonly fallbackSkipNow: number;
    readonly instantTotalNotar: number;
    readonly instantMaxNotar: number;
    readonly resolution: VotorResolution;
    readonly finalOutcome: VotorResolution;
  } {
    const shredProgress = ramp(visualMs, 250, 3_150);
    const shredsNow = Math.round(this.script.shredsTarget * shredProgress);

    const r1Progress = ramp(visualMs, 3_400, 5_150);
    const notarNow = Math.round(this.script.notarPct * r1Progress);
    const skipNow = Math.round(this.script.skipPct * r1Progress);

    const r2Progress = ramp(visualMs, 5_400, 6_850);
    const finalNow = Math.round(this.script.finalVotePct * r2Progress);
    const fallbackNotarNow = Math.round(
      this.script.fallbackNotarPct * r2Progress,
    );
    const fallbackSkipNow = Math.round(
      this.script.fallbackSkipPct * r2Progress,
    );

    const instantTotalNotar = Math.round(
      this.script.totalNotarPct * r1Progress,
    );
    const instantMaxNotar = Math.round(
      this.script.maxNotarBlockPct * r1Progress,
    );

    const resolution = resolveVotorOutcome({
      shredsReceived: shredsNow,
      notarPct: notarNow,
      skipPct: skipNow,
      finalVotePct: finalNow,
      fallbackNotarPct: fallbackNotarNow,
      fallbackSkipPct: fallbackSkipNow,
      totalNotarPct: instantTotalNotar,
      maxNotarBlockPct: instantMaxNotar,
      fallbackBlocksCount: this.script.fallbackBlocksCount,
    });

    const finalOutcome = resolveVotorOutcome({
      shredsReceived: this.script.shredsTarget,
      notarPct: this.script.notarPct,
      skipPct: this.script.skipPct,
      finalVotePct: this.script.finalVotePct,
      fallbackNotarPct: this.script.fallbackNotarPct,
      fallbackSkipPct: this.script.fallbackSkipPct,
      totalNotarPct: this.script.totalNotarPct,
      maxNotarBlockPct: this.script.maxNotarBlockPct,
      fallbackBlocksCount: this.script.fallbackBlocksCount,
    });

    return {
      shredsNow,
      notarNow,
      skipNow,
      finalNow,
      fallbackNotarNow,
      fallbackSkipNow,
      instantTotalNotar,
      instantMaxNotar,
      resolution,
      finalOutcome,
    };
  }

  private settleCurrentSlot(): void {
    const finalOutcome = resolveVotorOutcome({
      shredsReceived: this.script.shredsTarget,
      notarPct: this.script.notarPct,
      skipPct: this.script.skipPct,
      finalVotePct: this.script.finalVotePct,
      fallbackNotarPct: this.script.fallbackNotarPct,
      fallbackSkipPct: this.script.fallbackSkipPct,
      totalNotarPct: this.script.totalNotarPct,
      maxNotarBlockPct: this.script.maxNotarBlockPct,
      fallbackBlocksCount: this.script.fallbackBlocksCount,
    });

    this.history.push({
      slot: this.slot,
      leaderIndex: leaderIndexForSlot(this.slot),
      certificate: finalOutcome.certificate,
      notarPct: this.script.notarPct,
      finalVotePct: this.script.finalVotePct,
      skipPct: this.script.skipPct,
      shredsReceived: this.script.shredsTarget,
      latencyMs: this.script.leaderLatencyMs,
    });
    if (this.history.length > 16) {
      this.history.shift();
    }

    if (finalOutcome.finalized) {
      this.consecutiveStandstillWindows = 0;
    } else {
      this.consecutiveStandstillWindows += 1;
    }

    this.slot += 1;
    this.slotCounter += 1;
    this.visualTimeMs = 0;
    this.emittedProposal = false;
    this.emittedQuorum = false;
    this.emittedFinal = false;
    this.script = resolveSlotScript(
      this.scenarioId,
      this.slotCounter,
      this.rng(),
    );
  }

  step(deltaMs: number): ProtocolStepResult {
    const safeDelta = Number.isFinite(deltaMs) ? Math.max(0, deltaMs) : 0;
    const events: ProtocolEvent[] = [];

    let remaining = safeDelta;
    while (remaining > 0) {
      const spaceInSlot = VISUAL_SLOT_DURATION_MS - this.visualTimeMs;
      if (remaining >= spaceInSlot) {
        this.visualTimeMs = VISUAL_SLOT_DURATION_MS;
        this.collectThresholdEvents(events);
        this.settleCurrentSlot();
        remaining -= spaceInSlot;
      } else {
        this.visualTimeMs += remaining;
        this.collectThresholdEvents(events);
        remaining = 0;
      }
    }

    return {
      frame: this.getFrame(),
      events,
    };
  }

  private collectThresholdEvents(events: ProtocolEvent[]): void {
    const { finalOutcome } = this.computeInstantResolution(this.visualTimeMs);

    if (!this.emittedProposal && this.visualTimeMs >= 600) {
      this.emittedProposal = true;
      const isFault =
        this.script.shredsWithheld || this.script.equivocatingLeader;
      events.push({
        id: `sol-${this.slot}-proposal`,
        kind: isFault ? 'FAULT' : 'PROPOSAL',
        callout: this.script.calloutProposal,
        tone: isFault ? 'warning' : 'accent',
      });
    }

    if (!this.emittedQuorum && this.visualTimeMs >= 4_600) {
      this.emittedQuorum = true;
      const kind =
        finalOutcome.round1 === 'SKIPPED'
          ? 'TIMEOUT'
          : finalOutcome.round1 === 'SPLIT'
            ? 'FAULT'
            : 'QUORUM';
      const tone: FrameTone =
        finalOutcome.round1 === 'FAST_FINALIZED'
          ? 'positive'
          : finalOutcome.round1 === 'NOTARIZED'
            ? 'accent'
            : finalOutcome.round1 === 'SPLIT'
              ? 'warning'
              : 'danger';
      events.push({
        id: `sol-${this.slot}-quorum`,
        kind,
        callout: this.script.calloutQuorum,
        tone,
      });
    }

    if (!this.emittedFinal && this.visualTimeMs >= 6_900) {
      this.emittedFinal = true;
      const kind = finalOutcome.finalized
        ? 'FINALIZED'
        : finalOutcome.skipped
          ? 'TIMEOUT'
          : 'QUORUM';
      events.push({
        id: `sol-${this.slot}-final`,
        kind,
        callout: this.script.calloutFinal,
        tone: certificateTone(finalOutcome.certificate),
      });
    }
  }

  seek(visualMs: number): ProtocolFrame {
    const safeMs = Number.isFinite(visualMs)
      ? clamp(visualMs, 0, VISUAL_SLOT_DURATION_MS)
      : 0;
    this.visualTimeMs = safeMs;
    this.emittedProposal = safeMs >= 600;
    this.emittedQuorum = safeMs >= 4_600;
    this.emittedFinal = safeMs >= 6_900;
    return this.getFrame();
  }

  advanceRound(): ProtocolStepResult {
    const events: ProtocolEvent[] = [];
    this.visualTimeMs = VISUAL_SLOT_DURATION_MS;
    this.collectThresholdEvents(events);
    this.settleCurrentSlot();
    return {
      frame: this.getFrame(),
      events,
    };
  }

  setScenario(scenarioId: string): ProtocolFrame {
    const resolved: SolanaScenarioId = isSolanaScenarioId(scenarioId)
      ? scenarioId
      : 'live-loop';
    this.scenarioId = resolved;
    this.visualTimeMs = 0;
    this.emittedProposal = false;
    this.emittedQuorum = false;
    this.emittedFinal = false;
    this.consecutiveStandstillWindows = 0;
    this.script = resolveSlotScript(
      this.scenarioId,
      this.slotCounter,
      this.rng(),
    );
    return this.getFrame();
  }

  getFrame(overrideVisualMs?: number): ProtocolFrame {
    const visualMs =
      overrideVisualMs !== undefined && Number.isFinite(overrideVisualMs)
        ? clamp(overrideVisualMs, 0, VISUAL_SLOT_DURATION_MS)
        : this.visualTimeMs;

    const realMs = Math.round(
      (visualMs / VISUAL_SLOT_DURATION_MS) * SLOT_DURATION_MS,
    );
    const activePhaseIndex = phaseIndexForTime(visualMs);
    const leaderIndex = leaderIndexForSlot(this.slot);
    const leader = SOLANA_VALIDATORS[leaderIndex]!;
    const windowStart =
      Math.floor(this.slot / NUM_CONSECUTIVE_LEADER_SLOTS) *
      NUM_CONSECUTIVE_LEADER_SLOTS;
    const windowPos = this.slot - windowStart + 1;
    const epoch = Math.floor(this.slot / SLOTS_PER_EPOCH);
    const scenarioMeta = SOLANA_SCENARIO_MAP[this.scenarioId];

    const instant = this.computeInstantResolution(visualMs);
    const {
      shredsNow,
      notarNow,
      skipNow,
      finalNow,
      fallbackNotarNow,
      fallbackSkipNow,
      instantTotalNotar,
      instantMaxNotar,
      resolution,
      finalOutcome,
    } = instant;

    const effectiveStandstillWindows = Math.max(
      this.consecutiveStandstillWindows,
      this.script.standstillWindows,
    );
    const standstillTimeoutMs = computeStandstillTimeoutMs(
      DELTA_STANDSTILL_MS,
      effectiveStandstillWindows,
    );

    const producers = this.buildProducers(
      leaderIndex,
      visualMs,
      shredsNow,
      notarNow,
      skipNow,
    );
    const voters = this.buildVoters(
      visualMs,
      notarNow,
      skipNow,
      finalNow,
      resolution,
      standstillTimeoutMs,
    );
    const flyingPackets = this.buildFlyingPackets(
      visualMs,
      leaderIndex,
      resolution,
    );

    const tier1 = this.buildTier1(
      leader,
      leaderIndex,
      windowPos,
      visualMs,
      shredsNow,
    );
    const tier2 = this.buildTier2(visualMs, shredsNow, resolution);
    const tier3 = this.buildTier3(
      visualMs,
      notarNow,
      skipNow,
      finalNow,
      fallbackNotarNow,
      fallbackSkipNow,
      instantTotalNotar,
      instantMaxNotar,
      resolution,
      finalOutcome,
      standstillTimeoutMs,
    );
    const tier4 = this.buildTier4(
      windowStart,
      leaderIndex,
      visualMs,
      shredsNow,
      resolution,
      standstillTimeoutMs,
    );

    let keeperDefaultCallout = this.script.calloutProposal;
    if (visualMs >= 6_850) {
      keeperDefaultCallout = this.script.calloutFinal;
    } else if (visualMs >= 4_200) {
      keeperDefaultCallout = this.script.calloutQuorum;
    }

    return {
      chainId: SOLANA_CHAIN_ID,
      chainName: SOLANA_CHAIN_NAME,
      shortName: SOLANA_SHORT_NAME,
      forkName: SOLANA_FORK_NAME,
      mascotSpecies: SOLANA_MASCOT_SPECIES,
      accent: SOLANA_ACCENT,
      roundLabel: `Slot #${this.slot.toLocaleString('en-US')}`,
      epochLabel: `Epoch ${epoch} · Win ${windowPos}/${NUM_CONSECUTIVE_LEADER_SLOTS}`,
      visualTimeMs: visualMs,
      visualDurationMs: VISUAL_SLOT_DURATION_MS,
      realTimeDisplay: `${realMs}ms / ${SLOT_DURATION_MS}ms`,
      realCadenceTag: REAL_CADENCE_TAG,
      phases: SOLANA_PHASES,
      activePhaseIndex,
      scenarioId: this.scenarioId,
      scenarioNote: `${scenarioMeta.name}: ${scenarioMeta.watchFor}`,
      meadowTitle: 'Solana Alpenglow Validators',
      meadowSubtitle: 'Up to 2,000 voters · Survives 20% malicious + 20% offline · 0.8 SOL/day validator fee',
      producers,
      voters,
      keeperLabel: 'Shiba Votor Pup',
      keeperDefaultCallout,
      flyingPackets,
      tier1,
      tier2,
      tier3,
      tier4,
      guide: SOLANA_GUIDE,
      spec: SOLANA_SPEC,
    };
  }

  private buildProducers(
    leaderIndex: number,
    visualMs: number,
    shredsNow: number,
    notarNow: number,
    skipNow: number,
  ): readonly ProtocolProducer[] {
    return SOLANA_VALIDATORS.map((validator, idx) => {
      const isLeader = idx === leaderIndex;
      const isLagged = this.script.laggedValidatorIndex === idx;
      const isFaulty =
        (isLeader &&
          (this.script.shredsWithheld || this.script.equivocatingLeader)) ||
        isLagged;

      const metricLeft = isLeader
        ? this.script.equivocatingLeader
          ? 'SPLIT A/B'
          : this.script.shredsWithheld
            ? `STALL ${shredsNow}/${SHREDS_PER_SLICE}`
            : `LEADER ${shredsNow}/${SHREDS_PER_SLICE}`
        : isLagged
          ? 'LAGGED ~20%'
          : visualMs >= 3_400
            ? skipNow > notarNow
              ? 'SKIP VOTE'
              : 'NOTAR VOTE'
            : `${validator.stakePct}% STAKE`;

      const metricRight = isLeader
        ? `${this.script.leaderLatencyMs}ms`
        : `${validator.stakePct}%`;

      const barPct = isLeader
        ? Math.round((shredsNow / SHREDS_PER_SLICE) * 100)
        : isLagged
          ? 24
          : Math.min(100, validator.stakePct * 3);

      const badge = isLeader
        ? this.script.equivocatingLeader
          ? 'EQUIVOCATING'
          : this.script.shredsWithheld
            ? 'STALLED'
            : 'SLOT LEADER'
        : isLagged
          ? 'DELAYED'
          : 'VOTOR PEER';

      const badgeTone: FrameTone = isFaulty
        ? this.script.shredsWithheld
          ? 'danger'
          : 'warning'
        : isLeader
          ? 'accent'
          : 'positive';

      const inspect: ProtocolInspectable = {
        id: `sol-validator-${validator.id}`,
        eyebrow: 'ALPENGLOW VALIDATOR',
        title: `${validator.name} (${validator.clientLabel})`,
        badge,
        badgeTone,
        explainer: isLeader
          ? `Assigned leader for this ${NUM_CONSECUTIVE_LEADER_SLOTS}-slot window (${SLOT_DURATION_MS}ms per slot). Splits each block slice into ${SHREDS_PER_SLICE} pieces so peers rebuild it as soon as ${DATA_SHREDS_THRESHOLD} arrive.`
          : `Active validator inside the ${MAX_ACTIVE_VALIDATORS.toLocaleString('en-US')}-node voting cap. Pays a ${VALIDATOR_ADMISSION_TICKET_SOL} SOL/day validator fee instead of per-slot vote transactions and earns rewards ${REWARD_SETTLEMENT_SLOT_DELAY} slots later.`,
        rows: [
          { label: 'Region & Stake', value: validator.region },
          {
            label: 'Role',
            value: isLeader ? 'Leader (4-slot window)' : 'Off-chain P2P Voter',
            tone: isLeader ? 'accent' : 'positive',
          },
          {
            label: 'Validator Fee',
            value: `${VALIDATOR_ADMISSION_TICKET_SOL} SOL/day burned`,
          },
          {
            label: 'Reward Posting',
            value: `Slot #${(this.slot + REWARD_SETTLEMENT_SLOT_DELAY).toLocaleString('en-US')} (+${REWARD_SETTLEMENT_SLOT_DELAY} slots)`,
          },
        ],
        meter: {
          label: isLeader ? 'Data Pieces Sent' : 'Stake Weight',
          valueText: isLeader
            ? `${shredsNow} / ${SHREDS_PER_SLICE} pieces`
            : `${validator.stakePct}% stake`,
          pct: barPct,
          tone: badgeTone,
        },
        references: [
          SOLANA_REFS.simd0326Economics,
          SOLANA_REFS.votorPool,
          SOLANA_REFS.leaderSchedule,
        ],
      };

      return {
        id: validator.id,
        name: validator.name,
        sublabel: validator.clientLabel,
        colorKey: validator.colorKey,
        metricLeft,
        metricRight,
        barPct,
        isLeader,
        isFaulty,
        prop: isLeader ? 'blueprint' : 'pickaxe',
        inspect,
      };
    });
  }

  private buildVoters(
    visualMs: number,
    notarNow: number,
    skipNow: number,
    finalNow: number,
    resolution: VotorResolution,
    standstillTimeoutMs: number,
  ): ProtocolVoterGroup {
    const active = visualMs >= 3_200;
    const nodding =
      resolution.certificate === 'FinalizeFast' ||
      resolution.certificate === 'Finalize' ||
      resolution.certificate === 'NotarizeFallback';
    const mood: 'idle' | 'happy' | 'alert' = !active
      ? 'idle'
      : resolution.skipped || this.script.equivocatingLeader
        ? 'alert'
        : nodding || resolution.round1 === 'NOTARIZED'
          ? 'happy'
          : 'idle';

    const badgeText =
      resolution.certificate === 'FinalizeFast'
        ? '1-ROUND FINAL'
        : resolution.certificate === 'Finalize'
          ? '2-ROUND FINAL'
          : resolution.certificate === 'NotarizeFallback'
            ? 'FALLBACK OK'
            : resolution.certificate === 'Skip'
              ? 'SKIPPED'
              : resolution.certificate === 'Notarize'
                ? 'ROUND 1 OK'
                : active
                  ? `${Math.max(notarNow, skipNow)}% VOTED`
                  : '2,000 CAP';

    const inspect: ProtocolInspectable = {
      id: 'sol-votor-committee',
      eyebrow: 'OFF-CHAIN VOTING COMMITTEE',
      title: 'Direct Peer-to-Peer Voters',
      badge: badgeText,
      badgeTone: certificateTone(resolution.certificate),
      explainer:
        'Alpenglow caps active voters at 2,000 so combined BLS proofs fit inside a single network packet. It survives 20% malicious + 20% offline stake (or up to 40% offline if no one attacks).',
      rows: [
        {
          label: 'Active Cap',
          value: `Up to ${MAX_ACTIVE_VALIDATORS.toLocaleString('en-US')} validators`,
        },
        {
          label: 'Fault Tolerance',
          value: `Survives ${BYZANTINE_TOLERANCE_PCT}% malicious + ${OFFLINE_TOLERANCE_PCT}% offline (${CRASH_TOLERANCE_PCT}% crash)`,
          tone: 'accent',
        },
        {
          label: 'Round 1 Tallies',
          value: `${notarNow}% approve · ${skipNow}% skip`,
          tone: notarNow >= FAST_FINALIZE_THRESHOLD_PCT ? 'positive' : 'neutral',
        },
        {
          label: 'Round 2 / Timeout',
          value:
            finalNow > 0
              ? `${finalNow}% Round 2 final votes`
              : `Stall timer ${standstillTimeoutMs}ms`,
        },
      ],
      meter: {
        label: 'Leading Quorum Share',
        valueText: `${Math.max(notarNow, skipNow, finalNow)}%`,
        pct: Math.max(notarNow, skipNow, finalNow),
        tone: certificateTone(resolution.certificate),
      },
      references: [
        SOLANA_REFS.certificateThresholds,
        SOLANA_REFS.votorPool,
        SOLANA_REFS.simd0326Votor,
      ],
    };

    return {
      title: 'Votor BLS Set (<=2k)',
      count: 6,
      badgeText,
      active,
      nodding,
      mood,
      inspect,
    };
  }

  private buildFlyingPackets(
    visualMs: number,
    leaderIndex: number,
    resolution: VotorResolution,
  ): readonly ProtocolFlyingPacket[] {
    const packets: ProtocolFlyingPacket[] = [];
    const leaderColor = SOLANA_VALIDATORS[leaderIndex]!.colorKey;

    if (visualMs >= 150 && visualMs <= 2_100) {
      packets.push({
        id: 'sol-pkt-slice',
        kind: 'envelope',
        fromZone: 'producer',
        producerIndex: leaderIndex,
        toTier: 1,
        progress: ramp(visualMs, 150, 1_900),
        label: this.script.equivocatingLeader ? 'SLICE A/B' : 'SLICE',
        colorKey: leaderColor,
      });
    }

    if (visualMs >= 900 && visualMs <= 3_300 && !this.script.shredsWithheld) {
      packets.push({
        id: 'sol-pkt-shreds',
        kind: 'parcel',
        fromZone: 'producer',
        producerIndex: leaderIndex,
        toTier: 2,
        progress: ramp(visualMs, 900, 3_100),
        label: '32/64 PCS',
        colorKey: leaderColor,
        blobCount: 4,
      });
    }

    if (visualMs >= 3_400 && visualMs <= 5_400) {
      packets.push({
        id: 'sol-pkt-r1',
        kind: 'vote',
        fromZone: 'voters',
        producerIndex: leaderIndex,
        toTier: 3,
        progress: ramp(visualMs, 3_400, 5_200),
        label: this.script.skipPct >= SKIP_THRESHOLD_PCT ? 'SKIP' : 'NOTAR',
        colorKey: 'mint',
      });
    }

    if (
      visualMs >= 5_400 &&
      visualMs <= 7_000 &&
      resolution.round1 !== 'FAST_FINALIZED' &&
      resolution.round1 !== 'SKIPPED'
    ) {
      packets.push({
        id: 'sol-pkt-r2',
        kind: 'vote',
        fromZone: 'voters',
        producerIndex: leaderIndex,
        toTier: 3,
        progress: ramp(visualMs, 5_400, 6_850),
        label: this.script.fallbackNotarPct > 0 ? 'FALLBACK' : 'FINAL',
        colorKey: 'amber',
      });
    }

    return packets;
  }

  private buildTier1(
    leader: (typeof SOLANA_VALIDATORS)[number],
    leaderIndex: number,
    windowPos: number,
    visualMs: number,
    shredsNow: number,
  ): ProtocolFrame['tier1'] {
    const stepBars: readonly ProtocolStepBar[] = SOLANA_VALIDATORS.map(
      (validator, idx) => ({
        label: validator.name.slice(0, 6),
        pct:
          idx === leaderIndex
            ? Math.max(18, Math.round((shredsNow / SHREDS_PER_SLICE) * 100))
            : validator.stakePct * 2,
        colorKey: validator.colorKey,
        highlight: idx === leaderIndex,
      }),
    );

    const cardTags: readonly ProtocolTier1Tag[] = [
      {
        text: `WIN ${windowPos}/${NUM_CONSECUTIVE_LEADER_SLOTS}`,
        tone: 'accent',
      },
      {
        text: `${SLOT_DURATION_MS}ms SLOT`,
        tone: 'neutral',
      },
      {
        text: this.script.equivocatingLeader
          ? 'SPLIT A/B'
          : this.script.shredsWithheld
            ? 'STALLED'
            : `${VALIDATOR_ADMISSION_TICKET_SOL} SOL/day fee`,
        tone:
          this.script.equivocatingLeader || this.script.shredsWithheld
            ? 'danger'
            : 'positive',
      },
    ];

    const sealStamped = visualMs >= 1_500 && !this.script.shredsWithheld;
    const sealTone: FrameTone = this.script.shredsWithheld
      ? 'danger'
      : this.script.equivocatingLeader
        ? 'warning'
        : sealStamped
          ? 'positive'
          : 'neutral';

    const inspect: ProtocolInspectable = {
      id: 'sol-tier1-leader',
      eyebrow: '01 · LEADER WINDOW & DATA STREAM',
      title: `${leader.name} · Slot ${windowPos}/${NUM_CONSECUTIVE_LEADER_SLOTS}`,
      badge: this.script.variantTag,
      badgeTone: sealTone,
      explainer:
        'Solana schedules each leader for 4 consecutive 400ms slots. The leader streams transactions continuously as encoded block slices rather than waiting until the end of the slot.',
      rows: [
        { label: 'Leader', value: `${leader.name} (${leader.clientLabel})` },
        {
          label: 'Window Position',
          value: `Slot ${windowPos} of ${NUM_CONSECUTIVE_LEADER_SLOTS}`,
          tone: 'accent',
        },
        {
          label: 'Timing Budget',
          value: `${DELTA_MS}ms vote target · ${DELTA_TIMEOUT_MS}ms skip timeout`,
        },
        {
          label: 'Validator Economics',
          value: `${VALIDATOR_ADMISSION_TICKET_SOL} SOL/day validator fee · rewards +${REWARD_SETTLEMENT_SLOT_DELAY} slots`,
        },
      ],
      meter: {
        label: 'Data Pieces Sent',
        valueText: `${shredsNow} / ${SHREDS_PER_SLICE} pieces`,
        pct: Math.round((shredsNow / SHREDS_PER_SLICE) * 100),
        tone: sealTone,
      },
      references: [
        SOLANA_REFS.leaderSchedule,
        SOLANA_REFS.simd0326Economics,
        SOLANA_REFS.simd0326Votor,
      ],
    };

    return {
      title: '01 · Leader Window & Data Stream',
      timing: '0ms–90ms',
      subtitle: `${leader.name} · Slot ${windowPos}/${NUM_CONSECUTIVE_LEADER_SLOTS} · Direct peer-to-peer voting`,
      active: visualMs < 2_200,
      chartTitle: 'Validator Stake & Output',
      chartRightLabel: '20% + 20% Safe',
      stepBars,
      cardHeadline: this.script.equivocatingLeader
        ? `${leader.name} sends competing blocks A & B`
        : this.script.shredsWithheld
          ? `${leader.name} stalls (under 32 pieces)`
          : `${leader.name} streams 64 data pieces`,
      cardTags,
      cardFooter: `Single-packet BLS proofs · rewards +${REWARD_SETTLEMENT_SLOT_DELAY} slots`,
      sealLabel: this.script.shredsWithheld
        ? 'STALL'
        : this.script.equivocatingLeader
          ? 'SPLIT'
          : 'SLICE',
      sealTone,
      sealStamped,
      proposerMood:
        this.script.shredsWithheld || this.script.equivocatingLeader
          ? 'alert'
          : sealStamped
            ? 'happy'
            : 'idle',
      inspect,
    };
  }

  private buildTier2(
    visualMs: number,
    shredsNow: number,
    resolution: VotorResolution,
  ): ProtocolFrame['tier2'] {
    const decoded = canReconstructSlice(shredsNow);
    const shredPct = Math.round((shredsNow / SHREDS_PER_SLICE) * 100);
    const decodePct = decoded
      ? 100
      : Math.round((shredsNow / DATA_SHREDS_THRESHOLD) * 100);

    const parcelState: ProtocolFrame['tier2']['parcelState'] =
      this.script.shredsWithheld && visualMs >= 1_800
        ? 'withheld'
        : decoded
          ? 'delivered'
          : visualMs >= 500
            ? 'arriving'
            : 'none';

    const parcelBlobs = Math.min(6, Math.ceil((shredsNow / SHREDS_PER_SLICE) * 6));

    const topBadge: ProtocolTier2Badge = {
      text: decoded
        ? `DECODED >=${DATA_SHREDS_THRESHOLD}`
        : this.script.shredsWithheld
          ? `SHORT <${DATA_SHREDS_THRESHOLD}`
          : 'STREAMING',
      tone: decoded
        ? 'positive'
        : this.script.shredsWithheld
          ? 'danger'
          : 'accent',
    };

    const bottomBadge: ProtocolTier2Badge = {
      text: decoded ? 'SLICE READY' : `${DATA_SHREDS_THRESHOLD - Math.min(DATA_SHREDS_THRESHOLD, shredsNow)} NEED`,
      tone: decoded ? 'positive' : this.script.shredsWithheld ? 'danger' : 'warning',
    };

    const inspect: ProtocolInspectable = {
      id: 'sol-tier2-rotor',
      eyebrow: '02 · BLOCK DATA REBUILD',
      title: '32 of 64 Data Pieces Needed to Rebuild',
      badge: decoded ? '32/64 REBUILT' : `${shredsNow}/64 PIECES`,
      badgeTone: topBadge.tone,
      explainer:
        'Each block slice is split into 64 pieces (32 data + 32 recovery). Any 32 of 64 data pieces are enough to rebuild the block. Rollout note: Votor ships on Turbine first, with Rotor following in a separate upgrade.',
      rows: [
        {
          label: 'Pieces Received',
          value: `${shredsNow} / ${SHREDS_PER_SLICE} (${DATA_SHREDS_THRESHOLD} data + ${CODING_SHREDS_COUNT} recovery)`,
          tone: topBadge.tone,
        },
        {
          label: 'Rebuild Threshold',
          value: `${DATA_SHREDS_THRESHOLD} of ${SHREDS_PER_SLICE} pieces (50% loss tolerance)`,
        },
        {
          label: 'Block Status',
          value: decoded
            ? 'Rebuilt and ready for Round 1 votes'
            : 'Too few pieces to approve',
          tone: decoded ? 'positive' : 'danger',
        },
        {
          label: 'Rollout Note',
          value: 'Votor ships on Turbine first; Rotor follows in a separate upgrade',
        },
      ],
      meter: {
        label: 'Block Rebuild Progress',
        valueText: `${shredsNow} / ${SHREDS_PER_SLICE}`,
        pct: shredPct,
        tone: topBadge.tone,
      },
      references: [SOLANA_REFS.simd0326Votor, SOLANA_REFS.votorPool],
    };

    return {
      title: '02 · 32 of 64 Data Pieces',
      timing: '90ms–170ms',
      subtitle: decoded
        ? `Block rebuilt at ${shredsNow} of ${SHREDS_PER_SLICE} pieces`
        : `${DATA_SHREDS_THRESHOLD} of ${SHREDS_PER_SLICE} data pieces needed to rebuild the block`,
      active: visualMs >= 1_600 && visualMs < 3_800,
      topMeter: {
        label: 'Data Pieces Received',
        valueText: `${shredsNow}/${SHREDS_PER_SLICE}`,
        fillPct: shredPct,
        thresholdPct: 50,
        thresholdLabel: '32 of 64',
        tone: topBadge.tone,
      },
      topBadge,
      bottomMeter: {
        label: 'Block Reconstruction',
        valueText: decoded ? '100% READY' : `${decodePct}%`,
        fillPct: decodePct,
        thresholdPct: 100,
        thresholdLabel: 'REBUILT',
        tone:
          resolution.skipped && !decoded
            ? 'danger'
            : decoded
              ? 'positive'
              : 'accent',
      },
      bottomBadge,
      parcelState,
      parcelBlobs,
      inspect,
    };
  }

  private buildTier3(
    visualMs: number,
    notarNow: number,
    skipNow: number,
    finalNow: number,
    fallbackNotarNow: number,
    fallbackSkipNow: number,
    instantTotalNotar: number,
    instantMaxNotar: number,
    resolution: VotorResolution,
    finalOutcome: VotorResolution,
    standstillTimeoutMs: number,
  ): ProtocolFrame['tier3'] {
    const meters: ProtocolMeter[] = [
      {
        label: 'Round 1 vote (80% instant / 60% approve)',
        valueText: `${notarNow}%`,
        fillPct: notarNow,
        thresholdPct: FAST_FINALIZE_THRESHOLD_PCT,
        thresholdLabel: '80% FAST',
        tone:
          notarNow >= FAST_FINALIZE_THRESHOLD_PCT
            ? 'positive'
            : notarNow >= SLOW_NOTARIZE_THRESHOLD_PCT
              ? 'accent'
              : 'neutral',
      },
    ];

    if (
      this.script.skipPct >= SKIP_THRESHOLD_PCT ||
      this.script.equivocatingLeader
    ) {
      const combinedSkip = skipNow + fallbackSkipNow;
      meters.push({
        label: this.script.equivocatingLeader
          ? 'Split-vote fallback approval (need 60%)'
          : 'Skip votes (400ms timeout, need 60%)',
        valueText: this.script.equivocatingLeader
          ? `${notarNow + fallbackNotarNow}%`
          : `${combinedSkip}%`,
        fillPct: this.script.equivocatingLeader
          ? notarNow + fallbackNotarNow
          : combinedSkip,
        thresholdPct: NOTAR_FALLBACK_THRESHOLD_PCT,
        thresholdLabel: '60% SEAL',
        tone: this.script.equivocatingLeader
          ? resolution.notarFallbackReached
            ? 'warning'
            : 'accent'
          : combinedSkip >= SKIP_THRESHOLD_PCT
            ? 'danger'
            : 'warning',
      });
    } else {
      meters.push({
        label: 'Round 2 final vote (60% two-round path)',
        valueText:
          resolution.round1 === 'FAST_FINALIZED'
            ? 'SKIPPED (INSTANT)'
            : `${finalNow}%`,
        fillPct:
          resolution.round1 === 'FAST_FINALIZED' ? 100 : finalNow,
        thresholdPct: SLOW_FINALIZE_THRESHOLD_PCT,
        thresholdLabel: '60% FINAL',
        tone:
          resolution.round1 === 'FAST_FINALIZED'
            ? 'positive'
            : finalNow >= SLOW_FINALIZE_THRESHOLD_PCT
              ? 'accent'
              : 'neutral',
      });
    }

    if (this.script.equivocatingLeader) {
      const skipSafetySum = Math.max(
        0,
        skipNow + instantTotalNotar - instantMaxNotar,
      );
      meters.push({
        label: `Split-vote fallback (approve: ${resolution.safeToNotar ? 'YES' : 'NO'}, skip: ${skipSafetySum}%)`,
        valueText: `${Math.min(100, skipSafetySum)}%`,
        fillPct: Math.min(100, skipSafetySum),
        thresholdPct: 40,
        thresholdLabel: '40% SAFE',
        tone: resolution.safeToNotar || resolution.safeToSkip ? 'warning' : 'neutral',
      });
    }

    const graphNodes = this.buildConsensusGraph(
      visualMs,
      notarNow,
      skipNow,
      finalNow,
      fallbackNotarNow,
      resolution,
      finalOutcome,
      standstillTimeoutMs,
    );

    const cert = resolution.certificate;
    const certTone = certificateTone(cert);
    const inspectorSign: ProtocolFrame['tier3']['inspectorSign'] =
      cert === 'FinalizeFast' || cert === 'Finalize' || cert === 'NotarizeFallback'
        ? 'full'
        : cert === 'Skip'
          ? 'empty'
          : 'none';

    const graphBadge: ProtocolTier2Badge = {
      text:
        cert !== 'None'
          ? cert
          : resolution.round1 === 'SPLIT'
            ? 'FALLBACK'
            : 'VOTING',
      tone: certTone,
    };

    const inspect: ProtocolInspectable = {
      id: 'sol-tier3-votor',
      eyebrow: '03 · DUAL-PATH VOTING',
      title: 'Instant 80% vs 2-Round 60% vs Split Fallback',
      badge:
        cert === 'FinalizeFast'
          ? '1-ROUND FINAL'
          : cert === 'Finalize'
            ? '2-ROUND FINAL'
            : cert === 'NotarizeFallback'
              ? 'FALLBACK OK'
              : cert === 'Skip'
                ? 'SKIPPED'
                : 'VOTING',
      badgeTone: certTone,
      explainer:
        'Votor uses two voting speeds: 80%+ Round 1 votes lock in instant 1-round finality (~100–150ms), while 60%–79% enters Round 2 final votes (60%+ seals in ~150–200ms). Split votes use a 40% split-vote fallback to avoid stalling.',
      rows: [
        {
          label: 'Round 1 Result',
          value:
            resolution.round1 === 'FAST_FINALIZED'
              ? 'Instant 1-round finality'
              : resolution.round1 === 'NOTARIZED'
                ? 'Approved (moving to Round 2)'
                : resolution.round1 === 'SKIPPED'
                  ? 'Skipped'
                  : 'Split vote',
          tone: certTone,
        },
        {
          label: 'Round 2 Result',
          value:
            resolution.round1 === 'FAST_FINALIZED'
              ? 'Skipped (already final in Round 1)'
              : resolution.round2 === 'FINALIZED_SLOW'
                ? 'Finalized in Round 2'
                : 'Pending',
        },
        {
          label: 'Split-Vote Fallback',
          value: `Approve: ${resolution.safeToNotar ? 'Ready' : 'No'} · Skip: ${resolution.safeToSkip ? 'Ready' : 'No'} (max ${MAX_FALLBACK_BLOCKS} blocks)`,
        },
        {
          label: 'Stall Backoff',
          value: `${standstillTimeoutMs}ms (starts at ${DELTA_STANDSTILL_MS}ms, +5% per step)`,
        },
      ],
      meter: {
        label: 'Instant Finality Progress',
        valueText: `${notarNow}% / ${FAST_FINALIZE_THRESHOLD_PCT}%`,
        pct: notarNow,
        tone: certTone,
      },
      references: [
        SOLANA_REFS.certificateThresholds,
        SOLANA_REFS.fallbackSafety,
        SOLANA_REFS.simd0326Standstill,
      ],
    };

    return {
      title: '03 · Dual-Path Voting',
      timing: '170ms–350ms',
      subtitle:
        cert === 'FinalizeFast'
          ? `Instant 1-round finality (${notarNow}% >= 80%) in ${this.script.leaderLatencyMs}ms`
          : cert === 'Finalize'
            ? `2-round finality (${notarNow}% Round 1, ${finalNow}% Round 2 >= 60%)`
            : cert === 'Skip'
              ? `Skip proof (${skipNow}% >= 60%) at ${DELTA_TIMEOUT_MS}ms timeout`
              : cert === 'NotarizeFallback'
                ? `Split-vote fallback (${notarNow + fallbackNotarNow}% >= 60%) rescued the slot`
                : 'Off-chain voting across 80% instant and 60% two-round paths',
      active: visualMs >= 3_400,
      meters,
      sealLabel: certificateShortBadge(cert),
      sealTone: certTone,
      inspectorSign,
      graphTitle: 'Votor Voting Paths',
      graphBadge,
      graphNodes,
      inspect,
    };
  }

  private buildConsensusGraph(
    visualMs: number,
    notarNow: number,
    skipNow: number,
    finalNow: number,
    fallbackNotarNow: number,
    resolution: VotorResolution,
    finalOutcome: VotorResolution,
    standstillTimeoutMs: number,
  ): readonly ProtocolGraphNode[] {
    const parentSlot = this.slot - 1;
    const isFastWin = finalOutcome.certificate === 'FinalizeFast';
    const isSlowWin = finalOutcome.certificate === 'Finalize';
    const isSkipOrFbWin =
      finalOutcome.certificate === 'Skip' ||
      finalOutcome.certificate === 'NotarizeFallback';

    const certStamped = resolution.certificate !== 'None';
    const winningRow = isFastWin ? 0 : isSlowWin ? 1 : 2;
    const winningBranchId = isFastWin ? 'sol-g-fast' : isSlowWin ? 'sol-g-slow' : 'sol-g-fb';

    const nodes: ProtocolGraphNode[] = [
      {
        id: 'sol-g-parent',
        column: 0,
        row: 1,
        label: formatShortSlot(parentSlot),
        tone: 'positive',
        isHead: false,
        isOrphaned: false,
        parentId: null,
        inspect: {
          id: 'sol-node-parent',
          eyebrow: 'FINALIZED PARENT',
          title: `Parent Slot #${parentSlot.toLocaleString('en-US')}`,
          badge: 'FINALIZED',
          badgeTone: 'positive',
          explainer:
            'Previously finalized Alpenglow slot sealed by a single-UDP BLS12-381 certificate. All honest validators anchor their Round 1 votes on this parent.',
          rows: [
            { label: 'Slot', value: `#${parentSlot.toLocaleString('en-US')}` },
            { label: 'Status', value: 'Irreversible BLS Finality', tone: 'positive' },
          ],
          references: [SOLANA_REFS.certificateThresholds],
        },
      },
    ];

    if (this.script.equivocatingLeader) {
      nodes.push(
        {
          id: 'sol-g-prop-a',
          column: 1,
          row: 0,
          label: `${formatShortSlot(this.slot)}·A`,
          tone: 'warning',
          isHead: false,
          isOrphaned: false,
          parentId: 'sol-g-parent',
          inspect: {
            id: 'sol-node-prop-a',
            eyebrow: 'SPLIT PROPOSAL A',
            title: `Competing Block A (${this.script.notarPct}%)`,
            badge: 'FALLBACK OK',
            badgeTone: 'warning',
            explainer:
              'Leading split candidate holding 42% of Round 1 votes. Because 42% clears the 40% split-vote fallback threshold, validators can rally behind Block A.',
            rows: [
              { label: 'Round 1 Votes', value: `${notarNow}% (target ${this.script.notarPct}%)` },
              {
                label: 'Fallback Approval Ready',
                value: resolution.safeToNotar ? 'Yes (40%+)' : 'Pending',
                tone: 'warning',
              },
            ],
            references: [SOLANA_REFS.fallbackSafety],
          },
        },
        {
          id: 'sol-g-prop-b',
          column: 1,
          row: 2,
          label: `${formatShortSlot(this.slot)}·B`,
          tone: 'danger',
          isHead: false,
          isOrphaned: certStamped,
          parentId: 'sol-g-parent',
          inspect: {
            id: 'sol-node-prop-b',
            eyebrow: 'SPLIT PROPOSAL B',
            title: `Competing Block B (${this.script.totalNotarPct - this.script.maxNotarBlockPct}%)`,
            badge: 'ORPHANED',
            badgeTone: 'danger',
            explainer:
              'Minority conflicting block sent by the same leader. Its split votes count toward the 40% skip fallback floor.',
            rows: [
              {
                label: 'Block B Share',
                value: `${this.script.totalNotarPct - this.script.maxNotarBlockPct}%`,
                tone: 'danger',
              },
              {
                label: 'Fallback Cap',
                value: `${this.script.fallbackBlocksCount} / ${MAX_FALLBACK_BLOCKS} blocks`,
              },
            ],
            references: [SOLANA_REFS.fallbackSafety],
          },
        },
      );
    } else {
      nodes.push({
        id: 'sol-g-prop',
        column: 1,
        row: 1,
        label: formatShortSlot(this.slot),
        tone: this.script.shredsWithheld ? 'danger' : 'accent',
        isHead: false,
        isOrphaned: resolution.skipped,
        parentId: 'sol-g-parent',
        inspect: {
          id: 'sol-node-prop',
          eyebrow: 'CURRENT SLOT PROPOSAL',
          title: `Slot #${this.slot.toLocaleString('en-US')} Block`,
          badge: this.script.shredsWithheld ? 'INCOMPLETE' : '32/64 PIECES',
          badgeTone: this.script.shredsWithheld ? 'danger' : 'accent',
          explainer:
            'Candidate block split into 64 data pieces. Validators cast Round 1 votes once 32 pieces arrive to rebuild it.',
          rows: [
            { label: 'Slot', value: `#${this.slot.toLocaleString('en-US')}` },
            {
              label: 'Data Pieces',
              value: `${this.script.shredsTarget} / ${SHREDS_PER_SLICE}`,
            },
          ],
          references: [SOLANA_REFS.simd0326Votor],
        },
      });
    }

    const propMainId = this.script.equivocatingLeader
      ? 'sol-g-prop-a'
      : 'sol-g-prop';

    nodes.push(
      {
        id: 'sol-g-fast',
        column: 2,
        row: 0,
        label: 'FAST 80%',
        tone: isFastWin ? 'positive' : 'neutral',
        isHead: isFastWin && !certStamped && visualMs >= 3_400,
        isOrphaned: certStamped && !isFastWin,
        parentId: propMainId,
        inspect: {
          id: 'sol-node-fast',
          eyebrow: 'INSTANT FINALITY PATH',
          title: 'Instant 1-Round Finality (80%+)',
          badge: `${notarNow}% / 80%`,
          badgeTone: notarNow >= FAST_FINALIZE_THRESHOLD_PCT ? 'positive' : 'neutral',
          explainer:
            'When 80%+ of stake casts a Round 1 vote, the slot reaches instant 1-round finality in ~100–150ms without needing Round 2.',
          rows: [
            { label: 'Threshold', value: '80%+ Round 1 votes' },
            { label: 'Current Tally', value: `${notarNow}%` },
          ],
          references: [SOLANA_REFS.certificateThresholds],
        },
      },
      {
        id: 'sol-g-slow',
        column: 2,
        row: 1,
        label: 'SLOW 60%',
        tone: isSlowWin ? 'accent' : 'neutral',
        isHead: isSlowWin && !certStamped && visualMs >= 5_400,
        isOrphaned: certStamped && !isSlowWin,
        parentId: propMainId,
        inspect: {
          id: 'sol-node-slow',
          eyebrow: '2-ROUND FINALITY PATH',
          title: '2-Round Finality (60%+)',
          badge: `${finalNow}% / 60%`,
          badgeTone: isSlowWin ? 'accent' : 'neutral',
          explainer:
            'When Round 1 lands between 60% and 79%, validators cast a Round 2 final vote. At 60%+, the slot seals in ~150–200ms.',
          rows: [
            { label: 'Round 1 Votes', value: `${notarNow}% (need 60%+)` },
            { label: 'Round 2 Final Votes', value: `${finalNow}% (need 60%+)` },
          ],
          references: [SOLANA_REFS.certificateThresholds],
        },
      },
      {
        id: 'sol-g-fb',
        column: 2,
        row: 2,
        label: this.script.equivocatingLeader ? 'FALLBACK' : 'SKIP 60%',
        tone: isSkipOrFbWin
          ? finalOutcome.certificate === 'Skip'
            ? 'danger'
            : 'warning'
          : 'neutral',
        isHead: isSkipOrFbWin && !certStamped && visualMs >= 4_200,
        isOrphaned: certStamped && !isSkipOrFbWin,
        parentId: propMainId,
        inspect: {
          id: 'sol-node-fb',
          eyebrow: 'SKIP & FALLBACK PATH',
          title: 'Skip or Split-Vote Fallback Recovery',
          badge: this.script.equivocatingLeader
            ? `${notarNow + fallbackNotarNow}% FB`
            : `${skipNow}% SKIP`,
          badgeTone: finalOutcome.certificate === 'Skip' ? 'danger' : 'warning',
          explainer:
            'Handles offline leaders (60%+ skip votes at the 400ms timeout) and split votes using 40% split-vote fallback rules so the chain never stalls.',
          rows: [
            { label: 'Skip Threshold', value: '60%+ skip votes' },
            {
              label: 'Fallback Approval',
              value: `${notarNow + fallbackNotarNow}% (need 60%+, max ${MAX_FALLBACK_BLOCKS} blocks)`,
            },
            {
              label: 'Stall Backoff',
              value: `${standstillTimeoutMs}ms (+5% per window, max 3,600s)`,
            },
          ],
          references: [
            SOLANA_REFS.certificateThresholds,
            SOLANA_REFS.fallbackSafety,
            SOLANA_REFS.simd0326Standstill,
          ],
        },
      },
      {
        id: 'sol-g-cert',
        column: 3,
        row: winningRow,
        label: certStamped ? certificateShortBadge(resolution.certificate) : 'BLS?',
        tone: certStamped ? certificateTone(resolution.certificate) : 'neutral',
        isHead: certStamped,
        isOrphaned: false,
        parentId: winningBranchId,
        inspect: {
          id: 'sol-node-cert',
          eyebrow: 'SINGLE-PACKET BLS PROOF',
          title: certStamped
            ? resolution.certificate === 'FinalizeFast'
              ? 'Instant 1-Round Finality Proof'
              : resolution.certificate === 'Finalize'
                ? '2-Round Finality Proof'
                : resolution.certificate === 'NotarizeFallback'
                  ? 'Fallback Approval Proof'
                  : 'Skip Proof'
            : 'Waiting for Quorum',
          badge: certificateShortBadge(resolution.certificate),
          badgeTone: certificateTone(resolution.certificate),
          explainer:
            'Combined BLS proof showing validator quorum within a single network packet across up to 2,000 active voters.',
          rows: [
            {
              label: 'Outcome',
              value:
                resolution.certificate === 'FinalizeFast'
                  ? 'Instant 1-round finality'
                  : resolution.certificate === 'Finalize'
                    ? '2-round finality'
                    : resolution.certificate === 'NotarizeFallback'
                      ? 'Fallback approval'
                      : resolution.certificate === 'Skip'
                        ? 'Slot skipped'
                        : 'Pending',
            },
            {
              label: 'Observed Latency',
              value: `${this.script.leaderLatencyMs}ms`,
            },
            {
              label: 'Reward Settlement',
              value: `Slot #${(this.slot + REWARD_SETTLEMENT_SLOT_DELAY).toLocaleString('en-US')}`,
            },
          ],
          references: [
            SOLANA_REFS.certificateThresholds,
            SOLANA_REFS.simd0326Economics,
          ],
        },
      },
    );

    return nodes;
  }

  private buildTier4(
    windowStart: number,
    leaderIndex: number,
    visualMs: number,
    shredsNow: number,
    resolution: VotorResolution,
    standstillTimeoutMs: number,
  ): ProtocolFrame['tier4'] {
    const ribbon: ProtocolRibbonBlock[] = this.history
      .slice(-5)
      .map((item) => {
        const leaderName = SOLANA_VALIDATORS[item.leaderIndex]!.name;
        const tone = certificateTone(item.certificate);
        const badge = certificateShortBadge(item.certificate);
        return {
          id: `sol-rib-${item.slot}`,
          label: formatShortSlot(item.slot),
          badge,
          tone,
          isCurrent: false,
          isOrphaned: item.certificate === 'Skip',
          isSplitEmpty: item.certificate === 'Skip',
          inspect: {
            id: `sol-rib-inspect-${item.slot}`,
            eyebrow: 'SETTLED SLOT',
            title: `Slot #${item.slot.toLocaleString('en-US')} · ${badge}`,
            badge,
            badgeTone: tone,
            explainer: `Settled by ${leaderName} in ${item.latencyMs}ms with ${item.shredsReceived} of ${SHREDS_PER_SLICE} data pieces.`,
            rows: [
              { label: 'Leader', value: leaderName },
              { label: 'R1 / R2 / Skip', value: `${item.notarPct}% / ${item.finalVotePct}% / ${item.skipPct}%` },
              { label: 'Rewards Posted', value: `Slot #${(item.slot + REWARD_SETTLEMENT_SLOT_DELAY).toLocaleString('en-US')}` },
            ],
            references: [SOLANA_REFS.certificateThresholds],
          },
        };
      });

    const currentCert = resolution.certificate;
    const currentTone = certificateTone(currentCert);
    const currentBadge =
      currentCert === 'None' ? 'LIVE' : certificateShortBadge(currentCert);
    ribbon.push({
      id: `sol-rib-${this.slot}`,
      label: formatShortSlot(this.slot),
      badge: currentBadge,
      tone: currentCert === 'None' ? 'accent' : currentTone,
      isCurrent: true,
      isOrphaned: currentCert === 'Skip',
      isSplitEmpty: currentCert === 'Skip',
      inspect: {
        id: `sol-rib-inspect-${this.slot}`,
        eyebrow: 'ACTIVE ALPENGLOW SLOT',
        title: `Slot #${this.slot.toLocaleString('en-US')}`,
        badge: currentBadge,
        badgeTone: currentCert === 'None' ? 'accent' : currentTone,
        explainer:
          'Active 400ms Alpenglow slot moving through 32-of-64 data piece reconstruction and dual-path voting.',
        rows: [
          { label: 'Data Pieces', value: `${shredsNow} / ${SHREDS_PER_SLICE}` },
          { label: 'Status', value: currentBadge },
          { label: 'Stall Timer', value: `${standstillTimeoutMs}ms` },
        ],
        references: [SOLANA_REFS.simd0326Votor],
      },
    });

    const windowLeader = SOLANA_VALIDATORS[leaderIndex]!;
    const footerCells: ProtocolFooterCell[] = [];
    for (let offset = 0; offset < NUM_CONSECUTIVE_LEADER_SLOTS; offset += 1) {
      const cellSlot = windowStart + offset;
      const pastRecord = this.history.find((rec) => rec.slot === cellSlot);
      const isCurrent = cellSlot === this.slot;

      let tone: FrameTone = 'neutral';
      let badge = 'NEXT';
      let pips: readonly boolean[] = [false, false, false, false];
      let statusSummary = `Queued in ${windowLeader.name}'s 4-slot window`;

      if (pastRecord !== undefined) {
        tone = certificateTone(pastRecord.certificate);
        badge = certificateShortBadge(pastRecord.certificate);
        const decoded = canReconstructSlice(pastRecord.shredsReceived);
        const sealed = pastRecord.certificate !== 'None';
        pips = [decoded, true, sealed, pastRecord.certificate !== 'Skip'];
        statusSummary = `Sealed ${pastRecord.certificate} in ${pastRecord.latencyMs}ms`;
      } else if (isCurrent) {
        tone = currentCert === 'None' ? 'accent' : currentTone;
        badge = currentCert === 'None' ? 'NOW' : currentBadge;
        pips = [
          canReconstructSlice(shredsNow),
          visualMs >= 3_800,
          visualMs >= 5_800 || currentCert === 'FinalizeFast',
          currentCert !== 'None',
        ];
        statusSummary = `Active slot (${offset + 1}/${NUM_CONSECUTIVE_LEADER_SLOTS}) · ${currentCert}`;
      }

      footerCells.push({
        id: `sol-win-${cellSlot}`,
        label: `W${offset + 1} · ${formatShortSlot(cellSlot)}`,
        badge,
        tone,
        pips,
        meta: `${windowLeader.name.slice(0, 6)} · s+8`,
        inspect: {
          id: `sol-win-inspect-${cellSlot}`,
          eyebrow: '4-SLOT LEADER WINDOW',
          title: `Window Slot ${offset + 1}/${NUM_CONSECUTIVE_LEADER_SLOTS} (#${cellSlot.toLocaleString('en-US')})`,
          badge,
          badgeTone: tone,
          explainer: `${statusSummary}. Each leader gets 4 consecutive 400ms slots before rotation, and vote rewards settle ${REWARD_SETTLEMENT_SLOT_DELAY} slots later.`,
          rows: [
            { label: 'Window Leader', value: windowLeader.name },
            { label: 'Slot Pacing', value: `${SLOT_DURATION_MS}ms` },
            {
              label: 'Reward Slot',
              value: `#${(cellSlot + REWARD_SETTLEMENT_SLOT_DELAY).toLocaleString('en-US')} (+${REWARD_SETTLEMENT_SLOT_DELAY} slots)`,
            },
            {
              label: 'Stall Cap',
              value: `${standstillTimeoutMs}ms (max 3,600s)`,
            },
          ],
          references: [
            SOLANA_REFS.leaderSchedule,
            SOLANA_REFS.simd0326Economics,
            SOLANA_REFS.simd0326Standstill,
          ],
        },
      });
    }

    return {
      title: '04 · Finalized Chain & 4-Slot Leader Window',
      subtitle: `400ms slots · ${windowLeader.name} window (${NUM_CONSECUTIVE_LEADER_SLOTS} slots) · Stall timer ${standstillTimeoutMs}ms`,
      active: visualMs >= 6_800,
      ribbon,
      footerCells,
    };
  }
}

export function createSolanaEngine(
  initialScenario = 'live-loop',
  seed = 20260326,
): SolanaSimulation {
  return new SolanaSimulation(initialScenario, seed);
}
