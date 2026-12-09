import type { ScenarioDefinition, ScenarioId } from '../../core/types.ts';
import {
  BUILDER_ROSTER,
  LIGHTHOUSE_REFS,
  NUMBER_OF_COLUMNS,
  SLOTS_PER_EPOCH,
} from './constants.ts';
import type { EquivocatingParentBlock } from './forkChoice.ts';

export const GLAMSTERDAM_SCENARIOS: readonly ScenarioDefinition[] = [
  {
    id: 'live-loop',
    name: 'Live Glamsterdam Network',
    shortName: 'Live',
    outcomeBadge: 'LIVE',
    summary:
      'A steady 12-second stream of Ethereum slots cycling through healthy blocks, occasional late reveals or missing blob data, missed slots, and epoch finality.',
    learningGoal:
      'Watch how four 3-second slot quarters drive fork choice and epoch finality.',
    highlights: [
      'Repeatable seeded slot stream across epochs',
      'Realistic mix of FULL, EMPTY, and MISSED slots',
      'Live builder balances and checkpoint finality',
    ],
    references: [
      LIGHTHOUSE_REFS.forkGloas,
      LIGHTHOUSE_REFS.slotTiming,
      LIGHTHOUSE_REFS.protoNodeV29,
    ],
  },
  {
    id: 'happy-full',
    name: 'Happy Path (FULL Block)',
    shortName: 'Happy FULL',
    outcomeBadge: 'FULL',
    summary:
      'Builders bid before 0s, the proposer lands a timely header with a 40% boost, the winning builder reveals the transactions and 128 blob slices before 6s, and over 256 of 512 timeliness inspectors approve.',
    learningGoal:
      'Follow a complete 4-quarter slot from pre-slot bidding to a FULL block.',
    highlights: [
      'A timely beacon block (under 3s) earns a 40% proposer boost',
      'Validators cast header votes at 3s and lock in the builder payment',
      'Over 256 of 512 timeliness inspectors approve both transactions and blobs',
    ],
    references: [
      LIGHTHOUSE_REFS.signedExecutionPayloadBid,
      LIGHTHOUSE_REFS.verifyExecutionPayloadEnvelope,
      LIGHTHOUSE_REFS.ptcTimeliness,
      LIGHTHOUSE_REFS.shouldExtendPayload,
    ],
  },
  {
    id: 'late-payload-empty',
    name: 'Withheld / Late Payload (EMPTY)',
    shortName: 'Late EMPTY',
    outcomeBadge: 'EMPTY',
    summary:
      'The beacon block arrives on time and passes 60% validator support, but the builder withholds the transactions past 9s. The chain moves forward on an EMPTY block while the builder still pays.',
    learningGoal:
      'See how splitting header and transactions keeps the chain moving even when a builder disappears.',
    highlights: [
      'Over 256 inspectors mark the transactions missing, forcing an EMPTY block',
      'The next proposer builds on EMPTY instead of stalling the chain',
      'The builder still pays its bid at epoch close because support reached 60%',
    ],
    references: [
      LIGHTHOUSE_REFS.ptcTimeliness,
      LIGHTHOUSE_REFS.shouldBuildOnFull,
      LIGHTHOUSE_REFS.processBuilderPendingPayments,
    ],
  },
  {
    id: 'da-failure-empty',
    name: 'Missing Blob Data (EMPTY)',
    shortName: 'DA Failure',
    outcomeBadge: 'EMPTY',
    summary:
      'The transaction block arrives on time, but too few of the 128 blob data slices reach validators. The 512 inspectors approve the transactions (> 256) yet reject blob availability, forcing an EMPTY block.',
    learningGoal:
      'See that both transactions and blob data slices must independently pass > 256 votes for a FULL block.',
    highlights: [
      'Transaction delivery passes (> 256 votes) while blob availability fails',
      'Only 42 of 128 blob data slices (PeerDAS) arrive by 9s',
      'Failed blob checks force the next proposer onto an EMPTY block',
    ],
    references: [
      LIGHTHOUSE_REFS.peerDasColumns,
      LIGHTHOUSE_REFS.ptcDataAvailability,
      LIGHTHOUSE_REFS.shouldBuildOnFull,
      LIGHTHOUSE_REFS.shouldExtendPayload,
    ],
  },
  {
    id: 'missed-block',
    name: 'Missed Block (Fallback Vote)',
    shortName: 'Missed Slot',
    outcomeBadge: 'MISSED',
    summary:
      'The proposer is offline and publishes no beacon block. At 3s, validators switch to voting on the previous block to confirm whether its transactions landed as FULL or EMPTY.',
    learningGoal:
      'See how validators use missed slots to reinforce whether the previous block was FULL or EMPTY.',
    highlights: [
      'Normal slots carry a header vote on the current pending block',
      'When a slot is missed, validators cast a fallback vote on the previous block',
      'No transaction reveal or timeliness check runs for a missed slot',
    ],
    references: [
      LIGHTHOUSE_REFS.attestationDataIndex,
      LIGHTHOUSE_REFS.protoNodeV29,
      LIGHTHOUSE_REFS.payloadStatus,
    ],
  },
  {
    id: 'proposer-reorg',
    name: 'Proposer Reorg (< 2s)',
    shortName: 'Proposer Reorg',
    outcomeBadge: 'REORGED',
    summary:
      'The previous block arrived late (3.42s) with weak support (14%, under 20%) on top of a strong grandparent (178%, over 160%). The new proposer publishes early at 0.72s (under 2s) and replaces the late block.',
    learningGoal:
      'Check all 7 safety rules for replacing a late block, including the 2s cutoff, 20% weak-head cap, and 160% strong-parent floor.',
    highlights: [
      'Late previous block (3420ms, 14% support) missed the 3s timeliness cutoff',
      'Current proposer publishes at 720ms (well under the 2s cutoff)',
      'The weak late branch is orphaned in the 3-state fork-choice tree',
    ],
    references: [
      LIGHTHOUSE_REFS.proposerReorg,
      LIGHTHOUSE_REFS.proposerBoost,
      LIGHTHOUSE_REFS.slotTiming,
    ],
  },
  {
    id: 'epoch-finality',
    name: 'Epoch Finality & Settlement',
    shortName: 'Epoch Finality',
    outcomeBadge: 'FINALIZED',
    summary:
      'Slot 31 closes the epoch. Two consecutive epochs with 2/3 validator support finalize a checkpoint, and unpaid builder bids with at least 60% block support are charged automatically.',
    learningGoal:
      'Connect per-slot builder auctions to epoch-end payment settlement and irreversible finality.',
    highlights: [
      'Two consecutive justified epochs (2/3+ votes each) finalize permanently',
      'Delivered blocks settle on time; withheld empty slots charge at 60%+ support',
      'Builder balances update cleanly at the epoch boundary',
    ],
    references: [
      LIGHTHOUSE_REFS.casperFfg,
      LIGHTHOUSE_REFS.processBuilderPendingPayments,
      LIGHTHOUSE_REFS.processParentExecutionPayload,
    ],
  },
] as const;

export interface BidStepBlueprint {
  readonly offsetMs: number;
  readonly builderId: string;
  readonly valueEth: number;
}

export interface ReorgBlueprint {
  readonly weakHeadSlot: number;
  readonly weakHeadRoot: string;
  readonly weakHeadProposerIndex: number;
  readonly weakHeadArrivedMs: number;
  readonly weakHeadWeightPct: number;
  readonly parentPendingWeightPct: number;
  readonly epochsSinceFinalized: number;
  readonly checkpointsMatch: boolean;
}

export interface SlotBlueprint {
  readonly slot: number;
  readonly epoch: number;
  readonly proposerIndex: number;
  readonly winningBuilderId: string;
  readonly winningBidEth: number;
  readonly bidSteps: readonly BidStepBlueprint[];
  readonly blockProposed: boolean;
  readonly blockArrivedMs: number | null;
  readonly parentPayloadStatus: 'EMPTY' | 'FULL';
  readonly parentExecutionRequestsCount: number;
  readonly reorg: ReorgBlueprint | null;
  readonly equivocatingParentBlock: EquivocatingParentBlock | null;
  readonly attestationParticipationPct: number;
  readonly syncCommitteeParticipationPct: number;
  readonly payloadRevealed: boolean;
  readonly payloadArrivedMs: number | null;
  readonly payloadInvalid: boolean;
  readonly columnsAvailable: number;
  readonly blockAccessListEntries: number;
  readonly ptcParticipation: number;
  readonly ptcPayloadPresentVotes: number;
  readonly ptcBlobDataAvailableVotes: number;
  readonly scenarioNote: string;
}

export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function deterministicRoot(slot: number, salt: number): string {
  const mixed = ((slot * 2654435761) ^ (salt * 2246822519)) >>> 0;
  const high = ((slot * 374761393 + salt * 668265263) >>> 0).toString(16).padStart(8, '0');
  const low = mixed.toString(16).padStart(8, '0');
  return `0x${high}${low}`;
}

export function getScenarioInitialSlot(scenario: ScenarioId): number {
  switch (scenario) {
    case 'epoch-finality':
      return 127;
    case 'live-loop':
      return 96;
    case 'happy-full':
    case 'late-payload-empty':
    case 'da-failure-empty':
    case 'missed-block':
    case 'proposer-reorg':
      return 100;
    default: {
      const _exhaustive: never = scenario;
      return _exhaustive;
    }
  }
}

function buildAuctionCurve(
  slot: number,
  winningBuilderId: string,
  winningBidEth: number,
): readonly BidStepBlueprint[] {
  const activeBuilders = BUILDER_ROSTER.filter((builder) => !builder.isSelfBuild);
  const runnerUpA =
    activeBuilders.find((builder) => builder.id !== winningBuilderId) ?? activeBuilders[0];
  const runnerUpB =
    activeBuilders.find(
      (builder) => builder.id !== winningBuilderId && builder.id !== runnerUpA?.id,
    ) ?? activeBuilders[0];

  const aId = runnerUpA?.id ?? 'builder-mochi';
  const bId = runnerUpB?.id ?? 'builder-yuzu';
  const round = (val: number): number => Math.round(val * 1000) / 1000;

  if (winningBuilderId === 'builder-self') {
    return [
      { offsetMs: -2800, builderId: 'builder-self', valueEth: 0 },
      { offsetMs: -900, builderId: 'builder-self', valueEth: 0 },
    ];
  }

  const jitter = ((slot % 5) - 2) * 0.002;
  return [
    { offsetMs: -2850, builderId: aId, valueEth: round(Math.max(0.02, winningBidEth * 0.56 + jitter)) },
    { offsetMs: -2300, builderId: bId, valueEth: round(Math.max(0.03, winningBidEth * 0.68)) },
    { offsetMs: -1750, builderId: winningBuilderId, valueEth: round(winningBidEth * 0.79) },
    { offsetMs: -1200, builderId: aId, valueEth: round(winningBidEth * 0.88) },
    { offsetMs: -650, builderId: bId, valueEth: round(winningBidEth * 0.94) },
    { offsetMs: -180, builderId: winningBuilderId, valueEth: round(winningBidEth) },
  ];
}

export function createScenarioBlueprint(input: {
  readonly scenario: ScenarioId;
  readonly slot: number;
  readonly parentPayloadStatus: 'EMPTY' | 'FULL';
  readonly rng: () => number;
}): SlotBlueprint {
  const { scenario, slot, parentPayloadStatus, rng } = input;
  const epoch = Math.floor(slot / SLOTS_PER_EPOCH);
  const proposerIndex = 41000 + ((slot * 173 + 29) % 85000);

  if (scenario === 'live-loop') {
    const roll = rng();
    const derivedScenario: Exclude<ScenarioId, 'live-loop'> =
      slot % SLOTS_PER_EPOCH === SLOTS_PER_EPOCH - 1
        ? 'epoch-finality'
        : roll < 0.72
          ? 'happy-full'
          : roll < 0.83
            ? 'late-payload-empty'
            : roll < 0.92
              ? 'da-failure-empty'
              : 'missed-block';

    return createScenarioBlueprint({
      scenario: derivedScenario,
      slot,
      parentPayloadStatus,
      rng,
    });
  }

  switch (scenario) {
    case 'happy-full': {
      const winnerIndex = slot % 3;
      const winner = BUILDER_ROSTER[winnerIndex] ?? BUILDER_ROSTER[0];
      const winnerId = winner?.id ?? 'builder-matcha';
      const winningBidEth = Math.round((0.145 + (slot % 7) * 0.014) * 1000) / 1000;
      return {
        slot,
        epoch,
        proposerIndex,
        winningBuilderId: winnerId,
        winningBidEth,
        bidSteps: buildAuctionCurve(slot, winnerId, winningBidEth),
        blockProposed: true,
        blockArrivedMs: 620,
        parentPayloadStatus,
        parentExecutionRequestsCount: 6,
        reorg: null,
        equivocatingParentBlock: null,
        attestationParticipationPct: 94.2,
        syncCommitteeParticipationPct: 96.5,
        payloadRevealed: true,
        payloadArrivedMs: 5200,
        payloadInvalid: false,
        columnsAvailable: NUMBER_OF_COLUMNS,
        blockAccessListEntries: 184,
        ptcParticipation: 498,
        ptcPayloadPresentVotes: 486,
        ptcBlobDataAvailableVotes: 481,
        scenarioNote:
          'Timely block, all 128 blob slices (PeerDAS), and > 256 timeliness votes confirm a FULL block.',
      };
    }

    case 'late-payload-empty': {
      const winnerId = 'builder-mochi';
      const winningBidEth = 0.215;
      return {
        slot,
        epoch,
        proposerIndex,
        winningBuilderId: winnerId,
        winningBidEth,
        bidSteps: buildAuctionCurve(slot, winnerId, winningBidEth),
        blockProposed: true,
        blockArrivedMs: 580,
        parentPayloadStatus,
        parentExecutionRequestsCount: 4,
        reorg: null,
        equivocatingParentBlock: null,
        attestationParticipationPct: 91.4,
        syncCommitteeParticipationPct: 95.1,
        payloadRevealed: false,
        payloadArrivedMs: null,
        payloadInvalid: false,
        columnsAvailable: 0,
        blockAccessListEntries: 0,
        ptcParticipation: 492,
        ptcPayloadPresentVotes: 112,
        ptcBlobDataAvailableVotes: 94,
        scenarioNote:
          'The builder withheld transactions past 9s. Over 256 inspectors mark it late, moving to EMPTY while still charging the bid at epoch close.',
      };
    }

    case 'da-failure-empty': {
      const winnerId = 'builder-yuzu';
      const winningBidEth = 0.192;
      return {
        slot,
        epoch,
        proposerIndex,
        winningBuilderId: winnerId,
        winningBidEth,
        bidSteps: buildAuctionCurve(slot, winnerId, winningBidEth),
        blockProposed: true,
        blockArrivedMs: 640,
        parentPayloadStatus,
        parentExecutionRequestsCount: 5,
        reorg: null,
        equivocatingParentBlock: null,
        attestationParticipationPct: 93.0,
        syncCommitteeParticipationPct: 94.8,
        payloadRevealed: true,
        payloadArrivedMs: 5400,
        payloadInvalid: false,
        columnsAvailable: 42,
        blockAccessListEntries: 142,
        ptcParticipation: 496,
        ptcPayloadPresentVotes: 468,
        ptcBlobDataAvailableVotes: 164,
        scenarioNote:
          'Transactions arrived on time (468 > 256), but only 42 of 128 blob slices reached validators. Failed blob checks force an EMPTY block.',
      };
    }

    case 'missed-block': {
      return {
        slot,
        epoch,
        proposerIndex,
        winningBuilderId: 'builder-matcha',
        winningBidEth: 0.168,
        bidSteps: buildAuctionCurve(slot, 'builder-matcha', 0.168),
        blockProposed: false,
        blockArrivedMs: null,
        parentPayloadStatus,
        parentExecutionRequestsCount: 0,
        reorg: null,
        equivocatingParentBlock: null,
        attestationParticipationPct: 89.6,
        syncCommitteeParticipationPct: 91.2,
        payloadRevealed: false,
        payloadArrivedMs: null,
        payloadInvalid: false,
        columnsAvailable: 0,
        blockAccessListEntries: 0,
        ptcParticipation: 0,
        ptcPayloadPresentVotes: 0,
        ptcBlobDataAvailableVotes: 0,
        scenarioNote:
          'Proposer offline. Validators switch to a fallback vote confirming the previous block as FULL.',
      };
    }

    case 'proposer-reorg': {
      const winnerId = 'builder-matcha';
      const winningBidEth = 0.176;
      return {
        slot,
        epoch,
        proposerIndex,
        winningBuilderId: winnerId,
        winningBidEth,
        bidSteps: buildAuctionCurve(slot, winnerId, winningBidEth),
        blockProposed: true,
        blockArrivedMs: 720,
        parentPayloadStatus: 'FULL',
        parentExecutionRequestsCount: 5,
        reorg: {
          weakHeadSlot: slot - 1,
          weakHeadRoot: deterministicRoot(slot - 1, 91),
          weakHeadProposerIndex: 41000 + (((slot - 1) * 173 + 29) % 85000),
          weakHeadArrivedMs: 3420,
          weakHeadWeightPct: 14.0,
          parentPendingWeightPct: 178.0,
          epochsSinceFinalized: 1,
          checkpointsMatch: true,
        },
        equivocatingParentBlock: null,
        attestationParticipationPct: 92.8,
        syncCommitteeParticipationPct: 95.3,
        payloadRevealed: true,
        payloadArrivedMs: 5350,
        payloadInvalid: false,
        columnsAvailable: NUMBER_OF_COLUMNS,
        blockAccessListEntries: 162,
        ptcParticipation: 495,
        ptcPayloadPresentVotes: 479,
        ptcBlobDataAvailableVotes: 474,
        scenarioNote:
          'Early block at 720ms (under 2s) replaces the weak late block from the previous slot (3420ms, 14% support) on a strong grandparent (178%).',
      };
    }

    case 'epoch-finality': {
      const winnerId = 'builder-matcha';
      const winningBidEth = 0.204;
      return {
        slot,
        epoch,
        proposerIndex,
        winningBuilderId: winnerId,
        winningBidEth,
        bidSteps: buildAuctionCurve(slot, winnerId, winningBidEth),
        blockProposed: true,
        blockArrivedMs: 610,
        parentPayloadStatus,
        parentExecutionRequestsCount: 7,
        reorg: null,
        equivocatingParentBlock: null,
        attestationParticipationPct: 95.1,
        syncCommitteeParticipationPct: 97.2,
        payloadRevealed: true,
        payloadArrivedMs: 5120,
        payloadInvalid: false,
        columnsAvailable: NUMBER_OF_COLUMNS,
        blockAccessListEntries: 196,
        ptcParticipation: 502,
        ptcPayloadPresentVotes: 491,
        ptcBlobDataAvailableVotes: 488,
        scenarioNote:
          'Epoch boundary slot. Two consecutive justified epochs finalize, and unpaid builder bids above 60% support settle automatically.',
      };
    }

    default: {
      const _exhaustive: never = scenario;
      return _exhaustive;
    }
  }
}
