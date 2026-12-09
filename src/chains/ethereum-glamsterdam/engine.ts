import type {
  InspectableEntity,
  ScenarioDefinition,
  ScenarioId,
  SlotPhaseDefinition,
} from '../../core/types.ts';
import {
  ATTESTATION_DUE_MS,
  BUILDER_INDEX_SELF_BUILD,
  BUILDER_ROSTER,
  GLAMSTERDAM_PHASES,
  LIGHTHOUSE_REFS,
  NUMBER_OF_COLUMNS,
  PAYLOAD_DUE_MS,
  PAYLOAD_TIMELY_THRESHOLD,
  PER_SLOT_COMMITTEE_BALANCE_ETH,
  PTC_DUE_MS,
  PTC_SIZE,
  SLOTS_PER_EPOCH,
  SLOT_DURATION_MS,
  SYNC_COMMITTEE_SIZE,
  TOTAL_ACTIVE_BALANCE_ETH,
  type BuilderColorKey,
  type GlamsterdamQuarterId,
} from './constants.ts';
import {
  PAYLOAD_STATUS_CODE,
  advanceCasperFfg,
  evaluateProposerReorg,
  getPayloadStatusTiebreaker,
  getVirtualNodeWeight,
  hasBuilderPaymentQuorum,
  payloadDataAvailability,
  payloadTimeliness,
  resolveAttestationDataIndex,
  settleEpochBuilderPayments,
  shouldApplyProposerBoost,
  shouldBuildOnFull,
  shouldExtendPayload,
  type BuilderPendingPayment,
  type CasperFfgState,
  type ForkChoiceNodeState,
  type JustificationBits,
  type PayloadStatus,
  type ProposerBoostContext,
  type ProposerReorgResult,
  type SettledBuilderPayment,
} from './forkChoice.ts';
import {
  GLAMSTERDAM_SCENARIOS,
  createScenarioBlueprint,
  deterministicRoot,
  getScenarioInitialSlot,
  type BidStepBlueprint,
  type SlotBlueprint,
} from './scenarios.ts';

export type SlotOutcomeBadge = 'PENDING' | 'FULL' | 'EMPTY' | 'MISSED' | 'REORGED';

export interface HistoricalSlotRecord {
  readonly slot: number;
  readonly epoch: number;
  readonly root: string | null;
  readonly parentRoot: string | null;
  readonly outcome: Exclude<SlotOutcomeBadge, 'PENDING'>;
  readonly builderId: string | null;
  readonly builderName: string | null;
  readonly bidValueEth: number;
  readonly proposerIndex: number;
  readonly arrivedMs: number | null;
  readonly attestationWeightPct: number;
  readonly payloadReceived: boolean;
  readonly payloadInvalid: boolean;
  readonly ptcParticipation: number;
  readonly ptcPayloadPresentVotes: number;
  readonly ptcBlobDataAvailableVotes: number;
  readonly isOrphaned: boolean;
}

export interface EpochLedgerEntry {
  readonly epoch: number;
  readonly startSlot: number;
  readonly endSlot: number;
  readonly justificationState: 'UNJUSTIFIED' | 'JUSTIFIED' | 'FINALIZED';
  readonly targetWeightPct: number;
  readonly justificationBits: JustificationBits;
  readonly settledPayments: readonly SettledBuilderPayment[];
  readonly settledTotalEth: number;
  readonly chargedEmptySlotsCount: number;
}

export interface GlamsterdamState {
  readonly scenario: ScenarioId;
  readonly seed: number;
  readonly rngState: number;
  readonly slot: number;
  readonly epoch: number;
  readonly slotTimeMs: number;
  readonly currentBlueprint: SlotBlueprint;
  readonly slotHistory: readonly HistoricalSlotRecord[];
  readonly builderBalancesEth: Readonly<Record<string, number>>;
  readonly currentEpochPendingPayments: readonly BuilderPendingPayment[];
  readonly ffg: CasperFfgState;
  readonly epochHistory: readonly EpochLedgerEntry[];
  readonly lastEpochTransitionEvent: EpochTransitionEvent | null;
}

export interface BuilderSnapshot {
  readonly id: string;
  readonly builderIndex: number | typeof BUILDER_INDEX_SELF_BUILD;
  readonly name: string;
  readonly label: string;
  readonly colorKey: BuilderColorKey;
  readonly balanceEth: number;
  readonly pendingPaymentEth: number;
  readonly activeBidValueEth: number | null;
  readonly isWinner: boolean;
  readonly isSelfBuild: boolean;
}

export interface SignedBidSnapshot {
  readonly slot: number;
  readonly parentBlockRoot: string;
  readonly parentBlockHash: string;
  readonly blockHash: string;
  readonly builderId: string;
  readonly builderIndex: number | typeof BUILDER_INDEX_SELF_BUILD;
  readonly builderName: string;
  readonly valueEth: number;
  readonly gasLimit: number;
  readonly blobKzgCommitmentsCount: number;
}

export interface BeaconBlockSnapshot {
  readonly proposedInSlot: boolean;
  readonly visible: boolean;
  readonly root: string | null;
  readonly parentRoot: string;
  readonly slot: number;
  readonly epoch: number;
  readonly slotNumber: number;
  readonly proposerIndex: number;
  readonly arrivedMs: number | null;
  readonly proposerBoostApplied: boolean;
  readonly proposerBoostPct: number;
  readonly proposerBoostSuppressedReason: 'LATE_BLOCK' | 'EQUIVOCATING_PARENT' | null;
  readonly parentPayloadStatus: 'EMPTY' | 'FULL';
  readonly parentExecutionRequestsCount: number;
  readonly reorgEvaluation: ProposerReorgResult | null;
  readonly isReorgBlock: boolean;
}

export interface AttestationSnapshot {
  readonly active: boolean;
  readonly progress: number;
  readonly targetSlot: number;
  readonly targetRoot: string;
  readonly targetStatus: PayloadStatus;
  readonly dataIndex: 0 | 1;
  readonly isSameSlot: boolean;
  readonly participationPct: number;
  readonly weightEth: number;
  readonly builderPaymentQuorumReached: boolean;
  readonly syncCommitteeParticipationPct: number;
  readonly syncCommitteeVotes: number;
}

export interface PayloadEnvelopeSnapshot {
  readonly revealedInSlot: boolean;
  readonly arrived: boolean;
  readonly deliveryProgress: number;
  readonly arrivedMs: number | null;
  readonly beaconBlockRoot: string | null;
  readonly blockHash: string | null;
  readonly builderId: string;
  readonly builderIndex: number | typeof BUILDER_INDEX_SELF_BUILD;
  readonly slotNumber: number;
  readonly columnsAvailable: number;
  readonly totalColumns: number;
  readonly blockAccessListEntries: number;
  readonly beaconStateMutatedByEnvelope: false;
}

export interface PtcSnapshot {
  readonly active: boolean;
  readonly progress: number;
  readonly size: number;
  readonly threshold: number;
  readonly participation: number;
  readonly payloadPresentVotes: number;
  readonly blobDataAvailableVotes: number;
  readonly payloadTimely: boolean;
  readonly payloadUntimely: boolean;
  readonly daTimely: boolean;
  readonly daUntimely: boolean;
  readonly shouldBuildOnFull: boolean;
  readonly shouldExtendPayload: boolean;
  readonly tiebreakerFull: 0 | 2;
  readonly tiebreakerEmpty: 1;
  readonly verdict: 'PENDING' | 'FULL' | 'EMPTY' | 'SKIPPED';
}

export interface ForkChoiceVirtualNode {
  readonly nodeId: string;
  readonly root: string;
  readonly parentNodeId: string | null;
  readonly slot: number;
  readonly status: PayloadStatus;
  readonly statusCode: 0 | 1 | 2;
  readonly weightPct: number;
  readonly effectiveWeightPct: number;
  readonly tiebreakerScore: 0 | 1 | 2;
  readonly isHead: boolean;
  readonly isOrphaned: boolean;
  readonly isCurrentSlot: boolean;
}

export interface ChainRibbonEntry {
  readonly slot: number;
  readonly epoch: number;
  readonly root: string | null;
  readonly badge: SlotOutcomeBadge;
  readonly builderName: string | null;
  readonly bidValueEth: number;
  readonly isCurrent: boolean;
}

export type ConsensusEventTone = 'neutral' | 'positive' | 'warning' | 'danger';

export interface BidAcceptedEvent {
  readonly id: string;
  readonly kind: 'BID_ACCEPTED';
  readonly slot: number;
  readonly triggerMs: number;
  readonly title: string;
  readonly detail: string;
  readonly tone: ConsensusEventTone;
  readonly builderId: string;
  readonly valueEth: number;
}

export interface BlockProposedEvent {
  readonly id: string;
  readonly kind: 'BLOCK_PROPOSED';
  readonly slot: number;
  readonly triggerMs: number;
  readonly title: string;
  readonly detail: string;
  readonly tone: ConsensusEventTone;
  readonly root: string;
  readonly proposerBoostApplied: boolean;
  readonly isReorg: boolean;
}

export interface ProposerReorgEvent {
  readonly id: string;
  readonly kind: 'PROPOSER_REORG_TRIGGERED';
  readonly slot: number;
  readonly triggerMs: number;
  readonly title: string;
  readonly detail: string;
  readonly tone: ConsensusEventTone;
  readonly orphanedSlot: number;
  readonly orphanedRoot: string;
}

export interface AttestationQuorumEvent {
  readonly id: string;
  readonly kind: 'ATTESTATION_QUORUM';
  readonly slot: number;
  readonly triggerMs: number;
  readonly title: string;
  readonly detail: string;
  readonly tone: ConsensusEventTone;
  readonly dataIndex: 0 | 1;
  readonly targetStatus: PayloadStatus;
  readonly builderPaymentQuorumReached: boolean;
}

export interface PayloadRevealedEvent {
  readonly id: string;
  readonly kind: 'PAYLOAD_REVEALED';
  readonly slot: number;
  readonly triggerMs: number;
  readonly title: string;
  readonly detail: string;
  readonly tone: ConsensusEventTone;
  readonly columnsAvailable: number;
  readonly fullDa: boolean;
}

export interface PtcVerdictEvent {
  readonly id: string;
  readonly kind: 'PTC_VERDICT';
  readonly slot: number;
  readonly triggerMs: number;
  readonly title: string;
  readonly detail: string;
  readonly tone: ConsensusEventTone;
  readonly verdict: 'FULL' | 'EMPTY';
  readonly payloadTimely: boolean;
  readonly daTimely: boolean;
}

export interface SlotMissedEvent {
  readonly id: string;
  readonly kind: 'SLOT_MISSED';
  readonly slot: number;
  readonly triggerMs: number;
  readonly title: string;
  readonly detail: string;
  readonly tone: ConsensusEventTone;
  readonly ancestorSlot: number;
  readonly dataIndex: 0 | 1;
}

export interface EpochTransitionEvent {
  readonly id: string;
  readonly kind: 'EPOCH_TRANSITION';
  readonly slot: number;
  readonly triggerMs: number;
  readonly title: string;
  readonly detail: string;
  readonly tone: ConsensusEventTone;
  readonly closedEpoch: number;
  readonly finalizedEpoch: number;
  readonly settledPaymentsCount: number;
  readonly chargedEmptySlotsCount: number;
}

export type ConsensusEvent =
  | BidAcceptedEvent
  | BlockProposedEvent
  | ProposerReorgEvent
  | AttestationQuorumEvent
  | PayloadRevealedEvent
  | PtcVerdictEvent
  | SlotMissedEvent
  | EpochTransitionEvent;

export interface GlamsterdamSnapshot {
  readonly scenario: ScenarioId;
  readonly scenarioDefinition: ScenarioDefinition;
  readonly scenarioNote: string;
  readonly slot: number;
  readonly epoch: number;
  readonly slotInEpoch: number;
  readonly slotTimeMs: number;
  readonly slotDurationMs: number;
  readonly quarter: GlamsterdamQuarterId;
  readonly activePhase: SlotPhaseDefinition<GlamsterdamQuarterId>;
  readonly bidCurve: readonly BidStepBlueprint[];
  readonly winningBid: SignedBidSnapshot;
  readonly builders: readonly BuilderSnapshot[];
  readonly pendingPayments: readonly BuilderPendingPayment[];
  readonly block: BeaconBlockSnapshot;
  readonly attestation: AttestationSnapshot;
  readonly payload: PayloadEnvelopeSnapshot;
  readonly ptc: PtcSnapshot;
  readonly forkTree: readonly ForkChoiceVirtualNode[];
  readonly headNodeId: string;
  readonly chainRibbon: readonly ChainRibbonEntry[];
  readonly ffg: CasperFfgState;
  readonly epochs: readonly EpochLedgerEntry[];
  readonly recentEvents: readonly ConsensusEvent[];
}

export type EntityQuery =
  | { readonly kind: 'builder'; readonly builderId: string }
  | { readonly kind: 'proposer' }
  | { readonly kind: 'block' }
  | { readonly kind: 'fork-node'; readonly nodeId: string }
  | { readonly kind: 'ptc' }
  | { readonly kind: 'attesters' }
  | { readonly kind: 'epoch'; readonly epoch: number };

function nextRng(rngState: number): { readonly nextState: number; readonly value: number } {
  const nextState = (rngState + 0x6d2b79f5) >>> 0;
  let t = Math.imul(nextState ^ (nextState >>> 15), 1 | nextState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return {
    nextState,
    value: ((t ^ (t >>> 14)) >>> 0) / 4294967296,
  };
}

function clampSlotTime(ms: number): number {
  if (!Number.isFinite(ms)) {
    return 0;
  }
  return Math.max(0, Math.min(SLOT_DURATION_MS, ms));
}

function roundEth(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function getActiveQuarter(slotTimeMs: number): GlamsterdamQuarterId {
  if (slotTimeMs < ATTESTATION_DUE_MS) {
    return 'Q1_PROPOSAL';
  }
  if (slotTimeMs < PAYLOAD_DUE_MS) {
    return 'Q2_ATTESTATION';
  }
  if (slotTimeMs < PTC_DUE_MS) {
    return 'Q3_PAYLOAD_REVEAL';
  }
  return 'Q4_PTC_VERDICT';
}

function findPhaseDefinition(
  quarter: GlamsterdamQuarterId,
): SlotPhaseDefinition<GlamsterdamQuarterId> {
  const found = GLAMSTERDAM_PHASES.find((phase) => phase.id === quarter);
  return found ?? GLAMSTERDAM_PHASES[0]!;
}

function findScenarioDefinition(scenario: ScenarioId): ScenarioDefinition {
  const found = GLAMSTERDAM_SCENARIOS.find((item) => item.id === scenario);
  return found ?? GLAMSTERDAM_SCENARIOS[0]!;
}

function buildInitialHistory(
  scenario: ScenarioId,
  initialSlot: number,
): readonly HistoricalSlotRecord[] {
  const history: HistoricalSlotRecord[] = [];

  for (let offset = 4; offset >= 1; offset -= 1) {
    const slot = initialSlot - offset;
    const epoch = Math.floor(slot / SLOTS_PER_EPOCH);
    const parentRoot = deterministicRoot(slot - 1, 17);
    const root = deterministicRoot(slot, 17);
    const builder = BUILDER_ROSTER[slot % 3] ?? BUILDER_ROSTER[0]!;

    if (scenario === 'proposer-reorg' && offset === 1) {
      history.push({
        slot,
        epoch,
        root: deterministicRoot(slot, 91),
        parentRoot: deterministicRoot(slot - 1, 17),
        outcome: 'FULL',
        builderId: builder.id,
        builderName: builder.name,
        bidValueEth: 0.142,
        proposerIndex: 41000 + ((slot * 173 + 29) % 85000),
        arrivedMs: 3420,
        attestationWeightPct: 14.0,
        payloadReceived: true,
        payloadInvalid: false,
        ptcParticipation: 460,
        ptcPayloadPresentVotes: 310,
        ptcBlobDataAvailableVotes: 305,
        isOrphaned: false,
      });
      continue;
    }

    if (scenario === 'epoch-finality' && offset === 2) {
      history.push({
        slot,
        epoch,
        root,
        parentRoot,
        outcome: 'EMPTY',
        builderId: 'builder-mochi',
        builderName: 'Mochi',
        bidValueEth: 0.215,
        proposerIndex: 41000 + ((slot * 173 + 29) % 85000),
        arrivedMs: 610,
        attestationWeightPct: 91.4,
        payloadReceived: false,
        payloadInvalid: false,
        ptcParticipation: 492,
        ptcPayloadPresentVotes: 112,
        ptcBlobDataAvailableVotes: 94,
        isOrphaned: false,
      });
      continue;
    }

    history.push({
      slot,
      epoch,
      root,
      parentRoot,
      outcome: 'FULL',
      builderId: builder.id,
      builderName: builder.name,
      bidValueEth: roundEth(0.14 + (slot % 5) * 0.015),
      proposerIndex: 41000 + ((slot * 173 + 29) % 85000),
      arrivedMs: 615,
      attestationWeightPct: 93.8,
      payloadReceived: true,
      payloadInvalid: false,
      ptcParticipation: 496,
      ptcPayloadPresentVotes: 482,
      ptcBlobDataAvailableVotes: 478,
      isOrphaned: false,
    });
  }

  return history;
}

function buildInitialEpochHistory(currentEpoch: number): {
  readonly ffg: CasperFfgState;
  readonly epochs: readonly EpochLedgerEntry[];
} {
  const ffg: CasperFfgState = {
    epoch: currentEpoch,
    justificationBits: [false, true, true, false],
    previousJustifiedEpoch: Math.max(0, currentEpoch - 2),
    currentJustifiedEpoch: Math.max(0, currentEpoch - 1),
    finalizedEpoch: Math.max(0, currentEpoch - 2),
  };

  const epochs: EpochLedgerEntry[] = [];
  for (let offset = 3; offset >= 0; offset -= 1) {
    const epoch = currentEpoch - offset;
    if (epoch < 0) {
      continue;
    }
    const justificationState: 'UNJUSTIFIED' | 'JUSTIFIED' | 'FINALIZED' =
      epoch <= ffg.finalizedEpoch
        ? 'FINALIZED'
        : epoch <= ffg.currentJustifiedEpoch
          ? 'JUSTIFIED'
          : 'UNJUSTIFIED';

    epochs.push({
      epoch,
      startSlot: epoch * SLOTS_PER_EPOCH,
      endSlot: epoch * SLOTS_PER_EPOCH + SLOTS_PER_EPOCH - 1,
      justificationState,
      targetWeightPct: epoch === currentEpoch ? 88.4 : 93.2,
      justificationBits: ffg.justificationBits,
      settledPayments: [],
      settledTotalEth: epoch < currentEpoch ? roundEth(3.85 + (epoch % 3) * 0.42) : 0,
      chargedEmptySlotsCount: epoch === currentEpoch - 1 ? 1 : 0,
    });
  }

  return { ffg, epochs };
}

function buildInitialPendingPayments(
  scenario: ScenarioId,
  initialSlot: number,
): readonly BuilderPendingPayment[] {
  if (scenario === 'epoch-finality') {
    return [
      {
        slot: initialSlot - 3,
        builderId: 'builder-yuzu',
        builderName: 'Yuzu',
        amountEth: 0.162,
        attestationWeightEth: PER_SLOT_COMMITTEE_BALANCE_ETH * 0.54,
        payloadDelivered: false,
        alreadySettledOnDelivery: false,
      },
      {
        slot: initialSlot - 2,
        builderId: 'builder-mochi',
        builderName: 'Mochi',
        amountEth: 0.215,
        attestationWeightEth: PER_SLOT_COMMITTEE_BALANCE_ETH * 0.914,
        payloadDelivered: false,
        alreadySettledOnDelivery: false,
      },
      {
        slot: initialSlot - 1,
        builderId: 'builder-matcha',
        builderName: 'Matcha',
        amountEth: 0.188,
        attestationWeightEth: PER_SLOT_COMMITTEE_BALANCE_ETH * 0.946,
        payloadDelivered: true,
        alreadySettledOnDelivery: true,
      },
    ];
  }

  return [
    {
      slot: initialSlot - 1,
      builderId: 'builder-matcha',
      builderName: 'Matcha',
      amountEth: 0.165,
      attestationWeightEth: PER_SLOT_COMMITTEE_BALANCE_ETH * 0.938,
      payloadDelivered: true,
      alreadySettledOnDelivery: true,
    },
  ];
}

function buildInitialBalances(): Readonly<Record<string, number>> {
  const balances: Record<string, number> = {};
  for (const builder of BUILDER_ROSTER) {
    balances[builder.id] = builder.initialBalanceEth;
  }
  return balances;
}

export function createSimulationState(
  scenario: ScenarioId,
  seed = 202607732,
): GlamsterdamState {
  const initialSlot = getScenarioInitialSlot(scenario);
  const epoch = Math.floor(initialSlot / SLOTS_PER_EPOCH);
  const slotHistory = buildInitialHistory(scenario, initialSlot);
  const lastRecord = slotHistory[slotHistory.length - 1];
  const parentPayloadStatus: 'EMPTY' | 'FULL' =
    lastRecord?.outcome === 'EMPTY' ? 'EMPTY' : 'FULL';

  let rngCursor = seed >>> 0;
  const rng = (): number => {
    const step = nextRng(rngCursor);
    rngCursor = step.nextState;
    return step.value;
  };

  const currentBlueprint = createScenarioBlueprint({
    scenario,
    slot: initialSlot,
    parentPayloadStatus,
    rng,
  });

  const { ffg, epochs } = buildInitialEpochHistory(epoch);

  return {
    scenario,
    seed,
    rngState: rngCursor,
    slot: initialSlot,
    epoch,
    slotTimeMs: 0,
    currentBlueprint,
    slotHistory,
    builderBalancesEth: buildInitialBalances(),
    currentEpochPendingPayments: buildInitialPendingPayments(scenario, initialSlot),
    ffg,
    epochHistory: epochs,
    lastEpochTransitionEvent: null,
  };
}

function findLatestCanonicalRecord(
  history: readonly HistoricalSlotRecord[],
): HistoricalSlotRecord | null {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const entry = history[index];
    if (entry !== undefined && entry.root !== null && !entry.isOrphaned) {
      return entry;
    }
  }
  return null;
}

function findCanonicalAncestorBefore(
  history: readonly HistoricalSlotRecord[],
  beforeSlot: number,
): HistoricalSlotRecord | null {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const entry = history[index];
    if (
      entry !== undefined &&
      entry.slot < beforeSlot &&
      entry.root !== null &&
      !entry.isOrphaned
    ) {
      return entry;
    }
  }
  return null;
}

function computeSlotEvents(
  state: GlamsterdamState,
  blockRoot: string | null,
  reorgEvaluation: ProposerReorgResult | null,
  proposerBoostApplied: boolean,
  attestation: AttestationSnapshot,
  ptc: PtcSnapshot,
): readonly ConsensusEvent[] {
  const bp = state.currentBlueprint;
  const events: ConsensusEvent[] = [];

  if (state.lastEpochTransitionEvent !== null) {
    events.push(state.lastEpochTransitionEvent);
  }

  const winningBuilder =
    BUILDER_ROSTER.find((builder) => builder.id === bp.winningBuilderId) ?? BUILDER_ROSTER[0]!;

  events.push({
    id: `slot-${bp.slot}-bid`,
    kind: 'BID_ACCEPTED',
    slot: bp.slot,
    triggerMs: 0,
    title: `${winningBuilder.name} wins block auction`,
    detail: `Winning bid ${bp.winningBidEth.toFixed(3)} ETH sealed for slot ${bp.slot}.`,
    tone: 'neutral',
    builderId: winningBuilder.id,
    valueEth: bp.winningBidEth,
  });

  if (bp.blockProposed && bp.blockArrivedMs !== null && blockRoot !== null) {
    const isReorg = reorgEvaluation?.shouldReorg === true;
    events.push({
      id: `slot-${bp.slot}-block`,
      kind: 'BLOCK_PROPOSED',
      slot: bp.slot,
      triggerMs: bp.blockArrivedMs,
      title: isReorg ? 'Early Reorg Block Proposed' : 'Beacon Block Proposed',
      detail: proposerBoostApplied
        ? `Arrived at ${bp.blockArrivedMs}ms (under 3s) with +40% proposer boost.`
        : `Arrived at ${bp.blockArrivedMs}ms without proposer boost.`,
      tone: isReorg ? 'warning' : 'positive',
      root: blockRoot,
      proposerBoostApplied,
      isReorg,
    });

    if (isReorg && bp.reorg !== null) {
      events.push({
        id: `slot-${bp.slot}-reorg`,
        kind: 'PROPOSER_REORG_TRIGGERED',
        slot: bp.slot,
        triggerMs: bp.blockArrivedMs,
        title: `Slot ${bp.reorg.weakHeadSlot} Replaced`,
        detail: `Weak late block (${bp.reorg.weakHeadWeightPct}%, under 20%) replaced before the 2s cutoff.`,
        tone: 'warning',
        orphanedSlot: bp.reorg.weakHeadSlot,
        orphanedRoot: bp.reorg.weakHeadRoot,
      });
    }

    events.push({
      id: `slot-${bp.slot}-attest`,
      kind: 'ATTESTATION_QUORUM',
      slot: bp.slot,
      triggerMs: ATTESTATION_DUE_MS,
      title: attestation.isSameSlot
        ? 'Validators Vote on Header'
        : `Fallback Vote: ${attestation.targetStatus}`,
      detail: `${bp.attestationParticipationPct.toFixed(1)}% voted on this header. Builder payment lock ${attestation.builderPaymentQuorumReached ? 'reached (60%+)' : 'not yet reached'}.`,
      tone: attestation.builderPaymentQuorumReached ? 'positive' : 'warning',
      dataIndex: attestation.dataIndex,
      targetStatus: attestation.targetStatus,
      builderPaymentQuorumReached: attestation.builderPaymentQuorumReached,
    });

    if (bp.payloadRevealed && bp.payloadArrivedMs !== null) {
      const fullDa = bp.columnsAvailable >= NUMBER_OF_COLUMNS;
      events.push({
        id: `slot-${bp.slot}-payload`,
        kind: 'PAYLOAD_REVEALED',
        slot: bp.slot,
        triggerMs: bp.payloadArrivedMs,
        title: fullDa ? 'Transactions & Blobs Revealed' : 'Transactions Revealed (Missing Blobs)',
        detail: `${bp.columnsAvailable} of ${NUMBER_OF_COLUMNS} blob slices delivered at ${bp.payloadArrivedMs}ms (state update deferred).`,
        tone: fullDa ? 'positive' : 'warning',
        columnsAvailable: bp.columnsAvailable,
        fullDa,
      });
    }

    const finalVerdict: 'FULL' | 'EMPTY' = ptc.verdict === 'FULL' ? 'FULL' : 'EMPTY';
    events.push({
      id: `slot-${bp.slot}-ptc`,
      kind: 'PTC_VERDICT',
      slot: bp.slot,
      triggerMs: PTC_DUE_MS,
      title: finalVerdict === 'FULL' ? 'Timeliness Check: FULL Block' : 'Timeliness Check: EMPTY Block',
      detail: `Transactions ${bp.ptcPayloadPresentVotes}/${bp.ptcParticipation}, blobs ${bp.ptcBlobDataAvailableVotes}/${bp.ptcParticipation} (need > ${PAYLOAD_TIMELY_THRESHOLD}).`,
      tone: finalVerdict === 'FULL' ? 'positive' : 'danger',
      verdict: finalVerdict,
      payloadTimely: ptc.payloadTimely,
      daTimely: ptc.daTimely,
    });
  } else {
    events.push({
      id: `slot-${bp.slot}-missed`,
      kind: 'SLOT_MISSED',
      slot: bp.slot,
      triggerMs: ATTESTATION_DUE_MS,
      title: `Slot ${bp.slot} Missed`,
      detail: `Validators switch to a fallback vote confirming slot ${attestation.targetSlot} as ${attestation.targetStatus}.`,
      tone: 'warning',
      ancestorSlot: attestation.targetSlot,
      dataIndex: attestation.dataIndex,
    });
  }

  return events;
}

export function computeSnapshot(
  state: GlamsterdamState,
  overrideSlotTimeMs?: number,
): GlamsterdamSnapshot {
  const slotTimeMs = clampSlotTime(overrideSlotTimeMs ?? state.slotTimeMs);
  const bp = state.currentBlueprint;
  const quarter = getActiveQuarter(slotTimeMs);
  const activePhase = findPhaseDefinition(quarter);
  const scenarioDefinition = findScenarioDefinition(state.scenario);

  const canonicalAncestor = findLatestCanonicalRecord(state.slotHistory);
  const reorgParentRecord =
    bp.reorg !== null
      ? findCanonicalAncestorBefore(state.slotHistory, bp.reorg.weakHeadSlot) ?? canonicalAncestor
      : canonicalAncestor;

  const reorgEvaluation: ProposerReorgResult | null = (() => {
    if (bp.blockArrivedMs === null) {
      return null;
    }
    if (state.scenario === 'live-loop') {
      if (canonicalAncestor === null || canonicalAncestor.arrivedMs === null) {
        return null;
      }
      const grandparent = findCanonicalAncestorBefore(
        state.slotHistory,
        canonicalAncestor.slot,
      );
      const evaluation = evaluateProposerReorg({
        currentSlot: bp.slot,
        proposalMs: bp.blockArrivedMs,
        headSlot: canonicalAncestor.slot,
        headArrivedMs: canonicalAncestor.arrivedMs,
        headWeightPct: canonicalAncestor.attestationWeightPct,
        parentPendingWeightPct: (grandparent?.attestationWeightPct ?? 0) * 2,
        epochsSinceFinalized: Math.max(0, state.epoch - state.ffg.finalizedEpoch),
        checkpointsMatch: true,
      });
      return evaluation.shouldReorg ? evaluation : null;
    }
    if (bp.reorg === null) {
      return null;
    }
    return evaluateProposerReorg({
      currentSlot: bp.slot,
      proposalMs: bp.blockArrivedMs,
      headSlot: bp.reorg.weakHeadSlot,
      headArrivedMs: bp.reorg.weakHeadArrivedMs,
      headWeightPct: bp.reorg.weakHeadWeightPct,
      parentPendingWeightPct: bp.reorg.parentPendingWeightPct,
      epochsSinceFinalized: bp.reorg.epochsSinceFinalized,
      checkpointsMatch: bp.reorg.checkpointsMatch,
    });
  })();

  const isReorgBlock = reorgEvaluation?.shouldReorg === true;
  const effectiveParentRecord = isReorgBlock ? reorgParentRecord : canonicalAncestor;
  const parentRoot =
    effectiveParentRecord?.root ?? deterministicRoot(bp.slot - 1, 17);
  const parentSlot = effectiveParentRecord?.slot ?? bp.slot - 1;
  const parentProposerIndex = effectiveParentRecord?.proposerIndex ?? 41000;

  const blockRoot = bp.blockProposed ? deterministicRoot(bp.slot, isReorgBlock ? 33 : 17) : null;
  const blockVisible =
    bp.blockProposed && bp.blockArrivedMs !== null && slotTimeMs >= bp.blockArrivedMs;

  const boostEval =
    bp.blockProposed && bp.blockArrivedMs !== null
      ? shouldApplyProposerBoost({
          blockSlot: bp.slot,
          blockArrivedMs: bp.blockArrivedMs,
          parentSlot,
          parentProposerIndex,
          isHeadWeak: (effectiveParentRecord?.attestationWeightPct ?? 90) < 20,
          equivocatingParentBlock: bp.equivocatingParentBlock,
        })
      : { applied: false, boostPct: 0, suppressedReason: null };

  const winningBuilder =
    BUILDER_ROSTER.find((builder) => builder.id === bp.winningBuilderId) ?? BUILDER_ROSTER[0]!;

  const winningBid: SignedBidSnapshot = {
    slot: bp.slot,
    parentBlockRoot: parentRoot,
    parentBlockHash: deterministicRoot(parentSlot, 73),
    blockHash: deterministicRoot(bp.slot, 73),
    builderId: winningBuilder.id,
    builderIndex: winningBuilder.builderIndex,
    builderName: winningBuilder.name,
    valueEth: bp.winningBidEth,
    gasLimit: 36_000_000,
    blobKzgCommitmentsCount: bp.payloadRevealed ? 6 : 0,
  };

  const block: BeaconBlockSnapshot = {
    proposedInSlot: bp.blockProposed,
    visible: blockVisible,
    root: blockRoot,
    parentRoot,
    slot: bp.slot,
    epoch: bp.epoch,
    slotNumber: bp.slot,
    proposerIndex: bp.proposerIndex,
    arrivedMs: bp.blockArrivedMs,
    proposerBoostApplied: blockVisible && boostEval.applied,
    proposerBoostPct: blockVisible ? boostEval.boostPct : 0,
    proposerBoostSuppressedReason: boostEval.suppressedReason,
    parentPayloadStatus: bp.parentPayloadStatus,
    parentExecutionRequestsCount: bp.parentExecutionRequestsCount,
    reorgEvaluation,
    isReorgBlock,
  };

  const attestationActive = slotTimeMs >= ATTESTATION_DUE_MS;
  const attestationProgress = attestationActive
    ? Math.min(1, (slotTimeMs - ATTESTATION_DUE_MS) / 1000)
    : 0;
  const attestationTargetSlot = bp.blockProposed ? bp.slot : parentSlot;
  const attestationTargetRoot = bp.blockProposed && blockRoot !== null ? blockRoot : parentRoot;
  const ancestorStatus: 'EMPTY' | 'FULL' =
    effectiveParentRecord?.outcome === 'EMPTY' ? 'EMPTY' : 'FULL';
  const indexResolution = resolveAttestationDataIndex({
    attestationSlot: bp.slot,
    blockSlot: attestationTargetSlot,
    ancestorPayloadStatus: ancestorStatus,
  });

  const attestationParticipationPct = attestationActive ? bp.attestationParticipationPct : 0;
  const attestationWeightEth =
    PER_SLOT_COMMITTEE_BALANCE_ETH * (attestationParticipationPct / 100);
  const builderPaymentQuorumReached =
    attestationActive &&
    bp.blockProposed &&
    hasBuilderPaymentQuorum(attestationWeightEth, TOTAL_ACTIVE_BALANCE_ETH);
  const syncParticipationPct = attestationActive ? bp.syncCommitteeParticipationPct : 0;

  const attestation: AttestationSnapshot = {
    active: attestationActive,
    progress: attestationProgress,
    targetSlot: attestationTargetSlot,
    targetRoot: attestationTargetRoot,
    targetStatus: indexResolution.targetStatus,
    dataIndex: indexResolution.dataIndex,
    isSameSlot: indexResolution.isSameSlot,
    participationPct: attestationParticipationPct,
    weightEth: attestationWeightEth,
    builderPaymentQuorumReached,
    syncCommitteeParticipationPct: syncParticipationPct,
    syncCommitteeVotes: Math.round((syncParticipationPct / 100) * SYNC_COMMITTEE_SIZE),
  };

  const payloadArrived =
    bp.blockProposed &&
    bp.payloadRevealed &&
    bp.payloadArrivedMs !== null &&
    slotTimeMs >= bp.payloadArrivedMs;

  const payloadDeliveryProgress = !bp.blockProposed || !bp.payloadRevealed || bp.payloadArrivedMs === null
    ? 0
    : slotTimeMs < ATTESTATION_DUE_MS
      ? 0
      : Math.min(
          1,
          (slotTimeMs - ATTESTATION_DUE_MS) /
            Math.max(1, bp.payloadArrivedMs - ATTESTATION_DUE_MS),
        );

  const visibleColumns = payloadArrived
    ? bp.columnsAvailable
    : Math.floor(bp.columnsAvailable * payloadDeliveryProgress);

  const payload: PayloadEnvelopeSnapshot = {
    revealedInSlot: bp.blockProposed && bp.payloadRevealed,
    arrived: payloadArrived,
    deliveryProgress: payloadDeliveryProgress,
    arrivedMs: bp.payloadArrivedMs,
    beaconBlockRoot: blockRoot,
    blockHash: bp.blockProposed && bp.payloadRevealed ? winningBid.blockHash : null,
    builderId: winningBuilder.id,
    builderIndex: winningBuilder.builderIndex,
    slotNumber: bp.slot,
    columnsAvailable: visibleColumns,
    totalColumns: NUMBER_OF_COLUMNS,
    blockAccessListEntries: payloadArrived ? bp.blockAccessListEntries : 0,
    beaconStateMutatedByEnvelope: false,
  };

  const ptcActive = bp.blockProposed && slotTimeMs >= PTC_DUE_MS;
  const ptcProgress = ptcActive ? Math.min(1, (slotTimeMs - PTC_DUE_MS) / 900) : 0;
  const currentNodeState: ForkChoiceNodeState = {
    root: blockRoot ?? parentRoot,
    slot: bp.slot,
    payloadStatus: 'PENDING',
    payloadReceived: payloadArrived,
    payloadInvalid: bp.payloadInvalid,
    ptc: {
      payloadPresentVotes: ptcActive ? bp.ptcPayloadPresentVotes : 0,
      blobDataAvailableVotes: ptcActive ? bp.ptcBlobDataAvailableVotes : 0,
      participation: ptcActive ? bp.ptcParticipation : 0,
    },
  };

  const nextSlotBoostContext: ProposerBoostContext = {
    active: true,
    parentRoot: currentNodeState.root,
    parentPayloadStatus: 'EMPTY',
  };

  const ptcPayloadTimely = ptcActive && payloadTimeliness(currentNodeState, true);
  const ptcPayloadUntimely = ptcActive && payloadTimeliness(currentNodeState, false);
  const ptcDaTimely = ptcActive && payloadDataAvailability(currentNodeState, true);
  const ptcDaUntimely = ptcActive && payloadDataAvailability(currentNodeState, false);
  const buildOnFull = ptcActive
    ? shouldBuildOnFull(currentNodeState, bp.slot + 1)
    : false;
  const extendPayload = ptcActive
    ? shouldExtendPayload(currentNodeState, nextSlotBoostContext)
    : false;

  const tiebreakerFull: 0 | 2 = extendPayload ? 2 : 0;
  const tiebreakerEmpty: 1 = 1;

  const ptcVerdict: 'PENDING' | 'FULL' | 'EMPTY' | 'SKIPPED' = !bp.blockProposed
    ? 'SKIPPED'
    : !ptcActive
      ? 'PENDING'
      : buildOnFull && extendPayload
        ? 'FULL'
        : 'EMPTY';

  const ptc: PtcSnapshot = {
    active: ptcActive,
    progress: ptcProgress,
    size: PTC_SIZE,
    threshold: PAYLOAD_TIMELY_THRESHOLD,
    participation: ptcActive ? bp.ptcParticipation : 0,
    payloadPresentVotes: ptcActive ? bp.ptcPayloadPresentVotes : 0,
    blobDataAvailableVotes: ptcActive ? bp.ptcBlobDataAvailableVotes : 0,
    payloadTimely: ptcPayloadTimely,
    payloadUntimely: ptcPayloadUntimely,
    daTimely: ptcDaTimely,
    daUntimely: ptcDaUntimely,
    shouldBuildOnFull: buildOnFull,
    shouldExtendPayload: extendPayload,
    tiebreakerFull,
    tiebreakerEmpty,
    verdict: ptcVerdict,
  };

  const builders: BuilderSnapshot[] = BUILDER_ROSTER.map((profile) => {
    const latestBid = [...bp.bidSteps]
      .reverse()
      .find((step) => step.builderId === profile.id);
    const pendingSum = state.currentEpochPendingPayments
      .filter((item) => item.builderId === profile.id && !item.alreadySettledOnDelivery)
      .reduce((acc, item) => acc + item.amountEth, 0);
    const currentSlotPending =
      bp.blockProposed && profile.id === winningBuilder.id && blockVisible
        ? bp.winningBidEth
        : 0;

    return {
      id: profile.id,
      builderIndex: profile.builderIndex,
      name: profile.name,
      label: profile.label,
      colorKey: profile.colorKey,
      balanceEth: roundEth(state.builderBalancesEth[profile.id] ?? profile.initialBalanceEth),
      pendingPaymentEth: roundEth(pendingSum + currentSlotPending),
      activeBidValueEth: latestBid ? latestBid.valueEth : null,
      isWinner: profile.id === winningBuilder.id,
      isSelfBuild: profile.isSelfBuild,
    };
  });

  const { forkTree, headNodeId } = buildForkChoiceTree({
    state,
    block,
    attestation,
    payload,
    ptc,
    isReorgActive: isReorgBlock && blockVisible,
  });

  const chainRibbon = buildChainRibbon(
    state,
    slotTimeMs,
    block,
    ptc,
    isReorgBlock && blockVisible,
  );

  const allSlotEvents = computeSlotEvents(
    state,
    blockRoot,
    reorgEvaluation,
    boostEval.applied,
    attestation,
    ptc,
  );
  const recentEvents = allSlotEvents.filter((event) => event.triggerMs <= slotTimeMs);

  return {
    scenario: state.scenario,
    scenarioDefinition,
    scenarioNote: bp.scenarioNote,
    slot: state.slot,
    epoch: state.epoch,
    slotInEpoch: state.slot % SLOTS_PER_EPOCH,
    slotTimeMs,
    slotDurationMs: SLOT_DURATION_MS,
    quarter,
    activePhase,
    bidCurve: bp.bidSteps,
    winningBid,
    builders,
    pendingPayments: state.currentEpochPendingPayments,
    block,
    attestation,
    payload,
    ptc,
    forkTree,
    headNodeId,
    chainRibbon,
    ffg: state.ffg,
    epochs: state.epochHistory,
    recentEvents,
  };
}

function buildForkChoiceTree(input: {
  readonly state: GlamsterdamState;
  readonly block: BeaconBlockSnapshot;
  readonly attestation: AttestationSnapshot;
  readonly payload: PayloadEnvelopeSnapshot;
  readonly ptc: PtcSnapshot;
  readonly isReorgActive: boolean;
}): {
  readonly forkTree: readonly ForkChoiceVirtualNode[];
  readonly headNodeId: string;
} {
  const { state, block, attestation, payload, ptc, isReorgActive } = input;
  const recentHistory = state.slotHistory.slice(-4);
  const nodes: ForkChoiceVirtualNode[] = [];
  let headNodeId = '';

  const nodeIdFor = (slot: number, root: string, status: PayloadStatus): string =>
    `s${slot}-${root.slice(2, 8)}-${status}`;

  const lastLeafByRoot = new Map<string, string>();

  for (const record of recentHistory) {
    if (record.root === null) {
      continue;
    }

    const isOrphanedByCurrentReorg =
      isReorgActive &&
      state.currentBlueprint.reorg !== null &&
      record.slot === state.currentBlueprint.reorg.weakHeadSlot;
    const isOrphaned = record.isOrphaned || isOrphanedByCurrentReorg;

    const parentNodeId =
      record.parentRoot !== null ? (lastLeafByRoot.get(record.parentRoot) ?? null) : null;

    const pendingId = nodeIdFor(record.slot, record.root, 'PENDING');
    const emptyId = nodeIdFor(record.slot, record.root, 'EMPTY');
    const fullId = nodeIdFor(record.slot, record.root, 'FULL');

    const histNodeState: ForkChoiceNodeState = {
      root: record.root,
      slot: record.slot,
      payloadStatus: record.outcome === 'EMPTY' ? 'EMPTY' : 'FULL',
      payloadReceived: record.payloadReceived,
      payloadInvalid: record.payloadInvalid,
      ptc: {
        payloadPresentVotes: record.ptcPayloadPresentVotes,
        blobDataAvailableVotes: record.ptcBlobDataAvailableVotes,
        participation: record.ptcParticipation,
      },
    };

    const boostContext: ProposerBoostContext = {
      active: block.proposerBoostApplied,
      parentRoot: block.parentRoot,
      parentPayloadStatus: block.parentPayloadStatus,
    };

    const missedSlotBonus =
      !block.proposedInSlot &&
      attestation.active &&
      attestation.targetSlot === record.slot
        ? attestation.participationPct
        : 0;

    const emptyRawWeight =
      (record.outcome === 'EMPTY' ? record.attestationWeightPct : 0) +
      (attestation.targetStatus === 'EMPTY' ? missedSlotBonus : 0);
    const fullRawWeight =
      (record.outcome === 'FULL' ? record.attestationWeightPct : 0) +
      (attestation.targetStatus === 'FULL' ? missedSlotBonus : 0);

    const emptyEffectiveWeight = getVirtualNodeWeight({
      nodeSlot: record.slot,
      currentSlot: state.slot,
      status: 'EMPTY',
      rawWeight: emptyRawWeight,
    });
    const fullEffectiveWeight = getVirtualNodeWeight({
      nodeSlot: record.slot,
      currentSlot: state.slot,
      status: 'FULL',
      rawWeight: fullRawWeight,
    });

    const emptyTiebreaker = getPayloadStatusTiebreaker({
      node: histNodeState,
      status: 'EMPTY',
      boost: boostContext,
    });
    const fullTiebreaker = getPayloadStatusTiebreaker({
      node: histNodeState,
      status: 'FULL',
      boost: boostContext,
    });

    nodes.push({
      nodeId: pendingId,
      root: record.root,
      parentNodeId,
      slot: record.slot,
      status: 'PENDING',
      statusCode: PAYLOAD_STATUS_CODE.PENDING,
      weightPct: record.attestationWeightPct,
      effectiveWeightPct: record.attestationWeightPct,
      tiebreakerScore: 0,
      isHead: false,
      isOrphaned,
      isCurrentSlot: false,
    });

    nodes.push({
      nodeId: emptyId,
      root: record.root,
      parentNodeId: pendingId,
      slot: record.slot,
      status: 'EMPTY',
      statusCode: PAYLOAD_STATUS_CODE.EMPTY,
      weightPct: roundEth(emptyRawWeight),
      effectiveWeightPct: roundEth(emptyEffectiveWeight),
      tiebreakerScore: emptyTiebreaker,
      isHead: false,
      isOrphaned,
      isCurrentSlot: false,
    });

    if (record.payloadReceived && !record.payloadInvalid) {
      nodes.push({
        nodeId: fullId,
        root: record.root,
        parentNodeId: pendingId,
        slot: record.slot,
        status: 'FULL',
        statusCode: PAYLOAD_STATUS_CODE.FULL,
        weightPct: roundEth(fullRawWeight),
        effectiveWeightPct: roundEth(fullEffectiveWeight),
        tiebreakerScore: fullTiebreaker,
        isHead: false,
        isOrphaned,
        isCurrentSlot: false,
      });
    }

    const chosenLeaf =
      record.outcome === 'FULL' && record.payloadReceived && !record.payloadInvalid
        ? fullId
        : emptyId;
    lastLeafByRoot.set(record.root, chosenLeaf);
    if (!isOrphaned) {
      headNodeId = chosenLeaf;
    }
  }

  if (block.visible && block.root !== null) {
    const parentNodeId = lastLeafByRoot.get(block.parentRoot) ?? (headNodeId || null);
    const pendingId = nodeIdFor(block.slot, block.root, 'PENDING');
    const emptyId = nodeIdFor(block.slot, block.root, 'EMPTY');
    const fullId = nodeIdFor(block.slot, block.root, 'FULL');

    const pendingWeightPct = roundEth(
      (attestation.isSameSlot && attestation.active ? attestation.participationPct : 0) +
        block.proposerBoostPct,
    );

    nodes.push({
      nodeId: pendingId,
      root: block.root,
      parentNodeId,
      slot: block.slot,
      status: 'PENDING',
      statusCode: PAYLOAD_STATUS_CODE.PENDING,
      weightPct: pendingWeightPct,
      effectiveWeightPct: pendingWeightPct,
      tiebreakerScore: 0,
      isHead: false,
      isOrphaned: false,
      isCurrentSlot: true,
    });

    nodes.push({
      nodeId: emptyId,
      root: block.root,
      parentNodeId: pendingId,
      slot: block.slot,
      status: 'EMPTY',
      statusCode: PAYLOAD_STATUS_CODE.EMPTY,
      weightPct: 0,
      effectiveWeightPct: 0,
      tiebreakerScore: ptc.tiebreakerEmpty,
      isHead: false,
      isOrphaned: false,
      isCurrentSlot: true,
    });

    const fullExists = payload.arrived && !state.currentBlueprint.payloadInvalid;
    if (fullExists) {
      nodes.push({
        nodeId: fullId,
        root: block.root,
        parentNodeId: pendingId,
        slot: block.slot,
        status: 'FULL',
        statusCode: PAYLOAD_STATUS_CODE.FULL,
        weightPct: 0,
        effectiveWeightPct: 0,
        tiebreakerScore: ptc.tiebreakerFull,
        isHead: false,
        isOrphaned: false,
        isCurrentSlot: true,
      });
    }

    if (ptc.verdict === 'FULL' && fullExists) {
      headNodeId = fullId;
    } else if (ptc.verdict === 'EMPTY') {
      headNodeId = emptyId;
    } else {
      headNodeId = pendingId;
    }
  }

  const annotated = nodes.map((node) => ({
    ...node,
    isHead: node.nodeId === headNodeId,
  }));

  return { forkTree: annotated, headNodeId };
}

function buildChainRibbon(
  state: GlamsterdamState,
  slotTimeMs: number,
  block: BeaconBlockSnapshot,
  ptc: PtcSnapshot,
  isReorgActive: boolean,
): readonly ChainRibbonEntry[] {
  const recent = state.slotHistory.slice(-7).map((entry): ChainRibbonEntry => {
    const isReorgedOut =
      isReorgActive &&
      state.currentBlueprint.reorg !== null &&
      entry.slot === state.currentBlueprint.reorg.weakHeadSlot;

    return {
      slot: entry.slot,
      epoch: entry.epoch,
      root: entry.root,
      badge: isReorgedOut || entry.isOrphaned ? 'REORGED' : entry.outcome,
      builderName: entry.builderName,
      bidValueEth: entry.bidValueEth,
      isCurrent: false,
    };
  });

  const currentBadge: SlotOutcomeBadge = !block.proposedInSlot
    ? slotTimeMs >= ATTESTATION_DUE_MS
      ? 'MISSED'
      : 'PENDING'
    : ptc.verdict === 'FULL'
      ? 'FULL'
      : ptc.verdict === 'EMPTY'
        ? 'EMPTY'
        : 'PENDING';

  const winningBuilder =
    BUILDER_ROSTER.find((builder) => builder.id === state.currentBlueprint.winningBuilderId) ??
    BUILDER_ROSTER[0]!;

  recent.push({
    slot: state.slot,
    epoch: state.epoch,
    root: block.visible ? block.root : null,
    badge: currentBadge,
    builderName: block.proposedInSlot ? winningBuilder.name : null,
    bidValueEth: block.proposedInSlot ? state.currentBlueprint.winningBidEth : 0,
    isCurrent: true,
  });

  return recent;
}

function finalizeCurrentSlotAndAdvance(state: GlamsterdamState): {
  readonly state: GlamsterdamState;
  readonly epochEvent: EpochTransitionEvent | null;
} {
  const endSnapshot = computeSnapshot(state, SLOT_DURATION_MS);
  const bp = state.currentBlueprint;
  const winningBuilder =
    BUILDER_ROSTER.find((builder) => builder.id === bp.winningBuilderId) ?? BUILDER_ROSTER[0]!;

  const outcome: Exclude<SlotOutcomeBadge, 'PENDING'> = !bp.blockProposed
    ? 'MISSED'
    : endSnapshot.ptc.verdict === 'FULL'
      ? 'FULL'
      : 'EMPTY';

  const updatedHistoryBase = state.slotHistory.map((entry) => {
    if (
      endSnapshot.block.isReorgBlock &&
      bp.reorg !== null &&
      entry.slot === bp.reorg.weakHeadSlot
    ) {
      return { ...entry, outcome: 'REORGED' as const, isOrphaned: true };
    }
    return entry;
  });

  const completedRecord: HistoricalSlotRecord = {
    slot: bp.slot,
    epoch: bp.epoch,
    root: endSnapshot.block.root,
    parentRoot: endSnapshot.block.parentRoot,
    outcome,
    builderId: bp.blockProposed ? winningBuilder.id : null,
    builderName: bp.blockProposed ? winningBuilder.name : null,
    bidValueEth: bp.blockProposed ? bp.winningBidEth : 0,
    proposerIndex: bp.proposerIndex,
    arrivedMs: bp.blockArrivedMs,
    attestationWeightPct: bp.attestationParticipationPct,
    payloadReceived: bp.blockProposed && bp.payloadRevealed,
    payloadInvalid: bp.payloadInvalid,
    ptcParticipation: bp.ptcParticipation,
    ptcPayloadPresentVotes: bp.ptcPayloadPresentVotes,
    ptcBlobDataAvailableVotes: bp.ptcBlobDataAvailableVotes,
    isOrphaned: false,
  };

  const slotHistory = [...updatedHistoryBase, completedRecord].slice(-24);
  const nextBalances: Record<string, number> = { ...state.builderBalancesEth };
  const nextPendingPayments: BuilderPendingPayment[] = [...state.currentEpochPendingPayments];

  if (bp.blockProposed && !winningBuilder.isSelfBuild) {
    const deliveredFull = outcome === 'FULL';
    if (deliveredFull) {
      nextBalances[winningBuilder.id] = roundEth(
        Math.max(0, (nextBalances[winningBuilder.id] ?? 0) - bp.winningBidEth),
      );
    }
    nextPendingPayments.push({
      slot: bp.slot,
      builderId: winningBuilder.id,
      builderName: winningBuilder.name,
      amountEth: bp.winningBidEth,
      attestationWeightEth:
        PER_SLOT_COMMITTEE_BALANCE_ETH * (bp.attestationParticipationPct / 100),
      payloadDelivered: deliveredFull,
      alreadySettledOnDelivery: deliveredFull,
    });
  }

  const nextSlotNumber = state.slot + 1;
  const nextEpochNumber = Math.floor(nextSlotNumber / SLOTS_PER_EPOCH);
  const crossedEpoch = nextEpochNumber > state.epoch;

  let nextFfg = state.ffg;
  let nextEpochHistory = state.epochHistory;
  let remainingPendingPayments: readonly BuilderPendingPayment[] = nextPendingPayments;
  let epochEvent: EpochTransitionEvent | null = null;

  if (crossedEpoch) {
    const settlement = settleEpochBuilderPayments({
      pendingPayments: nextPendingPayments,
      totalActiveBalanceEth: TOTAL_ACTIVE_BALANCE_ETH,
    });

    for (const record of settlement.records) {
      if (record.status === 'CHARGED_AT_EPOCH_QUORUM') {
        nextBalances[record.builderId] = roundEth(
          Math.max(0, (nextBalances[record.builderId] ?? 0) - record.chargedAmountEth),
        );
      }
    }

    const chargedEmptySlotsCount = settlement.records.filter(
      (record) => record.status === 'CHARGED_AT_EPOCH_QUORUM' && !record.payloadDelivered,
    ).length;

    const targetRatio = 0.92;
    nextFfg = advanceCasperFfg({
      state: state.ffg,
      previousEpochTargetBalance: TOTAL_ACTIVE_BALANCE_ETH * targetRatio,
      currentEpochTargetBalance: TOTAL_ACTIVE_BALANCE_ETH * targetRatio,
      totalActiveBalance: TOTAL_ACTIVE_BALANCE_ETH,
    });

    const updatedEpochs: EpochLedgerEntry[] = state.epochHistory.map((entry) => {
      const updatedState: 'UNJUSTIFIED' | 'JUSTIFIED' | 'FINALIZED' =
        entry.epoch <= nextFfg.finalizedEpoch
          ? 'FINALIZED'
          : entry.epoch <= nextFfg.currentJustifiedEpoch
            ? 'JUSTIFIED'
            : 'UNJUSTIFIED';

      if (entry.epoch === state.epoch) {
        return {
          ...entry,
          justificationState: updatedState,
          targetWeightPct: roundEth(targetRatio * 100),
          justificationBits: nextFfg.justificationBits,
          settledPayments: settlement.records,
          settledTotalEth: roundEth(settlement.totalSettledEth),
          chargedEmptySlotsCount,
        };
      }
      return {
        ...entry,
        justificationState: updatedState,
        justificationBits: nextFfg.justificationBits,
      };
    });

    updatedEpochs.push({
      epoch: nextEpochNumber,
      startSlot: nextEpochNumber * SLOTS_PER_EPOCH,
      endSlot: nextEpochNumber * SLOTS_PER_EPOCH + SLOTS_PER_EPOCH - 1,
      justificationState: 'UNJUSTIFIED',
      targetWeightPct: 0,
      justificationBits: nextFfg.justificationBits,
      settledPayments: [],
      settledTotalEth: 0,
      chargedEmptySlotsCount: 0,
    });

    nextEpochHistory = updatedEpochs.slice(-4);
    remainingPendingPayments = [];

    epochEvent = {
      id: `epoch-${state.epoch}-transition`,
      kind: 'EPOCH_TRANSITION',
      slot: nextSlotNumber,
      triggerMs: 0,
      title: `Epoch ${state.epoch} Closed · Epoch ${nextFfg.finalizedEpoch} Finalized`,
      detail: `Settled ${settlement.records.length} builder bids (${chargedEmptySlotsCount} withheld empty slot charged above 60%).`,
      tone: 'positive',
      closedEpoch: state.epoch,
      finalizedEpoch: nextFfg.finalizedEpoch,
      settledPaymentsCount: settlement.records.length,
      chargedEmptySlotsCount,
    };
  }

  let rngCursor = state.rngState;
  const rng = (): number => {
    const step = nextRng(rngCursor);
    rngCursor = step.nextState;
    return step.value;
  };

  const nextParentPayloadStatus: 'EMPTY' | 'FULL' = outcome === 'EMPTY' ? 'EMPTY' : 'FULL';
  const nextScenarioForBlueprint: ScenarioId =
    state.scenario === 'epoch-finality' || state.scenario === 'proposer-reorg'
      ? 'happy-full'
      : state.scenario;
  const nextBlueprint = createScenarioBlueprint({
    scenario: nextScenarioForBlueprint,
    slot: nextSlotNumber,
    parentPayloadStatus: nextParentPayloadStatus,
    rng,
  });

  return {
    state: {
      ...state,
      rngState: rngCursor,
      slot: nextSlotNumber,
      epoch: nextEpochNumber,
      slotTimeMs: 0,
      currentBlueprint: nextBlueprint,
      slotHistory,
      builderBalancesEth: nextBalances,
      currentEpochPendingPayments: remainingPendingPayments,
      ffg: nextFfg,
      epochHistory: nextEpochHistory,
      lastEpochTransitionEvent: epochEvent,
    },
    epochEvent,
  };
}

export function stepSimulation(
  state: GlamsterdamState,
  deltaMs: number,
): {
  readonly state: GlamsterdamState;
  readonly snapshot: GlamsterdamSnapshot;
  readonly events: readonly ConsensusEvent[];
} {
  if (!Number.isFinite(deltaMs) || deltaMs <= 0) {
    const snapshot = computeSnapshot(state);
    return { state, snapshot, events: [] };
  }

  let current = state;
  let remaining = deltaMs;
  const emitted: ConsensusEvent[] = [];

  while (remaining > 0) {
    const prevTime = current.slotTimeMs;
    const targetTime = prevTime + remaining;

    if (targetTime < SLOT_DURATION_MS) {
      const beforeSnapshot = computeSnapshot(current, prevTime);
      const afterState: GlamsterdamState = { ...current, slotTimeMs: targetTime };
      const afterSnapshot = computeSnapshot(afterState, targetTime);
      const beforeIds = new Set(beforeSnapshot.recentEvents.map((event) => event.id));
      for (const event of afterSnapshot.recentEvents) {
        if (!beforeIds.has(event.id)) {
          emitted.push(event);
        }
      }
      return {
        state: afterState,
        snapshot: afterSnapshot,
        events: emitted,
      };
    }

    const beforeSnapshot = computeSnapshot(current, prevTime);
    const endSnapshot = computeSnapshot(current, SLOT_DURATION_MS);
    const beforeIds = new Set(beforeSnapshot.recentEvents.map((event) => event.id));
    for (const event of endSnapshot.recentEvents) {
      if (!beforeIds.has(event.id)) {
        emitted.push(event);
      }
    }

    remaining = targetTime - SLOT_DURATION_MS;
    const advanced = finalizeCurrentSlotAndAdvance(current);
    current = advanced.state;
    if (advanced.epochEvent !== null) {
      emitted.push(advanced.epochEvent);
    }
    const newStartSnapshot = computeSnapshot(current, 0);
    for (const event of newStartSnapshot.recentEvents) {
      if (event.kind !== 'EPOCH_TRANSITION') {
        emitted.push(event);
      }
    }
  }

  return {
    state: current,
    snapshot: computeSnapshot(current),
    events: emitted,
  };
}

export function seekSlotTime(
  state: GlamsterdamState,
  slotTimeMs: number,
): {
  readonly state: GlamsterdamState;
  readonly snapshot: GlamsterdamSnapshot;
  readonly events: readonly ConsensusEvent[];
} {
  const clamped = clampSlotTime(slotTimeMs);
  const nextState: GlamsterdamState = { ...state, slotTimeMs: clamped };
  const snapshot = computeSnapshot(nextState, clamped);
  return {
    state: nextState,
    snapshot,
    events: snapshot.recentEvents,
  };
}

export function nextSlot(state: GlamsterdamState): {
  readonly state: GlamsterdamState;
  readonly snapshot: GlamsterdamSnapshot;
  readonly events: readonly ConsensusEvent[];
} {
  const advanced = finalizeCurrentSlotAndAdvance(state);
  const snapshot = computeSnapshot(advanced.state, 0);
  const events: ConsensusEvent[] = [];
  if (advanced.epochEvent !== null) {
    events.push(advanced.epochEvent);
  }
  for (const event of snapshot.recentEvents) {
    if (event.kind !== 'EPOCH_TRANSITION') {
      events.push(event);
    }
  }
  return {
    state: advanced.state,
    snapshot,
    events,
  };
}

export function selectScenario(
  scenario: ScenarioId,
  seed?: number,
): {
  readonly state: GlamsterdamState;
  readonly snapshot: GlamsterdamSnapshot;
} {
  const state = createSimulationState(scenario, seed);
  return {
    state,
    snapshot: computeSnapshot(state, 0),
  };
}

export function getInspectableEntity(
  snapshot: GlamsterdamSnapshot,
  query: EntityQuery,
): InspectableEntity | null {
  switch (query.kind) {
    case 'builder': {
      const builder = snapshot.builders.find((item) => item.id === query.builderId);
      if (builder === undefined) {
        return null;
      }
      return {
        kind: 'builder',
        builderId: builder.id,
        builderIndex: builder.builderIndex,
        name: builder.name,
        label: builder.label,
        colorKey: builder.colorKey,
        balanceEth: builder.balanceEth,
        pendingPaymentEth: builder.pendingPaymentEth,
        activeBidValueEth: builder.activeBidValueEth,
        isWinner: builder.isWinner,
        isSelfBuild: builder.isSelfBuild,
        references: [
          LIGHTHOUSE_REFS.signedExecutionPayloadBid,
          LIGHTHOUSE_REFS.processBuilderPendingPayments,
        ],
      };
    }

    case 'proposer':
      return {
        kind: 'proposer',
        validatorIndex: snapshot.block.proposerIndex,
        slot: snapshot.slot,
        boostPct: snapshot.block.proposerBoostPct,
        boostActive: snapshot.block.proposerBoostApplied,
        boostSuppressedReason: snapshot.block.proposerBoostSuppressedReason,
        selectedBuilderName: snapshot.block.proposedInSlot
          ? snapshot.winningBid.builderName
          : null,
        references: [LIGHTHOUSE_REFS.proposerBoost, LIGHTHOUSE_REFS.proposerReorg],
      };

    case 'block':
      return {
        kind: 'block',
        root: snapshot.block.root ?? 'MISSED',
        slot: snapshot.block.slot,
        epoch: snapshot.block.epoch,
        proposerIndex: snapshot.block.proposerIndex,
        parentRoot: snapshot.block.parentRoot,
        parentPayloadStatus: snapshot.block.parentPayloadStatus,
        bidValueEth: snapshot.winningBid.valueEth,
        arrivedMs: snapshot.block.arrivedMs,
        parentExecutionRequestsCount: snapshot.block.parentExecutionRequestsCount,
        slotNumber: snapshot.block.slotNumber,
        references: [
          LIGHTHOUSE_REFS.forkGloas,
          LIGHTHOUSE_REFS.processParentExecutionPayload,
          LIGHTHOUSE_REFS.verifyExecutionPayloadEnvelope,
        ],
      };

    case 'fork-node': {
      const node = snapshot.forkTree.find((item) => item.nodeId === query.nodeId);
      if (node === undefined) {
        return null;
      }
      return {
        kind: 'fork-node',
        nodeId: node.nodeId,
        root: node.root,
        slot: node.slot,
        status: node.status,
        weightPct: node.effectiveWeightPct,
        tiebreakerScore: node.tiebreakerScore,
        isHead: node.isHead,
        isOrphaned: node.isOrphaned,
        references: [
          LIGHTHOUSE_REFS.protoNodeV29,
          LIGHTHOUSE_REFS.payloadStatus,
          LIGHTHOUSE_REFS.getPayloadStatusTiebreaker,
        ],
      };
    }

    case 'ptc':
      return {
        kind: 'ptc',
        slot: snapshot.slot,
        size: snapshot.ptc.size,
        threshold: snapshot.ptc.threshold,
        participation: snapshot.ptc.participation,
        payloadPresentVotes: snapshot.ptc.payloadPresentVotes,
        blobDataAvailableVotes: snapshot.ptc.blobDataAvailableVotes,
        payloadTimely: snapshot.ptc.payloadTimely,
        payloadUntimely: snapshot.ptc.payloadUntimely,
        daTimely: snapshot.ptc.daTimely,
        daUntimely: snapshot.ptc.daUntimely,
        shouldBuildOnFull: snapshot.ptc.shouldBuildOnFull,
        shouldExtendPayload: snapshot.ptc.shouldExtendPayload,
        references: [
          LIGHTHOUSE_REFS.ptcTimeliness,
          LIGHTHOUSE_REFS.ptcDataAvailability,
          LIGHTHOUSE_REFS.shouldBuildOnFull,
          LIGHTHOUSE_REFS.shouldExtendPayload,
        ],
      };

    case 'attesters':
      return {
        kind: 'attesters',
        slot: snapshot.slot,
        targetSlot: snapshot.attestation.targetSlot,
        dataIndex: snapshot.attestation.dataIndex,
        isSameSlot: snapshot.attestation.isSameSlot,
        participationPct: snapshot.attestation.participationPct,
        builderPaymentQuorumReached: snapshot.attestation.builderPaymentQuorumReached,
        syncCommitteeParticipationPct: snapshot.attestation.syncCommitteeParticipationPct,
        references: [
          LIGHTHOUSE_REFS.attestationDataIndex,
          LIGHTHOUSE_REFS.slotTiming,
          LIGHTHOUSE_REFS.processBuilderPendingPayments,
        ],
      };

    case 'epoch': {
      const entry = snapshot.epochs.find((item) => item.epoch === query.epoch);
      if (entry === undefined) {
        return null;
      }
      return {
        kind: 'epoch',
        epoch: entry.epoch,
        startSlot: entry.startSlot,
        endSlot: entry.endSlot,
        justificationState: entry.justificationState,
        targetWeightPct: entry.targetWeightPct,
        justificationBits: entry.justificationBits,
        settledPaymentsCount: entry.settledPayments.length,
        settledTotalEth: entry.settledTotalEth,
        references: [
          LIGHTHOUSE_REFS.casperFfg,
          LIGHTHOUSE_REFS.processBuilderPendingPayments,
        ],
      };
    }

    default: {
      const _exhaustive: never = query;
      return _exhaustive;
    }
  }
}

export class GlamsterdamSimulation {
  private state: GlamsterdamState;

  constructor(scenario: ScenarioId = 'live-loop', seed = 202607732) {
    this.state = createSimulationState(scenario, seed);
  }

  getState(): GlamsterdamState {
    return this.state;
  }

  getSnapshot(overrideSlotTimeMs?: number): GlamsterdamSnapshot {
    return computeSnapshot(this.state, overrideSlotTimeMs);
  }

  step(deltaMs: number): {
    readonly snapshot: GlamsterdamSnapshot;
    readonly events: readonly ConsensusEvent[];
  } {
    const result = stepSimulation(this.state, deltaMs);
    this.state = result.state;
    return { snapshot: result.snapshot, events: result.events };
  }

  seek(slotTimeMs: number): GlamsterdamSnapshot {
    const result = seekSlotTime(this.state, slotTimeMs);
    this.state = result.state;
    return result.snapshot;
  }

  advanceSlot(): {
    readonly snapshot: GlamsterdamSnapshot;
    readonly events: readonly ConsensusEvent[];
  } {
    const result = nextSlot(this.state);
    this.state = result.state;
    return { snapshot: result.snapshot, events: result.events };
  }

  setScenario(scenario: ScenarioId, seed?: number): GlamsterdamSnapshot {
    const result = selectScenario(scenario, seed ?? this.state.seed);
    this.state = result.state;
    return result.snapshot;
  }

  inspect(query: EntityQuery): InspectableEntity | null {
    return getInspectableEntity(this.getSnapshot(), query);
  }
}
