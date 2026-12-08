import type { ClientReference } from './types.ts';

export type LiveChainId =
  | 'ethereum-glamsterdam'
  | 'monad-bft'
  | 'solana-alpenglow'
  | 'bsc-parlia'
  | 'tempo-simplex'
  | 'hyperliquid-bft'
  | 'sei-giga';

export type MascotSpecies =
  | 'polar-bear'
  | 'hedgehog'
  | 'shiba'
  | 'bunny'
  | 'finch'
  | 'cat'
  | 'red-panda';

export type FrameTone = 'neutral' | 'accent' | 'positive' | 'warning' | 'danger';

export type ProducerColorKey = 'coral' | 'amber' | 'mint' | 'slate';

export interface ChainAccent {
  readonly primaryLight: string;
  readonly primaryDark: string;
  readonly softLight: string;
  readonly softDark: string;
}

export interface TelemetryRow {
  readonly label: string;
  readonly value: string;
  readonly tone?: FrameTone;
}

export interface ProtocolInspectableMeter {
  readonly label: string;
  readonly valueText: string;
  readonly pct: number;
  readonly tone: FrameTone;
}

export interface ProtocolInspectable {
  readonly id: string;
  readonly eyebrow: string;
  readonly title: string;
  readonly badge: string;
  readonly badgeTone: FrameTone;
  readonly explainer: string;
  readonly rows: readonly TelemetryRow[];
  readonly meter?: ProtocolInspectableMeter;
  readonly references: readonly ClientReference[];
}

export interface ProtocolScenario {
  readonly id: string;
  readonly shortLabel: string;
  readonly name: string;
  readonly badge: string;
  readonly badgeTone: FrameTone;
  readonly summary: string;
  readonly watchFor: string;
}

export interface ProtocolPhase {
  readonly id: string;
  readonly stepLabel: string;
  readonly shortLabel: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly realTimeRange: string;
  readonly plainEnglish: string;
}

export interface ProtocolProducer {
  readonly id: string;
  readonly name: string;
  readonly sublabel: string;
  readonly colorKey: ProducerColorKey;
  readonly metricLeft: string;
  readonly metricRight: string;
  readonly barPct: number;
  readonly isLeader: boolean;
  readonly isFaulty: boolean;
  readonly prop: 'blueprint' | 'pickaxe';
  readonly inspect: ProtocolInspectable;
}

export interface ProtocolVoterGroup {
  readonly title: string;
  readonly count: number;
  readonly badgeText: string;
  readonly active: boolean;
  readonly nodding: boolean;
  readonly mood: 'idle' | 'happy' | 'alert';
  readonly inspect: ProtocolInspectable;
}

export interface ProtocolFlyingPacket {
  readonly id: string;
  readonly kind: 'envelope' | 'parcel' | 'vote';
  readonly fromZone: 'producer' | 'voters';
  readonly producerIndex: number;
  readonly toTier: 1 | 2 | 3;
  readonly progress: number;
  readonly label: string;
  readonly colorKey: ProducerColorKey;
  readonly blobCount?: number;
}

export interface ProtocolStepBar {
  readonly label: string;
  readonly pct: number;
  readonly colorKey: ProducerColorKey;
  readonly highlight?: boolean;
}

export interface ProtocolMeter {
  readonly label: string;
  readonly valueText: string;
  readonly fillPct: number;
  readonly thresholdPct?: number;
  readonly thresholdLabel?: string;
  readonly tone: FrameTone;
}

export interface ProtocolGraphNode {
  readonly id: string;
  readonly column: number;
  readonly row: number;
  readonly label: string;
  readonly tone: FrameTone;
  readonly isHead: boolean;
  readonly isOrphaned: boolean;
  readonly parentId: string | null;
  readonly parentIds?: readonly string[];
  readonly inspect: ProtocolInspectable;
}

export interface ProtocolRibbonBlock {
  readonly id: string;
  readonly label: string;
  readonly badge: string;
  readonly tone: FrameTone;
  readonly isCurrent: boolean;
  readonly isOrphaned: boolean;
  readonly isSplitEmpty: boolean;
  readonly inspect: ProtocolInspectable;
}

export interface ProtocolFooterCell {
  readonly id: string;
  readonly label: string;
  readonly badge: string;
  readonly tone: FrameTone;
  readonly pips: readonly boolean[];
  readonly meta: string;
  readonly inspect: ProtocolInspectable;
}

export interface ProtocolEvent {
  readonly id: string;
  readonly kind: 'PROPOSAL' | 'QUORUM' | 'FINALIZED' | 'TIMEOUT' | 'FAULT';
  readonly callout: string;
  readonly tone: FrameTone;
}

export interface ProtocolGuideClockItem {
  readonly label: string;
  readonly timing: string;
  readonly detail: string;
}

export interface ProtocolGuideCastItem {
  readonly name: string;
  readonly badge: string;
  readonly detail: string;
  readonly tone: FrameTone;
}

export interface ProtocolGuideData {
  readonly title: string;
  readonly subtitle: string;
  readonly mascotNote: string;
  readonly whyHeading: string;
  readonly whyBody: string;
  readonly clockItems: readonly ProtocolGuideClockItem[];
  readonly castItems: readonly ProtocolGuideCastItem[];
  readonly deepDiveHeading: string;
  readonly deepDiveBody: string;
  readonly sourceLabel: string;
  readonly references: readonly ClientReference[];
}

export interface ProtocolSpecItem {
  readonly code: string;
  readonly name: string;
  readonly summary: string;
}

export interface ProtocolSpecData {
  readonly chainName: string;
  readonly forkName: string;
  readonly tagline: string;
  readonly clientRef: string;
  readonly cadenceLabel: string;
  readonly features: readonly ProtocolSpecItem[];
  readonly notes: readonly ProtocolSpecItem[];
  readonly references: readonly ClientReference[];
}

export interface ProtocolTier1Tag {
  readonly text: string;
  readonly tone: FrameTone;
}

export interface ProtocolTier1Data {
  readonly title: string;
  readonly timing: string;
  readonly subtitle: string;
  readonly active: boolean;
  readonly chartTitle: string;
  readonly chartRightLabel: string;
  readonly stepBars: readonly ProtocolStepBar[];
  readonly cardHeadline: string;
  readonly cardTags: readonly ProtocolTier1Tag[];
  readonly cardFooter: string;
  readonly sealLabel: string;
  readonly sealTone: FrameTone;
  readonly sealStamped: boolean;
  readonly proposerMood: 'idle' | 'happy' | 'alert';
  readonly inspect: ProtocolInspectable;
}

export interface ProtocolTier2Badge {
  readonly text: string;
  readonly tone: FrameTone;
}

export interface ProtocolTier2Data {
  readonly title: string;
  readonly timing: string;
  readonly subtitle: string;
  readonly active: boolean;
  readonly topMeter: ProtocolMeter;
  readonly topBadge?: ProtocolTier2Badge;
  readonly bottomMeter: ProtocolMeter;
  readonly bottomBadge?: ProtocolTier2Badge;
  readonly parcelState: 'none' | 'arriving' | 'delivered' | 'withheld';
  readonly parcelBlobs: number;
  readonly inspect: ProtocolInspectable;
}

export interface ProtocolTier3Data {
  readonly title: string;
  readonly timing: string;
  readonly subtitle: string;
  readonly active: boolean;
  readonly meters: readonly ProtocolMeter[];
  readonly sealLabel: string;
  readonly sealTone: FrameTone;
  readonly inspectorSign: 'none' | 'full' | 'empty';
  readonly graphTitle: string;
  readonly graphBadge: ProtocolTier2Badge;
  readonly graphNodes: readonly ProtocolGraphNode[];
  readonly inspect: ProtocolInspectable;
}

export interface ProtocolTier4Data {
  readonly title: string;
  readonly subtitle: string;
  readonly active: boolean;
  readonly ribbon: readonly ProtocolRibbonBlock[];
  readonly footerCells: readonly ProtocolFooterCell[];
}

export interface ProtocolFrame {
  readonly chainId: LiveChainId;
  readonly chainName: string;
  readonly shortName: string;
  readonly forkName: string;
  readonly mascotSpecies: MascotSpecies;
  readonly accent: ChainAccent;
  readonly roundLabel: string;
  readonly epochLabel: string;
  readonly visualTimeMs: number;
  readonly visualDurationMs: number;
  readonly realTimeDisplay: string;
  readonly realCadenceTag: string;
  readonly phases: readonly ProtocolPhase[];
  readonly activePhaseIndex: number;
  readonly scenarioId: string;
  readonly scenarioNote: string;
  readonly meadowTitle: string;
  readonly meadowSubtitle: string;
  readonly producers: readonly ProtocolProducer[];
  readonly voters: ProtocolVoterGroup;
  readonly keeperLabel: string;
  readonly keeperDefaultCallout: string;
  readonly flyingPackets: readonly ProtocolFlyingPacket[];
  readonly tier1: ProtocolTier1Data;
  readonly tier2: ProtocolTier2Data;
  readonly tier3: ProtocolTier3Data;
  readonly tier4: ProtocolTier4Data;
  readonly guide: ProtocolGuideData;
  readonly spec: ProtocolSpecData;
}

export interface ProtocolStepResult {
  readonly frame: ProtocolFrame;
  readonly events: readonly ProtocolEvent[];
}

export interface ProtocolEngine {
  readonly chainId: LiveChainId;
  readonly scenarios: readonly ProtocolScenario[];
  getFrame(overrideVisualMs?: number): ProtocolFrame;
  step(deltaMs: number): ProtocolStepResult;
  seek(visualMs: number): ProtocolFrame;
  advanceRound(): ProtocolStepResult;
  setScenario(scenarioId: string): ProtocolFrame;
}
