import type { ProtocolScenario } from '../../core/protocol.ts';
import {
  BYZANTINE_PEER_BLOCK_HOURS,
  CERTIFICATION_TIMEOUT_MS,
  DEFAULT_BLOCK_GAS_LIMIT,
  DEFAULT_TARGET_BLOCK_TIME_MS,
  FEE_TOKEN_SYMBOL,
  LEADER_TIMEOUT_MS,
  SKIP_TIMEOUT_MS,
  TEMPO_EPOCH_LENGTH,
  TEMPO_T1_GENERAL_GAS_LIMIT,
} from './constants.ts';
import type { SimplexFaultKind } from './rules.ts';

export type TempoScenarioId =
  | 'live-loop'
  | 'happy-3hop'
  | 'offline-nullify'
  | 'late-notarize-race'
  | 'byzantine-fault'
  | 'dkg-payment-lane';

export type TempoViewMode =
  | 'happy-3hop'
  | 'offline-nullify'
  | 'late-notarize-race'
  | 'byzantine-fault'
  | 'dkg-payment-lane';

export interface TempoModeProfile {
  readonly mode: TempoViewMode;
  readonly realDurationMs: number;
  readonly cadenceTag: string;
  readonly leaderOffline: boolean;
  readonly leaderEquivocates: boolean;
  readonly alreadyNullifiedBeforeCert: boolean;
  readonly certifiedOk: boolean;
  readonly targetNotarizeVotes: number;
  readonly targetFinalizeVotes: number;
  readonly targetNullifyVotes: number;
  readonly leaderSilentMs: number;
  readonly faultKind: SimplexFaultKind;
  readonly requestedGeneralGas: number;
  readonly blockGasLimit: number;
  readonly paymentTxCount: number;
  readonly generalTxCount: number;
  readonly isDkgBoundaryDemo: boolean;
  readonly note: string;
  readonly keeperCallout: string;
}

export const TEMPO_SCENARIOS: readonly ProtocolScenario[] = [
  {
    id: 'live-loop',
    shortLabel: 'Live Loop',
    name: 'Live Simplex BFT Loop',
    badge: 'LIVE',
    badgeTone: 'accent',
    summary:
      'Continuous 550ms Tempo Simplex views in slow motion, mixing 3-hop single-slot finality with offline leader Nullifications, late-notarize safety races, Byzantine fault proofs, and DKG + TIP-20 payment lane blocks.',
    watchFor:
      'Watch BLS12-381 VRF rotate leaders, N3f1 3/4 quorum seal Notarize -> Finalize, and the 30M general gas cap protect TIP-20 payment lanes.',
  },
  {
    id: 'happy-3hop',
    shortLabel: '3-Hop Final',
    name: 'Happy 3-Hop Single-Slot Finality',
    badge: '550ms FINAL',
    badgeTone: 'positive',
    summary: `VRF-elected leader broadcasts Notarize(Proposal). Reaching 3/4 Notarization triggers T14 VerificationMode::Deferred certify(c) and 3/4 Finalize votes seal irreversible single-slot finality in ${DEFAULT_TARGET_BLOCK_TIME_MS}ms.`,
    watchFor:
      'Track Hop 1 (Propose), Hop 2 (Notarization + certify(c)), and Hop 3 (Finalization) completing in one 550ms view with recursive ancestor finality.',
  },
  {
    id: 'offline-nullify',
    shortLabel: 'Offline Nullify',
    name: 'Offline Leader & Nullify Skip',
    badge: '1200ms NULLIFY',
    badgeTone: 'warning',
    summary: `When the VRF leader is offline past leader_timeout (${LEADER_TIMEOUT_MS}ms) or hits inactive leader skip (${SKIP_TIMEOUT_MS}ms), validators cast Nullify(v). Reaching 3/4 seals a Nullification certificate advancing cleanly to view v+1.`,
    watchFor:
      'Notice zero Notarize votes form while Nullify(v) crosses 3/4 quorum, skipping the view safely without stalling the chain.',
  },
  {
    id: 'late-notarize-race',
    shortLabel: 'Nullify Race',
    name: 'Late Notarize vs Nullify Safety Race',
    badge: 'SAFETY GUARD',
    badgeTone: 'warning',
    summary: `Proposal arrives near certification_timeout (${CERTIFICATION_TIMEOUT_MS}ms) after validators already cast Nullify(v). Notarization still succeeds, yet canCastFinalize returns false so honest nodes never sign both Nullify(v) and Finalize(c, v).`,
    watchFor:
      'Watch the safety gate block Finalize(c, v) after Nullify(v); the notarized block survives and is recursively finalized once view v+1 finalizes.',
  },
  {
    id: 'byzantine-fault',
    shortLabel: 'Fault Proof',
    name: 'Byzantine Equivocation & 4h Ban',
    badge: 'FAULT PROOF',
    badgeTone: 'danger',
    summary: `A faulty leader broadcasts conflicting Notarize proposals for the same view. Honest validators detect equivocation, withhold Finalize (canCastFinalize === false), emit a ConflictingNotarize proof to block the peer for ${BYZANTINE_PEER_BLOCK_HOURS}h, and seal a 3/4 Nullification to advance cleanly to view v + 1.`,
    watchFor:
      'See detectSimplexFault catch equivocation, withhold Finalize (canCastFinalize === false), orphan the Byzantine branch, and seal a 3/4 Nullification to advance cleanly to v + 1.',
  },
  {
    id: 'dkg-payment-lane',
    shortLabel: 'DKG & TIP-20',
    name: 'On-Chain DKG & TIP-20 Payment Lanes',
    badge: '30M CAP · DKG',
    badgeTone: 'accent',
    summary: `General EVM traffic surges past ${TEMPO_T1_GENERAL_GAS_LIMIT / 1_000_000}M gas, hitting TEMPO_T1_GENERAL_GAS_LIMIT so 70M gas stays reserved for ${FEE_TOKEN_SYMBOL} stablecoin payment lanes while Feldman-Desmedt DKG finalizes OnchainDkgOutcome at the ${TEMPO_EPOCH_LENGTH.toLocaleString()}-block epoch boundary.`,
    watchFor:
      'Inspect the 30M general gas cap holding firm against congestion while extra_data dealer transcripts complete the BLS12-381 threshold key refresh.',
  },
];

export const TEMPO_MODE_PROFILES: Readonly<Record<TempoViewMode, TempoModeProfile>> = {
  'happy-3hop': {
    mode: 'happy-3hop',
    realDurationMs: DEFAULT_TARGET_BLOCK_TIME_MS,
    cadenceTag: `${DEFAULT_TARGET_BLOCK_TIME_MS}ms view · slow-mo`,
    leaderOffline: false,
    leaderEquivocates: false,
    alreadyNullifiedBeforeCert: false,
    certifiedOk: true,
    targetNotarizeVotes: 4,
    targetFinalizeVotes: 4,
    targetNullifyVotes: 0,
    leaderSilentMs: 95,
    faultKind: 'NONE',
    requestedGeneralGas: 18_500_000,
    blockGasLimit: DEFAULT_BLOCK_GAS_LIMIT,
    paymentTxCount: 1_840,
    generalTxCount: 420,
    isDkgBoundaryDemo: false,
    note: '3-hop single-slot finality: Notarize -> Notarization + T14 Deferred certify(c) -> Finalize -> Finalization cert in 550ms.',
    keeperCallout: '3/4 Notarization + certify(c) + 3/4 Finalization! Single-slot finality in 550ms.',
  },
  'offline-nullify': {
    mode: 'offline-nullify',
    realDurationMs: LEADER_TIMEOUT_MS,
    cadenceTag: `${LEADER_TIMEOUT_MS}ms leader timeout · slow-mo`,
    leaderOffline: true,
    leaderEquivocates: false,
    alreadyNullifiedBeforeCert: true,
    certifiedOk: false,
    targetNotarizeVotes: 0,
    targetFinalizeVotes: 0,
    targetNullifyVotes: 3,
    leaderSilentMs: SKIP_TIMEOUT_MS,
    faultKind: 'NONE',
    requestedGeneralGas: 0,
    blockGasLimit: DEFAULT_BLOCK_GAS_LIMIT,
    paymentTxCount: 0,
    generalTxCount: 0,
    isDkgBoundaryDemo: false,
    note: `VRF leader stayed silent past ${LEADER_TIMEOUT_MS}ms leader_timeout (skip threshold ${SKIP_TIMEOUT_MS}ms): 3/4 Nullify(v) forms a Nullification cert advancing to v+1.`,
    keeperCallout: 'Leader offline past 1200ms! 3/4 Nullify(v) sealed a Nullification skip.',
  },
  'late-notarize-race': {
    mode: 'late-notarize-race',
    realDurationMs: CERTIFICATION_TIMEOUT_MS,
    cadenceTag: `${CERTIFICATION_TIMEOUT_MS}ms cert race · slow-mo`,
    leaderOffline: false,
    leaderEquivocates: false,
    alreadyNullifiedBeforeCert: true,
    certifiedOk: true,
    targetNotarizeVotes: 3,
    targetFinalizeVotes: 1,
    targetNullifyVotes: 3,
    leaderSilentMs: 1_350,
    faultKind: 'NONE',
    requestedGeneralGas: 14_000_000,
    blockGasLimit: DEFAULT_BLOCK_GAS_LIMIT,
    paymentTxCount: 1_120,
    generalTxCount: 290,
    isDkgBoundaryDemo: false,
    note: `Late Notarization arrived near ${CERTIFICATION_TIMEOUT_MS}ms certification_timeout after Nullify(v): canCastFinalize = false preserves safety; view v+1 recursively finalizes this notarized block.`,
    keeperCallout: 'Already cast Nullify(v)! Safety guard blocked Finalize(c, v) until v+1 finalizes recursively.',
  },
  'byzantine-fault': {
    mode: 'byzantine-fault',
    realDurationMs: CERTIFICATION_TIMEOUT_MS,
    cadenceTag: `${CERTIFICATION_TIMEOUT_MS}ms fault proof · slow-mo`,
    leaderOffline: false,
    leaderEquivocates: true,
    alreadyNullifiedBeforeCert: false,
    certifiedOk: false,
    targetNotarizeVotes: 2,
    targetFinalizeVotes: 0,
    targetNullifyVotes: 3,
    leaderSilentMs: 180,
    faultKind: 'CONFLICTING_NOTARIZE',
    requestedGeneralGas: 22_000_000,
    blockGasLimit: DEFAULT_BLOCK_GAS_LIMIT,
    paymentTxCount: 0,
    generalTxCount: 0,
    isDkgBoundaryDemo: false,
    note: `Equivocating leader signed two payloads for the same view: ConflictingNotarize proof blocks peer for ${BYZANTINE_PEER_BLOCK_HOURS}h, canCastFinalize = false, and 3/4 honest validators seal Nullification.`,
    keeperCallout: `ConflictingNotarize proof emitted! Faulty peer blocked for ${BYZANTINE_PEER_BLOCK_HOURS}h while 3/4 honest nodes Nullify.`,
  },
  'dkg-payment-lane': {
    mode: 'dkg-payment-lane',
    realDurationMs: DEFAULT_TARGET_BLOCK_TIME_MS,
    cadenceTag: `${DEFAULT_TARGET_BLOCK_TIME_MS}ms DKG + TIP-20 · slow-mo`,
    leaderOffline: false,
    leaderEquivocates: false,
    alreadyNullifiedBeforeCert: false,
    certifiedOk: true,
    targetNotarizeVotes: 4,
    targetFinalizeVotes: 4,
    targetNullifyVotes: 0,
    leaderSilentMs: 110,
    faultKind: 'NONE',
    requestedGeneralGas: 46_000_000,
    blockGasLimit: DEFAULT_BLOCK_GAS_LIMIT,
    paymentTxCount: 3_150,
    generalTxCount: 680,
    isDkgBoundaryDemo: true,
    note: `General demand (46M) clamped at ${TEMPO_T1_GENERAL_GAS_LIMIT / 1_000_000}M TEMPO_T1_GENERAL_GAS_LIMIT, preserving 70M gas for ${FEE_TOKEN_SYMBOL} payment lanes while Feldman-Desmedt DKG commits OnchainDkgOutcome.`,
    keeperCallout: '30M general cap held! 70M TIP-20 payment lane reserved + DKG epoch keys rotated.',
  },
};

const LIVE_LOOP_CYCLE: readonly TempoViewMode[] = [
  'happy-3hop',
  'dkg-payment-lane',
  'offline-nullify',
  'happy-3hop',
  'late-notarize-race',
  'happy-3hop',
  'byzantine-fault',
  'happy-3hop',
];

export function isTempoScenarioId(value: string): value is TempoScenarioId {
  return TEMPO_SCENARIOS.some((scenario) => scenario.id === value);
}

export function resolveModeForView(
  scenarioId: TempoScenarioId,
  cycleIndex: number,
): TempoViewMode {
  if (scenarioId !== 'live-loop') {
    return scenarioId;
  }
  const normalized =
    ((cycleIndex % LIVE_LOOP_CYCLE.length) + LIVE_LOOP_CYCLE.length) %
    LIVE_LOOP_CYCLE.length;
  return LIVE_LOOP_CYCLE[normalized] ?? 'happy-3hop';
}
