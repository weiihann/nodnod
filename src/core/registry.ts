import {
  FORK_NAME,
  GLAMSTERDAM_PHASES,
  LIGHTHOUSE_REFS,
  SLOTS_PER_EPOCH,
  SLOT_DURATION_MS,
} from '../chains/ethereum-glamsterdam/constants.ts';
import { GLAMSTERDAM_SCENARIOS } from '../chains/ethereum-glamsterdam/scenarios.ts';
import type { ActiveChainSpec, ChainId, ChainSpec, PlannedChainSpec } from './types.ts';

export const ETHEREUM_GLAMSTERDAM_SPEC: ActiveChainSpec = {
  status: 'active',
  id: 'ethereum-glamsterdam',
  name: 'Ethereum Glamsterdam',
  forkName: FORK_NAME,
  tagline: 'Enshrined Proposer-Builder Separation (ePBS), 512-Validator PTC, and PeerDAS',
  slotDurationMs: SLOT_DURATION_MS,
  slotsPerEpoch: SLOTS_PER_EPOCH,
  phases: GLAMSTERDAM_PHASES,
  scenarios: GLAMSTERDAM_SCENARIOS,
  references: [
    LIGHTHOUSE_REFS.forkGloas,
    LIGHTHOUSE_REFS.slotTiming,
    LIGHTHOUSE_REFS.protoNodeV29,
    LIGHTHOUSE_REFS.ptcTimeliness,
    LIGHTHOUSE_REFS.casperFfg,
  ],
};

export const SOLANA_ALPENGLOW_SPEC: PlannedChainSpec = {
  status: 'planned',
  id: 'solana-alpenglow',
  name: 'Solana Alpenglow',
  forkName: 'Votor / Rotor',
  tagline: 'Single-round 80% fast finality and two-round 60% fallback consensus',
  slotDurationMs: 400,
  slotsPerEpoch: 432_000,
  plannedSummary:
    'Planned module: Votor dual-path voting, Rotor erasure-coded stake-weighted propagation, and skip certificates.',
};

export const MONAD_BFT_SPEC: PlannedChainSpec = {
  status: 'planned',
  id: 'monad-bft',
  name: 'MonadBFT',
  forkName: 'Pipelined HotStuff',
  tagline: 'Tail-fork-resistant pipelined BFT with asynchronous execution',
  slotDurationMs: 400,
  slotsPerEpoch: 50_000,
  plannedSummary:
    'Planned module: speculative quorum certificates, no-endorsement certificates, and deferred execution.',
};

export interface ChainRegistry {
  readonly specs: ReadonlyMap<ChainId, ChainSpec>;
  get(id: ChainId): ChainSpec | undefined;
  list(): readonly ChainSpec[];
  listActive(): readonly ActiveChainSpec[];
  listPlanned(): readonly PlannedChainSpec[];
}

export function createChainRegistry(specs: readonly ChainSpec[]): ChainRegistry {
  const map = new Map<ChainId, ChainSpec>();
  for (const spec of specs) {
    map.set(spec.id, spec);
  }

  return {
    specs: map,
    get(id: ChainId): ChainSpec | undefined {
      return map.get(id);
    },
    list(): readonly ChainSpec[] {
      return [...map.values()];
    },
    listActive(): readonly ActiveChainSpec[] {
      return [...map.values()].filter((spec): spec is ActiveChainSpec => spec.status === 'active');
    },
    listPlanned(): readonly PlannedChainSpec[] {
      return [...map.values()].filter((spec): spec is PlannedChainSpec => spec.status === 'planned');
    },
  };
}

export const CHAIN_REGISTRY: ChainRegistry = createChainRegistry([
  ETHEREUM_GLAMSTERDAM_SPEC,
  SOLANA_ALPENGLOW_SPEC,
  MONAD_BFT_SPEC,
]);
