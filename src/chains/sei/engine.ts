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
  LANE_BLOCK_INTERVAL_MS,
  MAX_LANE_RANGE_IN_PROPOSAL,
  MAX_VALIDATORS,
  MIN_ROAD_BLOCK_INTERVAL_MS,
  PROPOSAL_TIMEOUT_MS,
  QUARTER_DURATION_MS,
  SEI_ACCENT,
  SEI_CHAIN_ID,
  SEI_FORK_NAME,
  SEI_GUIDE,
  SEI_REFS,
  SEI_SPEC,
  SEI_VALIDATORS,
  TARGET_GIGAGAS_PER_SEC,
  TOTAL_COMMITTEE_WEIGHT,
  VIEW_TIMEOUT_MS,
  VISUAL_DURATION_MS,
} from './constants.ts';
import {
  canFastCommitPaper,
  clampLaneRange,
  cutBftQuorum,
  faultyStake,
  hasCutBftQuorum,
  hasLanePoaQuorum,
  lanePoaQuorum,
  mergeLanesByTipPriority,
  selectCutLeaderIndex,
  type LaneMergeInput,
  type LaneMergeResult,
  type LaneRange,
} from './rules.ts';
import {
  isSeiScenarioId,
  resolveSeiModeForCycle,
  SEI_MODE_PROFILES,
  SEI_SCENARIOS,
  type SeiModeProfile,
  type SeiRoundMode,
  type SeiScenarioId,
} from './scenarios.ts';

export type SeiCutHistoryStatus =
  | 'FAST_CUT'
  | 'TWO_PHASE'
  | 'TIMEOUT_QC'
  | 'PARTIAL_CUT'
  | 'BACKLOG_CUT';

export interface SeiCutRecord {
  readonly view: number;
  readonly cutHeight: number;
  readonly leaderIndex: number;
  readonly mode: SeiRoundMode;
  readonly status: SeiCutHistoryStatus;
  readonly lanesIncluded: number;
  readonly committedBlocks: number;
  readonly laneBlocksProduced: number;
  readonly fastCommitEligible: boolean;
  readonly appQcSealed: boolean;
  readonly duplicateTxsDropped: number;
}

interface SeiLanePlan {
  readonly replicaIndex: number;
  readonly laneName: string;
  readonly shortName: string;
  readonly targetPoaWeight: number;
  readonly poaCertified: boolean;
  readonly newBlocksThisCycle: number;
  readonly range: LaneRange;
  readonly maxTipGwei: number;
}

interface SeiCutContext {
  readonly view: number;
  readonly cutHeight: number;
  readonly leaderIndex: number;
  readonly mode: SeiRoundMode;
  readonly profile: SeiModeProfile;
  readonly lanePlans: readonly SeiLanePlan[];
  readonly certifiedLaneCount: number;
  readonly totalCommittedBlocks: number;
  readonly totalBacklogRemaining: number;
  readonly anyLaneClamped: boolean;
  readonly mergeResult: LaneMergeResult;
  readonly fastCommitPaperReached: boolean;
}

const DEFAULT_SEED = 1329;
const INITIAL_VIEW = 204;
const INITIAL_CUT_HEIGHT = 48;
const INITIAL_LANE_CURSORS: readonly [number, number, number, number] = [
  120, 118, 122, 116,
];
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

function buildPhases(profile: SeiModeProfile): readonly ProtocolPhase[] {
  const d = profile.realDurationMs;
  const q1End = Math.round(d * 0.25);
  const q2End = Math.round(d * 0.5);
  const q3End = Math.round(d * 0.75);

  if (profile.mode === 'stalled-cut-lanes-live') {
    return [
      {
        id: 'SEI_Q1_LANES_FLOW',
        stepLabel: '1 · Lanes + Stall',
        shortLabel: 'Lanes Run',
        startMs: 0,
        endMs: QUARTER_DURATION_MS,
        realTimeRange: `0–${q1End}ms`,
        plainEnglish: `Cut Leader stalls, yet all 4 parallel data lanes keep proposing batches every ${LANE_BLOCK_INTERVAL_MS}ms.`,
      },
      {
        id: 'SEI_Q2_POA_LIVE',
        stepLabel: '2 · f+1 LaneQCs',
        shortLabel: 'PoA Live',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          'Validators certify f+1 (34/100) LaneQC Proof-of-Availability uninterrupted while ViewTimeout ticks toward 1500ms.',
      },
      {
        id: 'SEI_Q3_TIMEOUT_QC',
        stepLabel: '3 · 2f+1 TimeoutQC',
        shortLabel: 'TimeoutQC',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'FullTimeoutVote reaches >= 2f+1 (67/100) to forge TimeoutQC and rotate the Cut Leader.',
      },
      {
        id: 'SEI_Q4_BACKLOG_READY',
        stepLabel: '4 · Queue Ready',
        shortLabel: 'Queued',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${d}ms`,
        plainEnglish:
          'Zero throughput hangover: +36 certified lane blocks wait cleanly in LaneRanges for the next Cut Leader.',
      },
    ];
  }

  if (profile.mode === 'straggler-no-poa') {
    return [
      {
        id: 'SEI_Q1_LANES',
        stepLabel: '1 · 150ms Lanes',
        shortLabel: 'Lanes',
        startMs: 0,
        endMs: QUARTER_DURATION_MS,
        realTimeRange: `0–${q1End}ms`,
        plainEnglish:
          'All 4 validators broadcast parallel lane batches; TurboCut experiences packet loss before PoA voting.',
      },
      {
        id: 'SEI_Q2_POA_SPLIT',
        stepLabel: '2 · f+1 PoA Split',
        shortLabel: '3/4 PoA',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          '3 lanes cross f+1 (34/100) LaneQC PoA; TurboCut stalls at 28/100 and cannot be included in the cut.',
      },
      {
        id: 'SEI_Q3_PARTIAL_CUT',
        stepLabel: '3 · 2f+1 Cut',
        shortLabel: 'Cut Seal',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'Cut Leader commits the 3 certified LaneQC tips into RoadBlockHeader without waiting for the straggler.',
      },
      {
        id: 'SEI_Q4_EXEC_APPQC',
        stepLabel: '4 · Tip Merge',
        shortLabel: 'AppQC',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${d}ms`,
        plainEnglish:
          'Executors merge the 3 committed lanes by max tip, run parallel EVM, and seal >= 2f+1 AppQC.',
      },
    ];
  }

  if (profile.mode === 'backlog-tip-merge') {
    return [
      {
        id: 'SEI_Q1_CLAMP',
        stepLabel: '1 · Cap 10/Lane',
        shortLabel: 'Clamp 10',
        startMs: 0,
        endMs: QUARTER_DURATION_MS,
        realTimeRange: `0–${q1End}ms`,
        plainEnglish: `Next Cut Leader inspects post-timeout lane backlogs and clamps each LaneRange [first, next) at MaxLaneRangeInProposal=${MAX_LANE_RANGE_IN_PROPOSAL}.`,
      },
      {
        id: 'SEI_Q2_POA_VERIFY',
        stepLabel: '2 · f+1 Prefix',
        shortLabel: 'Prefix OK',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          'Each certified LaneQC tip proves availability of its entire chained prefix via f+1 (34/100) honest overlap.',
      },
      {
        id: 'SEI_Q3_BULK_CUT',
        stepLabel: '3 · 2f+1 Cut',
        shortLabel: '40 Blks',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'One RoadBlockHeader commits 40 lane blocks across all 4 lanes at >= 2f+1 PrepareQC -> CommitQC.',
      },
      {
        id: 'SEI_Q4_TIP_DEDUP',
        stepLabel: '4 · Tip Dedup',
        shortLabel: 'Tip Merge',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${d}ms`,
        plainEnglish:
          'Executors sort lanes by descending max tx tip (tie-break replica index), prune duplicate tx hashes, and certify AppQC.',
      },
    ];
  }

  if (profile.mode === 'two-phase-appqc') {
    return [
      {
        id: 'SEI_Q1_LANES',
        stepLabel: '1 · 150ms Lanes',
        shortLabel: 'Lanes',
        startMs: 0,
        endMs: QUARTER_DURATION_MS,
        realTimeRange: `0–${q1End}ms`,
        plainEnglish:
          'Parallel validators emit 150ms batches independently; RoadBlockHeader packs only compact LaneQC tips.',
      },
      {
        id: 'SEI_Q2_PREPARE',
        stepLabel: '2 · PrepareQC',
        shortLabel: 'Prepare',
        startMs: QUARTER_DURATION_MS,
        endMs: QUARTER_DURATION_MS * 2,
        realTimeRange: `${q1End}–${q2End}ms`,
        plainEnglish:
          '82/100 stake (< 3f+1 paper FastCommit) locks Phase 1 PrepareQC at >= 2f+1 (67/100).',
      },
      {
        id: 'SEI_Q3_COMMIT',
        stepLabel: '3 · CommitQC',
        shortLabel: 'Commit',
        startMs: QUARTER_DURATION_MS * 2,
        endMs: QUARTER_DURATION_MS * 3,
        realTimeRange: `${q2End}–${q3End}ms`,
        plainEnglish:
          'Phase 2 CommitQC (>= 2f+1) finalizes global cut order before execution fetches missing lane bodies off-path.',
      },
      {
        id: 'SEI_Q4_APPQC',
        stepLabel: '4 · Async AppQC',
        shortLabel: 'AppQC',
        startMs: QUARTER_DURATION_MS * 3,
        endMs: VISUAL_DURATION_MS,
        realTimeRange: `${q3End}–${d}ms`,
        plainEnglish: `Parallel Block-STM executes tip-merged transactions at ~${TARGET_GIGAGAS_PER_SEC} gigagas and seals >= 2f+1 AppQC.`,
      },
    ];
  }

  return [
    {
      id: 'SEI_Q1_LANES',
      stepLabel: '1 · 150ms Lanes',
      shortLabel: 'Lanes',
      startMs: 0,
      endMs: QUARTER_DURATION_MS,
      realTimeRange: `0–${q1End}ms`,
      plainEnglish:
        'All 4 validators propose parallel data lane batches every 150ms without waiting on the Cut Leader.',
    },
    {
      id: 'SEI_Q2_POA',
      stepLabel: '2 · f+1 LaneQC',
      shortLabel: 'PoA 34+',
      startMs: QUARTER_DURATION_MS,
      endMs: QUARTER_DURATION_MS * 2,
      realTimeRange: `${q1End}–${q2End}ms`,
      plainEnglish:
        'Each lane crosses f+1 (34/100) PoA votes, certifying at least one honest replica stores the batch and prefix.',
    },
    {
      id: 'SEI_Q3_CUT',
      stepLabel: '3 · Cut Quorum',
      shortLabel: 'Cut Seal',
      startMs: QUARTER_DURATION_MS * 2,
      endMs: QUARTER_DURATION_MS * 3,
      realTimeRange: `${q2End}–${q3End}ms`,
      plainEnglish:
        'RoadBlockHeader clears sei-chain 2f+1 (67/100) CommitQC and reaches 100/100 (SOSP Autobahn 3f+1 FastCommit).',
    },
    {
      id: 'SEI_Q4_MERGE',
      stepLabel: '4 · Merge & AppQC',
      shortLabel: 'Finalized',
      startMs: QUARTER_DURATION_MS * 3,
      endMs: VISUAL_DURATION_MS,
      realTimeRange: `${q3End}–${d}ms`,
      plainEnglish:
        'Off-path tip-priority merge deduplicates cross-lane tx hashes, executes parallel EVM, and seals >= 2f+1 AppQC.',
    },
  ];
}

function createInitialHistory(
  scenarioId: SeiScenarioId,
  seed: number,
): SeiCutRecord[] {
  const v1 = INITIAL_VIEW - 3;
  const v2 = INITIAL_VIEW - 2;
  const v3 = INITIAL_VIEW - 1;
  const c1 = INITIAL_CUT_HEIGHT - 3;
  const c2 = INITIAL_CUT_HEIGHT - 2;
  const c3 = INITIAL_CUT_HEIGHT - 1;

  if (scenarioId === 'backlog-tip-merge') {
    return [
      {
        view: v1,
        cutHeight: c1 + 1,
        leaderIndex: selectCutLeaderIndex(v1, seed),
        mode: 'happy-lanes-cut',
        status: 'FAST_CUT',
        lanesIncluded: 4,
        committedBlocks: 8,
        laneBlocksProduced: 8,
        fastCommitEligible: true,
        appQcSealed: true,
        duplicateTxsDropped: 2,
      },
      {
        view: v2,
        cutHeight: c2 + 1,
        leaderIndex: selectCutLeaderIndex(v2, seed),
        mode: 'two-phase-appqc',
        status: 'TWO_PHASE',
        lanesIncluded: 4,
        committedBlocks: 9,
        laneBlocksProduced: 9,
        fastCommitEligible: false,
        appQcSealed: true,
        duplicateTxsDropped: 3,
      },
      {
        view: v3,
        cutHeight: c2 + 1,
        leaderIndex: selectCutLeaderIndex(v3, seed),
        mode: 'stalled-cut-lanes-live',
        status: 'TIMEOUT_QC',
        lanesIncluded: 0,
        committedBlocks: 0,
        laneBlocksProduced: 42,
        fastCommitEligible: false,
        appQcSealed: false,
        duplicateTxsDropped: 0,
      },
    ];
  }

  return [
    {
      view: v1,
      cutHeight: c1,
      leaderIndex: selectCutLeaderIndex(v1, seed),
      mode: 'happy-lanes-cut',
      status: 'FAST_CUT',
      lanesIncluded: 4,
      committedBlocks: 8,
      laneBlocksProduced: 8,
      fastCommitEligible: true,
      appQcSealed: true,
      duplicateTxsDropped: 2,
    },
    {
      view: v2,
      cutHeight: c2,
      leaderIndex: selectCutLeaderIndex(v2, seed),
      mode: 'two-phase-appqc',
      status: 'TWO_PHASE',
      lanesIncluded: 4,
      committedBlocks: 9,
      laneBlocksProduced: 9,
      fastCommitEligible: false,
      appQcSealed: true,
      duplicateTxsDropped: 2,
    },
    {
      view: v3,
      cutHeight: c3,
      leaderIndex: selectCutLeaderIndex(v3, seed),
      mode: 'happy-lanes-cut',
      status: 'FAST_CUT',
      lanesIncluded: 4,
      committedBlocks: 8,
      laneBlocksProduced: 8,
      fastCommitEligible: true,
      appQcSealed: true,
      duplicateTxsDropped: 1,
    },
  ];
}

function createInitialCertifiedTips(
  scenarioId: SeiScenarioId,
): [number, number, number, number] {
  if (scenarioId === 'backlog-tip-merge') {
    const backlog = SEI_MODE_PROFILES['backlog-tip-merge'].initialBacklogPerLane;
    return [
      INITIAL_LANE_CURSORS[0] + backlog[0],
      INITIAL_LANE_CURSORS[1] + backlog[1],
      INITIAL_LANE_CURSORS[2] + backlog[2],
      INITIAL_LANE_CURSORS[3] + backlog[3],
    ];
  }
  return [...INITIAL_LANE_CURSORS];
}

function statusBadgeForRecord(status: SeiCutHistoryStatus): {
  readonly badge: string;
  readonly tone: FrameTone;
} {
  switch (status) {
    case 'FAST_CUT':
      return { badge: 'CUT OK', tone: 'positive' };
    case 'TWO_PHASE':
      return { badge: 'APPQC', tone: 'accent' };
    case 'TIMEOUT_QC':
      return { badge: 'TMO QC', tone: 'warning' };
    case 'PARTIAL_CUT':
      return { badge: '3/4 CUT', tone: 'warning' };
    case 'BACKLOG_CUT':
      return { badge: '40 BLKS', tone: 'positive' };
  }
}

function buildDeterministicLaneMergeInputs(
  cutHeight: number,
  mode: SeiRoundMode,
  lanePlans: readonly SeiLanePlan[],
): readonly LaneMergeInput[] {
  const sharedHotHash = `0xsei${cutHeight}aa`;
  const sharedArbHash = `0xsei${cutHeight}bb`;
  const sharedSwapHash = `0xsei${cutHeight}cc`;

  const tipMatrix: readonly (readonly [number, number, number])[] =
    mode === 'backlog-tip-merge'
      ? [
          [42, 18, 12],
          [55, 29, 14],
          [55, 24, 11],
          [38, 19, 9],
        ]
      : mode === 'two-phase-appqc'
        ? [
            [36, 22, 11],
            [48, 26, 15],
            [48, 19, 10],
            [31, 17, 8],
          ]
        : [
            [44, 21, 10],
            [39, 18, 12],
            [52, 27, 14],
            [29, 15, 7],
          ];

  const inputs: LaneMergeInput[] = [];
  for (const plan of lanePlans) {
    if (!plan.poaCertified || plan.range.count === 0) {
      continue;
    }
    const tips = tipMatrix[plan.replicaIndex] ?? [30, 15, 8];
    const txs =
      plan.replicaIndex === 0
        ? [
            { hash: sharedHotHash, tipGwei: tips[0] },
            { hash: `0xl0_${cutHeight}_1`, tipGwei: tips[1] },
            { hash: sharedSwapHash, tipGwei: tips[2] },
          ]
        : plan.replicaIndex === 1
          ? [
              { hash: sharedArbHash, tipGwei: tips[0] },
              { hash: sharedHotHash, tipGwei: tips[1] },
              { hash: `0xl1_${cutHeight}_2`, tipGwei: tips[2] },
            ]
          : plan.replicaIndex === 2
            ? [
                { hash: `0xl2_${cutHeight}_0`, tipGwei: tips[0] },
                { hash: sharedArbHash, tipGwei: tips[1] },
                { hash: sharedSwapHash, tipGwei: tips[2] },
              ]
            : [
                { hash: `0xl3_${cutHeight}_0`, tipGwei: tips[0] },
                { hash: sharedHotHash, tipGwei: tips[1] },
                { hash: `0xl3_${cutHeight}_2`, tipGwei: tips[2] },
              ];

    inputs.push({
      replicaIndex: plan.replicaIndex,
      laneName: plan.laneName,
      txs,
    });
  }

  return inputs;
}

export class SeiSimulation implements ProtocolEngine {
  readonly chainId = SEI_CHAIN_ID;
  readonly scenarios: readonly ProtocolScenario[] = SEI_SCENARIOS;

  private scenarioId: SeiScenarioId;
  private readonly seed: number;
  private view: number;
  private cutHeight: number;
  private cycleIndex: number;
  private visualTimeMs: number;
  private emittedMask: number;
  private laneCommittedNext: [number, number, number, number];
  private laneCertifiedTip: [number, number, number, number];
  private history: SeiCutRecord[];

  constructor(
    initialScenario: SeiScenarioId = 'live-loop',
    seed: number = DEFAULT_SEED,
  ) {
    this.scenarioId = initialScenario;
    this.seed = seed;
    this.view = INITIAL_VIEW;
    this.cutHeight = INITIAL_CUT_HEIGHT;
    this.cycleIndex = 0;
    this.visualTimeMs = 0;
    this.emittedMask = 0;
    this.laneCommittedNext = [...INITIAL_LANE_CURSORS];
    this.laneCertifiedTip = createInitialCertifiedTips(initialScenario);
    this.history = createInitialHistory(initialScenario, seed);
  }

  getScenarioId(): SeiScenarioId {
    return this.scenarioId;
  }

  getView(): number {
    return this.view;
  }

  getCutHeight(): number {
    return this.cutHeight;
  }

  getLaneCommittedNext(): readonly [number, number, number, number] {
    return [...this.laneCommittedNext];
  }

  getLaneCertifiedTips(): readonly [number, number, number, number] {
    return [...this.laneCertifiedTip];
  }

  setScenario(scenarioId: string): ProtocolFrame {
    const resolved: SeiScenarioId = isSeiScenarioId(scenarioId)
      ? scenarioId
      : 'live-loop';
    this.scenarioId = resolved;
    this.view = INITIAL_VIEW;
    this.cutHeight = INITIAL_CUT_HEIGHT;
    this.cycleIndex = 0;
    this.visualTimeMs = 0;
    this.emittedMask = 0;
    this.laneCommittedNext = [...INITIAL_LANE_CURSORS];
    this.laneCertifiedTip = createInitialCertifiedTips(resolved);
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
      const spaceInCycle = VISUAL_DURATION_MS - this.visualTimeMs;
      if (remaining < spaceInCycle) {
        this.visualTimeMs += remaining;
        this.collectMilestoneEvents(this.visualTimeMs, events);
        remaining = 0;
      } else {
        this.visualTimeMs = VISUAL_DURATION_MS;
        this.collectMilestoneEvents(this.visualTimeMs, events);
        this.commitCurrentCycleToHistory();
        remaining -= spaceInCycle;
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
    this.commitCurrentCycleToHistory();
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

    const ctx = this.buildCutContext();
    const phases = buildPhases(ctx.profile);
    const activePhaseIndex = clamp(
      Math.floor(visualMs / QUARTER_DURATION_MS),
      0,
      phases.length - 1,
    );

    const realMs = (visualMs / VISUAL_DURATION_MS) * ctx.profile.realDurationMs;
    const realTimeDisplay = `${formatMs(realMs)} / ${formatMs(ctx.profile.realDurationMs)}`;
    const poaThreshold = lanePoaQuorum(TOTAL_COMMITTEE_WEIGHT);
    const cutThreshold = cutBftQuorum(TOTAL_COMMITTEE_WEIGHT);

    const poaProgress = progressBetween(visualMs, 1400, 3500);
    const cutProgress = progressBetween(visualMs, 3400, 5600);
    const appQcProgress = progressBetween(visualMs, 5600, 7500);

    const representativePoaTarget =
      ctx.mode === 'straggler-no-poa'
        ? ctx.profile.lanePoaWeights[3]
        : Math.min(...ctx.profile.lanePoaWeights);
    const currentPoaWeight = Math.round(representativePoaTarget * poaProgress);
    const currentCutWeight = Math.round(
      ctx.profile.targetCutVoteWeight * cutProgress,
    );
    const currentAppQcWeight = Math.round(
      ctx.profile.targetAppQcWeight * appQcProgress,
    );

    const poaThresholdCleared = hasLanePoaQuorum(
      currentPoaWeight,
      TOTAL_COMMITTEE_WEIGHT,
    );
    const cutQuorumCleared = hasCutBftQuorum(
      currentCutWeight,
      TOTAL_COMMITTEE_WEIGHT,
    );
    const fastCommitLive = canFastCommitPaper(
      currentCutWeight,
      TOTAL_COMMITTEE_WEIGHT,
    );
    const appQcCleared = hasCutBftQuorum(
      currentAppQcWeight,
      TOTAL_COMMITTEE_WEIGHT,
    );
    const execStageActive = visualMs >= QUARTER_DURATION_MS * 3;

    const producers = this.buildProducers(ctx, visualMs, poaProgress);
    const voters = this.buildVoters(
      ctx,
      visualMs,
      poaThresholdCleared,
      cutQuorumCleared,
      fastCommitLive,
      currentPoaWeight,
      currentCutWeight,
      poaThreshold,
      cutThreshold,
    );
    const flyingPackets = this.buildFlyingPackets(ctx, visualMs);
    const tier1 = this.buildTier1(ctx, visualMs, activePhaseIndex, poaProgress);
    const tier2 = this.buildTier2(
      ctx,
      visualMs,
      activePhaseIndex,
      currentPoaWeight,
      currentCutWeight,
      poaThresholdCleared,
      cutQuorumCleared,
      fastCommitLive,
      poaThreshold,
      cutThreshold,
    );
    const tier3 = this.buildTier3(
      ctx,
      visualMs,
      activePhaseIndex,
      cutQuorumCleared,
      fastCommitLive,
      appQcCleared,
      currentAppQcWeight,
      execStageActive,
    );
    const tier4 = this.buildTier4(
      ctx,
      activePhaseIndex,
      cutQuorumCleared,
      appQcCleared,
      execStageActive,
    );

    return {
      chainId: SEI_CHAIN_ID,
      chainName: 'Sei',
      shortName: 'SEI',
      forkName: SEI_FORK_NAME,
      mascotSpecies: 'red-panda',
      accent: SEI_ACCENT,
      roundLabel: `Cut #${ctx.cutHeight} · View ${ctx.view}`,
      epochLabel: `Lanes ${LANE_BLOCK_INTERVAL_MS}ms · Cut >=${MIN_ROAD_BLOCK_INTERVAL_MS}ms · Max ${MAX_LANE_RANGE_IN_PROPOSAL}/lane`,
      visualTimeMs: visualMs,
      visualDurationMs: VISUAL_DURATION_MS,
      realTimeDisplay,
      realCadenceTag: ctx.profile.cadenceTag,
      phases,
      activePhaseIndex,
      scenarioId: this.scenarioId,
      scenarioNote: ctx.profile.note,
      meadowTitle: 'SeiyanPanda Parallel Data Lanes · Autobahn BFT',
      meadowSubtitle: `4 active lanes (${MAX_VALIDATORS} max validators) · f+1 PoA (${poaThreshold}) · 2f+1 Cut (${cutThreshold})`,
      producers,
      voters,
      keeperLabel: 'SeiyanPanda · Sei Giga',
      keeperDefaultCallout: ctx.profile.keeperCallout,
      flyingPackets,
      tier1,
      tier2,
      tier3,
      tier4,
      guide: SEI_GUIDE,
      spec: SEI_SPEC,
    };
  }

  private buildCutContext(): SeiCutContext {
    const mode = resolveSeiModeForCycle(this.scenarioId, this.cycleIndex);
    const profile = SEI_MODE_PROFILES[mode];
    const leaderIndex = selectCutLeaderIndex(this.view, this.seed);

    const lanePlans: SeiLanePlan[] = SEI_VALIDATORS.map((validator) => {
      const idx = validator.replicaIndex;
      const targetPoaWeight = profile.lanePoaWeights[idx] ?? 48;
      const poaCertified = hasLanePoaQuorum(
        targetPoaWeight,
        TOTAL_COMMITTEE_WEIGHT,
      );
      const first = this.laneCommittedNext[idx] ?? 120;
      const existingTip = this.laneCertifiedTip[idx] ?? first;
      const minBacklog = profile.initialBacklogPerLane[idx] ?? 0;
      const baseTip = Math.max(existingTip, first + minBacklog);
      const newBlocks = profile.laneNewBlocks[idx] ?? 2;
      const projectedTip = poaCertified ? baseTip + newBlocks : baseTip;
      const range =
        profile.cutLeaderStalled || !poaCertified
          ? clampLaneRange(first, first, MAX_LANE_RANGE_IN_PROPOSAL)
          : clampLaneRange(first, projectedTip, MAX_LANE_RANGE_IN_PROPOSAL);

      const maxTipGwei =
        mode === 'backlog-tip-merge'
          ? ([42, 55, 55, 38][idx] ?? 30)
          : mode === 'two-phase-appqc'
            ? ([36, 48, 48, 31][idx] ?? 30)
            : ([44, 39, 52, 29][idx] ?? 30);

      return {
        replicaIndex: idx,
        laneName: validator.name,
        shortName: validator.shortName,
        targetPoaWeight,
        poaCertified,
        newBlocksThisCycle: newBlocks,
        range,
        maxTipGwei,
      };
    });

    const certifiedLaneCount = lanePlans.filter((p) => p.poaCertified).length;
    const totalCommittedBlocks = lanePlans.reduce(
      (sum, plan) => sum + plan.range.count,
      0,
    );
    const totalBacklogRemaining = lanePlans.reduce((sum, plan) => {
      if (profile.cutLeaderStalled) {
        const first = this.laneCommittedNext[plan.replicaIndex] ?? 120;
        const baseTip = Math.max(
          this.laneCertifiedTip[plan.replicaIndex] ?? first,
          first + (profile.initialBacklogPerLane[plan.replicaIndex] ?? 0),
        );
        return sum + (baseTip + plan.newBlocksThisCycle - first);
      }
      return sum + plan.range.backlogRemaining;
    }, 0);
    const anyLaneClamped = lanePlans.some((plan) => plan.range.clamped);

    const mergeInputs = buildDeterministicLaneMergeInputs(
      this.cutHeight,
      mode,
      lanePlans,
    );
    const mergeResult = mergeLanesByTipPriority(mergeInputs);
    const fastCommitPaperReached =
      !profile.cutLeaderStalled &&
      canFastCommitPaper(profile.targetCutVoteWeight, TOTAL_COMMITTEE_WEIGHT);

    return {
      view: this.view,
      cutHeight: this.cutHeight,
      leaderIndex,
      mode,
      profile,
      lanePlans,
      certifiedLaneCount,
      totalCommittedBlocks,
      totalBacklogRemaining,
      anyLaneClamped,
      mergeResult,
      fastCommitPaperReached,
    };
  }

  private computeMaskForTime(visualMs: number): number {
    let mask = 0;
    if (visualMs >= 400) mask |= 1;
    if (visualMs >= 3000) mask |= 2;
    if (visualMs >= 5200) mask |= 4;
    if (visualMs >= 6800) mask |= 8;
    return mask;
  }

  private collectMilestoneEvents(
    visualMs: number,
    out: ProtocolEvent[],
  ): void {
    const ctx = this.buildCutContext();
    const leader = SEI_VALIDATORS[ctx.leaderIndex] ?? SEI_VALIDATORS[0]!;
    const poaThreshold = lanePoaQuorum(TOTAL_COMMITTEE_WEIGHT);
    const cutThreshold = cutBftQuorum(TOTAL_COMMITTEE_WEIGHT);

    if (visualMs >= 400 && (this.emittedMask & 1) === 0) {
      this.emittedMask |= 1;
      if (ctx.mode === 'stalled-cut-lanes-live') {
        out.push({
          id: `sei-v${ctx.view}-stall`,
          kind: 'FAULT',
          callout: `Cut Leader ${leader.name} stalled in View #${ctx.view}, while all 4 parallel data lanes keep proposing every ${LANE_BLOCK_INTERVAL_MS}ms.`,
          tone: 'warning',
        });
      } else if (ctx.mode === 'backlog-tip-merge') {
        out.push({
          id: `sei-v${ctx.view}-backlog`,
          kind: 'PROPOSAL',
          callout: `${leader.name} clamped post-timeout lane ranges at MaxLaneRangeInProposal=${MAX_LANE_RANGE_IN_PROPOSAL} (${ctx.totalCommittedBlocks} blocks in 1 cut).`,
          tone: 'accent',
        });
      } else if (ctx.mode === 'straggler-no-poa') {
        out.push({
          id: `sei-v${ctx.view}-partial-prop`,
          kind: 'PROPOSAL',
          callout: `Parallel 150ms lanes broadcasting; TurboCut experiencing PoA lag in View #${ctx.view}.`,
          tone: 'warning',
        });
      } else {
        out.push({
          id: `sei-v${ctx.view}-lanes`,
          kind: 'PROPOSAL',
          callout: `4 parallel data lanes emitted ${LANE_BLOCK_INTERVAL_MS}ms batches ahead of RoadBlock Cut #${ctx.cutHeight}.`,
          tone: 'accent',
        });
      }
    }

    if (visualMs >= 3000 && (this.emittedMask & 2) === 0) {
      this.emittedMask |= 2;
      if (ctx.mode === 'straggler-no-poa') {
        out.push({
          id: `sei-v${ctx.view}-straggler`,
          kind: 'FAULT',
          callout: `TurboCut gathered only 28/${TOTAL_COMMITTEE_WEIGHT} (< f+1 = ${poaThreshold} LaneQC PoA) and was excluded from Cut #${ctx.cutHeight}.`,
          tone: 'danger',
        });
      } else if (ctx.mode === 'stalled-cut-lanes-live') {
        out.push({
          id: `sei-v${ctx.view}-poa-live`,
          kind: 'QUORUM',
          callout: `All 4 parallel lanes kept certifying f+1 (${poaThreshold}/${TOTAL_COMMITTEE_WEIGHT}) LaneQCs during the Cut Leader stall.`,
          tone: 'positive',
        });
      } else {
        out.push({
          id: `sei-v${ctx.view}-poa`,
          kind: 'QUORUM',
          callout: `${ctx.certifiedLaneCount}/4 data lanes cleared f+1 (${poaThreshold}/${TOTAL_COMMITTEE_WEIGHT}) LaneQC Proof-of-Availability.`,
          tone: 'positive',
        });
      }
    }

    if (visualMs >= 5200 && (this.emittedMask & 4) === 0) {
      this.emittedMask |= 4;
      if (ctx.mode === 'stalled-cut-lanes-live') {
        out.push({
          id: `sei-v${ctx.view}-timeoutqc`,
          kind: 'TIMEOUT',
          callout: `FullTimeoutVote reached >= 2f+1 (${cutThreshold}/${TOTAL_COMMITTEE_WEIGHT}) at ${VIEW_TIMEOUT_MS}ms, sealing TimeoutQC(${ctx.view}) with +${ctx.totalBacklogRemaining} lane blocks queued.`,
          tone: 'warning',
        });
      } else if (ctx.fastCommitPaperReached) {
        out.push({
          id: `sei-v${ctx.view}-fastcut`,
          kind: 'QUORUM',
          callout: `RoadBlockHeader Cut #${ctx.cutHeight} passed sei-chain >= 2f+1 (${cutThreshold}) CommitQC and hit 100/100 (SOSP 3f+1 FastCommit).`,
          tone: 'positive',
        });
      } else {
        out.push({
          id: `sei-v${ctx.view}-commitqc`,
          kind: 'QUORUM',
          callout: `RoadBlockHeader Cut #${ctx.cutHeight} sealed 2-phase PrepareQC -> CommitQC at ${ctx.profile.targetCutVoteWeight}/${TOTAL_COMMITTEE_WEIGHT} (>= 2f+1 = ${cutThreshold}).`,
          tone: 'positive',
        });
      }
    }

    if (visualMs >= 6800 && (this.emittedMask & 8) === 0) {
      this.emittedMask |= 8;
      if (!ctx.profile.cutLeaderStalled) {
        const topLane = ctx.mergeResult.orderedLanes[0];
        const droppedCount = ctx.mergeResult.droppedDuplicateHashes.length;
        out.push({
          id: `sei-v${ctx.view}-appqc`,
          kind: 'FINALIZED',
          callout: `Cut #${ctx.cutHeight} finalized (${ctx.totalCommittedBlocks} blocks): tip-priority merge led by ${topLane?.laneName ?? 'SeiyanPanda'}, pruned ${droppedCount} duplicate txs, sealed >= 2f+1 AppQC.`,
          tone: 'positive',
        });
      }
    }
  }

  private commitCurrentCycleToHistory(): void {
    const ctx = this.buildCutContext();

    const laneBlocksProduced = ctx.lanePlans.reduce(
      (sum, plan) => sum + (plan.poaCertified ? plan.newBlocksThisCycle : 0),
      0,
    );

    const nextTips: [number, number, number, number] = [
      this.laneCertifiedTip[0],
      this.laneCertifiedTip[1],
      this.laneCertifiedTip[2],
      this.laneCertifiedTip[3],
    ];
    const nextCommitted: [number, number, number, number] = [
      this.laneCommittedNext[0],
      this.laneCommittedNext[1],
      this.laneCommittedNext[2],
      this.laneCommittedNext[3],
    ];

    for (const plan of ctx.lanePlans) {
      const idx = plan.replicaIndex;
      const first = nextCommitted[idx] ?? 120;
      const baseTip = Math.max(
        nextTips[idx] ?? first,
        first + (ctx.profile.initialBacklogPerLane[idx] ?? 0),
      );
      if (plan.poaCertified) {
        nextTips[idx] = baseTip + plan.newBlocksThisCycle;
      } else {
        nextTips[idx] = baseTip;
      }
      if (!ctx.profile.cutLeaderStalled && plan.poaCertified) {
        nextCommitted[idx] = plan.range.next;
      }
    }

    const status: SeiCutHistoryStatus =
      ctx.mode === 'stalled-cut-lanes-live'
        ? 'TIMEOUT_QC'
        : ctx.mode === 'straggler-no-poa'
          ? 'PARTIAL_CUT'
          : ctx.mode === 'backlog-tip-merge'
            ? 'BACKLOG_CUT'
            : ctx.mode === 'two-phase-appqc'
              ? 'TWO_PHASE'
              : 'FAST_CUT';

    const record: SeiCutRecord = {
      view: ctx.view,
      cutHeight: ctx.cutHeight,
      leaderIndex: ctx.leaderIndex,
      mode: ctx.mode,
      status,
      lanesIncluded: ctx.profile.cutLeaderStalled ? 0 : ctx.certifiedLaneCount,
      committedBlocks: ctx.totalCommittedBlocks,
      laneBlocksProduced,
      fastCommitEligible: ctx.fastCommitPaperReached,
      appQcSealed: !ctx.profile.cutLeaderStalled,
      duplicateTxsDropped: ctx.profile.cutLeaderStalled
        ? 0
        : ctx.mergeResult.droppedDuplicateHashes.length,
    };

    this.laneCertifiedTip = nextTips;
    this.laneCommittedNext = nextCommitted;
    this.history = [...this.history, record].slice(-MAX_HISTORY);
    this.view += 1;
    if (!ctx.profile.cutLeaderStalled) {
      this.cutHeight += 1;
    }
    this.cycleIndex += 1;
    this.visualTimeMs = 0;
    this.emittedMask = 0;
  }

  private buildProducers(
    ctx: SeiCutContext,
    visualMs: number,
    poaProgress: number,
  ): readonly ProtocolProducer[] {
    const laneTickProgress = progressBetween(visualMs, 150, 7400);
    const poaThreshold = lanePoaQuorum(TOTAL_COMMITTEE_WEIGHT);

    return SEI_VALIDATORS.map((validator) => {
      const plan = ctx.lanePlans[validator.replicaIndex]!;
      const isLeader = validator.replicaIndex === ctx.leaderIndex;
      const isCutStalled = isLeader && ctx.profile.cutLeaderStalled;
      const isStraggler = !plan.poaCertified;
      const isFaulty = isCutStalled || isStraggler;

      const liveNew = Math.max(
        isStraggler ? 0 : 1,
        Math.round(plan.newBlocksThisCycle * laneTickProgress),
      );
      const livePoa = Math.round(plan.targetPoaWeight * poaProgress);
      const poaLiveOk = hasLanePoaQuorum(livePoa, TOTAL_COMMITTEE_WEIGHT);

      const metricLeft = isCutStalled
        ? `STALL · +${liveNew}L`
        : isStraggler
          ? `NO PoA (${livePoa})`
          : isLeader
            ? `CUT LDR · +${liveNew}L`
            : `LANE ${validator.replicaIndex} · +${liveNew}L`;

      const metricRight = isStraggler
        ? `< f+1 (${poaThreshold})`
        : plan.range.clamped
          ? `CAP ${plan.range.count}/${MAX_LANE_RANGE_IN_PROPOSAL}`
          : poaLiveOk
            ? `PoA ${livePoa}%`
            : `${LANE_BLOCK_INTERVAL_MS}ms`;

      const barPct = isStraggler
        ? clamp(Math.round((livePoa / poaThreshold) * 45), 10, 44)
        : clamp(
            Math.round(
              24 +
                (plan.range.count > 0 ? plan.range.count * 7 : liveNew * 7),
            ),
            22,
            100,
          );

      const inspect: ProtocolInspectable = {
        id: `sei-lane-${validator.id}-v${ctx.view}`,
        eyebrow: isLeader
          ? 'PARALLEL LANE + VIEW CUT LEADER'
          : 'PARALLEL ASYNC DATA LANE',
        title: `${validator.name} (Lane ${validator.replicaIndex} · ${validator.stake}% Stake)`,
        badge: isCutStalled
          ? 'CUT STALL · LANE LIVE'
          : isStraggler
            ? 'NO PoA (< f+1)'
            : isLeader
              ? 'CUT LEADER'
              : 'LANEQC OK',
        badgeTone: isStraggler
          ? 'danger'
          : isCutStalled
            ? 'warning'
            : isLeader
              ? 'accent'
              : 'positive',
        explainer: isCutStalled
          ? `${validator.name} stalled on emitting a RoadBlockHeader cut for View #${ctx.view} (heading to ${VIEW_TIMEOUT_MS}ms TimeoutQC), yet its own parallel data lane keeps producing ${LANE_BLOCK_INTERVAL_MS}ms batches and certifying f+1 LaneQCs.`
          : isStraggler
            ? `${validator.name} collected only ${plan.targetPoaWeight}/${TOTAL_COMMITTEE_WEIGHT} LaneQC votes, short of Committee.LaneQuorum() = f+1 (${poaThreshold}). Autobahn excludes its uncertified tip so other lanes never block.`
            : `${validator.name} drives independent Lane ${validator.replicaIndex} every ${LANE_BLOCK_INTERVAL_MS}ms, certifying f+1 (${poaThreshold}) LaneQC Proof-of-Availability for Range [${plan.range.first}, ${plan.range.next}) (max tip ${plan.maxTipGwei} gwei).`,
        rows: [
          {
            label: 'Replica Index & Stake',
            value: `Lane ${validator.replicaIndex} · ${validator.stake}/${TOTAL_COMMITTEE_WEIGHT}`,
          },
          {
            label: 'LaneQC PoA (f+1)',
            value: `${plan.targetPoaWeight} / ${poaThreshold} (${plan.poaCertified ? 'CERTIFIED' : 'BELOW f+1'})`,
            tone: plan.poaCertified ? 'positive' : 'danger',
          },
          {
            label: 'Committed LaneRange',
            value: ctx.profile.cutLeaderStalled
              ? `Queued (+${plan.newBlocksThisCycle} live blocks)`
              : `[${plan.range.first}, ${plan.range.next}) · ${plan.range.count} blks${plan.range.clamped ? ` (cap ${MAX_LANE_RANGE_IN_PROPOSAL})` : ''}`,
            tone: plan.range.clamped ? 'warning' : 'accent',
          },
          {
            label: 'Max Tx Tip (Merge Key)',
            value: `${plan.maxTipGwei} gwei`,
          },
        ],
        meter: {
          label: 'LaneQC Proof-of-Availability (f+1)',
          valueText: `${livePoa}/${TOTAL_COMMITTEE_WEIGHT} (need ${poaThreshold})`,
          pct: clamp(livePoa, 0, 100),
          tone: isStraggler ? 'danger' : poaLiveOk ? 'positive' : 'accent',
        },
        references: [
          SEI_REFS.laneQuorum,
          SEI_REFS.laneQc,
          SEI_REFS.maxLaneRange,
        ],
      };

      return {
        id: validator.id,
        name: validator.name,
        sublabel: isLeader
          ? `Cut Ldr · Lane ${validator.replicaIndex}`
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
    ctx: SeiCutContext,
    visualMs: number,
    poaThresholdCleared: boolean,
    cutQuorumCleared: boolean,
    fastCommitLive: boolean,
    currentPoaWeight: number,
    currentCutWeight: number,
    poaThreshold: number,
    cutThreshold: number,
  ): ProtocolVoterGroup {
    const active = visualMs >= QUARTER_DURATION_MS * 0.7;
    const isStalled = ctx.profile.cutLeaderStalled;
    const mood: 'idle' | 'happy' | 'alert' = !active
      ? 'idle'
      : isStalled
        ? cutQuorumCleared
          ? 'happy'
          : 'alert'
        : ctx.mode === 'straggler-no-poa' && !cutQuorumCleared
          ? 'alert'
          : cutQuorumCleared
            ? 'happy'
            : 'idle';

    const badgeText = isStalled
      ? cutQuorumCleared
        ? 'TMOQC 2f+1'
        : poaThresholdCleared
          ? 'LANES f+1'
          : 'TIMEOUT'
      : fastCommitLive
        ? '3f+1 FAST'
        : cutQuorumCleared
          ? 'CUT 2f+1'
          : poaThresholdCleared
            ? 'POA f+1'
            : 'VOTING';

    const inspect: ProtocolInspectable = {
      id: `sei-committee-v${ctx.view}`,
      eyebrow: 'AUTOBAHN COMMITTEE · DUAL QUORUMS',
      title: `Sei Giga Committee (${TOTAL_COMMITTEE_WEIGHT} Weight · f=${faultyStake(TOTAL_COMMITTEE_WEIGHT)})`,
      badge: badgeText,
      badgeTone: isStalled
        ? 'warning'
        : cutQuorumCleared
          ? 'positive'
          : 'accent',
      explainer:
        'Autobahn uses two distinct quorums in committee.go: f+1 (34/100) for parallel LaneQC Proof-of-Availability so data dissemination never waits for 2f+1, and total - f = 2f+1 (67/100) for PrepareQC, CommitQC, TimeoutQC, and AppQC. SOSP Autobahn additionally allows 1-round FastCommit at unanimous 3f+1 (100/100).',
      rows: [
        {
          label: 'Faulty Bound f',
          value: `floor((${TOTAL_COMMITTEE_WEIGHT} - 1) / 3) = ${faultyStake(TOTAL_COMMITTEE_WEIGHT)}`,
        },
        {
          label: 'LaneQC PoA (f+1)',
          value: `${currentPoaWeight} / ${poaThreshold} (${poaThresholdCleared ? 'PASS' : 'PENDING'})`,
          tone: poaThresholdCleared ? 'positive' : 'warning',
        },
        {
          label: isStalled
            ? 'TimeoutQC (2f+1)'
            : 'Prepare/Commit/AppQC (2f+1)',
          value: `${currentCutWeight} / ${cutThreshold} (${cutQuorumCleared ? 'SEALED' : 'GATHERING'})`,
          tone: cutQuorumCleared
            ? isStalled
              ? 'warning'
              : 'positive'
            : 'accent',
        },
        {
          label: 'Paper FastCommit (3f+1)',
          value: `${currentCutWeight} / ${TOTAL_COMMITTEE_WEIGHT} (${fastCommitLive ? '100% PAPER FAST' : '2-PHASE sei-chain'})`,
          tone: fastCommitLive ? 'positive' : 'neutral',
        },
      ],
      meter: {
        label: isStalled
          ? 'FullTimeoutVote Progress (2f+1)'
          : 'RoadBlock Cut Vote Progress (2f+1)',
        valueText: `${currentCutWeight}/${TOTAL_COMMITTEE_WEIGHT} (need ${cutThreshold})`,
        pct: clamp(currentCutWeight, 0, 100),
        tone: cutQuorumCleared ? (isStalled ? 'warning' : 'positive') : 'accent',
      },
      references: [
        SEI_REFS.maxValidators,
        SEI_REFS.laneQuorum,
        SEI_REFS.faultyWeight,
        SEI_REFS.commitQuorum,
        SEI_REFS.appQuorum,
      ],
    };

    return {
      title: 'Autobahn Committee',
      count: 4,
      badgeText,
      active,
      nodding: cutQuorumCleared || poaThresholdCleared,
      mood,
      inspect,
    };
  }

  private buildFlyingPackets(
    ctx: SeiCutContext,
    visualMs: number,
  ): readonly ProtocolFlyingPacket[] {
    const packets: ProtocolFlyingPacket[] = [];

    for (let i = 0; i < SEI_VALIDATORS.length; i += 1) {
      const validator = SEI_VALIDATORS[i]!;
      const plan = ctx.lanePlans[i]!;
      const start = 120 + i * 240;
      const end = start + 1850;
      const p = progressBetween(visualMs, start, end);
      if (p > 0.02 && p < 0.98) {
        packets.push({
          id: `sei-pkt-lane-${ctx.view}-${i}`,
          kind: 'envelope',
          fromZone: 'producer',
          producerIndex: i,
          toTier: 1,
          progress: p,
          label: plan.poaCertified ? `L${i}` : `L${i}?`,
          colorKey: validator.colorKey,
        });
      }

      if (ctx.mode === 'stalled-cut-lanes-live') {
        const wave2Start = 2800 + i * 260;
        const wave2End = wave2Start + 2100;
        const p2 = progressBetween(visualMs, wave2Start, wave2End);
        if (p2 > 0.02 && p2 < 0.98) {
          packets.push({
            id: `sei-pkt-lane-live-${ctx.view}-${i}`,
            kind: 'envelope',
            fromZone: 'producer',
            producerIndex: i,
            toTier: 1,
            progress: p2,
            label: `+L${i}`,
            colorKey: validator.colorKey,
          });
        }
      }
    }

    if (!ctx.profile.cutLeaderStalled) {
      const leader = SEI_VALIDATORS[ctx.leaderIndex] ?? SEI_VALIDATORS[0]!;
      const cutP = progressBetween(visualMs, 1700, 3600);
      if (cutP > 0.02 && cutP < 0.98) {
        packets.push({
          id: `sei-pkt-cut-${ctx.view}`,
          kind: 'parcel',
          fromZone: 'producer',
          producerIndex: ctx.leaderIndex,
          toTier: 2,
          progress: cutP,
          label: `CUT#${ctx.cutHeight}`,
          colorKey: leader.colorKey,
          blobCount: ctx.certifiedLaneCount,
        });
      }
    }

    const voteLabel = ctx.profile.cutLeaderStalled
      ? 'TMO'
      : ctx.fastCommitPaperReached
        ? 'FAST'
        : 'CUT';

    for (let i = 0; i < SEI_VALIDATORS.length; i += 1) {
      const validator = SEI_VALIDATORS[i]!;
      const start = 2400 + i * 340;
      const end = start + 1700;
      const p = progressBetween(visualMs, start, end);
      if (p > 0.02 && p < 0.98) {
        packets.push({
          id: `sei-pkt-vote-${ctx.view}-${i}`,
          kind: 'vote',
          fromZone: 'voters',
          producerIndex: i,
          toTier: i % 2 === 0 ? 2 : 3,
          progress: p,
          label: i === 0 ? 'PoA' : voteLabel,
          colorKey: validator.colorKey,
        });
      }
    }

    return packets;
  }

  private buildTier1(
    ctx: SeiCutContext,
    visualMs: number,
    activePhaseIndex: number,
    poaProgress: number,
  ): ProtocolTier1Data {
    const laneProgress = progressBetween(visualMs, 200, 6800);
    const poaThreshold = lanePoaQuorum(TOTAL_COMMITTEE_WEIGHT);

    const stepBars: readonly ProtocolStepBar[] = ctx.lanePlans.map((plan) => {
      const validator = SEI_VALIDATORS[plan.replicaIndex]!;
      const pct = !plan.poaCertified
        ? clamp(Math.round(plan.targetPoaWeight * poaProgress), 10, 30)
        : ctx.mode === 'stalled-cut-lanes-live'
          ? clamp(
              Math.round(25 + laneProgress * plan.newBlocksThisCycle * 7.5),
              20,
              100,
            )
          : ctx.mode === 'backlog-tip-merge'
            ? clamp(Math.round(45 + laneProgress * 55), 40, 100)
            : clamp(
                Math.round(
                  35 +
                    poaProgress * 55 +
                    (plan.replicaIndex === ctx.leaderIndex ? 8 : 0),
                ),
                20,
                100,
              );

      return {
        label: validator.shortName,
        pct,
        colorKey: validator.colorKey,
        highlight:
          plan.replicaIndex === ctx.leaderIndex &&
          !ctx.profile.cutLeaderStalled,
      };
    });

    const cardHeadline =
      ctx.mode === 'stalled-cut-lanes-live'
        ? `4/4 Lanes Streaming (+${ctx.totalBacklogRemaining} blks queued)`
        : ctx.mode === 'straggler-no-poa'
          ? '3/4 Lanes Certified · TurboCut < f+1 PoA'
          : ctx.mode === 'backlog-tip-merge'
            ? `Backlog Clamped at ${MAX_LANE_RANGE_IN_PROPOSAL}/lane (${ctx.totalCommittedBlocks} blks)`
            : `4 Parallel Data Lanes -> Cut #${ctx.cutHeight}`;

    const cardTags: readonly ProtocolTier1Tag[] =
      ctx.mode === 'stalled-cut-lanes-live'
        ? [
            { text: `${LANE_BLOCK_INTERVAL_MS}ms NON-BLOCKING`, tone: 'positive' },
            { text: 'CUT LEADER STALL', tone: 'warning' },
            { text: `+${ctx.totalBacklogRemaining} QUEUED`, tone: 'accent' },
          ]
        : ctx.mode === 'straggler-no-poa'
          ? [
              { text: `f+1 = ${poaThreshold} POA`, tone: 'accent' },
              { text: 'TURBOCUT 28/34', tone: 'danger' },
              { text: '3/4 COMMIT', tone: 'positive' },
            ]
          : ctx.mode === 'backlog-tip-merge'
            ? [
                { text: `CAP ${MAX_LANE_RANGE_IN_PROPOSAL}/LANE`, tone: 'warning' },
                { text: `${ctx.totalCommittedBlocks} BLKS/CUT`, tone: 'positive' },
                { text: `${ctx.totalBacklogRemaining} NEXT CUT`, tone: 'accent' },
              ]
            : [
                { text: `${LANE_BLOCK_INTERVAL_MS}ms LANES`, tone: 'accent' },
                { text: `f+1 POA (${poaThreshold})`, tone: 'positive' },
                { text: `${ctx.totalCommittedBlocks} BLKS`, tone: 'neutral' },
              ];

    const sealLabel =
      ctx.mode === 'stalled-cut-lanes-live'
        ? 'LANES LIVE'
        : ctx.mode === 'straggler-no-poa'
          ? '3/4 POA'
          : ctx.mode === 'backlog-tip-merge'
            ? 'CAP 10 OK'
            : '4/4 POA OK';

    const sealTone: FrameTone =
      ctx.mode === 'straggler-no-poa'
        ? 'warning'
        : 'positive';

    const inspect: ProtocolInspectable = {
      id: `sei-tier1-lanes-v${ctx.view}`,
      eyebrow: 'TIER 1 · PARALLEL ASYNC DATA LANES',
      title: cardHeadline,
      badge: sealLabel,
      badgeTone: sealTone,
      explainer:
        ctx.mode === 'stalled-cut-lanes-live'
          ? `Even though the Cut Leader stalled for View #${ctx.view}, Autobahn decouples data dissemination from global cuts. All 4 lanes keep emitting every ${LANE_BLOCK_INTERVAL_MS}ms and gathering f+1 (${poaThreshold}) LaneQCs.`
          : ctx.mode === 'backlog-tip-merge'
            ? `After a cut timeout, parallel lanes hold > 10 certified blocks each. RoadBlockHeader enforces MaxLaneRangeInProposal = ${MAX_LANE_RANGE_IN_PROPOSAL} so Cut #${ctx.cutHeight} drains 40 blocks cleanly while ${ctx.totalBacklogRemaining} extra blocks wait for Cut #${ctx.cutHeight + 1}.`
            : `Every validator runs an independent data lane emitting every ${LANE_BLOCK_INTERVAL_MS}ms. A batch earns a LaneQC Proof-of-Availability at f+1 (${poaThreshold}/${TOTAL_COMMITTEE_WEIGHT}) votes, guaranteeing >= 1 honest holder.`,
      rows: ctx.lanePlans.map((plan) => ({
        label: `Lane ${plan.replicaIndex} · ${plan.laneName}`,
        value: ctx.profile.cutLeaderStalled
          ? `PoA ${plan.targetPoaWeight}% · +${plan.newBlocksThisCycle} queued`
          : plan.poaCertified
            ? `[${plan.range.first}, ${plan.range.next}) · PoA ${plan.targetPoaWeight}%${plan.range.clamped ? ` (clamped +${plan.range.backlogRemaining})` : ''}`
            : `Excluded · PoA ${plan.targetPoaWeight}% < ${poaThreshold}`,
        tone: !plan.poaCertified
          ? 'danger'
          : plan.range.clamped
            ? 'warning'
            : 'positive',
      })),
      references: [
        SEI_REFS.autobahnParams,
        SEI_REFS.laneQuorum,
        SEI_REFS.laneQc,
        SEI_REFS.maxLaneRange,
      ],
    };

    return {
      title: `1 · Parallel Data Lanes (${LANE_BLOCK_INTERVAL_MS}ms)`,
      timing: `0–${Math.round(ctx.profile.realDurationMs * 0.25)}ms`,
      subtitle: `${ctx.certifiedLaneCount}/4 certified LaneQCs · f+1 = ${poaThreshold}/${TOTAL_COMMITTEE_WEIGHT}`,
      active: activePhaseIndex === 0,
      chartTitle: 'Parallel Lane PoA & Depth',
      chartRightLabel: `Max ${MAX_LANE_RANGE_IN_PROPOSAL}/lane`,
      stepBars,
      cardHeadline,
      cardTags,
      cardFooter: `LaneBlockInterval=${LANE_BLOCK_INTERVAL_MS}ms · MinRoadBlockInterval=${MIN_ROAD_BLOCK_INTERVAL_MS}ms · MaxLaneRange=${MAX_LANE_RANGE_IN_PROPOSAL}`,
      sealLabel,
      sealTone,
      sealStamped: visualMs >= 1300,
      proposerMood: ctx.profile.cutLeaderStalled
        ? 'alert'
        : ctx.mode === 'straggler-no-poa'
          ? 'alert'
          : visualMs >= 1300
            ? 'happy'
            : 'idle',
      inspect,
    };
  }

  private buildTier2(
    ctx: SeiCutContext,
    visualMs: number,
    activePhaseIndex: number,
    currentPoaWeight: number,
    currentCutWeight: number,
    poaThresholdCleared: boolean,
    cutQuorumCleared: boolean,
    fastCommitLive: boolean,
    poaThreshold: number,
    cutThreshold: number,
  ): ProtocolTier2Data {
    const isStalled = ctx.profile.cutLeaderStalled;
    const isStraggler = ctx.mode === 'straggler-no-poa';

    const topMeter: ProtocolMeter = {
      label: isStraggler
        ? 'Straggler LaneQC PoA (f+1 = 34)'
        : 'LaneQC Proof-of-Availability (f+1)',
      valueText: `${currentPoaWeight}/${TOTAL_COMMITTEE_WEIGHT} (need ${poaThreshold})`,
      fillPct: clamp(currentPoaWeight, 0, 100),
      thresholdPct: poaThreshold,
      thresholdLabel: `f+1 (${poaThreshold})`,
      tone: isStraggler
        ? 'danger'
        : poaThresholdCleared
          ? 'positive'
          : 'accent',
    };

    const bottomMeter: ProtocolMeter = {
      label: isStalled
        ? `FullTimeoutVote -> TimeoutQC (2f+1 · ${VIEW_TIMEOUT_MS}ms)`
        : ctx.fastCommitPaperReached
          ? 'Cut PrepareQC/CommitQC (2f+1 · Paper 3f+1)'
          : 'RoadBlock PrepareQC -> CommitQC (2f+1)',
      valueText: `${currentCutWeight}/${TOTAL_COMMITTEE_WEIGHT} (need ${cutThreshold})`,
      fillPct: clamp(currentCutWeight, 0, 100),
      thresholdPct: cutThreshold,
      thresholdLabel: `2f+1 (${cutThreshold})`,
      tone: cutQuorumCleared
        ? isStalled
          ? 'warning'
          : 'positive'
        : 'accent',
    };

    const parcelState: ProtocolTier2Data['parcelState'] = isStalled
      ? 'withheld'
      : visualMs < 1100
        ? 'none'
        : visualMs < 3300
          ? 'arriving'
          : 'delivered';

    const topBadge = isStraggler
      ? { text: '28 < 34 EXCLUDED', tone: 'danger' as FrameTone }
      : poaThresholdCleared
        ? { text: 'f+1 PoA OK', tone: 'positive' as FrameTone }
        : undefined;

    const bottomBadge = cutQuorumCleared
      ? {
          text: isStalled
            ? 'TIMEOUTQC'
            : fastCommitLive
              ? '2f+1 · 3f+1 FAST'
              : 'COMMITQC',
          tone: (isStalled ? 'warning' : 'positive') as FrameTone,
        }
      : undefined;

    const inspect: ProtocolInspectable = {
      id: `sei-tier2-quorums-v${ctx.view}`,
      eyebrow: 'TIER 2 · DUAL QUORUM GATE (f+1 vs 2f+1)',
      title: isStalled
        ? `TimeoutQC (${VIEW_TIMEOUT_MS}ms) While Lanes Stay Live`
        : `LaneQC (f+1) -> RoadBlock Cut (2f+1)`,
      badge: isStalled
        ? cutQuorumCleared
          ? 'TIMEOUTQC'
          : 'WAITING TMO'
        : fastCommitLive
          ? '3f+1 PAPER FAST'
          : cutQuorumCleared
            ? 'COMMITQC'
            : 'VOTING',
      badgeTone: isStalled
        ? 'warning'
        : cutQuorumCleared
          ? 'positive'
          : 'accent',
      explainer: isStalled
        ? `ViewTimeout = ProposalTimeout = ${PROPOSAL_TIMEOUT_MS}ms. Validators broadcast FullTimeoutVote until >= 2f+1 (${cutThreshold}) seals TimeoutQC to rotate the Cut Leader, while LaneQC PoA (f+1 = ${poaThreshold}) continues unimpeded.`
        : `sei-chain separates availability (Committee.LaneQuorum = f+1 = ${poaThreshold}) from consensus ordering (PrepareQuorum = CommitQuorum = total - f = ${cutThreshold}). Reaching 100/100 additionally satisfies the SOSP Autobahn 1-round 3f+1 FastCommit rule.`,
      rows: [
        {
          label: 'Committee.LaneQuorum (f+1)',
          value: `${currentPoaWeight} >= ${poaThreshold} (${poaThresholdCleared ? 'PASS' : 'FAIL'})`,
          tone: poaThresholdCleared ? 'positive' : 'danger',
        },
        {
          label: 'Prepare/Commit/TimeoutQC (2f+1)',
          value: `${currentCutWeight} >= ${cutThreshold} (${cutQuorumCleared ? 'SEALED' : 'PENDING'})`,
          tone: cutQuorumCleared ? (isStalled ? 'warning' : 'positive') : 'accent',
        },
        {
          label: 'SOSP Paper FastCommit (3f+1)',
          value: `${currentCutWeight} >= ${TOTAL_COMMITTEE_WEIGHT} (${fastCommitLive ? 'UNANIMOUS' : '2-PHASE'})`,
          tone: fastCommitLive ? 'positive' : 'neutral',
        },
        {
          label: 'RoadBlockHeader Payload',
          value:
            parcelState === 'withheld'
              ? 'Withheld (Cut Leader stalled; lanes still live)'
              : `${ctx.certifiedLaneCount}/4 LaneQC tips (${ctx.totalCommittedBlocks} blks · ${parcelState})`,
          tone: parcelState === 'withheld' ? 'warning' : 'positive',
        },
      ],
      meter: {
        label: isStalled ? 'TimeoutQC Weight (2f+1)' : 'CommitQC Weight (2f+1)',
        valueText: `${currentCutWeight}/${TOTAL_COMMITTEE_WEIGHT}`,
        pct: clamp(currentCutWeight, 0, 100),
        tone: cutQuorumCleared ? (isStalled ? 'warning' : 'positive') : 'accent',
      },
      references: [
        SEI_REFS.laneQuorum,
        SEI_REFS.prepareQuorum,
        SEI_REFS.commitQuorum,
        SEI_REFS.fullTimeoutVote,
      ],
    };

    return {
      title: '2 · f+1 PoA & 2f+1 Cut Quorums',
      timing: `${Math.round(ctx.profile.realDurationMs * 0.25)}–${Math.round(ctx.profile.realDurationMs * 0.75)}ms`,
      subtitle: isStalled
        ? `Lanes f+1 (${poaThreshold}) live · TimeoutQC 2f+1 (${cutThreshold})`
        : `LaneQC f+1 (${poaThreshold}) · Cut 2f+1 (${cutThreshold})`,
      active: activePhaseIndex === 1 || activePhaseIndex === 2,
      topMeter,
      ...(topBadge !== undefined ? { topBadge } : {}),
      bottomMeter,
      ...(bottomBadge !== undefined ? { bottomBadge } : {}),
      parcelState,
      parcelBlobs: isStalled ? 0 : ctx.certifiedLaneCount,
      inspect,
    };
  }

  private buildTier3(
    ctx: SeiCutContext,
    visualMs: number,
    activePhaseIndex: number,
    cutQuorumCleared: boolean,
    fastCommitLive: boolean,
    appQcCleared: boolean,
    currentAppQcWeight: number,
    execStageActive: boolean,
  ): ProtocolTier3Data {
    const isStalled = ctx.profile.cutLeaderStalled;
    const cutThreshold = cutBftQuorum(TOTAL_COMMITTEE_WEIGHT);
    const cutFillPct = isStalled
      ? Math.round(progressBetween(visualMs, 3400, 6200) * 100)
      : Math.round(progressBetween(visualMs, 3400, 5800) * 100);

    const meters: readonly ProtocolMeter[] = [
      {
        label: isStalled
          ? `TimeoutQC Rotation (${VIEW_TIMEOUT_MS}ms)`
          : ctx.fastCommitPaperReached
            ? 'Cut Commit (2f+1 sei-chain / 3f+1 Paper)'
            : '2-Phase PrepareQC -> CommitQC (2f+1)',
        valueText: isStalled
          ? `TimeoutQC(V#${ctx.view}) · +${ctx.totalBacklogRemaining} lane blks`
          : fastCommitLive
            ? `Cut #${ctx.cutHeight} · 100% FastCommit`
            : `Cut #${ctx.cutHeight} · ${ctx.totalCommittedBlocks} blks (${ctx.certifiedLaneCount}/4 lanes)`,
        fillPct: clamp(cutFillPct, 0, 100),
        thresholdPct: cutThreshold,
        thresholdLabel: `2f+1 (${cutThreshold})`,
        tone: isStalled
          ? 'warning'
          : cutQuorumCleared
            ? 'positive'
            : 'accent',
      },
      {
        label: `Async EVM & AppQC (2f+1 · ${TARGET_GIGAGAS_PER_SEC} Gigagas)`,
        valueText: isStalled
          ? 'Paused until next cut (lanes keep streaming)'
          : `${currentAppQcWeight}/${TOTAL_COMMITTEE_WEIGHT} · ${ctx.profile.gigagasRate.toFixed(1)} Ggas/s · -${ctx.mergeResult.droppedDuplicateHashes.length} dupes`,
        fillPct: isStalled ? 10 : clamp(currentAppQcWeight, 0, 100),
        thresholdPct: cutThreshold,
        thresholdLabel: `AppQC (${cutThreshold})`,
        tone: isStalled
          ? 'neutral'
          : appQcCleared
            ? 'positive'
            : 'accent',
      },
    ];

    const sealLabel = isStalled
      ? cutQuorumCleared
        ? 'TIMEOUTQC'
        : 'TIMING OUT'
      : ctx.mode === 'straggler-no-poa'
        ? appQcCleared
          ? '3/4 FINAL'
          : 'PARTIAL CUT'
        : ctx.mode === 'backlog-tip-merge'
          ? appQcCleared
            ? '40-BLK MERGE'
            : 'CLAMPED 10'
          : ctx.mode === 'two-phase-appqc'
            ? appQcCleared
              ? 'APPQC FINAL'
              : '2-PHASE CUT'
            : fastCommitLive && execStageActive
              ? 'FAST + APPQC'
              : cutQuorumCleared
                ? 'CUT SEALED'
                : 'ORDERING';

    const sealTone: FrameTone = isStalled
      ? 'warning'
      : ctx.mode === 'straggler-no-poa'
        ? appQcCleared
          ? 'positive'
          : 'warning'
        : appQcCleared || cutQuorumCleared
          ? 'positive'
          : 'accent';

    const graphNodes = this.buildGraphNodes(
      ctx,
      cutQuorumCleared,
      appQcCleared,
      execStageActive,
    );

    const inspect: ProtocolInspectable = {
      id: `sei-tier3-dag-v${ctx.view}`,
      eyebrow: 'TIER 3 · PARALLEL LANES -> ROADBLOCK CUT & APPQC',
      title: `RoadBlockHeader Cut #${ctx.cutHeight} & Tip-Priority Merge`,
      badge: sealLabel,
      badgeTone: sealTone,
      explainer: isStalled
        ? `TimeoutQC(${ctx.view}) rotates the Cut Leader at ${VIEW_TIMEOUT_MS}ms while all 4 lanes retain their certified f+1 LaneQCs. The next Cut Leader packs the accumulated LaneRange [first, next) into a single RoadBlockHeader.`
        : `CommitQC locks global cut order across ${ctx.certifiedLaneCount} lanes (${ctx.totalCommittedBlocks} blocks). Off-path execution sorts lanes by descending max tip (tie-break replica index), drops ${ctx.mergeResult.droppedDuplicateHashes.length} duplicate tx hashes, runs Block-STM, and seals >= 2f+1 AppQC.`,
      rows: [
        {
          label: 'RoadBlockHeader Cut',
          value: isStalled
            ? `Timed out at View #${ctx.view}`
            : `Cut #${ctx.cutHeight} (${ctx.totalCommittedBlocks} blocks)`,
          tone: isStalled ? 'warning' : 'positive',
        },
        {
          label: 'Tip-Priority Lane Order',
          value:
            ctx.mergeResult.orderedLanes.length === 0
              ? 'Awaiting next cut'
              : ctx.mergeResult.orderedLanes
                  .map((l) => `L${l.replicaIndex}(${l.maxTipGwei}g)`)
                  .join(' > '),
        },
        {
          label: 'Cross-Lane Dedup',
          value: `${ctx.mergeResult.orderedTxs.length} unique · ${ctx.mergeResult.droppedDuplicateHashes.length} dupes pruned`,
        },
        {
          label: 'AppQC Threshold (>= 2f+1)',
          value: `${currentAppQcWeight} / ${cutThreshold} (${appQcCleared ? 'CERTIFIED' : 'PENDING'})`,
          tone: appQcCleared ? 'positive' : 'neutral',
        },
      ],
      references: [
        SEI_REFS.roadBlockHeader,
        SEI_REFS.maxLaneRange,
        SEI_REFS.appQc,
        SEI_REFS.appQuorum,
      ],
    };

    return {
      title: '3 · Parallel-Lane-to-Cut DAG & AppQC',
      timing: `${Math.round(ctx.profile.realDurationMs * 0.75)}–${ctx.profile.realDurationMs}ms`,
      subtitle: isStalled
        ? `TimeoutQC(V#${ctx.view}) · Lanes never stall`
        : `${ctx.certifiedLaneCount} lanes -> Cut #${ctx.cutHeight} -> AppQC (${ctx.profile.gigagasRate.toFixed(1)} Ggas/s)`,
      active: activePhaseIndex === 3,
      meters,
      sealLabel,
      sealTone,
      inspectorSign: isStalled
        ? 'empty'
        : cutQuorumCleared
          ? 'full'
          : 'none',
      graphTitle: 'Parallel Lanes -> RoadBlock Cut',
      graphBadge: { text: sealLabel, tone: sealTone },
      graphNodes,
      inspect,
    };
  }

  private buildGraphNodes(
    ctx: SeiCutContext,
    cutQuorumCleared: boolean,
    appQcCleared: boolean,
    execStageActive: boolean,
  ): readonly ProtocolGraphNode[] {
    const nodes: ProtocolGraphNode[] = [];
    const poaThreshold = lanePoaQuorum(TOTAL_COMMITTEE_WEIGHT);
    const cutThreshold = cutBftQuorum(TOTAL_COMMITTEE_WEIGHT);

    for (const plan of ctx.lanePlans) {
      const laneId = `sei-dag-lane-${plan.replicaIndex}-v${ctx.view}`;
      const isExcluded = !plan.poaCertified;
      const laneLabel = ctx.profile.cutLeaderStalled
        ? `L${plan.replicaIndex} +${plan.newBlocksThisCycle} PoA`
        : isExcluded
          ? `L${plan.replicaIndex} NO PoA`
          : plan.range.clamped
            ? `L${plan.replicaIndex} CAP 10`
            : `L${plan.replicaIndex} [${plan.range.first},${plan.range.next})`;
      const laneTone: FrameTone = isExcluded
        ? 'danger'
        : plan.range.clamped
          ? 'accent'
          : 'positive';

      nodes.push({
        id: laneId,
        column: 0,
        row: plan.replicaIndex,
        label: laneLabel,
        tone: laneTone,
        isHead: false,
        isOrphaned: isExcluded,
        parentId: null,
        inspect: {
          id: `inspect-${laneId}`,
          eyebrow: 'PARALLEL DATA LANE TIP',
          title: `Lane ${plan.replicaIndex} · ${plan.laneName}`,
          badge: isExcluded ? '< f+1 EXCLUDED' : 'LANEQC f+1',
          badgeTone: laneTone,
          explainer: isExcluded
            ? `${plan.laneName} only reached ${plan.targetPoaWeight}/${TOTAL_COMMITTEE_WEIGHT} (< f+1 = ${poaThreshold}) and is omitted from Cut #${ctx.cutHeight}.`
            : `Certified f+1 LaneQC tip for ${plan.laneName}. Chains its prefix so the Cut Leader references only this compact tip.`,
          rows: [
            {
              label: 'LaneQC PoA Weight',
              value: `${plan.targetPoaWeight} / ${poaThreshold}`,
              tone: isExcluded ? 'danger' : 'positive',
            },
            {
              label: 'Range [first, next)',
              value: ctx.profile.cutLeaderStalled
                ? `Queued +${plan.newBlocksThisCycle} blocks`
                : `[${plan.range.first}, ${plan.range.next}) (${plan.range.count} blks)`,
            },
            {
              label: 'Max Tx Tip',
              value: `${plan.maxTipGwei} gwei`,
            },
          ],
          references: [SEI_REFS.laneQc, SEI_REFS.laneQuorum, SEI_REFS.maxLaneRange],
        },
      });
    }

    const prevRecord = this.history[this.history.length - 1];
    const prevId = `sei-dag-prev-v${ctx.view}`;
    const prevWasTimeout = prevRecord?.status === 'TIMEOUT_QC';
    const prevCutHeight = prevRecord?.cutHeight ?? ctx.cutHeight - 1;

    nodes.push({
      id: prevId,
      column: 1,
      row: prevWasTimeout ? 2 : 1,
      label: prevWasTimeout
        ? `TMOQC V#${prevRecord.view}`
        : `Cut #${prevCutHeight}`,
      tone: prevWasTimeout ? 'warning' : 'positive',
      isHead: false,
      isOrphaned: prevWasTimeout,
      parentId: `sei-dag-lane-0-v${ctx.view}`,
      inspect: {
        id: `inspect-${prevId}`,
        eyebrow: prevWasTimeout ? 'PRIOR TIMEOUT CERTIFICATE' : 'PRIOR ROADBLOCK CUT',
        title: prevWasTimeout
          ? `TimeoutQC View #${prevRecord.view}`
          : `RoadBlock Cut #${prevCutHeight}`,
        badge: prevWasTimeout ? 'NON-BLOCKING' : 'FINALIZED',
        badgeTone: prevWasTimeout ? 'warning' : 'positive',
        explainer: prevWasTimeout
          ? `View #${prevRecord.view} timed out at ${VIEW_TIMEOUT_MS}ms while lanes accumulated +${prevRecord.laneBlocksProduced} certified blocks for instant catch-up.`
          : `Previous finalized RoadBlockHeader cut anchoring the consensus chain.`,
        rows: [
          { label: 'Cut Height', value: `#${prevCutHeight}` },
          {
            label: 'Blocks Committed',
            value: `${prevRecord?.committedBlocks ?? 8} lane blocks`,
          },
          {
            label: 'Lanes Produced',
            value: `+${prevRecord?.laneBlocksProduced ?? 8} blocks`,
          },
        ],
        references: [SEI_REFS.roadBlockHeader, SEI_REFS.fullTimeoutVote],
      },
    });

    const currentCutId = `sei-dag-cut-v${ctx.view}`;
    const isStalled = ctx.profile.cutLeaderStalled;
    const currentTone: FrameTone = isStalled
      ? 'warning'
      : cutQuorumCleared
        ? 'positive'
        : 'accent';

    nodes.push({
      id: currentCutId,
      column: 2,
      row: isStalled ? 2 : 1,
      label: isStalled
        ? `TimeoutQC V#${ctx.view}`
        : `Cut #${ctx.cutHeight} (${ctx.totalCommittedBlocks})`,
      tone: currentTone,
      isHead: !isStalled,
      isOrphaned: isStalled,
      parentId: prevId,
      inspect: {
        id: `inspect-${currentCutId}`,
        eyebrow: isStalled ? 'VIEW TIMEOUT CERTIFICATE' : 'ACTIVE ROADBLOCKHEADER CUT',
        title: isStalled
          ? `TimeoutQC · View #${ctx.view}`
          : `RoadBlockHeader Cut #${ctx.cutHeight}`,
        badge: isStalled
          ? '2f+1 TIMEOUTQC'
          : ctx.fastCommitPaperReached
            ? '2f+1 / 3f+1'
            : '2f+1 COMMITQC',
        badgeTone: currentTone,
        explainer: ctx.profile.note,
        rows: [
          { label: 'View', value: `#${ctx.view}` },
          { label: 'Included Lanes', value: `${isStalled ? 0 : ctx.certifiedLaneCount} / 4` },
          { label: 'Committed Blocks', value: `${ctx.totalCommittedBlocks}` },
          { label: 'BFT Quorum (2f+1)', value: `${cutThreshold}/${TOTAL_COMMITTEE_WEIGHT}` },
        ],
        references: [
          SEI_REFS.roadBlockHeader,
          SEI_REFS.commitQuorum,
          SEI_REFS.fullTimeoutVote,
        ],
      },
    });

    const appId = `sei-dag-appqc-v${ctx.view}`;
    const appTone: FrameTone = isStalled
      ? 'accent'
      : appQcCleared && execStageActive
        ? 'positive'
        : 'accent';

    nodes.push({
      id: appId,
      column: 3,
      row: 1,
      label: isStalled
        ? `Queue +${ctx.totalBacklogRemaining}`
        : appQcCleared
          ? `AppQC #${ctx.cutHeight}`
          : `Merge #${ctx.cutHeight}`,
      tone: appTone,
      isHead: !isStalled && appQcCleared,
      isOrphaned: false,
      parentId: currentCutId,
      inspect: {
        id: `inspect-${appId}`,
        eyebrow: isStalled ? 'NON-BLOCKING CATCH-UP BUFFER' : 'ASYNC EVM & APPQC',
        title: isStalled
          ? `Next-Cut Lane Backlog (+${ctx.totalBacklogRemaining} blocks)`
          : `Async AppQC · Cut #${ctx.cutHeight}`,
        badge: isStalled
          ? 'ZERO HANGOVER'
          : appQcCleared
            ? 'APPQC 2f+1'
            : 'EXECUTING',
        badgeTone: appTone,
        explainer: isStalled
          ? `Certified f+1 LaneQCs stay buffered across all 4 lanes so the next Cut Leader drains up to ${MAX_LANE_RANGE_IN_PROPOSAL} blocks per lane in one cut.`
          : `Deterministic tip-priority lane merge ordered ${ctx.mergeResult.orderedTxs.length} unique txs, pruned ${ctx.mergeResult.droppedDuplicateHashes.length} duplicate hashes, and certified state via >= 2f+1 AppQC.`,
        rows: [
          {
            label: 'Unique Merged Txs',
            value: `${ctx.mergeResult.orderedTxs.length}`,
          },
          {
            label: 'Duplicate Hashes Pruned',
            value: `${ctx.mergeResult.droppedDuplicateHashes.length}`,
          },
          {
            label: 'AppQC Quorum (2f+1)',
            value: `${cutThreshold}/${TOTAL_COMMITTEE_WEIGHT}`,
          },
        ],
        references: [SEI_REFS.appQc, SEI_REFS.appQuorum],
      },
    });

    return nodes;
  }

  private buildTier4(
    ctx: SeiCutContext,
    activePhaseIndex: number,
    cutQuorumCleared: boolean,
    appQcCleared: boolean,
    execStageActive: boolean,
  ): ProtocolTier4Data {
    const historySlice = this.history.slice(-5);
    const ribbon: ProtocolRibbonBlock[] = historySlice.map((rec) => {
      const { badge, tone } = statusBadgeForRecord(rec.status);
      const leader = SEI_VALIDATORS[rec.leaderIndex] ?? SEI_VALIDATORS[0]!;
      const isTimeout = rec.status === 'TIMEOUT_QC';

      return {
        id: `sei-ribbon-v${rec.view}`,
        label: isTimeout ? `V#${rec.view}` : `Cut #${rec.cutHeight}`,
        badge,
        tone,
        isCurrent: false,
        isOrphaned: isTimeout,
        isSplitEmpty: isTimeout,
        inspect: {
          id: `inspect-sei-ribbon-v${rec.view}`,
          eyebrow: 'CHAIN RIBBON · HISTORICAL CUT',
          title: isTimeout
            ? `View #${rec.view} TimeoutQC · ${leader.name}`
            : `RoadBlock Cut #${rec.cutHeight} · ${leader.name}`,
          badge,
          badgeTone: tone,
          explainer: isTimeout
            ? `Cut Leader ${leader.name} timed out at ${VIEW_TIMEOUT_MS}ms while parallel lanes produced +${rec.laneBlocksProduced} certified blocks.`
            : `Committed ${rec.committedBlocks} blocks across ${rec.lanesIncluded}/4 lanes, pruned ${rec.duplicateTxsDropped} cross-lane duplicate txs, and sealed AppQC.`,
          rows: [
            { label: 'View', value: `#${rec.view}` },
            { label: 'Cut Leader', value: leader.name },
            { label: 'Lanes Included', value: `${rec.lanesIncluded} / 4` },
            { label: 'Committed Blocks', value: `${rec.committedBlocks}` },
            { label: 'Duplicate Txs Dropped', value: `${rec.duplicateTxsDropped}` },
          ],
          references: [SEI_REFS.roadBlockHeader, SEI_REFS.appQc],
        },
      };
    });

    const currentBadge = ctx.profile.cutLeaderStalled
      ? 'TMO QC'
      : ctx.mode === 'straggler-no-poa'
        ? '3/4 CUT'
        : ctx.mode === 'backlog-tip-merge'
          ? '40 BLKS'
          : appQcCleared
            ? 'APPQC'
            : cutQuorumCleared
              ? 'CUT OK'
              : 'LANES';

    const currentTone: FrameTone = ctx.profile.cutLeaderStalled
      ? 'warning'
      : ctx.mode === 'straggler-no-poa'
        ? 'warning'
        : cutQuorumCleared
          ? 'positive'
          : 'accent';

    ribbon.push({
      id: `sei-ribbon-v${ctx.view}`,
      label: ctx.profile.cutLeaderStalled
        ? `V#${ctx.view}`
        : `Cut #${ctx.cutHeight}`,
      badge: currentBadge,
      tone: currentTone,
      isCurrent: true,
      isOrphaned: false,
      isSplitEmpty: ctx.profile.cutLeaderStalled,
      inspect: {
        id: `inspect-sei-ribbon-v${ctx.view}`,
        eyebrow: 'CHAIN RIBBON · ACTIVE CUT',
        title: ctx.profile.cutLeaderStalled
          ? `Active Timeout View #${ctx.view}`
          : `Active RoadBlock Cut #${ctx.cutHeight}`,
        badge: currentBadge,
        badgeTone: currentTone,
        explainer: ctx.profile.note,
        rows: [
          { label: 'Mode', value: ctx.mode },
          { label: 'Certified Lanes', value: `${ctx.certifiedLaneCount} / 4` },
          { label: 'Committed Blocks', value: `${ctx.totalCommittedBlocks}` },
          {
            label: 'Duplicate Txs Pruned',
            value: `${ctx.mergeResult.droppedDuplicateHashes.length}`,
          },
        ],
        references: [SEI_REFS.roadBlockHeader, SEI_REFS.appQc],
      },
    });

    const footerCells: ProtocolFooterCell[] = SEI_VALIDATORS.map(
      (_validator, rankIndex) => {
        const mergedLane = ctx.mergeResult.orderedLanes[rankIndex];
        if (mergedLane === undefined) {
          const fallbackPlan =
            ctx.lanePlans.find((p) => !p.poaCertified) ??
            ctx.lanePlans[rankIndex]!;
          const isStalled = ctx.profile.cutLeaderStalled;
          return {
            id: `sei-merge-slot-${rankIndex}-v${ctx.view}`,
            label: isStalled
              ? `L${fallbackPlan.replicaIndex} ${fallbackPlan.shortName}`
              : `L${fallbackPlan.replicaIndex} EXCLUDED`,
            badge: isStalled ? 'QUEUED' : 'NO PoA',
            tone: isStalled ? 'warning' : 'danger',
            pips: [isStalled, false, false] as const,
            meta: isStalled
              ? `+${fallbackPlan.newBlocksThisCycle} blks · f+1 OK`
              : `${fallbackPlan.targetPoaWeight}% < ${lanePoaQuorum(TOTAL_COMMITTEE_WEIGHT)}% PoA`,
            inspect: {
              id: `inspect-sei-merge-slot-${rankIndex}-v${ctx.view}`,
              eyebrow: isStalled
                ? 'BUFFERED LANE · NEXT CUT'
                : 'EXCLUDED STRAGGLER LANE',
              title: `${fallbackPlan.laneName} (Lane ${fallbackPlan.replicaIndex})`,
              badge: isStalled ? 'QUEUED' : 'NO PoA',
              badgeTone: isStalled ? 'warning' : 'danger',
              explainer: isStalled
                ? `Lane ${fallbackPlan.replicaIndex} kept certifying f+1 LaneQCs during the 1500ms cut timeout and will enter tip-priority merge on the very next RoadBlockHeader cut.`
                : `Lane ${fallbackPlan.replicaIndex} missed f+1 PoA (${fallbackPlan.targetPoaWeight} < ${lanePoaQuorum(TOTAL_COMMITTEE_WEIGHT)}) so it is excluded from Cut #${ctx.cutHeight} execution.`,
              rows: [
                { label: 'Replica Index', value: `${fallbackPlan.replicaIndex}` },
                {
                  label: 'LaneQC PoA',
                  value: `${fallbackPlan.targetPoaWeight}/${TOTAL_COMMITTEE_WEIGHT}`,
                },
                {
                  label: 'Status',
                  value: isStalled ? 'Buffered for next cut' : 'Excluded (< f+1)',
                },
              ],
              references: [SEI_REFS.laneQuorum, SEI_REFS.appQc],
            },
          };
        }

        const validator = SEI_VALIDATORS[mergedLane.replicaIndex]!;
        const pips: readonly boolean[] = [
          true,
          cutQuorumCleared || execStageActive,
          appQcCleared,
        ];
        const cellTone: FrameTone = appQcCleared
          ? 'positive'
          : cutQuorumCleared
            ? 'accent'
            : 'neutral';

        return {
          id: `sei-merge-rank-${rankIndex}-l${mergedLane.replicaIndex}-v${ctx.view}`,
          label: `#${rankIndex + 1} ${validator.shortName} (L${mergedLane.replicaIndex})`,
          badge: `${mergedLane.maxTipGwei}g TIP`,
          tone: cellTone,
          pips,
          meta: `${mergedLane.includedCount} tx · -${mergedLane.duplicateCount} dup`,
          inspect: {
            id: `inspect-sei-merge-rank-${rankIndex}-l${mergedLane.replicaIndex}-v${ctx.view}`,
            eyebrow: 'ASYNC TIP-PRIORITY MERGE & APPQC (§4.1)',
            title: `Merge Rank #${rankIndex + 1} · ${mergedLane.laneName} (Replica ${mergedLane.replicaIndex})`,
            badge: appQcCleared ? 'APPQC SEALED' : 'TIP MERGING',
            badgeTone: cellTone,
            explainer: `Sei Giga sorts newly committed lanes by descending max tx tip (tie-break ascending replica index), preserves intra-lane order, and prunes cross-lane duplicate tx hashes before parallel Block-STM execution and >= 2f+1 AppQC.`,
            rows: [
              { label: 'Merge Priority Rank', value: `#${rankIndex + 1}` },
              { label: 'Max Tx Tip', value: `${mergedLane.maxTipGwei} gwei` },
              { label: 'Tie-Break Replica Index', value: `${mergedLane.replicaIndex}` },
              { label: 'Unique Txs Executed', value: `${mergedLane.includedCount}` },
              {
                label: 'Duplicate Hashes Dropped',
                value: `${mergedLane.duplicateCount}`,
                tone: mergedLane.duplicateCount > 0 ? 'warning' : 'positive',
              },
            ],
            references: [SEI_REFS.appQc, SEI_REFS.appQuorum],
          },
        };
      },
    );

    const mergeSummary = ctx.profile.cutLeaderStalled
      ? `TimeoutQC(V#${ctx.view}) · +${ctx.totalBacklogRemaining} certified lane blocks queued for next cut`
      : `Tip-priority merge: ${ctx.mergeResult.orderedTxs.length} unique txs, ${ctx.mergeResult.droppedDuplicateHashes.length} dupes pruned -> >= 2f+1 AppQC`;

    return {
      title: '4 · Cut Ribbon & Async Tip-Merge / AppQC',
      subtitle: mergeSummary,
      active: activePhaseIndex === 3,
      ribbon,
      footerCells,
    };
  }
}

export function createSeiEngine(
  initialScenario: SeiScenarioId = 'live-loop',
  seed: number = DEFAULT_SEED,
): SeiSimulation {
  return new SeiSimulation(initialScenario, seed);
}
