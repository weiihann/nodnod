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
      'Continuous deterministic mainnet-cadence stream cycling through ePBS slots, occasional payload or DA hiccups, missed blocks, and Casper FFG epoch boundaries.',
    learningGoal:
      'Observe how steady 12-second Gloas quarters compose into fork-choice head transitions and epoch finality.',
    highlights: [
      'Deterministic seeded slot stream across epochs',
      'Realistic mix of FULL, EMPTY, MISSED, and REORGED slots',
      'Live builder balance and Casper FFG checkpoint progression',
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
      'Builders bid before slot 0, the proposer commits timely with 40% boost, the winning builder reveals payload + 128 PeerDAS columns at 6s, and the 512-validator PTC approves (> 256).',
    learningGoal:
      'Trace the full 4-quarter ePBS lifecycle from bid gossip to (B, FULL) fork-choice head.',
    highlights: [
      'Timely BeaconBlockGloas (< 3000ms) receives 40% proposer boost',
      'Same-slot attestations lock data.index = 0 on (B, PENDING)',
      'PTC votes > 256 on both payload timeliness and PeerDAS DA',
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
      'The beacon block lands on time and earns >= 60% attestations, but the builder withholds the execution payload past the 9s PTC deadline. The chain moves to (B, EMPTY) while the builder is still charged.',
    learningGoal:
      'See why ePBS decouples consensus liveness from builder execution delivery and still enforces unconditional payment above 60% quorum.',
    highlights: [
      'PTC untimely votes exceed 256, forcing shouldBuildOnFull = false',
      'Next proposer extends (B, EMPTY) instead of stalling the chain',
      'Unpaid builder bid is still charged at epoch boundary (>= 60% weight)',
    ],
    references: [
      LIGHTHOUSE_REFS.ptcTimeliness,
      LIGHTHOUSE_REFS.shouldBuildOnFull,
      LIGHTHOUSE_REFS.processBuilderPendingPayments,
    ],
  },
  {
    id: 'da-failure-empty',
    name: 'PeerDAS Failure (EMPTY)',
    shortName: 'DA Failure',
    outcomeBadge: 'EMPTY',
    summary:
      'The execution payload envelope arrives on time, yet fewer than half of the 128 PeerDAS blob columns propagate. PTC approves timeliness (> 256) but rejects data availability, routing fork choice to (B, EMPTY).',
    learningGoal:
      'Understand that both payload timeliness AND PeerDAS blob availability (> 256 PTC votes each) are independently required for (B, FULL).',
    highlights: [
      'Payload present votes pass (> 256) while blob DA votes fail',
      'Only 42 / 128 PeerDAS columns reach validators by 9000ms',
      'payloadDataAvailability(false) forces shouldBuildOnFull = false',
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
    name: 'Missed Block (data.index = 1)',
    shortName: 'Missed Slot',
    outcomeBadge: 'MISSED',
    summary:
      'The slot proposer is offline and emits no BeaconBlockGloas. At 3s, attesters cast non-same-slot votes targeting the ancestor block with overloaded data.index = 1 for (ancestor, FULL).',
    learningGoal:
      'Learn how Gloas overloads attestation data.index = 1/0 on non-same-slot votes to weigh (ancestor, FULL) vs (ancestor, EMPTY) directly.',
    highlights: [
      'Same-slot votes require data.index = 0 on (B, PENDING)',
      'Missed-slot votes set data.index = 1 to support (ancestor, FULL)',
      'No payload envelope or PTC vote occurs for the empty slot',
    ],
    references: [
      LIGHTHOUSE_REFS.attestationDataIndex,
      LIGHTHOUSE_REFS.protoNodeV29,
      LIGHTHOUSE_REFS.payloadStatus,
    ],
  },
  {
    id: 'proposer-reorg',
    name: 'Proposer Reorg (< 2000ms)',
    shortName: 'Proposer Reorg',
    outcomeBadge: 'REORGED',
    summary:
      'Slot s-1 arrived late (>= 3000ms) with weak attestation support (< 20%) on top of a strong ancestor (> 160%). Slot s proposes early (< 2000ms), orphaning the late block.',
    learningGoal:
      'Inspect all 7 Lighthouse proposer reorg preconditions including the 2000ms cutoff, 20% head ceiling, and 160% parent weight floor.',
    highlights: [
      'Late previous head (3420ms, 14% weight) fails timely threshold',
      'Current proposer publishes at 720ms (< 2000ms reorg cutoff)',
      'Weak late branch is orphaned in the virtual fork-choice tree',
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
      'Slot 31 closes the epoch: Casper FFG checks 2/3 supermajority across two consecutive epochs to finalize, and process_builder_pending_payments settles unpaid bids with >= 60% weight.',
    learningGoal:
      'Connect per-slot ePBS auctions to epoch-level builder accounting and Casper FFG checkpoint finalization.',
    highlights: [
      'Casper FFG shifts justificationBits and finalizes after 2 consecutive epochs',
      'Deferred parent payload settles on delivery; withheld EMPTY slots charge at >= 60%',
      'Builder balances update deterministically across the epoch boundary',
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
        : roll < 0.68
          ? 'happy-full'
          : roll < 0.79
            ? 'late-payload-empty'
            : roll < 0.88
              ? 'da-failure-empty'
              : roll < 0.95
                ? 'missed-block'
                : 'proposer-reorg';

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
          'Timely block, full 128 PeerDAS columns, and > 256 PTC votes confirm (B, FULL).',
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
          'Builder withheld payload past 9s; PTC votes untimely (> 256), forcing (B, EMPTY) while charging the bid at epoch boundary.',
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
          'Payload arrived timely (468 > 256), but only 42 / 128 PeerDAS columns propagated; PTC DA rejection forces (B, EMPTY).',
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
          'Proposer offline: attesters cast non-same-slot votes targeting the ancestor with data.index = 1 for (ancestor, FULL).',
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
          'Early proposal (720ms < 2000ms) reorgs weak late head from slot s-1 (3420ms, 14% weight < 20%) onto strong ancestor (178% > 160%).',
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
          'Epoch boundary slot: Casper FFG finalizes 2 consecutive justified epochs and settles unpaid builder pending payments above 60% weight.',
      };
    }

    default: {
      const _exhaustive: never = scenario;
      return _exhaustive;
    }
  }
}
