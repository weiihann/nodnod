import { describe, expect, it } from 'vitest';
import {
  ATTESTATION_DUE_MS,
  BUILDER_INDEX_SELF_BUILD,
  EXCLUDED_FUTURE_EIPS,
  FORK_NAME,
  LIGHTHOUSE_BRANCH,
  LIGHTHOUSE_COMMIT,
  LIGHTHOUSE_REFS,
  LIGHTHOUSE_REPO,
  NUMBER_OF_COLUMNS,
  PAYLOAD_TIMELY_THRESHOLD,
  PER_SLOT_COMMITTEE_BALANCE_ETH,
  PROPOSER_SCORE_BOOST,
  PTC_DUE_MS,
  SLOTS_PER_EPOCH,
  SLOT_DURATION_MS,
  TOTAL_ACTIVE_BALANCE_ETH,
  GlamsterdamSimulation,
  advanceCasperFfg,
  computeSnapshot,
  createSimulationState,
  evaluateProposerReorg,
  getInspectableEntity,
  getPayloadStatusTiebreaker,
  getVirtualNodeWeight,
  hasBuilderPaymentQuorum,
  hasSupermajority,
  payloadDataAvailability,
  payloadTimeliness,
  ptcVotesDataAvailability,
  ptcVotesTimeliness,
  resolveAttestationDataIndex,
  settleEpochBuilderPayments,
  shouldApplyProposerBoost,
  shouldBuildOnFull,
  shouldExtendPayload,
  stepSimulation,
  validateAttestationDataIndex,
  type CasperFfgState,
  type ForkChoiceNodeState,
  type ProposerBoostContext,
} from '../src/chains/ethereum-glamsterdam/index.ts';
import { CHAIN_REGISTRY } from '../src/core/registry.ts';

describe('Multi-chain registry and Lighthouse metadata', () => {
  it('registers ethereum-glamsterdam as active alongside planned future chains', () => {
    const ethereum = CHAIN_REGISTRY.get('ethereum-glamsterdam');
    const solana = CHAIN_REGISTRY.get('solana-alpenglow');
    const monad = CHAIN_REGISTRY.get('monad-bft');

    expect(ethereum?.status).toBe('active');
    expect(ethereum?.forkName).toBe(FORK_NAME);
    expect(ethereum?.slotDurationMs).toBe(SLOT_DURATION_MS);
    expect(ethereum?.slotsPerEpoch).toBe(SLOTS_PER_EPOCH);

    expect(solana?.status).toBe('planned');
    expect(monad?.status).toBe('planned');
    expect(CHAIN_REGISTRY.listActive().map((item) => item.id)).toEqual(['ethereum-glamsterdam']);
    expect(CHAIN_REGISTRY.listPlanned().map((item) => item.id)).toEqual([
      'solana-alpenglow',
      'monad-bft',
    ]);
  });

  it('pins structured Lighthouse references to unstable@88a18dbf and excludes FOCIL from Gloas', () => {
    for (const ref of Object.values(LIGHTHOUSE_REFS)) {
      expect(ref.repo).toBe(LIGHTHOUSE_REPO);
      expect(ref.branch).toBe(LIGHTHOUSE_BRANCH);
      expect(ref.commit).toBe(LIGHTHOUSE_COMMIT);
      expect(ref.file.length).toBeGreaterThan(0);
      expect(ref.symbol.length).toBeGreaterThan(0);
    }

    expect(EXCLUDED_FUTURE_EIPS).toEqual([
      {
        id: 'EIP-7805',
        title: 'Fork-Choice Enforced Inclusion Lists (FOCIL)',
        targetFork: 'Heze',
      },
    ]);
    expect(BUILDER_INDEX_SELF_BUILD).toBe('self-build');
  });
});

describe('PTC timeliness, DA thresholds, and virtual node rules', () => {
  it('enforces strict > 256 majority for timely and untimely PTC votes', () => {
    expect(PAYLOAD_TIMELY_THRESHOLD).toBe(256);

    expect(
      ptcVotesTimeliness(
        { payloadPresentVotes: 256, blobDataAvailableVotes: 256, participation: 512 },
        true,
      ),
    ).toBe(false);
    expect(
      ptcVotesTimeliness(
        { payloadPresentVotes: 257, blobDataAvailableVotes: 256, participation: 512 },
        true,
      ),
    ).toBe(true);

    expect(
      ptcVotesTimeliness(
        { payloadPresentVotes: 256, blobDataAvailableVotes: 0, participation: 512 },
        false,
      ),
    ).toBe(false);
    expect(
      ptcVotesTimeliness(
        { payloadPresentVotes: 255, blobDataAvailableVotes: 0, participation: 512 },
        false,
      ),
    ).toBe(true);

    expect(
      ptcVotesDataAvailability(
        { payloadPresentVotes: 400, blobDataAvailableVotes: 256, participation: 512 },
        true,
      ),
    ).toBe(false);
    expect(
      ptcVotesDataAvailability(
        { payloadPresentVotes: 400, blobDataAvailableVotes: 257, participation: 512 },
        true,
      ),
    ).toBe(true);
    expect(
      ptcVotesDataAvailability(
        { payloadPresentVotes: 400, blobDataAvailableVotes: 256, participation: 512 },
        false,
      ),
    ).toBe(false);
    expect(
      ptcVotesDataAvailability(
        { payloadPresentVotes: 400, blobDataAvailableVotes: 255, participation: 512 },
        false,
      ),
    ).toBe(true);
  });

  it('short-circuits payloadTimeliness to !timely when local payload was not received', () => {
    const missingPayloadNode: ForkChoiceNodeState = {
      root: '0x01',
      slot: 100,
      payloadStatus: 'PENDING',
      payloadReceived: false,
      payloadInvalid: false,
      ptc: {
        payloadPresentVotes: 500,
        blobDataAvailableVotes: 500,
        participation: 512,
      },
    };

    expect(payloadTimeliness(missingPayloadNode, true)).toBe(false);
    expect(payloadTimeliness(missingPayloadNode, false)).toBe(true);
    expect(payloadDataAvailability(missingPayloadNode, true)).toBe(true);
    expect(shouldBuildOnFull(missingPayloadNode, 101)).toBe(false);
  });

  it('evaluates shouldBuildOnFull, shouldExtendPayload, zeroed weights, and tiebreakers', () => {
    const timelyNode: ForkChoiceNodeState = {
      root: '0xabc',
      slot: 100,
      payloadStatus: 'PENDING',
      payloadReceived: true,
      payloadInvalid: false,
      ptc: {
        payloadPresentVotes: 257,
        blobDataAvailableVotes: 257,
        participation: 512,
      },
    };

    const daFailedNode: ForkChoiceNodeState = {
      ...timelyNode,
      ptc: {
        payloadPresentVotes: 460,
        blobDataAvailableVotes: 200,
        participation: 500,
      },
    };

    const emptyNode: ForkChoiceNodeState = {
      ...timelyNode,
      payloadStatus: 'EMPTY',
    };

    const activeEmptyBoost: ProposerBoostContext = {
      active: true,
      parentRoot: '0xabc',
      parentPayloadStatus: 'EMPTY',
    };

    expect(shouldBuildOnFull(timelyNode, 101)).toBe(true);
    expect(shouldBuildOnFull(daFailedNode, 101)).toBe(false);
    expect(shouldBuildOnFull(emptyNode, 101)).toBe(false);

    expect(shouldExtendPayload(timelyNode, activeEmptyBoost)).toBe(true);
    expect(shouldExtendPayload(daFailedNode, activeEmptyBoost)).toBe(false);
    expect(
      shouldExtendPayload(daFailedNode, {
        active: false,
        parentRoot: '0xabc',
        parentPayloadStatus: 'EMPTY',
      }),
    ).toBe(true);
    expect(
      shouldExtendPayload(daFailedNode, {
        active: true,
        parentRoot: '0xother',
        parentPayloadStatus: 'EMPTY',
      }),
    ).toBe(true);
    expect(
      shouldExtendPayload(daFailedNode, {
        active: true,
        parentRoot: '0xabc',
        parentPayloadStatus: 'FULL',
      }),
    ).toBe(true);
    expect(
      shouldExtendPayload({ ...timelyNode, payloadInvalid: true }, activeEmptyBoost),
    ).toBe(false);

    expect(
      getVirtualNodeWeight({ nodeSlot: 100, currentSlot: 101, status: 'EMPTY', rawWeight: 90 }),
    ).toBe(0);
    expect(
      getVirtualNodeWeight({ nodeSlot: 100, currentSlot: 101, status: 'FULL', rawWeight: 90 }),
    ).toBe(0);
    expect(
      getVirtualNodeWeight({ nodeSlot: 100, currentSlot: 101, status: 'PENDING', rawWeight: 90 }),
    ).toBe(90);
    expect(
      getVirtualNodeWeight({ nodeSlot: 99, currentSlot: 101, status: 'FULL', rawWeight: 90 }),
    ).toBe(90);

    expect(
      getPayloadStatusTiebreaker({
        node: timelyNode,
        status: 'FULL',
        boost: activeEmptyBoost,
      }),
    ).toBe(2);
    expect(
      getPayloadStatusTiebreaker({
        node: timelyNode,
        status: 'EMPTY',
        boost: activeEmptyBoost,
      }),
    ).toBe(1);
    expect(
      getPayloadStatusTiebreaker({
        node: daFailedNode,
        status: 'FULL',
        boost: activeEmptyBoost,
      }),
    ).toBe(0);
  });
});

describe('Attestation data.index, proposer boost, and reorg boundaries', () => {
  it('enforces data.index = 0 on same-slot attestations and 1/0 on non-same-slot attestations', () => {
    expect(
      resolveAttestationDataIndex({
        attestationSlot: 100,
        blockSlot: 100,
        ancestorPayloadStatus: 'FULL',
      }),
    ).toEqual({ dataIndex: 0, targetStatus: 'PENDING', isSameSlot: true });

    expect(
      resolveAttestationDataIndex({
        attestationSlot: 101,
        blockSlot: 100,
        ancestorPayloadStatus: 'FULL',
      }),
    ).toEqual({ dataIndex: 1, targetStatus: 'FULL', isSameSlot: false });

    expect(
      resolveAttestationDataIndex({
        attestationSlot: 101,
        blockSlot: 100,
        ancestorPayloadStatus: 'EMPTY',
      }),
    ).toEqual({ dataIndex: 0, targetStatus: 'EMPTY', isSameSlot: false });

    expect(
      validateAttestationDataIndex({ attestationSlot: 100, blockSlot: 100, dataIndex: 1 }),
    ).toEqual({ valid: false, reason: 'SAME_SLOT_INDEX_MUST_BE_ZERO' });

    expect(
      validateAttestationDataIndex({ attestationSlot: 101, blockSlot: 100, dataIndex: 1 }),
    ).toEqual({ valid: true, targetStatus: 'FULL', isSameSlot: false });
  });

  it('suppresses proposer boost on late blocks and timely parent equivocation', () => {
    expect(
      shouldApplyProposerBoost({
        blockSlot: 100,
        blockArrivedMs: 2999,
        parentSlot: 99,
        parentProposerIndex: 42,
        isHeadWeak: false,
        equivocatingParentBlock: null,
      }),
    ).toEqual({ applied: true, boostPct: PROPOSER_SCORE_BOOST, suppressedReason: null });

    expect(
      shouldApplyProposerBoost({
        blockSlot: 100,
        blockArrivedMs: ATTESTATION_DUE_MS,
        parentSlot: 99,
        parentProposerIndex: 42,
        isHeadWeak: false,
        equivocatingParentBlock: null,
      }),
    ).toEqual({ applied: false, boostPct: 0, suppressedReason: 'LATE_BLOCK' });

    expect(
      shouldApplyProposerBoost({
        blockSlot: 100,
        blockArrivedMs: 800,
        parentSlot: 99,
        parentProposerIndex: 42,
        isHeadWeak: true,
        equivocatingParentBlock: { slot: 99, proposerIndex: 42, arrivedMs: PTC_DUE_MS - 1 },
      }),
    ).toEqual({ applied: false, boostPct: 0, suppressedReason: 'EQUIVOCATING_PARENT' });

    expect(
      shouldApplyProposerBoost({
        blockSlot: 100,
        blockArrivedMs: 800,
        parentSlot: 99,
        parentProposerIndex: 42,
        isHeadWeak: true,
        equivocatingParentBlock: { slot: 99, proposerIndex: 42, arrivedMs: PTC_DUE_MS },
      }),
    ).toEqual({ applied: true, boostPct: PROPOSER_SCORE_BOOST, suppressedReason: null });
  });

  it('checks every boundary condition for proposer reorg', () => {
    const validReorg = {
      currentSlot: 100,
      proposalMs: 1999,
      headSlot: 99,
      headArrivedMs: 3000,
      headWeightPct: 19.9,
      parentPendingWeightPct: 160.1,
      epochsSinceFinalized: 2,
      checkpointsMatch: true,
    };

    expect(evaluateProposerReorg(validReorg).shouldReorg).toBe(true);
    expect(evaluateProposerReorg({ ...validReorg, headSlot: 98 }).failedConditions).toEqual([
      'isPreviousSlotHead',
    ]);
    expect(evaluateProposerReorg({ ...validReorg, proposalMs: 2000 }).failedConditions).toEqual([
      'withinReorgCutoff',
    ]);
    expect(evaluateProposerReorg({ ...validReorg, headArrivedMs: 2999 }).failedConditions).toEqual([
      'headWasLate',
    ]);
    expect(evaluateProposerReorg({ ...validReorg, headWeightPct: 20 }).failedConditions).toEqual([
      'headIsWeak',
    ]);
    expect(
      evaluateProposerReorg({ ...validReorg, parentPendingWeightPct: 160 }).failedConditions,
    ).toEqual(['parentIsStrong']);
    expect(
      evaluateProposerReorg({ ...validReorg, epochsSinceFinalized: 3 }).failedConditions,
    ).toEqual(['finalityRecent']);
    expect(
      evaluateProposerReorg({ ...validReorg, checkpointsMatch: false }).failedConditions,
    ).toEqual(['checkpointsMatch']);
  });
});

describe('Epoch builder payment settlement and Casper FFG', () => {
  it('enforces exact 60% per-slot quorum and charges withheld EMPTY slots', () => {
    const at59Pct = PER_SLOT_COMMITTEE_BALANCE_ETH * 0.59;
    const at60Pct = PER_SLOT_COMMITTEE_BALANCE_ETH * 0.6;

    expect(hasBuilderPaymentQuorum(at59Pct, TOTAL_ACTIVE_BALANCE_ETH)).toBe(false);
    expect(hasBuilderPaymentQuorum(at60Pct, TOTAL_ACTIVE_BALANCE_ETH)).toBe(true);

    const settlement = settleEpochBuilderPayments({
      totalActiveBalanceEth: TOTAL_ACTIVE_BALANCE_ETH,
      pendingPayments: [
        {
          slot: 10,
          builderId: 'builder-mochi',
          builderName: 'Mochi',
          amountEth: 0.25,
          attestationWeightEth: at60Pct,
          payloadDelivered: false,
          alreadySettledOnDelivery: false,
        },
        {
          slot: 11,
          builderId: 'builder-yuzu',
          builderName: 'Yuzu',
          amountEth: 0.18,
          attestationWeightEth: at59Pct,
          payloadDelivered: false,
          alreadySettledOnDelivery: false,
        },
        {
          slot: 12,
          builderId: 'builder-matcha',
          builderName: 'Matcha',
          amountEth: 0.2,
          attestationWeightEth: PER_SLOT_COMMITTEE_BALANCE_ETH * 0.92,
          payloadDelivered: true,
          alreadySettledOnDelivery: true,
        },
      ],
    });

    expect(settlement.records.map((record) => record.status)).toEqual([
      'CHARGED_AT_EPOCH_QUORUM',
      'EXPIRED_BELOW_QUORUM',
      'SETTLED_ON_DELIVERY',
    ]);
    expect(settlement.totalChargedAtEpochEth).toBeCloseTo(0.25, 6);
    expect(settlement.totalSettledEth).toBeCloseTo(0.45, 6);
  });

  it('finalizes after two consecutive 2/3 justified epochs via Casper FFG', () => {
    expect(hasSupermajority(199, 300)).toBe(false);
    expect(hasSupermajority(200, 300)).toBe(true);

    const initial: CasperFfgState = {
      epoch: 1,
      justificationBits: [true, false, false, false],
      previousJustifiedEpoch: 0,
      currentJustifiedEpoch: 0,
      finalizedEpoch: 0,
    };

    const afterEpoch1 = advanceCasperFfg({
      state: initial,
      previousEpochTargetBalance: 250,
      currentEpochTargetBalance: 250,
      totalActiveBalance: 300,
    });
    expect(afterEpoch1.epoch).toBe(2);
    expect(afterEpoch1.currentJustifiedEpoch).toBe(1);
    expect(afterEpoch1.finalizedEpoch).toBe(0);
    expect(afterEpoch1.justificationBits).toEqual([true, true, false, false]);

    const afterEpoch2 = advanceCasperFfg({
      state: afterEpoch1,
      previousEpochTargetBalance: 250,
      currentEpochTargetBalance: 250,
      totalActiveBalance: 300,
    });
    expect(afterEpoch2.epoch).toBe(3);
    expect(afterEpoch2.currentJustifiedEpoch).toBe(2);
    expect(afterEpoch2.finalizedEpoch).toBe(1);
    expect(afterEpoch2.justificationBits).toEqual([true, true, true, false]);

    const afterMissedQuorum = advanceCasperFfg({
      state: afterEpoch2,
      previousEpochTargetBalance: 150,
      currentEpochTargetBalance: 150,
      totalActiveBalance: 300,
    });
    expect(afterMissedQuorum.finalizedEpoch).toBe(1);
    expect(afterMissedQuorum.justificationBits[0]).toBe(false);
  });
});

describe('Deterministic Glamsterdam scenario timelines', () => {
  it('runs happy-full from Q1 proposal through Q4 PTC (B, FULL) head', () => {
    const sim = new GlamsterdamSimulation('happy-full', 42);
    const q1Early = sim.getSnapshot(200);
    expect(q1Early.quarter).toBe('Q1_PROPOSAL');
    expect(q1Early.block.visible).toBe(false);

    const step1 = sim.step(1000);
    expect(step1.snapshot.block.visible).toBe(true);
    expect(step1.snapshot.block.proposerBoostApplied).toBe(true);
    expect(step1.snapshot.block.proposerBoostPct).toBe(40);
    expect(step1.events.some((event) => event.kind === 'BLOCK_PROPOSED')).toBe(true);

    const step2 = sim.step(2500);
    expect(step2.snapshot.quarter).toBe('Q2_ATTESTATION');
    expect(step2.snapshot.attestation.dataIndex).toBe(0);
    expect(step2.snapshot.attestation.targetStatus).toBe('PENDING');
    expect(step2.snapshot.attestation.builderPaymentQuorumReached).toBe(true);
    expect(step2.events.some((event) => event.kind === 'ATTESTATION_QUORUM')).toBe(true);

    const step3 = sim.step(3000);
    expect(step3.snapshot.quarter).toBe('Q3_PAYLOAD_REVEAL');
    expect(step3.snapshot.payload.arrived).toBe(true);
    expect(step3.snapshot.payload.columnsAvailable).toBe(NUMBER_OF_COLUMNS);
    expect(step3.snapshot.payload.beaconStateMutatedByEnvelope).toBe(false);
    expect(step3.events.some((event) => event.kind === 'PAYLOAD_REVEALED')).toBe(true);

    const step4 = sim.step(3000);
    expect(step4.snapshot.quarter).toBe('Q4_PTC_VERDICT');
    expect(step4.snapshot.ptc.verdict).toBe('FULL');
    expect(step4.snapshot.ptc.payloadTimely).toBe(true);
    expect(step4.snapshot.ptc.daTimely).toBe(true);
    expect(step4.snapshot.ptc.shouldBuildOnFull).toBe(true);
    expect(step4.snapshot.ptc.tiebreakerFull).toBe(2);
    expect(step4.events.some((event) => event.kind === 'PTC_VERDICT')).toBe(true);

    const headNode = step4.snapshot.forkTree.find((node) => node.isHead);
    expect(headNode?.status).toBe('FULL');
    expect(headNode?.slot).toBe(step4.snapshot.slot);
  });

  it('runs late-payload-empty without spawning (B, FULL) and routes head to (B, EMPTY)', () => {
    const state = createSimulationState('late-payload-empty', 42);
    const snap = computeSnapshot(state, 9500);

    expect(snap.attestation.builderPaymentQuorumReached).toBe(true);
    expect(snap.payload.arrived).toBe(false);
    expect(snap.ptc.verdict).toBe('EMPTY');
    expect(snap.ptc.payloadUntimely).toBe(true);
    expect(snap.ptc.shouldBuildOnFull).toBe(false);

    const currentSlotNodes = snap.forkTree.filter((node) => node.slot === snap.slot);
    expect(currentSlotNodes.some((node) => node.status === 'FULL')).toBe(false);
    expect(currentSlotNodes.find((node) => node.isHead)?.status).toBe('EMPTY');
  });

  it('runs da-failure-empty with timely payload (> 256) rejected on PeerDAS DA', () => {
    const state = createSimulationState('da-failure-empty', 42);
    const snap = computeSnapshot(state, 9500);

    expect(snap.payload.arrived).toBe(true);
    expect(snap.payload.columnsAvailable).toBe(42);
    expect(snap.ptc.payloadTimely).toBe(true);
    expect(snap.ptc.daTimely).toBe(false);
    expect(snap.ptc.daUntimely).toBe(true);
    expect(snap.ptc.shouldBuildOnFull).toBe(false);
    expect(snap.ptc.tiebreakerFull).toBe(0);
    expect(snap.ptc.verdict).toBe('EMPTY');

    const currentSlotNodes = snap.forkTree.filter((node) => node.slot === snap.slot);
    expect(currentSlotNodes.some((node) => node.status === 'FULL')).toBe(true);
    expect(currentSlotNodes.find((node) => node.isHead)?.status).toBe('EMPTY');
  });

  it('runs missed-block with non-same-slot data.index = 1 attestations on (ancestor, FULL)', () => {
    const sim = new GlamsterdamSimulation('missed-block', 42);
    const step = sim.step(3500);

    expect(step.snapshot.block.proposedInSlot).toBe(false);
    expect(step.snapshot.attestation.isSameSlot).toBe(false);
    expect(step.snapshot.attestation.dataIndex).toBe(1);
    expect(step.snapshot.attestation.targetStatus).toBe('FULL');
    expect(step.snapshot.attestation.targetSlot).toBe(step.snapshot.slot - 1);
    expect(step.snapshot.ptc.verdict).toBe('SKIPPED');
    expect(step.events.some((event) => event.kind === 'SLOT_MISSED')).toBe(true);
    expect(step.snapshot.chainRibbon.at(-1)?.badge).toBe('MISSED');
  });

  it('runs proposer-reorg, orphans weak late slot s-1, and reattaches slot s to s-2', () => {
    const state = createSimulationState('proposer-reorg', 42);
    const beforeProposal = computeSnapshot(state, 400);
    const weakBefore = beforeProposal.forkTree.filter((node) => node.slot === state.slot - 1);
    expect(weakBefore.every((node) => !node.isOrphaned)).toBe(true);

    const stepped = stepSimulation(state, 1000);
    expect(stepped.snapshot.block.isReorgBlock).toBe(true);
    expect(stepped.snapshot.block.reorgEvaluation?.shouldReorg).toBe(true);
    expect(stepped.events.some((event) => event.kind === 'PROPOSER_REORG_TRIGGERED')).toBe(true);

    const weakAfter = stepped.snapshot.forkTree.filter((node) => node.slot === state.slot - 1);
    expect(weakAfter.length).toBeGreaterThan(0);
    expect(weakAfter.every((node) => node.isOrphaned)).toBe(true);
    expect(
      stepped.snapshot.chainRibbon.find((entry) => entry.slot === state.slot - 1)?.badge,
    ).toBe('REORGED');
  });

  it('runs epoch-finality across slot 127 -> 128, finalizes epoch 2, and charges withheld EMPTY bid', () => {
    const initial = createSimulationState('epoch-finality', 42);
    expect(initial.slot).toBe(127);
    expect(initial.epoch).toBe(3);

    const mochiBefore = initial.builderBalancesEth['builder-mochi']!;
    const yuzuBefore = initial.builderBalancesEth['builder-yuzu']!;

    const crossed = stepSimulation(initial, SLOT_DURATION_MS);
    expect(crossed.snapshot.slot).toBe(128);
    expect(crossed.snapshot.epoch).toBe(4);

    const epochEvent = crossed.events.find((event) => event.kind === 'EPOCH_TRANSITION');
    expect(epochEvent).toBeDefined();
    expect(epochEvent?.finalizedEpoch).toBe(2);
    expect(epochEvent?.chargedEmptySlotsCount).toBe(1);

    const epoch3Ledger = crossed.snapshot.epochs.find((entry) => entry.epoch === 3);
    expect(epoch3Ledger?.settledPayments.some((item) => item.status === 'CHARGED_AT_EPOCH_QUORUM')).toBe(
      true,
    );
    expect(epoch3Ledger?.settledPayments.some((item) => item.status === 'EXPIRED_BELOW_QUORUM')).toBe(
      true,
    );

    const mochiAfter = crossed.state.builderBalancesEth['builder-mochi']!;
    const yuzuAfter = crossed.state.builderBalancesEth['builder-yuzu']!;
    expect(mochiAfter).toBeCloseTo(mochiBefore - 0.215, 4);
    expect(yuzuAfter).toBeCloseTo(yuzuBefore, 4);
  });

  it('replays live-loop deterministically for a fixed seed and supports all inspectable entities', () => {
    const simA = new GlamsterdamSimulation('live-loop', 9001);
    const simB = new GlamsterdamSimulation('live-loop', 9001);

    for (let index = 0; index < 36; index += 1) {
      simA.advanceSlot();
      simB.advanceSlot();
    }

    const snapA = simA.getSnapshot(9500);
    const snapB = simB.getSnapshot(9500);

    expect(snapA).toEqual(snapB);
    expect(snapA.epoch).toBe(4);

    expect(getInspectableEntity(snapA, { kind: 'builder', builderId: 'builder-mochi' })?.kind).toBe(
      'builder',
    );
    expect(getInspectableEntity(snapA, { kind: 'proposer' })?.kind).toBe('proposer');
    expect(getInspectableEntity(snapA, { kind: 'block' })?.kind).toBe('block');
    expect(
      getInspectableEntity(snapA, { kind: 'fork-node', nodeId: snapA.headNodeId })?.kind,
    ).toBe('fork-node');
    expect(getInspectableEntity(snapA, { kind: 'ptc' })?.kind).toBe('ptc');
    expect(getInspectableEntity(snapA, { kind: 'attesters' })?.kind).toBe('attesters');
    expect(getInspectableEntity(snapA, { kind: 'epoch', epoch: snapA.epoch })?.kind).toBe('epoch');
  });

  it('transitions proposer-reorg cleanly to happy-full on subsequent slots without re-orphaning or fabricating live-loop reorgs', () => {
    const sim = new GlamsterdamSimulation('proposer-reorg', 42);
    const reorgSnap = sim.getSnapshot(9500);
    expect(reorgSnap.slot).toBe(100);
    expect(reorgSnap.block.isReorgBlock).toBe(true);

    const afterReorg = sim.advanceSlot();
    const slot101Snap = sim.getSnapshot(9500);
    expect(afterReorg.snapshot.slot).toBe(101);
    expect(slot101Snap.block.isReorgBlock).toBe(false);
    expect(slot101Snap.ptc.verdict).toBe('FULL');
    expect(slot101Snap.block.parentRoot).toBe(reorgSnap.block.root);

    const slot99History = sim.getState().slotHistory.find((entry) => entry.slot === 99);
    const slot100History = sim.getState().slotHistory.find((entry) => entry.slot === 100);
    expect(slot99History?.isOrphaned).toBe(true);
    expect(slot100History?.isOrphaned).toBe(false);

    sim.advanceSlot();
    const slot102Snap = sim.getSnapshot(9500);
    expect(slot102Snap.block.isReorgBlock).toBe(false);
    expect(slot102Snap.ptc.verdict).toBe('FULL');
    expect(slot102Snap.block.parentRoot).toBe(slot101Snap.block.root);

    const live = new GlamsterdamSimulation('live-loop', 20261208);
    for (let index = 0; index < 48; index += 1) {
      const snap = live.getSnapshot(9500);
      expect(snap.block.isReorgBlock).toBe(false);
      live.advanceSlot();
    }
  });

  it('keeps fork-choice tree parent edges connected across missed-block and proposer-reorg slots', () => {
    const liveSim = new GlamsterdamSimulation('live-loop', 20261208);
    let verifiedMissedEdge = false;
    for (let step = 0; step < 80; step += 1) {
      const snap = liveSim.getSnapshot(9500);
      if (!snap.block.proposedInSlot) {
        const missedSlot = snap.slot;
        liveSim.advanceSlot();
        const afterMissed = liveSim.getSnapshot(9500);
        if (afterMissed.block.proposedInSlot) {
          const nextSlotPending = afterMissed.forkTree.find(
            (node) => node.slot === missedSlot + 1 && node.status === 'PENDING',
          );
          const treeIds = new Set(afterMissed.forkTree.map((node) => node.nodeId));
          expect(nextSlotPending?.parentNodeId).not.toBeNull();
          expect(treeIds.has(nextSlotPending?.parentNodeId ?? '')).toBe(true);

          liveSim.advanceSlot();
          const twoAfterMissed = liveSim.getSnapshot(9500);
          const historicalPending = twoAfterMissed.forkTree.find(
            (node) => node.slot === missedSlot + 1 && node.status === 'PENDING',
          );
          const twoAfterIds = new Set(twoAfterMissed.forkTree.map((node) => node.nodeId));
          expect(historicalPending?.parentNodeId).not.toBeNull();
          expect(twoAfterIds.has(historicalPending?.parentNodeId ?? '')).toBe(true);
          verifiedMissedEdge = true;
          break;
        }
      }
      liveSim.advanceSlot();
    }
    expect(verifiedMissedEdge).toBe(true);

    const reorgSim = new GlamsterdamSimulation('proposer-reorg', 42);
    const duringReorg = reorgSim.getSnapshot(9500);
    const slot98Full = duringReorg.forkTree.find(
      (node) => node.slot === 98 && node.status === 'FULL',
    );
    const slot100Pending = duringReorg.forkTree.find(
      (node) => node.slot === 100 && node.status === 'PENDING',
    );
    expect(slot98Full).toBeDefined();
    expect(slot100Pending?.parentNodeId).toBe(slot98Full?.nodeId);

    reorgSim.advanceSlot();
    const afterReorg = reorgSim.getSnapshot(9500);
    const slot98FullAfter = afterReorg.forkTree.find(
      (node) => node.slot === 98 && node.status === 'FULL',
    );
    const slot100PendingAfter = afterReorg.forkTree.find(
      (node) => node.slot === 100 && node.status === 'PENDING',
    );
    const slot100FullAfter = afterReorg.forkTree.find(
      (node) => node.slot === 100 && node.status === 'FULL',
    );
    const slot101PendingAfter = afterReorg.forkTree.find(
      (node) => node.slot === 101 && node.status === 'PENDING',
    );
    expect(slot100PendingAfter?.parentNodeId).toBe(slot98FullAfter?.nodeId);
    expect(slot100FullAfter?.parentNodeId).toBe(slot100PendingAfter?.nodeId);
    expect(slot101PendingAfter?.parentNodeId).toBe(slot100FullAfter?.nodeId);
  });

  it('starts Casper FFG with justificationBits[0] = false for UNJUSTIFIED current epoch and finalizes epoch 2 on 127 -> 128', () => {
    const initial = createSimulationState('epoch-finality', 42);
    const currentEpochEntry = initial.epochHistory.find((entry) => entry.epoch === initial.epoch);

    expect(currentEpochEntry?.justificationState).toBe('UNJUSTIFIED');
    expect(initial.ffg.justificationBits).toEqual([false, true, true, false]);
    expect(initial.ffg.justificationBits[0]).toBe(false);

    const crossed = stepSimulation(initial, SLOT_DURATION_MS);
    expect(crossed.snapshot.slot).toBe(128);
    expect(crossed.snapshot.ffg.finalizedEpoch).toBe(2);
    expect(crossed.snapshot.ffg.currentJustifiedEpoch).toBe(3);
  });
});
