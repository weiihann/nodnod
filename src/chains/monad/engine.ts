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
          'The chosen leader stays silent and sends no block chunks before validator timers expire.',
      },
      {
        id: 'MONAD_Q2_AMPLIFY',
        stepLabel: '2 · >1/3 Timeout',
        shortLabel: 'Amplify',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          'Timeouts cross 1/3 of stake (34 of 100), prompting the rest of the validators to time out too.',
      },
      {
        id: 'MONAD_Q3_TC',
        stepLabel: '3 · >2/3 Timeout',
        shortLabel: 'TC Seal',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'Over 2/3 stake (67 of 100) signs a Timeout proof carrying the highest block tip anyone saw.',
      },
      {
        id: 'MONAD_Q4_ADVANCE',
        stepLabel: '4 · Next Round',
        shortLabel: 'Advance',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${d}ms`,
        plainEnglish:
          'Validators move to the next round with the timeout proof while earlier finalized blocks stay safe.',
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
          'The next leader does not have the block tip named in the timeout proof, so it asks peers to confirm it is missing.',
      },
      {
        id: 'MONAD_Q2_NO_ENDORSE',
        stepLabel: '2 · Missing Tip',
        shortLabel: 'Confirm',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          'Validators confirm they never received that tip and promise not to endorse it later.',
      },
      {
        id: 'MONAD_Q3_NEC',
        stepLabel: '3 · >2/3 Proof',
        shortLabel: 'NEC Seal',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'Over 2/3 stake signs a No-Endorsement proof, clearing the leader to build a fresh block on the last confirmed block.',
      },
      {
        id: 'MONAD_Q4_FRESH',
        stepLabel: '4 · Fresh Block',
        shortLabel: 'Fresh B',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${d}ms`,
        plainEnglish:
          'The leader proposes a fresh block backed by that proof. Finality resumes once two consecutive rounds are approved.',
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
          'The leader holds the surviving tip from the timeout proof and re-proposes it so it cannot be dropped.',
      },
      {
        id: 'MONAD_Q2_FASTVOTE',
        stepLabel: '2 · Fast Vote',
        shortLabel: 'Fast Vote',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          'Because the previous round timed out, validators skip the 300ms pacing wait and vote right away.',
      },
      {
        id: 'MONAD_Q3_QC',
        stepLabel: '3 · >2/3 Approval',
        shortLabel: 'QC Seal',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'Over 2/3 stake approves the re-proposed tip, blocking any attempt to orphan it.',
      },
      {
        id: 'MONAD_Q4_SYNC',
        stepLabel: '4 · Tip Saved',
        shortLabel: 'Guarded',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${d}ms`,
        plainEnglish:
          'The rescued tip becomes the latest confirmed block, ready to finalize on the next consecutive round.',
      },
    ];
  }

  if (profile.mode === 'non-consecutive-pause') {
    return [
      {
        id: 'MONAD_Q1_PROPOSE',
        stepLabel: '1 · Chunk Relay',
        shortLabel: 'Propose',
        startMs: 0,
        endMs: QUARTER_DURATION_MS,
        realTimeRange: `0–${q1End}ms`,
        plainEnglish:
          'After an earlier skipped round, the leader broadcasts a new block using 2.5x erasure-coded chunks.',
      },
      {
        id: 'MONAD_Q2_VOTE',
        stepLabel: '2 · Vote >1/3',
        shortLabel: 'Votes',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          'Validators check the last confirmed block and send stake-weighted votes to the next leader.',
      },
      {
        id: 'MONAD_Q3_QC',
        stepLabel: '3 · >2/3 Approval',
        shortLabel: 'QC Seal',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'Over 2/3 stake approves the new block cleanly so block production keeps moving.',
      },
      {
        id: 'MONAD_Q4_PAUSE',
        stepLabel: '4 · Pause Check',
        shortLabel: 'Paused',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${d}ms`,
        plainEnglish:
          'Because a round was skipped in between, finality pauses until two consecutive rounds earn approvals.',
      },
    ];
  }

  return [
    {
      id: 'MONAD_Q1_PROPOSE',
      stepLabel: '1 · Chunk Relay',
      shortLabel: 'Propose',
      startMs: 0,
      endMs: QUARTER_DURATION_MS,
      realTimeRange: `0–${q1End}ms`,
      plainEnglish:
        'The leader encodes the block at 2.5x redundancy and broadcasts chunks across a 2-hop stake-weighted relay.',
    },
    {
      id: 'MONAD_Q2_VOTE',
      stepLabel: '2 · Vote Pace',
      shortLabel: 'Vote',
      startMs: QUARTER_DURATION_MS,
      endMs: QUARTER_DURATION_MS * 2,
      realTimeRange: `${q1End}–${q2End}ms`,
      plainEnglish:
        'Validators check the previous approval, pace votes at 300ms, and cross 1/3 of stake.',
    },
    {
      id: 'MONAD_Q3_QC',
      stepLabel: '3 · >2/3 Approval',
      shortLabel: 'QC Seal',
      startMs: QUARTER_DURATION_MS * 2,
      endMs: QUARTER_DURATION_MS * 3,
      realTimeRange: `${q2End}–${q3End}ms`,
      plainEnglish:
        'Over 2/3 stake (67 of 100) seals a Majority Approval right after the previous round.',
    },
    {
      id: 'MONAD_Q4_COMMIT',
      stepLabel: '4 · 2-Round Final',
      shortLabel: 'Finalize',
      startMs: QUARTER_DURATION_MS * 3,
      endMs: VISUAL_DURATION_MS,
      realTimeRange: `${q3End}–${d}ms`,
      plainEnglish:
        'Two consecutive approvals finalize the previous block in ~600ms while transactions finish executing 3 blocks behind consensus.',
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
      meadowTitle: 'Molandak Validators · Stake-Weighted Leader Rotation',
      meadowSubtitle: `4 active stake tiers (${MAX_VALIDATOR_SET_SIZE} max) · 2-hop chunk relay (${RAPTORCAST_REDUNDANCY}x)`,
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
          callout: `${leader.name} stalled in round #${ctx.round}. Validators wait on the ${ROUND_TIMEOUT_MS}ms timeout.`,
          tone: 'warning',
        });
      } else if (ctx.mode === 'tail-fork-repropose') {
        out.push({
          id: `monad-r${ctx.round}-repropose`,
          kind: 'PROPOSAL',
          callout: `${leader.name} re-proposed coherent Tip for block #${ctx.blockRound} with the timeout proof.`,
          tone: 'accent',
        });
      } else if (ctx.mode === 'nec-recovery') {
        out.push({
          id: `monad-r${ctx.round}-recovery`,
          kind: 'PROPOSAL',
          callout: `${leader.name} asked peers to confirm the missing tip in round #${ctx.round}.`,
          tone: 'danger',
        });
      } else {
        out.push({
          id: `monad-r${ctx.round}-proposal`,
          kind: 'PROPOSAL',
          callout: `${leader.name} broadcast block #${ctx.round} over 2-hop chunks (${ctx.profile.txCount.toLocaleString()} tx).`,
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
          callout: `Over 1/3 stake (34 of 100) timed out, prompting everyone else to advance the round.`,
          tone: 'warning',
        });
      } else if (ctx.mode === 'nec-recovery') {
        out.push({
          id: `monad-r${ctx.round}-noendorse`,
          kind: 'QUORUM',
          callout: `Validators agreed not to endorse the missing tip (Safety::no_endorse).`,
          tone: 'warning',
        });
      } else {
        out.push({
          id: `monad-r${ctx.round}-honest`,
          kind: 'QUORUM',
          callout: `Over 1/3 stake verified round #${ctx.parentQcRound}${ctx.skipVotePace ? ' and skipped the 300ms wait' : ''}.`,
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
          callout: `Over 2/3 stake signed a Timeout proof at ${ROUND_TIMEOUT_MS}ms to move to the next round.`,
          tone: 'warning',
        });
      } else if (ctx.mode === 'nec-recovery') {
        out.push({
          id: `monad-r${ctx.round}-nec`,
          kind: 'QUORUM',
          callout: `Over 2/3 stake signed a NoEndorsementCertificate (NEC), clearing a fresh block for round #${ctx.round}.`,
          tone: 'positive',
        });
      } else {
        out.push({
          id: `monad-r${ctx.round}-qc`,
          kind: 'QUORUM',
          callout: `Over 2/3 stake (67+ of 100) approved block #${ctx.seqNum} in round #${ctx.round}.`,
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
          callout: `Two consecutive approvals finalized block #${ctx.committableAtEnd} in ~600ms, while execution settled block #${ctx.executedSeqNum}.`,
          tone: 'positive',
        });
      } else if (ctx.mode === 'non-consecutive-pause') {
        out.push({
          id: `monad-r${ctx.round}-pause`,
          kind: 'TIMEOUT',
          callout: `Approval landed after a skipped round, so finality paused until round #${ctx.round + 1}.`,
          tone: 'warning',
        });
      } else if (ctx.mode === 'tail-fork-repropose') {
        out.push({
          id: `monad-r${ctx.round}-guarded`,
          kind: 'QUORUM',
          callout: `Re-proposed tip #${ctx.blockRound} won over 2/3 approval. Tail-fork prevented.`,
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
        eyebrow: isLeader ? 'ROUND LEADER · STAKE ROTATION' : 'VALIDATOR · 2-HOP CHUNK RELAY',
        title: `${validator.name} (${validator.stake}% Stake)`,
        badge: isFaulty ? 'STALLED' : isLeader ? 'LEADER' : 'ACTIVE',
        badgeTone: isFaulty ? 'danger' : isLeader ? 'accent' : 'positive',
        explainer: isFaulty
          ? `${validator.name} was chosen as leader for round #${ctx.round} but sent no block chunks, letting the ${ROUND_TIMEOUT_MS}ms timeout fire.`
          : isLeader
            ? `${validator.name} leads round #${ctx.round} via stake-weighted leader rotation, encoding up to ${PROPOSAL_TX_LIMIT.toLocaleString()} transactions into ${RAPTORCAST_REDUNDANCY}x chunks over ${RAPTORCAST_HOPS} hops.`
            : `${validator.name} holds ${validator.stake}% stake, relays 2-hop block chunks, and signs ${ctx.mode === 'timeout-tc' ? 'timeout' : ctx.mode === 'nec-recovery' ? 'no-endorsement' : 'approval'} votes.`,
        rows: [
          { label: 'Validator Stake', value: `${validator.stake} / ${TOTAL_VALIDATOR_STAKE}` },
          { label: 'Round Role', value: isLeader ? `Proposer (Round #${ctx.round})` : 'Relay + Voter' },
          { label: 'Leader Selection', value: 'Stake-Weighted Leader Rotation' },
          { label: 'Chunk Relay', value: `${RAPTORCAST_REDUNDANCY}x · ${RAPTORCAST_HOPS}-hop relay` },
          {
            label: 'Status',
            value: isFaulty ? 'Silent (timeout triggered)' : 'Healthy & synced',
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
          ? `Validators watch for stalled leaders. Once over 1/3 stake (${honestThreshold}%) times out, the rest follow until over 2/3 (${quorumThreshold}%) signs a Timeout proof.`
          : ctx.mode === 'nec-recovery'
            ? `When the previous tip is missing, validators promise not to endorse it until over 2/3 stake (${quorumThreshold}%) signs a No-Endorsement proof.`
            : `Validators verify the previous approval and vote for round #${ctx.round}. Crossing over 2/3 stake (${quorumThreshold}%) seals a Majority Approval.`,
      rows: [
        {
          label: 'Trigger Threshold (> 1/3)',
          value: `${currentHonestStake}% / ${honestThreshold}% stake`,
          tone: honestReached ? 'positive' : 'neutral',
        },
        {
          label: 'Majority Approval (> 2/3)',
          value: `${currentQuorumStake}% / ${quorumThreshold}% stake`,
          tone: quorumReached ? 'positive' : 'warning',
        },
        {
          label: 'Round Pace',
          value: ctx.skipVotePace
            ? 'Fast recovery (skips 300ms wait)'
            : `${VOTE_PACE_MS}ms target`,
          tone: ctx.skipVotePace ? 'accent' : 'neutral',
        },
        {
          label: 'Round Timeout',
          value: `${computeRoundTimeoutMs(DELTA_MS, VOTE_PACE_MS, LOCAL_PROCESSING_MS)}ms`,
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
          ? `Re-propose Tip B(${ctx.blockRound}) with timeout proof`
          : ctx.mode === 'nec-recovery'
            ? `Missing tip cleared · Fresh block #${ctx.round}`
            : `Block B(${ctx.round}) · #${ctx.seqNum}`;

    const cardTags: readonly ProtocolTier1Tag[] =
      ctx.mode === 'timeout-tc'
        ? [
            { text: 'STALLED', tone: 'danger' },
            { text: `${ROUND_TIMEOUT_MS}ms TIMEOUT`, tone: 'warning' },
            { text: 'TC PENDING', tone: 'warning' },
          ]
        : ctx.mode === 'tail-fork-repropose'
          ? [
              { text: `TIP #${ctx.blockRound}`, tone: 'accent' },
              { text: 'FAST VOTE', tone: 'positive' },
              { text: 'TIMEOUT PROOF', tone: 'accent' },
            ]
          : ctx.mode === 'nec-recovery'
            ? [
                { text: 'NO-ENDORSE', tone: 'danger' },
                { text: 'NEC > 2/3', tone: 'positive' },
                { text: `PREV #${ctx.parentQcRound}`, tone: 'accent' },
              ]
            : [
                { text: `${RAPTORCAST_REDUNDANCY}x CHUNKS`, tone: 'accent' },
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
      eyebrow: 'TIER 1 · PROPOSAL & 2-HOP RELAY',
      title: cardHeadline,
      badge: sealLabel,
      badgeTone: sealTone,
      explainer:
        ctx.mode === 'timeout-tc'
          ? `Leader ${leader.name} sent no chunks in round #${ctx.round}. Validators wait up to ${ROUND_TIMEOUT_MS}ms unless over 1/3 timeouts trigger early recovery.`
          : ctx.mode === 'tail-fork-repropose'
            ? `The timeout proof points to surviving block #${ctx.blockRound}. Since ${leader.name} holds it, MonadBFT requires re-proposing it immediately in round #${ctx.round}.`
            : ctx.mode === 'nec-recovery'
              ? `The block tip from the timeout proof never arrived. ${leader.name} gathered over 2/3 No-Endorsement signatures before proposing fresh block #${ctx.round}.`
              : `${leader.name} encoded ${ctx.profile.txCount.toLocaleString()} transactions (${ctx.profile.gasMillions}M / ${PROPOSAL_GAS_LIMIT / 1_000_000}M gas, ${ctx.profile.payloadMb.toFixed(2)}MB / ${(PROPOSAL_BYTE_LIMIT / 1_000_000).toFixed(1)}MB) at ${RAPTORCAST_REDUNDANCY}x redundancy.`,
      rows: [
        { label: 'Proposal Round', value: `Round #${ctx.round}` },
        { label: 'Block Round', value: `Block #${ctx.blockRound}` },
        { label: 'Parent QC Round', value: `QC(${ctx.parentQcRound})` },
        {
          label: 'Recovery Path',
          value:
            ctx.recoveryAction === 'REPROPOSE_TIP'
              ? 'Re-propose surviving tip'
              : ctx.recoveryAction === 'FRESH_WITH_NEC'
                ? 'Fresh block after No-Endorsement proof'
                : ctx.recoveryAction === 'AWAIT_NEC'
                  ? 'Waiting for No-Endorsement proof'
                  : 'Normal fresh block',
        },
        {
          label: 'Block Limits',
          value: `${PROPOSAL_TX_LIMIT.toLocaleString()} tx · ${PROPOSAL_GAS_LIMIT / 1_000_000}M gas · ${(PROPOSAL_BYTE_LIMIT / 1_000_000).toFixed(1)}MB`,
        },
        { label: 'Epoch Schedule', value: `${EPOCH_LENGTH.toLocaleString()} rounds · ${EPOCH_START_DELAY.toLocaleString()} delay` },
      ],
      references: [
        MONAD_REFS.chainParamsLatest,
        MONAD_REFS.raptorCastPartition,
        MONAD_REFS.highExtendRank,
      ],
    };

    return {
      title: '1 · Proposal & 2-Hop Chunk Relay',
      timing: `0–${Math.round(ctx.profile.realDurationMs * 0.25)}ms`,
      subtitle: `${leader.name} · ${RAPTORCAST_REDUNDANCY}x erasure-coded 2-hop relay`,
      active: activePhaseIndex === 0,
      chartTitle: '2-Hop Chunk Relay',
      chartRightLabel: `Chain ${MONAD_MAINNET_CHAIN_ID}`,
      stepBars,
      cardHeadline,
      cardTags,
      cardFooter: ctx.skipVotePace
        ? `After a timeout, fast voting skips ${VOTE_PACE_MS}ms pace`
        : `${VOTE_PACE_MS}ms round target · ${ROUND_TIMEOUT_MS}ms timeout`,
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
        ? 'Timeout Trigger (> 1/3 stake)'
        : isNec
          ? 'Missing-Tip Lock (> 1/3 stake)'
          : 'Initial Vote Support (> 1/3 stake)',
      valueText: `${currentHonestStake}% (need ${honestThreshold}%)`,
      fillPct: currentHonestStake,
      thresholdPct: honestThreshold,
      thresholdLabel: `> 1/3 (${honestThreshold}%)`,
      tone: honestReached
        ? isTimeout
          ? 'warning'
          : 'positive'
        : 'neutral',
    };

    const bottomMeter: ProtocolMeter = {
      label: isTimeout
        ? 'Timeout proof (> 2/3 stake)'
        : isNec
          ? 'No-Endorsement proof (> 2/3 stake)'
          : 'Majority Approval (> 2/3 stake)',
      valueText: `${currentQuorumStake}% (need ${quorumThreshold}%)`,
      fillPct: currentQuorumStake,
      thresholdPct: quorumThreshold,
      thresholdLabel: `> 2/3 (${quorumThreshold}%)`,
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
      eyebrow: 'TIER 2 · VOTING & TIMEOUT WATCH',
      title: isTimeout
        ? `Round Timeout (${ROUND_TIMEOUT_MS}ms)`
        : isNec
          ? 'Missing-Tip Recovery Proof'
          : `Majority Approval for Round #${ctx.round}`,
      badge: quorumReached
        ? isTimeout
          ? 'TC SEALED'
          : isNec
            ? 'NEC SEALED'
            : 'APPROVED'
        : 'GATHERING',
      badgeTone: quorumReached ? (isTimeout ? 'warning' : 'positive') : 'accent',
      explainer: isTimeout
        ? `When a leader stalls, validators time out after ${ROUND_TIMEOUT_MS}ms. Once over 1/3 stake (${honestThreshold}%) times out, the rest follow until over 2/3 (${quorumThreshold}%) signs a Timeout proof.`
        : isNec
          ? `Validators that never received the previous tip promise not to endorse it. Once over 2/3 stake (${quorumThreshold}%) agrees, the missing tip can safely be skipped.`
          : `MonadBFT needs over 1/3 stake (${honestThreshold}%) to trigger recovery signals and over 2/3 stake (${quorumThreshold}%) for a Majority Approval.`,
      rows: [
        {
          label: 'Trigger Support (> 1/3)',
          value: `${currentHonestStake}% / ${honestThreshold}% (${honestReached ? 'Reached' : 'Waiting'})`,
          tone: honestReached ? 'positive' : 'neutral',
        },
        {
          label: 'Majority Approval (> 2/3)',
          value: `${currentQuorumStake}% / ${quorumThreshold}% (${quorumReached ? 'Reached' : 'Waiting'})`,
          tone: quorumReached ? 'positive' : 'warning',
        },
        {
          label: 'Chunk Delivery',
          value:
            parcelState === 'withheld'
              ? 'Missing (leader stalled)'
              : `${ctx.profile.payloadMb.toFixed(2)}MB · ${RAPTORCAST_REDUNDANCY}x chunks (${parcelState})`,
          tone: parcelState === 'withheld' ? 'danger' : 'positive',
        },
        {
          label: 'Round Timeout',
          value: `${ROUND_TIMEOUT_MS}ms (${VOTE_PACE_MS}ms target + network buffer)`,
        },
      ],
      meter: {
        label: 'Majority Approval (> 2/3)',
        valueText: `${currentQuorumStake}% / ${quorumThreshold}%`,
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
          text: isTimeout ? 'AMPLIFY' : isNec ? 'LOCKED' : '> 1/3 OK',
          tone: (isTimeout ? 'warning' : 'positive') as FrameTone,
        }
      : undefined;

    const bottomBadge = quorumReached
      ? {
          text: isTimeout ? 'TC SEAL' : isNec ? 'NEC SEAL' : 'APPROVED',
          tone: (isTimeout ? 'warning' : 'positive') as FrameTone,
        }
      : undefined;

    return {
      title: '2 · Voting & Timeout Watch',
      timing: `${Math.round(ctx.profile.realDurationMs * 0.25)}–${Math.round(ctx.profile.realDurationMs * 0.75)}ms`,
      subtitle: isTimeout
        ? `Over 1/3 trigger -> Over 2/3 Timeout proof (${ROUND_TIMEOUT_MS}ms)`
        : isNec
          ? 'Missing tip confirmed -> Over 2/3 No-Endorsement proof'
          : `Over 2/3 stake approves (${VOTE_PACE_MS}ms target)`,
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
        label: '2-Round Consecutive Finality',
        valueText:
          ctx.mode === 'timeout-tc'
            ? `Timeout in round #${ctx.round}`
            : isConsecutive
              ? `Back-to-back (#${ctx.parentQcRound} then #${ctx.round})`
              : `Gap after #${ctx.parentQcRound} (waiting)`,
        fillPct: commitPct,
        thresholdPct: 100,
        thresholdLabel: '2 rounds',
        tone:
          isConsecutive && commitStageActive
            ? 'positive'
            : ctx.mode === 'timeout-tc' || ctx.mode === 'non-consecutive-pause'
              ? 'warning'
              : 'accent',
      },
      {
        label: `Deferred Execution (${EXECUTION_DELAY} blocks behind)`,
        valueText: `Block #${ctx.executedSeqNum} settled inside #${ctx.seqNum}`,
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
      eyebrow: 'TIER 3 · 2-ROUND FINALITY & TIE-BREAK',
      title: `2-Round Finality & Tip Protection (Round #${ctx.round})`,
      badge: sealLabel,
      badgeTone: sealTone,
      explainer:
        ctx.mode === 'non-consecutive-pause'
          ? `Finality needs two approvals in consecutive rounds. Here round #${ctx.round} builds on round #${ctx.parentQcRound} after a gap, so finality pauses for one round.`
          : ctx.mode === 'tail-fork-repropose'
            ? `When ranking timeout tips, newer rounds win and confirmed blocks beat unconfirmed tips on ties. Here block #${ctx.blockRound} ranked above #${ctx.parentQcRound}, forcing re-proposal so it could not be dropped.`
            : ctx.mode === 'nec-recovery'
              ? `Because the missing tip never arrived, over 2/3 stake signed a No-Endorsement proof, clearing a fresh block on confirmed round #${ctx.parentQcRound}.`
              : `Two consecutive majority approvals (round #${ctx.parentQcRound} then #${ctx.round}) finalize block #${ctx.parentQcRound} in ~600ms while execution settles block #${ctx.executedSeqNum}.`,
      rows: [
        {
          label: 'Finalized Block',
          value:
            ctx.committableAtEnd === null
              ? 'None (paused or skipped round)'
              : `Block #${ctx.committableAtEnd}`,
          tone: ctx.committableAtEnd === null ? 'warning' : 'positive',
        },
        {
          label: 'HighExtend Winner',
          value: `${winningExtend.kind}(${winningExtend.round})`,
          tone: 'accent',
        },
        {
          label: 'Recovery Path',
          value:
            ctx.recoveryAction === 'REPROPOSE_TIP'
              ? 'Re-propose surviving tip'
              : ctx.recoveryAction === 'FRESH_WITH_NEC'
                ? 'Fresh block after No-Endorsement proof'
                : ctx.recoveryAction === 'AWAIT_NEC'
                  ? 'Waiting for No-Endorsement proof'
                  : 'Normal fresh block',
        },
        {
          label: 'Settled Execution Block',
          value: `Block #${ctx.executedSeqNum} (${EXECUTION_DELAY} blocks behind)`,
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
      title: '3 · 2-Round Finality & Recovery Graph',
      timing: `${Math.round(ctx.profile.realDurationMs * 0.75)}–${ctx.profile.realDurationMs}ms`,
      subtitle:
        isConsecutive
          ? `Two consecutive approvals finalize in ~600ms`
          : `Tie-break prefers confirmed blocks over unconfirmed tips`,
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
      graphTitle: '2-Round Finality & Recovery',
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
            ? `Round #${rec.round} timed out at ${ROUND_TIMEOUT_MS}ms. The timeout proof preserved the highest block tip without losing earlier confirmed blocks.`
            : effectiveStatus === 'FINALIZED'
              ? `Block #${rec.round} earned two consecutive majority approvals and is permanently finalized.`
              : `Block #${rec.round} earned over 2/3 approval and awaits one more consecutive round to finalize.`,
          rows: [
            { label: 'Round', value: `Round #${rec.round}` },
            { label: 'Block Round', value: `Block #${rec.blockRound}` },
            { label: 'Previous Approval', value: `Round #${rec.parentQcRound}` },
            { label: 'Status', value: effectiveStatus, tone },
            { label: 'Settled Execution', value: `Block #${rec.executedSeqNum}` },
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
          eyebrow: 'MISSING-TIP BRANCH',
          title: `Unavailable Tip #${ctx.round - 1} · Skipped`,
          badge: 'NO-ENDORSE',
          badgeTone: 'danger',
          explainer:
            'This block tip appeared in the timeout proof, but its body never reached the next leader. Over 2/3 stake signed a No-Endorsement proof so it can be safely skipped.',
          rows: [
            { label: 'Safety Lock', value: 'Validators promised not to endorse' },
            { label: 'Proof', value: 'No-Endorsement proof (> 2/3 stake)' },
            { label: 'Next Step', value: 'Fresh block on last confirmed round' },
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
          { label: 'Proposal Round', value: `Round #${ctx.round}` },
          { label: 'Block Round', value: `Block #${ctx.blockRound}` },
          { label: 'Previous Approval', value: `Round #${ctx.parentQcRound}` },
          {
            label: 'Finalized Block',
            value:
              ctx.committableAtEnd === null
                ? 'None'
                : `Block #${ctx.committableAtEnd}`,
          },
          {
            label: 'Recovery Path',
            value:
              ctx.recoveryAction === 'REPROPOSE_TIP'
                ? 'Re-propose surviving tip'
                : ctx.recoveryAction === 'FRESH_WITH_NEC'
                  ? 'Fresh block after No-Endorsement proof'
                  : ctx.recoveryAction === 'AWAIT_NEC'
                    ? 'Waiting for No-Endorsement proof'
                    : 'Normal fresh block',
          },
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
              ? `Round #${rec.round} ended in a ${ROUND_TIMEOUT_MS}ms Timeout proof without advancing the block number.`
              : `Round #${rec.round} produced block #${rec.seqNum} (${rec.txCount.toLocaleString()} tx) and settled execution results from block #${rec.executedSeqNum}.`,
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
        label: `Block #${targetSeq}`,
        badge: stageBadge,
        tone,
        pips,
        meta:
          offset === EXECUTION_DELAY
            ? `settled ${EXECUTION_DELAY} blocks behind`
            : offset === 0
              ? `includes #${ctx.executedSeqNum}`
              : `${offset} blocks behind`,
        inspect: {
          id: `inspect-exec-seq-${targetSeq}`,
          eyebrow: `DEFERRED EXECUTION · ${EXECUTION_DELAY} BLOCKS BEHIND`,
          title: `Execution Pipeline · Block #${targetSeq}`,
          badge: stageBadge,
          badgeTone: tone,
          explainer: isExecuted
            ? `Transactions for block #${targetSeq} finished executing ${EXECUTION_DELAY} blocks behind consensus and are now sealed inside block #${ctx.seqNum}.`
            : `Consensus orders block #${targetSeq} ahead of execution so nodes get a full ${EXECUTION_DELAY}-block window to run transactions in parallel.`,
          rows: [
            { label: 'Block Number', value: `#${targetSeq}` },
            { label: 'Head Block', value: `#${ctx.seqNum}` },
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
      title: `4 · Finalized Chain & Deferred Execution (${EXECUTION_DELAY} Blocks Behind)`,
      subtitle: `Transactions finish executing ${EXECUTION_DELAY} blocks behind consensus (#${ctx.executedSeqNum} settled inside #${ctx.seqNum})`,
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
