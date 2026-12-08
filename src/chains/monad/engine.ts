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
  DELTA_MS,
  EPOCH_LENGTH,
  EPOCH_START_DELAY,
  EXECUTION_DELAY,
  LOCAL_PROCESSING_MS,
  MAX_VALIDATOR_SET_SIZE,
  MONAD_ACCENT,
  MONAD_CHAIN_ID,
  MONAD_FORK_NAME,
  MONAD_GUIDE,
  MONAD_MAINNET_CHAIN_ID,
  MONAD_REFS,
  MONAD_SPEC,
  MONAD_VALIDATORS,
  PROPOSAL_BYTE_LIMIT,
  PROPOSAL_GAS_LIMIT,
  PROPOSAL_TX_LIMIT,
  QUARTER_DURATION_MS,
  RAPTORCAST_HOPS,
  RAPTORCAST_REDUNDANCY,
  ROUND_TIMEOUT_MS,
  TOTAL_VALIDATOR_STAKE,
  VISUAL_DURATION_MS,
  VOTE_PACE_MS,
} from './constants.ts';
import {
  compareHighExtend,
  computeRoundTimeoutMs,
  getCommittableRound,
  getExecutedSeqNum,
  hasHonestVote,
  hasSuperMajorityVotes,
  honestVoteThreshold,
  resolveRecoveryAction,
  selectWeightedLeaderIndex,
  shouldSkipVotePace,
  superMajorityThreshold,
  type HighExtend,
  type RecoveryAction,
} from './rules.ts';
import {
  isMonadScenarioId,
  MONAD_MODE_PROFILES,
  MONAD_SCENARIOS,
  resolveModeForRound,
  type MonadModeProfile,
  type MonadRoundMode,
  type MonadScenarioId,
} from './scenarios.ts';

export type MonadHistoryStatus =
  | 'FINALIZED'
  | 'VOTED'
  | 'TIMEOUT_TC'
  | 'REPROPOSED'
  | 'NEC_FRESH'
  | 'PAUSED';

export interface MonadRoundRecord {
  readonly round: number;
  readonly seqNum: number;
  readonly leaderIndex: number;
  readonly mode: MonadRoundMode;
  readonly status: MonadHistoryStatus;
  readonly qcFormed: boolean;
  readonly tcFormed: boolean;
  readonly necFormed: boolean;
  readonly blockRound: number;
  readonly parentQcRound: number;
  readonly committableRound: number | null;
  readonly executedSeqNum: number;
  readonly txCount: number;
}

interface MonadRoundContext {
  readonly round: number;
  readonly seqNum: number;
  readonly epoch: number;
  readonly leaderIndex: number;
  readonly mode: MonadRoundMode;
  readonly profile: MonadModeProfile;
  readonly parentQcRound: number;
  readonly blockRound: number;
  readonly skipVotePace: boolean;
  readonly recoveryAction: RecoveryAction;
  readonly committableAtEnd: number | null;
  readonly executedSeqNum: number;
}

const DEFAULT_SEED = 143;
const INITIAL_ROUND = 104;
const INITIAL_SEQ_NUM = 98;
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

function buildPhases(profile: MonadModeProfile): readonly ProtocolPhase[] {
  const d = profile.realDurationMs;
  const q1End = Math.round(d * 0.25);
  const q2End = Math.round(d * 0.5);
  const q3End = Math.round(d * 0.75);

  if (profile.mode === 'timeout-tc') {
    return [
      {
        id: 'MONAD_Q1_STALL',
        stepLabel: '1 · Stall',
        shortLabel: 'Stall',
        startMs: 0,
        endMs: QUARTER_DURATION_MS,
        realTimeRange: `0–${q1End}ms`,
        plainEnglish:
          'WeightedRoundRobin leader fails to broadcast a RaptorCast proposal before local timers advance.',
      },
      {
        id: 'MONAD_Q2_AMPLIFY',
        stepLabel: '2 · >1/3 Timeout',
        shortLabel: 'Amplify',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          'Remote timeouts cross > 1/3 honest stake (34/100), triggering PhaseHonest::Zero -> One amplification.',
      },
      {
        id: 'MONAD_Q3_TC',
        stepLabel: '3 · >2/3 TC',
        shortLabel: 'TC Seal',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'Crossing > 2/3 stake (67/100) seals a Timeout Certificate carrying the highest HighExtend.',
      },
      {
        id: 'MONAD_Q4_ADVANCE',
        stepLabel: '4 · Pacemaker',
        shortLabel: 'Advance',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${d}ms`,
        plainEnglish:
          'Pacemaker advances to r+1 with TC.high_extend while prior executed state roots remain safe.',
      },
    ];
  }

  if (profile.mode === 'nec-recovery') {
    return [
      {
        id: 'MONAD_Q1_RECOVERY',
        stepLabel: '1 · Recovery',
        shortLabel: 'Recover',
        startMs: 0,
        endMs: QUARTER_DURATION_MS,
        realTimeRange: `0–${q1End}ms`,
        plainEnglish:
          'Next leader lacks coherent Tip(B) from TC.high_extend and broadcasts RoundRecoveryMessage.',
      },
      {
        id: 'MONAD_Q2_NO_ENDORSE',
        stepLabel: '2 · NoEndorse',
        shortLabel: 'Lock NE',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          'Validators lock Safety::no_endorse for the missing Tip and reply with NoEndorsementMessages.',
      },
      {
        id: 'MONAD_Q3_NEC',
        stepLabel: '3 · >2/3 NEC',
        shortLabel: 'NEC Seal',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'Crossing > 2/3 stake forms a NoEndorsementCertificate (NEC), authorizing a fresh proposal on TC.high_extend.qc().',
      },
      {
        id: 'MONAD_Q4_FRESH',
        stepLabel: '4 · Fresh QC',
        shortLabel: 'Fresh B',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${d}ms`,
        plainEnglish:
          'Leader proposes a fresh block backed by NEC; 2-chain commit resumes once the next consecutive QC lands.',
      },
    ];
  }

  if (profile.mode === 'tail-fork-repropose') {
    return [
      {
        id: 'MONAD_Q1_REPROPOSE',
        stepLabel: '1 · Re-Propose',
        shortLabel: 'Re-Prop',
        startMs: 0,
        endMs: QUARTER_DURATION_MS,
        realTimeRange: `0–${q1End}ms`,
        plainEnglish:
          'Leader holds coherent Tip(B) from TC.high_extend and re-proposes B with last_round_tc.',
      },
      {
        id: 'MONAD_Q2_FASTVOTE',
        stepLabel: '2 · Fast Vote',
        shortLabel: 'Fast Vote',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          'Because parent_block_round + 1 != proposal_round, validators skip vote_pace and vote immediately.',
      },
      {
        id: 'MONAD_Q3_QC',
        stepLabel: '3 · >2/3 QC',
        shortLabel: 'QC Seal',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'Supermajority (> 2/3 stake) certifies the re-proposed Tip, defeating any tail-fork attempt.',
      },
      {
        id: 'MONAD_Q4_SYNC',
        stepLabel: '4 · Chain Safe',
        shortLabel: 'Guarded',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${d}ms`,
        plainEnglish:
          'Re-proposed Tip becomes the new high QC; next consecutive round commits it under the 2-chain rule.',
      },
    ];
  }

  if (profile.mode === 'non-consecutive-pause') {
    return [
      {
        id: 'MONAD_Q1_PROPOSE',
        stepLabel: '1 · RaptorCast',
        shortLabel: 'Propose',
        startMs: 0,
        endMs: QUARTER_DURATION_MS,
        realTimeRange: `0–${q1End}ms`,
        plainEnglish:
          'Leader proposes B(r) extending parent_qc(r-2) after an earlier skipped round via 2.5x RaptorCast.',
      },
      {
        id: 'MONAD_Q2_VOTE',
        stepLabel: '2 · Vote >1/3',
        shortLabel: 'Votes',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          'Validators validate parent_qc(r-2) and send stake-weighted votes toward the next leader.',
      },
      {
        id: 'MONAD_Q3_QC',
        stepLabel: '3 · >2/3 QC',
        shortLabel: 'QC Seal',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'Supermajority (> 2/3) seals QC(r) cleanly so block production never halts.',
      },
      {
        id: 'MONAD_Q4_PAUSE',
        stepLabel: '4 · Pause Check',
        shortLabel: 'Paused',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${d}ms`,
        plainEnglish:
          'get_committable_id sees qc.round != parent_qc.round + 1 and pauses finality until QC(r+1) forms.',
      },
    ];
  }

  return [
    {
      id: 'MONAD_Q1_PROPOSE',
      stepLabel: '1 · RaptorCast',
      shortLabel: 'Propose',
      startMs: 0,
      endMs: QUARTER_DURATION_MS,
      realTimeRange: `0–${q1End}ms`,
      plainEnglish:
        'Leader erasure-codes B(r) at 2.5x Raptor10 redundancy and relays 2-hop stake-partitioned chunks.',
    },
    {
      id: 'MONAD_Q2_VOTE',
      stepLabel: '2 · Vote Pace',
      shortLabel: 'Vote',
      startMs: QUARTER_DURATION_MS,
      endMs: QUARTER_DURATION_MS * 2,
      realTimeRange: `${q1End}–${q2End}ms`,
      plainEnglish:
        'Validators verify parent QC(r-1), pace votes at 300ms, and stream signatures past > 1/3 stake.',
    },
    {
      id: 'MONAD_Q3_QC',
      stepLabel: '3 · >2/3 QC',
      shortLabel: 'QC Seal',
      startMs: QUARTER_DURATION_MS * 2,
      endMs: QUARTER_DURATION_MS * 3,
      realTimeRange: `${q2End}–${q3End}ms`,
      plainEnglish:
        'Crossing > 2/3 stake (67/100) seals QC(r) with consecutive parent QC(r-1).',
    },
    {
      id: 'MONAD_Q4_COMMIT',
      stepLabel: '4 · 2-Chain',
      shortLabel: 'Finalize',
      startMs: QUARTER_DURATION_MS * 3,
      endMs: VISUAL_DURATION_MS,
      realTimeRange: `${q3End}–${d}ms`,
      plainEnglish:
        'Consecutive QCs finalize B(r-1) in ~600ms while delayed_execution_results settles seq_num - 3.',
    },
  ];
}

function createInitialHistory(
  scenarioId: MonadScenarioId,
  seed: number,
): MonadRoundRecord[] {
  const baseRound = INITIAL_ROUND;
  const baseSeq = INITIAL_SEQ_NUM;

  const r1 = baseRound - 3;
  const r2 = baseRound - 2;
  const r3 = baseRound - 1;

  if (scenarioId === 'tail-fork-repropose') {
    return [
      {
        round: r1,
        seqNum: baseSeq - 2,
        leaderIndex: selectWeightedLeaderIndex(r1, seed),
        mode: 'happy-2chain',
        status: 'FINALIZED',
        qcFormed: true,
        tcFormed: false,
        necFormed: false,
        blockRound: r1,
        parentQcRound: r1 - 1,
        committableRound: r1 - 1,
        executedSeqNum: getExecutedSeqNum(baseSeq - 2),
        txCount: 3_340,
      },
      {
        round: r2,
        seqNum: baseSeq - 1,
        leaderIndex: selectWeightedLeaderIndex(r2, seed),
        mode: 'happy-2chain',
        status: 'VOTED',
        qcFormed: true,
        tcFormed: false,
        necFormed: false,
        blockRound: r2,
        parentQcRound: r1,
        committableRound: r1,
        executedSeqNum: getExecutedSeqNum(baseSeq - 1),
        txCount: 3_180,
      },
      {
        round: r3,
        seqNum: baseSeq - 1,
        leaderIndex: selectWeightedLeaderIndex(r3, seed),
        mode: 'timeout-tc',
        status: 'TIMEOUT_TC',
        qcFormed: false,
        tcFormed: true,
        necFormed: false,
        blockRound: r3,
        parentQcRound: r2,
        committableRound: null,
        executedSeqNum: getExecutedSeqNum(baseSeq - 1),
        txCount: 0,
      },
    ];
  }

  if (scenarioId === 'nec-recovery') {
    return [
      {
        round: r1,
        seqNum: baseSeq - 2,
        leaderIndex: selectWeightedLeaderIndex(r1, seed),
        mode: 'happy-2chain',
        status: 'FINALIZED',
        qcFormed: true,
        tcFormed: false,
        necFormed: false,
        blockRound: r1,
        parentQcRound: r1 - 1,
        committableRound: r1 - 1,
        executedSeqNum: getExecutedSeqNum(baseSeq - 2),
        txCount: 3_210,
      },
      {
        round: r2,
        seqNum: baseSeq - 1,
        leaderIndex: selectWeightedLeaderIndex(r2, seed),
        mode: 'happy-2chain',
        status: 'FINALIZED',
        qcFormed: true,
        tcFormed: false,
        necFormed: false,
        blockRound: r2,
        parentQcRound: r1,
        committableRound: r1,
        executedSeqNum: getExecutedSeqNum(baseSeq - 1),
        txCount: 3_090,
      },
      {
        round: r3,
        seqNum: baseSeq - 1,
        leaderIndex: selectWeightedLeaderIndex(r3, seed),
        mode: 'timeout-tc',
        status: 'TIMEOUT_TC',
        qcFormed: false,
        tcFormed: true,
        necFormed: false,
        blockRound: r3,
        parentQcRound: r2,
        committableRound: null,
        executedSeqNum: getExecutedSeqNum(baseSeq - 1),
        txCount: 0,
      },
    ];
  }

  if (scenarioId === 'non-consecutive-pause') {
    return [
      {
        round: r1,
        seqNum: baseSeq - 2,
        leaderIndex: selectWeightedLeaderIndex(r1, seed),
        mode: 'happy-2chain',
        status: 'FINALIZED',
        qcFormed: true,
        tcFormed: false,
        necFormed: false,
        blockRound: r1,
        parentQcRound: r1 - 1,
        committableRound: r1 - 1,
        executedSeqNum: getExecutedSeqNum(baseSeq - 2),
        txCount: 3_400,
      },
      {
        round: r2,
        seqNum: baseSeq - 1,
        leaderIndex: selectWeightedLeaderIndex(r2, seed),
        mode: 'happy-2chain',
        status: 'VOTED',
        qcFormed: true,
        tcFormed: false,
        necFormed: false,
        blockRound: r2,
        parentQcRound: r1,
        committableRound: r1,
        executedSeqNum: getExecutedSeqNum(baseSeq - 1),
        txCount: 3_290,
      },
      {
        round: r3,
        seqNum: baseSeq - 1,
        leaderIndex: selectWeightedLeaderIndex(r3, seed),
        mode: 'timeout-tc',
        status: 'TIMEOUT_TC',
        qcFormed: false,
        tcFormed: true,
        necFormed: false,
        blockRound: r3,
        parentQcRound: r2,
        committableRound: null,
        executedSeqNum: getExecutedSeqNum(baseSeq - 1),
        txCount: 0,
      },
    ];
  }

  return [
    {
      round: r1,
      seqNum: baseSeq - 3,
      leaderIndex: selectWeightedLeaderIndex(r1, seed),
      mode: 'happy-2chain',
      status: 'FINALIZED',
      qcFormed: true,
      tcFormed: false,
      necFormed: false,
      blockRound: r1,
      parentQcRound: r1 - 1,
      committableRound: r1 - 1,
      executedSeqNum: getExecutedSeqNum(baseSeq - 3),
      txCount: 3_310,
    },
    {
      round: r2,
      seqNum: baseSeq - 2,
      leaderIndex: selectWeightedLeaderIndex(r2, seed),
      mode: 'happy-2chain',
      status: 'FINALIZED',
      qcFormed: true,
      tcFormed: false,
      necFormed: false,
      blockRound: r2,
      parentQcRound: r1,
      committableRound: r1,
      executedSeqNum: getExecutedSeqNum(baseSeq - 2),
      txCount: 3_460,
    },
    {
      round: r3,
      seqNum: baseSeq - 1,
      leaderIndex: selectWeightedLeaderIndex(r3, seed),
      mode: 'happy-2chain',
      status: 'VOTED',
      qcFormed: true,
      tcFormed: false,
      necFormed: false,
      blockRound: r3,
      parentQcRound: r2,
      committableRound: r2,
      executedSeqNum: getExecutedSeqNum(baseSeq - 1),
      txCount: 3_520,
    },
  ];
}

function statusBadgeForRecord(status: MonadHistoryStatus): {
  readonly badge: string;
  readonly tone: FrameTone;
} {
  switch (status) {
    case 'FINALIZED':
      return { badge: 'FINAL', tone: 'positive' };
    case 'VOTED':
      return { badge: 'VOTED', tone: 'accent' };
    case 'TIMEOUT_TC':
      return { badge: 'TC', tone: 'warning' };
    case 'REPROPOSED':
      return { badge: 'REPROP', tone: 'accent' };
    case 'NEC_FRESH':
      return { badge: 'NEC', tone: 'danger' };
    case 'PAUSED':
      return { badge: 'PAUSE', tone: 'warning' };
  }
}

export class MonadSimulation implements ProtocolEngine {
  readonly chainId = MONAD_CHAIN_ID;
  readonly scenarios: readonly ProtocolScenario[] = MONAD_SCENARIOS;

  private scenarioId: MonadScenarioId;
  private readonly seed: number;
  private round: number;
  private seqNum: number;
  private cycleIndex: number;
  private visualTimeMs: number;
  private emittedMask: number;
  private history: MonadRoundRecord[];
  private lastQcRound: number;

  constructor(
    initialScenario: MonadScenarioId = 'live-loop',
    seed: number = DEFAULT_SEED,
  ) {
    this.scenarioId = initialScenario;
    this.seed = seed;
    this.round = INITIAL_ROUND;
    this.seqNum = INITIAL_SEQ_NUM;
    this.cycleIndex = 0;
    this.visualTimeMs = 0;
    this.emittedMask = 0;
    this.history = createInitialHistory(initialScenario, seed);
    this.lastQcRound = this.findLastQcRecord(INITIAL_ROUND - 1)?.round ?? INITIAL_ROUND - 2;
  }

  getScenarioId(): MonadScenarioId {
    return this.scenarioId;
  }

  getRound(): number {
    return this.round;
  }

  getSeqNum(): number {
    return this.seqNum;
  }

  setScenario(scenarioId: string): ProtocolFrame {
    const resolved: MonadScenarioId = isMonadScenarioId(scenarioId)
      ? scenarioId
      : 'live-loop';
    this.scenarioId = resolved;
    this.round = INITIAL_ROUND;
    this.seqNum = INITIAL_SEQ_NUM;
    this.cycleIndex = 0;
    this.visualTimeMs = 0;
    this.emittedMask = 0;
    this.history = createInitialHistory(resolved, this.seed);
    this.lastQcRound = this.findLastQcRecord(INITIAL_ROUND - 1)?.round ?? INITIAL_ROUND - 2;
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
      const spaceInRound = VISUAL_DURATION_MS - this.visualTimeMs;
      if (remaining < spaceInRound) {
        this.visualTimeMs += remaining;
        this.collectMilestoneEvents(this.visualTimeMs, events);
        remaining = 0;
      } else {
        this.visualTimeMs = VISUAL_DURATION_MS;
        this.collectMilestoneEvents(this.visualTimeMs, events);
        this.commitCurrentRoundToHistory();
        remaining -= spaceInRound;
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
    this.commitCurrentRoundToHistory();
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

    const ctx = this.buildRoundContext();
    const phases = buildPhases(ctx.profile);
    const activePhaseIndex = clamp(
      Math.floor(visualMs / QUARTER_DURATION_MS),
      0,
      phases.length - 1,
    );

    const realMs = (visualMs / VISUAL_DURATION_MS) * ctx.profile.realDurationMs;
    const realTimeDisplay = `${formatMs(realMs)} / ${formatMs(ctx.profile.realDurationMs)}`;
    const honestThreshold = honestVoteThreshold(TOTAL_VALIDATOR_STAKE);
    const quorumThreshold = superMajorityThreshold(TOTAL_VALIDATOR_STAKE);

    const honestProgress = progressBetween(visualMs, 1800, 3800);
    const quorumProgress = progressBetween(visualMs, 3600, 5800);
    const currentHonestStake = Math.round(
      ctx.profile.targetHonestStake * honestProgress,
    );
    const currentQuorumStake = Math.round(
      ctx.profile.targetQuorumStake * quorumProgress,
    );

    const honestReached = hasHonestVote(currentHonestStake, TOTAL_VALIDATOR_STAKE);
    const quorumReached = hasSuperMajorityVotes(
      currentQuorumStake,
      TOTAL_VALIDATOR_STAKE,
    );
    const commitStageActive = visualMs >= QUARTER_DURATION_MS * 3;

    const producers = this.buildProducers(ctx, visualMs, quorumReached);
    const voters = this.buildVoters(
      ctx,
      visualMs,
      honestReached,
      quorumReached,
      currentHonestStake,
      currentQuorumStake,
      honestThreshold,
      quorumThreshold,
    );
    const flyingPackets = this.buildFlyingPackets(ctx, visualMs);
    const tier1 = this.buildTier1(ctx, visualMs, activePhaseIndex);
    const tier2 = this.buildTier2(
      ctx,
      visualMs,
      activePhaseIndex,
      currentHonestStake,
      currentQuorumStake,
      honestReached,
      quorumReached,
      honestThreshold,
      quorumThreshold,
    );
    const tier3 = this.buildTier3(
      ctx,
      visualMs,
      activePhaseIndex,
      quorumReached,
      commitStageActive,
    );
    const tier4 = this.buildTier4(
      ctx,
      activePhaseIndex,
      quorumReached,
      commitStageActive,
    );

    const epochPosition = ctx.round % EPOCH_LENGTH;
    const epochLabel = `Epoch ${ctx.epoch} · ${epochPosition}/${EPOCH_LENGTH} · Chain ${MONAD_MAINNET_CHAIN_ID}`;

    return {
      chainId: MONAD_CHAIN_ID,
      chainName: 'Monad',
      shortName: 'MONAD',
      forkName: MONAD_FORK_NAME,
      mascotSpecies: 'hedgehog',
      accent: MONAD_ACCENT,
      roundLabel: `Round #${ctx.round} · Seq ${ctx.seqNum}`,
      epochLabel,
      visualTimeMs: visualMs,
      visualDurationMs: VISUAL_DURATION_MS,
      realTimeDisplay,
      realCadenceTag: ctx.profile.cadenceTag,
      phases,
      activePhaseIndex,
      scenarioId: this.scenarioId,
      scenarioNote: ctx.profile.note,
      meadowTitle: 'Molandak Validator Set · WeightedRoundRobin',
      meadowSubtitle: `4 active stake tiers (${MAX_VALIDATOR_SET_SIZE} max) · RaptorCast ${RAPTORCAST_REDUNDANCY}x`,
      producers,
      voters,
      keeperLabel: 'Molandak · MonadBFT',
      keeperDefaultCallout: ctx.profile.keeperCallout,
      flyingPackets,
      tier1,
      tier2,
      tier3,
      tier4,
      guide: MONAD_GUIDE,
      spec: MONAD_SPEC,
    };
  }

  private buildRoundContext(): MonadRoundContext {
    const mode = resolveModeForRound(this.scenarioId, this.cycleIndex);
    const profile = MONAD_MODE_PROFILES[mode];
    const leaderIndex = selectWeightedLeaderIndex(this.round, this.seed);
    const epoch = Math.floor(this.round / EPOCH_LENGTH) + 1;

    const maxParentRound =
      mode === 'non-consecutive-pause' ||
      mode === 'tail-fork-repropose' ||
      mode === 'nec-recovery'
        ? this.round - 2
        : this.round - 1;
    const matchedQc = this.findLastQcRecord(maxParentRound);
    const parentQcRound = matchedQc !== null ? matchedQc.round : this.lastQcRound;

    const blockRound =
      mode === 'tail-fork-repropose' ? Math.max(0, this.round - 1) : this.round;

    const skipVotePace = shouldSkipVotePace(parentQcRound, this.round);
    const recoveryAction: RecoveryAction =
      profile.tcHighExtendKind === null
        ? 'FRESH_NO_TIP'
        : resolveRecoveryAction(
            profile.tcHighExtendKind,
            profile.leaderHasCoherentTip,
            profile.necRequired,
          );

    const committableAtEnd =
      mode === 'timeout-tc' || mode === 'nec-recovery'
        ? null
        : getCommittableRound(this.round, parentQcRound);

    return {
      round: this.round,
      seqNum: this.seqNum,
      epoch,
      leaderIndex,
      mode,
      profile,
      parentQcRound,
      blockRound,
      skipVotePace,
      recoveryAction,
      committableAtEnd,
      executedSeqNum: getExecutedSeqNum(this.seqNum),
    };
  }

  private findLastQcRecord(maxRound: number = this.round - 1): MonadRoundRecord | null {
    for (let i = this.history.length - 1; i >= 0; i -= 1) {
      const item = this.history[i];
      if (item !== undefined && item.qcFormed && item.round <= maxRound) {
        return item;
      }
    }
    return null;
  }

  private computeMaskForTime(visualMs: number): number {
    let mask = 0;
    if (visualMs >= 400) mask |= 1;
    if (visualMs >= 3200) mask |= 2;
    if (visualMs >= 5200) mask |= 4;
    if (visualMs >= 6800) mask |= 8;
    return mask;
  }

  private collectMilestoneEvents(
    visualMs: number,
    out: ProtocolEvent[],
  ): void {
    const ctx = this.buildRoundContext();
    const leader = MONAD_VALIDATORS[ctx.leaderIndex] ?? MONAD_VALIDATORS[0]!;

    if (visualMs >= 400 && (this.emittedMask & 1) === 0) {
      this.emittedMask |= 1;
      if (ctx.mode === 'timeout-tc') {
        out.push({
          id: `monad-r${ctx.round}-stall`,
          kind: 'FAULT',
          callout: `${leader.name} stalled in round #${ctx.round}; Pacemaker timers running toward ${ROUND_TIMEOUT_MS}ms.`,
          tone: 'warning',
        });
      } else if (ctx.mode === 'tail-fork-repropose') {
        out.push({
          id: `monad-r${ctx.round}-repropose`,
          kind: 'PROPOSAL',
          callout: `${leader.name} re-proposed coherent Tip B(${ctx.blockRound}) with last_round_tc.`,
          tone: 'accent',
        });
      } else if (ctx.mode === 'nec-recovery') {
        out.push({
          id: `monad-r${ctx.round}-recovery`,
          kind: 'PROPOSAL',
          callout: `${leader.name} broadcast RoundRecoveryMessage for missing Tip in round #${ctx.round}.`,
          tone: 'danger',
        });
      } else {
        out.push({
          id: `monad-r${ctx.round}-proposal`,
          kind: 'PROPOSAL',
          callout: `${leader.name} broadcast B(${ctx.round}) via ${RAPTORCAST_REDUNDANCY}x RaptorCast (${ctx.profile.txCount.toLocaleString()} tx).`,
          tone: 'accent',
        });
      }
    }

    if (visualMs >= 3200 && (this.emittedMask & 2) === 0) {
      this.emittedMask |= 2;
      if (ctx.mode === 'timeout-tc') {
        out.push({
          id: `monad-r${ctx.round}-amplify`,
          kind: 'TIMEOUT',
          callout: `Remote timeouts crossed > 1/3 stake (34/100): Pacemaker amplified PhaseHonest::Zero -> One.`,
          tone: 'warning',
        });
      } else if (ctx.mode === 'nec-recovery') {
        out.push({
          id: `monad-r${ctx.round}-noendorse`,
          kind: 'QUORUM',
          callout: `Validators locked Safety::no_endorse and streamed NoEndorsementMessages.`,
          tone: 'warning',
        });
      } else {
        out.push({
          id: `monad-r${ctx.round}-honest`,
          kind: 'QUORUM',
          callout: `Honest stake (> 1/3) verified parent QC(${ctx.parentQcRound})${ctx.skipVotePace ? ' and skipped vote_pace' : ''}.`,
          tone: 'accent',
        });
      }
    }

    if (visualMs >= 5200 && (this.emittedMask & 4) === 0) {
      this.emittedMask |= 4;
      if (ctx.mode === 'timeout-tc') {
        out.push({
          id: `monad-r${ctx.round}-tc`,
          kind: 'TIMEOUT',
          callout: `> 2/3 stake sealed TC(${ctx.round}) at ${ROUND_TIMEOUT_MS}ms with highest HighExtend.`,
          tone: 'warning',
        });
      } else if (ctx.mode === 'nec-recovery') {
        out.push({
          id: `monad-r${ctx.round}-nec`,
          kind: 'QUORUM',
          callout: `> 2/3 stake sealed NoEndorsementCertificate (NEC), authorizing fresh B(${ctx.round}).`,
          tone: 'positive',
        });
      } else {
        out.push({
          id: `monad-r${ctx.round}-qc`,
          kind: 'QUORUM',
          callout: `> 2/3 stake (67+ of 100) sealed QC(${ctx.round}) for Seq #${ctx.seqNum}.`,
          tone: 'positive',
        });
      }
    }

    if (visualMs >= 6800 && (this.emittedMask & 8) === 0) {
      this.emittedMask |= 8;
      if (ctx.committableAtEnd !== null) {
        out.push({
          id: `monad-r${ctx.round}-final`,
          kind: 'FINALIZED',
          callout: `2-chain rule finalized B(${ctx.committableAtEnd}) in ~600ms; delayed execution settled Seq #${ctx.executedSeqNum}.`,
          tone: 'positive',
        });
      } else if (ctx.mode === 'non-consecutive-pause') {
        out.push({
          id: `monad-r${ctx.round}-pause`,
          kind: 'TIMEOUT',
          callout: `QC(${ctx.round}) parent is QC(${ctx.parentQcRound}) (non-consecutive): finality paused until QC(${ctx.round + 1}).`,
          tone: 'warning',
        });
      } else if (ctx.mode === 'tail-fork-repropose') {
        out.push({
          id: `monad-r${ctx.round}-guarded`,
          kind: 'QUORUM',
          callout: `Re-proposed Tip B(${ctx.blockRound}) certified by QC(${ctx.round}); tail-fork prevented.`,
          tone: 'positive',
        });
      }
    }
  }

  private commitCurrentRoundToHistory(): void {
    const ctx = this.buildRoundContext();

    if (ctx.committableAtEnd !== null) {
      this.history = this.history.map((entry) =>
        entry.round <= ctx.committableAtEnd! && entry.qcFormed
          ? { ...entry, status: 'FINALIZED' }
          : entry,
      );
    }

    const status: MonadHistoryStatus =
      ctx.mode === 'timeout-tc'
        ? 'TIMEOUT_TC'
        : ctx.mode === 'tail-fork-repropose'
          ? 'REPROPOSED'
          : ctx.mode === 'nec-recovery'
            ? 'NEC_FRESH'
            : ctx.mode === 'non-consecutive-pause'
              ? 'PAUSED'
              : 'VOTED';

    const record: MonadRoundRecord = {
      round: ctx.round,
      seqNum: ctx.seqNum,
      leaderIndex: ctx.leaderIndex,
      mode: ctx.mode,
      status,
      qcFormed: ctx.mode !== 'timeout-tc',
      tcFormed: ctx.mode === 'timeout-tc',
      necFormed: ctx.mode === 'nec-recovery',
      blockRound: ctx.blockRound,
      parentQcRound: ctx.parentQcRound,
      committableRound: ctx.committableAtEnd,
      executedSeqNum: ctx.executedSeqNum,
      txCount: ctx.profile.txCount,
    };

    this.history = [...this.history, record].slice(-MAX_HISTORY);
    if (record.qcFormed) {
      this.lastQcRound = record.round;
    }
    this.round += 1;
    if (ctx.mode !== 'timeout-tc') {
      this.seqNum += 1;
    }
    this.cycleIndex += 1;
    this.visualTimeMs = 0;
    this.emittedMask = 0;
  }

  private buildProducers(
    ctx: MonadRoundContext,
    visualMs: number,
    quorumReached: boolean,
  ): readonly ProtocolProducer[] {
    const relayProgress = progressBetween(visualMs, 200, 1900);
    return MONAD_VALIDATORS.map((validator) => {
      const isLeader = validator.index === ctx.leaderIndex;
      const isFaulty = isLeader && ctx.profile.leaderFaulty;
      const metricLeft = isLeader
        ? isFaulty
          ? 'STALLED'
          : ctx.mode === 'tail-fork-repropose'
            ? 'RE-PROP'
            : ctx.mode === 'nec-recovery'
              ? 'RECOVER'
              : 'LEADER'
        : `${validator.stake}% stake`;
      const metricRight = isFaulty
        ? '0 chunks'
        : isLeader
          ? `${Math.round(relayProgress * 100)}% cast`
          : quorumReached
            ? 'SIGNED'
            : 'RELAY';

      const barPct = isFaulty
        ? 12
        : isLeader
          ? Math.max(24, Math.round(validator.stake * 2.6))
          : Math.round(validator.stake * 2.2);

      const inspect: ProtocolInspectable = {
        id: `monad-validator-${validator.id}`,
        eyebrow: isLeader ? 'ROUND LEADER · WEIGHTED RR' : 'VALIDATOR · RAPTORCAST RELAY',
        title: `${validator.name} (${validator.stake}% Stake)`,
        badge: isFaulty ? 'STALLED' : isLeader ? 'LEADER' : 'ACTIVE',
        badgeTone: isFaulty ? 'danger' : isLeader ? 'accent' : 'positive',
        explainer: isFaulty
          ? `${validator.name} was elected by WeightedRoundRobin for round #${ctx.round} but failed to emit RaptorCast chunks, triggering Pacemaker timeout amplification toward ${ROUND_TIMEOUT_MS}ms.`
          : isLeader
            ? `${validator.name} leads round #${ctx.round} via ChaCha20Rng WeightedRoundRobin, encoding up to ${PROPOSAL_TX_LIMIT.toLocaleString()} tx into ${RAPTORCAST_REDUNDANCY}x Raptor10 chunks over ${RAPTORCAST_HOPS} hops.`
            : `${validator.name} holds ${validator.stake}/${TOTAL_VALIDATOR_STAKE} stake, relays first-hop RaptorCast StakePartition chunks, and signs ${ctx.mode === 'timeout-tc' ? 'Timeout' : ctx.mode === 'nec-recovery' ? 'NoEndorsement' : 'Vote'} messages.`,
        rows: [
          { label: 'Validator Stake', value: `${validator.stake} / ${TOTAL_VALIDATOR_STAKE}` },
          { label: 'Round Role', value: isLeader ? `Proposer (R#${ctx.round})` : 'Relay + Voter' },
          { label: 'Leader Selection', value: 'WeightedRoundRobin (ChaCha20Rng)' },
          { label: 'RaptorCast Fan-out', value: `${RAPTORCAST_REDUNDANCY}x · ${RAPTORCAST_HOPS}-hop StakePartition` },
          {
            label: 'Status',
            value: isFaulty ? 'Proposal withheld (timeout)' : 'Healthy & synced',
            tone: isFaulty ? 'danger' : 'positive',
          },
        ],
        meter: {
          label: 'Stake Weight Share',
          valueText: `${validator.stake}% of ${TOTAL_VALIDATOR_STAKE}`,
          pct: validator.stake,
          tone: isFaulty ? 'danger' : isLeader ? 'accent' : 'positive',
        },
        references: [MONAD_REFS.weightedRoundRobin, MONAD_REFS.raptorCastPartition],
      };

      return {
        id: validator.id,
        name: validator.name,
        sublabel: isLeader ? `Leader · R#${ctx.round}` : validator.roleLabel,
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
    ctx: MonadRoundContext,
    visualMs: number,
    honestReached: boolean,
    quorumReached: boolean,
    currentHonestStake: number,
    currentQuorumStake: number,
    honestThreshold: number,
    quorumThreshold: number,
  ): ProtocolVoterGroup {
    const active = visualMs >= QUARTER_DURATION_MS * 0.85;
    const mood: 'idle' | 'happy' | 'alert' = !active
      ? 'idle'
      : ctx.mode === 'timeout-tc' || ctx.mode === 'nec-recovery'
        ? quorumReached
          ? 'happy'
          : 'alert'
        : quorumReached
          ? 'happy'
          : 'idle';

    const badgeText =
      ctx.mode === 'timeout-tc'
        ? quorumReached
          ? 'TC > 2/3'
          : honestReached
            ? 'AMPLIFY > 1/3'
            : 'TIMER WATCH'
        : ctx.mode === 'nec-recovery'
          ? quorumReached
            ? 'NEC > 2/3'
            : honestReached
              ? 'NO_ENDORSE'
              : 'RECOVERY'
          : quorumReached
            ? 'QC > 2/3'
            : honestReached
              ? 'VOTING > 1/3'
              : 'AWAIT CAST';

    const inspect: ProtocolInspectable = {
      id: 'monad-voters',
      eyebrow: 'STAKE-WEIGHTED QUORUM COMMITTEE',
      title: `MonadBFT Validators (${TOTAL_VALIDATOR_STAKE} Stake Units)`,
      badge: badgeText,
      badgeTone:
        ctx.mode === 'timeout-tc'
          ? 'warning'
          : ctx.mode === 'nec-recovery'
            ? quorumReached
              ? 'positive'
              : 'danger'
            : quorumReached
              ? 'positive'
              : 'accent',
      explainer:
        ctx.mode === 'timeout-tc'
          ? `Validators track remote timeouts via Pacemaker::process_remote_timeout. Passing > 1/3 (${honestThreshold}) amplifies timeouts; passing > 2/3 (${quorumThreshold}) seals TC(${ctx.round}).`
          : ctx.mode === 'nec-recovery'
            ? `Upon RoundRecoveryMessage, validators lock Safety::no_endorse so the missing Tip can never be certified later, and reply with NoEndorsementMessages until > 2/3 (${quorumThreshold}) forms an NEC.`
            : `Validators check parent QC(${ctx.parentQcRound}) and send votes to the next leader. Crossing > 2/3 stake (${quorumThreshold}/${TOTAL_VALIDATOR_STAKE}) seals QC(${ctx.round}).`,
      rows: [
        {
          label: 'Honest Threshold (> 1/3)',
          value: `${currentHonestStake} / ${honestThreshold} stake`,
          tone: honestReached ? 'positive' : 'neutral',
        },
        {
          label: 'Supermajority (> 2/3)',
          value: `${currentQuorumStake} / ${quorumThreshold} stake`,
          tone: quorumReached ? 'positive' : 'warning',
        },
        {
          label: 'Vote Pace',
          value: ctx.skipVotePace
            ? 'Skipped (post-timeout fast vote)'
            : `${VOTE_PACE_MS}ms (V_0_12_0)`,
          tone: ctx.skipVotePace ? 'accent' : 'neutral',
        },
        {
          label: 'Round Timer',
          value: `${computeRoundTimeoutMs(DELTA_MS, VOTE_PACE_MS, LOCAL_PROCESSING_MS)}ms (3*δ + pace + proc)`,
        },
      ],
      meter: {
        label: 'Supermajority Stake Progress',
        valueText: `${currentQuorumStake}% (need ${quorumThreshold}%)`,
        pct: currentQuorumStake,
        tone: quorumReached ? 'positive' : honestReached ? 'warning' : 'accent',
      },
      references: [
        MONAD_REFS.superMajorityVotes,
        MONAD_REFS.honestVote,
        MONAD_REFS.remoteTimeout,
        MONAD_REFS.safetyNoEndorse,
      ],
    };

    return {
      title: 'Validator Quorum',
      count: 4,
      badgeText,
      active,
      nodding: quorumReached,
      mood,
      inspect,
    };
  }

  private buildFlyingPackets(
    ctx: MonadRoundContext,
    visualMs: number,
  ): readonly ProtocolFlyingPacket[] {
    const packets: ProtocolFlyingPacket[] = [];
    const leader = MONAD_VALIDATORS[ctx.leaderIndex] ?? MONAD_VALIDATORS[0]!;

    if (!ctx.profile.leaderFaulty) {
      const proposalProgress = progressBetween(visualMs, 150, 1850);
      if (proposalProgress > 0.02 && proposalProgress < 0.98) {
        packets.push({
          id: `pkt-prop-${ctx.round}`,
          kind: 'envelope',
          fromZone: 'producer',
          producerIndex: ctx.leaderIndex,
          toTier: 1,
          progress: proposalProgress,
          label:
            ctx.mode === 'nec-recovery'
              ? 'REC'
              : ctx.mode === 'tail-fork-repropose'
                ? 'TIP'
                : `B${ctx.round}`,
          colorKey: leader.colorKey,
        });
      }

      const chunkProgress = progressBetween(visualMs, 550, 2500);
      if (chunkProgress > 0.02 && chunkProgress < 0.98) {
        packets.push({
          id: `pkt-raptor-${ctx.round}`,
          kind: 'parcel',
          fromZone: 'producer',
          producerIndex: ctx.leaderIndex,
          toTier: 2,
          progress: chunkProgress,
          label: 'R10',
          colorKey: leader.colorKey,
          blobCount: 5,
        });
      }
    }

    const voteLabel =
      ctx.mode === 'timeout-tc'
        ? 'TMO'
        : ctx.mode === 'nec-recovery'
          ? 'NEC'
          : 'QC';

    for (let i = 0; i < MONAD_VALIDATORS.length; i += 1) {
      const validator = MONAD_VALIDATORS[i]!;
      const start = 2050 + i * 320;
      const end = start + 1550;
      const p = progressBetween(visualMs, start, end);
      if (p > 0.02 && p < 0.98) {
        packets.push({
          id: `pkt-vote-${ctx.round}-${i}`,
          kind: 'vote',
          fromZone: 'voters',
          producerIndex: i,
          toTier: i % 2 === 0 ? 2 : 3,
          progress: p,
          label: voteLabel,
          colorKey: validator.colorKey,
        });
      }
    }

    return packets;
  }

  private buildTier1(
    ctx: MonadRoundContext,
    visualMs: number,
    activePhaseIndex: number,
  ): ProtocolTier1Data {
    const leader = MONAD_VALIDATORS[ctx.leaderIndex] ?? MONAD_VALIDATORS[0]!;
    const sealed = !ctx.profile.leaderFaulty && visualMs >= 1350;

    const stepBars: readonly ProtocolStepBar[] = MONAD_VALIDATORS.map(
      (validator) => {
        const isLeader = validator.index === ctx.leaderIndex;
        const pct =
          ctx.profile.leaderFaulty && isLeader
            ? 8
            : Math.round((validator.stake / 32) * 100);
        return {
          label: validator.name.slice(0, 6),
          pct: clamp(pct, 8, 100),
          colorKey: validator.colorKey,
          highlight: isLeader,
        };
      },
    );

    const cardHeadline =
      ctx.mode === 'timeout-tc'
        ? `${leader.name} silent · no proposal`
        : ctx.mode === 'tail-fork-repropose'
          ? `Re-propose Tip B(${ctx.blockRound}) + last_round_tc`
          : ctx.mode === 'nec-recovery'
            ? `RoundRecovery -> Fresh B(${ctx.round}) + NEC`
            : `Block B(${ctx.round}) · Seq #${ctx.seqNum}`;

    const cardTags: readonly ProtocolTier1Tag[] =
      ctx.mode === 'timeout-tc'
        ? [
            { text: 'STALLED', tone: 'danger' },
            { text: `${ROUND_TIMEOUT_MS}ms TIMER`, tone: 'warning' },
            { text: 'TC PENDING', tone: 'warning' },
          ]
        : ctx.mode === 'tail-fork-repropose'
          ? [
              { text: `block_round=${ctx.blockRound}`, tone: 'accent' },
              { text: 'FAST VOTE', tone: 'positive' },
              { text: 'last_round_tc', tone: 'accent' },
            ]
          : ctx.mode === 'nec-recovery'
            ? [
                { text: 'NO_ENDORSE', tone: 'danger' },
                { text: 'NEC > 2/3', tone: 'positive' },
                { text: `QC(${ctx.parentQcRound})`, tone: 'accent' },
              ]
            : [
                { text: `${RAPTORCAST_REDUNDANCY}x RAPTOR10`, tone: 'accent' },
                { text: `${ctx.profile.txCount.toLocaleString()} TX`, tone: 'positive' },
                { text: `${ctx.profile.gasMillions}M GAS`, tone: 'neutral' },
              ];

    const sealLabel =
      ctx.mode === 'timeout-tc'
        ? 'MISSED'
        : ctx.mode === 'tail-fork-repropose'
          ? 'REPROP'
          : ctx.mode === 'nec-recovery'
            ? 'RECOV'
            : 'CAST';

    const sealTone: FrameTone =
      ctx.mode === 'timeout-tc'
        ? 'danger'
        : ctx.mode === 'nec-recovery'
          ? 'warning'
          : 'positive';

    const inspect: ProtocolInspectable = {
      id: 'monad-tier1',
      eyebrow: 'TIER 1 · PROPOSAL & RAPTORCAST',
      title: cardHeadline,
      badge: sealLabel,
      badgeTone: sealTone,
      explainer:
        ctx.mode === 'timeout-tc'
          ? `Leader ${leader.name} produced no chunks in round #${ctx.round}. Validators wait for 3*delta + vote_pace + local_processing = ${ROUND_TIMEOUT_MS}ms unless > 1/3 remote timeouts amplify earlier.`
          : ctx.mode === 'tail-fork-repropose'
            ? `Because TC.high_extend is Tip(B(${ctx.blockRound})) and ${leader.name} holds the coherent block, MonadBFT requires re-proposing B(${ctx.blockRound}) at proposal_round=${ctx.round} with last_round_tc.`
            : ctx.mode === 'nec-recovery'
              ? `Tip from TC.high_extend was unavailable. ${leader.name} issued RoundRecoveryMessage to collect > 2/3 NoEndorsementMessages before building fresh B(${ctx.round}) on QC(${ctx.parentQcRound}).`
              : `${leader.name} erasure-coded ${ctx.profile.txCount.toLocaleString()} transactions (${ctx.profile.gasMillions}M / ${PROPOSAL_GAS_LIMIT / 1_000_000}M gas, ${ctx.profile.payloadMb.toFixed(2)}MB / ${(PROPOSAL_BYTE_LIMIT / 1_000_000).toFixed(1)}MB) at ${RAPTORCAST_REDUNDANCY}x Raptor10 redundancy.`,
      rows: [
        { label: 'Proposal Round', value: `R#${ctx.round}` },
        { label: 'Block Round', value: `B(${ctx.blockRound})` },
        { label: 'Parent QC Round', value: `QC(${ctx.parentQcRound})` },
        { label: 'Recovery Action', value: ctx.recoveryAction },
        {
          label: 'V_0_12_0 Limits',
          value: `${PROPOSAL_TX_LIMIT.toLocaleString()} tx · ${PROPOSAL_GAS_LIMIT / 1_000_000}M gas · ${(PROPOSAL_BYTE_LIMIT / 1_000_000).toFixed(1)}MB`,
        },
        { label: 'Epoch Parameters', value: `${EPOCH_LENGTH.toLocaleString()} len · ${EPOCH_START_DELAY.toLocaleString()} delay` },
      ],
      references: [
        MONAD_REFS.chainParamsLatest,
        MONAD_REFS.raptorCastPartition,
        MONAD_REFS.highExtendRank,
      ],
    };

    return {
      title: '1 · Proposal & RaptorCast',
      timing: `0–${Math.round(ctx.profile.realDurationMs * 0.25)}ms`,
      subtitle: `${leader.name} · ${RAPTORCAST_REDUNDANCY}x Raptor10 2-hop relay`,
      active: activePhaseIndex === 0,
      chartTitle: 'StakePartition Relay',
      chartRightLabel: `Chain ${MONAD_MAINNET_CHAIN_ID}`,
      stepBars,
      cardHeadline,
      cardTags,
      cardFooter: ctx.skipVotePace
        ? `parent_block_round(${ctx.parentQcRound}) + 1 != ${ctx.round} -> fast vote skips ${VOTE_PACE_MS}ms pace`
        : `V_0_12_0 vote_pace=${VOTE_PACE_MS}ms · delta=${DELTA_MS}ms · proc=${LOCAL_PROCESSING_MS}ms`,
      sealLabel,
      sealTone,
      sealStamped: sealed || ctx.mode === 'timeout-tc',
      proposerMood: ctx.profile.leaderFaulty ? 'alert' : sealed ? 'happy' : 'idle',
      inspect,
    };
  }

  private buildTier2(
    ctx: MonadRoundContext,
    visualMs: number,
    activePhaseIndex: number,
    currentHonestStake: number,
    currentQuorumStake: number,
    honestReached: boolean,
    quorumReached: boolean,
    honestThreshold: number,
    quorumThreshold: number,
  ): ProtocolTier2Data {
    const isTimeout = ctx.mode === 'timeout-tc';
    const isNec = ctx.mode === 'nec-recovery';

    const topMeter: ProtocolMeter = {
      label: isTimeout
        ? 'Honest Timeout Amplification (> 1/3)'
        : isNec
          ? 'Safety::no_endorse Lock (> 1/3)'
          : 'Honest Vote Weight (> 1/3)',
      valueText: `${currentHonestStake}/${TOTAL_VALIDATOR_STAKE} (need ${honestThreshold})`,
      fillPct: currentHonestStake,
      thresholdPct: honestThreshold,
      thresholdLabel: `> 1/3 (${honestThreshold})`,
      tone: honestReached
        ? isTimeout
          ? 'warning'
          : 'positive'
        : 'neutral',
    };

    const bottomMeter: ProtocolMeter = {
      label: isTimeout
        ? 'Timeout Certificate TC (> 2/3)'
        : isNec
          ? 'NoEndorsementCertificate NEC (> 2/3)'
          : 'Quorum Certificate QC (> 2/3)',
      valueText: `${currentQuorumStake}/${TOTAL_VALIDATOR_STAKE} (need ${quorumThreshold})`,
      fillPct: currentQuorumStake,
      thresholdPct: quorumThreshold,
      thresholdLabel: `> 2/3 (${quorumThreshold})`,
      tone: quorumReached
        ? isTimeout
          ? 'warning'
          : 'positive'
        : 'accent',
    };

    const parcelState: ProtocolTier2Data['parcelState'] = ctx.profile.leaderFaulty
      ? 'withheld'
      : visualMs < 700
        ? 'none'
        : visualMs < 2400
          ? 'arriving'
          : 'delivered';

    const inspect: ProtocolInspectable = {
      id: 'monad-tier2',
      eyebrow: 'TIER 2 · PACEMAKER & QUORUM MATH',
      title: isTimeout
        ? `Pacemaker Timeout (${ROUND_TIMEOUT_MS}ms)`
        : isNec
          ? 'RoundRecovery & NEC Quorum'
          : `Stake Quorum for QC(${ctx.round})`,
      badge: quorumReached
        ? isTimeout
          ? 'TC SEALED'
          : isNec
            ? 'NEC SEALED'
            : 'QC SEALED'
        : 'GATHERING',
      badgeTone: quorumReached ? (isTimeout ? 'warning' : 'positive') : 'accent',
      explainer: isTimeout
        ? `Pacemaker::get_round_timer computes 3*delta + vote_pace + local_processing = ${ROUND_TIMEOUT_MS}ms. Remote timeouts exceeding > 1/3 (${honestThreshold}) trigger PhaseHonest::Zero -> One amplification until > 2/3 (${quorumThreshold}) seals a TC.`
        : isNec
          ? `Validators that never received Tip(B) lock Safety::no_endorse and sign NoEndorsementMessage. Crossing > 2/3 (${quorumThreshold}) creates an NEC proving Tip(B) can never achieve a QC.`
          : `MonadBFT uses strict stake thresholds: floor(total/3) + 1 = ${honestThreshold} for honest signals and floor(2*total/3) + 1 = ${quorumThreshold} for supermajority QC formation.`,
      rows: [
        {
          label: 'has_honest_vote (> 1/3)',
          value: `${currentHonestStake} >= ${honestThreshold} (${honestReached ? 'TRUE' : 'FALSE'})`,
          tone: honestReached ? 'positive' : 'neutral',
        },
        {
          label: 'has_super_majority_votes (> 2/3)',
          value: `${currentQuorumStake} >= ${quorumThreshold} (${quorumReached ? 'TRUE' : 'FALSE'})`,
          tone: quorumReached ? 'positive' : 'warning',
        },
        {
          label: 'RaptorCast Payload',
          value:
            parcelState === 'withheld'
              ? 'Withheld (leader stalled)'
              : `${ctx.profile.payloadMb.toFixed(2)}MB · ${RAPTORCAST_REDUNDANCY}x chunks (${parcelState})`,
          tone: parcelState === 'withheld' ? 'danger' : 'positive',
        },
        {
          label: 'Pacemaker Formula',
          value: `3*${DELTA_MS} + ${VOTE_PACE_MS} + ${LOCAL_PROCESSING_MS} = ${ROUND_TIMEOUT_MS}ms`,
        },
      ],
      meter: {
        label: 'Supermajority Quorum (> 2/3)',
        valueText: `${currentQuorumStake} / ${quorumThreshold}`,
        pct: currentQuorumStake,
        tone: quorumReached ? (isTimeout ? 'warning' : 'positive') : 'accent',
      },
      references: [
        MONAD_REFS.superMajorityVotes,
        MONAD_REFS.honestVote,
        MONAD_REFS.roundTimer,
        MONAD_REFS.remoteTimeout,
      ],
    };

    const topBadge = honestReached
      ? {
          text: isTimeout ? 'PHASE ONE' : isNec ? 'LOCKED' : '> 1/3 OK',
          tone: (isTimeout ? 'warning' : 'positive') as FrameTone,
        }
      : undefined;

    const bottomBadge = quorumReached
      ? {
          text: isTimeout ? 'TC SEAL' : isNec ? 'NEC SEAL' : 'QC SEAL',
          tone: (isTimeout ? 'warning' : 'positive') as FrameTone,
        }
      : undefined;

    return {
      title: '2 · Pacemaker & Quorum',
      timing: `${Math.round(ctx.profile.realDurationMs * 0.25)}–${Math.round(ctx.profile.realDurationMs * 0.75)}ms`,
      subtitle: isTimeout
        ? `> 1/3 amplify -> > 2/3 TC (${ROUND_TIMEOUT_MS}ms)`
        : isNec
          ? 'Safety::no_endorse -> > 2/3 NEC'
          : `> 1/3 honest · > 2/3 QC (${VOTE_PACE_MS}ms pace)`,
      active: activePhaseIndex === 1 || activePhaseIndex === 2,
      topMeter,
      ...(topBadge !== undefined ? { topBadge } : {}),
      bottomMeter,
      ...(bottomBadge !== undefined ? { bottomBadge } : {}),
      parcelState,
      parcelBlobs: ctx.profile.leaderFaulty ? 0 : 5,
      inspect,
    };
  }

  private buildTier3(
    ctx: MonadRoundContext,
    visualMs: number,
    activePhaseIndex: number,
    quorumReached: boolean,
    commitStageActive: boolean,
  ): ProtocolTier3Data {
    const isConsecutive = ctx.committableAtEnd !== null;
    const commitPct =
      ctx.mode === 'timeout-tc'
        ? 0
        : isConsecutive
          ? Math.round(progressBetween(visualMs, 5200, 7400) * 100)
          : quorumReached
            ? 50
            : Math.round(progressBetween(visualMs, 3600, 5600) * 45);

    const execProgressPct = Math.round(
      ((EXECUTION_DELAY - 0.25 + progressBetween(visualMs, 2000, 7600) * 0.25) /
        EXECUTION_DELAY) *
        100,
    );

    const highExtendCandidateA: HighExtend = {
      kind: 'QC',
      round: ctx.parentQcRound,
    };
    const highExtendCandidateB: HighExtend = {
      kind: ctx.profile.tcHighExtendKind ?? 'QC',
      round: ctx.blockRound,
    };
    const highExtendCmp = compareHighExtend(
      highExtendCandidateB,
      highExtendCandidateA,
    );
    const winningExtend =
      highExtendCmp >= 0 ? highExtendCandidateB : highExtendCandidateA;

    const meters: readonly ProtocolMeter[] = [
      {
        label: '2-Chain Consecutive QC Check',
        valueText:
          ctx.mode === 'timeout-tc'
            ? `TC(${ctx.round}) · no QC`
            : isConsecutive
              ? `QC(${ctx.round}) == QC(${ctx.parentQcRound}) + 1`
              : `QC(${ctx.round}) != QC(${ctx.parentQcRound}) + 1`,
        fillPct: commitPct,
        thresholdPct: 100,
        thresholdLabel: '2-chain',
        tone:
          isConsecutive && commitStageActive
            ? 'positive'
            : ctx.mode === 'timeout-tc' || ctx.mode === 'non-consecutive-pause'
              ? 'warning'
              : 'accent',
      },
      {
        label: `Async Execution (seq_num - ${EXECUTION_DELAY})`,
        valueText: `Root #${ctx.executedSeqNum} committed in Seq #${ctx.seqNum}`,
        fillPct: clamp(execProgressPct, 25, 100),
        tone: 'accent',
      },
    ];

    const sealLabel =
      ctx.mode === 'timeout-tc'
        ? quorumReached
          ? 'TC'
          : 'WAIT'
        : ctx.mode === 'tail-fork-repropose'
          ? 'REPROP'
          : ctx.mode === 'nec-recovery'
            ? quorumReached
              ? 'NEC'
              : 'WAIT'
            : ctx.mode === 'non-consecutive-pause'
              ? 'PAUSE'
              : isConsecutive && commitStageActive
                ? 'FINAL'
                : 'VOTED';

    const sealTone: FrameTone =
      ctx.mode === 'timeout-tc' || ctx.mode === 'non-consecutive-pause'
        ? 'warning'
        : ctx.mode === 'nec-recovery'
          ? quorumReached
            ? 'positive'
            : 'danger'
          : isConsecutive && commitStageActive
            ? 'positive'
            : 'accent';

    const graphNodes = this.buildGraphNodes(ctx, quorumReached, commitStageActive);

    const inspect: ProtocolInspectable = {
      id: 'monad-tier3',
      eyebrow: 'TIER 3 · 2-CHAIN COMMIT & TAIL-FORK RANK',
      title: `2-Chain Rule & HighExtendRank (R#${ctx.round})`,
      badge: sealLabel,
      badgeTone: sealTone,
      explainer:
        ctx.mode === 'non-consecutive-pause'
          ? `QuorumCertificate::get_committable_id requires qc.round === parent_qc.round + 1. Here QC(${ctx.round}) builds on QC(${ctx.parentQcRound}), so finalization pauses until two consecutive QCs form.`
          : ctx.mode === 'tail-fork-repropose'
            ? `HighExtendRank compares (round, kind) with QC > Tip on ties. TC carried Tip(${ctx.blockRound}) above QC(${ctx.parentQcRound}), forcing re-proposal so the tip cannot be tail-forked.`
            : ctx.mode === 'nec-recovery'
              ? `With Tip unavailable, resolveRecoveryAction transitions AWAIT_NEC -> FRESH_WITH_NEC once > 2/3 sign NoEndorsementMessage, allowing a safe fresh branch on QC(${ctx.parentQcRound}).`
              : `Two consecutive QCs (QC(${ctx.parentQcRound}) -> QC(${ctx.round})) finalize B(${ctx.parentQcRound}) in ~600ms while delayed_execution_results commits state root for Seq #${ctx.executedSeqNum}.`,
      rows: [
        {
          label: 'get_committable_id',
          value:
            ctx.committableAtEnd === null
              ? 'None (paused / no consecutive QC)'
              : `Commits B(${ctx.committableAtEnd})`,
          tone: ctx.committableAtEnd === null ? 'warning' : 'positive',
        },
        {
          label: 'HighExtend Winner',
          value: `${winningExtend.kind}(${winningExtend.round})`,
          tone: 'accent',
        },
        {
          label: 'Recovery Action',
          value: ctx.recoveryAction,
        },
        {
          label: 'Delayed Execution Root',
          value: `seq_num - ${EXECUTION_DELAY} = #${ctx.executedSeqNum}`,
        },
      ],
      references: [
        MONAD_REFS.committableId,
        MONAD_REFS.highExtendRank,
        MONAD_REFS.safetyNoEndorse,
        MONAD_REFS.executionDelay,
      ],
    };

    return {
      title: '3 · 2-Chain Commit & Tail-Fork Graph',
      timing: `${Math.round(ctx.profile.realDurationMs * 0.75)}–${ctx.profile.realDurationMs}ms`,
      subtitle:
        isConsecutive
          ? `QC(${ctx.round}) + QC(${ctx.parentQcRound}) -> ~600ms finality`
          : `HighExtend: ${winningExtend.kind}(${winningExtend.round}) · ${ctx.recoveryAction}`,
      active: activePhaseIndex === 3,
      meters,
      sealLabel,
      sealTone,
      inspectorSign:
        ctx.mode === 'timeout-tc'
          ? 'empty'
          : quorumReached
            ? 'full'
            : 'none',
      graphTitle: '2-Chain & Recovery DAG',
      graphBadge: { text: sealLabel, tone: sealTone },
      graphNodes,
      inspect,
    };
  }

  private buildGraphNodes(
    ctx: MonadRoundContext,
    quorumReached: boolean,
    commitStageActive: boolean,
  ): readonly ProtocolGraphNode[] {
    const recent = this.history.slice(-3);
    const nodes: ProtocolGraphNode[] = [];
    let lastValidNodeId: string | null = null;

    for (let i = 0; i < recent.length; i += 1) {
      const rec = recent[i]!;
      const becomesFinalNow =
        ctx.committableAtEnd !== null &&
        commitStageActive &&
        rec.round === ctx.committableAtEnd;
      const effectiveStatus: MonadHistoryStatus = becomesFinalNow
        ? 'FINALIZED'
        : rec.status;
      const { badge, tone } = statusBadgeForRecord(effectiveStatus);
      const id = `dag-r${rec.round}`;
      const isTimeoutNode = effectiveStatus === 'TIMEOUT_TC';
      const parentId = lastValidNodeId;

      nodes.push({
        id,
        column: i,
        row: isTimeoutNode ? 1 : 0,
        label: isTimeoutNode ? `TC(${rec.round})` : `B(${rec.round}) ${badge}`,
        tone,
        isHead: false,
        isOrphaned: isTimeoutNode,
        parentId,
        inspect: {
          id: `inspect-${id}`,
          eyebrow: '2-CHAIN DAG NODE',
          title: isTimeoutNode
            ? `Timeout Certificate TC(${rec.round})`
            : `Block B(${rec.round}) · Seq #${rec.seqNum}`,
          badge,
          badgeTone: tone,
          explainer: isTimeoutNode
            ? `Round #${rec.round} timed out at ${ROUND_TIMEOUT_MS}ms. TC(${rec.round}) preserved the highest HighExtend without losing prior certified blocks.`
            : effectiveStatus === 'FINALIZED'
              ? `Block B(${rec.round}) satisfied QuorumCertificate::get_committable_id via two consecutive QCs and is permanently finalized.`
              : `Block B(${rec.round}) received > 2/3 QC(${rec.round}) votes and awaits a consecutive QC(${rec.round + 1}) to finalize.`,
          rows: [
            { label: 'Round', value: `R#${rec.round}` },
            { label: 'Block Round', value: `B(${rec.blockRound})` },
            { label: 'Parent QC', value: `QC(${rec.parentQcRound})` },
            { label: 'Status', value: effectiveStatus, tone },
            { label: 'Executed State Root', value: `Seq #${rec.executedSeqNum}` },
          ],
          references: [MONAD_REFS.committableId, MONAD_REFS.highExtendRank],
        },
      });

      if (!isTimeoutNode) {
        lastValidNodeId = id;
      }
    }

    const currentCol = recent.length;
    const currentId = `dag-r${ctx.round}`;

    if (ctx.mode === 'nec-recovery') {
      const droppedId = `dag-drop-${ctx.round - 1}`;
      nodes.push({
        id: droppedId,
        column: currentCol,
        row: 1,
        label: `Tip(${ctx.round - 1}) NEC`,
        tone: 'danger',
        isHead: false,
        isOrphaned: true,
        parentId: lastValidNodeId,
        inspect: {
          id: `inspect-${droppedId}`,
          eyebrow: 'NO-ENDORSEMENT BRANCH',
          title: `Unavailable Tip(${ctx.round - 1}) · NEC Locked`,
          badge: 'NO_ENDORSE',
          badgeTone: 'danger',
          explainer:
            'This Tip appeared in TC.high_extend but its body never reached the next leader. > 2/3 validators locked Safety::no_endorse and signed NEC so it is safely abandoned.',
          rows: [
            { label: 'Safety Rule', value: 'Safety::no_endorse' },
            { label: 'Certificate', value: 'NoEndorsementCertificate (> 2/3)' },
            { label: 'Resolution', value: 'FRESH_WITH_NEC on parent QC' },
          ],
          references: [MONAD_REFS.safetyNoEndorse, MONAD_REFS.highExtendRank],
        },
      });
    }

    const currentLabel =
      ctx.mode === 'timeout-tc'
        ? `TC(${ctx.round})`
        : ctx.mode === 'tail-fork-repropose'
          ? `ReProp B(${ctx.blockRound})`
          : ctx.mode === 'nec-recovery'
            ? `Fresh B(${ctx.round})`
            : ctx.mode === 'non-consecutive-pause'
              ? `B(${ctx.round}) PAUSE`
              : quorumReached
                ? `B(${ctx.round}) VOTED`
                : `B(${ctx.round}) PROP`;

    const currentTone: FrameTone =
      ctx.mode === 'timeout-tc' || ctx.mode === 'non-consecutive-pause'
        ? 'warning'
        : ctx.mode === 'nec-recovery'
          ? quorumReached
            ? 'positive'
            : 'danger'
          : quorumReached
            ? 'positive'
            : 'accent';

    nodes.push({
      id: currentId,
      column: currentCol,
      row: ctx.mode === 'timeout-tc' ? 1 : 0,
      label: currentLabel,
      tone: currentTone,
      isHead: ctx.mode !== 'timeout-tc',
      isOrphaned: ctx.mode === 'timeout-tc',
      parentId: lastValidNodeId,
      inspect: {
        id: `inspect-${currentId}`,
        eyebrow: 'ACTIVE ROUND NODE',
        title: `Round #${ctx.round} · ${currentLabel}`,
        badge: quorumReached ? 'CERTIFIED' : 'IN FLIGHT',
        badgeTone: currentTone,
        explainer: ctx.profile.note,
        rows: [
          { label: 'Proposal Round', value: `R#${ctx.round}` },
          { label: 'Block Round', value: `B(${ctx.blockRound})` },
          { label: 'Parent QC Round', value: `QC(${ctx.parentQcRound})` },
          {
            label: 'Committable Round',
            value:
              ctx.committableAtEnd === null
                ? 'None'
                : `B(${ctx.committableAtEnd})`,
          },
          { label: 'Recovery Action', value: ctx.recoveryAction },
        ],
        references: [MONAD_REFS.committableId, MONAD_REFS.highExtendRank],
      },
    });

    return nodes;
  }

  private buildTier4(
    ctx: MonadRoundContext,
    activePhaseIndex: number,
    quorumReached: boolean,
    commitStageActive: boolean,
  ): ProtocolTier4Data {
    const historySlice = this.history.slice(-5);
    const ribbon: ProtocolRibbonBlock[] = historySlice.map((rec) => {
      const finalizedThisRound =
        ctx.committableAtEnd !== null &&
        commitStageActive &&
        rec.round === ctx.committableAtEnd;
      const effectiveStatus: MonadHistoryStatus = finalizedThisRound
        ? 'FINALIZED'
        : rec.status;
      const { badge, tone } = statusBadgeForRecord(effectiveStatus);
      const leader = MONAD_VALIDATORS[rec.leaderIndex] ?? MONAD_VALIDATORS[0]!;

      return {
        id: `ribbon-r${rec.round}`,
        label: `R#${rec.round}`,
        badge,
        tone,
        isCurrent: false,
        isOrphaned: effectiveStatus === 'TIMEOUT_TC',
        isSplitEmpty: effectiveStatus === 'TIMEOUT_TC',
        inspect: {
          id: `inspect-ribbon-r${rec.round}`,
          eyebrow: 'CHAIN RIBBON · HISTORICAL ROUND',
          title: `Round #${rec.round} · ${leader.name}`,
          badge,
          badgeTone: tone,
          explainer:
            effectiveStatus === 'TIMEOUT_TC'
              ? `Round #${rec.round} ended in a ${ROUND_TIMEOUT_MS}ms Timeout Certificate without incrementing seq_num.`
              : `Round #${rec.round} produced Seq #${rec.seqNum} (${rec.txCount.toLocaleString()} tx) and committed delayed execution root for Seq #${rec.executedSeqNum}.`,
          rows: [
            { label: 'Leader', value: leader.name },
            { label: 'Sequence Number', value: `#${rec.seqNum}` },
            { label: 'Status', value: effectiveStatus, tone },
            { label: 'Parent QC', value: `QC(${rec.parentQcRound})` },
            { label: 'Delayed Exec Root', value: `Seq #${rec.executedSeqNum}` },
          ],
          references: [MONAD_REFS.committableId, MONAD_REFS.executionDelay],
        },
      };
    });

    const currentBadge =
      ctx.mode === 'timeout-tc'
        ? 'TC'
        : ctx.mode === 'tail-fork-repropose'
          ? 'REPROP'
          : ctx.mode === 'nec-recovery'
            ? 'NEC'
            : ctx.mode === 'non-consecutive-pause'
              ? 'PAUSE'
              : quorumReached
                ? 'VOTED'
                : 'PROP';

    const currentTone: FrameTone =
      ctx.mode === 'timeout-tc' || ctx.mode === 'non-consecutive-pause'
        ? 'warning'
        : ctx.mode === 'nec-recovery'
          ? quorumReached
            ? 'positive'
            : 'danger'
          : quorumReached
            ? 'positive'
            : 'accent';

    ribbon.push({
      id: `ribbon-r${ctx.round}`,
      label: `R#${ctx.round}`,
      badge: currentBadge,
      tone: currentTone,
      isCurrent: true,
      isOrphaned: false,
      isSplitEmpty: ctx.mode === 'timeout-tc',
      inspect: {
        id: `inspect-ribbon-r${ctx.round}`,
        eyebrow: 'CHAIN RIBBON · CURRENT ROUND',
        title: `Active Round #${ctx.round} · Seq #${ctx.seqNum}`,
        badge: currentBadge,
        badgeTone: currentTone,
        explainer: ctx.profile.note,
        rows: [
          { label: 'Mode', value: ctx.mode },
          { label: 'Sequence Number', value: `#${ctx.seqNum}` },
          { label: 'Parent QC', value: `QC(${ctx.parentQcRound})` },
          { label: 'Delayed Exec Root', value: `Seq #${ctx.executedSeqNum}` },
        ],
        references: [MONAD_REFS.committableId, MONAD_REFS.executionDelay],
      },
    });

    const footerCells: ProtocolFooterCell[] = [3, 2, 1, 0].map((offset) => {
      const targetSeq = Math.max(0, ctx.seqNum - offset);
      const isExecuted = offset === EXECUTION_DELAY;
      const isExecuting = offset === 2;
      const isFinalized = offset >= 1 && (offset >= 2 || ctx.committableAtEnd !== null);
      const stageBadge = isExecuted
        ? 'EXEC ROOT'
        : isExecuting
          ? 'EXECUTING'
          : offset === 1
            ? isFinalized
              ? 'FINALIZED'
              : 'VOTED'
            : 'ORDERING';
      const tone: FrameTone = isExecuted
        ? 'positive'
        : isExecuting
          ? 'accent'
          : offset === 1 && !isFinalized
            ? 'warning'
            : 'neutral';

      const pips: readonly boolean[] = [
        true,
        isFinalized || isExecuting || isExecuted,
        isExecuted,
      ];

      return {
        id: `exec-seq-${targetSeq}`,
        label: `Seq #${targetSeq}`,
        badge: stageBadge,
        tone,
        pips,
        meta:
          offset === EXECUTION_DELAY
            ? `seq_num - ${EXECUTION_DELAY} committed`
            : offset === 0
              ? `commits root #${ctx.executedSeqNum}`
              : `delay -${offset} blocks`,
        inspect: {
          id: `inspect-exec-seq-${targetSeq}`,
          eyebrow: `DEFERRED EXECUTION · EXECUTION_DELAY = ${EXECUTION_DELAY}`,
          title: `Async Execution Pipeline · Seq #${targetSeq}`,
          badge: stageBadge,
          badgeTone: tone,
          explainer: isExecuted
            ? `State root for Seq #${targetSeq} (seq_num - ${EXECUTION_DELAY}) is finalized inside delayed_execution_results of Seq #${ctx.seqNum}.`
            : `Consensus orders Seq #${targetSeq} ahead of EVM execution so validators get a full ${EXECUTION_DELAY}-block pipelined window before committing its state root.`,
          rows: [
            { label: 'Block Seq Num', value: `#${targetSeq}` },
            { label: 'Head Seq Num', value: `#${ctx.seqNum}` },
            { label: 'Execution Lag', value: `${offset} / ${EXECUTION_DELAY} blocks` },
            {
              label: 'Pipeline Stage',
              value: stageBadge,
              tone,
            },
          ],
          references: [MONAD_REFS.executionDelay],
        },
      };
    });

    return {
      title: `4 · Chain Ribbon & Async Execution (seq_num - ${EXECUTION_DELAY})`,
      subtitle: `Delayed state root #${ctx.executedSeqNum} committed inside Seq #${ctx.seqNum}`,
      active: activePhaseIndex === 3,
      ribbon,
      footerCells,
    };
  }
}

export function createMonadEngine(
  initialScenario: MonadScenarioId = 'live-loop',
  seed: number = DEFAULT_SEED,
): MonadSimulation {
  return new MonadSimulation(initialScenario, seed);
}
