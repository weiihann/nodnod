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
  ProtocolPhase,
  ProtocolProducer,
  ProtocolRibbonBlock,
  ProtocolScenario,
  ProtocolStepBar,
  ProtocolStepResult,
  ProtocolTier1Data,
  ProtocolTier1Tag,
  ProtocolTier2Data,
  ProtocolTier3Data,
  ProtocolTier4Data,
  ProtocolVoterGroup,
} from '../../core/protocol.ts';
import {
  BYZANTINE_PEER_BLOCK_HOURS,
  CERTIFICATION_TIMEOUT_MS,
  COMMITTEE_SIZE,
  COMMONWARE_CONSENSUS_VERSION,
  DEFAULT_BLOCK_GAS_LIMIT,
  DEFAULT_TARGET_BLOCK_TIME_MS,
  LEADER_TIMEOUT_MS,
  NETWORK_BUDGET_MAX_MS,
  NETWORK_BUDGET_MIN_MS,
  QUARTER_DURATION_MS,
  SKIP_TIMEOUT_MS,
  TEMPO_ACCENT,
  TEMPO_CHAIN_ID,
  TEMPO_EPOCH_LENGTH,
  TEMPO_FORK_NAME,
  TEMPO_GUIDE,
  TEMPO_MAINNET_CHAIN_ID,
  TEMPO_MAINNET_NAME,
  TEMPO_MAX_PEERS,
  TEMPO_REFS,
  TEMPO_SPEC,
  TEMPO_T1_GENERAL_GAS_LIMIT,
  TEMPO_VALIDATORS,
  TIMEOUT_RETRY_MS,
  VIEW_RETENTION,
  VISUAL_DURATION_MS,
} from './constants.ts';
import {
  canCastFinalize,
  computePaymentLaneGas,
  computeVrfSeedHex,
  detectSimplexFault,
  hasSimplexQuorum,
  maxFaults,
  resolveDkgEpochPhase,
  selectVrfLeaderIndex,
  shouldSkipInactiveLeader,
  simplexQuorum,
  validateSimplexTimeouts,
  type DkgEpochPhase,
  type PaymentLaneGasAllocation,
  type SimplexFaultKind,
  type SimplexVote,
} from './rules.ts';
import {
  isTempoScenarioId,
  resolveModeForView,
  TEMPO_MODE_PROFILES,
  TEMPO_SCENARIOS,
  type TempoModeProfile,
  type TempoScenarioId,
  type TempoViewMode,
} from './scenarios.ts';

export type TempoViewHistoryStatus =
  | 'FINALIZED'
  | 'NOTARIZED'
  | 'NULLIFIED'
  | 'FAULT_BLOCKED';

export interface TempoViewRecord {
  readonly view: number;
  readonly blockHeight: number;
  readonly leaderIndex: number;
  readonly mode: TempoViewMode;
  readonly status: TempoViewHistoryStatus;
  readonly notarized: boolean;
  readonly finalized: boolean;
  readonly nullified: boolean;
  readonly faultKind: SimplexFaultKind;
  readonly paymentTxCount: number;
  readonly generalGasUsed: number;
  readonly paymentLaneGasReserved: number;
}

interface TempoViewContext {
  readonly view: number;
  readonly blockHeight: number;
  readonly epoch: number;
  readonly blockInEpoch: number;
  readonly dkgPhase: DkgEpochPhase;
  readonly leaderIndex: number;
  readonly vrfSeedHex: string;
  readonly mode: TempoViewMode;
  readonly profile: TempoModeProfile;
  readonly quorumRequired: number;
  readonly maxByzantine: number;
  readonly gasAllocation: PaymentLaneGasAllocation;
  readonly sampleVotes: readonly SimplexVote[];
  readonly detectedFault: SimplexFaultKind;
  readonly leaderSkipped: boolean;
  readonly finalizePermitted: boolean;
  readonly willNotarize: boolean;
  readonly willFinalize: boolean;
  readonly willNullify: boolean;
  readonly unfinalizedAncestorViews: readonly number[];
  readonly timeoutsValid: boolean;
}

const DEFAULT_SEED = 4217;
const INITIAL_VIEW = 21_596;
const INITIAL_BLOCK_HEIGHT = 21_594;
const MAX_HISTORY = 12;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function progressBetween(value: number, start: number, end: number): number {
  if (end <= start) {
    return value >= end ? 1 : 0;
  }
  return clamp((value - start) / (end - start), 0, 1);
}

function formatMs(ms: number): string {
  return `${Math.round(ms)}ms`;
}

function formatGasMillions(gas: number): string {
  return `${(gas / 1_000_000).toFixed(1)}M`;
}

function getValidator(index: number) {
  return TEMPO_VALIDATORS[index] ?? TEMPO_VALIDATORS[0]!;
}

function buildScenarioVotes(
  view: number,
  leaderIndex: number,
  profile: TempoModeProfile,
): readonly SimplexVote[] {
  const leader = getValidator(leaderIndex);
  const payloadA = `0xblk_${view}_a`;
  const payloadB = `0xblk_${view}_b`;

  if (profile.mode === 'byzantine-fault') {
    const votes: SimplexVote[] = [
      {
        kind: 'NOTARIZE',
        validatorId: leader.id,
        view,
        payloadHash: payloadA,
      },
      {
        kind: 'NOTARIZE',
        validatorId: leader.id,
        view,
        payloadHash: payloadB,
      },
    ];
    for (const validator of TEMPO_VALIDATORS) {
      if (validator.index !== leaderIndex) {
        votes.push({
          kind: 'NULLIFY',
          validatorId: validator.id,
          view,
        });
      }
    }
    return votes;
  }

  if (profile.mode === 'offline-nullify') {
    const votes: SimplexVote[] = [];
    for (const validator of TEMPO_VALIDATORS) {
      if (validator.index !== leaderIndex) {
        votes.push({
          kind: 'NULLIFY',
          validatorId: validator.id,
          view,
        });
      }
    }
    return votes;
  }

  if (profile.mode === 'late-notarize-race') {
    const votes: SimplexVote[] = [];
    for (const validator of TEMPO_VALIDATORS) {
      if (validator.index !== leaderIndex) {
        votes.push({
          kind: 'NULLIFY',
          validatorId: validator.id,
          view,
        });
      }
    }
    for (let i = 0; i < 3; i += 1) {
      const validator = getValidator((leaderIndex + i) % COMMITTEE_SIZE);
      votes.push({
        kind: 'NOTARIZE',
        validatorId: validator.id,
        view,
        payloadHash: payloadA,
      });
    }
    votes.push({
      kind: 'FINALIZE',
      validatorId: leader.id,
      view,
      payloadHash: payloadA,
    });
    return votes;
  }

  const votes: SimplexVote[] = [];
  for (const validator of TEMPO_VALIDATORS) {
    votes.push({
      kind: 'NOTARIZE',
      validatorId: validator.id,
      view,
      payloadHash: payloadA,
    });
    votes.push({
      kind: 'FINALIZE',
      validatorId: validator.id,
      view,
      payloadHash: payloadA,
    });
  }
  return votes;
}

function buildPhases(profile: TempoModeProfile): readonly ProtocolPhase[] {
  const d = profile.realDurationMs;
  const q1End = Math.round(d * 0.25);
  const q2End = Math.round(d * 0.5);
  const q3End = Math.round(d * 0.75);

  if (profile.mode === 'offline-nullify') {
    return [
      {
        id: 'TEMPO_Q1_SILENT',
        stepLabel: '1 · Silent Leader',
        shortLabel: 'Silent',
        startMs: 0,
        endMs: QUARTER_DURATION_MS,
        realTimeRange: `0–${q1End}ms`,
        plainEnglish:
          'The randomly chosen leader fails to send a block proposal while the 1,200ms leader timer counts up.',
      },
      {
        id: 'TEMPO_Q2_TIMEOUT',
        stepLabel: '2 · Leader Timeout',
        shortLabel: 'Timeout',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          'Validators pass the 1,200ms wait limit and check the 11.2-second inactive-leader skip timer.',
      },
      {
        id: 'TEMPO_Q3_NULLIFY',
        stepLabel: '3 · Skip >= 3/4',
        shortLabel: 'Skip Vote',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'Honest validators sign skip votes until 3 of 4 validators agree to move on.',
      },
      {
        id: 'TEMPO_Q4_SKIP',
        stepLabel: '4 · Skipped View',
        shortLabel: 'View +1',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${d}ms`,
        plainEnglish:
          'A skipped-view certificate closes the timed-out round and moves every honest validator straight to the next round.',
      },
    ];
  }

  if (profile.mode === 'late-notarize-race') {
    return [
      {
        id: 'TEMPO_Q1_DELAYED',
        stepLabel: '1 · Delayed Prop',
        shortLabel: 'Delayed',
        startMs: 0,
        endMs: QUARTER_DURATION_MS,
        realTimeRange: `0–${q1End}ms`,
        plainEnglish:
          'The leader proposal arrives late as validators hit the 1,200ms timer and cast votes to skip.',
      },
      {
        id: 'TEMPO_Q2_RACE',
        stepLabel: '2 · Late Accept',
        shortLabel: 'Accepted',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          'Late approval votes still reach 3 of 4 before the 2,000ms cutoff, and validators verify transactions before finalizing.',
      },
      {
        id: 'TEMPO_Q3_GUARD',
        stepLabel: '3 · Safety Guard',
        shortLabel: 'No Fin',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'Because honest validators already voted to skip, the safety guard blocks finalization — never both skip and finalize the same round.',
      },
      {
        id: 'TEMPO_Q4_RECURSIVE',
        stepLabel: '4 · Next-Round Lock',
        shortLabel: 'Deferred',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${d}ms`,
        plainEnglish:
          'A skipped view (timeout) advances to the next round while keeping the accepted block so the next round finalizes it automatically.',
      },
    ];
  }

  if (profile.mode === 'byzantine-fault') {
    return [
      {
        id: 'TEMPO_Q1_EQUIV',
        stepLabel: '1 · Double-Sign',
        shortLabel: 'Conflict',
        startMs: 0,
        endMs: QUARTER_DURATION_MS,
        realTimeRange: `0–${q1End}ms`,
        plainEnglish:
          'A dishonest leader signs two conflicting block proposals (A and B) for the exact same round.',
      },
      {
        id: 'TEMPO_Q2_PROOF',
        stepLabel: '2 · Fault Proof',
        shortLabel: 'Proof',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          'Honest validators assemble cryptographic proof of the double-sign and ban the dishonest peer for 4 hours.',
      },
      {
        id: 'TEMPO_Q3_NULLIFY',
        stepLabel: '3 · Honest Skip',
        shortLabel: 'Skip',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'Spotting double-signing blocks finalization; the 3 honest validators still have the 3-of-4 majority needed to skip the round.',
      },
      {
        id: 'TEMPO_Q4_ISOLATE',
        stepLabel: '4 · Peer Blocked',
        shortLabel: '4h Ban',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${d}ms`,
        plainEnglish:
          'The skipped-view certificate moves the honest committee cleanly to the next round with zero risk to safety.',
      },
    ];
  }

  if (profile.mode === 'dkg-payment-lane') {
    return [
      {
        id: 'TEMPO_Q1_DKG_LANES',
        stepLabel: '1 · Lanes & Keys',
        shortLabel: 'Lanes',
        startMs: 0,
        endMs: QUARTER_DURATION_MS,
        realTimeRange: `0–${q1End}ms`,
        plainEnglish:
          'Heavy smart-contract demand (46M) hits the 30M general gas cap, keeping 70M reserved for the stablecoin payment lane while the block carries key-rotation shares.',
      },
      {
        id: 'TEMPO_Q2_NOTARIZE',
        stepLabel: '2 · Accept & Check',
        shortLabel: 'Verify',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          '3 of 4 validators accept the proposal, then validators verify transactions and key-rotation shares before finalizing.',
      },
      {
        id: 'TEMPO_Q3_FINALIZE',
        stepLabel: '3 · Finalize >= 3/4',
        shortLabel: 'Finalize',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'Honest validators confirm no timeout skip and no double-signing, then cast threshold finalize votes.',
      },
      {
        id: 'TEMPO_Q4_OUTCOME',
        stepLabel: '4 · Keys Rotated',
        shortLabel: 'DKG Done',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${d}ms`,
        plainEnglish:
          'Finalization locks in the next epoch threshold keys at the 21,600-block boundary and settles 3,150 stablecoin payments in 550ms.',
      },
    ];
  }

  return [
    {
      id: 'TEMPO_Q1_PROPOSE',
      stepLabel: '1 · Propose Block',
      shortLabel: 'Propose',
      startMs: 0,
      endMs: QUARTER_DURATION_MS,
      realTimeRange: `0–${q1End}ms`,
      plainEnglish:
        'A verifiable random draw picks the round leader, who broadcasts a block proposal with reserved stablecoin payment lanes.',
    },
    {
      id: 'TEMPO_Q2_NOTARIZE',
      stepLabel: '2 · Accept & Verify',
      shortLabel: 'Accept',
      startMs: QUARTER_DURATION_MS,
      endMs: QUARTER_DURATION_MS * 2,
      realTimeRange: `${q1End}–${q2End}ms`,
      plainEnglish:
        'Needs 3 of 4 validators to agree to accept the proposal, and validators verify transactions before finalizing.',
    },
    {
      id: 'TEMPO_Q3_FINALIZE',
      stepLabel: '3 · Finalize >= 3/4',
      shortLabel: 'Finalize',
      startMs: QUARTER_DURATION_MS * 2,
      endMs: QUARTER_DURATION_MS * 3,
      realTimeRange: `${q2End}–${q3End}ms`,
      plainEnglish:
        'Validators advance to the next round and cast finalize votes after checking they did not skip and saw no double-signing.',
    },
    {
      id: 'TEMPO_Q4_FINALITY',
      stepLabel: '4 · Finalized',
      shortLabel: 'Finalized',
      startMs: QUARTER_DURATION_MS * 3,
      endMs: VISUAL_DURATION_MS,
      realTimeRange: `${q3End}–${d}ms`,
      plainEnglish:
        'Proposal accepted -> Finalized permanently in 550ms, automatically locking any earlier accepted blocks behind it.',
    },
  ];
}

function createInitialHistory(
  scenarioId: TempoScenarioId,
  seed: number,
): TempoViewRecord[] {
  const v1 = INITIAL_VIEW - 3;
  const v2 = INITIAL_VIEW - 2;
  const v3 = INITIAL_VIEW - 1;
  const h1 = INITIAL_BLOCK_HEIGHT - 2;
  const h2 = INITIAL_BLOCK_HEIGHT - 1;
  const h3 = INITIAL_BLOCK_HEIGHT;

  if (scenarioId === 'happy-3hop' || scenarioId === 'live-loop') {
    return [
      {
        view: v1,
        blockHeight: h1,
        leaderIndex: selectVrfLeaderIndex(v1, seed),
        mode: 'happy-3hop',
        status: 'FINALIZED',
        notarized: true,
        finalized: true,
        nullified: false,
        faultKind: 'NONE',
        paymentTxCount: 1_720,
        generalGasUsed: 16_400_000,
        paymentLaneGasReserved: DEFAULT_BLOCK_GAS_LIMIT - 16_400_000,
      },
      {
        view: v2,
        blockHeight: h2,
        leaderIndex: selectVrfLeaderIndex(v2, seed),
        mode: 'happy-3hop',
        status: 'FINALIZED',
        notarized: true,
        finalized: true,
        nullified: false,
        faultKind: 'NONE',
        paymentTxCount: 1_890,
        generalGasUsed: 19_200_000,
        paymentLaneGasReserved: DEFAULT_BLOCK_GAS_LIMIT - 19_200_000,
      },
      {
        view: v3,
        blockHeight: h3,
        leaderIndex: selectVrfLeaderIndex(v3, seed),
        mode: 'late-notarize-race',
        status: 'NOTARIZED',
        notarized: true,
        finalized: false,
        nullified: true,
        faultKind: 'NONE',
        paymentTxCount: 1_240,
        generalGasUsed: 14_800_000,
        paymentLaneGasReserved: DEFAULT_BLOCK_GAS_LIMIT - 14_800_000,
      },
    ];
  }

  return [
    {
      view: v1,
      blockHeight: h1,
      leaderIndex: selectVrfLeaderIndex(v1, seed),
      mode: 'happy-3hop',
      status: 'FINALIZED',
      notarized: true,
      finalized: true,
      nullified: false,
      faultKind: 'NONE',
      paymentTxCount: 1_650,
      generalGasUsed: 17_500_000,
      paymentLaneGasReserved: DEFAULT_BLOCK_GAS_LIMIT - 17_500_000,
    },
    {
      view: v2,
      blockHeight: h2,
      leaderIndex: selectVrfLeaderIndex(v2, seed),
      mode: 'offline-nullify',
      status: 'NULLIFIED',
      notarized: false,
      finalized: false,
      nullified: true,
      faultKind: 'NONE',
      paymentTxCount: 0,
      generalGasUsed: 0,
      paymentLaneGasReserved: DEFAULT_BLOCK_GAS_LIMIT,
    },
    {
      view: v3,
      blockHeight: h3,
      leaderIndex: selectVrfLeaderIndex(v3, seed),
      mode: 'happy-3hop',
      status: 'FINALIZED',
      notarized: true,
      finalized: true,
      nullified: false,
      faultKind: 'NONE',
      paymentTxCount: 1_910,
      generalGasUsed: 20_100_000,
      paymentLaneGasReserved: DEFAULT_BLOCK_GAS_LIMIT - 20_100_000,
    },
  ];
}

function statusBadgeForRecord(status: TempoViewHistoryStatus): {
  readonly badge: string;
  readonly tone: FrameTone;
} {
  switch (status) {
    case 'FINALIZED':
      return { badge: 'FINAL', tone: 'positive' };
    case 'NOTARIZED':
      return { badge: 'NOTAR', tone: 'accent' };
    case 'NULLIFIED':
      return { badge: 'NULL', tone: 'warning' };
    case 'FAULT_BLOCKED':
      return { badge: 'BAN 4h', tone: 'danger' };
  }
}

export class TempoSimulation implements ProtocolEngine {
  readonly chainId = TEMPO_CHAIN_ID;
  readonly scenarios: readonly ProtocolScenario[] = TEMPO_SCENARIOS;

  private scenarioId: TempoScenarioId;
  private readonly seed: number;
  private view: number;
  private blockHeight: number;
  private cycleIndex: number;
  private visualTimeMs: number;
  private emittedMask: number;
  private history: TempoViewRecord[];

  constructor(
    initialScenario: TempoScenarioId = 'live-loop',
    seed: number = DEFAULT_SEED,
  ) {
    this.scenarioId = initialScenario;
    this.seed = seed;
    this.view = INITIAL_VIEW;
    this.blockHeight = INITIAL_BLOCK_HEIGHT;
    this.cycleIndex = 0;
    this.visualTimeMs = 0;
    this.emittedMask = 0;
    this.history = createInitialHistory(initialScenario, seed);
  }

  getScenarioId(): TempoScenarioId {
    return this.scenarioId;
  }

  getView(): number {
    return this.view;
  }

  getBlockHeight(): number {
    return this.blockHeight;
  }

  getHistory(): readonly TempoViewRecord[] {
    return this.history;
  }

  setScenario(scenarioId: string): ProtocolFrame {
    const resolved: TempoScenarioId = isTempoScenarioId(scenarioId)
      ? scenarioId
      : 'live-loop';
    this.scenarioId = resolved;
    this.view = INITIAL_VIEW;
    this.blockHeight = INITIAL_BLOCK_HEIGHT;
    this.cycleIndex = 0;
    this.visualTimeMs = 0;
    this.emittedMask = 0;
    this.history = createInitialHistory(resolved, this.seed);
    return this.getFrame();
  }

  seek(visualMs: number): ProtocolFrame {
    const clamped = clamp(visualMs, 0, VISUAL_DURATION_MS);
    this.visualTimeMs = clamped;
    this.emittedMask = this.computeMaskForTime(clamped);
    return this.getFrame();
  }

  step(deltaMs: number): ProtocolStepResult {
    const safeDelta = Number.isFinite(deltaMs) ? Math.max(0, deltaMs) : 0;
    const events: ProtocolEvent[] = [];

    if (safeDelta === 0) {
      return { frame: this.getFrame(), events };
    }

    let remaining = safeDelta;
    while (remaining > 0) {
      const spaceInView = VISUAL_DURATION_MS - this.visualTimeMs;
      if (remaining < spaceInView) {
        this.visualTimeMs += remaining;
        this.collectMilestoneEvents(this.visualTimeMs, events);
        remaining = 0;
      } else {
        this.visualTimeMs = VISUAL_DURATION_MS;
        this.collectMilestoneEvents(this.visualTimeMs, events);
        this.commitCurrentViewToHistory();
        remaining -= spaceInView;
      }
    }

    return {
      frame: this.getFrame(),
      events,
    };
  }

  advanceRound(): ProtocolStepResult {
    const events: ProtocolEvent[] = [];
    this.collectMilestoneEvents(VISUAL_DURATION_MS, events);
    this.commitCurrentViewToHistory();
    return {
      frame: this.getFrame(),
      events,
    };
  }

  getFrame(overrideVisualMs?: number): ProtocolFrame {
    const visualMs =
      overrideVisualMs === undefined
        ? this.visualTimeMs
        : clamp(overrideVisualMs, 0, VISUAL_DURATION_MS);

    const ctx = this.buildViewContext();
    const phases = buildPhases(ctx.profile);
    const activePhaseIndex = clamp(
      Math.floor(visualMs / QUARTER_DURATION_MS),
      0,
      phases.length - 1,
    );

    const realMs = (visualMs / VISUAL_DURATION_MS) * ctx.profile.realDurationMs;
    const realTimeDisplay = `${formatMs(realMs)} / ${formatMs(ctx.profile.realDurationMs)}`;

    const notarizeProgress = progressBetween(visualMs, 1600, 3800);
    const currentNotarizeVotes = Math.round(
      ctx.profile.targetNotarizeVotes * notarizeProgress,
    );
    const notarizationFormed = hasSimplexQuorum(
      currentNotarizeVotes,
      COMMITTEE_SIZE,
    );

    const thirdHopProgress = progressBetween(visualMs, 3800, 6200);
    const currentFinalizeVotes = ctx.finalizePermitted
      ? Math.round(ctx.profile.targetFinalizeVotes * thirdHopProgress)
      : Math.round(
          Math.min(ctx.profile.targetFinalizeVotes, ctx.quorumRequired - 1) *
            thirdHopProgress,
        );
    const currentNullifyVotes = Math.round(
      ctx.profile.targetNullifyVotes * thirdHopProgress,
    );

    const finalizationFormed =
      ctx.finalizePermitted &&
      hasSimplexQuorum(currentFinalizeVotes, COMMITTEE_SIZE);
    const nullificationFormed = hasSimplexQuorum(
      currentNullifyVotes,
      COMMITTEE_SIZE,
    );
    const commitStageActive = visualMs >= QUARTER_DURATION_MS * 3;

    const producers = this.buildProducers(
      ctx,
      visualMs,
      notarizationFormed,
      finalizationFormed,
      nullificationFormed,
    );
    const voters = this.buildVoters(
      ctx,
      visualMs,
      currentNotarizeVotes,
      currentFinalizeVotes,
      currentNullifyVotes,
      notarizationFormed,
      finalizationFormed,
      nullificationFormed,
    );
    const flyingPackets = this.buildFlyingPackets(ctx, visualMs);
    const tier1 = this.buildTier1(ctx, visualMs, activePhaseIndex);
    const tier2 = this.buildTier2(
      ctx,
      visualMs,
      activePhaseIndex,
      currentNotarizeVotes,
      currentFinalizeVotes,
      currentNullifyVotes,
      notarizationFormed,
      finalizationFormed,
      nullificationFormed,
    );
    const tier3 = this.buildTier3(
      ctx,
      visualMs,
      activePhaseIndex,
      notarizationFormed,
      finalizationFormed,
      nullificationFormed,
      commitStageActive,
    );
    const tier4 = this.buildTier4(
      ctx,
      activePhaseIndex,
      notarizationFormed,
      finalizationFormed,
      nullificationFormed,
      commitStageActive,
    );

    const epochLabel = `Epoch ${ctx.epoch} · ${ctx.blockInEpoch.toLocaleString()}/${TEMPO_EPOCH_LENGTH.toLocaleString()} · Presto (${TEMPO_MAINNET_CHAIN_ID})`;

    return {
      chainId: TEMPO_CHAIN_ID,
      chainName: 'Tempo',
      shortName: 'TEMPO',
      forkName: TEMPO_FORK_NAME,
      mascotSpecies: 'finch',
      accent: TEMPO_ACCENT,
      roundLabel: `View #${ctx.view} · Block #${ctx.blockHeight}`,
      epochLabel,
      visualTimeMs: visualMs,
      visualDurationMs: VISUAL_DURATION_MS,
      realTimeDisplay,
      realCadenceTag: ctx.profile.cadenceTag,
      phases,
      activePhaseIndex,
      scenarioId: this.scenarioId,
      scenarioNote: ctx.profile.note,
      meadowTitle: 'Tempo Simplex Committee · Random Leader Draw',
      meadowSubtitle: `Needs ${ctx.quorumRequired} of ${COMMITTEE_SIZE} validators to agree (tolerates ${ctx.maxByzantine} faulty) · up to ${TEMPO_MAX_PEERS} peers`,
      producers,
      voters,
      keeperLabel: 'PrestoFinch · Simplex BFT',
      keeperDefaultCallout: ctx.profile.keeperCallout,
      flyingPackets,
      tier1,
      tier2,
      tier3,
      tier4,
      guide: TEMPO_GUIDE,
      spec: TEMPO_SPEC,
    };
  }

  private buildViewContext(): TempoViewContext {
    const mode = resolveModeForView(this.scenarioId, this.cycleIndex);
    const profile = TEMPO_MODE_PROFILES[mode];
    const leaderIndex = selectVrfLeaderIndex(this.view, this.seed, COMMITTEE_SIZE);
    const vrfSeedHex = computeVrfSeedHex(this.view, this.seed);
    const quorumRequired = simplexQuorum(COMMITTEE_SIZE);
    const maxByzantine = maxFaults(COMMITTEE_SIZE);

    const epoch = Math.floor(this.blockHeight / TEMPO_EPOCH_LENGTH) + 1;
    const blockInEpoch = profile.isDkgBoundaryDemo
      ? TEMPO_EPOCH_LENGTH - 1
      : this.blockHeight % TEMPO_EPOCH_LENGTH;
    const dkgPhase = resolveDkgEpochPhase(blockInEpoch, TEMPO_EPOCH_LENGTH);

    const gasAllocation = computePaymentLaneGas(
      profile.blockGasLimit,
      profile.requestedGeneralGas,
    );

    const sampleVotes = buildScenarioVotes(this.view, leaderIndex, profile);
    const detectedFault = detectSimplexFault(sampleVotes);
    const leaderSkipped = shouldSkipInactiveLeader(
      profile.leaderSilentMs,
      SKIP_TIMEOUT_MS,
    );

    const willNotarize = hasSimplexQuorum(
      profile.targetNotarizeVotes,
      COMMITTEE_SIZE,
    );
    const finalizePermitted = canCastFinalize(
      willNotarize,
      profile.certifiedOk,
      profile.alreadyNullifiedBeforeCert,
      detectedFault !== 'NONE',
    );
    const willFinalize =
      finalizePermitted &&
      hasSimplexQuorum(profile.targetFinalizeVotes, COMMITTEE_SIZE);
    const willNullify = hasSimplexQuorum(
      profile.targetNullifyVotes,
      COMMITTEE_SIZE,
    );

    const unfinalizedAncestorViews = this.history
      .filter((entry) => entry.status === 'NOTARIZED')
      .map((entry) => entry.view);

    const timeoutsValid = validateSimplexTimeouts(
      LEADER_TIMEOUT_MS,
      CERTIFICATION_TIMEOUT_MS,
      TIMEOUT_RETRY_MS,
      SKIP_TIMEOUT_MS,
    ).valid;

    return {
      view: this.view,
      blockHeight: this.blockHeight,
      epoch,
      blockInEpoch,
      dkgPhase,
      leaderIndex,
      vrfSeedHex,
      mode,
      profile,
      quorumRequired,
      maxByzantine,
      gasAllocation,
      sampleVotes,
      detectedFault,
      leaderSkipped,
      finalizePermitted,
      willNotarize,
      willFinalize,
      willNullify,
      unfinalizedAncestorViews,
      timeoutsValid,
    };
  }

  private computeMaskForTime(visualMs: number): number {
    let mask = 0;
    if (visualMs >= 400) mask |= 1;
    if (visualMs >= 2400) mask |= 2;
    if (visualMs >= 4800) mask |= 4;
    if (visualMs >= 6600) mask |= 8;
    return mask;
  }

  private collectMilestoneEvents(
    visualMs: number,
    out: ProtocolEvent[],
  ): void {
    const ctx = this.buildViewContext();
    const leader = getValidator(ctx.leaderIndex);

    if (visualMs >= 400 && (this.emittedMask & 1) === 0) {
      this.emittedMask |= 1;
      if (ctx.mode === 'offline-nullify') {
        out.push({
          id: `tempo-v${ctx.view}-offline`,
          kind: 'TIMEOUT',
          callout: `${leader.name} stayed silent in Round #${ctx.view}; the ${LEADER_TIMEOUT_MS}ms leader timer and ${SKIP_TIMEOUT_MS}ms skip timer started.`,
          tone: 'warning',
        });
      } else if (ctx.mode === 'byzantine-fault') {
        out.push({
          id: `tempo-v${ctx.view}-equivocate`,
          kind: 'FAULT',
          callout: `${leader.name} double-signed in Round #${ctx.view}: ConflictingNotarize caught on two different proposals.`,
          tone: 'danger',
        });
      } else if (ctx.mode === 'dkg-payment-lane') {
        out.push({
          id: `tempo-v${ctx.view}-dkg-lanes`,
          kind: 'PROPOSAL',
          callout: `${leader.name} proposed Block #${ctx.blockHeight}: general gas capped at ${formatGasMillions(ctx.gasAllocation.generalGasUsed)}, reserving ${formatGasMillions(ctx.gasAllocation.paymentLaneGasReserved)} for the stablecoin payment lane plus key-rotation data.`,
          tone: 'accent',
        });
      } else {
        out.push({
          id: `tempo-v${ctx.view}-propose`,
          kind: 'PROPOSAL',
          callout: `${leader.name} broadcast Round #${ctx.view} Proposal with ${ctx.profile.paymentTxCount.toLocaleString()} stablecoin payments.`,
          tone: 'accent',
        });
      }
    }

    if (visualMs >= 2400 && (this.emittedMask & 2) === 0) {
      this.emittedMask |= 2;
      if (ctx.mode === 'offline-nullify') {
        out.push({
          id: `tempo-v${ctx.view}-skip-check`,
          kind: 'TIMEOUT',
          callout: `Leader stayed silent past the ${SKIP_TIMEOUT_MS}ms skip limit: honest validators voted to skip Round #${ctx.view}.`,
          tone: 'warning',
        });
      } else if (ctx.mode === 'byzantine-fault') {
        out.push({
          id: `tempo-v${ctx.view}-fault-proof`,
          kind: 'FAULT',
          callout: `ConflictingNotarize proof verified for ${leader.name}; peer banned for ${BYZANTINE_PEER_BLOCK_HOURS}h and finalization blocked.`,
          tone: 'danger',
        });
      } else if (ctx.mode === 'late-notarize-race') {
        out.push({
          id: `tempo-v${ctx.view}-late-notarize`,
          kind: 'QUORUM',
          callout: `Late 3-of-4 approval arrived for Round #${ctx.view} right before the ${CERTIFICATION_TIMEOUT_MS}ms cutoff, and validators verified the transactions.`,
          tone: 'warning',
        });
      } else {
        out.push({
          id: `tempo-v${ctx.view}-notarization`,
          kind: 'QUORUM',
          callout: `${ctx.quorumRequired} of ${COMMITTEE_SIZE} validators accepted Round #${ctx.view} and verified transactions before finalizing.`,
          tone: 'positive',
        });
      }
    }

    if (visualMs >= 4800 && (this.emittedMask & 4) === 0) {
      this.emittedMask |= 4;
      if (ctx.mode === 'late-notarize-race') {
        out.push({
          id: `tempo-v${ctx.view}-safety-guard`,
          kind: 'TIMEOUT',
          callout: `Safety rule held: validators already skipped Round #${ctx.view} (alreadyNullified = true), blocking finalization; 3 of 4 sealed a skipped view (timeout).`,
          tone: 'warning',
        });
      } else if (ctx.mode === 'offline-nullify' || ctx.mode === 'byzantine-fault') {
        out.push({
          id: `tempo-v${ctx.view}-nullification`,
          kind: 'TIMEOUT',
          callout: `${ctx.quorumRequired} of ${COMMITTEE_SIZE} honest validators sealed a skipped view (timeout) for Round #${ctx.view}, advancing cleanly to Round #${ctx.view + 1}.`,
          tone: 'warning',
        });
      } else {
        out.push({
          id: `tempo-v${ctx.view}-finalize-votes`,
          kind: 'QUORUM',
          callout: `Validators confirmed no skip and no double-sign, streaming ${ctx.quorumRequired}+ of ${COMMITTEE_SIZE} finalize votes for Round #${ctx.view}.`,
          tone: 'positive',
        });
      }
    }

    if (visualMs >= 6600 && (this.emittedMask & 8) === 0) {
      this.emittedMask |= 8;
      if (ctx.willFinalize) {
        const recursiveSuffix =
          ctx.unfinalizedAncestorViews.length > 0
            ? ` and recursively finalized earlier Round #${ctx.unfinalizedAncestorViews.join(', #')}`
            : '';
        out.push({
          id: `tempo-v${ctx.view}-finalized`,
          kind: 'FINALIZED',
          callout: `Finalized permanently: Block #${ctx.blockHeight} locked in ${ctx.profile.realDurationMs}ms${recursiveSuffix}.`,
          tone: 'positive',
        });
      }
    }
  }

  private commitCurrentViewToHistory(): void {
    const ctx = this.buildViewContext();

    if (ctx.willFinalize) {
      this.history = this.history.map((entry) =>
        entry.notarized && !entry.finalized
          ? { ...entry, status: 'FINALIZED', finalized: true }
          : entry,
      );
    }

    const status: TempoViewHistoryStatus =
      ctx.detectedFault !== 'NONE'
        ? 'FAULT_BLOCKED'
        : ctx.willFinalize
          ? 'FINALIZED'
          : ctx.willNotarize
            ? 'NOTARIZED'
            : 'NULLIFIED';

    const record: TempoViewRecord = {
      view: ctx.view,
      blockHeight: ctx.blockHeight,
      leaderIndex: ctx.leaderIndex,
      mode: ctx.mode,
      status,
      notarized: ctx.willNotarize,
      finalized: ctx.willFinalize,
      nullified: ctx.willNullify,
      faultKind: ctx.detectedFault,
      paymentTxCount: ctx.profile.paymentTxCount,
      generalGasUsed: ctx.gasAllocation.generalGasUsed,
      paymentLaneGasReserved: ctx.gasAllocation.paymentLaneGasReserved,
    };

    this.history = [...this.history, record].slice(-MAX_HISTORY);
    this.view += 1;
    if (ctx.willNotarize && ctx.detectedFault === 'NONE') {
      this.blockHeight += 1;
    }
    this.cycleIndex += 1;
    this.visualTimeMs = 0;
    this.emittedMask = 0;
  }

  private buildProducers(
    ctx: TempoViewContext,
    visualMs: number,
    notarizationFormed: boolean,
    finalizationFormed: boolean,
    nullificationFormed: boolean,
  ): readonly ProtocolProducer[] {
    const hop1Progress = progressBetween(visualMs, 200, 1850);
    return TEMPO_VALIDATORS.map((validator) => {
      const isLeader = validator.index === ctx.leaderIndex;
      const isFaulty =
        isLeader && (ctx.profile.leaderOffline || ctx.profile.leaderEquivocates);

      const metricLeft = isLeader
        ? ctx.profile.leaderOffline
          ? 'OFFLINE'
          : ctx.profile.leaderEquivocates
            ? 'EQUIVOC'
            : 'VRF LEAD'
        : `Share #${validator.keyShareIndex}`;

      const metricRight = isFaulty
        ? ctx.profile.leaderEquivocates
          ? `BAN ${BYZANTINE_PEER_BLOCK_HOURS}h`
          : 'SILENT'
        : isLeader
          ? `${Math.round(hop1Progress * 100)}% hop1`
          : finalizationFormed
            ? 'FINALIZED'
            : nullificationFormed
              ? 'NULLIFY'
              : notarizationFormed
                ? 'CERTIFY'
                : 'SYNCED';

      const barPct = isFaulty
        ? 14
        : isLeader
          ? 92
          : finalizationFormed || notarizationFormed
            ? 78
            : 64;

      const inspect: ProtocolInspectable = {
        id: `tempo-validator-${validator.id}`,
        eyebrow: isLeader
          ? 'VRF VIEW LEADER · BLS12-381 MINSIG'
          : 'SIMPLEX VALIDATOR · THRESHOLD SHARE',
        title: `${validator.name} (${validator.roleLabel})`,
        badge: isFaulty
          ? ctx.profile.leaderEquivocates
            ? `BLOCKED ${BYZANTINE_PEER_BLOCK_HOURS}h`
            : 'OFFLINE'
          : isLeader
            ? 'VRF LEADER'
            : 'HONEST',
        badgeTone: isFaulty ? 'danger' : isLeader ? 'accent' : 'positive',
        explainer: isFaulty
          ? ctx.profile.leaderEquivocates
            ? `${validator.name} signed two conflicting proposals for Round #${ctx.view}. Honest peers produce fault proof and ban this validator for ${BYZANTINE_PEER_BLOCK_HOURS} hours.`
            : `${validator.name} was picked as leader for Round #${ctx.view} but stayed silent past the ${LEADER_TIMEOUT_MS}ms timeout (${SKIP_TIMEOUT_MS}ms inactivity skip limit).`
          : isLeader
            ? `${validator.name} won Round #${ctx.view} by random leader draw (${ctx.vrfSeedHex}) and broadcasts a block proposal with reserved stablecoin payment lanes.`
            : `${validator.name} holds threshold signing key share #${validator.keyShareIndex} and enforces the core safety rule: never both skip and finalize the same round.`,
        rows: [
          { label: 'Threshold Key Share', value: `#${validator.keyShareIndex} of ${COMMITTEE_SIZE}` },
          { label: 'Round Role', value: isLeader ? `Round Leader (#${ctx.view})` : 'Committee Voter' },
          { label: 'Random Seed', value: ctx.vrfSeedHex },
          {
            label: 'Safety State',
            value: isFaulty
              ? ctx.profile.leaderEquivocates
                ? 'Double-sign caught (4h ban)'
                : `Silent (${ctx.profile.leaderSilentMs}ms)`
              : ctx.profile.alreadyNullifiedBeforeCert
                ? 'Already skipped -> finalization blocked'
                : 'Honest · ready to finalize',
            tone: isFaulty ? 'danger' : ctx.profile.alreadyNullifiedBeforeCert ? 'warning' : 'positive',
          },
        ],
        meter: {
          label: 'Committee Quorum Contribution',
          valueText: `1 / ${ctx.quorumRequired} votes needed`,
          pct: Math.round((1 / ctx.quorumRequired) * 100),
          tone: isFaulty ? 'danger' : isLeader ? 'accent' : 'positive',
        },
        references: [
          TEMPO_REFS.vrfElector,
          TEMPO_REFS.blsThresholdVrf,
          TEMPO_REFS.voterRoundSafety,
        ],
      };

      return {
        id: validator.id,
        name: validator.name,
        sublabel: isLeader ? `VRF Leader · v#${ctx.view}` : validator.roleLabel,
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
    ctx: TempoViewContext,
    visualMs: number,
    currentNotarizeVotes: number,
    currentFinalizeVotes: number,
    currentNullifyVotes: number,
    notarizationFormed: boolean,
    finalizationFormed: boolean,
    nullificationFormed: boolean,
  ): ProtocolVoterGroup {
    const active = visualMs >= QUARTER_DURATION_MS * 0.75;
    const mood: 'idle' | 'happy' | 'alert' = !active
      ? 'idle'
      : ctx.detectedFault !== 'NONE'
        ? 'alert'
        : finalizationFormed
          ? 'happy'
          : nullificationFormed
            ? 'alert'
            : notarizationFormed
              ? 'happy'
              : 'idle';

    const badgeText = finalizationFormed
      ? `FINAL ${currentFinalizeVotes}/${COMMITTEE_SIZE}`
      : nullificationFormed
        ? `NULL ${currentNullifyVotes}/${COMMITTEE_SIZE}`
        : notarizationFormed
          ? `NOTAR ${currentNotarizeVotes}/${COMMITTEE_SIZE}`
          : `QUORUM ${ctx.quorumRequired}/${COMMITTEE_SIZE}`;

    const inspect: ProtocolInspectable = {
      id: 'tempo-voters',
      eyebrow: 'SIMPLEX COMMITTEE · SUPERMAJORITY',
      title: `Threshold Validator Committee (${COMMITTEE_SIZE} Validators)`,
      badge: badgeText,
      badgeTone: finalizationFormed
        ? 'positive'
        : ctx.detectedFault !== 'NONE'
          ? 'danger'
          : nullificationFormed
            ? 'warning'
            : 'accent',
      explainer: `Needs ${ctx.quorumRequired} of ${COMMITTEE_SIZE} validators to agree (tolerating up to ${ctx.maxByzantine} faulty node). Honest validators never both skip and finalize the same round.`,
      rows: [
        {
          label: 'Proposal Approval Votes',
          value: `${currentNotarizeVotes} / ${COMMITTEE_SIZE} (need ${ctx.quorumRequired})`,
          tone: notarizationFormed ? 'positive' : 'neutral',
        },
        {
          label: 'Finalize Votes',
          value: `${currentFinalizeVotes} / ${COMMITTEE_SIZE} (${ctx.finalizePermitted ? 'allowed' : 'blocked for safety'})`,
          tone: finalizationFormed ? 'positive' : ctx.finalizePermitted ? 'neutral' : 'warning',
        },
        {
          label: 'Skip (Timeout) Votes',
          value: `${currentNullifyVotes} / ${COMMITTEE_SIZE} (need ${ctx.quorumRequired})`,
          tone: nullificationFormed ? 'warning' : 'neutral',
        },
        {
          label: 'Double-Sign Check',
          value: ctx.detectedFault === 'NONE' ? 'Clean (0 faults)' : 'Conflicting proposals caught',
          tone: ctx.detectedFault === 'NONE' ? 'positive' : 'danger',
        },
      ],
      meter: {
        label: ctx.willNullify ? 'Skip-View Majority' : 'Finalization Majority',
        valueText: `${ctx.willNullify ? currentNullifyVotes : currentFinalizeVotes} / ${ctx.quorumRequired} needed`,
        pct: Math.round(
          ((ctx.willNullify ? currentNullifyVotes : currentFinalizeVotes) /
            COMMITTEE_SIZE) *
            100,
        ),
        tone: finalizationFormed
          ? 'positive'
          : ctx.detectedFault !== 'NONE'
            ? 'danger'
            : 'warning',
      },
      references: [
        TEMPO_REFS.n3f1Quorum,
        TEMPO_REFS.voterRoundSafety,
        TEMPO_REFS.simplexFaultProofs,
      ],
    };

    return {
      title: 'Simplex Committee',
      count: COMMITTEE_SIZE,
      badgeText,
      active,
      nodding: finalizationFormed || notarizationFormed,
      mood,
      inspect,
    };
  }

  private buildFlyingPackets(
    ctx: TempoViewContext,
    visualMs: number,
  ): readonly ProtocolFlyingPacket[] {
    const packets: ProtocolFlyingPacket[] = [];
    const leader = getValidator(ctx.leaderIndex);

    if (!ctx.profile.leaderOffline) {
      const propProgress = progressBetween(visualMs, 150, 1850);
      if (propProgress > 0.02 && propProgress < 0.98) {
        packets.push({
          id: `tempo-pkt-prop-${ctx.view}`,
          kind: 'envelope',
          fromZone: 'producer',
          producerIndex: ctx.leaderIndex,
          toTier: 1,
          progress: propProgress,
          label: ctx.profile.leaderEquivocates ? 'A/B!' : `V${ctx.view % 1000}`,
          colorKey: leader.colorKey,
        });
      }

      const payloadProgress = progressBetween(visualMs, 600, 2500);
      if (payloadProgress > 0.02 && payloadProgress < 0.98) {
        packets.push({
          id: `tempo-pkt-lanes-${ctx.view}`,
          kind: 'parcel',
          fromZone: 'producer',
          producerIndex: ctx.leaderIndex,
          toTier: 2,
          progress: payloadProgress,
          label: ctx.profile.isDkgBoundaryDemo ? 'DKG' : 'TIP20',
          colorKey: leader.colorKey,
          blobCount: ctx.profile.isDkgBoundaryDemo ? 4 : 3,
        });
      }
    }

    const voteLabel = ctx.willNullify ? 'NULL' : 'FIN';
    for (let i = 0; i < TEMPO_VALIDATORS.length; i += 1) {
      const validator = getValidator(i);
      if (
        (ctx.profile.leaderOffline || ctx.profile.leaderEquivocates) &&
        i === ctx.leaderIndex
      ) {
        continue;
      }
      const start = 2000 + i * 340;
      const end = start + 1500;
      const p = progressBetween(visualMs, start, end);
      if (p > 0.02 && p < 0.98) {
        packets.push({
          id: `tempo-pkt-notarize-${ctx.view}-${i}`,
          kind: 'vote',
          fromZone: 'voters',
          producerIndex: i,
          toTier: 2,
          progress: p,
          label: ctx.profile.leaderOffline ? 'NULL' : 'NOT',
          colorKey: validator.colorKey,
        });
      }

      const start3 = 4150 + i * 320;
      const end3 = start3 + 1500;
      const p3 = progressBetween(visualMs, start3, end3);
      if (p3 > 0.02 && p3 < 0.98) {
        packets.push({
          id: `tempo-pkt-hop3-${ctx.view}-${i}`,
          kind: 'vote',
          fromZone: 'voters',
          producerIndex: i,
          toTier: 3,
          progress: p3,
          label: voteLabel,
          colorKey: validator.colorKey,
        });
      }
    }

    return packets;
  }

  private buildTier1(
    ctx: TempoViewContext,
    visualMs: number,
    activePhaseIndex: number,
  ): ProtocolTier1Data {
    const leader = getValidator(ctx.leaderIndex);
    const sealed = !ctx.profile.leaderOffline && !ctx.profile.leaderEquivocates && visualMs >= 1350;

    const generalCapPct = Math.round(
      (ctx.gasAllocation.generalGasCap / Math.max(1, ctx.gasAllocation.blockGasLimit)) * 100,
    );

    const stepBars: readonly ProtocolStepBar[] = [
      {
        label: 'TIP20',
        pct: clamp(ctx.gasAllocation.paymentLanePct, 10, 100),
        colorKey: 'mint',
        highlight: true,
      },
      {
        label: 'GenGas',
        pct: clamp(ctx.gasAllocation.generalGasPct, 8, 100),
        colorKey: ctx.gasAllocation.generalCapReached ? 'coral' : 'amber',
        highlight: ctx.gasAllocation.generalCapReached,
      },
      {
        label: '30MCap',
        pct: clamp(generalCapPct, 8, 100),
        colorKey: 'slate',
      },
      {
        label: 'SubBlk',
        pct: 6,
        colorKey: 'slate',
      },
    ];

    const cardHeadline = ctx.profile.leaderOffline
      ? `${leader.name} offline · no proposal`
      : ctx.profile.leaderEquivocates
        ? `${leader.name} double-signed (A vs B)`
        : ctx.profile.isDkgBoundaryDemo
          ? `Block #${ctx.blockHeight} · Key Rotation & Payment Lane`
          : `Round #${ctx.view} Proposal · Block #${ctx.blockHeight}`;

    const cardTags: readonly ProtocolTier1Tag[] = ctx.profile.leaderOffline
      ? [
          { text: `TIMEOUT ${LEADER_TIMEOUT_MS}ms`, tone: 'warning' },
          { text: `SKIP ${SKIP_TIMEOUT_MS}ms`, tone: 'danger' },
          { text: 'SKIP VIEW', tone: 'warning' },
        ]
      : ctx.profile.leaderEquivocates
        ? [
            { text: 'DOUBLE-SIGN', tone: 'danger' },
            { text: `BAN ${BYZANTINE_PEER_BLOCK_HOURS}h`, tone: 'danger' },
            { text: '3/4 HONEST', tone: 'positive' },
          ]
        : [
            {
              text: `${formatGasMillions(ctx.gasAllocation.paymentLaneGasReserved)} PAYMENTS`,
              tone: 'positive',
            },
            {
              text: `${formatGasMillions(ctx.gasAllocation.generalGasUsed)}/${TEMPO_T1_GENERAL_GAS_LIMIT / 1_000_000}M GEN`,
              tone: ctx.gasAllocation.generalCapReached ? 'warning' : 'accent',
            },
            { text: 'STABLECOIN', tone: 'neutral' },
          ];

    const sealLabel = ctx.profile.leaderOffline
      ? 'STALL'
      : ctx.profile.leaderEquivocates
        ? 'FAULT'
        : ctx.profile.isDkgBoundaryDemo
          ? '30MCAP'
          : 'HOP 1';

    const sealTone: FrameTone = ctx.profile.leaderOffline
      ? 'warning'
      : ctx.profile.leaderEquivocates
        ? 'danger'
        : 'positive';

    const inspect: ProtocolInspectable = {
      id: 'tempo-tier1',
      eyebrow: 'STEP 1 · PROPOSAL & STABLECOIN PAYMENT LANES',
      title: cardHeadline,
      badge: sealLabel,
      badgeTone: sealTone,
      explainer: ctx.profile.leaderOffline
        ? `Round leader ${leader.name} sent no proposal within the ${LEADER_TIMEOUT_MS}ms wait window. Staying silent (${ctx.profile.leaderSilentMs}ms) triggers the ${SKIP_TIMEOUT_MS}ms inactivity skip.`
        : ctx.profile.leaderEquivocates
          ? `${leader.name} signed two conflicting proposals in Round #${ctx.view}. Honest peers create cryptographic fault proof and ban it for ${BYZANTINE_PEER_BLOCK_HOURS} hours.`
          : `General smart-contract gas is capped at ${TEMPO_T1_GENERAL_GAS_LIMIT.toLocaleString()}, keeping ${ctx.gasAllocation.paymentLaneGasReserved.toLocaleString()} gas reserved for the stablecoin payment lane so everyday payments never get crowded out.`,
      rows: [
        { label: 'Round Leader', value: `${leader.name} (${ctx.vrfSeedHex})` },
        {
          label: 'General Gas Used / Cap',
          value: `${formatGasMillions(ctx.gasAllocation.generalGasUsed)} / ${formatGasMillions(ctx.gasAllocation.generalGasCap)}`,
          tone: ctx.gasAllocation.generalCapReached ? 'warning' : 'neutral',
        },
        {
          label: 'Stablecoin Payment Lane',
          value: `${formatGasMillions(ctx.gasAllocation.paymentLaneGasReserved)} (${ctx.gasAllocation.paymentLanePct}%)`,
          tone: 'positive',
        },
        {
          label: 'Payment / General Tx',
          value: `${ctx.profile.paymentTxCount.toLocaleString()} payments · ${ctx.profile.generalTxCount.toLocaleString()} EVM`,
        },
        {
          label: 'Subblocks',
          value: 'Disabled on mainnet (payment lanes used instead)',
        },
      ],
      meter: {
        label: 'Stablecoin Payment Lane Space',
        valueText: `${formatGasMillions(ctx.gasAllocation.paymentLaneGasReserved)} of ${formatGasMillions(ctx.gasAllocation.blockGasLimit)}`,
        pct: ctx.gasAllocation.paymentLanePct,
        tone: 'positive',
      },
      references: [
        TEMPO_REFS.paymentLaneGas,
        TEMPO_REFS.subblocksT4Disabled,
        TEMPO_REFS.vrfElector,
      ],
    };

    return {
      title: '1 · Proposal & Stablecoin Payment Lanes',
      timing: `0–${Math.round(ctx.profile.realDurationMs * 0.25)}ms`,
      subtitle: `${leader.name} · 30M general gas cap · stablecoin payment lane`,
      active: activePhaseIndex === 0,
      chartTitle: 'Payment Lane vs 30M General Cap',
      chartRightLabel: `Chain ${TEMPO_MAINNET_CHAIN_ID} (${TEMPO_MAINNET_NAME})`,
      stepBars,
      cardHeadline,
      cardTags,
      cardFooter: ctx.gasAllocation.generalCapReached
        ? `General demand ${formatGasMillions(ctx.profile.requestedGeneralGas)} capped at 30.0M -> ${formatGasMillions(ctx.gasAllocation.paymentLaneGasReserved)} payment lane protected`
        : `${DEFAULT_TARGET_BLOCK_TIME_MS}ms target (${NETWORK_BUDGET_MIN_MS}–${NETWORK_BUDGET_MAX_MS}ms budget) · validators verify transactions before finalizing`,
      sealLabel,
      sealTone,
      sealStamped: sealed || ctx.profile.leaderOffline || ctx.profile.leaderEquivocates,
      proposerMood:
        ctx.profile.leaderOffline || ctx.profile.leaderEquivocates
          ? 'alert'
          : sealed
            ? 'happy'
            : 'idle',
      inspect,
    };
  }

  private buildTier2(
    ctx: TempoViewContext,
    visualMs: number,
    activePhaseIndex: number,
    currentNotarizeVotes: number,
    currentFinalizeVotes: number,
    currentNullifyVotes: number,
    notarizationFormed: boolean,
    finalizationFormed: boolean,
    nullificationFormed: boolean,
  ): ProtocolTier2Data {
    const quorumPct = Math.round((ctx.quorumRequired / COMMITTEE_SIZE) * 100);
    const notarizePct = Math.round((currentNotarizeVotes / COMMITTEE_SIZE) * 100);
    const isNullifyPath = ctx.willNullify;
    const bottomVotes = isNullifyPath ? currentNullifyVotes : currentFinalizeVotes;
    const bottomPct = Math.round((bottomVotes / COMMITTEE_SIZE) * 100);
    const bottomReached = isNullifyPath ? nullificationFormed : finalizationFormed;

    const topMeter: ProtocolMeter = {
      label: `Step 2 · Proposal Approvals (needs ${ctx.quorumRequired} of ${COMMITTEE_SIZE})`,
      valueText: `${currentNotarizeVotes}/${COMMITTEE_SIZE} (${notarizationFormed ? 'Accepted & verified' : `need ${ctx.quorumRequired}`})`,
      fillPct: notarizePct,
      thresholdPct: quorumPct,
      thresholdLabel: `3 of 4`,
      tone: notarizationFormed
        ? 'positive'
        : ctx.detectedFault !== 'NONE'
          ? 'danger'
          : 'neutral',
    };

    const bottomMeter: ProtocolMeter = {
      label: isNullifyPath
        ? `Step 3 · Skip-View Votes (needs ${ctx.quorumRequired} of ${COMMITTEE_SIZE})`
        : `Step 3 · Finalize Votes (needs ${ctx.quorumRequired} of ${COMMITTEE_SIZE})`,
      valueText: isNullifyPath
        ? `${bottomVotes}/${COMMITTEE_SIZE} (${nullificationFormed ? 'Skipped view (timeout)' : `need ${ctx.quorumRequired}`})`
        : `${bottomVotes}/${COMMITTEE_SIZE} (${finalizationFormed ? 'Finalized permanently' : `need ${ctx.quorumRequired}`})`,
      fillPct: bottomPct,
      thresholdPct: quorumPct,
      thresholdLabel: `3 of 4`,
      tone: bottomReached
        ? isNullifyPath
          ? 'warning'
          : 'positive'
        : ctx.detectedFault !== 'NONE'
          ? 'danger'
          : 'accent',
    };

    const parcelState: ProtocolTier2Data['parcelState'] = ctx.profile.leaderOffline
      ? 'withheld'
      : visualMs < 700
        ? 'none'
        : visualMs < 2400
          ? 'arriving'
          : 'delivered';

    const inspect: ProtocolInspectable = {
      id: 'tempo-tier2',
      eyebrow: 'STEP 2 · APPROVAL, VERIFICATION & SAFETY GUARD',
      title: isNullifyPath
        ? `Skipped View (Timeout) & Safety Guard (Round #${ctx.view})`
        : `Proposal Accepted -> Verified -> Finalized (Round #${ctx.view})`,
      badge: finalizationFormed
        ? 'FINALIZED'
        : nullificationFormed
          ? 'SKIPPED'
          : notarizationFormed
            ? 'VERIFIED'
            : 'VOTING',
      badgeTone: finalizationFormed
        ? 'positive'
        : ctx.detectedFault !== 'NONE'
          ? 'danger'
          : nullificationFormed
            ? 'warning'
            : 'accent',
      explainer:
        'Once 3 of 4 validators accept a proposal, validators verify transactions before finalizing and move to the next round. Finalizing is allowed only if the validator did not already skip the round and saw no double-signing.',
      rows: [
        {
          label: 'Proposal Acceptance',
          value: notarizationFormed ? `Accepted (${currentNotarizeVotes}/${COMMITTEE_SIZE})` : 'Waiting for votes',
          tone: notarizationFormed ? 'positive' : 'neutral',
        },
        {
          label: 'Transaction Verification',
          value: ctx.profile.certifiedOk && notarizationFormed ? 'Verified before finalizing' : 'Skipped / Blocked',
          tone: ctx.profile.certifiedOk && notarizationFormed ? 'positive' : 'warning',
        },
        {
          label: 'Safe to Finalize?',
          value: ctx.finalizePermitted ? 'YES (no skip or fault seen)' : 'NO (blocked by skip or fault)',
          tone: ctx.finalizePermitted ? 'positive' : 'danger',
        },
        {
          label: 'Timeout Timers',
          value: `leader ${LEADER_TIMEOUT_MS}ms · verify ${CERTIFICATION_TIMEOUT_MS}ms · retry ${TIMEOUT_RETRY_MS}ms · skip ${SKIP_TIMEOUT_MS}ms`,
        },
      ],
      meter: {
        label: isNullifyPath ? 'Skip-View Progress' : 'Finalization Progress',
        valueText: `${bottomVotes} / ${ctx.quorumRequired} votes`,
        pct: bottomPct,
        tone: bottomReached ? (isNullifyPath ? 'warning' : 'positive') : 'accent',
      },
      references: [
        TEMPO_REFS.simplexProtocol,
        TEMPO_REFS.voterRoundSafety,
        TEMPO_REFS.deferredVerification,
        TEMPO_REFS.tempoConsensusConfig,
      ],
    };

    const topBadge = notarizationFormed
      ? {
          text: 'VERIFIED',
          tone: 'positive' as FrameTone,
        }
      : undefined;

    const bottomBadge = bottomReached
      ? {
          text: isNullifyPath ? 'SKIPPED VIEW' : 'FINAL CERT',
          tone: (isNullifyPath ? 'warning' : 'positive') as FrameTone,
        }
      : undefined;

    return {
      title: '2 · Proposal Approval & Finalize / Skip Votes',
      timing: `${Math.round(ctx.profile.realDurationMs * 0.25)}–${Math.round(ctx.profile.realDurationMs * 0.75)}ms`,
      subtitle: isNullifyPath
        ? ctx.mode === 'late-notarize-race'
          ? 'Already skipped -> finalization blocked for safety'
          : `Needs ${ctx.quorumRequired} of ${COMMITTEE_SIZE} validators to seal skipped view (timeout)`
        : `Needs ${ctx.quorumRequired} of ${COMMITTEE_SIZE} to agree · validators verify transactions before finalizing`,
      active: activePhaseIndex === 1 || activePhaseIndex === 2,
      topMeter,
      ...(topBadge !== undefined ? { topBadge } : {}),
      bottomMeter,
      ...(bottomBadge !== undefined ? { bottomBadge } : {}),
      parcelState,
      parcelBlobs: ctx.profile.leaderOffline ? 0 : ctx.profile.isDkgBoundaryDemo ? 4 : 3,
      inspect,
    };
  }

  private buildTier3(
    ctx: TempoViewContext,
    visualMs: number,
    activePhaseIndex: number,
    notarizationFormed: boolean,
    finalizationFormed: boolean,
    nullificationFormed: boolean,
    commitStageActive: boolean,
  ): ProtocolTier3Data {
    const finalityPct = ctx.willFinalize
      ? Math.round(progressBetween(visualMs, 4200, 7200) * 100)
      : ctx.mode === 'late-notarize-race' && notarizationFormed
        ? 50
        : 0;

    const meters: readonly ProtocolMeter[] = [
      {
        label: 'Safety Rule (Never both skip and finalize the same round)',
        valueText: ctx.finalizePermitted
          ? 'PASS · Safe to finalize'
          : ctx.detectedFault !== 'NONE'
            ? 'BLOCKED · Double-sign caught'
            : 'GUARDED · Already voted to skip',
        fillPct: ctx.finalizePermitted ? 100 : 35,
        thresholdPct: 100,
        thresholdLabel: 'safety',
        tone: ctx.finalizePermitted
          ? 'positive'
          : ctx.detectedFault !== 'NONE'
            ? 'danger'
            : 'warning',
      },
      {
        label: '3-Step Finality & Earlier-Block Catch-Up',
        valueText:
          ctx.willFinalize && commitStageActive
            ? ctx.unfinalizedAncestorViews.length > 0
              ? `Finalized Round #${ctx.view} + earlier #${ctx.unfinalizedAncestorViews.join(', #')}`
              : `Finalized permanently in ${ctx.profile.realDurationMs}ms`
            : ctx.mode === 'late-notarize-race'
              ? 'Accepted only · next round will finalize it'
              : `Skipped view (timeout) -> Round #${ctx.view + 1}`,
        fillPct: finalityPct,
        tone:
          ctx.willFinalize && finalizationFormed
            ? 'positive'
            : ctx.detectedFault !== 'NONE'
              ? 'danger'
              : 'warning',
      },
    ];

    const sealLabel =
      ctx.detectedFault !== 'NONE'
        ? 'FAULT'
        : ctx.mode === 'offline-nullify'
          ? nullificationFormed
            ? 'NULL'
            : 'WAIT'
          : ctx.mode === 'late-notarize-race'
            ? nullificationFormed
              ? 'GUARD'
              : 'RACE'
            : finalizationFormed && commitStageActive
              ? ctx.profile.isDkgBoundaryDemo
                ? 'DKG OK'
                : 'FINAL'
              : notarizationFormed
                ? 'NOTAR'
                : 'PROP';

    const sealTone: FrameTone =
      ctx.detectedFault !== 'NONE'
        ? 'danger'
        : ctx.mode === 'offline-nullify' || ctx.mode === 'late-notarize-race'
          ? 'warning'
          : finalizationFormed && commitStageActive
            ? 'positive'
            : 'accent';

    const graphNodes = this.buildGraphNodes(
      ctx,
      notarizationFormed,
      finalizationFormed,
      nullificationFormed,
      commitStageActive,
    );

    const inspect: ProtocolInspectable = {
      id: 'tempo-tier3',
      eyebrow: 'STEP 3 · FINALITY & ROUND GRAPH',
      title: `Round-by-Round Finality & Safety Proof (Round #${ctx.view})`,
      badge: sealLabel,
      badgeTone: sealTone,
      explainer:
        ctx.mode === 'late-notarize-race'
          ? `Even though the late proposal for Round #${ctx.view} was accepted, validators had already voted to skip it. Blocking finalization ensures they never both skip and finalize the same round; the next round will lock it automatically.`
          : ctx.detectedFault !== 'NONE'
            ? `Honest validators caught double-signing. The conflicting branch is dropped and the offending peer is banned for ${BYZANTINE_PEER_BLOCK_HOURS} hours while 3 of 4 honest peers skip the round.`
            : `Once 3 of 4 finalize votes arrive, the block is finalized permanently in ${ctx.profile.realDurationMs}ms and automatically finalizes any earlier accepted blocks behind it.`,
      rows: [
        { label: 'Active Round', value: `Round #${ctx.view} (${VIEW_RETENTION} kept in memory)` },
        {
          label: 'Timer Ordering Check',
          value: ctx.timeoutsValid
            ? `OK (${LEADER_TIMEOUT_MS}ms < ${CERTIFICATION_TIMEOUT_MS}ms < ${SKIP_TIMEOUT_MS}ms)`
            : 'INVALID',
          tone: ctx.timeoutsValid ? 'positive' : 'danger',
        },
        {
          label: 'Earlier Unfinalized Blocks',
          value:
            ctx.unfinalizedAncestorViews.length > 0
              ? `Round #${ctx.unfinalizedAncestorViews.join(', #')} -> finalized too`
              : 'Chain already finalized up to parent',
        },
        {
          label: 'Inactive Leader Skip',
          value: ctx.leaderSkipped
            ? `Triggered (${ctx.profile.leaderSilentMs}ms >= ${SKIP_TIMEOUT_MS}ms)`
            : `Not triggered (${ctx.profile.leaderSilentMs}ms < ${SKIP_TIMEOUT_MS}ms)`,
          tone: ctx.leaderSkipped ? 'warning' : 'neutral',
        },
      ],
      references: [
        TEMPO_REFS.simplexProtocol,
        TEMPO_REFS.voterRoundSafety,
        TEMPO_REFS.simplexFaultProofs,
      ],
    };

    return {
      title: '3 · Round-by-Round Finality & Safety',
      timing: `${Math.round(ctx.profile.realDurationMs * 0.75)}–${ctx.profile.realDurationMs}ms`,
      subtitle: ctx.willFinalize
        ? 'Proposal accepted -> Finalized permanently'
        : ctx.detectedFault !== 'NONE'
          ? `Double-signing caught -> ${BYZANTINE_PEER_BLOCK_HOURS}h peer ban`
          : 'Skipped view (timeout) advances safely with zero forks',
      active: activePhaseIndex === 3,
      meters,
      sealLabel,
      sealTone,
      inspectorSign:
        ctx.mode === 'offline-nullify' || ctx.detectedFault !== 'NONE'
          ? 'empty'
          : finalizationFormed || notarizationFormed
            ? 'full'
            : 'none',
      graphTitle: 'Round-by-Round Chain Graph',
      graphBadge: { text: sealLabel, tone: sealTone },
      graphNodes,
      inspect,
    };
  }

  private buildGraphNodes(
    ctx: TempoViewContext,
    notarizationFormed: boolean,
    finalizationFormed: boolean,
    nullificationFormed: boolean,
    commitStageActive: boolean,
  ): readonly ProtocolGraphNode[] {
    const recent = this.history.slice(-3);
    const nodes: ProtocolGraphNode[] = [];
    let lastValidNodeId: string | null = null;

    for (let i = 0; i < recent.length; i += 1) {
      const rec = recent[i]!;
      const recursivelyFinalizedNow =
        ctx.willFinalize &&
        finalizationFormed &&
        commitStageActive &&
        rec.status === 'NOTARIZED';
      const effectiveStatus: TempoViewHistoryStatus = recursivelyFinalizedNow
        ? 'FINALIZED'
        : rec.status;
      const { badge, tone } = statusBadgeForRecord(effectiveStatus);
      const id = `tempo-dag-v${rec.view}`;
      const isSkippedOrFault =
        effectiveStatus === 'NULLIFIED' || effectiveStatus === 'FAULT_BLOCKED';
      const parentId = lastValidNodeId;

      nodes.push({
        id,
        column: i,
        row: isSkippedOrFault ? 1 : 0,
        label: isSkippedOrFault
          ? `Null(v${rec.view % 1000})`
          : `v${rec.view % 1000} ${badge}`,
        tone,
        isHead: false,
        isOrphaned: isSkippedOrFault,
        parentId,
        inspect: {
          id: `inspect-${id}`,
          eyebrow: 'SIMPLEX VIEW NODE',
          title: isSkippedOrFault
            ? `Skipped View #${rec.view} (${badge})`
            : `View #${rec.view} · Block #${rec.blockHeight}`,
          badge,
          badgeTone: tone,
          explainer: recursivelyFinalizedNow
            ? `Round #${rec.view} was previously accepted-only after a timeout race and is now finalized permanently by Round #${ctx.view}.`
            : isSkippedOrFault
              ? `Round #${rec.view} produced no block; 3 of 4 validators sealed a skipped view (timeout) and moved to Round #${rec.view + 1}.`
              : effectiveStatus === 'FINALIZED'
                ? `Round #${rec.view} finished all 3 steps and permanently finalized Block #${rec.blockHeight}.`
                : `Round #${rec.view} was accepted and verified by 3 of 4 validators and waits for the next round to finalize it permanently.`,
          rows: [
            { label: 'View', value: `v#${rec.view}` },
            { label: 'Block Height', value: `#${rec.blockHeight}` },
            { label: 'Status', value: effectiveStatus, tone },
            {
              label: 'TIP-20 Lane Gas',
              value: formatGasMillions(rec.paymentLaneGasReserved),
            },
          ],
          references: [TEMPO_REFS.simplexProtocol, TEMPO_REFS.voterRoundSafety],
        },
      });

      if (!isSkippedOrFault) {
        lastValidNodeId = id;
      }
    }

    const currentCol = recent.length;
    const currentId = `tempo-dag-v${ctx.view}`;

    if (ctx.detectedFault !== 'NONE') {
      const equivId = `tempo-dag-equiv-${ctx.view}`;
      nodes.push({
        id: equivId,
        column: currentCol,
        row: 1,
        label: `Fork B · BAN 4h`,
        tone: 'danger',
        isHead: false,
        isOrphaned: true,
        parentId: lastValidNodeId,
        inspect: {
          id: `inspect-${equivId}`,
          eyebrow: 'BYZANTINE FAULT BRANCH',
          title: `Conflicting Payload B (v#${ctx.view})`,
          badge: ctx.detectedFault,
          badgeTone: 'danger',
          explainer: `The leader signed two conflicting proposals in Round #${ctx.view}. Fault proof drops this branch and bans the peer for ${BYZANTINE_PEER_BLOCK_HOURS} hours.`,
          rows: [
            { label: 'Fault Type', value: 'Conflicting proposals', tone: 'danger' },
            { label: 'Peer Penalty', value: `${BYZANTINE_PEER_BLOCK_HOURS}h ban` },
            { label: 'Safety Action', value: 'Finalization blocked -> Honest skip' },
          ],
          references: [TEMPO_REFS.simplexFaultProofs, TEMPO_REFS.voterRoundSafety],
        },
      });
    }

    const currentLabel =
      ctx.mode === 'offline-nullify' || ctx.detectedFault !== 'NONE'
        ? `Null(v${ctx.view % 1000})`
        : ctx.mode === 'late-notarize-race'
          ? `v${ctx.view % 1000} NOTAR`
          : finalizationFormed && commitStageActive
            ? `v${ctx.view % 1000} FINAL`
            : notarizationFormed
              ? `v${ctx.view % 1000} CERT`
              : `v${ctx.view % 1000} PROP`;

    const currentTone: FrameTone =
      ctx.detectedFault !== 'NONE'
        ? 'danger'
        : ctx.mode === 'offline-nullify' || ctx.mode === 'late-notarize-race'
          ? 'warning'
          : finalizationFormed && commitStageActive
            ? 'positive'
            : 'accent';

    const isCurrentOrphan =
      ctx.mode === 'offline-nullify' || ctx.detectedFault !== 'NONE';

    nodes.push({
      id: currentId,
      column: currentCol,
      row: isCurrentOrphan ? 1 : 0,
      label: currentLabel,
      tone: currentTone,
      isHead: !isCurrentOrphan,
      isOrphaned: isCurrentOrphan,
      parentId: lastValidNodeId,
      inspect: {
        id: `inspect-${currentId}`,
        eyebrow: 'ACTIVE SIMPLEX VIEW',
        title: `View #${ctx.view} · ${currentLabel}`,
        badge: finalizationFormed
          ? 'FINALIZED'
          : nullificationFormed
            ? 'NULLIFIED'
            : notarizationFormed
              ? 'NOTARIZED'
              : 'IN FLIGHT',
        badgeTone: currentTone,
        explainer: ctx.profile.note,
        rows: [
          { label: 'Round', value: `#${ctx.view}` },
          { label: 'Block Height', value: `#${ctx.blockHeight}` },
          { label: 'Random Seed', value: ctx.vrfSeedHex },
          {
            label: 'Finalization Allowed',
            value: ctx.finalizePermitted ? 'Yes' : 'Blocked for safety',
            tone: ctx.finalizePermitted ? 'positive' : 'warning',
          },
        ],
        references: [TEMPO_REFS.simplexProtocol, TEMPO_REFS.voterRoundSafety],
      },
    });

    return nodes;
  }

  private buildTier4(
    ctx: TempoViewContext,
    activePhaseIndex: number,
    notarizationFormed: boolean,
    finalizationFormed: boolean,
    nullificationFormed: boolean,
    commitStageActive: boolean,
  ): ProtocolTier4Data {
    const historySlice = this.history.slice(-5);
    const ribbon: ProtocolRibbonBlock[] = historySlice.map((rec) => {
      const recursivelyFinalized =
        ctx.willFinalize &&
        finalizationFormed &&
        commitStageActive &&
        rec.status === 'NOTARIZED';
      const effectiveStatus: TempoViewHistoryStatus = recursivelyFinalized
        ? 'FINALIZED'
        : rec.status;
      const { badge, tone } = statusBadgeForRecord(effectiveStatus);
      const leader = getValidator(rec.leaderIndex);

      return {
        id: `tempo-ribbon-v${rec.view}`,
        label: `v#${rec.view % 1000}`,
        badge,
        tone,
        isCurrent: false,
        isOrphaned:
          effectiveStatus === 'NULLIFIED' || effectiveStatus === 'FAULT_BLOCKED',
        isSplitEmpty:
          effectiveStatus === 'NULLIFIED' || effectiveStatus === 'FAULT_BLOCKED',
        inspect: {
          id: `inspect-tempo-ribbon-v${rec.view}`,
          eyebrow: 'CHAIN RIBBON · HISTORICAL VIEW',
          title: `View #${rec.view} · ${leader.name}`,
          badge,
          badgeTone: tone,
          explainer:
            effectiveStatus === 'NULLIFIED' || effectiveStatus === 'FAULT_BLOCKED'
              ? `Round #${rec.view} ended as a skipped view (timeout) without advancing block height.`
              : `Round #${rec.view} produced Block #${rec.blockHeight} with ${rec.paymentTxCount.toLocaleString()} stablecoin payments (${formatGasMillions(rec.paymentLaneGasReserved)} payment lane gas).`,
          rows: [
            { label: 'VRF Leader', value: leader.name },
            { label: 'Block Height', value: `#${rec.blockHeight}` },
            { label: 'Status', value: effectiveStatus, tone },
            { label: 'General Gas', value: formatGasMillions(rec.generalGasUsed) },
            {
              label: 'TIP-20 Reserved',
              value: formatGasMillions(rec.paymentLaneGasReserved),
            },
          ],
          references: [TEMPO_REFS.simplexProtocol, TEMPO_REFS.paymentLaneGas],
        },
      };
    });

    const currentBadge =
      ctx.detectedFault !== 'NONE'
        ? 'BAN 4h'
        : ctx.mode === 'offline-nullify'
          ? 'NULL'
          : ctx.mode === 'late-notarize-race'
            ? 'NOTAR'
            : finalizationFormed && commitStageActive
              ? 'FINAL'
              : notarizationFormed
                ? 'CERT'
                : 'PROP';

    const currentTone: FrameTone =
      ctx.detectedFault !== 'NONE'
        ? 'danger'
        : ctx.mode === 'offline-nullify' || ctx.mode === 'late-notarize-race'
          ? 'warning'
          : finalizationFormed && commitStageActive
            ? 'positive'
            : 'accent';

    ribbon.push({
      id: `tempo-ribbon-v${ctx.view}`,
      label: `v#${ctx.view % 1000}`,
      badge: currentBadge,
      tone: currentTone,
      isCurrent: true,
      isOrphaned: false,
      isSplitEmpty:
        ctx.mode === 'offline-nullify' || ctx.detectedFault !== 'NONE',
      inspect: {
        id: `inspect-tempo-ribbon-v${ctx.view}`,
        eyebrow: 'CHAIN RIBBON · CURRENT VIEW',
        title: `Active View #${ctx.view} · Block #${ctx.blockHeight}`,
        badge: currentBadge,
        badgeTone: currentTone,
        explainer: ctx.profile.note,
        rows: [
          { label: 'Mode', value: ctx.mode },
          { label: 'VRF Seed', value: ctx.vrfSeedHex },
          { label: 'DKG Epoch Phase', value: ctx.dkgPhase },
          {
            label: 'Payment Lane Gas',
            value: formatGasMillions(ctx.gasAllocation.paymentLaneGasReserved),
          },
        ],
        references: [TEMPO_REFS.simplexProtocol, TEMPO_REFS.onchainDkg],
      },
    });

    const dkgPips: readonly boolean[] = [
      true,
      ctx.dkgPhase === 'VERIFYING' || ctx.dkgPhase === 'BOUNDARY_OUTCOME',
      ctx.dkgPhase === 'BOUNDARY_OUTCOME',
    ];

    const footerCells: readonly ProtocolFooterCell[] = [
      {
        id: `tempo-footer-dkg-e${ctx.epoch}`,
        label: `DKG Epoch ${ctx.epoch}`,
        badge:
          ctx.dkgPhase === 'BOUNDARY_OUTCOME'
            ? 'OUTCOME'
            : ctx.dkgPhase === 'EARLY_DEALING'
              ? 'EARLY'
              : 'VERIFY',
        tone: ctx.dkgPhase === 'BOUNDARY_OUTCOME' ? 'positive' : 'accent',
        pips: dkgPips,
        meta: `${ctx.blockInEpoch.toLocaleString()}/${TEMPO_EPOCH_LENGTH.toLocaleString()} blks`,
        inspect: {
          id: `inspect-tempo-footer-dkg-e${ctx.epoch}`,
          eyebrow: 'ON-CHAIN FELDMAN-DESMEDT DKG',
          title: `BLS12-381 Threshold DKG · Epoch ${ctx.epoch}`,
          badge: ctx.dkgPhase,
          badgeTone: ctx.dkgPhase === 'BOUNDARY_OUTCOME' ? 'positive' : 'accent',
          explainer:
            'Early in each 21,600-block (~3.3h) epoch, validators embed threshold key-generation messages inside block headers so the next committee refreshes its signing keys cleanly at the boundary.',
          rows: [
            { label: 'Epoch Length', value: `${TEMPO_EPOCH_LENGTH.toLocaleString()} blocks (~3.3h)` },
            { label: 'Current Position', value: `${ctx.blockInEpoch.toLocaleString()} / ${TEMPO_EPOCH_LENGTH.toLocaleString()}` },
            { label: 'Key Rotation Stage', value: ctx.dkgPhase },
            { label: 'Network Domain', value: 'Tempo mainnet' },
          ],
          references: [TEMPO_REFS.onchainDkg, TEMPO_REFS.tempoMainnetSpec],
        },
      },
      {
        id: `tempo-footer-vrf-v${ctx.view}`,
        label: 'Random Leader',
        badge: ctx.vrfSeedHex.slice(0, 6),
        tone: 'accent',
        pips: [true, notarizationFormed || nullificationFormed, finalizationFormed],
        meta: `Leader · ${getValidator(ctx.leaderIndex).name}`,
        inspect: {
          id: `inspect-tempo-footer-vrf-v${ctx.view}`,
          eyebrow: 'RANDOM LEADER ELECTION',
          title: `Verifiable Random Leader · Round #${ctx.view}`,
          badge: 'RANDOM',
          badgeTone: 'accent',
          explainer:
            'Each round leader is picked unpredictably using a verifiable random draw seeded by the previous round threshold signature.',
          rows: [
            { label: 'Prior Round Seed', value: ctx.vrfSeedHex },
            { label: 'Elected Leader', value: getValidator(ctx.leaderIndex).name },
            { label: 'Key Scheme', value: 'Threshold BLS12-381 random draw' },
            { label: 'Consensus Engine', value: `Commonware Simplex ${COMMONWARE_CONSENSUS_VERSION}` },
          ],
          references: [TEMPO_REFS.vrfElector, TEMPO_REFS.blsThresholdVrf],
        },
      },
      {
        id: `tempo-footer-tip20-v${ctx.view}`,
        label: 'Payment Lanes',
        badge: `${ctx.gasAllocation.paymentLanePct}% RSV`,
        tone: 'positive',
        pips: [true, true, ctx.gasAllocation.generalCapReached],
        meta: '30M general cap · stablecoin lane',
        inspect: {
          id: `inspect-tempo-footer-tip20-v${ctx.view}`,
          eyebrow: 'STABLECOIN PAYMENT LANES',
          title: 'Stablecoin Payment Lane Capacity',
          badge: ctx.gasAllocation.generalCapReached ? 'CAP ACTIVE' : 'OPEN',
          badgeTone: ctx.gasAllocation.generalCapReached ? 'warning' : 'positive',
          explainer: `General smart-contract gas is capped at ${TEMPO_T1_GENERAL_GAS_LIMIT.toLocaleString()} so stablecoin payments always keep dedicated room in every block.`,
          rows: [
            { label: 'Block Gas Limit', value: formatGasMillions(ctx.gasAllocation.blockGasLimit) },
            { label: 'General Gas Cap', value: formatGasMillions(ctx.gasAllocation.generalGasCap) },
            { label: 'General Gas Used', value: formatGasMillions(ctx.gasAllocation.generalGasUsed) },
            { label: 'Payment Lane Reserved', value: formatGasMillions(ctx.gasAllocation.paymentLaneGasReserved), tone: 'positive' },
          ],
          references: [TEMPO_REFS.paymentLaneGas, TEMPO_REFS.subblocksT4Disabled],
        },
      },
      {
        id: `tempo-footer-timers-v${ctx.view}`,
        label: 'Safety Timers',
        badge: `${VIEW_RETENTION} VIEWS`,
        tone: ctx.leaderSkipped ? 'warning' : 'neutral',
        pips: [true, ctx.timeoutsValid, !ctx.leaderSkipped],
        meta: `1.2s / 2.0s / 11.2s`,
        inspect: {
          id: `inspect-tempo-footer-timers-v${ctx.view}`,
          eyebrow: 'TIMEOUT & RETENTION POLICY',
          title: 'Mainnet Safety Timer Bounds',
          badge: ctx.timeoutsValid ? 'TIMERS OK' : 'INVALID',
          badgeTone: ctx.timeoutsValid ? 'positive' : 'danger',
          explainer:
            'Nodes enforce ordered timeout thresholds (1.2s proposal wait < 2.0s verification cutoff < 11.2s inactive-leader skip) and keep the last 256 rounds in memory.',
          rows: [
            { label: 'Proposal Wait', value: `${LEADER_TIMEOUT_MS}ms` },
            { label: 'Verification Cutoff', value: `${CERTIFICATION_TIMEOUT_MS}ms` },
            { label: 'Skip Retry', value: `${TIMEOUT_RETRY_MS}ms` },
            { label: 'Inactive Leader Skip', value: `${SKIP_TIMEOUT_MS}ms` },
            { label: 'Memory Window', value: `${VIEW_RETENTION} rounds · ${TEMPO_MAX_PEERS} max peers` },
          ],
          references: [TEMPO_REFS.tempoConsensusConfig, TEMPO_REFS.tempoMainnetSpec],
        },
      },
    ];

    return {
      title: `4 · Chain Ribbon, Key Rotation (${TEMPO_EPOCH_LENGTH.toLocaleString()} Blocks) & Lanes`,
      subtitle: `Tempo Mainnet · 30M general gas cap · ${formatGasMillions(ctx.gasAllocation.paymentLaneGasReserved)} stablecoin payment lane reserved`,
      active: activePhaseIndex === 3,
      ribbon,
      footerCells,
    };
  }
}

export function createTempoEngine(
  initialScenario: TempoScenarioId = 'live-loop',
  seed: number = DEFAULT_SEED,
): TempoSimulation {
  return new TempoSimulation(initialScenario, seed);
}
