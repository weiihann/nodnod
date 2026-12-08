import { describe, expect, it } from 'vitest';
import {
  LANE_BLOCK_INTERVAL_MS,
  MAX_LANE_RANGE_IN_PROPOSAL,
  MAX_VALIDATORS,
  MIN_ROAD_BLOCK_INTERVAL_MS,
  PROPOSAL_TIMEOUT_MS,
  SEI_ACCENT,
  SEI_COMMIT,
  SEI_REFS,
  SEI_REPO,
  SEI_SCENARIOS,
  SEI_VALIDATORS,
  SeiSimulation,
  TARGET_GIGAGAS_PER_SEC,
  TOTAL_COMMITTEE_WEIGHT,
  VIEW_TIMEOUT_MS,
  VISUAL_DURATION_MS,
  canFastCommitPaper,
  clampLaneRange,
  createSeiEngine,
  cutBftQuorum,
  faultyStake,
  hasCutBftQuorum,
  hasLanePoaQuorum,
  lanePoaQuorum,
  mergeLanesByTipPriority,
  type LaneMergeInput,
  type SeiScenarioId,
} from '../src/chains/sei/index.ts';
import type { ProtocolEvent } from '../src/core/protocol.ts';

describe('Sei Giga Autobahn authoritative constants', () => {
  it('matches sei-protocol/sei-chain@99c7be78 parameters and mascot accent', () => {
    expect(MAX_VALIDATORS).toBe(100);
    expect(LANE_BLOCK_INTERVAL_MS).toBe(150);
    expect(MIN_ROAD_BLOCK_INTERVAL_MS).toBe(200);
    expect(VIEW_TIMEOUT_MS).toBe(1_500);
    expect(PROPOSAL_TIMEOUT_MS).toBe(1_500);
    expect(MAX_LANE_RANGE_IN_PROPOSAL).toBe(10);
    expect(TARGET_GIGAGAS_PER_SEC).toBe(5);
    expect(VISUAL_DURATION_MS).toBe(8_000);
    expect(TOTAL_COMMITTEE_WEIGHT).toBe(100);
    expect(SEI_VALIDATORS.map((v) => v.name)).toEqual([
      'SeiyanPanda',
      'GigaLane',
      'AutobahnRed',
      'TurboCut',
    ]);
    expect(SEI_ACCENT).toEqual({
      primaryLight: '#B33B54',
      primaryDark: '#F59BAA',
      softLight: '#FCE6EB',
      softDark: '#47212A',
    });
  });

  it('pins all client references to sei-protocol/sei-chain @ 99c7be78 with exact lines', () => {
    for (const ref of Object.values(SEI_REFS)) {
      expect(ref.repo).toBe(SEI_REPO);
      expect(ref.commit).toBe(SEI_COMMIT);
      expect(ref.file.length).toBeGreaterThan(0);
      expect(ref.symbol.length).toBeGreaterThan(0);
    }
    expect(SEI_REFS.maxValidators.file).toBe(
      'sei-tendermint/autobahn/types/committee.go',
    );
    expect(SEI_REFS.maxValidators.line).toBe(28);
    expect(SEI_REFS.laneQuorum.line).toBe(83);
    expect(SEI_REFS.maxLaneRange.file).toBe(
      'sei-tendermint/autobahn/types/road_block.go',
    );
    expect(SEI_REFS.maxLaneRange.line).toBe(17);
  });
});

describe('Sei Giga pure Autobahn protocol rules', () => {
  it('computes faultyStake and f+1 LaneQC PoA quorum (33 fails, 34 passes for n=100)', () => {
    expect(faultyStake(100)).toBe(33);
    expect(faultyStake(4)).toBe(1);
    expect(faultyStake(3)).toBe(0);
    expect(faultyStake(0)).toBe(0);

    expect(lanePoaQuorum(100)).toBe(34);
    expect(hasLanePoaQuorum(33, 100)).toBe(false);
    expect(hasLanePoaQuorum(34, 100)).toBe(true);
    expect(hasLanePoaQuorum(50, 100)).toBe(true);

    expect(lanePoaQuorum(4)).toBe(2);
    expect(hasLanePoaQuorum(1, 4)).toBe(false);
    expect(hasLanePoaQuorum(2, 4)).toBe(true);
    expect(hasLanePoaQuorum(1, 0)).toBe(false);
  });

  it('computes 2f+1 consensus cut quorum (66 fails, 67 passes for n=100)', () => {
    expect(cutBftQuorum(100)).toBe(67);
    expect(hasCutBftQuorum(66, 100)).toBe(false);
    expect(hasCutBftQuorum(67, 100)).toBe(true);
    expect(hasCutBftQuorum(100, 100)).toBe(true);

    expect(cutBftQuorum(4)).toBe(3);
    expect(hasCutBftQuorum(2, 4)).toBe(false);
    expect(hasCutBftQuorum(3, 4)).toBe(true);
    expect(hasCutBftQuorum(1, 0)).toBe(false);
  });

  it('checks SOSP Autobahn paper unanimous 3f+1 FastCommit (99 false, 100 true)', () => {
    expect(canFastCommitPaper(99, 100)).toBe(false);
    expect(canFastCommitPaper(100, 100)).toBe(true);
    expect(canFastCommitPaper(4, 4)).toBe(true);
    expect(canFastCommitPaper(3, 4)).toBe(false);
    expect(canFastCommitPaper(0, 0)).toBe(false);
  });

  it('clamps LaneRange [first, next) at MaxLaneRangeInProposal = 10 blocks per lane', () => {
    expect(clampLaneRange(10, 14)).toEqual({
      first: 10,
      next: 14,
      count: 4,
      clamped: false,
      backlogRemaining: 0,
    });
    expect(clampLaneRange(10, 20)).toEqual({
      first: 10,
      next: 20,
      count: 10,
      clamped: false,
      backlogRemaining: 0,
    });
    expect(clampLaneRange(10, 25)).toEqual({
      first: 10,
      next: 20,
      count: 10,
      clamped: true,
      backlogRemaining: 5,
    });
    expect(clampLaneRange(10, 8)).toEqual({
      first: 10,
      next: 10,
      count: 0,
      clamped: false,
      backlogRemaining: 0,
    });
  });

  it('merges lanes by descending max tip, tie-breaks ascending replicaIndex, preserves intra-lane order, and deduplicates cross-lane tx hashes', () => {
    const input: readonly LaneMergeInput[] = [
      {
        replicaIndex: 3,
        laneName: 'TurboCut',
        txs: [
          { hash: '0xdupA', tipGwei: 25 },
          { hash: '0xturbo1', tipGwei: 10 },
        ],
      },
      {
        replicaIndex: 2,
        laneName: 'AutobahnRed',
        txs: [
          { hash: '0xred1', tipGwei: 12 },
          { hash: '0xred2', tipGwei: 50 },
          { hash: '0xdupB', tipGwei: 5 },
        ],
      },
      {
        replicaIndex: 0,
        laneName: 'SeiyanPanda',
        txs: [
          { hash: '0xseiyan1', tipGwei: 8 },
          { hash: '0xdupA', tipGwei: 50 },
          { hash: '0xseiyan2', tipGwei: 3 },
        ],
      },
      {
        replicaIndex: 1,
        laneName: 'GigaLane',
        txs: [
          { hash: '0xdupB', tipGwei: 75 },
          { hash: '0xgiga2', tipGwei: 1 },
          { hash: '0xdupB', tipGwei: 40 },
        ],
      },
    ];

    const snapshotOrder = input.map((lane) => lane.replicaIndex);
    const result = mergeLanesByTipPriority(input);

    expect(input.map((lane) => lane.replicaIndex)).toEqual(snapshotOrder);

    expect(result.orderedLanes.map((l) => l.replicaIndex)).toEqual([
      1, 0, 2, 3,
    ]);
    expect(result.orderedLanes.map((l) => l.maxTipGwei)).toEqual([
      75, 50, 50, 25,
    ]);

    expect(result.orderedTxs.map((tx) => tx.hash)).toEqual([
      '0xdupB',
      '0xgiga2',
      '0xseiyan1',
      '0xdupA',
      '0xseiyan2',
      '0xred1',
      '0xred2',
      '0xturbo1',
    ]);

    expect(result.orderedTxs[0]?.sourceReplicaIndex).toBe(1);
    expect(result.orderedTxs[3]?.sourceReplicaIndex).toBe(0);
    expect(result.droppedDuplicateHashes).toEqual([
      '0xdupB',
      '0xdupB',
      '0xdupA',
    ]);
    expect(result.orderedLanes[0]).toMatchObject({
      replicaIndex: 1,
      includedCount: 2,
      duplicateCount: 1,
    });
    expect(result.orderedLanes[2]).toMatchObject({
      replicaIndex: 2,
      includedCount: 2,
      duplicateCount: 1,
    });
    expect(result.orderedLanes[3]).toMatchObject({
      replicaIndex: 3,
      includedCount: 1,
      duplicateCount: 1,
    });
  });
});

describe('SeiSimulation ProtocolEngine across all 6 scenarios', () => {
  const allScenarioIds: readonly SeiScenarioId[] = [
    'live-loop',
    'happy-lanes-cut',
    'two-phase-appqc',
    'stalled-cut-lanes-live',
    'straggler-no-poa',
    'backlog-tip-merge',
  ];

  it('registers all 6 Sei Giga scenarios and produces deterministic output', () => {
    expect(SEI_SCENARIOS.map((s) => s.id)).toEqual(allScenarioIds);

    const engineA = createSeiEngine('happy-lanes-cut', 1329);
    const engineB = createSeiEngine('happy-lanes-cut', 1329);

    expect(engineA).toBeInstanceOf(SeiSimulation);
    expect(engineA.chainId).toBe('sei-giga');

    expect(engineA.step(5_600)).toEqual(engineB.step(5_600));
  });

  it('populates complete ProtocolFrame structure and inspectables across all 6 scenarios', () => {
    const engine = createSeiEngine('live-loop', 1329);

    for (const scenarioId of allScenarioIds) {
      const startFrame = engine.setScenario(scenarioId);
      expect(startFrame.chainId).toBe('sei-giga');
      expect(startFrame.mascotSpecies).toBe('red-panda');
      expect(startFrame.accent).toEqual(SEI_ACCENT);
      expect(startFrame.scenarioId).toBe(scenarioId);
      expect(startFrame.visualDurationMs).toBe(VISUAL_DURATION_MS);
      expect(startFrame.phases).toHaveLength(4);
      expect(startFrame.producers).toHaveLength(4);
      expect(startFrame.tier3.graphNodes.length).toBeGreaterThanOrEqual(6);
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

  it('commits all 4 parallel lanes and surfaces paper 3f+1 FastCommit in happy-lanes-cut', () => {
    const engine = createSeiEngine('happy-lanes-cut', 1329);
    const startCut = engine.getCutHeight();
    const collected: ProtocolEvent[] = [];

    for (let i = 0; i < 15; i += 1) {
      collected.push(...engine.step(500).events);
    }

    const lateFrame = engine.getFrame();
    expect(lateFrame.realTimeDisplay).toContain('/ 250ms');
    expect(lateFrame.tier2.topMeter.thresholdPct).toBe(34);
    expect(lateFrame.tier2.bottomMeter.thresholdPct).toBe(67);
    expect(lateFrame.tier2.bottomMeter.fillPct).toBe(100);
    expect(lateFrame.tier3.sealLabel).toBe('FAST');
    expect(collected.some((e) => e.kind === 'PROPOSAL')).toBe(true);
    expect(collected.some((e) => e.kind === 'QUORUM')).toBe(true);
    expect(collected.some((e) => e.kind === 'FINALIZED')).toBe(true);

    engine.advanceRound();
    expect(engine.getCutHeight()).toBe(startCut + 1);
  });

  it('runs sei-chain 2-phase PrepareQC -> CommitQC and async AppQC in two-phase-appqc', () => {
    const engine = createSeiEngine('two-phase-appqc', 1329);
    const collected: ProtocolEvent[] = [];

    for (let i = 0; i < 15; i += 1) {
      collected.push(...engine.step(500).events);
    }

    const lateFrame = engine.getFrame();
    expect(lateFrame.realTimeDisplay).toContain('/ 350ms');
    expect(lateFrame.tier2.bottomMeter.fillPct).toBe(82);
    expect(lateFrame.tier3.sealLabel).toBe('APPQC');
    expect(collected.some((e) => e.callout.includes('2-phase PrepareQC -> CommitQC'))).toBe(true);
    expect(collected.some((e) => e.kind === 'FINALIZED')).toBe(true);
  });

  it('keeps all 4 parallel lanes advancing during a 1500ms Cut Leader stall without advancing cutHeight', () => {
    const engine = createSeiEngine('stalled-cut-lanes-live', 1329);
    const startCut = engine.getCutHeight();
    const startView = engine.getView();
    const startCommitted = engine.getLaneCommittedNext();
    const startTips = engine.getLaneCertifiedTips();
    const collected: ProtocolEvent[] = [];

    for (let i = 0; i < 15; i += 1) {
      collected.push(...engine.step(500).events);
    }

    const lateFrame = engine.getFrame();
    expect(lateFrame.realTimeDisplay).toContain('/ 1500ms');
    expect(lateFrame.tier1.sealLabel).toBe('LIVE');
    expect(lateFrame.tier2.parcelState).toBe('withheld');
    expect(lateFrame.tier3.sealLabel).toBe('TMOQC');
    expect(collected.some((e) => e.kind === 'FAULT')).toBe(true);
    expect(collected.some((e) => e.kind === 'TIMEOUT')).toBe(true);
    expect(collected.some((e) => e.kind === 'FINALIZED')).toBe(false);

    engine.advanceRound();
    expect(engine.getView()).toBe(startView + 1);
    expect(engine.getCutHeight()).toBe(startCut);
    expect(engine.getLaneCommittedNext()).toEqual(startCommitted);

    const endTips = engine.getLaneCertifiedTips();
    for (let i = 0; i < 4; i += 1) {
      expect(endTips[i]!).toBeGreaterThan(startTips[i]!);
    }
  });

  it('excludes TurboCut when below f+1 PoA (28 < 34) while finalizing the other 3 lanes in straggler-no-poa', () => {
    const engine = createSeiEngine('straggler-no-poa', 1329);
    const startCommitted = engine.getLaneCommittedNext();
    const collected: ProtocolEvent[] = [];

    for (let i = 0; i < 15; i += 1) {
      collected.push(...engine.step(500).events);
    }

    const lateFrame = engine.getFrame();
    expect(lateFrame.tier1.sealLabel).toBe('3/4 OK');
    expect(lateFrame.tier2.topMeter.fillPct).toBe(28);
    expect(lateFrame.tier3.sealLabel).toBe('3/4 OK');
    expect(
      lateFrame.tier3.graphNodes.some(
        (node) => node.label.includes('NO PoA') && node.isOrphaned,
      ),
    ).toBe(true);
    expect(collected.some((e) => e.kind === 'FAULT')).toBe(true);
    expect(collected.some((e) => e.kind === 'FINALIZED')).toBe(true);

    engine.advanceRound();
    const afterCommitted = engine.getLaneCommittedNext();
    expect(afterCommitted[0]).toBeGreaterThan(startCommitted[0]);
    expect(afterCommitted[1]).toBeGreaterThan(startCommitted[1]);
    expect(afterCommitted[2]).toBeGreaterThan(startCommitted[2]);
    expect(afterCommitted[3]).toBe(startCommitted[3]);
  });

  it('caps post-timeout backlog at 10 blocks/lane and merges by tip priority with replica tie-break in backlog-tip-merge', () => {
    const engine = createSeiEngine('backlog-tip-merge', 1329);
    const startCommitted = engine.getLaneCommittedNext();
    const collected: ProtocolEvent[] = [];

    for (let i = 0; i < 15; i += 1) {
      collected.push(...engine.step(500).events);
    }

    const lateFrame = engine.getFrame();
    expect(lateFrame.tier1.sealLabel).toBe('CAP 10');
    expect(lateFrame.tier3.sealLabel).toBe('MERGE');
    expect(lateFrame.tier4.footerCells[0]?.label).toContain('GigaLn (L1)');
    expect(lateFrame.tier4.footerCells[1]?.label).toContain('Autobn (L2)');
    expect(lateFrame.tier4.footerCells[2]?.label).toContain('Seiyan (L0)');
    expect(lateFrame.tier4.footerCells[3]?.label).toContain('TurboC (L3)');
    expect(collected.some((e) => e.kind === 'FINALIZED')).toBe(true);

    engine.advanceRound();
    const afterCommitted = engine.getLaneCommittedNext();
    for (let i = 0; i < 4; i += 1) {
      expect(afterCommitted[i]! - startCommitted[i]!).toBe(
        MAX_LANE_RANGE_IN_PROPOSAL,
      );
    }
  });

  it('cycles through all 5 Sei Giga modes in live-loop without duplicating seek events', () => {
    const engine = createSeiEngine('live-loop', 1329);
    engine.seek(5_500);
    expect(engine.step(200).events).toHaveLength(0);

    const seenSeals = new Set<string>();
    for (let i = 0; i < 6; i += 1) {
      const lateFrame = engine.seek(7_400);
      seenSeals.add(lateFrame.tier3.sealLabel);
      engine.advanceRound();
    }

    expect(seenSeals.has('FAST')).toBe(true);
    expect(seenSeals.has('APPQC')).toBe(true);
    expect(seenSeals.has('TMOQC')).toBe(true);
    expect(seenSeals.has('MERGE')).toBe(true);
    expect(seenSeals.has('3/4 OK')).toBe(true);
  });

  it('keeps producer, voter, and tier inspectable IDs stable across view rollovers', () => {
    const engine = createSeiEngine('live-loop', 1329);
    const frameA = engine.getFrame();
    engine.advanceRound();
    const frameB = engine.getFrame();

    expect(frameA.producers.map((p) => p.inspect.id)).toEqual([
      'sei-validator-seiyan-panda',
      'sei-validator-giga-lane',
      'sei-validator-autobahn-red',
      'sei-validator-turbo-cut',
    ]);
    expect(frameB.producers.map((p) => p.inspect.id)).toEqual(
      frameA.producers.map((p) => p.inspect.id),
    );
    expect(frameA.voters.inspect.id).toBe('sei-voters');
    expect(frameB.voters.inspect.id).toBe('sei-voters');
    expect(frameA.tier1.inspect.id).toBe('sei-tier1');
    expect(frameB.tier1.inspect.id).toBe('sei-tier1');
    expect(frameA.tier2.inspect.id).toBe('sei-tier2');
    expect(frameB.tier2.inspect.id).toBe('sei-tier2');
    expect(frameA.tier3.inspect.id).toBe('sei-tier3');
    expect(frameB.tier3.inspect.id).toBe('sei-tier3');
  });

  it('fans all certified Column 0 lanes into Column 1 Current Cut with strictly forward DAG edges', () => {
    for (const scenarioId of ['happy-lanes-cut', 'straggler-no-poa', 'stalled-cut-lanes-live'] as const) {
      const engine = createSeiEngine(scenarioId, 1329);
      const frame = engine.seek(7_000);
      const nodes = frame.tier3.graphNodes;
      const byId = new Map(nodes.map((node) => [node.id, node]));

      const col0Lanes = nodes.filter((node) => node.column === 0);
      expect(col0Lanes).toHaveLength(4);
      const certifiedLaneIds = col0Lanes
        .filter((node) => !node.isOrphaned)
        .map((node) => node.id);

      const currentCut = nodes.find((node) => node.column === 1);
      expect(currentCut).toBeDefined();
      expect(currentCut!.parentIds).toEqual(certifiedLaneIds);
      expect(currentCut!.parentId).toBe(certifiedLaneIds[0] ?? null);

      const expectedCertified = scenarioId === 'straggler-no-poa' ? 3 : 4;
      expect(certifiedLaneIds).toHaveLength(expectedCertified);

      for (const node of nodes) {
        const allParents = [
          ...(node.parentId !== null ? [node.parentId] : []),
          ...(node.parentIds ?? []),
        ];
        for (const parentId of allParents) {
          const parent = byId.get(parentId);
          expect(parent).toBeDefined();
          expect(parent!.column).toBeLessThan(node.column);
        }
      }
    }
  });
});
