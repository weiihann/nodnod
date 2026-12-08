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
      'Continuous optimistically responsive HyperBFT rounds cycling through ~54ms HotStuff-2 commits, 200k orders/sec CLOB bursts, WAN latency spikes, Timeout + Heartbeat jailing, and dual HyperEVM block boundaries.',
    watchFor:
      'Notice consensus rounds advancing immediately on > 2/3 Qc without fixed slot waits, while execution height stays flat on empty Tc rounds.',
  },
  {
    id: 'optimistic-fast',
    shortLabel: '~54ms Fast QC',
    name: 'Optimistic 2-Chain Commit',
    badge: '~54ms QC',
    badgeTone: 'positive',
    summary: `No fixed slot timer: stake-weighted leader emits BlockPropose and > 2/3 BlockVote seals Qc in ~${AVG_ROUND_MS}ms. Consecutive ChildQcCommitProof + GrandchildQcCommitProof lock CertifiedTwoChainCommit with zero reorg.`,
    watchFor:
      'Track B(r-2) committing deterministically the moment ChildQc(r-1) and GrandchildQc(r) form consecutively.',
  },
  {
    id: 'clob-burst',
    shortLabel: 'CLOB Burst',
    name: 'On-Chain CLOB 200k Orders/s',
    badge: '200K ORD/S',
    badgeTone: 'accent',
    summary: `Heavy orderbook burst runs begin_block -> price-time CLOB matching (~${PEAK_ORDERS_PER_SEC.toLocaleString()} orders/sec capacity) -> LtHash VoteAppHashAction inside a single responsive HyperBFT round.`,
    watchFor:
      'Watch execution height increment alongside consensus round because txCount > 0, with LtHash state commitment voted in lockstep.',
  },
  {
    id: 'timeout-jail',
    shortLabel: 'Timeout & Jail',
    name: 'Leader Stall, Tc & Heartbeat Jail',
    badge: 'TC + JAIL',
    badgeTone: 'danger',
    summary: `Proposer misses BlockPropose and Heartbeat / HeartbeatAck probes spike validator_latency_ema. > 2/3 stake seals Tc (illustrative ${TIMEOUT_ROUND_MS}ms ceiling) and votes to jail the peer out of the active 27 set (no auto-slashing).`,
    watchFor:
      'See consensus round increment on Tc while execution height remains unchanged (txCount === 0) and the stalled validator is jailed until self-unjail.',
  },
  {
    id: 'latency-adapt',
    shortLabel: 'Latency Adapt',
    name: 'WAN Latency Spike (~250ms)',
    badge: '~250ms RTT',
    badgeTone: 'warning',
    summary: `Cross-region RTT stretches from ${ILLUSTRATIVE_RTT_MS}ms to ~83ms, expanding round duration linearly from ${OPTIMISTIC_ROUND_MS}ms to ${LATENCY_SPIKE_ROUND_MS}ms without tripping the ${TIMEOUT_ROUND_MS}ms Tc timer.`,
    watchFor:
      'Observe how optimistic responsiveness stretches smoothly to match real network RTT and still commits without a view-change timeout.',
  },
  {
    id: 'hyperevm-dual',
    shortLabel: 'HyperEVM Dual',
    name: 'Dual Small (1s) + Big (60s) EVM',
    badge: '1s + 60s EVM',
    badgeTone: 'accent',
    summary: `Unified HyperCore + HyperEVM (revm) crosses an l1_block_time boundary triggering both a Small EVM block (${HYPEREVM_SMALL_BLOCK_MS / 1000}s / ${HYPEREVM_SMALL_BLOCK_GAS / 1_000_000}M gas) and a Big EVM block (${HYPEREVM_BIG_BLOCK_MS / 1000}s / ${HYPEREVM_BIG_BLOCK_GAS / 1_000_000}M gas, usingBigBlocks: true).`,
    watchFor:
      'Inspect the bottom HyperEVM cells lighting up simultaneously when l1_block_time crosses a 60,000ms multiple.',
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
    note: `Optimistically responsive ~${OPTIMISTIC_ROUND_MS}ms round: > 2/3 BlockVote seals Qc immediately with no slot timer; consecutive ChildQc + GrandchildQc locks CertifiedTwoChainCommit.`,
    keeperCallout: `~${OPTIMISTIC_ROUND_MS}ms responsive Qc! Consecutive 2-chain proof committed with zero reorg.`,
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
    note: `On-chain CLOB surge (~${PEAK_ORDERS_PER_SEC.toLocaleString()} orders/sec peak) executes begin_block -> matching -> LtHash VoteAppHashAction while keeping ~${OPTIMISTIC_ROUND_MS}ms finality.`,
    keeperCallout:
      '200k orders/sec CLOB wave matched on-chain and committed via LtHash!',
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
    note: `Leader missed BlockPropose & HeartbeatAck; > 2/3 stake seals Tc (illustrative ${TIMEOUT_ROUND_MS}ms ceiling) and jails peer until self-unjail (no auto-slashing). Empty round leaves execution height unchanged.`,
    keeperCallout:
      'Heartbeat EMA spiked! > 2/3 sealed Tc and jailed the silent validator (no auto-slash).',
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
    note: `WAN jitter raises validator_latency_ema to ~83ms RTT; optimistic responsiveness stretches the round linearly to ~${LATENCY_SPIKE_ROUND_MS}ms without hitting the ${TIMEOUT_ROUND_MS}ms Tc timeout.`,
    keeperCallout: `Network RTT spiked to ~83ms -> round stretched smoothly to ~${LATENCY_SPIKE_ROUND_MS}ms without timing out!`,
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
      'l1_block_time crosses a 60,000ms boundary: unified HyperBFT + revm commits both a Small EVM block (1s / 3M gas) and a Big EVM block (60s / 30M gas, usingBigBlocks: true).',
    keeperCallout:
      '60s boundary crossed! Both Small (3M gas) and Big (30M gas) HyperEVM blocks triggered in one state.',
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
