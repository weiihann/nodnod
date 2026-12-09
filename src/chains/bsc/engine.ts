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
      '450ms blocks, 21 active Cabinet validators, 14-of-21 fast finality in ~900ms, and finality-first fork rules.',
    mascotNote:
      'Golden BNB Bunny sprints through 16-block turns, listening for 14 of 21 Cabinet nods before stamping finality.',
    whyHeading: 'Why Parlia + Fast Finality?',
    whyBody:
      'BNB Smart Chain pairs fast scheduled turns (in-turn priority +2 weight vs backup +1 weight) with validator vote certificates layered on top, so two back-to-back justified blocks finalize in ~900ms and always beat heavier forks that lack finality votes.',
    clockItems: [
      {
        label: 'Fast Block Cadence',
        timing: '450ms',
        detail: 'The scheduled Cabinet validator seals right away (0ms wait) with in-turn priority (+2 weight).',
      },
      {
        label: 'Backup Safety Wait',
        timing: '2,000ms + step*1,000ms',
        detail:
          'If the scheduled validator stalls, a backup waits 2 seconds (plus a staggered 1-second step per peer) and seals a backup block (+1 weight).',
      },
      {
        label: 'Fast Finality (2 Blocks)',
        timing: '~900ms',
        detail:
          'A 2/3+ majority (14 of 21) justifies a block via a vote certificate (allowed up to 3 blocks later); two consecutive justified blocks permanently finalize the first.',
      },
      {
        label: 'Turn & Epoch Cadence',
        timing: '16 blk / 1,000 blk',
        detail:
          'One validator leads 16 blocks in a row per turn; 21 active Cabinet validators rotate from 45 elected candidates every 1,000-block epoch.',
      },
    ],
    castItems: [
      {
        name: 'In-Turn Cabinet Validator',
        badge: 'In-turn (+2)',
        detail:
          'Takes a scheduled 16-block turn among the 21 active validators and seals immediately with zero delay and higher priority weight.',
        tone: 'positive',
      },
      {
        name: 'Out-of-Turn Backup',
        badge: 'Backup (+1)',
        detail:
          'Waits out the 2-second safety pause (2s, 3s, 4s...) and steps in to keep blocks flowing if the scheduled validator goes silent.',
        tone: 'warning',
      },
      {
        name: '21 Cabinet Voters',
        badge: '14 of 21',
        detail:
          'Broadcast fast-finality votes for each new block. Once a 2/3+ majority (14 of 21) agrees, their signatures combine into a validator vote certificate.',
        tone: 'accent',
      },
      {
        name: 'Slashing Watchdog',
        badge: 'SLASH',
        detail:
          'Catches double-signing or conflicting votes (voting for two different blocks at the same height, or wrapping an older vote inside a newer one) and slashes offenders.',
        tone: 'danger',
      },
    ],
    deepDiveHeading: 'Finality-First Fork Choice & Late Vote Window',
    deepDiveBody:
      'Fast finality outranks raw block weight: when comparing competing forks, nodes always pick the branch with the higher validator-justified checkpoint first, falling back to cumulative block weight (and then lower height or earlier timestamp) only on a tie. Validator vote certificates remain valid even if they arrive up to 3 blocks later, and once a block is finalized, the 175-block recent-signer cooldown list safely trims old entries.',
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
          ? `${sealer.name} sealed block #${round.blockNumber} on schedule (in-turn +2 weight, 0ms wait).`
          : `Scheduled validator stalled; backup ${sealer.name} waited ${round.backoffMs}ms and sealed #${round.blockNumber} (+1 weight).`,
        tone: round.blueprint.isInTurn ? 'accent' : 'warning',
      });
    }

    if (phaseIdx >= 1 && (this.emittedPhaseMask & 2) === 0) {
      this.emittedPhaseMask |= 2;
      events.push({
        id: `bsc-${round.blockNumber}-p1`,
        kind: 'QUORUM',
        callout: `Cabinet validators reached ${round.blueprint.blsVotes} of ${CABINET_VALIDATOR_COUNT} votes (needs ${round.quorumRequired} of 21).`,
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
          callout: `Vote watchdog caught ${culprit.name} double-voting (${round.maliciousVerdict}) at #${round.blockNumber}; slash submitted.`,
          tone: 'danger',
        });
      } else if (round.reorgTriggered) {
        events.push({
          id: `bsc-${round.blockNumber}-p2-reorg`,
          kind: 'QUORUM',
          callout: `Fast finality outranked raw block weight — switched to justified #${round.externForkHeader.justifiedNumber} over a +${round.blueprint.competingTdDelta} heavier rival fork.`,
          tone: 'warning',
        });
      } else {
        events.push({
          id: `bsc-${round.blockNumber}-p2-just`,
          kind: 'QUORUM',
          callout: `Validator vote certificate landed ${round.blueprint.inclusionDepth} of ${K_ANCESTOR_GENERATION_DEPTH} blocks later, justifying #${round.targetNumber}.`,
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
            ? `Two back-to-back justified blocks finalized #${finNum} in ~900ms and trimmed the recent-signer cooldown list.`
            : `Block #${round.blockNumber} justified; waiting for the next consecutive justified block to lock finality.`,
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
          ? `450ms cadence · In-turn (+2 weight) · 0ms wait`
          : `Backup handoff · Backup (+1 weight) · ${round.backoffMs}ms wait`,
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
      const metricLeft = isSlashed
        ? 'DOUBLE VOTE'
        : isStalled
          ? 'STALLED · 0ms'
          : `${isScheduled ? `In-turn (+${DIFF_INTURN})` : `Backup (+${DIFF_NOTURN})`} · ${valBackoff}ms`;

      const metricRight = isSlashed
        ? 'Slashed'
        : isSealer && round.blueprint.isInTurn
          ? `Turn ${round.turnBlockOffset}/16`
          : isSealer
            ? 'Backup Sealer'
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
          ? `${val.name} signed conflicting fast-finality votes (double-voting) and was flagged by the vote watchdog for slashing.`
          : isStalled
            ? `${val.name} had the scheduled in-turn (+2 weight) slot for block #${round.blockNumber} but missed sealing, triggering a 2-second backup handoff.`
            : isSealer
              ? `${val.name} sealed block #${round.blockNumber} with ${round.blueprint.isInTurn ? 'in-turn priority (+2 weight)' : 'backup weight (+1)'} after a ${round.backoffMs}ms wait (step ${phaseIdx + 1} of 4).`
              : `${val.name} votes with the 21-validator Cabinet for fast finality and stands ready as a backup sealer.`,
        rows: [
          { label: 'Validator Address', value: val.address },
          { label: 'Cabinet Slot', value: `#${val.cabinetIndex + 1} of ${CABINET_VALIDATOR_COUNT}` },
          {
            label: 'Block Priority Weight',
            value: isScheduled ? 'In-turn (+2 weight)' : 'Backup (+1 weight)',
            tone: isScheduled ? 'positive' : 'warning',
          },
          {
            label: 'Backup Safety Wait',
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
          label: isScheduled ? 'In-Turn Priority Weight' : 'Backup Readiness',
          valueText: isScheduled ? 'In-turn (+2)' : 'Backup (+1)',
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
      eyebrow: 'Fast-Finality Voting Pool',
      title: '21 Active Cabinet Voters',
      badge: quorumReached ? `${voteRamp}/21 MAJORITY` : `${voteRamp}/21 VOTING`,
      badgeTone:
        round.maliciousVerdict !== 'NONE' && phaseIdx >= 2
          ? 'danger'
          : quorumReached
            ? 'positive'
            : 'accent',
      explainer:
        'Each of the 21 active Cabinet validators (rotated from 45 elected candidates) broadcasts a fast-finality vote. Reaching a 2/3+ majority (14 of 21) forms a validator vote certificate.',
      rows: [
        {
          label: 'Active Cabinet / Elected',
          value: `${CABINET_VALIDATOR_COUNT} / ${ELECTED_VALIDATOR_COUNT}`,
        },
        {
          label: 'Required Majority',
          value: `2/3+ majority (${round.quorumRequired} of 21)`,
          tone: 'accent',
        },
        {
          label: 'Votes Collected',
          value: `${voteRamp} / ${CABINET_VALIDATOR_COUNT}`,
          tone: quorumReached ? 'positive' : 'warning',
        },
        {
          label: 'Slashing Watchdog',
          value: round.maliciousVerdict === 'NONE' ? 'Clean (0 faults)' : 'Conflicting vote caught',
          tone: round.maliciousVerdict === 'NONE' ? 'positive' : 'danger',
        },
      ],
      meter: {
        label: 'Fast-Finality Majority',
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
      title: 'Cabinet Voters',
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
        label: round.blueprint.isInTurn ? '+2 wt' : '+1 wt',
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
        label: `Cert +${round.blueprint.inclusionDepth}`,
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
        label: isScheduled ? `${val.name.slice(0, 6)} +2` : `${val.name.slice(0, 6)} +1`,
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
      eyebrow: 'Step 1 · Scheduled Block Sealing',
      title: round.blueprint.isInTurn
        ? 'In-turn priority (+2 weight)'
        : 'Backup block (+1 weight)',
      badge: round.blueprint.isInTurn ? 'In-turn (+2)' : 'Backup (+1)',
      badgeTone: sealTone,
      explainer: round.blueprint.isInTurn
        ? `Scheduled validator ${sealer.name} seals block #${round.blockNumber} right away (0ms wait) with in-turn priority (+2 weight) during its 16-block turn.`
        : `The scheduled validator missed block #${round.blockNumber}. Backup ${sealer.name} waited a ${LORENTZ_INITIAL_BACKOFF_MS}ms safety pause (plus ${round.blueprint.backupStep * WIGGLE_TIME_MS}ms stagger) and sealed a backup block (+1 weight).`,
      rows: [
        { label: 'Sealing Validator', value: sealer.name, tone: sealTone },
        {
          label: 'Block Priority Weight',
          value: round.blueprint.isInTurn ? 'In-turn priority (+2 weight)' : 'Backup block (+1 weight)',
          tone: sealTone,
        },
        { label: 'Backup Wait', value: `${round.backoffMs}ms` },
        { label: 'Block Cadence', value: `${FERMI_BLOCK_INTERVAL_MS}ms` },
        { label: 'Scheduled Cabinet Slot', value: `#${round.inTurnCabinetIdx + 1} of ${CABINET_VALIDATOR_COUNT} (${FERMI_TURN_LENGTH}-block turn)` },
        { label: 'Block Hash', value: round.blockHash },
      ],
      meter: {
        label: 'Block Priority Weight',
        valueText: round.blueprint.isInTurn ? 'In-turn (+2)' : 'Backup (+1)',
        pct: round.difficulty === DIFF_INTURN ? 100 : 50,
        tone: sealTone,
      },
      references: [BSC_REFS.difficultyWeights, BSC_REFS.wiggleBackoff],
    };

    return {
      title: '1. Turn & Block Sealing',
      timing: round.blueprint.isInTurn ? '0ms wait' : `${round.backoffMs}ms backup wait`,
      subtitle: round.blueprint.isInTurn
        ? `In-turn priority (+2 weight) · ${FERMI_BLOCK_INTERVAL_MS}ms slot`
        : `Backup block (+1 weight) · ${round.backoffMs}ms safety pause`,
      active: phaseIdx === 0,
      chartTitle: 'In-turn (+2) vs Backup (+1) Weight',
      chartRightLabel: `Turn ${round.turnBlockOffset}/${FERMI_TURN_LENGTH}`,
      stepBars,
      cardHeadline: `${sealer.name} · #${round.blockNumber}`,
      cardTags: [
        { text: round.blueprint.isInTurn ? 'In-turn (+2)' : 'Backup (+1)', tone: sealTone },
        {
          text: round.backoffMs === 0 ? '0ms wait' : `+${round.backoffMs}ms wait`,
          tone: round.backoffMs === 0 ? 'positive' : 'warning',
        },
        {
          text: `Weight ${round.totalDifficulty.toLocaleString('en-US')}`,
          tone: 'accent',
        },
      ],
      cardFooter: `Parent ${round.parentHash} -> Block ${round.blockHash}`,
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
      label: 'Validator Fast Votes (2/3+ majority)',
      valueText: `${voteRamp}/${CABINET_VALIDATOR_COUNT} (${round.quorumRequired} of 21 req)`,
      fillPct: voteFillPct,
      thresholdPct: quorumPct,
      thresholdLabel: '14/21',
      tone: quorumReached ? 'positive' : 'accent',
    };

    const bottomMeter: ProtocolMeter = {
      label: 'Vote Certificate Arrival Window (up to 3 blocks)',
      valueText: `${round.blueprint.inclusionDepth} of ${K_ANCESTOR_GENERATION_DEPTH} blocks later`,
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
      eyebrow: 'Step 2 · Fast-Finality Vote Certificate',
      title: 'Validator Votes & 3-Block Arrival Window',
      badge: quorumReached ? `${voteRamp}/21 CERTIFIED` : `${voteRamp}/21 VOTING`,
      badgeTone: quorumReached ? 'positive' : 'accent',
      explainer:
        'The 21 active Cabinet validators sign votes linking the previous justified block to the new target. Once a 2/3+ majority (14 of 21) signs, their votes bundle into a certificate that can land up to 3 blocks later.',
      rows: [
        {
          label: 'Votes Collected',
          value: `${voteRamp} / ${CABINET_VALIDATOR_COUNT}`,
          tone: quorumReached ? 'positive' : 'accent',
        },
        {
          label: 'Required Majority',
          value: `2/3+ majority (${round.quorumRequired} of ${CABINET_VALIDATOR_COUNT})`,
        },
        {
          label: 'Arrival Delay',
          value: `${round.blueprint.inclusionDepth} of ${K_ANCESTOR_GENERATION_DEPTH} blocks allowed`,
          tone: depthTone,
        },
        {
          label: 'Voted Link',
          value: `#${round.sourceNumber} -> #${round.targetNumber}`,
        },
        {
          label: '4+ Blocks Late Rule',
          value: 'Rejected as expired',
          tone: 'warning',
        },
      ],
      meter: {
        label: 'Fast-Finality Vote Progress',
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
      title: '2. Fast Votes & Certificate Window',
      timing: '14 of 21 · up to 3 blocks',
      subtitle: 'Validator vote certificate (can arrive up to 3 blocks later)',
      active: phaseIdx === 1,
      topMeter,
      topBadge: {
        text: quorumReached ? 'MAJORITY MET' : 'VOTING',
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
        label: 'Fork Rule (Finality Outranks Weight)',
        valueText: round.reorgTriggered
          ? `Justified #${round.externForkHeader.justifiedNumber} beats +${round.blueprint.competingTdDelta} weight`
          : `Weight ${round.totalDifficulty.toLocaleString('en-US')}`,
        fillPct: round.reorgTriggered ? 94 : 82,
        tone: round.reorgTriggered ? 'warning' : 'positive',
      },
      {
        label:
          round.maliciousVerdict !== 'NONE'
            ? 'Slashing Watchdog'
            : 'Recent-Signer Cooldown Trim',
        valueText:
          round.maliciousVerdict !== 'NONE'
            ? 'DOUBLE-VOTE SLASHED'
            : `${round.recentsPrunedCount}/${BSC_MINER_HISTORY_CHECK_LEN} trimmed`,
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
      eyebrow: 'Step 3 · Fork Choice & Fast Finality',
      title: 'Fast Finality Outranks Raw Block Weight',
      badge: sealLabel,
      badgeTone: sealTone,
      explainer: round.reorgTriggered
        ? `Even though the rival fork carried +${round.blueprint.competingTdDelta} more raw block weight, fast finality outranks raw block weight — the chain switched to #${round.blockNumber} because its justified checkpoint (#${round.externForkHeader.justifiedNumber}) is ahead of the rival (#${round.localForkHeader.justifiedNumber}).`
        : round.maliciousVerdict !== 'NONE'
          ? `The vote watchdog caught double-voting and submitted slash evidence while honest Cabinet votes still finalized #${round.fastFinality.finalizedNumber ?? round.sourceNumber}.`
          : `Two back-to-back justified blocks (#${round.sourceNumber} and #${round.targetNumber}) permanently finalize #${round.sourceNumber} in ~900ms.`,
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
          label: 'Local vs Rival Justified',
          value: `#${round.localForkHeader.justifiedNumber} vs #${round.externForkHeader.justifiedNumber}`,
        },
        {
          label: 'Local vs Rival Weight',
          value: `${round.localForkHeader.totalDifficulty} vs ${round.externForkHeader.totalDifficulty}`,
        },
        {
          label: 'Fork Decision',
          value: round.reorgTriggered ? 'Switched -> Newer Justified' : 'Main Chain Extends',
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
      title: '3. Fast-Finality Fork Choice',
      timing: '~900ms (2 blocks)',
      subtitle: 'Fast finality outranks raw block weight',
      active: phaseIdx >= 2,
      meters,
      sealLabel,
      sealTone,
      inspectorSign: finalizedNow ? 'full' : justifiedNow ? 'full' : 'none',
      graphTitle: round.reorgTriggered
        ? 'Fork Choice: Finality Wins'
        : 'Justified -> Finalized Chain',
      graphBadge: {
        text: round.reorgTriggered
          ? 'FINALITY WINS'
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
            ? `Because two back-to-back blocks (#${b1} and #${b2}) both earned 14+ of 21 validator votes, #${b1} is now permanently finalized.`
            : `Block #${b1} is justified and will permanently finalize as soon as block #${b2} lands its validator vote certificate.`,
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
        label: justifiedNow ? `#${b2 % 1000} JUST` : `#${b2 % 1000} +${round.difficulty}`,
        tone: justifiedNow ? 'accent' : round.difficulty === DIFF_INTURN ? 'positive' : 'warning',
        isHead: true,
        isOrphaned: false,
        parentId: `bsc-g-${b1}`,
        inspect: {
          id: `bsc-g-inspect-${b2}`,
          eyebrow: 'Canonical Head',
          title: `Block #${b2} (${round.blockHash})`,
          badge: justifiedNow ? 'JUSTIFIED HEAD' : round.blueprint.isInTurn ? 'In-turn (+2)' : 'Backup (+1)',
          badgeTone: justifiedNow ? 'accent' : 'positive',
          explainer: `Current main-chain head sealed with ${round.blueprint.isInTurn ? 'in-turn priority (+2 weight)' : 'backup weight (+1)'} and ${round.blueprint.blsVotes} of 21 fast-finality votes (certificate ${round.blueprint.inclusionDepth} block${round.blueprint.inclusionDepth === 1 ? '' : 's'} later).`,
          rows: [
            { label: 'Block Hash', value: round.blockHash },
            { label: 'Cumulative Weight', value: `${round.totalDifficulty}` },
            { label: 'Justified Height', value: `#${justifiedNow ? b2 : this.justifiedNumber}`, tone: 'accent' },
            { label: 'Validator Votes', value: `${round.blueprint.blsVotes}/21`, tone: 'positive' },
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
        label: `RIVAL +${round.blueprint.competingTdDelta}wt`,
        tone: 'danger',
        isHead: false,
        isOrphaned: phaseIdx >= 2,
        parentId: `bsc-g-${b0}`,
        inspect: {
          id: `bsc-g-inspect-fork-${b2}`,
          eyebrow: 'Orphaned Heavier Branch',
          title: `Competing Fork (${round.forkHash})`,
          badge: phaseIdx >= 2 ? 'ORPHANED' : 'HEAVIER FORK',
          badgeTone: 'danger',
          explainer: `This rival branch accumulated more raw block weight (${round.localForkHeader.totalDifficulty} vs ${round.externForkHeader.totalDifficulty}), but its justified checkpoint (#${round.localForkHeader.justifiedNumber}) trails the main chain (#${round.externForkHeader.justifiedNumber}), so fast finality outranks raw block weight and drops it.`,
          rows: [
            { label: 'Fork Hash', value: round.forkHash },
            { label: 'Cumulative Weight', value: `${round.localForkHeader.totalDifficulty} (+${round.blueprint.competingTdDelta})`, tone: 'warning' },
            { label: 'Justified Height', value: `#${round.localForkHeader.justifiedNumber} (behind)`, tone: 'danger' },
            { label: 'Verdict', value: 'Dropped by Fast Finality', tone: 'danger' },
          ],
          references: [BSC_REFS.forkChoiceFastFinality],
        },
      });
    } else if (round.maliciousVerdict !== 'NONE') {
      nodes.push({
        id: `bsc-g-slash-${b2}`,
        column: 2,
        row: 1,
        label: `CONFLICT #${b2 % 1000}`,
        tone: 'danger',
        isHead: false,
        isOrphaned: true,
        parentId: `bsc-g-${b1}`,
        inspect: {
          id: `bsc-g-inspect-slash-${b2}`,
          eyebrow: 'Slashed Conflicting Vote',
          title: `Conflicting Block (${round.forkHash})`,
          badge: 'DOUBLE VOTE',
          badgeTone: 'danger',
          explainer: `Conflicting vote for block #${b2} with a different hash (${round.forkHash}) was caught by the slashing watchdog.`,
          rows: [
            { label: 'Violation', value: 'Double-voting at same height', tone: 'danger' },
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
        explainer: `Sealed by ${entry.producerName} with ${entry.difficulty === DIFF_INTURN ? 'in-turn priority (+2 weight)' : 'backup weight (+1)'} and ${entry.votes} of 21 fast-finality votes (certificate ${entry.inclusionDepth} block${entry.inclusionDepth === 1 ? '' : 's'} later).`,
        rows: [
          { label: 'Sealer', value: entry.producerName },
          { label: 'Block Hash', value: entry.hash },
          { label: 'Block Weight', value: entry.difficulty === DIFF_INTURN ? 'In-turn (+2)' : 'Backup (+1)' },
          { label: 'Cumulative Weight', value: `${entry.totalDifficulty}` },
          { label: 'Validator Votes', value: `${entry.votes}/21` },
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
        explainer: `Active block sealed by ${currentSealer.name} (${round.blueprint.isInTurn ? 'in-turn priority +2 weight' : `backup +1 weight after ${round.backoffMs}ms wait`}).`,
        rows: [
          { label: 'Sealer', value: currentSealer.name },
          { label: 'Block Hash', value: round.blockHash },
          { label: 'Block Weight', value: round.blueprint.isInTurn ? 'In-turn (+2)' : 'Backup (+1)' },
          { label: 'Vote Arrival Window', value: `${round.blueprint.inclusionDepth} of ${K_ANCESTOR_GENERATION_DEPTH} blocks` },
          { label: 'Cumulative Weight', value: `${round.totalDifficulty}` },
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
            'Each Cabinet validator seals 16 blocks in a row before passing the turn to the next validator.',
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
            'Every 1,000 blocks, the chain checkpoints the validator set and rotates 21 active Cabinet validators from 45 elected candidates.',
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
        label: 'Signer Cooldown',
        badge: '175',
        tone: finalizedNow ? 'positive' : 'neutral',
        pips: [true, true, finalizedNow, finalizedNow],
        meta: `trimmed ${round.recentsPrunedCount}`,
        inspect: {
          id: `bsc-footer-recents-${round.blockNumber}`,
          eyebrow: 'Recent-Signer Cooldown',
          title: 'Recent-Signer Cooldown (175 Blocks)',
          badge: 'TRIMMED',
          badgeTone: 'positive',
          explainer:
            'A 175-block cooldown keeps any single validator from sealing back-to-back out-of-turn blocks. Once blocks finalize, older cooldown entries up to the finalized height are safely cleared.',
          rows: [
            { label: 'Cooldown Window', value: `${BSC_MINER_HISTORY_CHECK_LEN} recent blocks` },
            { label: 'Trimmed Up To', value: `#${this.finalizedNumber}` },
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
            '21 active Cabinet validators are chosen from 45 elected candidates and need a 2/3+ majority (14 of 21) for fast finality. Validators caught double-signing or casting conflicting votes are slashed.',
          rows: [
            { label: 'Active Cabinet', value: `${CABINET_VALIDATOR_COUNT}` },
            { label: 'Elected Pool', value: `${ELECTED_VALIDATOR_COUNT}` },
            { label: 'Fast Finality Majority', value: `${round.quorumRequired} / ${CABINET_VALIDATOR_COUNT}` },
            {
              label: 'Slashing Status',
              value: round.maliciousVerdict === 'NONE' ? 'No violations' : 'Double-vote slashed',
              tone: round.maliciousVerdict === 'NONE' ? 'positive' : 'danger',
            },
          ],
          references: [BSC_REFS.voteManagerRules, BSC_REFS.fastFinalityQuorumVerify],
        },
      },
    ];

    return {
      title: '4. Chain Ribbon · 16-Block Turn · 1,000-Block Epoch',
      subtitle: '450ms block ribbon, 16-block turns, recent-signer cooldown, and Cabinet rotation',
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
