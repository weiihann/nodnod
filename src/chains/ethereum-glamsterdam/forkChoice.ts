import {
  ATTESTATION_DUE_MS,
  BUILDER_PAYMENT_THRESHOLD_DENOMINATOR,
  BUILDER_PAYMENT_THRESHOLD_NUMERATOR,
  DATA_AVAILABILITY_TIMELY_THRESHOLD,
  PAYLOAD_TIMELY_THRESHOLD,
  PROPOSER_REORG_CUTOFF_MS,
  PROPOSER_SCORE_BOOST,
  PTC_DUE_MS,
  REORG_HEAD_WEIGHT_THRESHOLD,
  REORG_MAX_EPOCHS_SINCE_FINALIZATION,
  REORG_PARENT_WEIGHT_THRESHOLD,
  SLOTS_PER_EPOCH,
} from './constants.ts';

export type PayloadStatus = 'EMPTY' | 'FULL' | 'PENDING';

export const PAYLOAD_STATUS_CODE = {
  EMPTY: 0,
  FULL: 1,
  PENDING: 2,
} as const satisfies Record<PayloadStatus, 0 | 1 | 2>;

export interface PtcVotes {
  readonly payloadPresentVotes: number;
  readonly blobDataAvailableVotes: number;
  readonly participation: number;
}

export interface ForkChoiceNodeState {
  readonly root: string;
  readonly slot: number;
  readonly payloadStatus: PayloadStatus;
  readonly payloadReceived: boolean;
  readonly payloadInvalid: boolean;
  readonly ptc: PtcVotes;
}

export interface ProposerBoostContext {
  readonly active: boolean;
  readonly parentRoot: string | null;
  readonly parentPayloadStatus: 'EMPTY' | 'FULL' | null;
}

export function ptcVotesTimeliness(ptc: PtcVotes, timely: boolean): boolean {
  if (timely) {
    return ptc.payloadPresentVotes > PAYLOAD_TIMELY_THRESHOLD;
  }
  return ptc.participation - ptc.payloadPresentVotes > PAYLOAD_TIMELY_THRESHOLD;
}

export function ptcVotesDataAvailability(ptc: PtcVotes, timely: boolean): boolean {
  if (timely) {
    return ptc.blobDataAvailableVotes > DATA_AVAILABILITY_TIMELY_THRESHOLD;
  }
  return ptc.participation - ptc.blobDataAvailableVotes > DATA_AVAILABILITY_TIMELY_THRESHOLD;
}

export function payloadTimeliness(node: ForkChoiceNodeState, timely: boolean): boolean {
  if (!node.payloadReceived) {
    return !timely;
  }
  return ptcVotesTimeliness(node.ptc, timely);
}

export function payloadDataAvailability(node: ForkChoiceNodeState, timely: boolean): boolean {
  return ptcVotesDataAvailability(node.ptc, timely);
}

export function shouldBuildOnFull(node: ForkChoiceNodeState, currentSlot: number): boolean {
  if (node.payloadStatus === 'EMPTY') {
    return false;
  }
  if (
    node.slot + 1 === currentSlot &&
    (payloadDataAvailability(node, false) || payloadTimeliness(node, false))
  ) {
    return false;
  }
  return true;
}

export function shouldExtendPayload(
  node: ForkChoiceNodeState,
  currentSlot: number,
  boost: ProposerBoostContext,
): boolean {
  void currentSlot;
  if (!node.payloadReceived || node.payloadInvalid) {
    return false;
  }
  if (!boost.active) {
    return true;
  }
  if (payloadTimeliness(node, true) && payloadDataAvailability(node, true)) {
    return true;
  }
  if (boost.parentRoot !== node.root) {
    return true;
  }
  if (boost.parentPayloadStatus === 'FULL') {
    return true;
  }
  return false;
}

export function getVirtualNodeWeight(input: {
  readonly nodeSlot: number;
  readonly currentSlot: number;
  readonly status: PayloadStatus;
  readonly rawWeight: number;
}): number {
  if (
    input.nodeSlot + 1 === input.currentSlot &&
    (input.status === 'EMPTY' || input.status === 'FULL')
  ) {
    return 0;
  }
  return input.rawWeight;
}

export function getPayloadStatusTiebreaker(input: {
  readonly node: ForkChoiceNodeState;
  readonly status: PayloadStatus;
  readonly currentSlot: number;
  readonly boost: ProposerBoostContext;
}): 0 | 1 | 2 {
  switch (input.status) {
    case 'PENDING':
      return 0;
    case 'EMPTY':
      return 1;
    case 'FULL':
      return shouldExtendPayload(input.node, input.currentSlot, input.boost) ? 2 : 0;
    default: {
      const _exhaustive: never = input.status;
      return _exhaustive;
    }
  }
}

export interface AttestationIndexResolution {
  readonly dataIndex: 0 | 1;
  readonly targetStatus: PayloadStatus;
  readonly isSameSlot: boolean;
}

export function resolveAttestationDataIndex(input: {
  readonly attestationSlot: number;
  readonly blockSlot: number;
  readonly ancestorPayloadStatus: 'EMPTY' | 'FULL';
}): AttestationIndexResolution {
  if (input.attestationSlot < input.blockSlot) {
    throw new RangeError(
      `Attestation slot ${input.attestationSlot} cannot precede target block slot ${input.blockSlot}`,
    );
  }
  if (input.attestationSlot === input.blockSlot) {
    return {
      dataIndex: 0,
      targetStatus: 'PENDING',
      isSameSlot: true,
    };
  }
  if (input.ancestorPayloadStatus === 'FULL') {
    return {
      dataIndex: 1,
      targetStatus: 'FULL',
      isSameSlot: false,
    };
  }
  return {
    dataIndex: 0,
    targetStatus: 'EMPTY',
    isSameSlot: false,
  };
}

export type AttestationIndexValidation =
  | {
      readonly valid: true;
      readonly targetStatus: PayloadStatus;
      readonly isSameSlot: boolean;
    }
  | {
      readonly valid: false;
      readonly reason: 'ATTESTATION_PRECEDES_BLOCK' | 'SAME_SLOT_INDEX_MUST_BE_ZERO' | 'INVALID_DATA_INDEX';
    };

export function validateAttestationDataIndex(input: {
  readonly attestationSlot: number;
  readonly blockSlot: number;
  readonly dataIndex: number;
}): AttestationIndexValidation {
  if (input.attestationSlot < input.blockSlot) {
    return { valid: false, reason: 'ATTESTATION_PRECEDES_BLOCK' };
  }
  if (input.dataIndex !== 0 && input.dataIndex !== 1) {
    return { valid: false, reason: 'INVALID_DATA_INDEX' };
  }
  if (input.attestationSlot === input.blockSlot) {
    if (input.dataIndex !== 0) {
      return { valid: false, reason: 'SAME_SLOT_INDEX_MUST_BE_ZERO' };
    }
    return { valid: true, targetStatus: 'PENDING', isSameSlot: true };
  }
  return {
    valid: true,
    targetStatus: input.dataIndex === 1 ? 'FULL' : 'EMPTY',
    isSameSlot: false,
  };
}

export interface EquivocatingParentBlock {
  readonly slot: number;
  readonly proposerIndex: number;
  readonly arrivedMs: number;
}

export interface ProposerBoostEvaluationInput {
  readonly blockSlot: number;
  readonly blockArrivedMs: number;
  readonly parentSlot: number;
  readonly parentProposerIndex: number;
  readonly isHeadWeak: boolean;
  readonly equivocatingParentBlock: EquivocatingParentBlock | null;
}

export interface ProposerBoostEvaluationResult {
  readonly applied: boolean;
  readonly boostPct: number;
  readonly suppressedReason: 'LATE_BLOCK' | 'EQUIVOCATING_PARENT' | null;
}

export function shouldApplyProposerBoost(
  input: ProposerBoostEvaluationInput,
): ProposerBoostEvaluationResult {
  if (input.blockArrivedMs >= ATTESTATION_DUE_MS) {
    return {
      applied: false,
      boostPct: 0,
      suppressedReason: 'LATE_BLOCK',
    };
  }
  const hasTimelyParentEquivocation =
    input.parentSlot === input.blockSlot - 1 &&
    input.isHeadWeak &&
    input.equivocatingParentBlock !== null &&
    input.equivocatingParentBlock.slot === input.parentSlot &&
    input.equivocatingParentBlock.proposerIndex === input.parentProposerIndex &&
    input.equivocatingParentBlock.arrivedMs < PTC_DUE_MS;

  if (hasTimelyParentEquivocation) {
    return {
      applied: false,
      boostPct: 0,
      suppressedReason: 'EQUIVOCATING_PARENT',
    };
  }

  return {
    applied: true,
    boostPct: PROPOSER_SCORE_BOOST,
    suppressedReason: null,
  };
}

export interface ProposerReorgInput {
  readonly currentSlot: number;
  readonly proposalMs: number;
  readonly headSlot: number;
  readonly headArrivedMs: number;
  readonly headWeightPct: number;
  readonly parentPendingWeightPct: number;
  readonly epochsSinceFinalized: number;
  readonly checkpointsMatch: boolean;
}

export type ReorgConditionKey =
  | 'isPreviousSlotHead'
  | 'withinReorgCutoff'
  | 'headWasLate'
  | 'headIsWeak'
  | 'parentIsStrong'
  | 'finalityRecent'
  | 'checkpointsMatch';

export interface ProposerReorgResult {
  readonly shouldReorg: boolean;
  readonly conditions: Readonly<Record<ReorgConditionKey, boolean>>;
  readonly failedConditions: readonly ReorgConditionKey[];
}

export function evaluateProposerReorg(input: ProposerReorgInput): ProposerReorgResult {
  const conditions: Record<ReorgConditionKey, boolean> = {
    isPreviousSlotHead: input.headSlot + 1 === input.currentSlot,
    withinReorgCutoff: input.proposalMs < PROPOSER_REORG_CUTOFF_MS,
    headWasLate: input.headArrivedMs >= ATTESTATION_DUE_MS,
    headIsWeak: input.headWeightPct < REORG_HEAD_WEIGHT_THRESHOLD,
    parentIsStrong: input.parentPendingWeightPct > REORG_PARENT_WEIGHT_THRESHOLD,
    finalityRecent: input.epochsSinceFinalized <= REORG_MAX_EPOCHS_SINCE_FINALIZATION,
    checkpointsMatch: input.checkpointsMatch,
  };

  const keys: readonly ReorgConditionKey[] = [
    'isPreviousSlotHead',
    'withinReorgCutoff',
    'headWasLate',
    'headIsWeak',
    'parentIsStrong',
    'finalityRecent',
    'checkpointsMatch',
  ];

  const failedConditions = keys.filter((key) => !conditions[key]);

  return {
    shouldReorg: failedConditions.length === 0,
    conditions,
    failedConditions,
  };
}

export interface BuilderPendingPayment {
  readonly slot: number;
  readonly builderId: string;
  readonly builderName: string;
  readonly amountEth: number;
  readonly attestationWeightEth: number;
  readonly payloadDelivered: boolean;
  readonly alreadySettledOnDelivery: boolean;
}

export type BuilderPaymentSettlementStatus =
  | 'SETTLED_ON_DELIVERY'
  | 'CHARGED_AT_EPOCH_QUORUM'
  | 'EXPIRED_BELOW_QUORUM';

export interface SettledBuilderPayment extends BuilderPendingPayment {
  readonly quorumReached: boolean;
  readonly status: BuilderPaymentSettlementStatus;
  readonly chargedAmountEth: number;
}

export function hasBuilderPaymentQuorum(
  attestationWeightEth: number,
  totalActiveBalanceEth: number,
): boolean {
  return (
    attestationWeightEth * SLOTS_PER_EPOCH * BUILDER_PAYMENT_THRESHOLD_DENOMINATOR >=
    totalActiveBalanceEth * BUILDER_PAYMENT_THRESHOLD_NUMERATOR
  );
}

export function computeBuilderPaymentQuorumThresholdEth(totalActiveBalanceEth: number): number {
  return (
    (totalActiveBalanceEth / SLOTS_PER_EPOCH) *
    (BUILDER_PAYMENT_THRESHOLD_NUMERATOR / BUILDER_PAYMENT_THRESHOLD_DENOMINATOR)
  );
}

export function settleEpochBuilderPayments(input: {
  readonly pendingPayments: readonly BuilderPendingPayment[];
  readonly totalActiveBalanceEth: number;
}): {
  readonly thresholdEth: number;
  readonly records: readonly SettledBuilderPayment[];
  readonly totalChargedAtEpochEth: number;
  readonly totalSettledEth: number;
} {
  const thresholdEth = computeBuilderPaymentQuorumThresholdEth(input.totalActiveBalanceEth);
  let totalChargedAtEpochEth = 0;
  let totalSettledEth = 0;

  const records: SettledBuilderPayment[] = input.pendingPayments.map((payment) => {
    const quorumReached = hasBuilderPaymentQuorum(
      payment.attestationWeightEth,
      input.totalActiveBalanceEth,
    );

    if (payment.alreadySettledOnDelivery) {
      totalSettledEth += payment.amountEth;
      return {
        ...payment,
        quorumReached,
        status: 'SETTLED_ON_DELIVERY',
        chargedAmountEth: payment.amountEth,
      };
    }

    if (quorumReached) {
      totalChargedAtEpochEth += payment.amountEth;
      totalSettledEth += payment.amountEth;
      return {
        ...payment,
        quorumReached,
        status: 'CHARGED_AT_EPOCH_QUORUM',
        chargedAmountEth: payment.amountEth,
      };
    }

    return {
      ...payment,
      quorumReached,
      status: 'EXPIRED_BELOW_QUORUM',
      chargedAmountEth: 0,
    };
  });

  return {
    thresholdEth,
    records,
    totalChargedAtEpochEth,
    totalSettledEth,
  };
}

export type JustificationBits = readonly [boolean, boolean, boolean, boolean];

export interface CasperFfgState {
  readonly epoch: number;
  readonly justificationBits: JustificationBits;
  readonly previousJustifiedEpoch: number;
  readonly currentJustifiedEpoch: number;
  readonly finalizedEpoch: number;
}

export interface CasperFfgTransitionInput {
  readonly state: CasperFfgState;
  readonly previousEpochTargetBalance: number;
  readonly currentEpochTargetBalance: number;
  readonly totalActiveBalance: number;
}

export function hasSupermajority(targetBalance: number, totalActiveBalance: number): boolean {
  return targetBalance * 3 >= totalActiveBalance * 2;
}

export function advanceCasperFfg(input: CasperFfgTransitionInput): CasperFfgState {
  const { state, previousEpochTargetBalance, currentEpochTargetBalance, totalActiveBalance } =
    input;
  const currentEpoch = state.epoch;
  const oldPreviousJustified = state.previousJustifiedEpoch;
  const oldCurrentJustified = state.currentJustifiedEpoch;

  const previousJustifiedEpoch = oldCurrentJustified;
  let currentJustifiedEpoch = oldCurrentJustified;
  let finalizedEpoch = state.finalizedEpoch;

  const bits: [boolean, boolean, boolean, boolean] = [
    false,
    state.justificationBits[0],
    state.justificationBits[1],
    state.justificationBits[2],
  ];

  if (currentEpoch > 0 && hasSupermajority(previousEpochTargetBalance, totalActiveBalance)) {
    bits[1] = true;
    currentJustifiedEpoch = currentEpoch - 1;
  }

  if (hasSupermajority(currentEpochTargetBalance, totalActiveBalance)) {
    bits[0] = true;
    currentJustifiedEpoch = currentEpoch;
  }

  if (bits[1] && bits[2] && bits[3] && oldPreviousJustified + 3 === currentEpoch) {
    finalizedEpoch = oldPreviousJustified;
  }
  if (bits[1] && bits[2] && oldPreviousJustified + 2 === currentEpoch) {
    finalizedEpoch = oldPreviousJustified;
  }
  if (bits[0] && bits[1] && bits[2] && oldCurrentJustified + 2 === currentEpoch) {
    finalizedEpoch = oldCurrentJustified;
  }
  if (bits[0] && bits[1] && oldCurrentJustified + 1 === currentEpoch) {
    finalizedEpoch = oldCurrentJustified;
  }

  return {
    epoch: currentEpoch + 1,
    justificationBits: bits,
    previousJustifiedEpoch,
    currentJustifiedEpoch,
    finalizedEpoch,
  };
}
