import type { ProtocolScenario } from '../../core/protocol.ts';
import {
  BYZANTINE_PEER_BLOCK_HOURS,
  CERTIFICATION_TIMEOUT_MS,
  DEFAULT_BLOCK_GAS_LIMIT,
  DEFAULT_TARGET_BLOCK_TIME_MS,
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
    name: 'Live 550ms Consensus Loop',
    badge: 'LIVE',
    badgeTone: 'accent',
    summary:
      'Continuous 550ms Tempo rounds in slow motion, mixing 3-step finality with skipped offline rounds, tight timeout safety races, double-signing bans, and epoch key-rotation blocks.',
    watchFor:
      'Watch random leader rotation, 3-of-4 validators agreeing to accept and permanently finalize blocks, and the 30M general gas cap protecting stablecoin payments.',
  },
  {
    id: 'happy-3hop',
    shortLabel: '3-Step Final',
    name: 'Happy 3-Step Single-Slot Finality',
    badge: '550ms FINAL',
    badgeTone: 'positive',
    summary: `The randomly picked leader broadcasts a block proposal. Once 3 of 4 validators accept it, validators verify transactions before finalizing, and 3 of 4 finalize votes lock it permanently in ${DEFAULT_TARGET_BLOCK_TIME_MS}ms.`,
    watchFor:
      'Track Step 1 (Propose), Step 2 (Accept + verify transactions), and Step 3 (Finalize permanently) finishing in one 550ms round and finalizing earlier blocks too.',
  },
  {
    id: 'offline-nullify',
    shortLabel: 'Offline Skip',
    name: 'Offline Leader & Skipped Round',
    badge: '1200ms SKIP',
    badgeTone: 'warning',
    summary: `When the round leader stays silent past the ${LEADER_TIMEOUT_MS}ms proposal timer (or ${SKIP_TIMEOUT_MS}ms inactivity limit), validators vote to skip. Reaching 3 of 4 seals a skipped view (timeout) and moves cleanly to the next round.`,
    watchFor:
      'Notice no proposal votes form while 3 of 4 skip votes pass, letting the chain move past the silent leader without stalling.',
  },
  {
    id: 'late-notarize-race',
    shortLabel: 'Timeout Race',
    name: 'Late Proposal vs Skip Safety Race',
    badge: 'SAFETY GUARD',
    badgeTone: 'warning',
    summary: `A proposal arrives late near the ${CERTIFICATION_TIMEOUT_MS}ms verification timeout after validators already voted to skip. The proposal is still accepted, yet the safety rule blocks finalization so honest nodes never both skip and finalize the same round.`,
    watchFor:
      'Watch the safety guard block finalization after a skip vote; the accepted block still survives and finalizes automatically when the next round locks.',
  },
  {
    id: 'byzantine-fault',
    shortLabel: 'Fault Proof',
    name: 'Double-Signing Leader & 4h Ban',
    badge: 'FAULT PROOF',
    badgeTone: 'danger',
    summary: `A dishonest leader sends two conflicting proposals for the same round. Honest validators catch the double-sign, withhold finalization (canCastFinalize === false), ban the peer for ${BYZANTINE_PEER_BLOCK_HOURS}h, and seal a 3/4 Nullification to move cleanly to the next round.`,
    watchFor:
      'See the honest committee catch the conflicting proposals, block finalization (canCastFinalize === false), drop the dishonest branch, and seal a 3/4 Nullification to advance safely.',
  },
  {
    id: 'dkg-payment-lane',
    shortLabel: 'Keys & Lanes',
    name: 'Key Rotation & Stablecoin Payment Lanes',
    badge: '30M CAP · DKG',
    badgeTone: 'accent',
    summary: `General smart-contract demand surges past ${TEMPO_T1_GENERAL_GAS_LIMIT / 1_000_000}M gas and hits the 30M general gas cap, leaving 70M gas reserved for the stablecoin payment lane while validators finish rotating threshold keys at the ${TEMPO_EPOCH_LENGTH.toLocaleString()}-block epoch boundary.`,
    watchFor:
      'Inspect the 30M general gas cap holding steady under heavy traffic while key-rotation transcripts refresh the committee keys.',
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
    note: '3-step single-slot finality: proposal accepted by 3 of 4, transactions verified, then finalized permanently in 550ms.',
    keeperCallout: '3 of 4 accepted, verified transactions, and finalized permanently in 550ms!',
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
    note: `Leader stayed silent past the ${LEADER_TIMEOUT_MS}ms timeout (inactivity limit ${SKIP_TIMEOUT_MS}ms): 3 of 4 validators sealed a skipped view (timeout) to move to the next round.`,
    keeperCallout: 'Leader offline past 1,200ms! 3 of 4 validators sealed a skipped view (timeout).',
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
    note: `A late proposal cleared acceptance near the ${CERTIFICATION_TIMEOUT_MS}ms cutoff after validators had already voted to skip: finalization stays blocked for safety, and the next round locks this block automatically.`,
    keeperCallout: 'Already voted to skip! Safety guard blocked finalization — the next round will lock it safely.',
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
    note: `Dishonest leader signed two conflicting blocks for the same round: fault proof bans the peer for ${BYZANTINE_PEER_BLOCK_HOURS}h, finalization is blocked, and 3 of 4 honest validators skip the round.`,
    keeperCallout: `Double-signing caught! Faulty peer banned for ${BYZANTINE_PEER_BLOCK_HOURS}h while 3 of 4 honest validators skip the round.`,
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
    note: `General demand (46M) was capped at ${TEMPO_T1_GENERAL_GAS_LIMIT / 1_000_000}M gas, reserving 70M for the stablecoin payment lane while validators completed the epoch key rotation.`,
    keeperCallout: '30M general gas cap held! 70M reserved for the stablecoin payment lane and epoch keys rotated.',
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
