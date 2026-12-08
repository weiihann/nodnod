import type { ClientReference, SlotPhaseDefinition } from '../../core/types.ts';

export const LIGHTHOUSE_REPO = 'sigp/lighthouse';
export const LIGHTHOUSE_BRANCH = 'unstable';
export const LIGHTHOUSE_COMMIT = '88a18dbf23e081c1a3d61beeafd20e4cedb5f7ae';

function createLighthouseRef(
  file: string,
  symbol: string,
  line?: number,
): ClientReference {
  const base: ClientReference = {
    repo: LIGHTHOUSE_REPO,
    branch: LIGHTHOUSE_BRANCH,
    commit: LIGHTHOUSE_COMMIT,
    file,
    symbol,
  };
  return line === undefined ? base : { ...base, line };
}

export const FORK_NAME = 'Gloas' as const;
export const UPGRADE_NAME = 'Glamsterdam' as const;

export const INCLUDED_EIPS = [
  { id: 'EIP-7732', title: 'Enshrined Proposer-Builder Separation (ePBS)' },
  { id: 'EIP-7688', title: 'Forward-compatible Progressive Containers' },
  { id: 'EIP-7928', title: 'Block-Level Access Lists (block_access_list)' },
  { id: 'EIP-7843', title: 'SLOTNUM Opcode and slot_number Header Field' },
  { id: 'EIP-8061', title: 'Exit and Consolidation Churn Updates' },
  { id: 'EIP-7594', title: 'PeerDAS Data Availability Sampling (from Fulu)' },
] as const;

export const EXCLUDED_FUTURE_EIPS = [
  {
    id: 'EIP-7805',
    title: 'Fork-Choice Enforced Inclusion Lists (FOCIL)',
    targetFork: 'Heze',
  },
] as const;

export const SLOT_DURATION_MS = 12000;
export const SLOTS_PER_EPOCH = 32;
export const BID_GOSSIP_OPEN_OFFSET_MS = -3000;
export const PROPOSER_REORG_CUTOFF_MS = 2000;
export const ATTESTATION_DUE_MS = 3000;
export const PAYLOAD_DUE_MS = 6000;
export const PTC_DUE_MS = 9000;

export const PROPOSER_REORG_CUTOFF_BPS = 1667;
export const ATTESTATION_DUE_BPS_GLOAS = 2500;
export const SYNC_MESSAGE_DUE_BPS_GLOAS = 2500;
export const PAYLOAD_DUE_BPS = 5000;
export const AGGREGATE_DUE_BPS_GLOAS = 5000;
export const CONTRIBUTION_DUE_BPS_GLOAS = 5000;
export const PAYLOAD_ATTESTATION_DUE_BPS = 7500;

export const PTC_SIZE = 512;
export const PAYLOAD_TIMELY_THRESHOLD = 256;
export const DATA_AVAILABILITY_TIMELY_THRESHOLD = 256;
export const SYNC_COMMITTEE_SIZE = 512;
export const PROPOSER_SCORE_BOOST = 40;
export const REORG_HEAD_WEIGHT_THRESHOLD = 20;
export const REORG_PARENT_WEIGHT_THRESHOLD = 160;
export const REORG_MAX_EPOCHS_SINCE_FINALIZATION = 2;
export const BUILDER_PAYMENT_THRESHOLD_NUMERATOR = 6;
export const BUILDER_PAYMENT_THRESHOLD_DENOMINATOR = 10;
export const BUILDER_INDEX_SELF_BUILD = 'self-build' as const;
export const MAX_PAYLOAD_ATTESTATIONS = 4;
export const PTC_WINDOW_LENGTH = 96;
export const EXECUTION_PAYLOAD_AVAILABILITY_LENGTH = 8192;

export const NUMBER_OF_COLUMNS = 128;
export const CUSTODY_REQUIREMENT = 4;
export const VALIDATOR_CUSTODY_REQUIREMENT = 8;

export const TOTAL_ACTIVE_BALANCE_ETH = 32_000_000;
export const PER_SLOT_COMMITTEE_BALANCE_ETH = TOTAL_ACTIVE_BALANCE_ETH / SLOTS_PER_EPOCH;

export type GlamsterdamQuarterId =
  | 'Q1_PROPOSAL'
  | 'Q2_ATTESTATION'
  | 'Q3_PAYLOAD_REVEAL'
  | 'Q4_PTC_VERDICT';

export const LIGHTHOUSE_REFS = {
  forkGloas: createLighthouseRef(
    'consensus/types/src/fork_name.rs',
    'ForkName::Gloas',
  ),
  slotTiming: createLighthouseRef(
    'consensus/types/src/chain_spec.rs',
    'ChainSpec::attestation_due_bps_gloas',
  ),
  protoNodeV29: createLighthouseRef(
    'consensus/proto_array/src/proto_array.rs',
    'ProtoNode::V29',
  ),
  payloadStatus: createLighthouseRef(
    'consensus/proto_array/src/proto_array.rs',
    'PayloadStatus',
  ),
  ptcTimeliness: createLighthouseRef(
    'consensus/proto_array/src/proto_array.rs',
    'ptc_votes_timeliness',
    293,
  ),
  ptcDataAvailability: createLighthouseRef(
    'consensus/proto_array/src/proto_array.rs',
    'ptc_votes_data_availability',
    337,
  ),
  shouldBuildOnFull: createLighthouseRef(
    'consensus/proto_array/src/proto_array.rs',
    'ProtoArray::should_build_on_full',
  ),
  shouldExtendPayload: createLighthouseRef(
    'consensus/proto_array/src/proto_array.rs',
    'ProtoArray::should_extend_payload',
  ),
  getPayloadStatusTiebreaker: createLighthouseRef(
    'consensus/proto_array/src/proto_array.rs',
    'ProtoArray::get_payload_status_tiebreaker',
  ),
  proposerBoost: createLighthouseRef(
    'consensus/fork_choice/src/fork_choice.rs',
    'ForkChoice::should_apply_proposer_boost',
  ),
  proposerReorg: createLighthouseRef(
    'consensus/fork_choice/src/fork_choice.rs',
    'ForkChoice::find_head_for_proposer_reorg',
  ),
  attestationDataIndex: createLighthouseRef(
    'consensus/state_processing/src/per_block_processing/verify_attestation.rs',
    'validate_attestation_data_index_gloas',
  ),
  verifyExecutionPayloadEnvelope: createLighthouseRef(
    'consensus/state_processing/src/per_block_processing/gloas.rs',
    'verify_execution_payload_envelope',
  ),
  processParentExecutionPayload: createLighthouseRef(
    'consensus/state_processing/src/per_block_processing/gloas.rs',
    'process_parent_execution_payload',
  ),
  processBuilderPendingPayments: createLighthouseRef(
    'consensus/state_processing/src/per_epoch_processing/gloas.rs',
    'process_builder_pending_payments',
  ),
  casperFfg: createLighthouseRef(
    'consensus/state_processing/src/per_epoch_processing/justification_and_finalization_state.rs',
    'process_justification_and_finalization',
  ),
  peerDasColumns: createLighthouseRef(
    'consensus/types/src/data_column_sidecar.rs',
    'NUMBER_OF_COLUMNS',
  ),
  signedExecutionPayloadBid: createLighthouseRef(
    'consensus/types/src/execution_payload_bid.rs',
    'SignedExecutionPayloadBidGloas',
  ),
  executionPayloadEnvelope: createLighthouseRef(
    'consensus/types/src/execution_payload_envelope.rs',
    'ExecutionPayloadEnvelope',
  ),
} as const satisfies Record<string, ClientReference>;

export const GLAMSTERDAM_PHASES: readonly SlotPhaseDefinition<GlamsterdamQuarterId>[] = [
  {
    id: 'Q1_PROPOSAL',
    label: 'Q1: Bid Commit & Beacon Block',
    shortLabel: 'Proposal',
    startMs: 0,
    endMs: ATTESTATION_DUE_MS,
    caption: '0s - 3s: Proposer seals the winning builder bid into BeaconBlockGloas.',
    plainEnglish:
      'Enshrined builders bid from -3s to 0s. The proposer commits to the winning bid header without waiting for execution transactions, settling the previous slot payload in state.',
    references: [
      LIGHTHOUSE_REFS.signedExecutionPayloadBid,
      LIGHTHOUSE_REFS.processParentExecutionPayload,
      LIGHTHOUSE_REFS.proposerReorg,
    ],
  },
  {
    id: 'Q2_ATTESTATION',
    label: 'Q2: Consensus Attestations',
    shortLabel: 'Attest',
    startMs: ATTESTATION_DUE_MS,
    endMs: PAYLOAD_DUE_MS,
    caption: '3s - 6s: Attesters lock in the beacon block on (B, PENDING) and sync committee votes.',
    plainEnglish:
      'At 3s, attesters vote on the consensus block with data.index = 0. If participation reaches 60% of the slot committee, the builder owes the committed bid even if it later withholds the payload.',
    references: [
      LIGHTHOUSE_REFS.slotTiming,
      LIGHTHOUSE_REFS.attestationDataIndex,
      LIGHTHOUSE_REFS.proposerBoost,
    ],
  },
  {
    id: 'Q3_PAYLOAD_REVEAL',
    label: 'Q3: Payload Envelope & PeerDAS',
    shortLabel: 'Payload',
    startMs: PAYLOAD_DUE_MS,
    endMs: PTC_DUE_MS,
    caption: '6s - 9s: SignedExecutionPayloadEnvelope due by 6.0s (PAYLOAD_DUE_BPS = 5000); PeerDAS columns propagate ahead of the 9.0s PTC vote.',
    plainEnglish:
      'The winning builder reveals SignedExecutionPayloadEnvelope by the 6.0s deadline (PAYLOAD_DUE_BPS = 5000), while 128 PeerDAS data columns propagate ahead of the 9.0s PTC vote. Envelope verification touches zero beacon state; state settles in the next block.',
    references: [
      LIGHTHOUSE_REFS.executionPayloadEnvelope,
      LIGHTHOUSE_REFS.verifyExecutionPayloadEnvelope,
      LIGHTHOUSE_REFS.peerDasColumns,
    ],
  },
  {
    id: 'Q4_PTC_VERDICT',
    label: 'Q4: PTC Verdict & Next Auction',
    shortLabel: 'PTC',
    startMs: PTC_DUE_MS,
    endMs: SLOT_DURATION_MS,
    caption: '9s - 12s: 512-validator PTC votes on timeliness and DA (> 256) as next-slot bidding opens.',
    plainEnglish:
      'At 9s, the Payload Timeliness Committee checks whether both the execution payload and PeerDAS blobs arrived on time. Fork choice routes the next proposer onto (B, FULL) or (B, EMPTY).',
    references: [
      LIGHTHOUSE_REFS.ptcTimeliness,
      LIGHTHOUSE_REFS.ptcDataAvailability,
      LIGHTHOUSE_REFS.shouldBuildOnFull,
      LIGHTHOUSE_REFS.shouldExtendPayload,
    ],
  },
] as const;

export type BuilderColorKey = 'coral' | 'amber' | 'mint' | 'slate';

export interface BuilderProfile {
  readonly id: string;
  readonly builderIndex: number | typeof BUILDER_INDEX_SELF_BUILD;
  readonly name: string;
  readonly label: string;
  readonly colorKey: BuilderColorKey;
  readonly initialBalanceEth: number;
  readonly isSelfBuild: boolean;
}

export const BUILDER_ROSTER: readonly BuilderProfile[] = [
  {
    id: 'builder-mochi',
    builderIndex: 101,
    name: 'Mochi',
    label: 'Mochi Labs',
    colorKey: 'coral',
    initialBalanceEth: 64.0,
    isSelfBuild: false,
  },
  {
    id: 'builder-yuzu',
    builderIndex: 204,
    name: 'Yuzu',
    label: 'Yuzu Relay',
    colorKey: 'amber',
    initialBalanceEth: 58.5,
    isSelfBuild: false,
  },
  {
    id: 'builder-matcha',
    builderIndex: 319,
    name: 'Matcha',
    label: 'Matcha Block',
    colorKey: 'mint',
    initialBalanceEth: 72.0,
    isSelfBuild: false,
  },
  {
    id: 'builder-self',
    builderIndex: BUILDER_INDEX_SELF_BUILD,
    name: 'Self-Build',
    label: 'Proposer Self-Build',
    colorKey: 'slate',
    initialBalanceEth: 32.0,
    isSelfBuild: true,
  },
] as const;
