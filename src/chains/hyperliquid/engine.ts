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
  ACTIVE_VALIDATOR_SET_SIZE,
  AVG_ROUND_MS,
  EPOCH_APPROX_MINUTES,
  EPOCH_ROUNDS,
  HYPEREVM_BIG_BLOCK_GAS,
  HYPEREVM_BIG_BLOCK_MS,
  HYPEREVM_SMALL_BLOCK_GAS,
  HYPEREVM_SMALL_BLOCK_MS,
  HYPERLIQUID_ACCENT,
  HYPERLIQUID_CHAIN_ID,
  HYPERLIQUID_FORK_NAME,
  HYPERLIQUID_GUIDE,
  HYPERLIQUID_REFS,
  HYPERLIQUID_SPEC,
  HYPERLIQUID_VALIDATORS,
  ILLUSTRATIVE_RTT_MS,
  ILLUSTRATIVE_TIMEOUT_MS,
  MEDIAN_E2E_LATENCY_MS,
  P99_E2E_LATENCY_MS,
  PEAK_ORDERS_PER_SEC,
  QUARTER_DURATION_MS,
  SELF_DELEGATION_HYPE,
  SELF_DELEGATION_LOCK_DAYS,
  TOTAL_VALIDATOR_STAKE,
  VISUAL_DURATION_MS,
} from './constants.ts';
import {
  computeResponsiveRoundMs,
  evaluateHeartbeatJail,
  evaluateTwoChainCommit,
  hasHyperQuorum,
  hyperQuorumThreshold,
  nextExecutionHeight,
  selectStakeWeightedProposerIndex,
  triggeredHyperEvmBlocks,
  type HyperEvmBlockTriggers,
} from './rules.ts';
import {
  HYPERLIQUID_MODE_PROFILES,
  HYPERLIQUID_SCENARIOS,
  isHyperliquidScenarioId,
  resolveHyperliquidModeForRound,
  type HyperliquidModeProfile,
  type HyperliquidRoundMode,
  type HyperliquidScenarioId,
} from './scenarios.ts';

export type HyperliquidHistoryStatus =
  | 'COMMITTED'
  | 'CHILD_QC'
  | 'TC_JAILED'
  | 'LATENCY_QC'
  | 'DUAL_EVM'
  | 'GAP_QC';

export interface HyperliquidRoundRecord {
  readonly round: number;
  readonly executionHeight: number;
  readonly proposerIndex: number;
  readonly mode: HyperliquidRoundMode;
  readonly status: HyperliquidHistoryStatus;
  readonly qcFormed: boolean;
  readonly tcFormed: boolean;
  readonly jailedProposerIndex: number | null;
  readonly childQcRound: number;
  readonly committedRound: number | null;
  readonly roundDurationMs: number;
  readonly txCount: number;
  readonly evmTriggers: HyperEvmBlockTriggers;
}

interface HyperliquidRoundContext {
  readonly round: number;
  readonly currentHeight: number;
  readonly nextHeight: number;
  readonly epoch: number;
  readonly proposerIndex: number;
  readonly mode: HyperliquidRoundMode;
  readonly profile: HyperliquidModeProfile;
  readonly roundDurationMs: number;
  readonly prevL1TimeMs: number;
  readonly nextL1TimeMs: number;
  readonly evmTriggers: HyperEvmBlockTriggers;
  readonly childQcRound: number;
  readonly committedAtEnd: number | null;
  readonly jailWillTrigger: boolean;
  readonly activeValidatorCount: number;
}

const DEFAULT_SEED = 999;
const INITIAL_ROUND = 42_104;
const INITIAL_EXECUTION_HEIGHT = 39_820;
const INITIAL_L1_TIME_MS = 12_950;
const DUAL_EVM_START_L1_TIME_MS = 59_960;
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

function buildPhases(
  profile: HyperliquidModeProfile,
  roundDurationMs: number,
): readonly ProtocolPhase[] {
  const q1End = Math.round(roundDurationMs * 0.25);
  const q2End = Math.round(roundDurationMs * 0.5);
  const q3End = Math.round(roundDurationMs * 0.75);

  if (profile.mode === 'timeout-jail') {
    return [
      {
        id: 'HL_Q1_STALL',
        stepLabel: '1 · Missed Block',
        shortLabel: 'Missed',
        startMs: 0,
        endMs: QUARTER_DURATION_MS,
        realTimeRange: `0–${q1End}ms`,
        plainEnglish:
          'The scheduled stake-weighted leader fails to propose a block and stops answering validator health checks.',
      },
      {
        id: 'HL_Q2_HEARTBEAT',
        stepLabel: '2 · Health Check',
        shortLabel: 'No Reply',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          'Active validators see missed health-check replies and flag the node as unresponsive.',
      },
      {
        id: 'HL_Q3_TC_JAIL',
        stepLabel: '3 · >2/3 Timeout & Jail',
        shortLabel: 'Timeout',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'More than 2/3 of staked HYPE seals a timeout certificate and votes to jail the silent validator (no auto-slashing).',
      },
      {
        id: 'HL_Q4_EMPTY',
        stepLabel: '4 · Empty Round',
        shortLabel: 'H Flat',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${roundDurationMs}ms`,
        plainEnglish:
          'The consensus round moves on while execution height stays flat (0 transactions) and the active set drops to 26/27 until the node self-unjails.',
      },
    ];
  }

  if (profile.mode === 'clob-burst') {
    return [
      {
        id: 'HL_Q1_CLOB_PROPOSE',
        stepLabel: '1 · Orderbook Wave',
        shortLabel: 'Propose',
        startMs: 0,
        endMs: QUARTER_DURATION_MS,
        realTimeRange: `0–${q1End}ms`,
        plainEnglish:
          'The leader packs a 200k orders/sec burst into the block and runs on-chain orderbook matching.',
      },
      {
        id: 'HL_Q2_LTHASH_VOTE',
        stepLabel: '2 · Check State Hash',
        shortLabel: 'Vote',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          'Validators match every fill identically, check the state hash, and broadcast their approval votes.',
      },
      {
        id: 'HL_Q3_QC',
        stepLabel: '3 · >2/3 Approval',
        shortLabel: 'Approved',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'More than 2/3 of staked HYPE approves the block immediately with zero fixed-slot delay.',
      },
      {
        id: 'HL_Q4_COMMIT',
        stepLabel: '4 · 2-Step Lock',
        shortLabel: 'Locked',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${roundDurationMs}ms`,
        plainEnglish:
          'Two consecutive validator confirmations permanently lock the block and advance execution height.',
      },
    ];
  }

  if (profile.mode === 'latency-adapt') {
    return [
      {
        id: 'HL_Q1_WAN_PROPOSE',
        stepLabel: '1 · Slower Network',
        shortLabel: 'Propose',
        startMs: 0,
        endMs: QUARTER_DURATION_MS,
        realTimeRange: `0–${q1End}ms`,
        plainEnglish:
          'Cross-region lag lifts average round-trip time to ~83ms as the leader broadcasts the block proposal.',
      },
      {
        id: 'HL_Q2_STRETCH_VOTE',
        stepLabel: '2 · Pacing Adapts',
        shortLabel: 'Vote RTT',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          'Consensus stretches smoothly to match real network speed while health checks confirm validators are still online.',
      },
      {
        id: 'HL_Q3_RESP_QC',
        stepLabel: '3 · Approved ~250ms',
        shortLabel: 'Approved',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'Crossing > 2/3 staked HYPE seals approval in ~250ms — still well under the 350ms timeout ceiling.',
      },
      {
        id: 'HL_Q4_COMMIT',
        stepLabel: '4 · Zero Reorg',
        shortLabel: 'Locked',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${roundDurationMs}ms`,
        plainEnglish:
          'Two consecutive validator confirmations permanently lock the block without tripping a timeout.',
      },
    ];
  }

  if (profile.mode === 'hyperevm-dual') {
    return [
      {
        id: 'HL_Q1_UNIFIED',
        stepLabel: '1 · Core + EVM',
        shortLabel: 'Propose',
        startMs: 0,
        endMs: QUARTER_DURATION_MS,
        realTimeRange: `0–${q1End}ms`,
        plainEnglish:
          'The leader runs on-chain orderbook matching alongside the unified EVM state as the clock hits a 60-second mark.',
      },
      {
        id: 'HL_Q2_BOUNDARY',
        stepLabel: '2 · 1s & 60s Tick',
        shortLabel: 'Dual EVM',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          'Crossing the 1s and 60s marks triggers both a Small (3M gas) and an opt-in Big (30M gas) HyperEVM block.',
      },
      {
        id: 'HL_Q3_QC',
        stepLabel: '3 · >2/3 Approval',
        shortLabel: 'Approved',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'Validators check the unified orderbook + HyperEVM state hash and cast approval votes.',
      },
      {
        id: 'HL_Q4_DUAL_FINAL',
        stepLabel: '4 · Dual Lock',
        shortLabel: 'Locked',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${roundDurationMs}ms`,
        plainEnglish:
          'Two consecutive validator confirmations permanently lock orderbook fills plus both Small and Big HyperEVM blocks together.',
      },
    ];
  }

  return [
    {
      id: 'HL_Q1_PROPOSE',
      stepLabel: '1 · Propose & Match',
      shortLabel: 'Propose',
      startMs: 0,
      endMs: QUARTER_DURATION_MS,
      realTimeRange: `0–${q1End}ms`,
      plainEnglish:
        'A stake-weighted leader proposes the block, runs on-chain orderbook matching, and computes the state hash.',
    },
    {
      id: 'HL_Q2_VOTE',
      stepLabel: '2 · Vote & Check',
      shortLabel: 'Vote',
      startMs: QUARTER_DURATION_MS,
      endMs: QUARTER_DURATION_MS * 2,
      realTimeRange: `${q1End}–${q2End}ms`,
      plainEnglish:
        'The 27 active validators verify the previous approval, check the state hash, and exchange validator health checks.',
    },
    {
      id: 'HL_Q3_QC',
      stepLabel: '3 · >2/3 Approval',
      shortLabel: 'Approved',
      startMs: QUARTER_DURATION_MS * 2,
      endMs: QUARTER_DURATION_MS * 3,
      realTimeRange: `${q2End}–${q3End}ms`,
      plainEnglish:
        'Crossing strictly > 2/3 staked HYPE (67+ of 100) seals validator approval immediately with no fixed slot timer.',
    },
    {
      id: 'HL_Q4_COMMIT',
      stepLabel: '4 · 2-Step Lock',
      shortLabel: 'Finalize',
      startMs: QUARTER_DURATION_MS * 3,
      endMs: VISUAL_DURATION_MS,
      realTimeRange: `${q3End}–${roundDurationMs}ms`,
      plainEnglish:
        'Two consecutive validator confirmations permanently lock the block with zero reorgs.',
    },
  ];
}

function createInitialHistory(seed: number): HyperliquidRoundRecord[] {
  const r1 = INITIAL_ROUND - 3;
  const r2 = INITIAL_ROUND - 2;
  const r3 = INITIAL_ROUND - 1;
  const h1 = INITIAL_EXECUTION_HEIGHT - 2;
  const h2 = INITIAL_EXECUTION_HEIGHT - 1;
  const h3 = INITIAL_EXECUTION_HEIGHT;

  return [
    {
      round: r1,
      executionHeight: h1,
      proposerIndex: selectStakeWeightedProposerIndex(r1, seed),
      mode: 'optimistic-fast',
      status: 'COMMITTED',
      qcFormed: true,
      tcFormed: false,
      jailedProposerIndex: null,
      childQcRound: r1 - 1,
      committedRound: r1 - 2,
      roundDurationMs: AVG_ROUND_MS,
      txCount: 1_910,
      evmTriggers: { smallBlock: false, bigBlock: false },
    },
    {
      round: r2,
      executionHeight: h2,
      proposerIndex: selectStakeWeightedProposerIndex(r2, seed),
      mode: 'optimistic-fast',
      status: 'CHILD_QC',
      qcFormed: true,
      tcFormed: false,
      jailedProposerIndex: null,
      childQcRound: r1,
      committedRound: r1 - 1,
      roundDurationMs: AVG_ROUND_MS,
      txCount: 2_140,
      evmTriggers: { smallBlock: true, bigBlock: false },
    },
    {
      round: r3,
      executionHeight: h3,
      proposerIndex: selectStakeWeightedProposerIndex(r3, seed),
      mode: 'optimistic-fast',
      status: 'CHILD_QC',
      qcFormed: true,
      tcFormed: false,
      jailedProposerIndex: null,
      childQcRound: r2,
      committedRound: r1,
      roundDurationMs: AVG_ROUND_MS,
      txCount: 1_760,
      evmTriggers: { smallBlock: false, bigBlock: false },
    },
  ];
}

function statusBadgeForRecord(status: HyperliquidHistoryStatus): {
  readonly badge: string;
  readonly tone: FrameTone;
} {
  switch (status) {
    case 'COMMITTED':
      return { badge: '2-CHAIN', tone: 'positive' };
    case 'CHILD_QC':
      return { badge: 'QC', tone: 'accent' };
    case 'TC_JAILED':
      return { badge: 'TC·JAIL', tone: 'danger' };
    case 'LATENCY_QC':
      return { badge: 'RTT QC', tone: 'warning' };
    case 'DUAL_EVM':
      return { badge: '1s+60s', tone: 'positive' };
    case 'GAP_QC':
      return { badge: 'GAP QC', tone: 'warning' };
  }
}

export class HyperliquidSimulation implements ProtocolEngine {
  readonly chainId = HYPERLIQUID_CHAIN_ID;
  readonly scenarios: readonly ProtocolScenario[] = HYPERLIQUID_SCENARIOS;

  private scenarioId: HyperliquidScenarioId;
  private readonly seed: number;
  private round: number;
  private executionHeight: number;
  private l1TimeMs: number;
  private cycleIndex: number;
  private visualTimeMs: number;
  private emittedMask: number;
  private jailedValidatorIndex: number | null;
  private jailCooldownRounds: number;
  private history: HyperliquidRoundRecord[];

  constructor(
    initialScenario: HyperliquidScenarioId = 'live-loop',
    seed: number = DEFAULT_SEED,
  ) {
    this.scenarioId = initialScenario;
    this.seed = seed;
    this.round = INITIAL_ROUND;
    this.executionHeight = INITIAL_EXECUTION_HEIGHT;
    this.l1TimeMs =
      initialScenario === 'hyperevm-dual'
        ? DUAL_EVM_START_L1_TIME_MS
        : INITIAL_L1_TIME_MS;
    this.cycleIndex = 0;
    this.visualTimeMs = 0;
    this.emittedMask = 0;
    this.jailedValidatorIndex = null;
    this.jailCooldownRounds = 0;
    this.history = createInitialHistory(seed);
  }

  getScenarioId(): HyperliquidScenarioId {
    return this.scenarioId;
  }

  getRound(): number {
    return this.round;
  }

  getExecutionHeight(): number {
    return this.executionHeight;
  }

  getL1TimeMs(): number {
    return this.l1TimeMs;
  }

  getJailedValidatorIndex(): number | null {
    return this.jailedValidatorIndex;
  }

  setScenario(scenarioId: string): ProtocolFrame {
    const resolved: HyperliquidScenarioId = isHyperliquidScenarioId(scenarioId)
      ? scenarioId
      : 'live-loop';
    this.scenarioId = resolved;
    this.round = INITIAL_ROUND;
    this.executionHeight = INITIAL_EXECUTION_HEIGHT;
    this.l1TimeMs =
      resolved === 'hyperevm-dual'
        ? DUAL_EVM_START_L1_TIME_MS
        : INITIAL_L1_TIME_MS;
    this.cycleIndex = 0;
    this.visualTimeMs = 0;
    this.emittedMask = 0;
    this.jailedValidatorIndex = null;
    this.jailCooldownRounds = 0;
    this.history = createInitialHistory(this.seed);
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
    const phases = buildPhases(ctx.profile, ctx.roundDurationMs);
    const activePhaseIndex = clamp(
      Math.floor(visualMs / QUARTER_DURATION_MS),
      0,
      phases.length - 1,
    );

    const realMs = (visualMs / VISUAL_DURATION_MS) * ctx.roundDurationMs;
    const realTimeDisplay = `${formatMs(realMs)} / ${formatMs(ctx.roundDurationMs)}`;
    const quorumThreshold = hyperQuorumThreshold(TOTAL_VALIDATOR_STAKE);

    const voteProgress = progressBetween(visualMs, 2_200, 5_400);
    const livenessProgress = progressBetween(visualMs, 1_800, 4_800);
    const currentVoteStake = Math.round(
      ctx.profile.targetVoteStake * voteProgress,
    );
    const currentJailStake = Math.round(
      ctx.profile.targetJailStake * voteProgress,
    );
    const currentHeartbeatStake = Math.round(
      ctx.profile.targetHeartbeatStake * livenessProgress,
    );

    const quorumReached = hasHyperQuorum(
      currentVoteStake,
      TOTAL_VALIDATOR_STAKE,
    );
    const jailReached = evaluateHeartbeatJail(
      currentJailStake,
      TOTAL_VALIDATOR_STAKE,
    );
    const commitStageActive = visualMs >= QUARTER_DURATION_MS * 3;

    const producers = this.buildProducers(
      ctx,
      visualMs,
      quorumReached,
      jailReached,
    );
    const voters = this.buildVoters(
      ctx,
      visualMs,
      quorumReached,
      jailReached,
      currentVoteStake,
      currentJailStake,
      quorumThreshold,
    );
    const flyingPackets = this.buildFlyingPackets(ctx, visualMs);
    const tier1 = this.buildTier1(ctx, visualMs, activePhaseIndex);
    const tier2 = this.buildTier2(
      ctx,
      visualMs,
      activePhaseIndex,
      currentVoteStake,
      currentHeartbeatStake,
      currentJailStake,
      quorumReached,
      jailReached,
      quorumThreshold,
    );
    const tier3 = this.buildTier3(
      ctx,
      visualMs,
      activePhaseIndex,
      quorumReached,
      jailReached,
      commitStageActive,
    );
    const tier4 = this.buildTier4(
      ctx,
      activePhaseIndex,
      quorumReached,
      jailReached,
      commitStageActive,
    );

    const epochPosition = ctx.round % EPOCH_ROUNDS;
    const displayedActiveValidators =
      ctx.mode === 'timeout-jail' && jailReached
        ? ACTIVE_VALIDATOR_SET_SIZE - 1
        : ctx.activeValidatorCount;
    const epochLabel = `Epoch ${ctx.epoch} · ${epochPosition.toLocaleString()}/${EPOCH_ROUNDS.toLocaleString()} · ${displayedActiveValidators}/${ACTIVE_VALIDATOR_SET_SIZE} Val`;

    const roundLabel =
      ctx.profile.txCount === 0
        ? `Round #${ctx.round} · Height #${ctx.currentHeight} (empty)`
        : `Round #${ctx.round} · Height #${ctx.nextHeight}`;

    return {
      chainId: HYPERLIQUID_CHAIN_ID,
      chainName: 'Hyperliquid',
      shortName: 'HYPERLIQUID',
      forkName: HYPERLIQUID_FORK_NAME,
      mascotSpecies: 'cat',
      accent: HYPERLIQUID_ACCENT,
      roundLabel,
      epochLabel,
      visualTimeMs: visualMs,
      visualDurationMs: VISUAL_DURATION_MS,
      realTimeDisplay,
      realCadenceTag: ctx.profile.cadenceTag,
      phases,
      activePhaseIndex,
      scenarioId: this.scenarioId,
      scenarioNote: ctx.profile.note,
      meadowTitle: 'Purr Validator Set · Stake-Weighted HyperBFT',
      meadowSubtitle: `4 stake tiers (${ACTIVE_VALIDATOR_SET_SIZE} active · ${SELF_DELEGATION_HYPE.toLocaleString()} HYPE lock) · HotStuff-2`,
      producers,
      voters,
      keeperLabel: 'Purr · HyperBFT',
      keeperDefaultCallout: ctx.profile.keeperCallout,
      flyingPackets,
      tier1,
      tier2,
      tier3,
      tier4,
      guide: HYPERLIQUID_GUIDE,
      spec: HYPERLIQUID_SPEC,
    };
  }

  private buildRoundContext(): HyperliquidRoundContext {
    const mode = resolveHyperliquidModeForRound(
      this.scenarioId,
      this.cycleIndex,
    );
    const profile = HYPERLIQUID_MODE_PROFILES[mode];
    const roundDurationMs = computeResponsiveRoundMs(
      profile.networkRttMs,
      profile.stalled,
      profile.timeoutMs,
    );

    const proposerIndex = selectStakeWeightedProposerIndex(
      this.round,
      this.seed,
      this.jailedValidatorIndex,
    );
    const epoch = Math.floor(this.round / EPOCH_ROUNDS) + 1;

    const lastQcRecord = this.findLastQcRecord();
    const childQcRound =
      lastQcRecord !== null
        ? lastQcRecord.round
        : Math.max(0, this.round - profile.childQcGap);
    const childParentQcRound =
      lastQcRecord !== null ? lastQcRecord.childQcRound : childQcRound - 1;

    const committedAtEnd =
      profile.stalled || lastQcRecord === null || !lastQcRecord.qcFormed
        ? null
        : evaluateTwoChainCommit(childQcRound, this.round, childParentQcRound);

    let prevL1TimeMs = this.l1TimeMs;
    if (mode === 'hyperevm-dual') {
      const naturalTriggers = triggeredHyperEvmBlocks(
        prevL1TimeMs,
        prevL1TimeMs + roundDurationMs,
      );
      if (!naturalTriggers.bigBlock) {
        const nextBigBoundary =
          (Math.floor(prevL1TimeMs / HYPEREVM_BIG_BLOCK_MS) + 1) *
          HYPEREVM_BIG_BLOCK_MS;
        prevL1TimeMs = nextBigBoundary - Math.max(10, Math.floor(roundDurationMs * 0.6));
      }
    }
    const nextL1TimeMs = prevL1TimeMs + roundDurationMs;
    const evmTriggers = triggeredHyperEvmBlocks(prevL1TimeMs, nextL1TimeMs);

    const nextHeight = nextExecutionHeight(
      this.executionHeight,
      profile.txCount,
    );
    const jailWillTrigger = evaluateHeartbeatJail(
      profile.targetJailStake,
      TOTAL_VALIDATOR_STAKE,
    );
    const activeValidatorCount =
      this.jailedValidatorIndex === null
        ? ACTIVE_VALIDATOR_SET_SIZE
        : ACTIVE_VALIDATOR_SET_SIZE - 1;

    return {
      round: this.round,
      currentHeight: this.executionHeight,
      nextHeight,
      epoch,
      proposerIndex,
      mode,
      profile,
      roundDurationMs,
      prevL1TimeMs,
      nextL1TimeMs,
      evmTriggers,
      childQcRound,
      committedAtEnd,
      jailWillTrigger,
      activeValidatorCount,
    };
  }

  private findLastQcRecord(): HyperliquidRoundRecord | null {
    for (let i = this.history.length - 1; i >= 0; i -= 1) {
      const item = this.history[i];
      if (item !== undefined && item.qcFormed) {
        return item;
      }
    }
    return null;
  }

  private computeMaskForTime(visualMs: number): number {
    let mask = 0;
    if (visualMs >= 400) mask |= 1;
    if (visualMs >= 3_200) mask |= 2;
    if (visualMs >= 5_200) mask |= 4;
    if (visualMs >= 6_800) mask |= 8;
    return mask;
  }

  private collectMilestoneEvents(
    visualMs: number,
    out: ProtocolEvent[],
  ): void {
    const ctx = this.buildRoundContext();
    const proposer =
      HYPERLIQUID_VALIDATORS[ctx.proposerIndex] ?? HYPERLIQUID_VALIDATORS[0]!;

    if (visualMs >= 400 && (this.emittedMask & 1) === 0) {
      this.emittedMask |= 1;
      if (ctx.mode === 'timeout-jail') {
        out.push({
          id: `hl-r${ctx.round}-stall`,
          kind: 'FAULT',
          callout: `${proposer.name} missed its proposal in Round #${ctx.round} and failed validator health checks.`,
          tone: 'danger',
        });
      } else if (ctx.mode === 'clob-burst') {
        out.push({
          id: `hl-r${ctx.round}-clob`,
          kind: 'PROPOSAL',
          callout: `${proposer.name} proposed Round #${ctx.round}: ${ctx.profile.clobOrdersPerSec.toLocaleString()} orders/sec matched on-chain and hashed.`,
          tone: 'accent',
        });
      } else if (ctx.mode === 'latency-adapt') {
        out.push({
          id: `hl-r${ctx.round}-wan`,
          kind: 'PROPOSAL',
          callout: `${proposer.name} proposed Round #${ctx.round} under ~${Math.round(ctx.profile.networkRttMs)}ms network lag; round pacing stretched to ~${ctx.roundDurationMs}ms.`,
          tone: 'warning',
        });
      } else if (ctx.mode === 'hyperevm-dual') {
        out.push({
          id: `hl-r${ctx.round}-dual`,
          kind: 'PROPOSAL',
          callout: `${proposer.name} proposed unified orderbook + HyperEVM Round #${ctx.round} crossing the 60-second dual-block mark.`,
          tone: 'accent',
        });
      } else {
        out.push({
          id: `hl-r${ctx.round}-propose`,
          kind: 'PROPOSAL',
          callout: `${proposer.name} proposed Round #${ctx.round} (${ctx.profile.txCount.toLocaleString()} tx) with zero slot wait.`,
          tone: 'accent',
        });
      }
    }

    if (visualMs >= 3_200 && (this.emittedMask & 2) === 0) {
      this.emittedMask |= 2;
      if (ctx.mode === 'timeout-jail') {
        out.push({
          id: `hl-r${ctx.round}-hb-fail`,
          kind: 'TIMEOUT',
          callout: `Validator health checks timed out on ${proposer.name}; peers started a > 2/3 jail vote (no auto-slashing).`,
          tone: 'warning',
        });
      } else if (ctx.mode === 'hyperevm-dual') {
        out.push({
          id: `hl-r${ctx.round}-evm-tick`,
          kind: 'QUORUM',
          callout: `Both Small (1s / 3M gas) and Big (60s / 30M gas) HyperEVM blocks fired on the shared state hash.`,
          tone: 'accent',
        });
      } else {
        out.push({
          id: `hl-r${ctx.round}-vote`,
          kind: 'QUORUM',
          callout: `Validators checked Round #${ctx.childQcRound} approval, ran orderbook matching, and voted on the state hash.`,
          tone: 'accent',
        });
      }
    }

    if (visualMs >= 5_200 && (this.emittedMask & 4) === 0) {
      this.emittedMask |= 4;
      if (ctx.mode === 'timeout-jail') {
        out.push({
          id: `hl-r${ctx.round}-tc-jail`,
          kind: 'TIMEOUT',
          callout: `> 2/3 staked HYPE sealed a timeout for Round #${ctx.round} at ${ctx.roundDurationMs}ms and jailed ${proposer.name} out of the active 27 set.`,
          tone: 'danger',
        });
      } else {
        out.push({
          id: `hl-r${ctx.round}-qc`,
          kind: 'QUORUM',
          callout: `Validator approval (> 2/3 staked HYPE) sealed Round #${ctx.round} in ~${ctx.roundDurationMs}ms with no fixed slot timer.`,
          tone: 'positive',
        });
      }
    }

    if (visualMs >= 6_800 && (this.emittedMask & 8) === 0) {
      this.emittedMask |= 8;
      if (ctx.mode === 'timeout-jail') {
        out.push({
          id: `hl-r${ctx.round}-empty-height`,
          kind: 'FAULT',
          callout: `Empty timeout round moved Round #${ctx.round} -> #${ctx.round + 1} while execution height stayed at #${ctx.currentHeight} (0 tx).`,
          tone: 'warning',
        });
      } else if (ctx.committedAtEnd !== null) {
        out.push({
          id: `hl-r${ctx.round}-commit`,
          kind: 'FINALIZED',
          callout: `Two consecutive validator confirmations (Rounds #${ctx.childQcRound} and #${ctx.round}) permanently locked Block #${ctx.committedAtEnd}; Height -> #${ctx.nextHeight}.`,
          tone: 'positive',
        });
      } else {
        out.push({
          id: `hl-r${ctx.round}-gap`,
          kind: 'QUORUM',
          callout:
            ctx.childQcRound === ctx.round - 1
              ? `Round #${ctx.round} added the first confirmation for Block #${ctx.childQcRound}; one more consecutive round locks it permanently.`
              : `Round #${ctx.round} restored continuity after the timeout gap; two consecutive confirmations will lock Block #${ctx.round}.`,
          tone: 'warning',
        });
      }
    }
  }

  private commitCurrentRoundToHistory(): void {
    const ctx = this.buildRoundContext();

    if (ctx.committedAtEnd !== null) {
      this.history = this.history.map((entry) =>
        entry.round <= ctx.committedAtEnd! && entry.qcFormed
          ? { ...entry, status: 'COMMITTED' }
          : entry,
      );
    }

    const status: HyperliquidHistoryStatus =
      ctx.mode === 'timeout-jail'
        ? 'TC_JAILED'
        : ctx.mode === 'hyperevm-dual'
          ? 'DUAL_EVM'
          : ctx.mode === 'latency-adapt'
            ? 'LATENCY_QC'
            : ctx.committedAtEnd === null
              ? 'GAP_QC'
              : 'CHILD_QC';

    const jailedThisRound =
      ctx.mode === 'timeout-jail' && ctx.jailWillTrigger
        ? ctx.proposerIndex
        : null;

    const record: HyperliquidRoundRecord = {
      round: ctx.round,
      executionHeight: ctx.nextHeight,
      proposerIndex: ctx.proposerIndex,
      mode: ctx.mode,
      status,
      qcFormed: !ctx.profile.stalled,
      tcFormed: ctx.profile.stalled,
      jailedProposerIndex: jailedThisRound,
      childQcRound: ctx.childQcRound,
      committedRound: ctx.committedAtEnd,
      roundDurationMs: ctx.roundDurationMs,
      txCount: ctx.profile.txCount,
      evmTriggers: ctx.evmTriggers,
    };

    this.history = [...this.history, record].slice(-MAX_HISTORY);
    this.round += 1;
    this.executionHeight = ctx.nextHeight;
    this.l1TimeMs = ctx.nextL1TimeMs;

    if (jailedThisRound !== null) {
      this.jailedValidatorIndex = jailedThisRound;
      this.jailCooldownRounds = 2;
    } else if (this.jailedValidatorIndex !== null) {
      this.jailCooldownRounds -= 1;
      if (this.jailCooldownRounds <= 0) {
        this.jailedValidatorIndex = null;
      }
    }

    this.cycleIndex += 1;
    this.visualTimeMs = 0;
    this.emittedMask = 0;
  }

  private buildProducers(
    ctx: HyperliquidRoundContext,
    visualMs: number,
    quorumReached: boolean,
    jailReached: boolean,
  ): readonly ProtocolProducer[] {
    const broadcastPct = Math.round(progressBetween(visualMs, 200, 1_900) * 100);
    return HYPERLIQUID_VALIDATORS.map((validator) => {
      const isLeader = validator.index === ctx.proposerIndex;
      const isCurrentlyJailed =
        validator.index === this.jailedValidatorIndex ||
        (isLeader && ctx.mode === 'timeout-jail' && jailReached);
      const isFaulty =
        (isLeader && ctx.profile.stalled) || isCurrentlyJailed;

      const rttScale =
        ctx.profile.networkRttMs / Math.max(1, ILLUSTRATIVE_RTT_MS);
      const effectiveLatencyMs = isFaulty
        ? ctx.profile.timeoutMs
        : Math.round(validator.baseLatencyMs * rttScale);

      const metricLeft = isCurrentlyJailed
        ? 'JAILED'
        : isLeader
          ? ctx.profile.stalled
            ? 'STALLED'
            : 'PROPOSER'
          : `${validator.stake}% HYPE`;

      const metricRight = isCurrentlyJailed
        ? 'SELF-UNJAIL'
        : isFaulty
          ? 'HB MISS'
          : isLeader
            ? `${broadcastPct}% prop`
            : quorumReached
              ? `${effectiveLatencyMs}ms OK`
              : `${effectiveLatencyMs}ms EMA`;

      const barPct = isFaulty
        ? 10
        : isLeader
          ? Math.max(26, Math.round(validator.stake * 2.7))
          : Math.round(validator.stake * 2.2);

      const inspect: ProtocolInspectable = {
        id: `hl-validator-${validator.id}`,
        eyebrow: isCurrentlyJailed
          ? 'JAILED VALIDATOR · REMOVED FROM ACTIVE 27'
          : isLeader
            ? 'STAKE-WEIGHTED PROPOSER · BLOCKPROPOSE'
            : 'ACTIVE VALIDATOR · BLOCKVOTE + HEARTBEAT',
        title: `${validator.name} (${validator.stake}% Staked HYPE)`,
        badge: isCurrentlyJailed
          ? 'JAILED'
          : isFaulty
            ? 'STALLED'
            : isLeader
              ? 'LEADER'
              : 'LIVE',
        badgeTone: isFaulty ? 'danger' : isLeader ? 'accent' : 'positive',
        explainer: isCurrentlyJailed
          ? `${validator.name} was voted into jail by > 2/3 staked HYPE after failing validator health checks. It stays out of the active 27 set until it sends a self-unjail transaction (no auto-slashing).`
          : isFaulty
            ? `${validator.name} was picked to propose Round #${ctx.round} but missed its block and stopped answering validator health checks.`
            : isLeader
              ? `${validator.name} proposes Round #${ctx.round} in the 27-validator active set (${SELF_DELEGATION_HYPE.toLocaleString()} HYPE locked ${SELF_DELEGATION_LOCK_DAYS}d), running on-chain orderbook matching and updating the state hash.`
              : `${validator.name} holds ${validator.stake}% stake weight, tracks peer health checks (~${effectiveLatencyMs}ms ping), and votes on every block and state hash.`,
        rows: [
          {
            label: 'Staked HYPE Share',
            value: `${validator.stake}% of active set (${ACTIVE_VALIDATOR_SET_SIZE} validators)`,
          },
          {
            label: 'Self-Delegation Lock',
            value: `${SELF_DELEGATION_HYPE.toLocaleString()} HYPE (${SELF_DELEGATION_LOCK_DAYS}d)`,
          },
          {
            label: 'Health-Check Latency',
            value: isFaulty
              ? `>${ctx.profile.timeoutMs}ms (unresponsive)`
              : `${effectiveLatencyMs}ms`,
            tone: isFaulty
              ? 'danger'
              : effectiveLatencyMs > 50
                ? 'warning'
                : 'positive',
          },
          {
            label: 'Round Role',
            value: isCurrentlyJailed
              ? 'Jailed (await self-unjail, no auto-slash)'
              : isLeader
                ? `Round Leader (#${ctx.round})`
                : 'Voter + Health Monitor',
            tone: isFaulty ? 'danger' : 'positive',
          },
        ],
        meter: {
          label: 'Stake Weight Share',
          valueText: `${validator.stake}% of ${TOTAL_VALIDATOR_STAKE}`,
          pct: validator.stake,
          tone: isFaulty ? 'danger' : isLeader ? 'accent' : 'positive',
        },
        references: [
          HYPERLIQUID_REFS.blockPropose,
          HYPERLIQUID_REFS.heartbeat,
          HYPERLIQUID_REFS.latencyEma,
          HYPERLIQUID_REFS.validatorsDocs,
        ],
      };

      return {
        id: validator.id,
        name: validator.name,
        sublabel: isCurrentlyJailed
          ? 'Jailed · 0% vote'
          : isLeader
            ? `Leader · R#${ctx.round}`
            : validator.roleLabel,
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
    ctx: HyperliquidRoundContext,
    visualMs: number,
    quorumReached: boolean,
    jailReached: boolean,
    currentVoteStake: number,
    currentJailStake: number,
    quorumThreshold: number,
  ): ProtocolVoterGroup {
    const active = visualMs >= QUARTER_DURATION_MS * 0.8;
    const isTimeout = ctx.mode === 'timeout-jail';
    const mood: 'idle' | 'happy' | 'alert' = !active
      ? 'idle'
      : isTimeout
        ? 'alert'
        : quorumReached
          ? 'happy'
          : 'idle';

    const badgeText = isTimeout
      ? jailReached
        ? 'TC + JAIL > 2/3'
        : 'HB TIMEOUT'
      : quorumReached
        ? 'QC > 2/3'
        : 'BLOCKVOTE';

    const inspect: ProtocolInspectable = {
      id: 'hl-voters',
      eyebrow: '27 ACTIVE VALIDATORS · STRICT > 2/3 HYPE QUORUM',
      title: `HyperBFT Voting Committee (${TOTAL_VALIDATOR_STAKE} Stake Units)`,
      badge: badgeText,
      badgeTone: isTimeout
        ? 'danger'
        : quorumReached
          ? 'positive'
          : 'accent',
      explainer: isTimeout
        ? `When a leader misses its block and fails validator health checks, > 2/3 staked HYPE (${quorumThreshold} of ${TOTAL_VALIDATOR_STAKE}) seals a timeout and votes to jail the node out of the active 27 set without slashing.`
        : `Validators vote on the block and state hash as soon as a proposal arrives. Crossing strictly > 2/3 staked HYPE (${quorumThreshold} of ${TOTAL_VALIDATOR_STAKE}) immediately seals validator approval with zero fixed slot delay.`,
      rows: [
        {
          label: 'Validator Approval (> 2/3)',
          value: `${currentVoteStake} / ${quorumThreshold} stake (${quorumReached ? 'MET' : 'GATHERING'})`,
          tone: quorumReached ? (isTimeout ? 'warning' : 'positive') : 'accent',
        },
        {
          label: 'Jail Vote Stake (> 2/3)',
          value: isTimeout
            ? `${currentJailStake} / ${quorumThreshold} (${jailReached ? 'JAILED' : 'VOTING'})`
            : '0 / 67 (all peers live)',
          tone: isTimeout && jailReached ? 'danger' : 'neutral',
        },
        {
          label: 'Responsive Round Time',
          value: `~${ctx.roundDurationMs}ms (RTT ${Math.round(ctx.profile.networkRttMs)}ms)`,
        },
        {
          label: 'Slashing Policy',
          value: 'Jailing only (no automatic slashing)',
        },
      ],
      meter: {
        label: isTimeout
          ? 'Timeout & Jail Supermajority (> 2/3)'
          : 'Validator Approval (> 2/3 staked HYPE)',
        valueText: `${currentVoteStake}% (need ${quorumThreshold}%)`,
        pct: currentVoteStake,
        tone: isTimeout
          ? 'danger'
          : quorumReached
            ? 'positive'
            : 'accent',
      },
      references: [
        HYPERLIQUID_REFS.blockVote,
        HYPERLIQUID_REFS.quorumCert,
        HYPERLIQUID_REFS.timeoutCert,
        HYPERLIQUID_REFS.validatorsDocs,
      ],
    };

    return {
      title: '27 Active Validators',
      count: 4,
      badgeText,
      active,
      nodding: quorumReached && !isTimeout,
      mood,
      inspect,
    };
  }

  private buildFlyingPackets(
    ctx: HyperliquidRoundContext,
    visualMs: number,
  ): readonly ProtocolFlyingPacket[] {
    const packets: ProtocolFlyingPacket[] = [];
    const proposer =
      HYPERLIQUID_VALIDATORS[ctx.proposerIndex] ?? HYPERLIQUID_VALIDATORS[0]!;

    if (!ctx.profile.stalled) {
      const proposeProgress = progressBetween(visualMs, 150, 1_850);
      if (proposeProgress > 0.02 && proposeProgress < 0.98) {
        packets.push({
          id: `hl-pkt-prop-${ctx.round}`,
          kind: 'envelope',
          fromZone: 'producer',
          producerIndex: ctx.proposerIndex,
          toTier: 1,
          progress: proposeProgress,
          label:
            ctx.mode === 'clob-burst'
              ? 'CLOB'
              : ctx.mode === 'hyperevm-dual'
                ? 'REVM'
                : `B${ctx.round % 1000}`,
          colorKey: proposer.colorKey,
        });
      }

      const appHashProgress = progressBetween(visualMs, 600, 2_550);
      if (appHashProgress > 0.02 && appHashProgress < 0.98) {
        packets.push({
          id: `hl-pkt-lthash-${ctx.round}`,
          kind: 'parcel',
          fromZone: 'producer',
          producerIndex: ctx.proposerIndex,
          toTier: 2,
          progress: appHashProgress,
          label: ctx.mode === 'hyperevm-dual' ? 'EVM2' : 'LT#',
          colorKey: proposer.colorKey,
          blobCount: ctx.mode === 'clob-burst' ? 6 : 3,
        });
      }
    }

    const voteLabel = ctx.mode === 'timeout-jail' ? 'JAIL' : 'VOTE';
    for (let i = 0; i < HYPERLIQUID_VALIDATORS.length; i += 1) {
      const validator = HYPERLIQUID_VALIDATORS[i]!;
      if (ctx.mode === 'timeout-jail' && validator.index === ctx.proposerIndex) {
        continue;
      }
      const start = 2_000 + i * 320;
      const end = start + 1_550;
      const p = progressBetween(visualMs, start, end);
      if (p > 0.02 && p < 0.98) {
        packets.push({
          id: `hl-pkt-vote-${ctx.round}-${i}`,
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
    ctx: HyperliquidRoundContext,
    visualMs: number,
    activePhaseIndex: number,
  ): ProtocolTier1Data {
    const proposer =
      HYPERLIQUID_VALIDATORS[ctx.proposerIndex] ?? HYPERLIQUID_VALIDATORS[0]!;
    const sealed = !ctx.profile.stalled && visualMs >= 1_350;

    const stepBars: readonly ProtocolStepBar[] = HYPERLIQUID_VALIDATORS.map(
      (validator) => {
        const isLeader = validator.index === ctx.proposerIndex;
        const isSilent = isLeader && ctx.profile.stalled;
        const clobLoadFactor =
          ctx.profile.clobOrdersPerSec / Math.max(1, PEAK_ORDERS_PER_SEC);
        const pct = isSilent
          ? 8
          : ctx.mode === 'latency-adapt'
            ? clamp(Math.round(72 - validator.baseLatencyMs * 1.1), 24, 82)
            : clamp(
                Math.round(
                  validator.stake * 1.8 + clobLoadFactor * 42 + (isLeader ? 12 : 0),
                ),
                18,
                100,
              );
        return {
          label: validator.name.slice(0, 6),
          pct,
          colorKey: validator.colorKey,
          highlight: isLeader,
        };
      },
    );

    const cardHeadline =
      ctx.mode === 'timeout-jail'
        ? `${proposer.name} missed proposal · empty round`
        : ctx.mode === 'clob-burst'
          ? `Orderbook Burst · ${ctx.profile.clobOrdersPerSec.toLocaleString()} orders/s`
          : ctx.mode === 'latency-adapt'
            ? `Network lag ~${Math.round(ctx.profile.networkRttMs)}ms -> ~${ctx.roundDurationMs}ms round`
            : ctx.mode === 'hyperevm-dual'
              ? `Unified Orderbook + Small (3M) & Big (30M) EVM`
              : `Round #${ctx.round} Proposal -> Height #${ctx.nextHeight}`;

    const cardTags: readonly ProtocolTier1Tag[] =
      ctx.mode === 'timeout-jail'
        ? [
            { text: 'NO PROPOSAL', tone: 'danger' },
            { text: '0 TX', tone: 'warning' },
            { text: `${ctx.roundDurationMs}ms TIMEOUT`, tone: 'danger' },
          ]
        : ctx.mode === 'clob-burst'
          ? [
              { text: '200K ORD/S', tone: 'accent' },
              { text: 'ON-CHAIN CLOB', tone: 'positive' },
              { text: 'STATE HASH', tone: 'accent' },
            ]
          : ctx.mode === 'latency-adapt'
            ? [
                { text: 'RTT ~83ms', tone: 'warning' },
                { text: `~${ctx.roundDurationMs}ms PACED`, tone: 'warning' },
                { text: 'NO TIMEOUT', tone: 'positive' },
              ]
            : ctx.mode === 'hyperevm-dual'
              ? [
                  { text: '1s · 3M GAS', tone: 'positive' },
                  { text: '60s · 30M GAS', tone: 'accent' },
                  { text: 'OPT-IN BIG', tone: 'accent' },
                ]
              : [
                  { text: `~${ctx.roundDurationMs}ms ROUND`, tone: 'positive' },
                  { text: `${ctx.profile.txCount.toLocaleString()} TX`, tone: 'accent' },
                  { text: 'STATE HASH', tone: 'neutral' },
                ];

    const sealLabel =
      ctx.mode === 'timeout-jail'
        ? 'STALL'
        : ctx.mode === 'clob-burst'
          ? 'CLOB'
          : ctx.mode === 'hyperevm-dual'
            ? 'DUAL'
            : ctx.mode === 'latency-adapt'
              ? 'ADAPT'
              : 'PROP';

    const sealTone: FrameTone =
      ctx.mode === 'timeout-jail'
        ? 'danger'
        : ctx.mode === 'latency-adapt'
          ? 'warning'
          : 'positive';

    const inspect: ProtocolInspectable = {
      id: 'hl-tier1',
      eyebrow: 'STEP 1 · PROPOSAL & ON-CHAIN ORDERBOOK / EVM',
      title: cardHeadline,
      badge: sealLabel,
      badgeTone: sealTone,
      explainer:
        ctx.mode === 'timeout-jail'
          ? `${proposer.name} sent no proposal in Round #${ctx.round}. With zero transactions committed, execution height stays at #${ctx.currentHeight} while validators advance via timeout.`
          : `${proposer.name} proposes Round #${ctx.round}, running on-chain orderbook matching (${ctx.profile.clobOrdersPerSec.toLocaleString()} orders/sec) and checking the state hash${ctx.evmTriggers.bigBlock ? ' along with Small (1s/3M) and Big (60s/30M) HyperEVM blocks' : ''}.`,
      rows: [
        { label: 'Consensus Round', value: `Round #${ctx.round}` },
        {
          label: 'Execution Height',
          value:
            ctx.profile.txCount === 0
              ? `#${ctx.currentHeight} (unchanged · 0 tx)`
              : `#${ctx.currentHeight} -> #${ctx.nextHeight}`,
          tone: ctx.profile.txCount === 0 ? 'warning' : 'positive',
        },
        {
          label: 'Orderbook Throughput',
          value: `${ctx.profile.clobOrdersPerSec.toLocaleString()} / ${PEAK_ORDERS_PER_SEC.toLocaleString()} orders/sec`,
        },
        {
          label: 'End-to-End User Latency',
          value: `${MEDIAN_E2E_LATENCY_MS}ms median · ${P99_E2E_LATENCY_MS}ms p99`,
        },
        {
          label: 'Execution Pipeline',
          value: 'Runs on-chain orderbook matching and checks the state hash',
        },
      ],
      references: [
        HYPERLIQUID_REFS.blockPropose,
        HYPERLIQUID_REFS.appHashVote,
        HYPERLIQUID_REFS.hyperBftDocs,
      ],
    };

    return {
      title: '1 · Block Proposal & On-Chain Orderbook',
      timing: `0–${Math.round(ctx.roundDurationMs * 0.25)}ms`,
      subtitle: `${proposer.name} · ${ctx.profile.clobOrdersPerSec.toLocaleString()} ord/s · no fixed slot timer`,
      active: activePhaseIndex === 0,
      chartTitle:
        ctx.mode === 'latency-adapt'
          ? 'Peer Health Latency'
          : 'Orderbook Flow & Stake',
      chartRightLabel: `~${ctx.roundDurationMs}ms round`,
      stepBars,
      cardHeadline,
      cardTags,
      cardFooter:
        ctx.profile.txCount === 0
          ? `0 transactions -> round advances (#${ctx.round}) while execution height stays #${ctx.currentHeight}`
          : `Runs on-chain orderbook matching (${ctx.profile.txCount.toLocaleString()} tx) and checks the LtHash state hash`,
      sealLabel,
      sealTone,
      sealStamped: sealed || ctx.mode === 'timeout-jail',
      proposerMood: ctx.profile.stalled
        ? 'alert'
        : sealed
          ? 'happy'
          : 'idle',
      inspect,
    };
  }

  private buildTier2(
    ctx: HyperliquidRoundContext,
    visualMs: number,
    activePhaseIndex: number,
    currentVoteStake: number,
    currentHeartbeatStake: number,
    currentJailStake: number,
    quorumReached: boolean,
    jailReached: boolean,
    quorumThreshold: number,
  ): ProtocolTier2Data {
    const isTimeout = ctx.mode === 'timeout-jail';

    const topMeter: ProtocolMeter = {
      label: isTimeout
        ? 'Timeout Approval (> 2/3 staked HYPE)'
        : 'Validator Approval (> 2/3 staked HYPE)',
      valueText: `${currentVoteStake}/${TOTAL_VALIDATOR_STAKE} (need ${quorumThreshold})`,
      fillPct: currentVoteStake,
      thresholdPct: quorumThreshold,
      thresholdLabel: `> 2/3 (${quorumThreshold})`,
      tone: quorumReached
        ? isTimeout
          ? 'warning'
          : 'positive'
        : 'accent',
    };

    const bottomMeter: ProtocolMeter = isTimeout
      ? {
          label: 'Validator Health Check (unresponsive nodes get jailed)',
          valueText: `${currentJailStake}/${TOTAL_VALIDATOR_STAKE} jail votes (need ${quorumThreshold})`,
          fillPct: currentJailStake,
          thresholdPct: quorumThreshold,
          thresholdLabel: `> 2/3 (${quorumThreshold})`,
          tone: jailReached ? 'danger' : 'warning',
        }
      : {
          label: 'Validator Health Check (unresponsive nodes get jailed)',
          valueText: `${currentHeartbeatStake}% healthy · ~${Math.round(ctx.profile.networkRttMs)}ms ping`,
          fillPct: currentHeartbeatStake,
          thresholdPct: quorumThreshold,
          thresholdLabel: 'Live > 2/3',
          tone:
            ctx.mode === 'latency-adapt'
              ? 'warning'
              : currentHeartbeatStake >= quorumThreshold
                ? 'positive'
                : 'neutral',
        };

    const parcelState: ProtocolTier2Data['parcelState'] = ctx.profile.stalled
      ? 'withheld'
      : visualMs < 700
        ? 'none'
        : visualMs < 2_400
          ? 'arriving'
          : 'delivered';

    const inspect: ProtocolInspectable = {
      id: 'hl-tier2',
      eyebrow: 'STEP 2 · VALIDATOR APPROVAL & HEALTH CHECKS',
      title: isTimeout
        ? `Timeout & Validator Jailing (Round #${ctx.round})`
        : `Validator Approval (> 2/3 Staked HYPE · Round #${ctx.round})`,
      badge: isTimeout
        ? jailReached
          ? 'TIMEOUT + JAILED'
          : 'TIMING OUT'
        : quorumReached
          ? 'APPROVED'
          : 'VOTING',
      badgeTone: isTimeout
        ? 'danger'
        : quorumReached
          ? 'positive'
          : 'accent',
      explainer: isTimeout
        ? `Validators saw missed health-check replies from the leader. Strictly > 2/3 staked HYPE (${quorumThreshold} of ${TOTAL_VALIDATOR_STAKE}) seals a timeout (illustrative ${ILLUSTRATIVE_TIMEOUT_MS}ms ceiling) and jails the node until it self-unjails, without slashing.`
        : `HyperBFT needs strictly > 2/3 staked HYPE (${quorumThreshold} of ${TOTAL_VALIDATOR_STAKE}) to seal validator approval for Round #${ctx.round}. With no fixed slot timer, the next round starts the instant approval lands (~${ctx.roundDurationMs}ms).`,
      rows: [
        {
          label: 'Validator Approval (> 2/3)',
          value: `${currentVoteStake} > ${Math.floor((TOTAL_VALIDATOR_STAKE * 2) / 3)} (${quorumReached ? 'PASSED' : 'GATHERING'})`,
          tone: quorumReached ? 'positive' : 'accent',
        },
        {
          label: 'Validator Health Check',
          value: isTimeout
            ? `Leader silent -> jail votes ${currentJailStake}/${quorumThreshold}`
            : `${currentHeartbeatStake}% healthy · ~${Math.round(ctx.profile.networkRttMs)}ms ping`,
          tone: isTimeout ? 'danger' : 'positive',
        },
        {
          label: 'Timeout Ceiling Note',
          value: `${ILLUSTRATIVE_TIMEOUT_MS}ms (illustrative · closed-source node)`,
        },
        {
          label: 'State Hash Check',
          value:
            parcelState === 'withheld'
              ? 'Withheld (leader silent)'
              : `State hash verified (${parcelState})`,
          tone: parcelState === 'withheld' ? 'danger' : 'positive',
        },
      ],
      meter: {
        label: 'Strict > 2/3 Staked HYPE',
        valueText: `${currentVoteStake} / ${quorumThreshold}`,
        pct: currentVoteStake,
        tone: isTimeout ? 'danger' : quorumReached ? 'positive' : 'accent',
      },
      references: [
        HYPERLIQUID_REFS.quorumCert,
        HYPERLIQUID_REFS.timeoutCert,
        HYPERLIQUID_REFS.heartbeat,
        HYPERLIQUID_REFS.latencyEma,
      ],
    };

    const topBadge = quorumReached
      ? {
          text: isTimeout ? 'TIMEOUT' : 'APPROVED',
          tone: (isTimeout ? 'warning' : 'positive') as FrameTone,
        }
      : undefined;

    const bottomBadge = isTimeout
      ? jailReached
        ? { text: 'JAILED', tone: 'danger' as FrameTone }
        : undefined
      : currentHeartbeatStake >= quorumThreshold
        ? {
            text: ctx.mode === 'latency-adapt' ? 'HIGH PING' : 'ALL LIVE',
            tone: (ctx.mode === 'latency-adapt'
              ? 'warning'
              : 'positive') as FrameTone,
          }
        : undefined;

    return {
      title: '2 · Validator Approval & Health Check',
      timing: `${Math.round(ctx.roundDurationMs * 0.25)}–${Math.round(ctx.roundDurationMs * 0.75)}ms`,
      subtitle: isTimeout
        ? `Failed health check -> > 2/3 timeout & jail`
        : `Validator approval (> 2/3 staked HYPE) · ~${Math.round(ctx.profile.networkRttMs)}ms ping`,
      active: activePhaseIndex === 1 || activePhaseIndex === 2,
      topMeter,
      ...(topBadge !== undefined ? { topBadge } : {}),
      bottomMeter,
      ...(bottomBadge !== undefined ? { bottomBadge } : {}),
      parcelState,
      parcelBlobs: ctx.profile.stalled ? 0 : ctx.mode === 'clob-burst' ? 6 : 3,
      inspect,
    };
  }

  private buildTier3(
    ctx: HyperliquidRoundContext,
    visualMs: number,
    activePhaseIndex: number,
    quorumReached: boolean,
    jailReached: boolean,
    commitStageActive: boolean,
  ): ProtocolTier3Data {
    const isConsecutiveCommit = ctx.committedAtEnd !== null;
    const commitPct = ctx.profile.stalled
      ? 0
      : isConsecutiveCommit
        ? Math.round(progressBetween(visualMs, 5_200, 7_400) * 100)
        : quorumReached
          ? 55
          : Math.round(progressBetween(visualMs, 3_600, 5_600) * 45);

    const execMeterPct = ctx.profile.stalled
      ? 0
      : Math.round(progressBetween(visualMs, 1_400, 7_200) * 100);

    const meters: readonly ProtocolMeter[] = [
      {
        label: 'Two Consecutive Confirmations (Permanent Lock)',
        valueText: ctx.profile.stalled
          ? `Timeout in #${ctx.round} · lock paused`
          : isConsecutiveCommit
            ? `Confirm #${ctx.childQcRound} + #${ctx.round} locks Block #${ctx.committedAtEnd}`
            : `Gap: #${ctx.childQcRound} -> #${ctx.round} (rebuilding)`,
        fillPct: commitPct,
        thresholdPct: 100,
        thresholdLabel: '2-step',
        tone:
          isConsecutiveCommit && commitStageActive
            ? 'positive'
            : ctx.profile.stalled || !isConsecutiveCommit
              ? 'warning'
              : 'accent',
      },
      {
        label: 'Unified Orderbook + HyperEVM Execution Height',
        valueText:
          ctx.profile.txCount === 0
            ? `#${ctx.currentHeight} unchanged (empty round)`
            : ctx.evmTriggers.bigBlock
              ? `#${ctx.nextHeight} · Small 3M + Big 30M EVM`
              : `#${ctx.nextHeight} · ${ctx.profile.txCount.toLocaleString()} tx`,
        fillPct: clamp(execMeterPct, ctx.profile.stalled ? 0 : 18, 100),
        tone: ctx.profile.stalled
          ? 'warning'
          : ctx.evmTriggers.bigBlock
            ? 'positive'
            : 'accent',
      },
    ];

    const sealLabel =
      ctx.mode === 'timeout-jail'
        ? jailReached
          ? 'JAIL'
          : 'TC'
        : isConsecutiveCommit && commitStageActive
          ? ctx.mode === 'hyperevm-dual'
            ? 'DUAL'
            : '2-CHN'
          : !isConsecutiveCommit
            ? 'GAP QC'
            : 'VOTE';

    const sealTone: FrameTone =
      ctx.mode === 'timeout-jail'
        ? 'danger'
        : !isConsecutiveCommit
          ? 'warning'
          : isConsecutiveCommit && commitStageActive
            ? 'positive'
            : 'accent';

    const graphNodes = this.buildGraphNodes(
      ctx,
      quorumReached,
      commitStageActive,
    );

    const inspect: ProtocolInspectable = {
      id: 'hl-tier3',
      eyebrow: 'STEP 3 · TWO-CONFIRMATION FINALITY',
      title: `Two Consecutive Validator Confirmations (Round #${ctx.round})`,
      badge: sealLabel,
      badgeTone: sealTone,
      explainer: ctx.profile.stalled
        ? `Round #${ctx.round} timed out, breaking the consecutive confirmation streak. No block locks on a timeout, and execution height stays at #${ctx.currentHeight}.`
        : isConsecutiveCommit
          ? `Two consecutive validator confirmations (Rounds #${ctx.childQcRound} and #${ctx.round}) permanently lock Block #${ctx.committedAtEnd} with zero reorgs.`
          : `Round #${ctx.round} follows an earlier timeout gap (previous confirmation was #${ctx.childQcRound}). Finality resumes as soon as two consecutive confirmations land.`,
      rows: [
        {
          label: 'First Confirmation',
          value: `Round #${ctx.childQcRound}`,
        },
        {
          label: 'Second Confirmation',
          value: ctx.profile.stalled ? 'None (timeout round)' : `Round #${ctx.round}`,
        },
        {
          label: 'CertifiedTwoChainCommit',
          value:
            ctx.committedAtEnd === null
              ? 'Paused (needs two consecutive rounds)'
              : `Locked Block #${ctx.committedAtEnd} · 0 reorgs`,
          tone: ctx.committedAtEnd === null ? 'warning' : 'positive',
        },
        {
          label: 'Round vs Height Rule',
          value:
            ctx.profile.txCount === 0
              ? `Round #${ctx.round} -> #${ctx.round + 1}, Height flat at #${ctx.currentHeight}`
              : `Round #${ctx.round}, Height #${ctx.currentHeight} -> #${ctx.nextHeight}`,
        },
      ],
      references: [
        HYPERLIQUID_REFS.twoChainCommit,
        HYPERLIQUID_REFS.childQcProof,
        HYPERLIQUID_REFS.grandchildQcProof,
      ],
    };

    return {
      title: '3 · Two-Confirmation Finality Graph',
      timing: `${Math.round(ctx.roundDurationMs * 0.75)}–${ctx.roundDurationMs}ms`,
      subtitle: isConsecutiveCommit
        ? 'Two consecutive validator confirmations permanently lock the block'
        : ctx.profile.stalled
          ? `Timeout in #${ctx.round} breaks streak · height flat`
          : `Rebuilding two-confirmation streak from Round #${ctx.round}`,
      active: activePhaseIndex === 3,
      meters,
      sealLabel,
      sealTone,
      inspectorSign: ctx.profile.stalled
        ? 'empty'
        : quorumReached
          ? 'full'
          : 'none',
      graphTitle: 'Two-Confirmation Proof Chain',
      graphBadge: { text: sealLabel, tone: sealTone },
      graphNodes,
      inspect,
    };
  }

  private buildGraphNodes(
    ctx: HyperliquidRoundContext,
    quorumReached: boolean,
    commitStageActive: boolean,
  ): readonly ProtocolGraphNode[] {
    const recent = this.history.slice(-3);
    const nodes: ProtocolGraphNode[] = [];
    let lastValidNodeId: string | null = null;

    for (let i = 0; i < recent.length; i += 1) {
      const rec = recent[i]!;
      const becomesCommittedNow =
        ctx.committedAtEnd !== null &&
        commitStageActive &&
        rec.round === ctx.committedAtEnd;
      const effectiveStatus: HyperliquidHistoryStatus = becomesCommittedNow
        ? 'COMMITTED'
        : rec.status;
      const { badge, tone } = statusBadgeForRecord(effectiveStatus);
      const id = `hl-dag-r${rec.round}`;
      const isTcNode = rec.tcFormed;
      const isChildProof = !isTcNode && rec.round === ctx.childQcRound;
      const parentId = lastValidNodeId;

      const label = isTcNode
        ? `Skip #${rec.round % 1000}`
        : becomesCommittedNow
          ? `#${rec.round % 1000} LOCKED`
          : isChildProof
            ? `1st OK #${rec.round % 1000}`
            : `#${rec.round % 1000} ${badge}`;

      nodes.push({
        id,
        column: i,
        row: isTcNode ? 1 : 0,
        label,
        tone: becomesCommittedNow ? 'positive' : tone,
        isHead: false,
        isOrphaned: isTcNode,
        parentId,
        inspect: {
          id: `inspect-${id}`,
          eyebrow: isChildProof
            ? 'FIRST CONFIRMATION'
            : 'FINALITY CHAIN NODE',
          title: isTcNode
            ? `Timeout Round #${rec.round} · Empty`
            : `Round #${rec.round} · Execution Height #${rec.executionHeight}`,
          badge: becomesCommittedNow ? 'LOCKED' : badge,
          badgeTone: becomesCommittedNow ? 'positive' : tone,
          explainer: isTcNode
            ? `Round #${rec.round} timed out with zero transactions; execution height stayed at #${rec.executionHeight}.`
            : becomesCommittedNow
              ? `Block #${rec.round} was permanently locked by two consecutive validator confirmations (Rounds #${ctx.childQcRound} and #${ctx.round}) with zero reorgs.`
              : isChildProof
                ? `Round #${rec.round} is the first confirmation for Block #${rec.childQcRound}, waiting for one more consecutive confirmation.`
                : `Block #${rec.round} was approved in ${rec.roundDurationMs}ms at execution height #${rec.executionHeight}.`,
          rows: [
            { label: 'Consensus Round', value: `R#${rec.round}` },
            { label: 'Execution Height', value: `H#${rec.executionHeight}` },
            { label: 'Round Time', value: `${rec.roundDurationMs}ms` },
            { label: 'Transactions', value: rec.txCount.toLocaleString() },
            { label: 'Status', value: effectiveStatus, tone },
          ],
          references: [
            HYPERLIQUID_REFS.twoChainCommit,
            HYPERLIQUID_REFS.childQcProof,
            HYPERLIQUID_REFS.grandchildQcProof,
          ],
        },
      });

      if (!isTcNode) {
        lastValidNodeId = id;
      }
    }

    const currentCol = recent.length;
    const currentId = `hl-dag-r${ctx.round}`;

    if (ctx.mode === 'timeout-jail') {
      const proposer =
        HYPERLIQUID_VALIDATORS[ctx.proposerIndex] ?? HYPERLIQUID_VALIDATORS[0]!;
      const jailNodeId = `hl-dag-jail-${ctx.round}`;
      nodes.push({
        id: jailNodeId,
        column: currentCol,
        row: 0,
        label: `Jail ${proposer.name.slice(0, 5)}`,
        tone: 'danger',
        isHead: false,
        isOrphaned: true,
        parentId: lastValidNodeId,
        inspect: {
          id: `inspect-${jailNodeId}`,
          eyebrow: 'HEARTBEAT JAIL VOTE (> 2/3 HYPE)',
          title: `Validator Jailed: ${proposer.name}`,
          badge: 'JAILED',
          badgeTone: 'danger',
          explainer: `${proposer.name} failed validator health checks and missed its block proposal. More than 2/3 staked HYPE removes it from the active 27 set until self-unjail (no auto-slashing).`,
          rows: [
            { label: 'Jailed Validator', value: proposer.name },
            { label: 'Active Set After', value: '26 / 27 until self-unjail' },
            { label: 'Slashing', value: 'None (no automatic slashing)' },
          ],
          references: [
            HYPERLIQUID_REFS.heartbeat,
            HYPERLIQUID_REFS.validatorsDocs,
          ],
        },
      });
    }

    const currentLabel =
      ctx.mode === 'timeout-jail'
        ? `Skip #${ctx.round % 1000}`
        : quorumReached
          ? `2nd OK #${ctx.round % 1000}`
          : `Prop #${ctx.round % 1000}`;

    const currentTone: FrameTone =
      ctx.mode === 'timeout-jail'
        ? 'warning'
        : ctx.mode === 'latency-adapt'
          ? 'warning'
          : quorumReached
            ? 'positive'
            : 'accent';

    nodes.push({
      id: currentId,
      column: currentCol,
      row: ctx.mode === 'timeout-jail' ? 1 : 0,
      label: currentLabel,
      tone: currentTone,
      isHead: ctx.mode !== 'timeout-jail',
      isOrphaned: ctx.mode === 'timeout-jail',
      parentId: lastValidNodeId,
      inspect: {
        id: `inspect-${currentId}`,
        eyebrow: 'ACTIVE ROUND CONFIRMATION',
        title: `Round #${ctx.round} · ${currentLabel}`,
        badge: quorumReached ? 'APPROVED' : 'IN FLIGHT',
        badgeTone: currentTone,
        explainer: ctx.profile.note,
        rows: [
          { label: 'Consensus Round', value: `Round #${ctx.round}` },
          {
            label: 'Execution Height',
            value:
              ctx.profile.txCount === 0
                ? `#${ctx.currentHeight} (flat)`
                : `#${ctx.nextHeight}`,
          },
          { label: 'Previous Confirmation', value: `Round #${ctx.childQcRound}` },
          {
            label: 'Permanently Locks',
            value:
              ctx.committedAtEnd === null
                ? 'None'
                : `Block #${ctx.committedAtEnd}`,
          },
          { label: 'Round Duration', value: `~${ctx.roundDurationMs}ms` },
        ],
        references: [
          HYPERLIQUID_REFS.grandchildQcProof,
          HYPERLIQUID_REFS.twoChainCommit,
        ],
      },
    });

    return nodes;
  }

  private buildTier4(
    ctx: HyperliquidRoundContext,
    activePhaseIndex: number,
    quorumReached: boolean,
    jailReached: boolean,
    commitStageActive: boolean,
  ): ProtocolTier4Data {
    const historySlice = this.history.slice(-5);
    const ribbon: ProtocolRibbonBlock[] = historySlice.map((rec) => {
      const committedThisRound =
        ctx.committedAtEnd !== null &&
        commitStageActive &&
        rec.round === ctx.committedAtEnd;
      const effectiveStatus: HyperliquidHistoryStatus = committedThisRound
        ? 'COMMITTED'
        : rec.status;
      const { badge, tone } = statusBadgeForRecord(effectiveStatus);
      const proposer =
        HYPERLIQUID_VALIDATORS[rec.proposerIndex] ?? HYPERLIQUID_VALIDATORS[0]!;

      return {
        id: `hl-ribbon-r${rec.round}`,
        label: `R#${rec.round % 1000}·H${rec.executionHeight % 1000}`,
        badge,
        tone,
        isCurrent: false,
        isOrphaned: rec.tcFormed,
        isSplitEmpty: rec.txCount === 0,
        inspect: {
          id: `inspect-hl-ribbon-r${rec.round}`,
          eyebrow: 'CHAIN RIBBON · ROUND VS EXECUTION HEIGHT',
          title: `Round #${rec.round} · Height #${rec.executionHeight} (${proposer.name})`,
          badge,
          badgeTone: tone,
          explainer:
            rec.txCount === 0
              ? `Round #${rec.round} was empty (Tc · 0 tx), so consensus round advanced while execution height stayed unchanged at H#${rec.executionHeight}.`
              : `Round #${rec.round} executed ${rec.txCount.toLocaleString()} tx in ${rec.roundDurationMs}ms, advancing execution height to H#${rec.executionHeight}.`,
          rows: [
            { label: 'Proposer', value: proposer.name },
            { label: 'Consensus Round', value: `R#${rec.round}` },
            { label: 'Execution Height', value: `H#${rec.executionHeight}` },
            { label: 'Transactions', value: rec.txCount.toLocaleString() },
            { label: 'Round Duration', value: `${rec.roundDurationMs}ms` },
          ],
          references: [
            HYPERLIQUID_REFS.twoChainCommit,
            HYPERLIQUID_REFS.hyperBftDocs,
          ],
        },
      };
    });

    const currentBadge =
      ctx.mode === 'timeout-jail'
        ? 'TC·0TX'
        : ctx.mode === 'hyperevm-dual'
          ? '1s+60s'
          : ctx.mode === 'latency-adapt'
            ? '~250ms'
            : quorumReached
              ? 'QC'
              : 'PROP';

    const currentTone: FrameTone =
      ctx.mode === 'timeout-jail'
        ? 'danger'
        : ctx.mode === 'latency-adapt'
          ? 'warning'
          : quorumReached
            ? 'positive'
            : 'accent';

    ribbon.push({
      id: `hl-ribbon-r${ctx.round}`,
      label: `R#${ctx.round % 1000}·H${ctx.nextHeight % 1000}`,
      badge: currentBadge,
      tone: currentTone,
      isCurrent: true,
      isOrphaned: false,
      isSplitEmpty: ctx.profile.txCount === 0,
      inspect: {
        id: `inspect-hl-ribbon-r${ctx.round}`,
        eyebrow: 'CHAIN RIBBON · ACTIVE ROUND',
        title: `Active Round #${ctx.round} · Height #${ctx.nextHeight}`,
        badge: currentBadge,
        badgeTone: currentTone,
        explainer: ctx.profile.note,
        rows: [
          { label: 'Consensus Round', value: `R#${ctx.round}` },
          {
            label: 'Execution Height',
            value:
              ctx.profile.txCount === 0
                ? `H#${ctx.currentHeight} (flat · txCount = 0)`
                : `H#${ctx.nextHeight} (+1)`,
          },
          { label: 'Responsive Duration', value: `~${ctx.roundDurationMs}ms` },
          {
            label: 'HyperEVM Boundary',
            value: ctx.evmTriggers.bigBlock
              ? 'Small (1s) + Big (60s) triggered'
              : ctx.evmTriggers.smallBlock
                ? 'Small (1s) triggered'
                : 'HyperCore only this round',
          },
        ],
        references: [
          HYPERLIQUID_REFS.twoChainCommit,
          HYPERLIQUID_REFS.hyperEvmDualDocs,
        ],
      },
    });

    const smallOffsetMs = ctx.nextL1TimeMs % HYPEREVM_SMALL_BLOCK_MS;
    const smallProgress = smallOffsetMs / HYPEREVM_SMALL_BLOCK_MS;
    const bigOffsetMs = ctx.nextL1TimeMs % HYPEREVM_BIG_BLOCK_MS;
    const bigProgress = bigOffsetMs / HYPEREVM_BIG_BLOCK_MS;
    const epochPos = ctx.round % EPOCH_ROUNDS;
    const epochProgress = epochPos / EPOCH_ROUNDS;
    const displayedActiveVal =
      ctx.mode === 'timeout-jail' && jailReached
        ? ACTIVE_VALIDATOR_SET_SIZE - 1
        : ctx.activeValidatorCount;

    const footerCells: ProtocolFooterCell[] = [
      {
        id: 'hl-footer-evm-small',
        label: 'HyperEVM Small',
        badge: ctx.evmTriggers.smallBlock ? '1s FIRED' : '1s / 3M GAS',
        tone: ctx.evmTriggers.smallBlock ? 'positive' : 'accent',
        pips: [
          true,
          ctx.evmTriggers.smallBlock || smallProgress >= 0.45,
          ctx.evmTriggers.smallBlock || smallProgress >= 0.85,
        ],
        meta: ctx.evmTriggers.smallBlock
          ? `${ctx.profile.evmSmallGasUsedM.toFixed(1)}M / 3M gas · revm`
          : `${smallOffsetMs}ms / 1,000ms tick`,
        inspect: {
          id: 'inspect-hl-footer-evm-small',
          eyebrow: 'HYPEREVM DUAL BLOCK · SMALL (DEFAULT)',
          title: 'Small HyperEVM Block (1s · 3M Gas)',
          badge: ctx.evmTriggers.smallBlock ? 'TRIGGERED' : 'TICKING',
          badgeTone: ctx.evmTriggers.smallBlock ? 'positive' : 'accent',
          explainer:
            'HyperEVM runs inside the unified HyperBFT revm state. Every time l1_block_time crosses a 1,000ms boundary, a fast 3M-gas Small EVM block executes for low-latency DeFi calls.',
          rows: [
            { label: 'Cadence', value: `${HYPEREVM_SMALL_BLOCK_MS / 1_000}s (l1_block_time % 1000ms)` },
            { label: 'Gas Limit', value: `${HYPEREVM_SMALL_BLOCK_GAS.toLocaleString()} gas (3M)` },
            { label: 'Current l1_block_time', value: `${ctx.nextL1TimeMs.toLocaleString()}ms` },
            {
              label: 'Triggered This Round',
              value: ctx.evmTriggers.smallBlock ? 'YES' : 'NO',
              tone: ctx.evmTriggers.smallBlock ? 'positive' : 'neutral',
            },
          ],
          references: [HYPERLIQUID_REFS.hyperEvmDualDocs],
        },
      },
      {
        id: 'hl-footer-evm-big',
        label: 'HyperEVM Big',
        badge: ctx.evmTriggers.bigBlock ? '60s FIRED' : '60s / 30M GAS',
        tone: ctx.evmTriggers.bigBlock ? 'positive' : 'neutral',
        pips: [
          ctx.evmTriggers.bigBlock || bigProgress >= 0.33,
          ctx.evmTriggers.bigBlock || bigProgress >= 0.66,
          ctx.evmTriggers.bigBlock,
        ],
        meta: ctx.evmTriggers.bigBlock
          ? `${ctx.profile.evmBigGasUsedM.toFixed(1)}M / 30M · usingBigBlocks`
          : `${Math.floor(bigOffsetMs / 1_000)}s / 60s · opt-in`,
        inspect: {
          id: 'inspect-hl-footer-evm-big',
          eyebrow: 'HYPEREVM DUAL BLOCK · BIG (OPT-IN)',
          title: 'Big HyperEVM Block (60s · 30M Gas)',
          badge: ctx.evmTriggers.bigBlock ? 'TRIGGERED' : 'ARMED',
          badgeTone: ctx.evmTriggers.bigBlock ? 'positive' : 'accent',
          explainer:
            'Accounts opt into Big Blocks via usingBigBlocks: true for large contract deployments or heavy batch execution. Triggered on 60,000ms l1_block_time boundaries with a 30M gas budget.',
          rows: [
            { label: 'Cadence', value: `${HYPEREVM_BIG_BLOCK_MS / 1_000}s (l1_block_time % 60000ms)` },
            { label: 'Gas Limit', value: `${HYPEREVM_BIG_BLOCK_GAS.toLocaleString()} gas (30M)` },
            { label: 'Opt-In Flag', value: 'usingBigBlocks: true' },
            {
              label: 'Triggered This Round',
              value: ctx.evmTriggers.bigBlock ? 'YES (with Small block)' : 'NO',
              tone: ctx.evmTriggers.bigBlock ? 'positive' : 'neutral',
            },
          ],
          references: [HYPERLIQUID_REFS.hyperEvmDualDocs],
        },
      },
      {
        id: 'hl-footer-epoch',
        label: `Epoch ${ctx.epoch}`,
        badge: '100K ROUNDS',
        tone: 'accent',
        pips: [
          true,
          epochProgress >= 0.35,
          epochProgress >= 0.75,
        ],
        meta: `${epochPos.toLocaleString()} / 100k · ~${EPOCH_APPROX_MINUTES}m`,
        inspect: {
          id: 'inspect-hl-footer-epoch',
          eyebrow: 'HYPERBFT MAINNET EPOCH CADENCE',
          title: `Epoch #${ctx.epoch} (100,000 Rounds ≈ ${EPOCH_APPROX_MINUTES} Min)`,
          badge: `~${AVG_ROUND_MS}ms AVG`,
          badgeTone: 'accent',
          explainer:
            'Mainnet HyperBFT epochs span 100,000 consensus rounds (~90 minutes), implying an average optimistically responsive round duration of ~54ms.',
          rows: [
            { label: 'Epoch Length', value: `${EPOCH_ROUNDS.toLocaleString()} rounds` },
            { label: 'Approx Duration', value: `~${EPOCH_APPROX_MINUTES} minutes (~${AVG_ROUND_MS}ms/round)` },
            { label: 'Current Position', value: `${epochPos.toLocaleString()} / ${EPOCH_ROUNDS.toLocaleString()}` },
            { label: 'E2E User Latency', value: `${MEDIAN_E2E_LATENCY_MS}ms median · ${P99_E2E_LATENCY_MS}ms p99` },
          ],
          references: [HYPERLIQUID_REFS.hyperBftDocs],
        },
      },
      {
        id: 'hl-footer-validators',
        label: `Set ${displayedActiveVal}/${ACTIVE_VALIDATOR_SET_SIZE}`,
        badge:
          displayedActiveVal < ACTIVE_VALIDATOR_SET_SIZE
            ? '1 JAILED'
            : '27 ACTIVE',
        tone:
          displayedActiveVal < ACTIVE_VALIDATOR_SET_SIZE
            ? 'danger'
            : 'positive',
        pips: [
          true,
          true,
          displayedActiveVal === ACTIVE_VALIDATOR_SET_SIZE,
        ],
        meta:
          displayedActiveVal < ACTIVE_VALIDATOR_SET_SIZE
            ? 'Self-unjail · no auto-slash'
            : '10k HYPE lock · 1yr',
        inspect: {
          id: 'inspect-hl-footer-validators',
          eyebrow: 'ACTIVE VALIDATOR SET & JAILING',
          title: `Active Validators: ${displayedActiveVal} / ${ACTIVE_VALIDATOR_SET_SIZE}`,
          badge:
            displayedActiveVal < ACTIVE_VALIDATOR_SET_SIZE
              ? 'JAIL ACTIVE'
              : 'FULL SET',
          badgeTone:
            displayedActiveVal < ACTIVE_VALIDATOR_SET_SIZE
              ? 'danger'
              : 'positive',
          explainer:
            'Hyperliquid runs 27 active stake-weighted validators (10,000 HYPE self-delegation locked 1 year). Unresponsive validators are jailed by > 2/3 vote until self-unjail, with no automatic slashing.',
          rows: [
            { label: 'Active Set Cap', value: `${ACTIVE_VALIDATOR_SET_SIZE} validators` },
            { label: 'Currently Active', value: `${displayedActiveVal} / ${ACTIVE_VALIDATOR_SET_SIZE}` },
            { label: 'Self-Delegation', value: `${SELF_DELEGATION_HYPE.toLocaleString()} HYPE (locked ${SELF_DELEGATION_LOCK_DAYS}d)` },
            { label: 'Penalty Model', value: 'Jailing via > 2/3 Heartbeat vote (no auto-slash)' },
          ],
          references: [
            HYPERLIQUID_REFS.validatorsDocs,
            HYPERLIQUID_REFS.heartbeat,
          ],
        },
      },
    ];

    return {
      title: '4 · Round vs Height Ribbon & HyperEVM Dual Blocks',
      subtitle:
        ctx.profile.txCount === 0
          ? `Empty Round #${ctx.round} · Execution height stays #${ctx.currentHeight} (0 tx)`
          : `Round #${ctx.round} · Height #${ctx.nextHeight} · Small 1s/3M + Big 60s/30M HyperEVM`,
      active: activePhaseIndex === 3,
      ribbon,
      footerCells,
    };
  }
}

export function createHyperliquidEngine(
  initialScenario: HyperliquidScenarioId = 'live-loop',
  seed: number = DEFAULT_SEED,
): HyperliquidSimulation {
  return new HyperliquidSimulation(initialScenario, seed);
}
