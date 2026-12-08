import {
  SLOT_DURATION_MS,
  type GlamsterdamQuarterId,
} from '../chains/ethereum-glamsterdam/constants.ts';
import type { GlamsterdamSnapshot } from '../chains/ethereum-glamsterdam/engine.ts';
import { GLAMSTERDAM_SCENARIOS } from '../chains/ethereum-glamsterdam/scenarios.ts';
import { CHAIN_REGISTRY } from '../core/registry.ts';
import type { ChainSpec, ScenarioId } from '../core/types.ts';

export type UiThemeId = 'eth-sky' | 'aurora' | 'cloud-blush' | 'fjord-mint';

export const UI_THEMES: readonly UiThemeId[] = [
  'eth-sky',
  'aurora',
  'cloud-blush',
  'fjord-mint',
] as const;

export type PlaybackSpeed = 0.5 | 1 | 2;

export interface HudViewState {
  readonly paused: boolean;
  readonly speed: PlaybackSpeed;
  readonly sfxEnabled: boolean;
  readonly audioEnabled: boolean;
  readonly theme: UiThemeId;
}

export interface HudCallbacks {
  readonly onSeek: (slotTimeMs: number) => void;
  readonly onScrubChange?: (scrubbing: boolean) => void;
  readonly onTogglePause: () => void;
  readonly onCycleSpeed: () => void;
  readonly onNextSlot: () => void;
  readonly onToggleSfx: () => void;
  readonly onToggleAudio: () => void;
  readonly onCycleTheme: () => void;
  readonly onSelectScenario: (scenario: ScenarioId) => void;
  readonly onOpenGuide?: () => void;
  readonly onOpenSpec?: () => void;
}

export interface HudElements {
  readonly topBar: HTMLElement;
  readonly scenarioBar: HTMLElement;
  readonly phaseBanner: HTMLElement;
}

const SCENARIO_PILL_LABELS = {
  'live-loop': 'LIVE LOOP',
  'happy-full': 'HAPPY FULL',
  'late-payload-empty': 'LATE PAYLOAD',
  'da-failure-empty': 'DA MISS',
  'missed-block': 'MISSED BLOCK',
  'proposer-reorg': 'BOOST REORG',
  'epoch-finality': 'EPOCH FINALITY',
} as const satisfies Record<ScenarioId, string>;

const QUARTER_STEP_LABELS = {
  Q1_PROPOSAL: 'STEP 1/4 · 0s–3s',
  Q2_ATTESTATION: 'STEP 2/4 · 3s–6s',
  Q3_PAYLOAD_REVEAL: 'STEP 3/4 · 6s–9s',
  Q4_PTC_VERDICT: 'STEP 4/4 · 9s–12s',
} as const satisfies Record<GlamsterdamQuarterId, string>;

const QUARTER_SEGMENTS: readonly {
  readonly id: GlamsterdamQuarterId;
  readonly sec: string;
  readonly tag: string;
}[] = [
  { id: 'Q1_PROPOSAL', sec: '0s', tag: 'PROPOSE' },
  { id: 'Q2_ATTESTATION', sec: '3s', tag: 'ATTEST' },
  { id: 'Q3_PAYLOAD_REVEAL', sec: '6s', tag: 'PAYLOAD' },
  { id: 'Q4_PTC_VERDICT', sec: '9s', tag: 'PTC · 12s' },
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

function buildChainCard(spec: ChainSpec): HTMLElement {
  const card = document.createElement('div');
  card.className = spec.status === 'active' ? 'chain-card is-active' : 'chain-card is-planned';

  const top = document.createElement('div');
  top.className = 'chain-card-top';

  const name = document.createElement('span');
  name.className = 'chain-card-name';
  name.textContent = `${spec.name} · ${spec.forkName}`;

  const badge = document.createElement('span');
  badge.className =
    spec.status === 'active' ? 'chain-card-badge is-active' : 'chain-card-badge is-planned';
  badge.textContent = spec.status === 'active' ? 'ACTIVE' : 'PLANNED';

  top.append(name, badge);

  const meta = document.createElement('div');
  meta.className = 'chain-card-meta';
  const slotLabel =
    spec.slotDurationMs >= 1000
      ? `${(spec.slotDurationMs / 1000).toFixed(1)}s slot`
      : `${spec.slotDurationMs}ms slot`;
  meta.textContent = `${slotLabel} · ${spec.slotsPerEpoch.toLocaleString()} slots/epoch`;

  const desc = document.createElement('div');
  desc.className = 'chain-card-desc';
  desc.textContent = spec.status === 'active' ? spec.tagline : spec.plannedSummary;

  card.append(top, meta, desc);
  return card;
}

export class HudController {
  private readonly callbacks: HudCallbacks;
  private readonly chainTrigger: HTMLButtonElement;
  private readonly chainPopover: HTMLElement;
  private readonly slotTextEl: HTMLElement;
  private readonly epochTextEl: HTMLElement;
  private readonly timeTextEl: HTMLElement;
  private readonly vernierRuler: HTMLElement;
  private readonly vernierFill: HTMLElement;
  private readonly vernierNeedleRail: HTMLElement;
  private readonly quarterEls = new Map<GlamsterdamQuarterId, HTMLElement>();
  private readonly pauseBtn: HTMLButtonElement;
  private readonly speedBtn: HTMLButtonElement;
  private readonly sfxBtn: HTMLButtonElement;
  private readonly audioBtn: HTMLButtonElement;
  private readonly themeBtn: HTMLButtonElement;
  private readonly themeLabelEl: HTMLElement;
  private readonly scenarioBtns = new Map<ScenarioId, HTMLButtonElement>();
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

  private lastSlot = -1;
  private lastEpoch = -1;
  private lastTimeText = '';
  private lastRatioPermille = -1;
  private lastQuarter: GlamsterdamQuarterId | null = null;
  private lastScenario: ScenarioId | null = null;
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

    const chainLabel = document.createElement('span');
    chainLabel.className = 'chain-label';
    chainLabel.textContent = 'ETHEREUM · GLAMSTERDAM';

    const chainCaret = document.createElement('span');
    chainCaret.className = 'chain-caret';
    chainCaret.setAttribute('aria-hidden', 'true');
    chainCaret.textContent = '▾';

    this.chainTrigger.append(chainDot, chainLabel, chainCaret);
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
    popTitle.textContent = 'Protocol Registry';
    const popCount = document.createElement('span');
    popCount.textContent = `${CHAIN_REGISTRY.list().length} CHAINS`;
    popHead.append(popTitle, popCount);
    this.chainPopover.appendChild(popHead);

    for (const spec of CHAIN_REGISTRY.list()) {
      this.chainPopover.appendChild(buildChainCard(spec));
    }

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
    this.vernierRuler.setAttribute('aria-label', '12-second Glamsterdam slot vernier scrubber');
    this.vernierRuler.setAttribute('aria-valuemin', '0');
    this.vernierRuler.setAttribute('aria-valuemax', String(SLOT_DURATION_MS));
    this.vernierRuler.setAttribute('aria-valuenow', '0');

    this.vernierFill = document.createElement('div');
    this.vernierFill.className = 'vernier-fill';

    const ticks = document.createElement('div');
    ticks.className = 'vernier-ticks';

    const quarters = document.createElement('div');
    quarters.className = 'vernier-quarters';

    for (const seg of QUARTER_SEGMENTS) {
      const qEl = document.createElement('div');
      qEl.className = 'vernier-q';

      const secSpan = document.createElement('span');
      secSpan.className = 'vernier-q-sec';
      secSpan.textContent = seg.sec;

      const tagSpan = document.createElement('span');
      tagSpan.className = 'vernier-q-tag';
      tagSpan.textContent = seg.tag;

      qEl.append(secSpan, tagSpan);
      quarters.appendChild(qEl);
      this.quarterEls.set(seg.id, qEl);
    }

    this.vernierNeedleRail = document.createElement('div');
    this.vernierNeedleRail.className = 'vernier-needle-rail';
    const needle = document.createElement('div');
    needle.className = 'vernier-needle';
    this.vernierNeedleRail.appendChild(needle);

    this.vernierRuler.append(this.vernierFill, ticks, quarters, this.vernierNeedleRail);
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
    nextSlotBtn.setAttribute('aria-label', 'Advance to next slot');
    nextSlotBtn.title = 'Next slot';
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

    const strip = document.createElement('div');
    strip.className = 'scenario-strip';

    for (const def of GLAMSTERDAM_SCENARIOS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'scenario-pill';
      btn.dataset.tone = def.outcomeBadge;
      btn.title = def.summary;

      const dot = document.createElement('span');
      dot.className = 'scenario-pill-dot';
      dot.setAttribute('aria-hidden', 'true');

      const label = document.createElement('span');
      label.textContent = SCENARIO_PILL_LABELS[def.id];

      btn.append(dot, label);
      btn.addEventListener('click', () => this.callbacks.onSelectScenario(def.id));
      strip.appendChild(btn);
      this.scenarioBtns.set(def.id, btn);
    }

    const scenarioActions = document.createElement('div');
    scenarioActions.className = 'scenario-actions';

    if (this.callbacks.onOpenGuide !== undefined) {
      const guideBtn = document.createElement('button');
      guideBtn.type = 'button';
      guideBtn.className = 'scenario-guide-btn';
      guideBtn.setAttribute('aria-label', 'Open interactive Glamsterdam visual guide');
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
    }

    if (scenarioActions.childElementCount > 0) {
      elements.scenarioBar.replaceChildren(strip, scenarioActions);
    } else {
      elements.scenarioBar.replaceChildren(strip);
    }

    this.phaseBadgeEl = document.createElement('span');
    this.phaseBadgeEl.className = 'phase-badge';
    this.phaseBadgeEl.textContent = QUARTER_STEP_LABELS.Q1_PROPOSAL;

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
      inlineGuideBtn.setAttribute('aria-label', 'Open interactive Glamsterdam guide');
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
    this.slotDurationMs = snapshot.slotDurationMs > 0 ? snapshot.slotDurationMs : SLOT_DURATION_MS;

    if (this.lastSlot !== snapshot.slot) {
      this.lastSlot = snapshot.slot;
      this.slotTextEl.textContent = `S${snapshot.slot}`;
    }

    if (this.lastEpoch !== snapshot.epoch) {
      this.lastEpoch = snapshot.epoch;
      this.epochTextEl.textContent = `EP ${snapshot.epoch}`;
    }

    const secondsText = `${(snapshot.slotTimeMs / 1000).toFixed(1).padStart(4, '0')}s`;
    if (this.lastTimeText !== secondsText) {
      this.lastTimeText = secondsText;
      this.timeTextEl.textContent = secondsText;
    }

    const ratio = clamp01(snapshot.slotTimeMs / this.slotDurationMs);
    const permille = Math.round(ratio * 1000);
    if (this.lastRatioPermille !== permille) {
      this.lastRatioPermille = permille;
      this.vernierFill.style.transform = `scaleX(${ratio.toFixed(4)})`;
      this.vernierNeedleRail.style.transform = `translate3d(${(ratio * 100).toFixed(2)}%, 0, 0)`;
      this.vernierRuler.setAttribute('aria-valuenow', String(Math.round(snapshot.slotTimeMs)));
    }

    if (this.lastQuarter !== snapshot.quarter) {
      if (this.lastQuarter !== null) {
        this.quarterEls.get(this.lastQuarter)?.classList.remove('is-active');
      }
      this.quarterEls.get(snapshot.quarter)?.classList.add('is-active');
      this.lastQuarter = snapshot.quarter;
      this.phaseBadgeEl.textContent = QUARTER_STEP_LABELS[snapshot.quarter];
    }

    if (this.lastPlainEnglish !== snapshot.activePhase.plainEnglish) {
      this.lastPlainEnglish = snapshot.activePhase.plainEnglish;
      this.phaseTextEl.textContent = snapshot.activePhase.plainEnglish;
    }

    if (this.lastScenarioNote !== snapshot.scenarioNote) {
      this.lastScenarioNote = snapshot.scenarioNote;
      this.phaseNoteEl.textContent = `Scenario: ${snapshot.scenarioNote}`;
    }

    if (this.lastScenario !== snapshot.scenario) {
      if (this.lastScenario !== null) {
        const prevBtn = this.scenarioBtns.get(this.lastScenario);
        prevBtn?.classList.remove('is-active');
        prevBtn?.setAttribute('aria-pressed', 'false');
      }
      const nextBtn = this.scenarioBtns.get(snapshot.scenario);
      nextBtn?.classList.add('is-active');
      nextBtn?.setAttribute('aria-pressed', 'true');
      this.lastScenario = snapshot.scenario;
    }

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

  setTheme(theme: UiThemeId): void {
    this.lastTheme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    this.themeLabelEl.textContent = THEME_LABELS[theme];
  }

  destroy(): void {
    document.removeEventListener('click', this.handleDocClick);
    window.removeEventListener('keydown', this.handleKeyDown);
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
