import type {
  FrameTone,
  ProtocolEngine,
  ProtocolEvent,
  ProtocolFlyingPacket,
  ProtocolFooterCell,
  ProtocolFrame,
  ProtocolGraphNode,
  ProtocolGuideData,
  ProtocolInspectable,
  ProtocolMeter,
  ProtocolPhase,
  ProtocolProducer,
  ProtocolRibbonBlock,
  ProtocolScenario,
  ProtocolSpecData,
  ProtocolStepBar,
  ProtocolStepResult,
  ProtocolTier1Data,
  ProtocolTier2Data,
  ProtocolTier3Data,
  ProtocolTier4Data,
  ProtocolVoterGroup,
} from '../../core/protocol.ts';
import {
  BSC_ACCENT,
  BSC_CHAIN_ID,
  BSC_CHAIN_NAME,
  BSC_FORK_NAME,
  BSC_INITIAL_BLOCK_NUMBER,
  BSC_INITIAL_TD,
  BSC_MAINNET_CHAIN_ID,
  BSC_MASCOT_SPECIES,
  BSC_MINER_HISTORY_CHECK_LEN,
  BSC_PHASES,
  BSC_REFS,
  BSC_SHORT_NAME,
  CABINET_VALIDATORS,
  CABINET_VALIDATOR_COUNT,
  DIFF_INTURN,
  DIFF_NOTURN,
  ELECTED_VALIDATOR_COUNT,
  FERMI_BLOCK_INTERVAL_MS,
  FERMI_TURN_LENGTH,
  K_ANCESTOR_GENERATION_DEPTH,
  LORENTZ_INITIAL_BACKOFF_MS,
  MAXWELL_EPOCH_LENGTH,
  VISUAL_CYCLE_MS,
  WIGGLE_TIME_MS,
  type CabinetValidatorProfile,
} from './constants.ts';
import {
  blockDifficulty,
  computeBackoffMs,
  detectMaliciousVote,
  evaluateFastFinality,
  fastFinalityQuorum,
  inTurnValidatorIndex,
  minerHistoryCheckLen,
  reorgNeededWithFastFinality,
  type FastFinalityResult,
  type ForkChoiceHeader,
  type MaliciousVoteKind,
  type ParliaDifficulty,
  type VoteData,
} from './rules.ts';
import {
  BSC_SCENARIOS,
  isBscScenarioId,
  resolveBscRoundBlueprint,
  type BscRoundBlueprint,
  type BscScenarioId,
} from './scenarios.ts';

interface HistoricalRibbonEntry {
  readonly blockNumber: number;
  readonly hash: string;
  readonly producerName: string;
  readonly difficulty: ParliaDifficulty;
  readonly votes: number;
  readonly inclusionDepth: number;
  readonly totalDifficulty: number;
  readonly statusBadge: string;
  readonly tone: FrameTone;
  readonly isEpochBoundary: boolean;
  readonly reorged: boolean;
  readonly slashed: boolean;
}

interface RoundComputedState {
  readonly roundIndex: number;
  readonly blockNumber: number;
  readonly epochNumber: number;
  readonly epochOffset: number;
  readonly turnIndex: number;
  readonly turnBlockOffset: number;
  readonly blueprint: BscRoundBlueprint;
  readonly inTurnCabinetIdx: number;
  readonly scheduledProducerIdx: number;
  readonly sealingProducerIdx: number;
  readonly difficulty: ParliaDifficulty;
  readonly backoffMs: number;
  readonly totalDifficulty: number;
  readonly blockHash: string;
  readonly parentHash: string;
  readonly forkHash: string;
  readonly sourceNumber: number;
  readonly targetNumber: number;
  readonly quorumRequired: number;
  readonly fastFinality: FastFinalityResult;
  readonly localForkHeader: ForkChoiceHeader;
  readonly externForkHeader: ForkChoiceHeader;
  readonly reorgTriggered: boolean;
  readonly maliciousVerdict: MaliciousVoteKind;
  readonly recentsPrunedCount: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function formatHexHash(seedValue: number, salt: number): string {
  const rng = createMulberry32((seedValue * 2654435761 + salt * 1013904223) >>> 0);
  const a = Math.floor(rng() * 0xffff)
    .toString(16)
    .padStart(4, '0');
  const b = Math.floor(rng() * 0xffff)
    .toString(16)
    .padStart(4, '0');
  return `0x${a}...${b}`;
}

function getValidator(index: number): CabinetValidatorProfile {
  const safeIdx = ((index % CABINET_VALIDATORS.length) + CABINET_VALIDATORS.length) % CABINET_VALIDATORS.length;
  return CABINET_VALIDATORS[safeIdx] ?? CABINET_VALIDATORS[0]!;
}

function activePhaseIndexForMs(visualMs: number): number {
  const clamped = clamp(visualMs, 0, VISUAL_CYCLE_MS);
  for (let i = 0; i < BSC_PHASES.length; i += 1) {
    const phase = BSC_PHASES[i]!;
    if (clamped < phase.endMs || i === BSC_PHASES.length - 1) {
      return i;
    }
  }
  return 0;
}

function realPhaseBounds(realDurationMs: number): readonly (readonly [number, number])[] {
  if (realDurationMs <= FERMI_BLOCK_INTERVAL_MS) {
    return [
      [0, 150],
      [150, 310],
      [310, 410],
      [410, realDurationMs],
    ];
  }
  const t1 = LORENTZ_INITIAL_BACKOFF_MS;
  const t2 = LORENTZ_INITIAL_BACKOFF_MS + 180;
  const t3 = LORENTZ_INITIAL_BACKOFF_MS + 340;
  return [
    [0, t1],
    [t1, t2],
    [t2, t3],
    [t3, realDurationMs],
  ];
}

function computePhaseAlignedRealMs(visualMs: number, realDurationMs: number): number {
  const clamped = clamp(visualMs, 0, VISUAL_CYCLE_MS);
  const phaseIdx = activePhaseIndexForMs(clamped);
  const phase = BSC_PHASES[phaseIdx] ?? BSC_PHASES[0]!;
  const bounds = realPhaseBounds(realDurationMs);
  const [realStart, realEnd] = bounds[phaseIdx] ?? [0, realDurationMs];
  const localProgress = clamp(
    (clamped - phase.startMs) / Math.max(1, phase.endMs - phase.startMs),
    0,
    1,
  );
  return Math.round(realStart + localProgress * (realEnd - realStart));
}

function buildDynamicPhases(realDurationMs: number): readonly ProtocolPhase[] {
  if (realDurationMs <= FERMI_BLOCK_INTERVAL_MS) {
    return BSC_PHASES;
  }
  const bounds = realPhaseBounds(realDurationMs);
  return BSC_PHASES.map((phase, index) => {
    const pair = bounds[index];
    return {
      ...phase,
      realTimeRange:
        pair !== undefined ? `${pair[0]}ms -> ${pair[1]}ms` : phase.realTimeRange,
    };
  });
}

function buildGuideData(): ProtocolGuideData {
  return {
    title: 'BNB Smart Chain — Parlia PoSA + Fast Finality',
    subtitle:
      '450ms Fermi blocks, 21 active Cabinet validators, 14/21 BLS fast finality in ~900ms, and justified-first fork choice.',
    mascotNote:
      'Golden BNB Bunny sprints through 16-block turns, listening for 14/21 Cabinet nods before stamping finality.',
    whyHeading: 'Why Parlia + Fast Finality?',
    whyBody:
      'Classic Proof-of-Staked-Authority (PoSA) produces fast deterministic turns using DIFF_INTURN = 2 vs DIFF_NOTURN = 1, while BEP-126 and BEP-590 layer BLS vote attestations on top so two consecutive justified blocks finalize in ~900ms and beat longer un-justified forks.',
    clockItems: [
      {
        label: 'Fermi Block Interval',
        timing: '450ms',
        detail: 'In-turn Cabinet validator seals at 0ms backoff with DIFF_INTURN = 2.',
      },
      {
        label: 'Lorentz Wiggle Backup',
        timing: '2000ms + step*1000ms',
        detail:
          'Out-of-turn backup waits lorentzInitialBackOffTime (2000ms) + wiggleTime (1000ms) to seal DIFF_NOTURN = 1.',
      },
      {
        label: 'Fast Finality (2 Blocks)',
        timing: '~900ms',
        detail:
          '14/21 BLS votes justify target T within BEP-590 depth <= 3; consecutive source + 1 === target finalizes source.',
      },
      {
        label: 'Turn & Epoch Cadence',
        timing: '16 blk / 1000 blk',
        detail:
          'One validator leads 16 consecutive blocks per turn; 21 Cabinet rotate from 45 elected every 1000-block Maxwell epoch.',
      },
    ],
    castItems: [
      {
        name: 'In-Turn Cabinet Validator',
        badge: 'DIFF=2',
        detail:
          'Scheduled via floor((block + 1) / 16) % 21. Seals immediately at 0ms backoff with higher difficulty weight.',
        tone: 'positive',
      },
      {
        name: 'Out-of-Turn Backup',
        badge: 'DIFF=1',
        detail:
          'Waits Lorentz wiggle delay (2000ms, 3000ms, 4000ms...) and rescues liveness if the in-turn node stalls.',
        tone: 'warning',
      },
      {
        name: '21 Cabinet BLS Voters',
        badge: '14/21',
        detail:
          'Broadcast BLS fast-finality votes into VotePool. ceil(2 * 21 / 3) = 14 signatures form a valid VoteAttestation.',
        tone: 'accent',
      },
      {
        name: 'VoteManager Watchdog',
        badge: 'SLASH',
        detail:
          'Detects DoubleVote (same targetNumber, distinct hash), SurroundVote, and DoubleSign headers to slash equivocators.',
        tone: 'danger',
      },
    ],
    deepDiveHeading: 'Fork-Choice & BEP-590 / BEP-524 Rules',
    deepDiveBody:
      'ReorgNeededWithFastFinality compares justifiedNumber first and only falls back to TotalDifficulty (then lower block number / earlier timestamp) on a tie. Under BEP-590, VoteAttestations remain valid up to kAncestorGenerationDepth = 3 descendant blocks, while BEP-524 prunes the 175-block Recents window up to latestFinalizedBlockNumber.',
    sourceLabel: 'bnb-chain/bsc @ 64c544ee',
    references: [
      BSC_REFS.difficultyWeights,
      BSC_REFS.fastFinalityQuorumVerify,
      BSC_REFS.fastFinalityJustify,
      BSC_REFS.wiggleBackoff,
      BSC_REFS.forkChoiceFastFinality,
      BSC_REFS.voteManagerRules,
    ],
  };
}

function buildSpecData(): ProtocolSpecData {
  return {
    chainName: BSC_CHAIN_NAME,
    forkName: BSC_FORK_NAME,
    tagline:
      'Chain ID 56 · Parlia PoSA 21/45 Cabinet · 450ms Fermi blocks · 14/21 BLS Fast Finality',
    clientRef: 'bnb-chain/bsc@64c544ee39151a0cee0130b13ec6a76d2102c711',
    cadenceLabel: '450ms block · 16-block turn · 1000-block epoch · ~900ms finality',
    features: [
      {
        code: 'FERMI',
        name: '450ms Block Interval & 16-Block Turns',
        summary:
          'fermiBlockInterval = 450ms, turnLength = 16 consecutive blocks per Cabinet validator, maxwellEpochLength = 1000 blocks.',
      },
      {
        code: 'BEP-126',
        name: '14/21 BLS Fast Finality',
        summary:
          'Quorum ceil(2 * N / 3) = 14 of 21 active Cabinet validators. Two consecutive justified blocks (source + 1 === target) finalize source.',
      },
      {
        code: 'BEP-590',
        name: 'kAncestorGenerationDepth = 3',
        summary:
          'Descendant headers may include VoteAttestations for ancestors up to 3 blocks back; depth 4+ attestations are rejected.',
      },
      {
        code: 'FORK',
        name: 'ReorgNeededWithFastFinality',
        summary:
          'Higher justifiedNumber always beats higher TotalDifficulty. Ties break on TotalDifficulty (DIFF_INTURN = 2 vs DIFF_NOTURN = 1).',
      },
      {
        code: 'LORENTZ',
        name: 'Wiggle Backoff (2000ms + step * 1000ms)',
        summary:
          'In-turn seals at 0ms. Out-of-turn waits 2000ms + step*1000ms (or shifts step 0 to 0ms when in-turn signed recently).',
      },
      {
        code: 'SLASH',
        name: 'VoteManager.UnderRules & BEP-524',
        summary:
          'Slashes DoubleVote, SurroundVote, and DoubleSign; prunes 175-block minerHistoryCheckLen Recents up to latestFinalizedBlockNumber.',
      },
    ],
    notes: [
      {
        code: 'CHAIN-56',
        name: 'Mainnet Validator Rotation',
        summary:
          '21 active Cabinet mining validators are rotated from 45 elected candidates using a uint64 ValidatorsBitSet.',
      },
      {
        code: 'RECENTS',
        name: 'Miner History Window = 175 Blocks',
        summary:
          'minerHistoryCheckLen = (floor(21 / 2) + 1) * 16 - 1 = 175 blocks, truncated safely by BEP-524 once finalized.',
      },
    ],
    references: [
      BSC_REFS.difficultyWeights,
      BSC_REFS.fastFinalityQuorumVerify,
      BSC_REFS.fastFinalityAssemble,
      BSC_REFS.fastFinalityJustify,
      BSC_REFS.wiggleBackoff,
      BSC_REFS.forkChoiceFastFinality,
      BSC_REFS.voteManagerRules,
    ],
  };
}

export class BscSimulation implements ProtocolEngine {
  public readonly chainId = BSC_CHAIN_ID;
  public readonly scenarios: readonly ProtocolScenario[] = BSC_SCENARIOS;

  private readonly seed: number;
  private readonly guideData: ProtocolGuideData;
  private readonly specData: ProtocolSpecData;
  private scenarioId: BscScenarioId;
  private roundIndex = 0;
  private visualTimeMs = 0;
  private blockNumber: number = BSC_INITIAL_BLOCK_NUMBER;
  private totalDifficulty: number = BSC_INITIAL_TD;
  private justifiedNumber: number = BSC_INITIAL_BLOCK_NUMBER - 1;
  private finalizedNumber: number = BSC_INITIAL_BLOCK_NUMBER - 2;
  private emittedPhaseMask = 0;
  private history: HistoricalRibbonEntry[] = [];
  private currentRound: RoundComputedState;

  public constructor(initialScenario: BscScenarioId = 'live-loop', seed: number = 56) {
    this.seed = seed;
    this.scenarioId = isBscScenarioId(initialScenario) ? initialScenario : 'live-loop';
    this.guideData = buildGuideData();
    this.specData = buildSpecData();
    this.blockNumber = this.initialBlockNumberFor(this.scenarioId);
    this.justifiedNumber = this.blockNumber - 1;
    this.finalizedNumber = this.blockNumber - 2;
    this.seedInitialHistory();
    this.currentRound = this.computeRoundState(this.roundIndex);
  }

  public getFrame(overrideVisualMs?: number): ProtocolFrame {
    const ms =
      overrideVisualMs === undefined
        ? this.visualTimeMs
        : clamp(overrideVisualMs, 0, VISUAL_CYCLE_MS);
    return this.buildFrame(this.currentRound, ms);
  }

  public seek(visualMs: number): ProtocolFrame {
    this.visualTimeMs = clamp(visualMs, 0, VISUAL_CYCLE_MS);
    this.emittedPhaseMask = this.phaseMaskUpTo(activePhaseIndexForMs(this.visualTimeMs));
    return this.buildFrame(this.currentRound, this.visualTimeMs);
  }

  public setScenario(scenarioId: string): ProtocolFrame {
    if (isBscScenarioId(scenarioId)) {
      this.scenarioId = scenarioId;
      this.roundIndex = 0;
      this.visualTimeMs = 0;
      this.emittedPhaseMask = 0;
      this.blockNumber = this.initialBlockNumberFor(scenarioId);
      this.totalDifficulty = BSC_INITIAL_TD;
      this.justifiedNumber = this.blockNumber - 1;
      this.finalizedNumber = this.blockNumber - 2;
      this.seedInitialHistory();
      this.currentRound = this.computeRoundState(this.roundIndex);
    }
    return this.buildFrame(this.currentRound, this.visualTimeMs);
  }

  private initialBlockNumberFor(scenarioId: BscScenarioId): number {
    return scenarioId === 'epoch-slash'
      ? Math.ceil(BSC_INITIAL_BLOCK_NUMBER / MAXWELL_EPOCH_LENGTH) * MAXWELL_EPOCH_LENGTH
      : BSC_INITIAL_BLOCK_NUMBER;
  }

  public step(deltaMs: number): ProtocolStepResult {
    const safeDelta = Number.isFinite(deltaMs) && deltaMs > 0 ? deltaMs : 0;
    const events: ProtocolEvent[] = [];

    if (safeDelta === 0) {
      return {
        frame: this.buildFrame(this.currentRound, this.visualTimeMs),
        events,
      };
    }

    let remaining = safeDelta;
    while (remaining > 0) {
      const timeToCycleEnd = VISUAL_CYCLE_MS - this.visualTimeMs;
      if (remaining < timeToCycleEnd) {
        this.visualTimeMs += remaining;
        remaining = 0;
        this.collectPhaseEvents(events);
      } else {
        this.visualTimeMs = VISUAL_CYCLE_MS;
        this.collectPhaseEvents(events);
        remaining -= timeToCycleEnd;
        this.commitCurrentRoundAndAdvance();
        if (remaining > 0) {
          this.collectPhaseEvents(events);
        }
      }
    }

    return {
      frame: this.buildFrame(this.currentRound, this.visualTimeMs),
      events,
    };
  }

  public advanceRound(): ProtocolStepResult {
    const events: ProtocolEvent[] = [];
    this.visualTimeMs = VISUAL_CYCLE_MS;
    this.collectPhaseEvents(events);
    this.commitCurrentRoundAndAdvance();
    return {
      frame: this.buildFrame(this.currentRound, this.visualTimeMs),
      events,
    };
  }

  private seedInitialHistory(): void {
    this.history = [];
    for (let offset = 4; offset >= 1; offset -= 1) {
      const num = this.blockNumber - offset;
      const inTurn = inTurnValidatorIndex(num, CABINET_VALIDATOR_COUNT, FERMI_TURN_LENGTH);
      const val = getValidator(inTurn);
      const td = this.totalDifficulty - offset * DIFF_INTURN;
      this.history.push({
        blockNumber: num,
        hash: formatHexHash(this.seed, num),
        producerName: val.name,
        difficulty: DIFF_INTURN,
        votes: 18,
        inclusionDepth: 1,
        totalDifficulty: td,
        statusBadge: offset >= 2 ? 'FINAL' : 'JUST',
        tone: offset >= 2 ? 'positive' : 'accent',
        isEpochBoundary: num % MAXWELL_EPOCH_LENGTH === 0,
        reorged: false,
        slashed: false,
      });
    }
  }

  private phaseMaskUpTo(phaseIndex: number): number {
    let mask = 0;
    for (let i = 0; i <= phaseIndex; i += 1) {
      mask |= 1 << i;
    }
    return mask;
  }

  private collectPhaseEvents(events: ProtocolEvent[]): void {
    const phaseIdx = activePhaseIndexForMs(this.visualTimeMs);
    const round = this.currentRound;
    const sealer = getValidator(round.sealingProducerIdx);

    if (phaseIdx >= 0 && (this.emittedPhaseMask & 1) === 0) {
      this.emittedPhaseMask |= 1;
      events.push({
        id: `bsc-${round.blockNumber}-p0`,
        kind: round.blueprint.isInTurn ? 'PROPOSAL' : 'TIMEOUT',
        callout: round.blueprint.isInTurn
          ? `${sealer.name} sealed #${round.blockNumber} in-turn (DIFF=${round.difficulty}, 0ms backoff).`
          : `In-turn stalled; ${sealer.name} waited ${round.backoffMs}ms wiggle and sealed #${round.blockNumber} (DIFF=${round.difficulty}).`,
        tone: round.blueprint.isInTurn ? 'accent' : 'warning',
      });
    }

    if (phaseIdx >= 1 && (this.emittedPhaseMask & 2) === 0) {
      this.emittedPhaseMask |= 2;
      events.push({
        id: `bsc-${round.blockNumber}-p1`,
        kind: 'QUORUM',
        callout: `BLS VotePool reached ${round.blueprint.blsVotes}/${CABINET_VALIDATOR_COUNT} votes (quorum ${round.quorumRequired}/21).`,
        tone: 'positive',
      });
    }

    if (phaseIdx >= 2 && (this.emittedPhaseMask & 4) === 0) {
      this.emittedPhaseMask |= 4;
      if (round.maliciousVerdict !== 'NONE') {
        const culprit = getValidator(round.blueprint.faultyProducerIndex ?? 1);
        events.push({
          id: `bsc-${round.blockNumber}-p2-slash`,
          kind: 'FAULT',
          callout: `VoteManager.UnderRules detected ${round.maliciousVerdict} from ${culprit.name} at #${round.blockNumber}; slash submitted.`,
          tone: 'danger',
        });
      } else if (round.reorgTriggered) {
        events.push({
          id: `bsc-${round.blockNumber}-p2-reorg`,
          kind: 'QUORUM',
          callout: `ReorgNeededWithFastFinality switched to justified #${round.externForkHeader.justifiedNumber} over +${round.blueprint.competingTdDelta} TD rival fork.`,
          tone: 'warning',
        });
      } else {
        events.push({
          id: `bsc-${round.blockNumber}-p2-just`,
          kind: 'QUORUM',
          callout: `VoteAttestation embedded at BEP-590 depth ${round.blueprint.inclusionDepth}/${K_ANCESTOR_GENERATION_DEPTH}, justifying #${round.targetNumber}.`,
          tone: 'accent',
        });
      }
    }

    if (phaseIdx >= 3 && (this.emittedPhaseMask & 8) === 0) {
      this.emittedPhaseMask |= 8;
      const finNum = round.fastFinality.finalizedNumber;
      events.push({
        id: `bsc-${round.blockNumber}-p3`,
        kind: 'FINALIZED',
        callout:
          finNum !== null
            ? `Consecutive justified blocks finalized #${finNum} in ~900ms (BEP-524 pruned Recents).`
            : `Block #${round.blockNumber} justified; awaiting consecutive target for finality.`,
        tone: 'positive',
      });
    }
  }

  private commitCurrentRoundAndAdvance(): void {
    const round = this.currentRound;
    const sealer = getValidator(round.sealingProducerIdx);

    if (round.fastFinality.justified) {
      this.justifiedNumber = Math.max(this.justifiedNumber, round.targetNumber);
    }
    if (round.fastFinality.finalizedNumber !== null) {
      this.finalizedNumber = Math.max(this.finalizedNumber, round.fastFinality.finalizedNumber);
    }
    this.totalDifficulty = round.totalDifficulty;

    const statusBadge = round.maliciousVerdict !== 'NONE'
      ? 'SLASH'
      : round.reorgTriggered
        ? 'REORG'
        : !round.blueprint.isInTurn
          ? 'DIFF=1'
          : round.blueprint.isEpochBoundary
            ? 'EPOCH'
            : round.fastFinality.finalizedNumber !== null
              ? 'FINAL'
              : 'JUST';

    const tone: FrameTone = round.maliciousVerdict !== 'NONE'
      ? 'danger'
      : round.reorgTriggered || !round.blueprint.isInTurn
        ? 'warning'
        : 'positive';

    this.history.push({
      blockNumber: round.blockNumber,
      hash: round.blockHash,
      producerName: sealer.name,
      difficulty: round.difficulty,
      votes: round.blueprint.blsVotes,
      inclusionDepth: round.blueprint.inclusionDepth,
      totalDifficulty: round.totalDifficulty,
      statusBadge,
      tone,
      isEpochBoundary: round.blueprint.isEpochBoundary,
      reorged: round.reorgTriggered,
      slashed: round.maliciousVerdict !== 'NONE',
    });

    if (this.history.length > 10) {
      this.history = this.history.slice(-10);
    }

    this.roundIndex += 1;
    this.blockNumber = round.blockNumber + 1;
    this.visualTimeMs = 0;
    this.emittedPhaseMask = 0;
    this.currentRound = this.computeRoundState(this.roundIndex);
  }

  private computeRoundState(roundIndex: number): RoundComputedState {
    const blueprint = resolveBscRoundBlueprint(this.scenarioId, roundIndex);
    const blockNumber = this.blockNumber;
    const epochNumber = Math.floor(blockNumber / MAXWELL_EPOCH_LENGTH);
    const epochOffset = blockNumber % MAXWELL_EPOCH_LENGTH;
    const turnIndex = Math.floor((blockNumber + 1) / FERMI_TURN_LENGTH);
    const turnBlockOffset =
      blueprint.archetype === 'turn-streak-bep590'
        ? blueprint.turnStreakOffset
        : ((blockNumber + 1) % FERMI_TURN_LENGTH) || FERMI_TURN_LENGTH;

    const inTurnCabinetIdx = inTurnValidatorIndex(
      blockNumber,
      CABINET_VALIDATOR_COUNT,
      FERMI_TURN_LENGTH,
    );
    const scheduledProducerIdx = inTurnCabinetIdx % CABINET_VALIDATORS.length;
    const sealingProducerIdx = blueprint.isInTurn
      ? scheduledProducerIdx
      : (scheduledProducerIdx + 1) % CABINET_VALIDATORS.length;

    const difficulty = blockDifficulty(blueprint.isInTurn);
    const backoffMs = computeBackoffMs(
      blueprint.isInTurn,
      blueprint.inTurnSignedRecently,
      blueprint.backupStep,
    );
    const nextTd = this.totalDifficulty + difficulty;

    const blockHash = formatHexHash(this.seed, blockNumber);
    const parentHash = formatHexHash(this.seed, blockNumber - 1);
    const forkHash = formatHexHash(this.seed + 997, blockNumber);

    const targetNumber = blockNumber;
    const sourceNumber = blueprint.consecutiveJustified
      ? blockNumber - 1
      : Math.max(0, blockNumber - 2);
    const quorumRequired = fastFinalityQuorum(CABINET_VALIDATOR_COUNT);
    const fastFinality = evaluateFastFinality(
      sourceNumber,
      targetNumber,
      blueprint.blsVotes,
      CABINET_VALIDATOR_COUNT,
      blueprint.inclusionDepth,
    );

    const localForkHeader: ForkChoiceHeader = blueprint.hasCompetingHigherTdFork
      ? {
          number: blockNumber + 1,
          justifiedNumber: Math.max(0, targetNumber - 2),
          totalDifficulty: nextTd + blueprint.competingTdDelta,
          timestampMs: 420,
        }
      : {
          number: blockNumber - 1,
          justifiedNumber: this.justifiedNumber,
          totalDifficulty: this.totalDifficulty,
          timestampMs: 0,
        };

    const externForkHeader: ForkChoiceHeader = {
      number: blockNumber,
      justifiedNumber: fastFinality.justified ? targetNumber : this.justifiedNumber,
      totalDifficulty: nextTd,
      timestampMs: blueprint.realBlockDurationMs,
    };

    const reorgTriggered =
      blueprint.hasCompetingHigherTdFork &&
      reorgNeededWithFastFinality(localForkHeader, externForkHeader);

    let maliciousVerdict: MaliciousVoteKind = 'NONE';
    if (blueprint.maliciousVoteKind === 'DOUBLE_VOTE') {
      const v1: VoteData = {
        sourceNumber,
        sourceHash: parentHash,
        targetNumber,
        targetHash: blockHash,
      };
      const v2: VoteData = {
        sourceNumber,
        sourceHash: parentHash,
        targetNumber,
        targetHash: forkHash,
      };
      maliciousVerdict = detectMaliciousVote(v1, v2);
    } else if (blueprint.maliciousVoteKind === 'SURROUND_VOTE') {
      const v1: VoteData = {
        sourceNumber: sourceNumber - 2,
        sourceHash: formatHexHash(this.seed, sourceNumber - 2),
        targetNumber: targetNumber + 1,
        targetHash: forkHash,
      };
      const v2: VoteData = {
        sourceNumber,
        sourceHash: parentHash,
        targetNumber,
        targetHash: blockHash,
      };
      maliciousVerdict = detectMaliciousVote(v1, v2);
    }

    const historyLen = minerHistoryCheckLen(CABINET_VALIDATOR_COUNT, FERMI_TURN_LENGTH);
    const recentsPrunedCount =
      fastFinality.finalizedNumber !== null
        ? Math.max(0, historyLen - (blockNumber - fastFinality.finalizedNumber))
        : 0;

    return {
      roundIndex,
      blockNumber,
      epochNumber,
      epochOffset,
      turnIndex,
      turnBlockOffset,
      blueprint,
      inTurnCabinetIdx,
      scheduledProducerIdx,
      sealingProducerIdx,
      difficulty,
      backoffMs,
      totalDifficulty: nextTd,
      blockHash,
      parentHash,
      forkHash,
      sourceNumber,
      targetNumber,
      quorumRequired,
      fastFinality,
      localForkHeader,
      externForkHeader,
      reorgTriggered,
      maliciousVerdict,
      recentsPrunedCount,
    };
  }

  private buildFrame(round: RoundComputedState, visualMs: number): ProtocolFrame {
    const phaseIdx = activePhaseIndexForMs(visualMs);
    const realMs = computePhaseAlignedRealMs(visualMs, round.blueprint.realBlockDurationMs);
    const realTimeDisplay = `${realMs}ms / ${round.blueprint.realBlockDurationMs}ms`;
    const phases = buildDynamicPhases(round.blueprint.realBlockDurationMs);

    const voteRamp =
      phaseIdx === 0
        ? Math.round((visualMs / 1800) * 4)
        : phaseIdx === 1
          ? Math.min(
              round.blueprint.blsVotes,
              4 + Math.round(((visualMs - 1800) / 2400) * (round.blueprint.blsVotes - 4)),
            )
          : round.blueprint.blsVotes;

    const quorumReached = voteRamp >= round.quorumRequired;
    const justifiedNow = phaseIdx >= 2 && round.fastFinality.justified;
    const finalizedNow = phaseIdx >= 3 && round.fastFinality.finalizedNumber !== null;

    const producers = this.buildProducers(round, phaseIdx);
    const voters = this.buildVoters(round, phaseIdx, voteRamp, quorumReached);
    const flyingPackets = this.buildFlyingPackets(round, visualMs);
    const tier1 = this.buildTier1(round, phaseIdx);
    const tier2 = this.buildTier2(round, phaseIdx, voteRamp, quorumReached);
    const tier3 = this.buildTier3(round, phaseIdx, justifiedNow, finalizedNow);
    const tier4 = this.buildTier4(round, phaseIdx, justifiedNow, finalizedNow);

    return {
      chainId: BSC_CHAIN_ID,
      chainName: BSC_CHAIN_NAME,
      shortName: BSC_SHORT_NAME,
      forkName: BSC_FORK_NAME,
      mascotSpecies: BSC_MASCOT_SPECIES,
      accent: BSC_ACCENT,
      roundLabel: `Block #${round.blockNumber.toLocaleString('en-US')}`,
      epochLabel: `Epoch ${round.epochNumber} · Turn ${round.turnBlockOffset}/${FERMI_TURN_LENGTH}`,
      visualTimeMs: visualMs,
      visualDurationMs: VISUAL_CYCLE_MS,
      realTimeDisplay,
      realCadenceTag:
        round.blueprint.realBlockDurationMs > FERMI_BLOCK_INTERVAL_MS
          ? `${round.blueprint.realBlockDurationMs}ms wiggle · slow-mo`
          : `${FERMI_BLOCK_INTERVAL_MS}ms block · slow-mo`,
      phases,
      activePhaseIndex: phaseIdx,
      scenarioId: this.scenarioId,
      scenarioNote: round.blueprint.scenarioNote,
      meadowTitle: 'Parlia Cabinet Meadow (21 / 45 Elected)',
      meadowSubtitle:
        round.blueprint.isInTurn
          ? `Fermi 450ms · In-Turn DIFF=2 · 0ms backoff`
          : `Lorentz Wiggle · Backup DIFF=1 · ${round.backoffMs}ms backoff`,
      producers,
      voters,
      keeperLabel: 'Golden BNB Bunny',
      keeperDefaultCallout: round.blueprint.keeperCallout,
      flyingPackets,
      tier1,
      tier2,
      tier3,
      tier4,
      guide: this.guideData,
      spec: this.specData,
    };
  }

  private buildProducers(
    round: RoundComputedState,
    phaseIdx: number,
  ): readonly ProtocolProducer[] {
    return CABINET_VALIDATORS.map((val, idx) => {
      const isScheduled = idx === round.scheduledProducerIdx;
      const isSealer = idx === round.sealingProducerIdx;
      const isSlashed = round.maliciousVerdict !== 'NONE' && idx === round.blueprint.faultyProducerIndex;
      const isStalled = !round.blueprint.isInTurn && isScheduled;
      const isFaulty = isSlashed || isStalled;
      const backupStep = isSealer && !round.blueprint.isInTurn ? round.blueprint.backupStep : idx;
      const valBackoff = isScheduled
        ? 0
        : computeBackoffMs(false, round.blueprint.inTurnSignedRecently, Math.max(0, backupStep - 1));
      const valDiff = isScheduled ? DIFF_INTURN : DIFF_NOTURN;

      const metricLeft = isSlashed
        ? `${round.maliciousVerdict}`
        : isStalled
          ? 'STALLED · 0ms'
          : `DIFF=${valDiff} · ${valBackoff}ms`;

      const metricRight = isSlashed
        ? 'Slashed'
        : isSealer && round.blueprint.isInTurn
          ? `In-Turn ${round.turnBlockOffset}/16`
          : isSealer
            ? 'Wiggle Sealer'
            : isStalled
              ? 'Missed Turn'
              : 'Cabinet Standby';

      const barPct = isSlashed
        ? 18
        : isStalled
          ? 24
          : isSealer
            ? round.blueprint.isInTurn
              ? 100
              : 62
            : 45;

      const badge = isSlashed
        ? 'SLASHED'
        : isSealer && round.blueprint.isInTurn
          ? 'IN-TURN'
          : isSealer
            ? 'BACKUP'
            : isStalled
              ? 'MISSED'
              : 'CABINET';

      const badgeTone: FrameTone = isSlashed
        ? 'danger'
        : isStalled
          ? 'warning'
          : isSealer
            ? round.blueprint.isInTurn
              ? 'positive'
              : 'warning'
            : 'neutral';

      const inspect: ProtocolInspectable = {
        id: `bsc-validator-${val.id}`,
        eyebrow: `${val.roleLabel} · Chain ID ${BSC_MAINNET_CHAIN_ID}`,
        title: val.name,
        badge,
        badgeTone,
        explainer: isSlashed
          ? `${val.name} signed conflicting BLS votes (${round.maliciousVerdict}) and was flagged by VoteManager.UnderRules for slashing.`
          : isStalled
            ? `${val.name} held the scheduled DIFF_INTURN = 2 slot for block #${round.blockNumber} but missed sealing, forcing Lorentz backup wiggle.`
            : isSealer
              ? `${val.name} sealed block #${round.blockNumber} with DIFF=${round.difficulty} after ${round.backoffMs}ms backoff (phase ${phaseIdx + 1}/4).`
              : `${val.name} participates in the 21-validator Cabinet BLS VotePool and stands ready for backup wiggle.`,
        rows: [
          { label: 'Validator Address', value: val.address },
          { label: 'Cabinet Slot', value: `#${val.cabinetIndex + 1} of ${CABINET_VALIDATOR_COUNT}` },
          {
            label: 'Block Difficulty',
            value: `DIFF_${isScheduled ? 'INTURN' : 'NOTURN'} = ${valDiff}`,
            tone: isScheduled ? 'positive' : 'warning',
          },
          {
            label: 'Wiggle Backoff',
            value: `${valBackoff}ms`,
            tone: valBackoff === 0 ? 'positive' : 'warning',
          },
          {
            label: 'Turn Position',
            value: `${round.turnBlockOffset} / ${FERMI_TURN_LENGTH} blocks`,
          },
          { label: 'BLS Pubkey', value: `${val.blsKeyPrefix}...` },
        ],
        meter: {
          label: isScheduled ? 'In-Turn Priority Weight' : 'Backup Wiggle Readiness',
          valueText: `DIFF=${valDiff}`,
          pct: barPct,
          tone: badgeTone,
        },
        references: isSlashed
          ? [BSC_REFS.voteManagerRules, BSC_REFS.fastFinalityQuorumVerify]
          : [BSC_REFS.difficultyWeights, BSC_REFS.wiggleBackoff],
      };

      return {
        id: val.id,
        name: val.name,
        sublabel: val.roleLabel,
        colorKey: val.colorKey,
        metricLeft,
        metricRight,
        barPct,
        isLeader: isSealer,
        isFaulty,
        prop: isSealer ? 'pickaxe' : 'blueprint',
        inspect,
      };
    });
  }

  private buildVoters(
    round: RoundComputedState,
    phaseIdx: number,
    voteRamp: number,
    quorumReached: boolean,
  ): ProtocolVoterGroup {
    const mood: 'idle' | 'happy' | 'alert' =
      round.maliciousVerdict !== 'NONE' && phaseIdx >= 2
        ? 'alert'
        : quorumReached
          ? 'happy'
          : 'idle';

    const inspect: ProtocolInspectable = {
      id: 'bsc-voters',
      eyebrow: 'BEP-126 / BEP-590 BLS VotePool',
      title: '21 Active Cabinet Voters',
      badge: quorumReached ? `${voteRamp}/21 QUORUM` : `${voteRamp}/21 VOTING`,
      badgeTone:
        round.maliciousVerdict !== 'NONE' && phaseIdx >= 2
          ? 'danger'
          : quorumReached
            ? 'positive'
            : 'accent',
      explainer:
        'Each of the 21 active Cabinet validators (rotated from 45 elected via uint64 ValidatorsBitSet) broadcasts a BLS vote. Reaching ceil(2 * 21 / 3) = 14 votes enables VoteAttestation assembly.',
      rows: [
        {
          label: 'Active Cabinet / Elected',
          value: `${CABINET_VALIDATOR_COUNT} / ${ELECTED_VALIDATOR_COUNT}`,
        },
        {
          label: 'Quorum Formula',
          value: `ceil(2 * 21 / 3) = ${round.quorumRequired}`,
          tone: 'accent',
        },
        {
          label: 'Votes Collected',
          value: `${voteRamp} / ${CABINET_VALIDATOR_COUNT}`,
          tone: quorumReached ? 'positive' : 'warning',
        },
        {
          label: 'VoteManager Check',
          value: round.maliciousVerdict === 'NONE' ? 'Clean (0 faults)' : `${round.maliciousVerdict} detected`,
          tone: round.maliciousVerdict === 'NONE' ? 'positive' : 'danger',
        },
      ],
      meter: {
        label: 'BLS Fast-Finality Quorum',
        valueText: `${voteRamp} / ${CABINET_VALIDATOR_COUNT} (${round.quorumRequired} req)`,
        pct: Math.round((voteRamp / CABINET_VALIDATOR_COUNT) * 100),
        tone: quorumReached ? 'positive' : 'accent',
      },
      references: [
        BSC_REFS.fastFinalityQuorumVerify,
        BSC_REFS.fastFinalityAssemble,
        BSC_REFS.voteManagerRules,
      ],
    };

    return {
      title: 'Cabinet BLS Voters',
      count: CABINET_VALIDATOR_COUNT,
      badgeText: `${voteRamp}/21 · ${round.quorumRequired} req`,
      active: phaseIdx >= 1,
      nodding: quorumReached,
      mood,
      inspect,
    };
  }

  private buildFlyingPackets(
    round: RoundComputedState,
    visualMs: number,
  ): readonly ProtocolFlyingPacket[] {
    const packets: ProtocolFlyingPacket[] = [];
    const sealer = getValidator(round.sealingProducerIdx);

    if (visualMs >= 150 && visualMs <= 1850) {
      packets.push({
        id: `bsc-pkt-seal-${round.blockNumber}`,
        kind: 'envelope',
        fromZone: 'producer',
        producerIndex: round.sealingProducerIdx,
        toTier: 1,
        progress: clamp((visualMs - 150) / 1600, 0, 1),
        label: `DIFF=${round.difficulty}`,
        colorKey: sealer.colorKey,
      });
    }

    if (visualMs >= 1800 && visualMs <= 4200) {
      const p1 = clamp((visualMs - 1800) / 2100, 0, 1);
      packets.push({
        id: `bsc-pkt-vote-a-${round.blockNumber}`,
        kind: 'vote',
        fromZone: 'voters',
        producerIndex: round.sealingProducerIdx,
        toTier: 2,
        progress: p1,
        label: 'BLS 14/21',
        colorKey: 'amber',
      });
      if (visualMs >= 2450) {
        packets.push({
          id: `bsc-pkt-vote-b-${round.blockNumber}`,
          kind: 'vote',
          fromZone: 'voters',
          producerIndex: (round.sealingProducerIdx + 1) % CABINET_VALIDATORS.length,
          toTier: 2,
          progress: clamp((visualMs - 2450) / 1650, 0, 1),
          label: `${round.blueprint.blsVotes}/21`,
          colorKey: 'mint',
        });
      }
    }

    if (visualMs >= 4200 && visualMs <= 6400) {
      packets.push({
        id: `bsc-pkt-attest-${round.blockNumber}`,
        kind: 'parcel',
        fromZone: 'producer',
        producerIndex: round.sealingProducerIdx,
        toTier: 3,
        progress: clamp((visualMs - 4200) / 2000, 0, 1),
        label: `Attest d=${round.blueprint.inclusionDepth}`,
        colorKey: sealer.colorKey,
        blobCount: round.blueprint.inclusionDepth,
      });
    }

    return packets;
  }

  private buildTier1(round: RoundComputedState, phaseIdx: number): ProtocolTier1Data {
    const sealer = getValidator(round.sealingProducerIdx);
    const stepBars: ProtocolStepBar[] = CABINET_VALIDATORS.map((val, idx) => {
      const isScheduled = idx === round.scheduledProducerIdx;
      const isSealer = idx === round.sealingProducerIdx;
      const isStalled = !round.blueprint.isInTurn && isScheduled;
      return {
        label: isScheduled ? `${val.name.slice(0, 6)} D2` : `${val.name.slice(0, 6)} D1`,
        pct: isStalled ? 16 : isScheduled ? 96 : isSealer ? 56 : 44,
        colorKey: val.colorKey,
        highlight: isSealer,
      };
    });

    const sealLabel = round.blueprint.isInTurn ? 'DIFF=2' : 'DIFF=1';
    const sealTone: FrameTone = round.blueprint.isInTurn ? 'positive' : 'warning';
    const proposerMood: 'idle' | 'happy' | 'alert' = !round.blueprint.isInTurn
      ? 'alert'
      : phaseIdx >= 1
        ? 'happy'
        : 'idle';

    const inspect: ProtocolInspectable = {
      id: 'bsc-tier1',
      eyebrow: 'Step 1 · Parlia Block Sealing',
      title: round.blueprint.isInTurn
        ? 'In-Turn Sealing (DIFF_INTURN = 2)'
        : 'Out-of-Turn Wiggle Takeover (DIFF_NOTURN = 1)',
      badge: sealLabel,
      badgeTone: sealTone,
      explainer: round.blueprint.isInTurn
        ? `Scheduled validator ${sealer.name} seals block #${round.blockNumber} immediately at 0ms backoff with DIFF_INTURN = 2 during its 16-block Fermi turn.`
        : `Scheduled in-turn validator missed block #${round.blockNumber}. Backup ${sealer.name} waited lorentzInitialBackOffTime (${LORENTZ_INITIAL_BACKOFF_MS}ms) + ${round.blueprint.backupStep} * ${WIGGLE_TIME_MS}ms and sealed with DIFF_NOTURN = 1.`,
      rows: [
        { label: 'Sealing Validator', value: sealer.name, tone: sealTone },
        {
          label: 'Block Difficulty',
          value: `${round.difficulty} (${round.blueprint.isInTurn ? 'DIFF_INTURN' : 'DIFF_NOTURN'})`,
          tone: sealTone,
        },
        { label: 'Backoff Applied', value: `${round.backoffMs}ms` },
        { label: 'Fermi Block Interval', value: `${FERMI_BLOCK_INTERVAL_MS}ms` },
        { label: 'Turn Formula', value: `floor((${round.blockNumber} + 1) / ${FERMI_TURN_LENGTH}) % ${CABINET_VALIDATOR_COUNT} = #${round.inTurnCabinetIdx}` },
        { label: 'Block Hash', value: round.blockHash },
      ],
      meter: {
        label: 'Difficulty Weight Ratio',
        valueText: `DIFF=${round.difficulty} / 2`,
        pct: round.difficulty === DIFF_INTURN ? 100 : 50,
        tone: sealTone,
      },
      references: [BSC_REFS.difficultyWeights, BSC_REFS.wiggleBackoff],
    };

    return {
      title: '1. Turn & Parlia Sealing',
      timing: round.blueprint.isInTurn ? '0ms backoff' : `${round.backoffMs}ms wiggle`,
      subtitle: round.blueprint.isInTurn
        ? `In-turn DIFF_INTURN = 2 · ${FERMI_BLOCK_INTERVAL_MS}ms Fermi slot`
        : `Backup DIFF_NOTURN = 1 · Lorentz backoff ${round.backoffMs}ms`,
      active: phaseIdx === 0,
      chartTitle: 'In-Turn DIFF=2 vs No-Turn DIFF=1',
      chartRightLabel: `Turn ${round.turnBlockOffset}/${FERMI_TURN_LENGTH}`,
      stepBars,
      cardHeadline: `${sealer.name} · #${round.blockNumber}`,
      cardTags: [
        { text: sealLabel, tone: sealTone },
        {
          text: round.backoffMs === 0 ? '0ms backoff' : `+${round.backoffMs}ms wiggle`,
          tone: round.backoffMs === 0 ? 'positive' : 'warning',
        },
        {
          text: `TD ${round.totalDifficulty.toLocaleString('en-US')}`,
          tone: 'accent',
        },
      ],
      cardFooter: `Parent ${round.parentHash} -> Hash ${round.blockHash}`,
      sealLabel,
      sealTone,
      sealStamped: phaseIdx >= 1,
      proposerMood,
      inspect,
    };
  }

  private buildTier2(
    round: RoundComputedState,
    phaseIdx: number,
    voteRamp: number,
    quorumReached: boolean,
  ): ProtocolTier2Data {
    const quorumPct = (round.quorumRequired / CABINET_VALIDATOR_COUNT) * 100;
    const voteFillPct = (voteRamp / CABINET_VALIDATOR_COUNT) * 100;
    const depthFillPct = (round.blueprint.inclusionDepth / K_ANCESTOR_GENERATION_DEPTH) * 100;
    const depthTone: FrameTone =
      round.blueprint.inclusionDepth === K_ANCESTOR_GENERATION_DEPTH
        ? 'warning'
        : 'positive';

    const topMeter: ProtocolMeter = {
      label: 'BLS VotePool Quorum (ceil(2N/3))',
      valueText: `${voteRamp}/${CABINET_VALIDATOR_COUNT} (${round.quorumRequired} req)`,
      fillPct: voteFillPct,
      thresholdPct: quorumPct,
      thresholdLabel: '14/21',
      tone: quorumReached ? 'positive' : 'accent',
    };

    const bottomMeter: ProtocolMeter = {
      label: 'BEP-590 Ancestor Inclusion Depth',
      valueText: `depth ${round.blueprint.inclusionDepth} / ${K_ANCESTOR_GENERATION_DEPTH} max`,
      fillPct: phaseIdx >= 1 ? depthFillPct : 0,
      thresholdPct: 100,
      thresholdLabel: 'max 3',
      tone: phaseIdx >= 1 ? depthTone : 'neutral',
    };

    const parcelState: ProtocolTier2Data['parcelState'] =
      phaseIdx === 0
        ? 'none'
        : phaseIdx === 1
          ? 'arriving'
          : 'delivered';

    const inspect: ProtocolInspectable = {
      id: 'bsc-tier2',
      eyebrow: 'Step 2 · BEP-126 & BEP-590 Attestation',
      title: 'BLS VotePool & Ancestor Depth Window',
      badge: quorumReached ? `${voteRamp}/21 ATTESTED` : `${voteRamp}/21 GATHERING`,
      badgeTone: quorumReached ? 'positive' : 'accent',
      explainer:
        'Active Cabinet validators sign VoteData {sourceNumber, sourceHash, targetNumber, targetHash}. Once >= 14/21 signatures accumulate, assembleVoteAttestation embeds the aggregate BLS signature into a descendant header within kAncestorGenerationDepth = 3 blocks.',
      rows: [
        {
          label: 'VotePool Count',
          value: `${voteRamp} / ${CABINET_VALIDATOR_COUNT}`,
          tone: quorumReached ? 'positive' : 'accent',
        },
        {
          label: 'Required Quorum',
          value: `${round.quorumRequired} / ${CABINET_VALIDATOR_COUNT} (66.7%)`,
        },
        {
          label: 'Inclusion Depth',
          value: `${round.blueprint.inclusionDepth} <= ${K_ANCESTOR_GENERATION_DEPTH} (BEP-590)`,
          tone: depthTone,
        },
        {
          label: 'Attestation Target',
          value: `#${round.sourceNumber} -> #${round.targetNumber}`,
        },
        {
          label: 'Depth 4+ Rule',
          value: 'Rejected by verifyVoteAttestation',
          tone: 'warning',
        },
      ],
      meter: {
        label: 'BLS Quorum Progress',
        valueText: `${voteRamp} / ${CABINET_VALIDATOR_COUNT}`,
        pct: Math.round(voteFillPct),
        tone: quorumReached ? 'positive' : 'accent',
      },
      references: [
        BSC_REFS.fastFinalityQuorumVerify,
        BSC_REFS.fastFinalityAssemble,
        BSC_REFS.fastFinalityJustify,
      ],
    };

    return {
      title: '2. BLS VotePool & BEP-590',
      timing: '14/21 · depth <= 3',
      subtitle: 'Aggregate BLS VoteAttestation inside descendant header',
      active: phaseIdx === 1,
      topMeter,
      topBadge: {
        text: quorumReached ? 'QUORUM MET' : 'VOTING',
        tone: quorumReached ? 'positive' : 'accent',
      },
      bottomMeter,
      bottomBadge: {
        text: `DEPTH ${round.blueprint.inclusionDepth}/3`,
        tone: depthTone,
      },
      parcelState,
      parcelBlobs: round.blueprint.inclusionDepth,
      inspect,
    };
  }

  private buildTier3(
    round: RoundComputedState,
    phaseIdx: number,
    justifiedNow: boolean,
    finalizedNow: boolean,
  ): ProtocolTier3Data {
    const meters: ProtocolMeter[] = [
      {
        label: 'Fast Finality (Justified -> Final)',
        valueText: finalizedNow
          ? `Fin #${round.fastFinality.finalizedNumber}`
          : justifiedNow
            ? `Just #${round.targetNumber}`
            : `Pending #${round.targetNumber}`,
        fillPct: finalizedNow ? 100 : justifiedNow ? 68 : 28,
        thresholdPct: 66,
        thresholdLabel: '2-blk',
        tone: finalizedNow ? 'positive' : justifiedNow ? 'accent' : 'neutral',
      },
      {
        label: 'Fork-Choice Rule (Justified > TD)',
        valueText: round.reorgTriggered
          ? `Just #${round.externForkHeader.justifiedNumber} > +${round.blueprint.competingTdDelta} TD`
          : `TD ${round.totalDifficulty.toLocaleString('en-US')}`,
        fillPct: round.reorgTriggered ? 94 : 82,
        tone: round.reorgTriggered ? 'warning' : 'positive',
      },
      {
        label:
          round.maliciousVerdict !== 'NONE'
            ? 'VoteManager.UnderRules'
            : 'BEP-524 Recents Prune',
        valueText:
          round.maliciousVerdict !== 'NONE'
            ? `${round.maliciousVerdict} SLASHED`
            : `${round.recentsPrunedCount}/${BSC_MINER_HISTORY_CHECK_LEN} pruned`,
        fillPct:
          round.maliciousVerdict !== 'NONE'
            ? 100
            : Math.round((round.recentsPrunedCount / BSC_MINER_HISTORY_CHECK_LEN) * 100),
        tone: round.maliciousVerdict !== 'NONE' ? 'danger' : 'accent',
      },
    ];

    const graphNodes = this.buildForkGraphNodes(round, phaseIdx, justifiedNow, finalizedNow);

    const sealLabel =
      round.maliciousVerdict !== 'NONE' && phaseIdx >= 2
        ? 'SLASH'
        : round.reorgTriggered && phaseIdx >= 2
          ? 'REORG'
          : finalizedNow
            ? 'FINAL'
            : justifiedNow
              ? 'JUST'
              : 'SEAL';

    const sealTone: FrameTone =
      round.maliciousVerdict !== 'NONE' && phaseIdx >= 2
        ? 'danger'
        : round.reorgTriggered && phaseIdx >= 2
          ? 'warning'
          : finalizedNow
            ? 'positive'
            : justifiedNow
              ? 'accent'
              : 'neutral';

    const inspect: ProtocolInspectable = {
      id: 'bsc-tier3',
      eyebrow: 'Step 3 · Fork-Choice & Fast Finality',
      title: 'ReorgNeededWithFastFinality & Finalization',
      badge: sealLabel,
      badgeTone: sealTone,
      explainer: round.reorgTriggered
        ? `Even though the rival fork carried +${round.blueprint.competingTdDelta} higher TotalDifficulty, ReorgNeededWithFastFinality switched to #${round.blockNumber} because justifiedNumber ${round.externForkHeader.justifiedNumber} > ${round.localForkHeader.justifiedNumber}.`
        : round.maliciousVerdict !== 'NONE'
          ? `VoteManager.UnderRules detected ${round.maliciousVerdict} and emitted slash evidence while honest Cabinet votes finalized #${round.fastFinality.finalizedNumber ?? round.sourceNumber}.`
          : `Consecutive justified blocks (#${round.sourceNumber} and #${round.targetNumber}) finalize #${round.sourceNumber} in ~900ms (2 Fermi blocks).`,
      rows: [
        {
          label: 'Justified Block',
          value: `#${justifiedNow ? round.targetNumber : this.justifiedNumber}`,
          tone: 'accent',
        },
        {
          label: 'Finalized Block',
          value: `#${finalizedNow && round.fastFinality.finalizedNumber !== null ? round.fastFinality.finalizedNumber : this.finalizedNumber}`,
          tone: 'positive',
        },
        {
          label: 'Local vs Extern Justified',
          value: `#${round.localForkHeader.justifiedNumber} vs #${round.externForkHeader.justifiedNumber}`,
        },
        {
          label: 'Local vs Extern TD',
          value: `${round.localForkHeader.totalDifficulty} vs ${round.externForkHeader.totalDifficulty}`,
        },
        {
          label: 'Reorg Decision',
          value: round.reorgTriggered ? 'REORG -> Higher Justified' : 'Canonical Extends',
          tone: round.reorgTriggered ? 'warning' : 'positive',
        },
      ],
      references: [
        BSC_REFS.forkChoiceFastFinality,
        BSC_REFS.fastFinalityJustify,
        BSC_REFS.voteManagerRules,
      ],
    };

    return {
      title: '3. Fast-Finality Fork-Choice',
      timing: '~900ms (2 blocks)',
      subtitle: 'Higher justifiedNumber always beats raw TotalDifficulty',
      active: phaseIdx >= 2,
      meters,
      sealLabel,
      sealTone,
      inspectorSign: finalizedNow ? 'full' : justifiedNow ? 'full' : 'none',
      graphTitle: round.reorgTriggered
        ? 'Fork-Choice: Justified > TD'
        : 'Justified -> Finalized DAG',
      graphBadge: {
        text: round.reorgTriggered
          ? 'JUST > TD'
          : round.maliciousVerdict !== 'NONE'
            ? 'SLASH PROOF'
            : '2-BLK FINAL',
        tone: sealTone,
      },
      graphNodes,
      inspect,
    };
  }

  private buildForkGraphNodes(
    round: RoundComputedState,
    phaseIdx: number,
    justifiedNow: boolean,
    finalizedNow: boolean,
  ): readonly ProtocolGraphNode[] {
    const b0 = round.blockNumber - 2;
    const b1 = round.blockNumber - 1;
    const b2 = round.blockNumber;

    const nodes: ProtocolGraphNode[] = [
      {
        id: `bsc-g-${b0}`,
        column: 0,
        row: 0,
        label: `#${b0 % 1000} FIN`,
        tone: 'positive',
        isHead: false,
        isOrphaned: false,
        parentId: null,
        inspect: {
          id: `bsc-g-inspect-${b0}`,
          eyebrow: 'Finalized Ancestor',
          title: `Block #${b0}`,
          badge: 'FINALIZED',
          badgeTone: 'positive',
          explainer: `Block #${b0} is irreversibly finalized by two consecutive BLS-justified descendants.`,
          rows: [
            { label: 'Block Number', value: `#${b0}` },
            { label: 'Finality State', value: 'Finalized (irreversible)', tone: 'positive' },
          ],
          references: [BSC_REFS.fastFinalityJustify],
        },
      },
      {
        id: `bsc-g-${b1}`,
        column: 1,
        row: 0,
        label: finalizedNow ? `#${b1 % 1000} FIN` : `#${b1 % 1000} JUST`,
        tone: finalizedNow ? 'positive' : 'accent',
        isHead: false,
        isOrphaned: false,
        parentId: `bsc-g-${b0}`,
        inspect: {
          id: `bsc-g-inspect-${b1}`,
          eyebrow: 'Source Checkpoint',
          title: `Block #${b1}`,
          badge: finalizedNow ? 'FINALIZED' : 'JUSTIFIED',
          badgeTone: finalizedNow ? 'positive' : 'accent',
          explainer: finalizedNow
            ? `Because source (#${b1}) + 1 === target (#${b2}) both achieved >= 14/21 BLS justification, #${b1} is now Finalized.`
            : `Block #${b1} is Justified and becomes Finalized as soon as consecutive block #${b2} lands its VoteAttestation.`,
          rows: [
            { label: 'Block Number', value: `#${b1}` },
            { label: 'Source -> Target', value: `#${b1} -> #${b2}` },
            { label: 'Status', value: finalizedNow ? 'Finalized' : 'Justified', tone: 'positive' },
          ],
          references: [BSC_REFS.fastFinalityJustify, BSC_REFS.forkChoiceFastFinality],
        },
      },
      {
        id: `bsc-g-${b2}`,
        column: 2,
        row: 0,
        label: justifiedNow ? `#${b2 % 1000} JUST` : `#${b2 % 1000} D${round.difficulty}`,
        tone: justifiedNow ? 'accent' : round.difficulty === DIFF_INTURN ? 'positive' : 'warning',
        isHead: true,
        isOrphaned: false,
        parentId: `bsc-g-${b1}`,
        inspect: {
          id: `bsc-g-inspect-${b2}`,
          eyebrow: 'Canonical Head',
          title: `Block #${b2} (${round.blockHash})`,
          badge: justifiedNow ? 'JUSTIFIED HEAD' : `DIFF=${round.difficulty}`,
          badgeTone: justifiedNow ? 'accent' : 'positive',
          explainer: `Current canonical head sealed with DIFF=${round.difficulty} and ${round.blueprint.blsVotes}/21 BLS fast-finality votes at BEP-590 depth ${round.blueprint.inclusionDepth}.`,
          rows: [
            { label: 'Block Hash', value: round.blockHash },
            { label: 'TotalDifficulty', value: `${round.totalDifficulty}` },
            { label: 'Justified Height', value: `#${justifiedNow ? b2 : this.justifiedNumber}`, tone: 'accent' },
            { label: 'BLS Votes', value: `${round.blueprint.blsVotes}/21`, tone: 'positive' },
          ],
          references: [BSC_REFS.forkChoiceFastFinality, BSC_REFS.fastFinalityQuorumVerify],
        },
      },
    ];

    if (round.reorgTriggered) {
      nodes.push({
        id: `bsc-g-fork-${b2}`,
        column: 2,
        row: 1,
        label: `RIVAL +${round.blueprint.competingTdDelta}TD`,
        tone: 'danger',
        isHead: false,
        isOrphaned: phaseIdx >= 2,
        parentId: `bsc-g-${b0}`,
        inspect: {
          id: `bsc-g-inspect-fork-${b2}`,
          eyebrow: 'Orphaned Higher-TD Branch',
          title: `Competing Fork (${round.forkHash})`,
          badge: phaseIdx >= 2 ? 'ORPHANED' : 'HIGHER TD',
          badgeTone: 'danger',
          explainer: `This branch reached higher TotalDifficulty (${round.localForkHeader.totalDifficulty} vs ${round.externForkHeader.totalDifficulty}), but its justifiedNumber (#${round.localForkHeader.justifiedNumber}) trails the canonical branch (#${round.externForkHeader.justifiedNumber}), so ReorgNeededWithFastFinality rejects it.`,
          rows: [
            { label: 'Fork Hash', value: round.forkHash },
            { label: 'TotalDifficulty', value: `${round.localForkHeader.totalDifficulty} (+${round.blueprint.competingTdDelta})`, tone: 'warning' },
            { label: 'Justified Height', value: `#${round.localForkHeader.justifiedNumber} (lower)`, tone: 'danger' },
            { label: 'Verdict', value: 'Orphaned by Fast Finality', tone: 'danger' },
          ],
          references: [BSC_REFS.forkChoiceFastFinality],
        },
      });
    } else if (round.maliciousVerdict !== 'NONE') {
      nodes.push({
        id: `bsc-g-slash-${b2}`,
        column: 2,
        row: 1,
        label: `EQUIV #${b2 % 1000}`,
        tone: 'danger',
        isHead: false,
        isOrphaned: true,
        parentId: `bsc-g-${b1}`,
        inspect: {
          id: `bsc-g-inspect-slash-${b2}`,
          eyebrow: 'Slashed Equivocation Vote',
          title: `Conflicting Target (${round.forkHash})`,
          badge: round.maliciousVerdict,
          badgeTone: 'danger',
          explainer: `Conflicting vote for targetNumber #${b2} with distinct targetHash ${round.forkHash} caught by VoteManager.UnderRules.`,
          rows: [
            { label: 'Violation', value: round.maliciousVerdict, tone: 'danger' },
            { label: 'Canonical Hash', value: round.blockHash },
            { label: 'Conflicting Hash', value: round.forkHash, tone: 'danger' },
          ],
          references: [BSC_REFS.voteManagerRules],
        },
      });
    }

    return nodes;
  }

  private buildTier4(
    round: RoundComputedState,
    phaseIdx: number,
    justifiedNow: boolean,
    finalizedNow: boolean,
  ): ProtocolTier4Data {
    const ribbon: ProtocolRibbonBlock[] = this.history.slice(-5).map((entry) => ({
      id: `bsc-rib-${entry.blockNumber}`,
      label: `#${entry.blockNumber % 10000}`,
      badge: entry.statusBadge,
      tone: entry.tone,
      isCurrent: false,
      isOrphaned: false,
      isSplitEmpty: entry.difficulty === DIFF_NOTURN,
      inspect: {
        id: `bsc-rib-inspect-${entry.blockNumber}`,
        eyebrow: 'Historical Parlia Block',
        title: `Block #${entry.blockNumber}`,
        badge: entry.statusBadge,
        badgeTone: entry.tone,
        explainer: `Sealed by ${entry.producerName} with DIFF=${entry.difficulty}, ${entry.votes}/21 BLS votes at BEP-590 depth ${entry.inclusionDepth}.`,
        rows: [
          { label: 'Sealer', value: entry.producerName },
          { label: 'Block Hash', value: entry.hash },
          { label: 'Difficulty', value: `DIFF=${entry.difficulty}` },
          { label: 'TotalDifficulty', value: `${entry.totalDifficulty}` },
          { label: 'BLS Votes', value: `${entry.votes}/21` },
        ],
        references: [BSC_REFS.difficultyWeights, BSC_REFS.fastFinalityJustify],
      },
    }));

    const currentBadge =
      round.maliciousVerdict !== 'NONE' && phaseIdx >= 2
        ? 'SLASH'
        : round.reorgTriggered && phaseIdx >= 2
          ? 'REORG'
          : finalizedNow
            ? 'FINAL'
            : justifiedNow
              ? 'JUST'
              : `D=${round.difficulty}`;

    const currentTone: FrameTone =
      round.maliciousVerdict !== 'NONE' && phaseIdx >= 2
        ? 'danger'
        : round.reorgTriggered && phaseIdx >= 2
          ? 'warning'
          : finalizedNow
            ? 'positive'
            : justifiedNow
              ? 'accent'
              : round.difficulty === DIFF_INTURN
                ? 'accent'
                : 'warning';

    const currentSealer = getValidator(round.sealingProducerIdx);
    ribbon.push({
      id: `bsc-rib-${round.blockNumber}`,
      label: `#${round.blockNumber % 10000}`,
      badge: currentBadge,
      tone: currentTone,
      isCurrent: true,
      isOrphaned: false,
      isSplitEmpty: round.difficulty === DIFF_NOTURN,
      inspect: {
        id: `bsc-rib-inspect-${round.blockNumber}`,
        eyebrow: 'Active Fermi Block',
        title: `Block #${round.blockNumber}`,
        badge: currentBadge,
        badgeTone: currentTone,
        explainer: `Active block sealed by ${currentSealer.name} (${round.blueprint.isInTurn ? 'In-Turn DIFF=2' : `Wiggle DIFF=1 after ${round.backoffMs}ms`}).`,
        rows: [
          { label: 'Sealer', value: currentSealer.name },
          { label: 'Block Hash', value: round.blockHash },
          { label: 'Difficulty', value: `DIFF=${round.difficulty}` },
          { label: 'BEP-590 Depth', value: `${round.blueprint.inclusionDepth} / ${K_ANCESTOR_GENERATION_DEPTH}` },
          { label: 'TotalDifficulty', value: `${round.totalDifficulty}` },
        ],
        references: [
          BSC_REFS.difficultyWeights,
          BSC_REFS.fastFinalityJustify,
          BSC_REFS.forkChoiceFastFinality,
        ],
      },
    });

    const turnFilledPips = Math.max(1, Math.ceil((round.turnBlockOffset / FERMI_TURN_LENGTH) * 4));
    const epochFilledPips = round.blueprint.isEpochBoundary
      ? 4
      : Math.max(1, Math.ceil(((round.epochOffset + 1) / MAXWELL_EPOCH_LENGTH) * 4));

    const footerCells: ProtocolFooterCell[] = [
      {
        id: `bsc-turn-${round.turnIndex}`,
        label: `Turn #${round.turnIndex % 1000}`,
        badge: 'TURN',
        tone: 'accent',
        pips: [
          turnFilledPips >= 1,
          turnFilledPips >= 2,
          turnFilledPips >= 3,
          turnFilledPips >= 4,
        ],
        meta: `${round.turnBlockOffset}/${FERMI_TURN_LENGTH} blk`,
        inspect: {
          id: `bsc-footer-turn-${round.turnIndex}`,
          eyebrow: 'Fermi Turn Streak',
          title: `16-Block Consecutive Turn (#${round.turnIndex})`,
          badge: `${round.turnBlockOffset}/${FERMI_TURN_LENGTH}`,
          badgeTone: 'accent',
          explainer:
            'Each Cabinet validator seals 16 consecutive blocks (turnLength = 16) before rotating to the next in-turn validator.',
          rows: [
            { label: 'Turn Length', value: `${FERMI_TURN_LENGTH} consecutive blocks` },
            { label: 'Current Streak Block', value: `${round.turnBlockOffset} of ${FERMI_TURN_LENGTH}` },
            { label: 'Scheduled Validator', value: getValidator(round.scheduledProducerIdx).name },
          ],
          references: [BSC_REFS.difficultyWeights],
        },
      },
      {
        id: `bsc-epoch-${round.epochNumber}`,
        label: `Epoch ${round.epochNumber}`,
        badge: round.blueprint.isEpochBoundary ? 'ROT' : '1000',
        tone: round.blueprint.isEpochBoundary ? 'positive' : 'neutral',
        pips: [
          epochFilledPips >= 1,
          epochFilledPips >= 2,
          epochFilledPips >= 3,
          epochFilledPips >= 4,
        ],
        meta: `${round.epochOffset}/${MAXWELL_EPOCH_LENGTH}`,
        inspect: {
          id: `bsc-footer-epoch-${round.epochNumber}`,
          eyebrow: 'Maxwell Epoch Boundary',
          title: `Epoch ${round.epochNumber} (1000 Blocks)`,
          badge: round.blueprint.isEpochBoundary ? 'ROTATING' : 'ACTIVE',
          badgeTone: round.blueprint.isEpochBoundary ? 'positive' : 'accent',
          explainer:
            'Every 1000 blocks (maxwellEpochLength = 1000), Parlia checkpoints the validator set and rotates 21 active Cabinet validators from 45 elected candidates.',
          rows: [
            { label: 'Epoch Length', value: `${MAXWELL_EPOCH_LENGTH} blocks` },
            { label: 'Epoch Offset', value: `${round.epochOffset} / ${MAXWELL_EPOCH_LENGTH}` },
            { label: 'Cabinet / Elected', value: `${CABINET_VALIDATOR_COUNT} / ${ELECTED_VALIDATOR_COUNT}` },
          ],
          references: [BSC_REFS.fastFinalityQuorumVerify],
        },
      },
      {
        id: `bsc-recents-${round.blockNumber}`,
        label: 'BEP-524 Recents',
        badge: '175',
        tone: finalizedNow ? 'positive' : 'neutral',
        pips: [true, true, finalizedNow, finalizedNow],
        meta: `pruned ${round.recentsPrunedCount}`,
        inspect: {
          id: `bsc-footer-recents-${round.blockNumber}`,
          eyebrow: 'BEP-524 Recents Pruning',
          title: 'Miner History Window (175 Blocks)',
          badge: 'BEP-524',
          badgeTone: 'positive',
          explainer:
            'minerHistoryCheckLen = (floor(21 / 2) + 1) * 16 - 1 = 175 blocks prevents recent re-signing, while BEP-524 safely clears Recents up to latestFinalizedBlockNumber.',
          rows: [
            { label: 'History Formula', value: `(floor(21/2) + 1) * 16 - 1 = ${BSC_MINER_HISTORY_CHECK_LEN}` },
            { label: 'Pruned Up To', value: `#${this.finalizedNumber}` },
            { label: 'Entries Cleared', value: `${round.recentsPrunedCount}` },
          ],
          references: [BSC_REFS.fastFinalityJustify],
        },
      },
      {
        id: `bsc-cabinet-${round.blockNumber}`,
        label: 'Cabinet 21/45',
        badge: round.maliciousVerdict !== 'NONE' ? 'SLSH' : 'CAB',
        tone: round.maliciousVerdict !== 'NONE' ? 'danger' : 'positive',
        pips: [true, true, true, round.maliciousVerdict === 'NONE'],
        meta: round.maliciousVerdict !== 'NONE' ? '1 jailed' : '21 active',
        inspect: {
          id: `bsc-footer-cabinet-${round.blockNumber}`,
          eyebrow: 'Active Mining Cabinet',
          title: '21 Cabinet / 45 Elected Validators',
          badge: round.maliciousVerdict !== 'NONE' ? 'SLASHED' : 'HEALTHY',
          badgeTone: round.maliciousVerdict !== 'NONE' ? 'danger' : 'positive',
          explainer:
            '21 Cabinet validators are tracked via a uint64 ValidatorsBitSet and require 14/21 BLS votes for fast finality. Equivocators caught by VoteManager.UnderRules are slashed.',
          rows: [
            { label: 'Active Cabinet', value: `${CABINET_VALIDATOR_COUNT}` },
            { label: 'Elected Pool', value: `${ELECTED_VALIDATOR_COUNT}` },
            { label: 'Fast Finality Quorum', value: `${round.quorumRequired} / ${CABINET_VALIDATOR_COUNT}` },
            {
              label: 'Slashing Status',
              value: round.maliciousVerdict === 'NONE' ? 'No violations' : `${round.maliciousVerdict} slashed`,
              tone: round.maliciousVerdict === 'NONE' ? 'positive' : 'danger',
            },
          ],
          references: [BSC_REFS.voteManagerRules, BSC_REFS.fastFinalityQuorumVerify],
        },
      },
    ];

    return {
      title: '4. Chain Ribbon · 16-Block Turn · 1000-Block Epoch',
      subtitle: 'Fermi 450ms ribbon, turn streaks, BEP-524 Recents, and Cabinet rotation',
      active: phaseIdx === 3,
      ribbon,
      footerCells,
    };
  }
}

export function createBscEngine(
  initialScenario: BscScenarioId = 'live-loop',
  seed: number = 56,
): BscSimulation {
  return new BscSimulation(initialScenario, seed);
}
