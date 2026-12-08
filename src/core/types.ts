export interface ClientReference {
  readonly repo: string;
  readonly branch: string;
  readonly commit: string;
  readonly file: string;
  readonly symbol: string;
  readonly line?: number;
}

export type ChainId = 'ethereum-glamsterdam' | 'solana-alpenglow' | 'monad-bft';

export type ChainStatus = 'active' | 'planned';

export type ScenarioId =
  | 'live-loop'
  | 'happy-full'
  | 'late-payload-empty'
  | 'da-failure-empty'
  | 'missed-block'
  | 'proposer-reorg'
  | 'epoch-finality';

export type ScenarioOutcomeBadge =
  | 'FULL'
  | 'EMPTY'
  | 'MISSED'
  | 'REORGED'
  | 'FINALIZED'
  | 'LIVE';

export interface SlotPhaseDefinition<TPhaseId extends string = string> {
  readonly id: TPhaseId;
  readonly label: string;
  readonly shortLabel: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly caption: string;
  readonly plainEnglish: string;
  readonly references: readonly ClientReference[];
}

export interface ScenarioDefinition<TScenarioId extends string = ScenarioId> {
  readonly id: TScenarioId;
  readonly name: string;
  readonly shortName: string;
  readonly outcomeBadge: ScenarioOutcomeBadge;
  readonly summary: string;
  readonly learningGoal: string;
  readonly highlights: readonly string[];
  readonly references: readonly ClientReference[];
}

export interface ActiveChainSpec<TPhaseId extends string = string> {
  readonly status: 'active';
  readonly id: ChainId;
  readonly name: string;
  readonly forkName: string;
  readonly tagline: string;
  readonly slotDurationMs: number;
  readonly slotsPerEpoch: number;
  readonly phases: readonly SlotPhaseDefinition<TPhaseId>[];
  readonly scenarios: readonly ScenarioDefinition[];
  readonly references: readonly ClientReference[];
}

export interface PlannedChainSpec {
  readonly status: 'planned';
  readonly id: ChainId;
  readonly name: string;
  readonly forkName: string;
  readonly tagline: string;
  readonly slotDurationMs: number;
  readonly slotsPerEpoch: number;
  readonly plannedSummary: string;
}

export type ChainSpec = ActiveChainSpec | PlannedChainSpec;

export interface InspectableBuilder {
  readonly kind: 'builder';
  readonly builderId: string;
  readonly builderIndex: number | 'self-build';
  readonly name: string;
  readonly label: string;
  readonly colorKey: string;
  readonly balanceEth: number;
  readonly pendingPaymentEth: number;
  readonly activeBidValueEth: number | null;
  readonly isWinner: boolean;
  readonly isSelfBuild: boolean;
  readonly references: readonly ClientReference[];
}

export interface InspectableProposer {
  readonly kind: 'proposer';
  readonly validatorIndex: number;
  readonly slot: number;
  readonly boostPct: number;
  readonly boostActive: boolean;
  readonly boostSuppressedReason: 'LATE_BLOCK' | 'EQUIVOCATING_PARENT' | null;
  readonly selectedBuilderName: string | null;
  readonly references: readonly ClientReference[];
}

export interface InspectableBlock {
  readonly kind: 'block';
  readonly root: string;
  readonly slot: number;
  readonly epoch: number;
  readonly proposerIndex: number;
  readonly parentRoot: string;
  readonly parentPayloadStatus: 'EMPTY' | 'FULL';
  readonly bidValueEth: number;
  readonly arrivedMs: number | null;
  readonly parentExecutionRequestsCount: number;
  readonly slotNumber: number;
  readonly references: readonly ClientReference[];
}

export interface InspectableForkNode {
  readonly kind: 'fork-node';
  readonly nodeId: string;
  readonly root: string;
  readonly slot: number;
  readonly status: 'PENDING' | 'EMPTY' | 'FULL';
  readonly weightPct: number;
  readonly tiebreakerScore: number;
  readonly isHead: boolean;
  readonly isOrphaned: boolean;
  readonly references: readonly ClientReference[];
}

export interface InspectablePtc {
  readonly kind: 'ptc';
  readonly slot: number;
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
  readonly references: readonly ClientReference[];
}

export interface InspectableAttesters {
  readonly kind: 'attesters';
  readonly slot: number;
  readonly targetSlot: number;
  readonly dataIndex: 0 | 1;
  readonly isSameSlot: boolean;
  readonly participationPct: number;
  readonly builderPaymentQuorumReached: boolean;
  readonly syncCommitteeParticipationPct: number;
  readonly references: readonly ClientReference[];
}

export interface InspectableEpoch {
  readonly kind: 'epoch';
  readonly epoch: number;
  readonly startSlot: number;
  readonly endSlot: number;
  readonly justificationState: 'UNJUSTIFIED' | 'JUSTIFIED' | 'FINALIZED';
  readonly targetWeightPct: number;
  readonly justificationBits: readonly [boolean, boolean, boolean, boolean];
  readonly settledPaymentsCount: number;
  readonly settledTotalEth: number;
  readonly references: readonly ClientReference[];
}

export type InspectableEntity =
  | InspectableBuilder
  | InspectableProposer
  | InspectableBlock
  | InspectableForkNode
  | InspectablePtc
  | InspectableAttesters
  | InspectableEpoch;
