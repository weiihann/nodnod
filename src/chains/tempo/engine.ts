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
  FEE_TOKEN_SYMBOL,
  LEADER_TIMEOUT_MS,
  NETWORK_BUDGET_MAX_MS,
  NETWORK_BUDGET_MIN_MS,
  QUARTER_DURATION_MS,
  SKIP_TIMEOUT_MS,
  SUBBLOCKS_SHARED_GAS_LIMIT,
  TEMPO_ACCENT,
  TEMPO_CHAIN_ID,
  TEMPO_CONSENSUS_NAMESPACE,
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
          'VRF-elected leader fails to broadcast Notarize(Proposal) as leader_timeout (1200ms) counts up.',
      },
      {
        id: 'TEMPO_Q2_TIMEOUT',
        stepLabel: '2 · Leader Timeout',
        shortLabel: 'Timeout',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          'Validators cross leader_timeout (1200ms) and check inactive leader skip policy (11,200ms).',
      },
      {
        id: 'TEMPO_Q3_NULLIFY',
        stepLabel: '3 · Nullify >= 3/4',
        shortLabel: 'Nullify',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'Honest validators sign Nullify(v) under namespace b"TEMPO" until N3f1 quorum (3/4) is reached.',
      },
      {
        id: 'TEMPO_Q4_SKIP',
        stepLabel: '4 · Nullification',
        shortLabel: 'View +1',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${d}ms`,
        plainEnglish:
          'Nullification certificate seals the skipped view and immediately advances all honest peers to view v+1.',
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
          'Leader proposal arrives late as validators approach leader_timeout (1200ms) and cast Nullify(v).',
      },
      {
        id: 'TEMPO_Q2_RACE',
        stepLabel: '2 · Late Notarize',
        shortLabel: 'Notarize',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          'Late Notarize votes still reach 3/4 Notarization before certification_timeout (2000ms) and pass T14 certify(c).',
      },
      {
        id: 'TEMPO_Q3_GUARD',
        stepLabel: '3 · Safety Guard',
        shortLabel: 'No Fin',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'Because honest validators already signed Nullify(v), canCastFinalize returns false — no validator signs both Nullify and Finalize.',
      },
      {
        id: 'TEMPO_Q4_RECURSIVE',
        stepLabel: '4 · Ancestor Wait',
        shortLabel: 'Deferred',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${d}ms`,
        plainEnglish:
          'Nullification advances to v+1 while preserving the notarized block so v+1 Finalization recursively finalizes it.',
      },
    ];
  }

  if (profile.mode === 'byzantine-fault') {
    return [
      {
        id: 'TEMPO_Q1_EQUIV',
        stepLabel: '1 · Equivocate',
        shortLabel: 'Equivoc',
        startMs: 0,
        endMs: QUARTER_DURATION_MS,
        realTimeRange: `0–${q1End}ms`,
        plainEnglish:
          'Faulty leader signs two conflicting Notarize proposals (payload A and payload B) in the same view.',
      },
      {
        id: 'TEMPO_Q2_PROOF',
        stepLabel: '2 · Fault Proof',
        shortLabel: 'Proof',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          'Honest validators assemble a ConflictingNotarize proof and block the Byzantine peer for 4 hours.',
      },
      {
        id: 'TEMPO_Q3_NULLIFY',
        stepLabel: '3 · Honest Nullify',
        shortLabel: 'Nullify',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'Equivocation suppresses Finalize(c, v); the 3 honest validators still satisfy N3f1 quorum (3/4) to sign Nullify(v).',
      },
      {
        id: 'TEMPO_Q4_ISOLATE',
        stepLabel: '4 · Peer Blocked',
        shortLabel: '4h Ban',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${d}ms`,
        plainEnglish:
          'Nullification cert advances the honest committee to view v+1 with zero safety violation.',
      },
    ];
  }

  if (profile.mode === 'dkg-payment-lane') {
    return [
      {
        id: 'TEMPO_Q1_DKG_LANES',
        stepLabel: '1 · TIP-20 & DKG',
        shortLabel: 'Lanes',
        startMs: 0,
        endMs: QUARTER_DURATION_MS,
        realTimeRange: `0–${q1End}ms`,
        plainEnglish:
          'General EVM demand (46M) is capped at 30M gas, keeping 70M reserved for PATH_USD payments while extra_data carries Feldman-Desmedt DKG logs.',
      },
      {
        id: 'TEMPO_Q2_NOTARIZE',
        stepLabel: '2 · Notarize + T14',
        shortLabel: 'Certify',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          '3/4 Notarize votes form Notarization; T14 VerificationMode::Deferred verifies payload execution and DKG shares during certify(c).',
      },
      {
        id: 'TEMPO_Q3_FINALIZE',
        stepLabel: '3 · Finalize >= 3/4',
        shortLabel: 'Finalize',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'Honest validators confirm zero Nullify and zero equivocation, casting BLS12-381 Finalize(c, v) signatures.',
      },
      {
        id: 'TEMPO_Q4_OUTCOME',
        stepLabel: '4 · Epoch Outcome',
        shortLabel: 'DKG Done',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${d}ms`,
        plainEnglish:
          'Finalization commits OnchainDkgOutcome at the 21,600-block boundary and settles 3,150 TIP-20 payments in 550ms.',
      },
    ];
  }

  return [
    {
      id: 'TEMPO_Q1_PROPOSE',
      stepLabel: '1 · VRF Propose',
      shortLabel: 'Propose',
      startMs: 0,
      endMs: QUARTER_DURATION_MS,
      realTimeRange: `0–${q1End}ms`,
      plainEnglish:
        'BLS12-381 threshold VRF elects the view leader, who broadcasts Notarize(Proposal) with TIP-20 payment lanes.',
    },
    {
      id: 'TEMPO_Q2_NOTARIZE',
      stepLabel: '2 · Notarize + T14',
      shortLabel: 'Notarize',
      startMs: QUARTER_DURATION_MS,
      endMs: QUARTER_DURATION_MS * 2,
      realTimeRange: `${q1End}–${q2End}ms`,
      plainEnglish:
        'Reaching N3f1 quorum (3/4) forms a Notarization certificate and executes T14 VerificationMode::Deferred certify(c).',
    },
    {
      id: 'TEMPO_Q3_FINALIZE',
      stepLabel: '3 · Finalize >= 3/4',
      shortLabel: 'Finalize',
      startMs: QUARTER_DURATION_MS * 2,
      endMs: QUARTER_DURATION_MS * 3,
      realTimeRange: `${q2End}–${q3End}ms`,
      plainEnglish:
        'Validators advance to view v+1 and cast Finalize(c, v) after confirming !alreadyNullified && !sawEquivocation.',
    },
    {
      id: 'TEMPO_Q4_FINALITY',
      stepLabel: '4 · 3-Hop Finality',
      shortLabel: 'Finalized',
      startMs: QUARTER_DURATION_MS * 3,
      endMs: VISUAL_DURATION_MS,
      realTimeRange: `${q3End}–${d}ms`,
      plainEnglish:
        'Finalization cert locks irreversible single-slot finality in 550ms and recursively finalizes any notarized ancestors.',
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
      meadowTitle: 'Tempo Simplex Committee · BLS12-381 VRF',
      meadowSubtitle: `N3f1 quorum ${ctx.quorumRequired}/${COMMITTEE_SIZE} (f=${ctx.maxByzantine}) · b"${TEMPO_CONSENSUS_NAMESPACE}" · max ${TEMPO_MAX_PEERS} peers`,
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
          callout: `${leader.name} silent in view #${ctx.view}; leader_timeout (${LEADER_TIMEOUT_MS}ms) and skip timer (${SKIP_TIMEOUT_MS}ms) engaged.`,
          tone: 'warning',
        });
      } else if (ctx.mode === 'byzantine-fault') {
        out.push({
          id: `tempo-v${ctx.view}-equivocate`,
          kind: 'FAULT',
          callout: `${leader.name} equivocated in view #${ctx.view}: ConflictingNotarize detected on two payloads.`,
          tone: 'danger',
        });
      } else if (ctx.mode === 'dkg-payment-lane') {
        out.push({
          id: `tempo-v${ctx.view}-dkg-lanes`,
          kind: 'PROPOSAL',
          callout: `${leader.name} proposed Block #${ctx.blockHeight}: general gas capped at ${formatGasMillions(ctx.gasAllocation.generalGasUsed)}, reserving ${formatGasMillions(ctx.gasAllocation.paymentLaneGasReserved)} for ${FEE_TOKEN_SYMBOL} payment lanes + DKG extra_data.`,
          tone: 'accent',
        });
      } else {
        out.push({
          id: `tempo-v${ctx.view}-propose`,
          kind: 'PROPOSAL',
          callout: `${leader.name} (VRF ${ctx.vrfSeedHex}) broadcast Notarize(Proposal v#${ctx.view}) with ${ctx.profile.paymentTxCount.toLocaleString()} TIP-20 tx.`,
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
          callout: `Leader silent >= ${SKIP_TIMEOUT_MS}ms skip policy: honest validators broadcast Nullify(v#${ctx.view}).`,
          tone: 'warning',
        });
      } else if (ctx.mode === 'byzantine-fault') {
        out.push({
          id: `tempo-v${ctx.view}-fault-proof`,
          kind: 'FAULT',
          callout: `ConflictingNotarize proof verified for ${leader.name}; peer blocked for ${BYZANTINE_PEER_BLOCK_HOURS}h and Finalize(c, v) forbidden.`,
          tone: 'danger',
        });
      } else if (ctx.mode === 'late-notarize-race') {
        out.push({
          id: `tempo-v${ctx.view}-late-notarize`,
          kind: 'QUORUM',
          callout: `Late 3/4 Notarization formed for v#${ctx.view} and passed T14 certify(c), racing certification_timeout (${CERTIFICATION_TIMEOUT_MS}ms).`,
          tone: 'warning',
        });
      } else {
        out.push({
          id: `tempo-v${ctx.view}-notarization`,
          kind: 'QUORUM',
          callout: `N3f1 quorum (${ctx.quorumRequired}/${COMMITTEE_SIZE}) formed Notarization(v#${ctx.view}) and ran T14 VerificationMode::Deferred certify(c).`,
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
          callout: `Safety invariant held: alreadyNullified = true blocked Finalize(c, v#${ctx.view}); 3/4 Nullify(v#${ctx.view}) sealed Nullification.`,
          tone: 'warning',
        });
      } else if (ctx.mode === 'offline-nullify' || ctx.mode === 'byzantine-fault') {
        out.push({
          id: `tempo-v${ctx.view}-nullification`,
          kind: 'TIMEOUT',
          callout: `${ctx.quorumRequired}/${COMMITTEE_SIZE} honest validators sealed Nullification(v#${ctx.view}), advancing cleanly to v#${ctx.view + 1}.`,
          tone: 'warning',
        });
      } else {
        out.push({
          id: `tempo-v${ctx.view}-finalize-votes`,
          kind: 'QUORUM',
          callout: `Validators confirmed !nullified && !equivocation and streamed ${ctx.quorumRequired}+/${COMMITTEE_SIZE} BLS12-381 Finalize(c, v#${ctx.view}) votes.`,
          tone: 'positive',
        });
      }
    }

    if (visualMs >= 6600 && (this.emittedMask & 8) === 0) {
      this.emittedMask |= 8;
      if (ctx.willFinalize) {
        const recursiveSuffix =
          ctx.unfinalizedAncestorViews.length > 0
            ? ` + recursively finalized ancestor v#${ctx.unfinalizedAncestorViews.join(', #')}`
            : '';
        out.push({
          id: `tempo-v${ctx.view}-finalized`,
          kind: 'FINALIZED',
          callout: `Finalization cert locked Block #${ctx.blockHeight} in ${ctx.profile.realDurationMs}ms${recursiveSuffix}.`,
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
        id: `tempo-validator-${validator.id}-v${ctx.view}`,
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
            ? `${validator.name} signed conflicting Notarize proposals for view #${ctx.view}. Honest peers emit ConflictingNotarize and block this peer for ${BYZANTINE_PEER_BLOCK_HOURS} hours.`
            : `${validator.name} was elected by elector::Random<Sha256> for view #${ctx.view} but stayed silent past ${LEADER_TIMEOUT_MS}ms leader_timeout (skip threshold ${SKIP_TIMEOUT_MS}ms).`
          : isLeader
            ? `${validator.name} won view #${ctx.view} via BLS12-381 threshold VRF (${ctx.vrfSeedHex}) and broadcasts Notarize(Proposal) with TIP-20 payment lanes.`
            : `${validator.name} holds Feldman-Desmedt BLS12-381 MinSig share #${validator.keyShareIndex} under namespace b"${TEMPO_CONSENSUS_NAMESPACE}" and enforces Simplex safety (never signs both Nullify and Finalize).`,
        rows: [
          { label: 'BLS12-381 Key Share', value: `#${validator.keyShareIndex} of ${COMMITTEE_SIZE} (MinSig)` },
          { label: 'View Role', value: isLeader ? `VRF Leader (v#${ctx.view})` : 'Committee Voter' },
          { label: 'VRF Seed', value: ctx.vrfSeedHex },
          {
            label: 'Safety State',
            value: isFaulty
              ? ctx.profile.leaderEquivocates
                ? `Fault proof (${ctx.detectedFault})`
                : `Silent (${ctx.profile.leaderSilentMs}ms)`
              : ctx.profile.alreadyNullifiedBeforeCert
                ? 'Nullify(v) cast -> Finalize blocked'
                : 'Honest · !Nullified',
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
      id: `tempo-voters-v${ctx.view}`,
      eyebrow: 'SIMPLEX COMMITTEE · N3f1 QUORUM',
      title: `BLS12-381 Threshold Committee (${COMMITTEE_SIZE} Validators)`,
      badge: badgeText,
      badgeTone: finalizationFormed
        ? 'positive'
        : ctx.detectedFault !== 'NONE'
          ? 'danger'
          : nullificationFormed
            ? 'warning'
            : 'accent',
      explainer: `Commonware Simplex uses N3f1 fault math: f = floor((n - 1) / 3) = ${ctx.maxByzantine}, quorum = n - f = ${ctx.quorumRequired} (>= 2f+1). Honest validators never cast both Nullify(v) and Finalize(c, v).`,
      rows: [
        {
          label: 'Notarize Votes',
          value: `${currentNotarizeVotes} / ${COMMITTEE_SIZE} (need ${ctx.quorumRequired})`,
          tone: notarizationFormed ? 'positive' : 'neutral',
        },
        {
          label: 'Finalize Votes',
          value: `${currentFinalizeVotes} / ${COMMITTEE_SIZE} (canCast=${ctx.finalizePermitted ? 'true' : 'false'})`,
          tone: finalizationFormed ? 'positive' : ctx.finalizePermitted ? 'neutral' : 'warning',
        },
        {
          label: 'Nullify Votes',
          value: `${currentNullifyVotes} / ${COMMITTEE_SIZE} (need ${ctx.quorumRequired})`,
          tone: nullificationFormed ? 'warning' : 'neutral',
        },
        {
          label: 'Byzantine Proof Check',
          value: ctx.detectedFault,
          tone: ctx.detectedFault === 'NONE' ? 'positive' : 'danger',
        },
      ],
      meter: {
        label: ctx.willNullify ? 'Nullify Quorum' : 'Finalization Quorum',
        valueText: `${ctx.willNullify ? currentNullifyVotes : currentFinalizeVotes} / ${ctx.quorumRequired} required`,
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
        ? `${leader.name} equivocated (A vs B)`
        : ctx.profile.isDkgBoundaryDemo
          ? `Block #${ctx.blockHeight} · DKG Outcome + TIP-20 Lanes`
          : `Notarize(v#${ctx.view}) · Block #${ctx.blockHeight}`;

    const cardTags: readonly ProtocolTier1Tag[] = ctx.profile.leaderOffline
      ? [
          { text: `TIMEOUT ${LEADER_TIMEOUT_MS}ms`, tone: 'warning' },
          { text: `SKIP ${SKIP_TIMEOUT_MS}ms`, tone: 'danger' },
          { text: 'NULLIFY', tone: 'warning' },
        ]
      : ctx.profile.leaderEquivocates
        ? [
            { text: ctx.detectedFault, tone: 'danger' },
            { text: `BAN ${BYZANTINE_PEER_BLOCK_HOURS}h`, tone: 'danger' },
            { text: '3/4 HONEST', tone: 'positive' },
          ]
        : [
            {
              text: `${formatGasMillions(ctx.gasAllocation.paymentLaneGasReserved)} TIP-20`,
              tone: 'positive',
            },
            {
              text: `${formatGasMillions(ctx.gasAllocation.generalGasUsed)}/${TEMPO_T1_GENERAL_GAS_LIMIT / 1_000_000}M GEN`,
              tone: ctx.gasAllocation.generalCapReached ? 'warning' : 'accent',
            },
            { text: FEE_TOKEN_SYMBOL, tone: 'neutral' },
          ];

    const sealLabel = ctx.profile.leaderOffline
      ? 'OFFLINE'
      : ctx.profile.leaderEquivocates
        ? 'EQUIVOC'
        : ctx.profile.isDkgBoundaryDemo
          ? '30M CAP'
          : 'HOP 1 OK';

    const sealTone: FrameTone = ctx.profile.leaderOffline
      ? 'warning'
      : ctx.profile.leaderEquivocates
        ? 'danger'
        : 'positive';

    const inspect: ProtocolInspectable = {
      id: `tempo-tier1-v${ctx.view}`,
      eyebrow: 'TIER 1 · HOP 1 PROPOSAL & TIP-20 PAYMENT LANES',
      title: cardHeadline,
      badge: sealLabel,
      badgeTone: sealTone,
      explainer: ctx.profile.leaderOffline
        ? `VRF leader ${leader.name} produced no proposal within leader_timeout (${LEADER_TIMEOUT_MS}ms). Silent time (${ctx.profile.leaderSilentMs}ms) triggers inactive leader skip (${SKIP_TIMEOUT_MS}ms).`
        : ctx.profile.leaderEquivocates
          ? `${leader.name} signed two conflicting Notarize messages in view #${ctx.view}. Honest peers emit ConflictingNotarize and ban the peer for ${BYZANTINE_PEER_BLOCK_HOURS} hours.`
          : `TEMPO_T1_GENERAL_GAS_LIMIT caps general EVM gas at ${TEMPO_T1_GENERAL_GAS_LIMIT.toLocaleString()}, reserving ${ctx.gasAllocation.paymentLaneGasReserved.toLocaleString()} gas for TIP-20 stablecoin payments priced in ${FEE_TOKEN_SYMBOL} attodollars. Subblocks (0x5b) remain disabled since T4 (shared_gas_limit = ${SUBBLOCKS_SHARED_GAS_LIMIT}).`,
      rows: [
        { label: 'VRF Leader', value: `${leader.name} (${ctx.vrfSeedHex})` },
        {
          label: 'General Gas Used / Cap',
          value: `${formatGasMillions(ctx.gasAllocation.generalGasUsed)} / ${formatGasMillions(ctx.gasAllocation.generalGasCap)}`,
          tone: ctx.gasAllocation.generalCapReached ? 'warning' : 'neutral',
        },
        {
          label: 'TIP-20 Payment Lane Reserved',
          value: `${formatGasMillions(ctx.gasAllocation.paymentLaneGasReserved)} (${ctx.gasAllocation.paymentLanePct}%)`,
          tone: 'positive',
        },
        {
          label: 'Payment / General Tx',
          value: `${ctx.profile.paymentTxCount.toLocaleString()} TIP-20 · ${ctx.profile.generalTxCount.toLocaleString()} EVM`,
        },
        {
          label: 'Subblocks (0x5b)',
          value: `Disabled in T4 (shared_gas_limit = ${SUBBLOCKS_SHARED_GAS_LIMIT})`,
        },
      ],
      meter: {
        label: 'TIP-20 Payment Lane Reservation',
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
      title: '1 · VRF Proposal & TIP-20 Payment Lanes',
      timing: `0–${Math.round(ctx.profile.realDurationMs * 0.25)}ms`,
      subtitle: `${leader.name} · ${FEE_TOKEN_SYMBOL} attodollar fees · 30M general cap`,
      active: activePhaseIndex === 0,
      chartTitle: 'Payment Lane vs 30M Cap',
      chartRightLabel: `Chain ${TEMPO_MAINNET_CHAIN_ID} (${TEMPO_MAINNET_NAME})`,
      stepBars,
      cardHeadline,
      cardTags,
      cardFooter: ctx.gasAllocation.generalCapReached
        ? `General demand ${formatGasMillions(ctx.profile.requestedGeneralGas)} clamped at 30.0M -> ${formatGasMillions(ctx.gasAllocation.paymentLaneGasReserved)} TIP-20 lane protected`
        : `target=${DEFAULT_TARGET_BLOCK_TIME_MS}ms (${NETWORK_BUDGET_MIN_MS}–${NETWORK_BUDGET_MAX_MS}ms budget) · T14 VerificationMode::Deferred`,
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
      label: `Hop 2 · Notarize Votes (>= ${ctx.quorumRequired}/${COMMITTEE_SIZE})`,
      valueText: `${currentNotarizeVotes}/${COMMITTEE_SIZE} (${notarizationFormed ? 'Notarization + T14 certify(c)' : `need ${ctx.quorumRequired}`})`,
      fillPct: notarizePct,
      thresholdPct: quorumPct,
      thresholdLabel: `N3f1 (${ctx.quorumRequired}/${COMMITTEE_SIZE})`,
      tone: notarizationFormed
        ? 'positive'
        : ctx.detectedFault !== 'NONE'
          ? 'danger'
          : 'neutral',
    };

    const bottomMeter: ProtocolMeter = {
      label: isNullifyPath
        ? `Hop 3 · Nullify(v) Votes (>= ${ctx.quorumRequired}/${COMMITTEE_SIZE})`
        : `Hop 3 · Finalize(c, v) Votes (>= ${ctx.quorumRequired}/${COMMITTEE_SIZE})`,
      valueText: isNullifyPath
        ? `${bottomVotes}/${COMMITTEE_SIZE} (${nullificationFormed ? 'Nullification cert' : `need ${ctx.quorumRequired}`})`
        : `${bottomVotes}/${COMMITTEE_SIZE} (${finalizationFormed ? 'Finalization cert' : `need ${ctx.quorumRequired}`})`,
      fillPct: bottomPct,
      thresholdPct: quorumPct,
      thresholdLabel: `2f+1 (${ctx.quorumRequired}/${COMMITTEE_SIZE})`,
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
      id: `tempo-tier2-v${ctx.view}`,
      eyebrow: 'TIER 2 · NOTARIZATION, T14 CERTIFY & SAFETY INVARIANT',
      title: isNullifyPath
        ? `Nullification Path & Safety Guard (v#${ctx.view})`
        : `Notarize -> T14 certify(c) -> Finalize (v#${ctx.view})`,
      badge: finalizationFormed
        ? 'FINALIZED'
        : nullificationFormed
          ? 'NULLIFIED'
          : notarizationFormed
            ? 'CERTIFIED'
            : 'VOTING',
      badgeTone: finalizationFormed
        ? 'positive'
        : ctx.detectedFault !== 'NONE'
          ? 'danger'
          : nullificationFormed
            ? 'warning'
            : 'accent',
      explainer:
        'Once Notarize reaches N3f1 quorum (3/4), validators run T14 VerificationMode::Deferred certify(c) and advance to view v+1. canCastFinalize permits Finalize(c, v) strictly when notarized && certifiedOk && !alreadyNullified && !sawEquivocation.',
      rows: [
        {
          label: 'Notarization Cert',
          value: notarizationFormed ? `Sealed (${currentNotarizeVotes}/${COMMITTEE_SIZE})` : 'Pending / Absent',
          tone: notarizationFormed ? 'positive' : 'neutral',
        },
        {
          label: 'T14 Deferred certify(c)',
          value: ctx.profile.certifiedOk && notarizationFormed ? 'Verified on certification' : 'Skipped / Blocked',
          tone: ctx.profile.certifiedOk && notarizationFormed ? 'positive' : 'warning',
        },
        {
          label: 'canCastFinalize(...)',
          value: ctx.finalizePermitted ? 'TRUE (honest Finalize allowed)' : 'FALSE (blocked by Nullify or Fault)',
          tone: ctx.finalizePermitted ? 'positive' : 'danger',
        },
        {
          label: 'Simplex Timers',
          value: `leader=${LEADER_TIMEOUT_MS}ms · cert=${CERTIFICATION_TIMEOUT_MS}ms · retry=${TIMEOUT_RETRY_MS}ms · skip=${SKIP_TIMEOUT_MS}ms`,
        },
      ],
      meter: {
        label: isNullifyPath ? 'Nullification Progress' : 'Finalization Progress',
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
          text: 'T14 CERT OK',
          tone: 'positive' as FrameTone,
        }
      : undefined;

    const bottomBadge = bottomReached
      ? {
          text: isNullifyPath ? 'NULLIFY CERT' : 'FINAL CERT',
          tone: (isNullifyPath ? 'warning' : 'positive') as FrameTone,
        }
      : undefined;

    return {
      title: '2 · Notarize / Finalize & Nullify Quorum',
      timing: `${Math.round(ctx.profile.realDurationMs * 0.25)}–${Math.round(ctx.profile.realDurationMs * 0.75)}ms`,
      subtitle: isNullifyPath
        ? ctx.mode === 'late-notarize-race'
          ? 'Nullify(v) cast -> canCastFinalize = false'
          : `N3f1 ${ctx.quorumRequired}/${COMMITTEE_SIZE} Nullification advances view`
        : `N3f1 ${ctx.quorumRequired}/${COMMITTEE_SIZE} Notarization -> T14 certify(c) -> Finalize`,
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
        label: 'Simplex Safety Invariant (!Nullify && !Equivocation)',
        valueText: ctx.finalizePermitted
          ? 'PASS · Finalize(c, v) safe'
          : ctx.detectedFault !== 'NONE'
            ? `BLOCKED · ${ctx.detectedFault}`
            : 'GUARDED · Nullify(v) already cast',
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
        label: '3-Hop Finality & Recursive Ancestor Commit',
        valueText:
          ctx.willFinalize && commitStageActive
            ? ctx.unfinalizedAncestorViews.length > 0
              ? `Finalized v#${ctx.view} + ancestor v#${ctx.unfinalizedAncestorViews.join(', #')}`
              : `Single-slot Finalization in ${ctx.profile.realDurationMs}ms`
            : ctx.mode === 'late-notarize-race'
              ? 'Notarized only · awaits v+1 recursive finality'
              : `Nullification skip -> view #${ctx.view + 1}`,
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
        ? 'FAULT BLOCKED'
        : ctx.mode === 'offline-nullify'
          ? nullificationFormed
            ? 'NULLIFIED'
            : 'TIMING OUT'
          : ctx.mode === 'late-notarize-race'
            ? nullificationFormed
              ? 'SAFETY GUARD'
              : 'RACING'
            : finalizationFormed && commitStageActive
              ? ctx.profile.isDkgBoundaryDemo
                ? 'DKG FINALIZED'
                : 'FINALIZED'
              : notarizationFormed
                ? 'NOTARIZED'
                : 'PROPOSING';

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
      id: `tempo-tier3-v${ctx.view}`,
      eyebrow: 'TIER 3 · 3-HOP FINALITY & VIEW GRAPH',
      title: `Simplex View DAG & Safety Proof (v#${ctx.view})`,
      badge: sealLabel,
      badgeTone: sealTone,
      explainer:
        ctx.mode === 'late-notarize-race'
          ? `Even though late Notarization(v#${ctx.view}) formed, validators had already cast Nullify(v#${ctx.view}). Refusing Finalize(c, v) prevents conflicting certificates; the next view's Finalization recursively finalizes v#${ctx.view}.`
          : ctx.detectedFault !== 'NONE'
            ? `detectSimplexFault caught ${ctx.detectedFault}. The conflicting proposal branch is orphaned and the offending peer is blocked for ${BYZANTINE_PEER_BLOCK_HOURS} hours while 3/4 honest peers Nullify.`
            : `Reaching >= 2f+1 Finalize votes seals single-slot Finalization in ${ctx.profile.realDurationMs}ms and recursively finalizes any notarized-but-unfinalized ancestors.`,
      rows: [
        { label: 'Active View', value: `v#${ctx.view} (retention ${VIEW_RETENTION})` },
        {
          label: 'Startup Timer Invariants',
          value: ctx.timeoutsValid
            ? `PASS (0 < ${LEADER_TIMEOUT_MS} < ${CERTIFICATION_TIMEOUT_MS} < ${SKIP_TIMEOUT_MS})`
            : 'INVALID',
          tone: ctx.timeoutsValid ? 'positive' : 'danger',
        },
        {
          label: 'Recursive Ancestors',
          value:
            ctx.unfinalizedAncestorViews.length > 0
              ? `v#${ctx.unfinalizedAncestorViews.join(', #')} -> finalized`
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
      title: '3 · Simplex View DAG & 3-Hop Finality',
      timing: `${Math.round(ctx.profile.realDurationMs * 0.75)}–${ctx.profile.realDurationMs}ms`,
      subtitle: ctx.willFinalize
        ? 'Notarization -> Finalization + recursive ancestor finality'
        : ctx.detectedFault !== 'NONE'
          ? `${ctx.detectedFault} proof -> ${BYZANTINE_PEER_BLOCK_HOURS}h peer ban`
          : 'Nullification advances view safely without safety violation',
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
      graphTitle: 'Simplex View-by-View Graph',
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
            ? `View #${rec.view} was previously notarized-only after a Nullify race and is now recursively finalized by View #${ctx.view}'s Finalization certificate.`
            : isSkippedOrFault
              ? `View #${rec.view} produced no canonical block; 3/4 Nullify sealed a Nullification cert advancing to view #${rec.view + 1}.`
              : effectiveStatus === 'FINALIZED'
                ? `View #${rec.view} completed 3-hop Finalization and permanently committed Block #${rec.blockHeight}.`
                : `View #${rec.view} achieved 3/4 Notarization (T14 certified) and awaits a descendant Finalization certificate for recursive finality.`,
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
          explainer: `Leader equivocated by signing two conflicting Notarize proposals in view #${ctx.view}. ConflictingNotarize proof isolates this branch and blocks the peer for ${BYZANTINE_PEER_BLOCK_HOURS} hours.`,
          rows: [
            { label: 'Fault Proof', value: ctx.detectedFault, tone: 'danger' },
            { label: 'Peer Penalty', value: `${BYZANTINE_PEER_BLOCK_HOURS}h blocklist` },
            { label: 'Safety Action', value: 'canCastFinalize = false -> Honest Nullify' },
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
          { label: 'View', value: `v#${ctx.view}` },
          { label: 'Block Height', value: `#${ctx.blockHeight}` },
          { label: 'VRF Seed', value: ctx.vrfSeedHex },
          {
            label: 'canCastFinalize',
            value: ctx.finalizePermitted ? 'true' : 'false',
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
              ? `View #${rec.view} ended in Nullification without extending block height.`
              : `View #${rec.view} produced Block #${rec.blockHeight} with ${rec.paymentTxCount.toLocaleString()} TIP-20 stablecoin payments (${formatGasMillions(rec.paymentLaneGasReserved)} payment lane gas).`,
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
            'During EpochPhase::Early, dealers embed Feldman-Desmedt BLS12-381 DKG transcripts in block extra_data. At the 21,600-block (~3.3h) boundary, the chain commits OnchainDkgOutcome deterministically.',
          rows: [
            { label: 'Epoch Length', value: `${TEMPO_EPOCH_LENGTH.toLocaleString()} blocks (~3.3h)` },
            { label: 'Current Position', value: `${ctx.blockInEpoch.toLocaleString()} / ${TEMPO_EPOCH_LENGTH.toLocaleString()}` },
            { label: 'DKG Phase', value: ctx.dkgPhase },
            { label: 'Consensus Namespace', value: `b"${TEMPO_CONSENSUS_NAMESPACE}"` },
          ],
          references: [TEMPO_REFS.onchainDkg, TEMPO_REFS.tempoMainnetSpec],
        },
      },
      {
        id: `tempo-footer-vrf-v${ctx.view}`,
        label: 'BLS12-381 VRF',
        badge: ctx.vrfSeedHex.slice(0, 6),
        tone: 'accent',
        pips: [true, notarizationFormed || nullificationFormed, finalizationFormed],
        meta: `MinSig · ${getValidator(ctx.leaderIndex).name}`,
        inspect: {
          id: `inspect-tempo-footer-vrf-v${ctx.view}`,
          eyebrow: 'THRESHOLD VRF LEADER ELECTION',
          title: `elector::Random<Sha256> · v#${ctx.view}`,
          badge: 'MinSig',
          badgeTone: 'accent',
          explainer:
            'Each view leader is elected by elector::Random<Sha256> seeded from the prior view certificate threshold BLS12-381 VRF signature (MinSig variant).',
          rows: [
            { label: 'Prior View VRF Seed', value: ctx.vrfSeedHex },
            { label: 'Elected Leader', value: getValidator(ctx.leaderIndex).name },
            { label: 'Scheme', value: 'bls12381_threshold::vrf::Scheme (MinSig)' },
            { label: 'Commonware Version', value: `commonware-consensus ${COMMONWARE_CONSENSUS_VERSION}` },
          ],
          references: [TEMPO_REFS.vrfElector, TEMPO_REFS.blsThresholdVrf],
        },
      },
      {
        id: `tempo-footer-tip20-v${ctx.view}`,
        label: 'TIP-20 Lanes',
        badge: `${ctx.gasAllocation.paymentLanePct}% RSV`,
        tone: 'positive',
        pips: [true, true, ctx.gasAllocation.generalCapReached],
        meta: `30M gen cap · ${FEE_TOKEN_SYMBOL}`,
        inspect: {
          id: `inspect-tempo-footer-tip20-v${ctx.view}`,
          eyebrow: 'STABLECOIN PAYMENT LANES',
          title: `TIP-20 Gas Partition (${FEE_TOKEN_SYMBOL})`,
          badge: ctx.gasAllocation.generalCapReached ? 'CAP ACTIVE' : 'OPEN',
          badgeTone: ctx.gasAllocation.generalCapReached ? 'warning' : 'positive',
          explainer: `TEMPO_T1_GENERAL_GAS_LIMIT (${TEMPO_T1_GENERAL_GAS_LIMIT.toLocaleString()}) caps general EVM gas so stablecoin payments priced in ${FEE_TOKEN_SYMBOL} attodollars always keep dedicated lane capacity. Subblocks (0x5b) were disabled in T4.`,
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
        label: 'Simplex Timers',
        badge: `${VIEW_RETENTION} VIEWS`,
        tone: ctx.leaderSkipped ? 'warning' : 'neutral',
        pips: [true, ctx.timeoutsValid, !ctx.leaderSkipped],
        meta: `1.2s / 2.0s / 11.2s`,
        inspect: {
          id: `inspect-tempo-footer-timers-v${ctx.view}`,
          eyebrow: 'SIMPLEX TIMEOUT & RETENTION POLICY',
          title: 'Presto Mainnet Timeout Bounds',
          badge: ctx.timeoutsValid ? 'INVARIANTS OK' : 'INVALID',
          badgeTone: ctx.timeoutsValid ? 'positive' : 'danger',
          explainer:
            'Startup enforces 0 < leader_timeout (1200ms) < certification_timeout (2000ms) < skip.timeout (11,200ms) and 0 < timeout_retry (10,000ms) < skip.timeout, retaining 256 views in memory.',
          rows: [
            { label: 'leader_timeout', value: `${LEADER_TIMEOUT_MS}ms (--consensus.wait-for-proposal)` },
            { label: 'certification_timeout', value: `${CERTIFICATION_TIMEOUT_MS}ms (--consensus.wait-for-notarizations)` },
            { label: 'timeout_retry', value: `${TIMEOUT_RETRY_MS}ms (--consensus.wait-to-rebroadcast-nullify)` },
            { label: 'skip.timeout', value: `${SKIP_TIMEOUT_MS}ms (--consensus.inactive-time-before-leader-skip)` },
            { label: 'view_retention', value: `${VIEW_RETENTION} views · ${TEMPO_MAX_PEERS} max peers` },
          ],
          references: [TEMPO_REFS.tempoConsensusConfig, TEMPO_REFS.tempoMainnetSpec],
        },
      },
    ];

    return {
      title: `4 · Chain Ribbon, DKG Epoch (${TEMPO_EPOCH_LENGTH.toLocaleString()}) & VRF`,
      subtitle: `Presto Chain ${TEMPO_MAINNET_CHAIN_ID} · BLS12-381 VRF ${ctx.vrfSeedHex} · ${formatGasMillions(ctx.gasAllocation.paymentLaneGasReserved)} TIP-20 lane reserved`,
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
