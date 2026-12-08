import { SoundEngine } from './audio/sound.ts';
import {
  GlamsterdamSimulation,
  SLOT_DURATION_MS,
  type ConsensusEvent,
  type EntityQuery,
  type GlamsterdamSnapshot,
} from './chains/ethereum-glamsterdam/index.ts';
import type { ScenarioId } from './core/types.ts';
import { DrawerController } from './ui/drawer.ts';
import {
  HudController,
  type HudViewState,
  type PlaybackSpeed,
} from './ui/hud.ts';
import { LoupeController } from './ui/loupe.ts';
import { ConsensusStage } from './visual/stage.ts';
import {
  DEFAULT_THEME_ID,
  THEME_ORDER,
  applyThemeCssVars,
  getTheme,
  isThemeId,
  type ThemeId,
} from './visual/themes.ts';

const THEME_STORAGE_KEY = 'nodnod-theme';
const MAX_FRAME_DELTA_MS = 50;

type ActiveDrawerTarget =
  | { readonly kind: 'entity'; readonly query: EntityQuery }
  | { readonly kind: 'spec' }
  | { readonly kind: 'guide' }
  | null;

const LEGACY_THEME_MAP: Readonly<Record<string, ThemeId>> = {
  paper: 'eth-sky',
  blueprint: 'aurora',
  matcha: 'fjord-mint',
  plum: 'cloud-blush',
};

function normalizeSavedTheme(raw: string | null): ThemeId {
  if (isThemeId(raw)) {
    return raw;
  }
  if (raw !== null) {
    const migrated = LEGACY_THEME_MAP[raw];
    if (migrated !== undefined) {
      return migrated;
    }
  }
  return DEFAULT_THEME_ID;
}

function readSavedTheme(): ThemeId {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    const normalized = normalizeSavedTheme(raw);
    if (raw !== null && raw !== normalized) {
      window.localStorage.setItem(THEME_STORAGE_KEY, normalized);
    }
    return normalized;
  } catch {
    return DEFAULT_THEME_ID;
  }
}

function writeSavedTheme(themeId: ThemeId): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, themeId);
  } catch {
    return;
  }
}

function nextSpeed(current: PlaybackSpeed): PlaybackSpeed {
  if (current === 0.5) {
    return 1;
  }
  if (current === 1) {
    return 2;
  }
  return 0.5;
}

function nextTheme(current: ThemeId): ThemeId {
  const index = THEME_ORDER.indexOf(current);
  const nextIndex = index < 0 ? 0 : (index + 1) % THEME_ORDER.length;
  return THEME_ORDER[nextIndex] ?? DEFAULT_THEME_ID;
}

function isTextInputOrSliderTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  return target.getAttribute('role') === 'slider';
}

function isButtonOrLinkTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return target.tagName === 'BUTTON' || target.tagName === 'A';
}

function requireElement<T extends HTMLElement>(id: string, ctor: new () => T): T {
  const el = document.getElementById(id);
  if (!(el instanceof ctor)) {
    throw new Error(`Required DOM element #${id} not found or has unexpected type`);
  }
  return el;
}

function bootstrap(): void {
  const stageCanvas = requireElement('stage', HTMLCanvasElement);
  const topBar = requireElement('hud-top', HTMLElement);
  const scenarioBar = requireElement('scenario-bar', HTMLElement);
  const phaseBanner = requireElement('phase-banner', HTMLElement);
  const loupeEl = requireElement('loupe', HTMLElement);
  const drawerEl = requireElement('ticket-drawer', HTMLElement);
  const scrimEl = requireElement('drawer-scrim', HTMLElement);

  let themeId: ThemeId = readSavedTheme();
  let paused = false;
  let scrubbing = false;
  let speed: PlaybackSpeed = 1;
  let sfxEnabled = false;
  let audioEnabled = false;
  let activeDrawerTarget: ActiveDrawerTarget = null;

  const initialTheme = getTheme(themeId);
  applyThemeCssVars(initialTheme);

  const simulation = new GlamsterdamSimulation('live-loop', 20261208);
  const sound = new SoundEngine();
  const loupe = new LoupeController(loupeEl);
  const drawer = new DrawerController(drawerEl, scrimEl, {
    onClose: () => {
      activeDrawerTarget = null;
    },
  });

  const getHudState = (): HudViewState => ({
    paused,
    speed,
    sfxEnabled,
    audioEnabled,
    theme: themeId,
  });

  let currentSnapshot: GlamsterdamSnapshot = simulation.getSnapshot();

  const dispatchEvents = (
    events: readonly ConsensusEvent[],
    snapshot: GlamsterdamSnapshot,
  ): void => {
    if (events.length === 0) {
      return;
    }
    stage.handleEvents(events, snapshot);
    for (const event of events) {
      sound.playEvent(event);
    }
  };

  const stage = new ConsensusStage(stageCanvas, initialTheme, {
    onHover: (payload, clientX, clientY) => {
      if (payload === null) {
        loupe.hide();
      } else {
        loupe.show(payload, clientX, clientY);
      }
    },
    onSelect: (query) => {
      sound.unlock();
      const snapshot = simulation.getSnapshot();
      const entity = simulation.inspect(query);
      if (entity === null) {
        return;
      }
      activeDrawerTarget = { kind: 'entity', query };
      drawer.open(entity, snapshot);
      sound.playTick();
    },
    onReedPluck: (index) => {
      sound.playReedPluck(index);
    },
    onKeeperHop: () => {
      sound.playHop();
    },
    onKeeperChirp: () => {
      sound.playChirp();
    },
  });

  const selectScenario = (scenario: ScenarioId): void => {
    sound.unlock();
    currentSnapshot = simulation.setScenario(scenario);
    stage.announceScenario(currentSnapshot);
    hud.update(currentSnapshot, getHudState());
    if (activeDrawerTarget !== null && activeDrawerTarget.kind === 'entity') {
      activeDrawerTarget = null;
      drawer.close();
    } else {
      refreshOpenDrawer(currentSnapshot);
    }
    sound.playTick();
  };

  const openGuideDrawer = (): void => {
    sound.unlock();
    activeDrawerTarget = { kind: 'guide' };
    drawer.openGuide(currentSnapshot, selectScenario);
    sound.playTick();
  };

  const toggleGuideDrawer = (): void => {
    if (drawer.isOpen() && activeDrawerTarget?.kind === 'guide') {
      drawer.close();
      return;
    }
    openGuideDrawer();
  };

  const refreshOpenDrawer = (snapshot: GlamsterdamSnapshot): void => {
    if (activeDrawerTarget === null || !drawer.isOpen()) {
      return;
    }
    if (activeDrawerTarget.kind === 'spec') {
      drawer.openChainSpec(snapshot);
      return;
    }
    if (activeDrawerTarget.kind === 'guide') {
      drawer.openGuide(snapshot, selectScenario);
      return;
    }
    const entity = simulation.inspect(activeDrawerTarget.query);
    if (entity === null) {
      activeDrawerTarget = null;
      drawer.close();
      return;
    }
    drawer.open(entity, snapshot);
  };

  const hud = new HudController(
    { topBar, scenarioBar, phaseBanner },
    {
      onSeek: (slotTimeMs) => {
        sound.unlock();
        const clampedMs = Math.max(0, Math.min(SLOT_DURATION_MS - 1, slotTimeMs));
        currentSnapshot = simulation.seek(clampedMs);
        hud.update(currentSnapshot, getHudState());
        refreshOpenDrawer(currentSnapshot);
        sound.playTick();
      },
      onScrubChange: (isScrubbing) => {
        scrubbing = isScrubbing;
      },
      onTogglePause: () => {
        paused = !paused;
        hud.update(currentSnapshot, getHudState());
      },
      onCycleSpeed: () => {
        speed = nextSpeed(speed);
        hud.update(currentSnapshot, getHudState());
      },
      onNextSlot: () => {
        sound.unlock();
        const result = simulation.advanceSlot();
        currentSnapshot = result.snapshot;
        dispatchEvents(result.events, currentSnapshot);
        hud.update(currentSnapshot, getHudState());
        refreshOpenDrawer(currentSnapshot);
      },
      onToggleSfx: () => {
        sfxEnabled = !sfxEnabled;
        sound.setSfxEnabled(sfxEnabled);
        if (sfxEnabled) {
          sound.unlock();
          sound.playTick();
        }
        hud.update(currentSnapshot, getHudState());
      },
      onToggleAudio: () => {
        audioEnabled = !audioEnabled;
        sound.setAudioEnabled(audioEnabled);
        if (audioEnabled) {
          sound.unlock();
          sound.playChirp();
        }
        hud.update(currentSnapshot, getHudState());
      },
      onCycleTheme: () => {
        themeId = nextTheme(themeId);
        writeSavedTheme(themeId);
        const palette = getTheme(themeId);
        applyThemeCssVars(palette);
        hud.setTheme(themeId);
        stage.setTheme(palette);
        hud.update(currentSnapshot, getHudState());
      },
      onSelectScenario: selectScenario,
      onOpenGuide: openGuideDrawer,
      onOpenSpec: () => {
        sound.unlock();
        activeDrawerTarget = { kind: 'spec' };
        drawer.openChainSpec(currentSnapshot);
        sound.playTick();
      },
    },
  );

  hud.setTheme(themeId);
  hud.update(currentSnapshot, getHudState());
  stage.resize();

  let leftHeld = false;
  let rightHeld = false;

  const syncMoveInput = (): void => {
    const dir: -1 | 0 | 1 =
      leftHeld && !rightHeld ? -1 : rightHeld && !leftHeld ? 1 : 0;
    stage.setMoveInput(dir);
  };

  window.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.code === 'Escape') {
      if (drawer.isOpen()) {
        drawer.close();
      }
      return;
    }

    if (event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }

    if (isTextInputOrSliderTarget(event.target)) {
      return;
    }

    if (
      (event.code === 'Space' || event.code === 'Enter') &&
      isButtonOrLinkTarget(event.target)
    ) {
      return;
    }

    if (event.key === '?' || (event.code === 'Slash' && event.shiftKey)) {
      event.preventDefault();
      toggleGuideDrawer();
      return;
    }

    switch (event.code) {
      case 'KeyA':
        leftHeld = true;
        syncMoveInput();
        break;
      case 'KeyD':
        rightHeld = true;
        syncMoveInput();
        break;
      case 'Space':
        event.preventDefault();
        sound.unlock();
        stage.triggerKeeperHop();
        break;
      case 'KeyE':
        sound.unlock();
        stage.triggerKeeperChirp();
        break;
      case 'KeyG':
        toggleGuideDrawer();
        break;
      case 'KeyP':
        paused = !paused;
        hud.update(currentSnapshot, getHudState());
        break;
      case 'KeyN': {
        sound.unlock();
        const result = simulation.advanceSlot();
        currentSnapshot = result.snapshot;
        dispatchEvents(result.events, currentSnapshot);
        hud.update(currentSnapshot, getHudState());
        refreshOpenDrawer(currentSnapshot);
        break;
      }
      default:
        break;
    }
  });

  window.addEventListener('keyup', (event: KeyboardEvent) => {
    if (event.code === 'KeyA') {
      leftHeld = false;
      syncMoveInput();
    } else if (event.code === 'KeyD') {
      rightHeld = false;
      syncMoveInput();
    }
  });

  window.addEventListener('blur', () => {
    leftHeld = false;
    rightHeld = false;
    syncMoveInput();
  });

  let lastFrameMs = performance.now();
  let lastDrawerRefreshSlot = currentSnapshot.slot;
  let lastDrawerRefreshQuarter = currentSnapshot.quarter;

  const tick = (nowMs: number): void => {
    const rawDelta = nowMs - lastFrameMs;
    lastFrameMs = nowMs;
    const clampedDeltaMs = Math.max(0, Math.min(MAX_FRAME_DELTA_MS, rawDelta));

    if (!paused && !scrubbing && clampedDeltaMs > 0) {
      const stepped = simulation.step(clampedDeltaMs * speed);
      currentSnapshot = stepped.snapshot;
      dispatchEvents(stepped.events, currentSnapshot);
    }

    if (
      currentSnapshot.slot !== lastDrawerRefreshSlot ||
      currentSnapshot.quarter !== lastDrawerRefreshQuarter
    ) {
      lastDrawerRefreshSlot = currentSnapshot.slot;
      lastDrawerRefreshQuarter = currentSnapshot.quarter;
      refreshOpenDrawer(currentSnapshot);
    }

    hud.update(currentSnapshot, getHudState());
    stage.update(clampedDeltaMs / 1000, currentSnapshot);
    stage.render(currentSnapshot);

    window.requestAnimationFrame(tick);
  };

  window.requestAnimationFrame(tick);
}

bootstrap();
