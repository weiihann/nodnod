import { describe, expect, it } from 'vitest';
import {
  ACTIVE_VALIDATOR_SET_SIZE,
  AVG_ROUND_MS,
  EPOCH_APPROX_MINUTES,
  EPOCH_ROUNDS,
  HYPEREVM_BIG_BLOCK_GAS,
  HYPEREVM_BIG_BLOCK_MS,
  HYPEREVM_SMALL_BLOCK_GAS,
  HYPEREVM_SMALL_BLOCK_MS,
  HYPERLIQUID_ACCENT,
  HYPERLIQUID_GUIDE,
  HYPERLIQUID_NODE_BUILD,
  HYPERLIQUID_REFS,
  HYPERLIQUID_SCENARIOS,
  HYPERLIQUID_SPEC,
  HYPERLIQUID_VALIDATORS,
  ILLUSTRATIVE_RTT_MS,
  ILLUSTRATIVE_SPIKE_RTT_MS,
  ILLUSTRATIVE_TIMEOUT_MS,
  MEDIAN_E2E_LATENCY_MS,
  P99_E2E_LATENCY_MS,
  PEAK_ORDERS_PER_SEC,
  SELF_DELEGATION_HYPE,
  VISUAL_DURATION_MS,
  HyperliquidSimulation,
  computeResponsiveRoundMs,
  createHyperliquidEngine,
  evaluateHeartbeatJail,
  evaluateTwoChainCommit,
  hasHyperQuorum,
  hyperQuorumThreshold,
  nextExecutionHeight,
  triggeredHyperEvmBlocks,
  type HyperliquidScenarioId,
} from '../src/chains/hyperliquid/index.ts';
import type { ProtocolEvent } from '../src/core/protocol.ts';

describe('Hyperliquid HyperBFT verified constants and transparency', () => {
  it('encodes verified Hyperliquid mainnet parameters, validators, and seafoam accent', () => {
    expect(ACTIVE_VALIDATOR_SET_SIZE).toBe(27);
    expect(SELF_DELEGATION_HYPE).toBe(10_000);
    expect(EPOCH_ROUNDS).toBe(100_000);
    expect(EPOCH_APPROX_MINUTES).toBe(90);
    expect(AVG_ROUND_MS).toBe(54);
    expect(MEDIAN_E2E_LATENCY_MS).toBe(200);
    expect(P99_E2E_LATENCY_MS).toBe(900);
    expect(PEAK_ORDERS_PER_SEC).toBe(200_000);
    expect(HYPEREVM_SMALL_BLOCK_MS).toBe(1_000);
    expect(HYPEREVM_SMALL_BLOCK_GAS).toBe(3_000_000);
    expect(HYPEREVM_BIG_BLOCK_MS).toBe(60_000);
    expect(HYPEREVM_BIG_BLOCK_GAS).toBe(30_000_000);
    expect(VISUAL_DURATION_MS).toBe(8_000);

    expect(HYPERLIQUID_VALIDATORS.map((v) => v.name)).toEqual([
      'PurrCore',
      'HypeVal',
      'ClobNode',
      'MintGuard',
    ]);
    expect(
      HYPERLIQUID_VALIDATORS.reduce((sum, v) => sum + v.stake, 0),
    ).toBe(100);

    expect(HYPERLIQUID_ACCENT).toEqual({
      primaryLight: '#157A6E',
      primaryDark: '#7AE6D8',
      softLight: '#DCF5F1',
      softDark: '#173A38',
    });
  });

  it('documents closed-source hl-node transparency and pins binary-observed & doc references', () => {
    expect(HYPERLIQUID_GUIDE.deepDiveBody.toLowerCase()).toContain(
      'closed-source',
    );
    expect(
      HYPERLIQUID_SPEC.notes.some((note) =>
        note.summary.toLowerCase().includes('closed-source'),
      ),
    ).toBe(true);

    expect(HYPERLIQUID_REFS.twoChainCommit.commit).toBe(HYPERLIQUID_NODE_BUILD);
    expect(HYPERLIQUID_REFS.twoChainCommit.symbol).toBe(
      'CertifiedTwoChainCommit',
    );
    expect(HYPERLIQUID_REFS.childQcProof.symbol).toBe('ChildQcCommitProof');
    expect(HYPERLIQUID_REFS.grandchildQcProof.symbol).toBe(
      'GrandchildQcCommitProof',
    );
    expect(HYPERLIQUID_REFS.latencyEma.symbol).toBe('validator_latency_ema');

    for (const ref of Object.values(HYPERLIQUID_REFS)) {
      expect(ref.repo.length).toBeGreaterThan(0);
      expect(ref.file.length).toBeGreaterThan(0);
      expect(ref.symbol.length).toBeGreaterThan(0);
    }
  });
});

describe('Hyperliquid HyperBFT pure protocol rules', () => {
  it('enforces strictly > 2/3 stake quorum (66 fails, 67 passes of 100)', () => {
    expect(hyperQuorumThreshold(100)).toBe(67);
    expect(hasHyperQuorum(66, 100)).toBe(false);
    expect(hasHyperQuorum(67, 100)).toBe(true);
    expect(hasHyperQuorum(100, 100)).toBe(true);

    expect(hasHyperQuorum(2, 3)).toBe(false);
    expect(hasHyperQuorum(3, 3)).toBe(true);
    expect(hasHyperQuorum(18, 27)).toBe(false);
    expect(hasHyperQuorum(19, 27)).toBe(true);
    expect(hasHyperQuorum(1, 0)).toBe(false);
    expect(hasHyperQuorum(50, -10)).toBe(false);
  });

  it('commits B(childQcRound - 1) iff grandchildQcRound === childQcRound + 1 and childParentQcRound === childQcRound - 1', () => {
    expect(evaluateTwoChainCommit(10, 11)).toBe(9);
    expect(evaluateTwoChainCommit(10, 11, 9)).toBe(9);
    expect(evaluateTwoChainCommit(10, 11, 8)).toBeNull();
    expect(evaluateTwoChainCommit(1, 2)).toBe(0);
    expect(evaluateTwoChainCommit(10, 12)).toBeNull();
    expect(evaluateTwoChainCommit(10, 10)).toBeNull();
    expect(evaluateTwoChainCommit(11, 10)).toBeNull();
    expect(evaluateTwoChainCommit(0, 1)).toBeNull();
  });

  it('scales responsive round time linearly with RTT and hits timeout when stalled', () => {
    const fastMs = computeResponsiveRoundMs(
      ILLUSTRATIVE_RTT_MS,
      false,
      ILLUSTRATIVE_TIMEOUT_MS,
    );
    const doubledMs = computeResponsiveRoundMs(
      ILLUSTRATIVE_RTT_MS * 2,
      false,
      ILLUSTRATIVE_TIMEOUT_MS,
    );
    const spikeMs = computeResponsiveRoundMs(
      ILLUSTRATIVE_SPIKE_RTT_MS,
      false,
      ILLUSTRATIVE_TIMEOUT_MS,
    );
    const cappedMs = computeResponsiveRoundMs(
      200,
      false,
      ILLUSTRATIVE_TIMEOUT_MS,
    );
    const stalledMs = computeResponsiveRoundMs(
      ILLUSTRATIVE_RTT_MS,
      true,
      ILLUSTRATIVE_TIMEOUT_MS,
    );

    expect(fastMs).toBe(54);
    expect(doubledMs).toBe(fastMs * 2);
    expect(spikeMs).toBe(250);
    expect(cappedMs).toBe(ILLUSTRATIVE_TIMEOUT_MS);
    expect(stalledMs).toBe(ILLUSTRATIVE_TIMEOUT_MS);
    expect(computeResponsiveRoundMs(0, false, 350)).toBe(0);
  });

  it('increments execution height only when txCount > 0', () => {
    expect(nextExecutionHeight(500, 0)).toBe(500);
    expect(nextExecutionHeight(500, -5)).toBe(500);
    expect(nextExecutionHeight(500, 1)).toBe(501);
    expect(nextExecutionHeight(500, 10_800)).toBe(501);
  });

  it('evaluates heartbeat jailing using strictly > 2/3 stake quorum', () => {
    expect(evaluateHeartbeatJail(66, 100)).toBe(false);
    expect(evaluateHeartbeatJail(67, 100)).toBe(true);
    expect(evaluateHeartbeatJail(18, 27)).toBe(false);
    expect(evaluateHeartbeatJail(19, 27)).toBe(true);
    expect(evaluateHeartbeatJail(0, 0)).toBe(false);
  });

  it('triggers Small (1s) and Big (60s) HyperEVM blocks at exact l1_block_time boundaries', () => {
    expect(triggeredHyperEvmBlocks(100, 154)).toEqual({
      smallBlock: false,
      bigBlock: false,
    });
    expect(triggeredHyperEvmBlocks(950, 1_004)).toEqual({
      smallBlock: true,
      bigBlock: false,
    });
    expect(triggeredHyperEvmBlocks(999, 1_000)).toEqual({
      smallBlock: true,
      bigBlock: false,
    });
    expect(triggeredHyperEvmBlocks(1_000, 1_054)).toEqual({
      smallBlock: false,
      bigBlock: false,
    });
    expect(triggeredHyperEvmBlocks(59_960, 60_014)).toEqual({
      smallBlock: true,
      bigBlock: true,
    });
    expect(triggeredHyperEvmBlocks(59_999, 60_000)).toEqual({
      smallBlock: true,
      bigBlock: true,
    });
    expect(triggeredHyperEvmBlocks(119_980, 120_034)).toEqual({
      smallBlock: true,
      bigBlock: true,
    });
    expect(triggeredHyperEvmBlocks(60_000, 60_000)).toEqual({
      smallBlock: false,
      bigBlock: false,
    });
    expect(triggeredHyperEvmBlocks(60_050, 59_990)).toEqual({
      smallBlock: false,
      bigBlock: false,
    });
  });
});

describe('HyperliquidSimulation ProtocolEngine across all 6 scenarios', () => {
  const allScenarioIds: readonly HyperliquidScenarioId[] = [
    'live-loop',
    'optimistic-fast',
    'clob-burst',
    'timeout-jail',
    'latency-adapt',
    'hyperevm-dual',
  ];

  it('registers all 6 HyperBFT scenarios and runs deterministically for identical seeds', () => {
    expect(HYPERLIQUID_SCENARIOS.map((s) => s.id)).toEqual(allScenarioIds);

    const engineA = createHyperliquidEngine('optimistic-fast', 999);
    const engineB = createHyperliquidEngine('optimistic-fast', 999);

    expect(engineA).toBeInstanceOf(HyperliquidSimulation);
    expect(engineA.chainId).toBe('hyperliquid-bft');

    const stepA = engineA.step(5_500);
    const stepB = engineB.step(5_500);
    expect(stepA).toEqual(stepB);
  });

  it('emits valid ProtocolFrame and inspectables on every node across all 6 scenarios', () => {
    const engine = createHyperliquidEngine('live-loop', 999);

    for (const scenarioId of allScenarioIds) {
      const startFrame = engine.setScenario(scenarioId);
      expect(startFrame.chainId).toBe('hyperliquid-bft');
      expect(startFrame.mascotSpecies).toBe('cat');
      expect(startFrame.accent).toEqual(HYPERLIQUID_ACCENT);
      expect(startFrame.scenarioId).toBe(scenarioId);
      expect(startFrame.visualDurationMs).toBe(VISUAL_DURATION_MS);
      expect(startFrame.phases).toHaveLength(4);
      expect(startFrame.producers).toHaveLength(4);
      expect(startFrame.tier3.graphNodes.length).toBeGreaterThanOrEqual(4);
      expect(startFrame.tier4.ribbon.length).toBeGreaterThanOrEqual(4);
      expect(startFrame.tier4.footerCells).toHaveLength(4);

      const midFrame = engine.seek(4_200);
      expect(midFrame.activePhaseIndex).toBe(2);
      expect(midFrame.flyingPackets.length).toBeGreaterThan(0);

      for (const producer of midFrame.producers) {
        expect(producer.inspect.id.length).toBeGreaterThan(0);
        expect(producer.inspect.references.length).toBeGreaterThan(0);
      }
      expect(midFrame.voters.inspect.references.length).toBeGreaterThan(0);
      expect(midFrame.tier1.inspect.references.length).toBeGreaterThan(0);
      expect(midFrame.tier2.inspect.references.length).toBeGreaterThan(0);
      expect(midFrame.tier3.inspect.references.length).toBeGreaterThan(0);

      for (const node of midFrame.tier3.graphNodes) {
        expect(node.inspect.id.length).toBeGreaterThan(0);
        expect(node.inspect.references.length).toBeGreaterThan(0);
      }
      for (const block of midFrame.tier4.ribbon) {
        expect(block.inspect.id.length).toBeGreaterThan(0);
        expect(block.inspect.references.length).toBeGreaterThan(0);
      }
      for (const cell of midFrame.tier4.footerCells) {
        expect(cell.pips).toHaveLength(3);
        expect(cell.inspect.references.length).toBeGreaterThan(0);
      }
    }
  });

  it('commits optimistically in ~54ms and advances both round and height in optimistic-fast', () => {
    const engine = createHyperliquidEngine('optimistic-fast', 999);
    const startRound = engine.getRound();
    const startHeight = engine.getExecutionHeight();
    const collected: ProtocolEvent[] = [];

    for (let i = 0; i < 16; i += 1) {
      const res = engine.step(500);
      collected.push(...res.events);
    }

    expect(collected.some((e) => e.kind === 'PROPOSAL')).toBe(true);
    expect(collected.some((e) => e.kind === 'QUORUM')).toBe(true);
    expect(collected.some((e) => e.kind === 'FINALIZED')).toBe(true);
    expect(engine.getRound()).toBe(startRound + 1);
    expect(engine.getExecutionHeight()).toBe(startHeight + 1);

    const lateFrame = engine.seek(7_400);
    expect(lateFrame.realTimeDisplay).toContain('/ 54ms');
    expect(lateFrame.realCadenceTag).toContain('~54ms');
    expect(lateFrame.tier3.sealLabel).toBe('2-CHN');
  });

  it('processes 200k orders/sec CLOB burst with LtHash in clob-burst', () => {
    const engine = createHyperliquidEngine('clob-burst', 999);
    const startHeight = engine.getExecutionHeight();
    const collected: ProtocolEvent[] = [];

    for (let i = 0; i < 16; i += 1) {
      const res = engine.step(500);
      collected.push(...res.events);
    }

    const lateFrame = engine.seek(7_400);
    expect(lateFrame.tier1.cardHeadline).toContain('200,000 orders/s');
    expect(lateFrame.tier1.cardFooter).toContain('LtHash');
    expect(lateFrame.tier3.sealLabel).toBe('2-CHN');
    expect(engine.getExecutionHeight()).toBe(startHeight + 1);
    expect(collected.some((e) => e.kind === 'FINALIZED')).toBe(true);
  });

  it('advances round without incrementing execution height and jails stalled validator in timeout-jail', () => {
    const engine = createHyperliquidEngine('timeout-jail', 999);
    const startRound = engine.getRound();
    const startHeight = engine.getExecutionHeight();
    const collected: ProtocolEvent[] = [];

    for (let i = 0; i < 15; i += 1) {
      const res = engine.step(500);
      collected.push(...res.events);
    }

    const lateFrame = engine.getFrame();
    expect(lateFrame.realTimeDisplay).toContain(
      `/ ${ILLUSTRATIVE_TIMEOUT_MS}ms`,
    );
    expect(lateFrame.tier2.parcelState).toBe('withheld');
    expect(lateFrame.tier3.sealLabel).toBe('JAIL');
    expect(lateFrame.epochLabel).toContain('26/27 Val');
    expect(lateFrame.tier4.ribbon.at(-1)?.isSplitEmpty).toBe(true);
    expect(collected.some((e) => e.kind === 'FAULT')).toBe(true);
    expect(collected.some((e) => e.kind === 'TIMEOUT')).toBe(true);
    expect(collected.some((e) => e.kind === 'FINALIZED')).toBe(false);

    engine.advanceRound();
    expect(engine.getRound()).toBe(startRound + 1);
    expect(engine.getExecutionHeight()).toBe(startHeight);
    expect(engine.getJailedValidatorIndex()).not.toBeNull();
  });

  it('stretches responsive round to ~250ms without timing out in latency-adapt', () => {
    const engine = createHyperliquidEngine('latency-adapt', 999);
    const startHeight = engine.getExecutionHeight();
    const collected: ProtocolEvent[] = [];

    for (let i = 0; i < 15; i += 1) {
      const res = engine.step(500);
      collected.push(...res.events);
    }

    const lateFrame = engine.getFrame();
    expect(lateFrame.realTimeDisplay).toContain('/ 250ms');
    expect(lateFrame.tier3.sealLabel).toBe('2-CHN');
    expect(collected.some((e) => e.kind === 'TIMEOUT')).toBe(false);
    expect(collected.some((e) => e.kind === 'FINALIZED')).toBe(true);

    engine.advanceRound();
    expect(engine.getExecutionHeight()).toBe(startHeight + 1);
  });

  it('triggers both Small (1s / 3M) and Big (60s / 30M) HyperEVM blocks in hyperevm-dual', () => {
    const engine = createHyperliquidEngine('hyperevm-dual', 999);
    const lateFrame = engine.seek(7_400);

    expect(lateFrame.tier3.sealLabel).toBe('DUAL');
    expect(lateFrame.tier4.footerCells[0]?.badge).toBe('1s FIRED');
    expect(lateFrame.tier4.footerCells[1]?.badge).toBe('60s FIRED');
    expect(lateFrame.tier4.footerCells[1]?.meta).toContain('usingBigBlocks');
  });

  it('cycles across all live-loop modes including empty Tc height flatline and post-Tc gap recovery', () => {
    const engine = createHyperliquidEngine('live-loop', 999);

    engine.seek(5_500);
    const afterSeekStep = engine.step(200);
    expect(afterSeekStep.events).toHaveLength(0);

    const seenSeals = new Set<string>();
    const startRound = engine.getRound();
    const startHeight = engine.getExecutionHeight();

    for (let roundIdx = 0; roundIdx < 8; roundIdx += 1) {
      const lateFrame = engine.seek(7_400);
      seenSeals.add(lateFrame.tier3.sealLabel);
      engine.advanceRound();
    }

    expect(engine.getRound()).toBe(startRound + 8);
    expect(engine.getExecutionHeight()).toBe(startHeight + 7);
    expect(seenSeals.has('2-CHN')).toBe(true);
    expect(seenSeals.has('DUAL')).toBe(true);
    expect(seenSeals.has('JAIL')).toBe(true);
    expect(seenSeals.has('GAP QC')).toBe(true);
  });

  it('keeps producer, voter, and tier inspectable IDs stable across round rollovers', () => {
    const engine = createHyperliquidEngine('live-loop', 999);
    const frameA = engine.getFrame();
    engine.advanceRound();
    const frameB = engine.getFrame();

    expect(frameA.producers.map((p) => p.inspect.id)).toEqual([
      'hl-validator-purr-core',
      'hl-validator-hype-val',
      'hl-validator-clob-node',
      'hl-validator-mint-guard',
    ]);
    expect(frameB.producers.map((p) => p.inspect.id)).toEqual(
      frameA.producers.map((p) => p.inspect.id),
    );
    expect(frameA.voters.inspect.id).toBe('hl-voters');
    expect(frameB.voters.inspect.id).toBe('hl-voters');
    expect(frameA.tier1.inspect.id).toBe('hl-tier1');
    expect(frameB.tier1.inspect.id).toBe('hl-tier1');
    expect(frameA.tier2.inspect.id).toBe('hl-tier2');
    expect(frameB.tier2.inspect.id).toBe('hl-tier2');
    expect(frameA.tier3.inspect.id).toBe('hl-tier3');
    expect(frameB.tier3.inspect.id).toBe('hl-tier3');
  });

  it('never commits or finalizes a Tc timeout round after advancing live-loop past timeout-jail', () => {
    const engine = createHyperliquidEngine('live-loop', 999);
    const tcRounds = new Set<number>();
    const finalizedEvents: ProtocolEvent[] = [];

    for (let roundIdx = 0; roundIdx < 12; roundIdx += 1) {
      const roundNum = engine.getRound();
      const lateFrame = engine.seek(7_400);
      if (lateFrame.tier3.sealLabel === 'JAIL') {
        tcRounds.add(roundNum);
      }

      const commitRow = lateFrame.tier3.inspect.rows.find(
        (row) => row.label === 'CertifiedTwoChainCommit',
      );
      for (const tcRound of tcRounds) {
        expect(commitRow?.value).not.toContain(`B(${tcRound})`);
      }

      const stepRes = engine.advanceRound();
      for (const ev of stepRes.events) {
        if (ev.kind === 'FINALIZED') {
          finalizedEvents.push(ev);
        }
      }
    }

    expect(tcRounds.size).toBeGreaterThan(0);
    for (const tcRound of tcRounds) {
      for (const ev of finalizedEvents) {
        expect(ev.callout).not.toContain(`B(${tcRound})`);
      }
    }
  });
});
