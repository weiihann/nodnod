import type { ProtocolScenario } from '../../core/protocol.ts';
import {
  AVG_ROUND_MS,
  HYPEREVM_BIG_BLOCK_GAS,
  HYPEREVM_BIG_BLOCK_MS,
  HYPEREVM_SMALL_BLOCK_GAS,
  HYPEREVM_SMALL_BLOCK_MS,
  ILLUSTRATIVE_RTT_MS,
  ILLUSTRATIVE_SPIKE_RTT_MS,
  ILLUSTRATIVE_TIMEOUT_MS,
  PEAK_ORDERS_PER_SEC,
} from './constants.ts';
import { computeResponsiveRoundMs } from './rules.ts';

export type HyperliquidScenarioId =
  | 'live-loop'
  | 'optimistic-fast'
  | 'clob-burst'
  | 'timeout-jail'
  | 'latency-adapt'
  | 'hyperevm-dual';

export type HyperliquidRoundMode =
  | 'optimistic-fast'
  | 'clob-burst'
  | 'timeout-jail'
  | 'latency-adapt'
  | 'hyperevm-dual';

export interface HyperliquidModeProfile {
  readonly mode: HyperliquidRoundMode;
  readonly networkRttMs: number;
  readonly stalled: boolean;
  readonly timeoutMs: number;
  readonly realDurationMs: number;
  readonly cadenceTag: string;
  readonly childQcGap: number;
  readonly targetVoteStake: number;
  readonly targetHeartbeatStake: number;
  readonly targetJailStake: number;
  readonly txCount: number;
  readonly clobOrdersPerSec: number;
  readonly evmSmallGasUsedM: number;
  readonly evmBigGasUsedM: number;
  readonly note: string;
  readonly keeperCallout: string;
}

const OPTIMISTIC_ROUND_MS = computeResponsiveRoundMs(
  ILLUSTRATIVE_RTT_MS,
  false,
  ILLUSTRATIVE_TIMEOUT_MS,
);

const LATENCY_SPIKE_ROUND_MS = computeResponsiveRoundMs(
  ILLUSTRATIVE_SPIKE_RTT_MS,
  false,
  ILLUSTRATIVE_TIMEOUT_MS,
);

const TIMEOUT_ROUND_MS = computeResponsiveRoundMs(
  ILLUSTRATIVE_RTT_MS,
  true,
  ILLUSTRATIVE_TIMEOUT_MS,
);

export const HYPERLIQUID_SCENARIOS: readonly ProtocolScenario[] = [
  {
    id: 'live-loop',
    shortLabel: 'Live Loop',
    name: 'Live HyperBFT Loop',
    badge: 'LIVE',
    badgeTone: 'accent',
    summary:
      'Continuous network-paced HyperBFT rounds cycling through ~54ms two-confirmation locks, 200k orders/sec orderbook bursts, latency spikes, timeout jailing, and dual HyperEVM block boundaries.',
    watchFor:
      'Notice rounds advancing immediately once > 2/3 staked HYPE approves without waiting for a fixed timer, while execution height stays flat on empty timeout rounds.',
  },
  {
    id: 'optimistic-fast',
    shortLabel: '~54ms Fast',
    name: 'Fast 2-Confirmation Finality',
    badge: '~54ms LOCK',
    badgeTone: 'positive',
    summary: `No fixed block timer: a stake-weighted leader proposes a block and > 2/3 staked HYPE approves it in ~${AVG_ROUND_MS}ms. Two consecutive validator confirmations permanently lock the block with zero reorgs.`,
    watchFor:
      'Track each block locking permanently the instant two back-to-back validator confirmations land.',
  },
  {
    id: 'clob-burst',
    shortLabel: 'Order Burst',
    name: 'On-Chain Orderbook 200k Orders/s',
    badge: '200K ORD/S',
    badgeTone: 'accent',
    summary: `A heavy orderbook wave runs on-chain orderbook matching (~${PEAK_ORDERS_PER_SEC.toLocaleString()} orders/sec peak) and checks the state hash inside a single fast consensus round.`,
    watchFor:
      'Watch execution height climb alongside consensus rounds because the block has transactions, with every validator verifying the updated state hash.',
  },
  {
    id: 'timeout-jail',
    shortLabel: 'Timeout & Jail',
    name: 'Silent Leader, Timeout & Jail',
    badge: 'TIMEOUT + JAIL',
    badgeTone: 'danger',
    summary: `The proposer misses its block and fails validator health checks. More than 2/3 staked HYPE seals a timeout (illustrative ${TIMEOUT_ROUND_MS}ms ceiling) and votes to jail the unresponsive node out of the active 27 set with no auto-slashing.`,
    watchFor:
      'See the consensus round advance on timeout while execution height stays flat (0 transactions) and the silent validator is jailed until it self-unjails.',
  },
  {
    id: 'latency-adapt',
    shortLabel: 'Latency Adapt',
    name: 'Network Latency Spike (~250ms)',
    badge: '~250ms RTT',
    badgeTone: 'warning',
    summary: `Cross-region network latency stretches from ${ILLUSTRATIVE_RTT_MS}ms to ~83ms, smoothly expanding round time from ${OPTIMISTIC_ROUND_MS}ms to ${LATENCY_SPIKE_ROUND_MS}ms without tripping the ${TIMEOUT_ROUND_MS}ms timeout.`,
    watchFor:
      'Observe how consensus stretches smoothly to match real network speed and still finalizes without triggering a timeout.',
  },
  {
    id: 'hyperevm-dual',
    shortLabel: 'HyperEVM Dual',
    name: 'Dual Small (1s) + Big (60s) EVM',
    badge: '1s + 60s EVM',
    badgeTone: 'accent',
    summary: `Unified orderbook and EVM execution crosses a 60-second clock boundary, firing both a Small EVM block (${HYPEREVM_SMALL_BLOCK_MS / 1000}s / ${HYPEREVM_SMALL_BLOCK_GAS / 1_000_000}M gas) and a Big EVM block (${HYPEREVM_BIG_BLOCK_MS / 1000}s / ${HYPEREVM_BIG_BLOCK_GAS / 1_000_000}M gas) in one shared state.`,
    watchFor:
      'Inspect the bottom HyperEVM tiles lighting up together whenever the chain clock crosses a 60-second mark.',
  },
];

export const HYPERLIQUID_MODE_PROFILES: Readonly<
  Record<HyperliquidRoundMode, HyperliquidModeProfile>
> = {
  'optimistic-fast': {
    mode: 'optimistic-fast',
    networkRttMs: ILLUSTRATIVE_RTT_MS,
    stalled: false,
    timeoutMs: ILLUSTRATIVE_TIMEOUT_MS,
    realDurationMs: OPTIMISTIC_ROUND_MS,
    cadenceTag: `~${OPTIMISTIC_ROUND_MS}ms round · slow-mo`,
    childQcGap: 1,
    targetVoteStake: 81,
    targetHeartbeatStake: 100,
    targetJailStake: 0,
    txCount: 1_840,
    clobOrdersPerSec: 112_000,
    evmSmallGasUsedM: 1.4,
    evmBigGasUsedM: 0,
    note: `Fast ~${OPTIMISTIC_ROUND_MS}ms round with no slot wait: > 2/3 staked HYPE approves immediately, and two consecutive validator confirmations permanently lock the block.`,
    keeperCallout: `~${OPTIMISTIC_ROUND_MS}ms validator approval! Two consecutive confirmations permanently locked the block with zero reorgs.`,
  },
  'clob-burst': {
    mode: 'clob-burst',
    networkRttMs: ILLUSTRATIVE_RTT_MS,
    stalled: false,
    timeoutMs: ILLUSTRATIVE_TIMEOUT_MS,
    realDurationMs: OPTIMISTIC_ROUND_MS,
    cadenceTag: `~${OPTIMISTIC_ROUND_MS}ms CLOB burst · slow-mo`,
    childQcGap: 1,
    targetVoteStake: 81,
    targetHeartbeatStake: 100,
    targetJailStake: 0,
    txCount: 10_800,
    clobOrdersPerSec: PEAK_ORDERS_PER_SEC,
    evmSmallGasUsedM: 2.2,
    evmBigGasUsedM: 0,
    note: `On-chain orderbook wave (~${PEAK_ORDERS_PER_SEC.toLocaleString()} orders/sec peak) runs on-chain orderbook matching and checks the state hash while keeping ~${OPTIMISTIC_ROUND_MS}ms finality.`,
    keeperCallout:
      '200k orders/sec orderbook wave matched on-chain and verified by the state hash!',
  },
  'timeout-jail': {
    mode: 'timeout-jail',
    networkRttMs: ILLUSTRATIVE_RTT_MS,
    stalled: true,
    timeoutMs: ILLUSTRATIVE_TIMEOUT_MS,
    realDurationMs: TIMEOUT_ROUND_MS,
    cadenceTag: `${TIMEOUT_ROUND_MS}ms TC · slow-mo`,
    childQcGap: 2,
    targetVoteStake: 69,
    targetHeartbeatStake: 69,
    targetJailStake: 69,
    txCount: 0,
    clobOrdersPerSec: 0,
    evmSmallGasUsedM: 0,
    evmBigGasUsedM: 0,
    note: `Leader missed its proposal and failed validator health checks; > 2/3 staked HYPE sealed a timeout (illustrative ${TIMEOUT_ROUND_MS}ms ceiling) and jailed the node until self-unjail. Empty round leaves execution height unchanged.`,
    keeperCallout:
      'Validator health check failed! > 2/3 stake sealed a timeout and jailed the unresponsive node (no auto-slash).',
  },
  'latency-adapt': {
    mode: 'latency-adapt',
    networkRttMs: ILLUSTRATIVE_SPIKE_RTT_MS,
    stalled: false,
    timeoutMs: ILLUSTRATIVE_TIMEOUT_MS,
    realDurationMs: LATENCY_SPIKE_ROUND_MS,
    cadenceTag: `~${LATENCY_SPIKE_ROUND_MS}ms RTT spike · slow-mo`,
    childQcGap: 1,
    targetVoteStake: 77,
    targetHeartbeatStake: 100,
    targetJailStake: 0,
    txCount: 2_650,
    clobOrdersPerSec: 68_000,
    evmSmallGasUsedM: 1.8,
    evmBigGasUsedM: 0,
    note: `Cross-region lag lifts average round-trip time to ~83ms; consensus stretches smoothly to ~${LATENCY_SPIKE_ROUND_MS}ms without hitting the ${TIMEOUT_ROUND_MS}ms timeout.`,
    keeperCallout: `Network latency jumped to ~83ms -> round stretched smoothly to ~${LATENCY_SPIKE_ROUND_MS}ms without timing out!`,
  },
  'hyperevm-dual': {
    mode: 'hyperevm-dual',
    networkRttMs: ILLUSTRATIVE_RTT_MS,
    stalled: false,
    timeoutMs: ILLUSTRATIVE_TIMEOUT_MS,
    realDurationMs: OPTIMISTIC_ROUND_MS,
    cadenceTag: `~${OPTIMISTIC_ROUND_MS}ms · 1s+60s EVM`,
    childQcGap: 1,
    targetVoteStake: 81,
    targetHeartbeatStake: 100,
    targetJailStake: 0,
    txCount: 4_320,
    clobOrdersPerSec: 134_000,
    evmSmallGasUsedM: 2.7,
    evmBigGasUsedM: 24.6,
    note:
      'Chain clock crosses a 60-second boundary: unified consensus commits both a Small EVM block (1s / 3M gas) and an opt-in Big EVM block (60s / 30M gas) together.',
    keeperCallout:
      '60s mark crossed! Both Small (3M gas) and Big (30M gas) HyperEVM blocks ran in one shared state.',
  },
};

const LIVE_LOOP_CYCLE: readonly HyperliquidRoundMode[] = [
  'optimistic-fast',
  'clob-burst',
  'hyperevm-dual',
  'latency-adapt',
  'optimistic-fast',
  'timeout-jail',
  'optimistic-fast',
  'clob-burst',
];

export function isHyperliquidScenarioId(
  value: string,
): value is HyperliquidScenarioId {
  return HYPERLIQUID_SCENARIOS.some((scenario) => scenario.id === value);
}

export function resolveHyperliquidModeForRound(
  scenarioId: HyperliquidScenarioId,
  cycleIndex: number,
): HyperliquidRoundMode {
  if (scenarioId !== 'live-loop') {
    return scenarioId;
  }
  const normalized =
    ((cycleIndex % LIVE_LOOP_CYCLE.length) + LIVE_LOOP_CYCLE.length) %
    LIVE_LOOP_CYCLE.length;
  return LIVE_LOOP_CYCLE[normalized] ?? 'optimistic-fast';
}
