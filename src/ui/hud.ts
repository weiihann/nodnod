import {
  SLOT_DURATION_MS,
  type GlamsterdamQuarterId,
} from '../chains/ethereum-glamsterdam/constants.ts';
import type { GlamsterdamSnapshot } from '../chains/ethereum-glamsterdam/engine.ts';
import { GLAMSTERDAM_SCENARIOS } from '../chains/ethereum-glamsterdam/scenarios.ts';
import {
  LIVE_CHAINS,
  getLiveChainEntry,
  type LiveChainEntry,
} from '../core/liveCatalog.ts';
import type {
  LiveChainId,
  ProtocolFrame,
  ProtocolPhase,
  ProtocolScenario,
} from '../core/protocol.ts';
import type { ScenarioId } from '../core/types.ts';

export type UiThemeId = 'eth-sky' | 'aurora' | 'cloud-blush' | 'fjord-mint';

export const UI_THEMES: readonly UiThemeId[] = [
  'eth-sky',
  'aurora',
  'cloud-blush',
  'fjord-mint',
] as const;

export type PlaybackSpeed = 0.5 | 1 | 2;

export interface HudViewState {
  readonly activeChainId: LiveChainId;
  readonly paused: boolean;
  readonly speed: PlaybackSpeed;
  readonly sfxEnabled: boolean;
  readonly audioEnabled: boolean;
  readonly theme: UiThemeId;
}

export interface HudCallbacks {
  readonly onSelectChain: (chainId: LiveChainId) => void;
  readonly onSeek: (slotTimeMs: number) => void;
  readonly onScrubChange?: (scrubbing: boolean) => void;
  readonly onTogglePause: () => void;
  readonly onCycleSpeed: () => void;
  readonly onNextSlot: () => void;
  readonly onToggleSfx: () => void;
  readonly onToggleAudio: () => void;
  readonly onCycleTheme: () => void;
  readonly onSelectScenario: (scenarioId: string) => void;
  readonly onOpenGuide?: () => void;
  readonly onOpenSpec?: () => void;
}

export interface HudElements {
  readonly topBar: HTMLElement;
  readonly chainBar: HTMLElement;
  readonly scenarioBar: HTMLElement;
  readonly phaseBanner: HTMLElement;
}

interface QuarterSlotRefs {
  readonly container: HTMLElement;
  readonly secEl: HTMLElement;
  readonly tagEl: HTMLElement;
}

interface ScenarioItemDescriptor {
  readonly id: string;
  readonly label: string;
  readonly tone: string;
  readonly title: string;
}

interface ChainCardRefs {
  readonly button: HTMLButtonElement;
  readonly badge: HTMLElement;
}

const ETH_SCENARIO_PILL_LABELS = {
  'live-loop': 'LIVE LOOP',
  'happy-full': 'HAPPY FULL',
  'late-payload-empty': 'LATE PAYLOAD',
  'da-failure-empty': 'DA MISS',
  'missed-block': 'MISSED BLOCK',
  'proposer-reorg': 'BOOST REORG',
  'epoch-finality': 'EPOCH FINALITY',
} as const satisfies Record<ScenarioId, string>;

const ETH_QUARTER_STEP_LABELS = {
  Q1_PROPOSAL: 'STEP 1/4 · 0s–3s',
  Q2_ATTESTATION: 'STEP 2/4 · 3s–6s',
  Q3_PAYLOAD_REVEAL: 'STEP 3/4 · 6s–9s',
  Q4_PTC_VERDICT: 'STEP 4/4 · 9s–12s',
} as const satisfies Record<GlamsterdamQuarterId, string>;

const ETH_QUARTER_INDEX = {
  Q1_PROPOSAL: 0,
  Q2_ATTESTATION: 1,
  Q3_PAYLOAD_REVEAL: 2,
  Q4_PTC_VERDICT: 3,
} as const satisfies Record<GlamsterdamQuarterId, number>;

const ETH_QUARTER_SEGMENTS: readonly {
  readonly sec: string;
  readonly tag: string;
}[] = [
  { sec: '0s', tag: 'PROPOSE' },
  { sec: '3s', tag: 'ATTEST' },
  { sec: '6s', tag: 'PAYLOAD' },
  { sec: '9s', tag: 'PTC · 12s' },
];

const THEME_LABELS = {
  'eth-sky': 'SKY',
  aurora: 'AURORA',
  'cloud-blush': 'CLOUD',
  'fjord-mint': 'MINT',
} as const satisfies Record<UiThemeId, string>;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function isDarkTheme(theme: UiThemeId): boolean {
  return theme === 'aurora';
}

function accentForTheme(entry: LiveChainEntry, dark: boolean): string {
  return dark ? entry.accent.primaryDark : entry.accent.primaryLight;
}

function extractPhaseStartLabel(realTimeRange: string, index: number): string {
  const trimmed = realTimeRange.trim();
  if (trimmed.length === 0) {
    return `P${index + 1}`;
  }
  const parts = trimmed.split(/(?:->|–|—|-|\bto\b)/);
  const first = (parts[0] ?? '').trim();
  if (first.length === 0) {
    return `P${index + 1}`;
  }
  if (/[a-zA-Z%]$/.test(first)) {
    return first;
  }
  const unitMatch = trimmed.match(/(ms|s)\b/i);
  return unitMatch !== null ? `${first}${unitMatch[1]}` : first;
}

function buildEthereumScenarioItems(): readonly ScenarioItemDescriptor[] {
  return GLAMSTERDAM_SCENARIOS.map((def) => ({
    id: def.id,
    label: ETH_SCENARIO_PILL_LABELS[def.id],
    tone: def.outcomeBadge,
    title: def.summary,
  }));
}

function buildProtocolScenarioItems(
  scenarios: readonly ProtocolScenario[],
): readonly ScenarioItemDescriptor[] {
  return scenarios.map((item) => ({
    id: item.id,
    label: item.shortLabel.toUpperCase(),
    tone: item.badgeTone,
    title: item.summary,
  }));
}

export class HudController {
  private readonly callbacks: HudCallbacks;
  private readonly chainTrigger: HTMLButtonElement;
  private readonly chainLabelEl: HTMLElement;
  private readonly chainPopover: HTMLElement;
  private readonly chainTabs = new Map<LiveChainId, HTMLButtonElement>();
  private readonly chainCards = new Map<LiveChainId, ChainCardRefs>();
  private readonly slotTextEl: HTMLElement;
  private readonly epochTextEl: HTMLElement;
  private readonly timeTextEl: HTMLElement;
  private readonly vernierRuler: HTMLElement;
  private readonly vernierFill: HTMLElement;
  private readonly vernierQuartersEl: HTMLElement;
  private readonly vernierNeedleRail: HTMLElement;
  private readonly quarterRefs: QuarterSlotRefs[] = [];
  private readonly pauseBtn: HTMLButtonElement;
  private readonly speedBtn: HTMLButtonElement;
  private readonly sfxBtn: HTMLButtonElement;
  private readonly audioBtn: HTMLButtonElement;
  private readonly themeBtn: HTMLButtonElement;
  private readonly themeLabelEl: HTMLElement;
  private readonly scenarioStripEl: HTMLElement;
  private readonly scenarioBtns = new Map<string, HTMLButtonElement>();
  private readonly specBtnEl: HTMLButtonElement | null;
  private readonly phaseBannerEl: HTMLElement;
  private readonly phaseBadgeEl: HTMLElement;
  private readonly phaseTextEl: HTMLElement;
  private readonly phaseNoteEl: HTMLElement;
  private readonly phaseToggleBtn: HTMLButtonElement;

  private slotDurationMs = SLOT_DURATION_MS;
  private scrubbing = false;
  private activePointerId: number | null = null;
  private popoverOpen = false;
  private bannerCollapsed = false;

  private renderedChainId: LiveChainId | null = null;
  private lastDurationMs = SLOT_DURATION_MS;
  private lastQuarterDigest = '';
  private lastSlotText = '';
  private lastEpochText = '';
  private lastTimeText = '';
  private lastRatioPermille = -1;
  private lastActivePhaseIndex = -1;
  private lastPhaseBadge = '';
  private lastScenarioId: string | null = null;
  private lastPlainEnglish = '';
  private lastScenarioNote = '';
  private lastPaused: boolean | null = null;
  private lastSpeed: PlaybackSpeed | null = null;
  private lastSfx: boolean | null = null;
  private lastAudio: boolean | null = null;
  private lastTheme: UiThemeId | null = null;

  private readonly handleDocClick: (event: MouseEvent) => void;
  private readonly handleKeyDown: (event: KeyboardEvent) => void;

  constructor(elements: HudElements, callbacks: HudCallbacks) {
    this.callbacks = callbacks;
    this.phaseBannerEl = elements.phaseBanner;

    const brandGroup = document.createElement('div');
    brandGroup.className = 'hud-brand-group';

    const brand = document.createElement('div');
    brand.className = 'hud-brand';
    const brandMark = document.createElement('span');
    brandMark.className = 'hud-brand-mark';
    brandMark.setAttribute('aria-hidden', 'true');
    brandMark.textContent = '◆';
    const brandText = document.createElement('span');
    brandText.textContent = 'NODNOD';
    brand.append(brandMark, brandText);

    const switcher = document.createElement('div');
    switcher.className = 'chain-switcher';

    this.chainTrigger = document.createElement('button');
    this.chainTrigger.type = 'button';
    this.chainTrigger.className = 'chain-trigger';
    this.chainTrigger.setAttribute('aria-haspopup', 'true');
    this.chainTrigger.setAttribute('aria-expanded', 'false');

    const chainDot = document.createElement('span');
    chainDot.className = 'chain-dot';
    chainDot.setAttribute('aria-hidden', 'true');

    this.chainLabelEl = document.createElement('span');
    this.chainLabelEl.className = 'chain-label';
    this.chainLabelEl.textContent = 'ETHEREUM · GLAMSTERDAM';

    const chainCaret = document.createElement('span');
    chainCaret.className = 'chain-caret';
    chainCaret.setAttribute('aria-hidden', 'true');
    chainCaret.textContent = '▾';

    this.chainTrigger.append(chainDot, this.chainLabelEl, chainCaret);
    this.chainTrigger.addEventListener('click', (event) => {
      event.stopPropagation();
      this.setPopoverOpen(!this.popoverOpen);
    });

    this.chainPopover = document.createElement('div');
    this.chainPopover.className = 'chain-popover';
    this.chainPopover.hidden = true;

    const popHead = document.createElement('div');
    popHead.className = 'chain-popover-head';
    const popTitle = document.createElement('span');
    popTitle.textContent = 'Live Consensus Chains';
    const popCount = document.createElement('span');
    popCount.textContent = `${LIVE_CHAINS.length} LIVE`;
    popHead.append(popTitle, popCount);
    this.chainPopover.appendChild(popHead);

    const chainTabFragment = document.createDocumentFragment();
    for (const entry of LIVE_CHAINS) {
      const tab = this.buildChainTab(entry);
      this.chainTabs.set(entry.id, tab);
      chainTabFragment.appendChild(tab);

      const cardRefs = this.buildChainPopoverCard(entry);
      this.chainCards.set(entry.id, cardRefs);
      this.chainPopover.appendChild(cardRefs.button);
    }
    elements.chainBar.replaceChildren(chainTabFragment);

    switcher.append(this.chainTrigger, this.chainPopover);
    brandGroup.append(brand, switcher);

    const vernierWrap = document.createElement('div');
    vernierWrap.className = 'vernier-wrap';

    const readout = document.createElement('div');
    readout.className = 'slot-readout';

    this.slotTextEl = document.createElement('span');
    this.slotTextEl.className = 'slot-readout-slot';
    this.slotTextEl.textContent = 'S--';

    const sep1 = document.createElement('span');
    sep1.className = 'slot-readout-sep';
    sep1.textContent = '·';

    this.epochTextEl = document.createElement('span');
    this.epochTextEl.className = 'slot-readout-epoch';
    this.epochTextEl.textContent = 'EP--';

    const sep2 = document.createElement('span');
    sep2.className = 'slot-readout-sep';
    sep2.textContent = '·';

    this.timeTextEl = document.createElement('span');
    this.timeTextEl.className = 'slot-readout-time';
    this.timeTextEl.textContent = '00.0s';

    readout.append(this.slotTextEl, sep1, this.epochTextEl, sep2, this.timeTextEl);

    this.vernierRuler = document.createElement('div');
    this.vernierRuler.className = 'vernier-ruler';
    this.vernierRuler.setAttribute('role', 'slider');
    this.vernierRuler.setAttribute('tabindex', '0');
    this.vernierRuler.setAttribute('aria-label', 'Consensus round vernier scrubber');
    this.vernierRuler.setAttribute('aria-valuemin', '0');
    this.vernierRuler.setAttribute('aria-valuemax', String(SLOT_DURATION_MS));
    this.vernierRuler.setAttribute('aria-valuenow', '0');

    this.vernierFill = document.createElement('div');
    this.vernierFill.className = 'vernier-fill';

    const ticks = document.createElement('div');
    ticks.className = 'vernier-ticks';

    this.vernierQuartersEl = document.createElement('div');
    this.vernierQuartersEl.className = 'vernier-quarters';

    this.setQuarterLabels(
      ETH_QUARTER_SEGMENTS.map((seg) => ({ sec: seg.sec, tag: seg.tag, weight: 1 })),
    );

    this.vernierNeedleRail = document.createElement('div');
    this.vernierNeedleRail.className = 'vernier-needle-rail';
    const needle = document.createElement('div');
    needle.className = 'vernier-needle';
    this.vernierNeedleRail.appendChild(needle);

    this.vernierRuler.append(
      this.vernierFill,
      ticks,
      this.vernierQuartersEl,
      this.vernierNeedleRail,
    );
    this.bindVernierEvents();

    vernierWrap.append(readout, this.vernierRuler);

    const controls = document.createElement('div');
    controls.className = 'hud-controls';

    this.pauseBtn = document.createElement('button');
    this.pauseBtn.type = 'button';
    this.pauseBtn.className = 'hud-btn hud-btn-icon';
    this.pauseBtn.setAttribute('aria-label', 'Pause or resume simulation');
    this.pauseBtn.textContent = '❚❚';
    this.pauseBtn.addEventListener('click', () => this.callbacks.onTogglePause());

    this.speedBtn = document.createElement('button');
    this.speedBtn.type = 'button';
    this.speedBtn.className = 'hud-btn';
    this.speedBtn.setAttribute('aria-label', 'Cycle playback speed');
    this.speedBtn.textContent = '1x';
    this.speedBtn.addEventListener('click', () => this.callbacks.onCycleSpeed());

    const nextSlotBtn = document.createElement('button');
    nextSlotBtn.type = 'button';
    nextSlotBtn.className = 'hud-btn hud-btn-icon';
    nextSlotBtn.setAttribute('aria-label', 'Advance to next slot or round');
    nextSlotBtn.title = 'Next slot / round';
    nextSlotBtn.textContent = '▸|';
    nextSlotBtn.addEventListener('click', () => this.callbacks.onNextSlot());

    const divider = document.createElement('span');
    divider.className = 'hud-divider';
    divider.setAttribute('aria-hidden', 'true');

    this.sfxBtn = document.createElement('button');
    this.sfxBtn.type = 'button';
    this.sfxBtn.className = 'hud-btn';
    this.sfxBtn.setAttribute('aria-label', 'Toggle procedural sound effects');
    const sfxIcon = document.createElement('span');
    sfxIcon.setAttribute('aria-hidden', 'true');
    sfxIcon.textContent = '✦';
    const sfxLabel = document.createElement('span');
    sfxLabel.className = 'hud-btn-label';
    sfxLabel.textContent = 'SFX';
    this.sfxBtn.append(sfxIcon, sfxLabel);
    this.sfxBtn.addEventListener('click', () => this.callbacks.onToggleSfx());

    this.audioBtn = document.createElement('button');
    this.audioBtn.type = 'button';
    this.audioBtn.className = 'hud-btn';
    this.audioBtn.setAttribute('aria-label', 'Toggle ambient lo-fi synth');
    const audioIcon = document.createElement('span');
    audioIcon.setAttribute('aria-hidden', 'true');
    audioIcon.textContent = '♪';
    const audioLabel = document.createElement('span');
    audioLabel.className = 'hud-btn-label';
    audioLabel.textContent = 'AUDIO';
    this.audioBtn.append(audioIcon, audioLabel);
    this.audioBtn.addEventListener('click', () => this.callbacks.onToggleAudio());

    this.themeBtn = document.createElement('button');
    this.themeBtn.type = 'button';
    this.themeBtn.className = 'hud-btn';
    this.themeBtn.setAttribute('aria-label', 'Cycle pastel color theme');
    const themeIcon = document.createElement('span');
    themeIcon.setAttribute('aria-hidden', 'true');
    themeIcon.textContent = '◐';
    const themeSwatch = document.createElement('span');
    themeSwatch.className = 'theme-swatch';
    themeSwatch.setAttribute('aria-hidden', 'true');
    this.themeLabelEl = document.createElement('span');
    this.themeLabelEl.className = 'hud-btn-label';
    this.themeLabelEl.textContent = 'THEME';
    this.themeBtn.append(themeIcon, themeSwatch, this.themeLabelEl);
    this.themeBtn.addEventListener('click', () => this.callbacks.onCycleTheme());

    controls.append(
      this.pauseBtn,
      this.speedBtn,
      nextSlotBtn,
      divider,
      this.sfxBtn,
      this.audioBtn,
      this.themeBtn,
    );

    elements.topBar.replaceChildren(brandGroup, vernierWrap, controls);

    this.scenarioStripEl = document.createElement('div');
    this.scenarioStripEl.className = 'scenario-strip';

    const scenarioActions = document.createElement('div');
    scenarioActions.className = 'scenario-actions';

    if (this.callbacks.onOpenGuide !== undefined) {
      const guideBtn = document.createElement('button');
      guideBtn.type = 'button';
      guideBtn.className = 'scenario-guide-btn';
      guideBtn.setAttribute('aria-label', 'Open interactive consensus visual guide');
      const longLabel = document.createElement('span');
      longLabel.className = 'guide-label-long';
      longLabel.textContent = '? HOW IT WORKS';
      const shortLabel = document.createElement('span');
      shortLabel.className = 'guide-label-short';
      shortLabel.textContent = '? GUIDE';
      guideBtn.append(longLabel, shortLabel);
      guideBtn.addEventListener('click', () => this.callbacks.onOpenGuide?.());
      scenarioActions.appendChild(guideBtn);
    }

    if (this.callbacks.onOpenSpec !== undefined) {
      const specBtn = document.createElement('button');
      specBtn.type = 'button';
      specBtn.className = 'scenario-spec-btn';
      specBtn.textContent = 'GLOAS SPEC';
      specBtn.addEventListener('click', () => this.callbacks.onOpenSpec?.());
      scenarioActions.appendChild(specBtn);
      this.specBtnEl = specBtn;
    } else {
      this.specBtnEl = null;
    }

    if (scenarioActions.childElementCount > 0) {
      elements.scenarioBar.replaceChildren(this.scenarioStripEl, scenarioActions);
    } else {
      elements.scenarioBar.replaceChildren(this.scenarioStripEl);
    }

    this.phaseBadgeEl = document.createElement('span');
    this.phaseBadgeEl.className = 'phase-badge';
    this.phaseBadgeEl.textContent = ETH_QUARTER_STEP_LABELS.Q1_PROPOSAL;

    const bannerBody = document.createElement('div');
    bannerBody.className = 'phase-banner-body';

    this.phaseTextEl = document.createElement('span');
    this.phaseTextEl.className = 'phase-banner-text';

    this.phaseNoteEl = document.createElement('span');
    this.phaseNoteEl.className = 'phase-banner-note';

    bannerBody.append(this.phaseTextEl, this.phaseNoteEl);

    const bannerActions = document.createElement('div');
    bannerActions.className = 'phase-banner-actions';

    if (this.callbacks.onOpenGuide !== undefined) {
      const inlineGuideBtn = document.createElement('button');
      inlineGuideBtn.type = 'button';
      inlineGuideBtn.className = 'phase-guide-btn';
      inlineGuideBtn.textContent = 'Guide →';
      inlineGuideBtn.setAttribute('aria-label', 'Open interactive consensus guide');
      inlineGuideBtn.addEventListener('click', () => this.callbacks.onOpenGuide?.());
      bannerActions.appendChild(inlineGuideBtn);
    }

    this.phaseToggleBtn = document.createElement('button');
    this.phaseToggleBtn.type = 'button';
    this.phaseToggleBtn.className = 'phase-toggle';
    this.phaseToggleBtn.setAttribute('aria-expanded', 'true');
    this.phaseToggleBtn.setAttribute('aria-label', 'Collapse or expand live phase explanation');
    this.phaseToggleBtn.textContent = '−';
    this.phaseToggleBtn.addEventListener('click', () => {
      this.bannerCollapsed = !this.bannerCollapsed;
      this.phaseBannerEl.classList.toggle('is-collapsed', this.bannerCollapsed);
      this.phaseToggleBtn.setAttribute('aria-expanded', String(!this.bannerCollapsed));
      this.phaseToggleBtn.textContent = this.bannerCollapsed ? '+' : '−';
    });

    bannerActions.appendChild(this.phaseToggleBtn);

    this.phaseBannerEl.replaceChildren(this.phaseBadgeEl, bannerBody, bannerActions);

    this.handleDocClick = (event: MouseEvent): void => {
      if (!this.popoverOpen) {
        return;
      }
      const target = event.target;
      if (target instanceof Node && !switcher.contains(target)) {
        this.setPopoverOpen(false);
      }
    };

    this.handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && this.popoverOpen) {
        this.setPopoverOpen(false);
      }
    };

    document.addEventListener('click', this.handleDocClick);
    window.addEventListener('keydown', this.handleKeyDown);
  }

  update(snapshot: GlamsterdamSnapshot, state: HudViewState): void {
    this.ensureChainLayout('ethereum-glamsterdam', buildEthereumScenarioItems());
    this.setQuarterLabels(
      ETH_QUARTER_SEGMENTS.map((seg) => ({ sec: seg.sec, tag: seg.tag, weight: 1 })),
    );

    const durationMs = snapshot.slotDurationMs > 0 ? snapshot.slotDurationMs : SLOT_DURATION_MS;
    this.syncDuration(durationMs);

    const slotText = `S${snapshot.slot}`;
    const epochText = `EP ${snapshot.epoch}`;
    const timeText = `${(snapshot.slotTimeMs / 1000).toFixed(1).padStart(4, '0')}s`;
    this.syncReadout(slotText, epochText, timeText);
    this.syncProgress(snapshot.slotTimeMs, durationMs);

    const quarterIdx = ETH_QUARTER_INDEX[snapshot.quarter];
    this.syncActivePhase(
      quarterIdx,
      ETH_QUARTER_STEP_LABELS[snapshot.quarter],
      snapshot.activePhase.plainEnglish,
      snapshot.scenarioNote,
    );
    this.syncScenarioHighlight(snapshot.scenario);
    this.syncControls(state);
  }

  updateProtocol(
    frame: ProtocolFrame,
    scenarios: readonly ProtocolScenario[],
    state: HudViewState,
  ): void {
    this.ensureChainLayout(frame.chainId, buildProtocolScenarioItems(scenarios));
    this.setQuarterLabels(this.buildProtocolQuarterLabels(frame.phases, frame.realCadenceTag));

    const durationMs = frame.visualDurationMs > 0 ? frame.visualDurationMs : 8000;
    this.syncDuration(durationMs);

    this.syncReadout(frame.roundLabel, frame.epochLabel, frame.realTimeDisplay);
    this.syncProgress(frame.visualTimeMs, durationMs);

    const activePhase = frame.phases[frame.activePhaseIndex] ?? frame.phases[0];
    const badgeText =
      activePhase !== undefined
        ? `${activePhase.stepLabel} · ${activePhase.realTimeRange}`
        : `STEP ${frame.activePhaseIndex + 1}/4`;
    const plainEnglish = activePhase?.plainEnglish ?? frame.scenarioNote;
    this.syncActivePhase(frame.activePhaseIndex, badgeText, plainEnglish, frame.scenarioNote);
    this.syncScenarioHighlight(frame.scenarioId);
    this.syncControls(state);
  }

  setTheme(theme: UiThemeId): void {
    this.lastTheme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    this.themeLabelEl.textContent = THEME_LABELS[theme];
    const dark = isDarkTheme(theme);
    for (const entry of LIVE_CHAINS) {
      const dotColor = accentForTheme(entry, dark);
      const tab = this.chainTabs.get(entry.id);
      tab?.style.setProperty('--tab-dot', dotColor);
      const card = this.chainCards.get(entry.id);
      card?.button.style.setProperty('--tab-dot', dotColor);
    }
  }

  destroy(): void {
    document.removeEventListener('click', this.handleDocClick);
    window.removeEventListener('keydown', this.handleKeyDown);
  }

  private buildChainTab(entry: LiveChainEntry): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chain-tab';
    btn.dataset.chain = entry.id;
    btn.setAttribute('aria-pressed', 'false');
    btn.style.setProperty('--tab-dot', entry.accent.primaryLight);
    btn.title = `${entry.name} · ${entry.forkName} (${entry.cadenceLabel} · ${entry.mascotName})`;

    const dot = document.createElement('span');
    dot.className = 'chain-tab-dot';
    dot.setAttribute('aria-hidden', 'true');

    const name = document.createElement('span');
    name.className = 'chain-tab-name';
    name.textContent = entry.name;

    const sep = document.createElement('span');
    sep.className = 'chain-tab-sep';
    sep.setAttribute('aria-hidden', 'true');
    sep.textContent = '·';

    const fork = document.createElement('span');
    fork.className = 'chain-tab-fork';
    fork.textContent = entry.forkName;

    btn.append(dot, name, sep, fork);
    btn.addEventListener('click', () => {
      this.callbacks.onSelectChain(entry.id);
    });
    return btn;
  }

  private buildChainPopoverCard(entry: LiveChainEntry): ChainCardRefs {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'chain-card';
    card.dataset.chain = entry.id;
    card.style.setProperty('--tab-dot', entry.accent.primaryLight);

    const top = document.createElement('div');
    top.className = 'chain-card-top';

    const nameWrap = document.createElement('span');
    nameWrap.className = 'chain-card-name-wrap';

    const dot = document.createElement('span');
    dot.className = 'chain-tab-dot';
    dot.setAttribute('aria-hidden', 'true');

    const name = document.createElement('span');
    name.className = 'chain-card-name';
    name.textContent = `${entry.name} · ${entry.forkName}`;

    nameWrap.append(dot, name);

    const badge = document.createElement('span');
    badge.className = 'chain-card-badge';
    badge.textContent = 'LIVE';

    top.append(nameWrap, badge);

    const meta = document.createElement('div');
    meta.className = 'chain-card-meta';
    meta.textContent = `${entry.cadenceLabel} · ${entry.mascotName} · ${entry.clientRef}`;

    const desc = document.createElement('div');
    desc.className = 'chain-card-desc';
    desc.textContent = entry.tagline;

    card.append(top, meta, desc);
    card.addEventListener('click', () => {
      this.setPopoverOpen(false);
      this.callbacks.onSelectChain(entry.id);
    });

    return { button: card, badge };
  }

  private ensureChainLayout(
    chainId: LiveChainId,
    scenarioItems: readonly ScenarioItemDescriptor[],
  ): void {
    if (this.renderedChainId === chainId) {
      return;
    }

    this.renderedChainId = chainId;
    const entry = getLiveChainEntry(chainId);
    this.chainLabelEl.textContent = `${entry.name.toUpperCase()} · ${entry.forkName.toUpperCase()}`;

    if (this.specBtnEl !== null) {
      this.specBtnEl.textContent = entry.specButtonLabel;
    }

    for (const [id, tab] of this.chainTabs.entries()) {
      const isActive = id === chainId;
      tab.classList.toggle('is-active', isActive);
      tab.setAttribute('aria-pressed', String(isActive));
    }

    for (const [id, refs] of this.chainCards.entries()) {
      const isActive = id === chainId;
      refs.button.classList.toggle('is-active', isActive);
      refs.button.setAttribute('aria-pressed', String(isActive));
      refs.badge.classList.toggle('is-active', isActive);
      refs.badge.textContent = isActive ? 'ACTIVE' : 'LIVE';
    }

    this.rebuildScenarioStrip(scenarioItems);

    this.lastSlotText = '';
    this.lastEpochText = '';
    this.lastTimeText = '';
    this.lastRatioPermille = -1;
    this.lastActivePhaseIndex = -1;
    this.lastPhaseBadge = '';
    this.lastScenarioId = null;
    this.lastPlainEnglish = '';
    this.lastScenarioNote = '';
  }

  private rebuildScenarioStrip(items: readonly ScenarioItemDescriptor[]): void {
    this.scenarioBtns.clear();
    const fragment = document.createDocumentFragment();

    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'scenario-pill';
      btn.dataset.scenario = item.id;
      btn.dataset.tone = item.tone;
      btn.setAttribute('aria-pressed', 'false');
      btn.title = item.title;

      const dot = document.createElement('span');
      dot.className = 'scenario-pill-dot';
      dot.setAttribute('aria-hidden', 'true');

      const label = document.createElement('span');
      label.textContent = item.label;

      btn.append(dot, label);
      btn.addEventListener('click', () => this.callbacks.onSelectScenario(item.id));
      fragment.appendChild(btn);
      this.scenarioBtns.set(item.id, btn);
    }

    this.scenarioStripEl.replaceChildren(fragment);
  }

  private buildProtocolQuarterLabels(
    phases: readonly ProtocolPhase[],
    cadenceTag: string,
  ): readonly { readonly sec: string; readonly tag: string; readonly weight: number }[] {
    const count = Math.max(1, phases.length);
    const result: { readonly sec: string; readonly tag: string; readonly weight: number }[] = [];
    for (let i = 0; i < count; i += 1) {
      const phase = phases[i];
      if (phase === undefined) {
        result.push({ sec: `P${i + 1}`, tag: cadenceTag, weight: 1 });
      } else {
        const sec = extractPhaseStartLabel(phase.realTimeRange, i);
        const isLast = i === count - 1;
        const tag =
          isLast && cadenceTag.length > 0 && !phase.shortLabel.includes(cadenceTag)
            ? `${phase.shortLabel.toUpperCase()} · ${cadenceTag}`
            : phase.shortLabel.toUpperCase();
        const weight = Math.max(1, phase.endMs - phase.startMs);
        result.push({ sec, tag, weight });
      }
    }
    return result;
  }

  private setQuarterLabels(
    segments: readonly { readonly sec: string; readonly tag: string; readonly weight: number }[],
  ): void {
    const digest = segments.map((s) => `${s.sec}|${s.tag}|${s.weight}`).join('||');
    if (digest === this.lastQuarterDigest) {
      return;
    }
    this.lastQuarterDigest = digest;

    if (this.quarterRefs.length !== segments.length) {
      this.quarterRefs.length = 0;
      const frag = document.createDocumentFragment();
      for (const seg of segments) {
        const qEl = document.createElement('div');
        qEl.className = 'vernier-q';

        const secSpan = document.createElement('span');
        secSpan.className = 'vernier-q-sec';
        secSpan.textContent = seg.sec;

        const tagSpan = document.createElement('span');
        tagSpan.className = 'vernier-q-tag';
        tagSpan.textContent = seg.tag;

        qEl.append(secSpan, tagSpan);
        frag.appendChild(qEl);
        this.quarterRefs.push({ container: qEl, secEl: secSpan, tagEl: tagSpan });
      }
      this.vernierQuartersEl.replaceChildren(frag);
      this.lastActivePhaseIndex = -1;
    } else {
      for (let i = 0; i < this.quarterRefs.length; i += 1) {
        const ref = this.quarterRefs[i];
        const seg = segments[i];
        if (ref !== undefined && seg !== undefined) {
          ref.secEl.textContent = seg.sec;
          ref.tagEl.textContent = seg.tag;
        }
      }
    }

    this.vernierQuartersEl.style.gridTemplateColumns = segments
      .map((seg) => `${seg.weight}fr`)
      .join(' ');
  }

  private syncDuration(durationMs: number): void {
    this.slotDurationMs = durationMs;
    if (this.lastDurationMs !== durationMs) {
      this.lastDurationMs = durationMs;
      this.vernierRuler.setAttribute('aria-valuemax', String(durationMs));
    }
  }

  private syncReadout(slotText: string, epochText: string, timeText: string): void {
    if (this.lastSlotText !== slotText) {
      this.lastSlotText = slotText;
      this.slotTextEl.textContent = slotText;
    }
    if (this.lastEpochText !== epochText) {
      this.lastEpochText = epochText;
      this.epochTextEl.textContent = epochText;
      this.epochTextEl.title = epochText;
    }
    if (this.lastTimeText !== timeText) {
      this.lastTimeText = timeText;
      this.timeTextEl.textContent = timeText;
    }
  }

  private syncProgress(timeMs: number, durationMs: number): void {
    const ratio = clamp01(timeMs / Math.max(1, durationMs));
    const permille = Math.round(ratio * 1000);
    if (this.lastRatioPermille !== permille) {
      this.lastRatioPermille = permille;
      this.vernierFill.style.transform = `scaleX(${ratio.toFixed(4)})`;
      this.vernierNeedleRail.style.transform = `translate3d(${(ratio * 100).toFixed(2)}%, 0, 0)`;
      this.vernierRuler.setAttribute('aria-valuenow', String(Math.round(timeMs)));
    }
  }

  private syncActivePhase(
    phaseIndex: number,
    badgeText: string,
    plainEnglish: string,
    scenarioNote: string,
  ): void {
    const clampedIndex = Math.max(0, Math.min(this.quarterRefs.length - 1, phaseIndex));
    if (this.lastActivePhaseIndex !== clampedIndex) {
      if (this.lastActivePhaseIndex >= 0) {
        this.quarterRefs[this.lastActivePhaseIndex]?.container.classList.remove('is-active');
      }
      this.quarterRefs[clampedIndex]?.container.classList.add('is-active');
      this.lastActivePhaseIndex = clampedIndex;
    }

    if (this.lastPhaseBadge !== badgeText) {
      this.lastPhaseBadge = badgeText;
      this.phaseBadgeEl.textContent = badgeText;
    }

    if (this.lastPlainEnglish !== plainEnglish) {
      this.lastPlainEnglish = plainEnglish;
      this.phaseTextEl.textContent = plainEnglish;
    }

    if (this.lastScenarioNote !== scenarioNote) {
      this.lastScenarioNote = scenarioNote;
      this.phaseNoteEl.textContent = `Scenario: ${scenarioNote}`;
    }
  }

  private syncScenarioHighlight(scenarioId: string): void {
    if (this.lastScenarioId === scenarioId) {
      return;
    }
    if (this.lastScenarioId !== null) {
      const prevBtn = this.scenarioBtns.get(this.lastScenarioId);
      prevBtn?.classList.remove('is-active');
      prevBtn?.setAttribute('aria-pressed', 'false');
    }
    const nextBtn = this.scenarioBtns.get(scenarioId);
    nextBtn?.classList.add('is-active');
    nextBtn?.setAttribute('aria-pressed', 'true');
    this.lastScenarioId = scenarioId;
  }

  private syncControls(state: HudViewState): void {
    if (this.lastPaused !== state.paused) {
      this.lastPaused = state.paused;
      this.pauseBtn.textContent = state.paused ? '▶' : '❚❚';
      this.pauseBtn.classList.toggle('is-active', state.paused);
      this.pauseBtn.setAttribute('aria-pressed', String(state.paused));
    }

    if (this.lastSpeed !== state.speed) {
      this.lastSpeed = state.speed;
      this.speedBtn.textContent = `${state.speed}x`;
    }

    if (this.lastSfx !== state.sfxEnabled) {
      this.lastSfx = state.sfxEnabled;
      this.sfxBtn.classList.toggle('is-active', state.sfxEnabled);
      this.sfxBtn.setAttribute('aria-pressed', String(state.sfxEnabled));
    }

    if (this.lastAudio !== state.audioEnabled) {
      this.lastAudio = state.audioEnabled;
      this.audioBtn.classList.toggle('is-active', state.audioEnabled);
      this.audioBtn.setAttribute('aria-pressed', String(state.audioEnabled));
    }

    if (this.lastTheme !== state.theme) {
      this.setTheme(state.theme);
    }
  }

  private setPopoverOpen(open: boolean): void {
    this.popoverOpen = open;
    this.chainPopover.hidden = !open;
    this.chainTrigger.setAttribute('aria-expanded', String(open));
  }

  private seekFromClientX(clientX: number): void {
    const rect = this.vernierRuler.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }
    const ratio = clamp01((clientX - rect.left) / rect.width);
    const maxManualMs = Math.max(0, this.slotDurationMs - 1);
    const ms = Math.min(maxManualMs, Math.round(ratio * this.slotDurationMs));
    this.callbacks.onSeek(ms);
  }

  private bindVernierEvents(): void {
    this.vernierRuler.addEventListener('pointerdown', (event: PointerEvent) => {
      this.scrubbing = true;
      this.activePointerId = event.pointerId;
      this.callbacks.onScrubChange?.(true);
      this.vernierRuler.setPointerCapture(event.pointerId);
      this.seekFromClientX(event.clientX);
    });

    this.vernierRuler.addEventListener('pointermove', (event: PointerEvent) => {
      if (!this.scrubbing || event.pointerId !== this.activePointerId) {
        return;
      }
      this.seekFromClientX(event.clientX);
    });

    const stopScrub = (event: PointerEvent): void => {
      if (!this.scrubbing || event.pointerId !== this.activePointerId) {
        return;
      }
      this.scrubbing = false;
      this.activePointerId = null;
      this.callbacks.onScrubChange?.(false);
      if (this.vernierRuler.hasPointerCapture(event.pointerId)) {
        this.vernierRuler.releasePointerCapture(event.pointerId);
      }
    };

    this.vernierRuler.addEventListener('pointerup', stopScrub);
    this.vernierRuler.addEventListener('pointercancel', stopScrub);

    this.vernierRuler.addEventListener('keydown', (event: KeyboardEvent) => {
      const step = event.shiftKey ? 1000 : 250;
      const maxManualMs = Math.max(0, this.slotDurationMs - 1);
      const currentMs = Math.round((Math.max(0, this.lastRatioPermille) / 1000) * this.slotDurationMs);
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        this.callbacks.onSeek(Math.min(maxManualMs, currentMs + step));
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        this.callbacks.onSeek(Math.max(0, currentMs - step));
      } else if (event.key === 'Home') {
        event.preventDefault();
        this.callbacks.onSeek(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        this.callbacks.onSeek(maxManualMs);
      }
    });
  }
}
