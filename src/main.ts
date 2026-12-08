import { SoundEngine } from './audio/sound.ts';
import {
  GLAMSTERDAM_SCENARIOS,
  GlamsterdamSimulation,
  SLOT_DURATION_MS,
  type ConsensusEvent,
  type EntityQuery,
  type GlamsterdamSnapshot,
} from './chains/ethereum-glamsterdam/index.ts';
import {
  LIVE_CHAIN_ORDER,
  createProtocolEngine,
  getLiveChainEntry,
  isProtocolChainId,
  resolveChainFromHash,
  type ProtocolChainId,
} from './core/liveCatalog.ts';
import type {
  LiveChainId,
  ProtocolEngine,
  ProtocolEvent,
  ProtocolFrame,
  ProtocolInspectable,
} from './core/protocol.ts';
import type { ScenarioId } from './core/types.ts';
import { DrawerController } from './ui/drawer.ts';
import {
  HudController,
  type HudViewState,
  type PlaybackSpeed,
} from './ui/hud.ts';
import { LoupeController } from './ui/loupe.ts';
import { ProtocolStage } from './visual/protocolStage.ts';
import { ConsensusStage } from './visual/stage.ts';
import {
  DEFAULT_THEME_ID,
  THEME_ORDER,
  applyThemeCssVars,
  contrastInkFor,
  getTheme,
  isThemeId,
  type ThemeId,
  type ThemePalette,
} from './visual/themes.ts';

const THEME_STORAGE_KEY = 'nodnod-theme';
const MAX_FRAME_DELTA_MS = 50;

type ActiveDrawerTarget =
  | { readonly kind: 'eth-entity'; readonly query: EntityQuery }
  | {
      readonly kind: 'protocol-entity';
      readonly chainId: ProtocolChainId;
      readonly inspectableId: string;
    }
  | { readonly kind: 'spec' }
  | { readonly kind: 'guide' }
  | null;

const LEGACY_THEME_MAP: Readonly<Record<string, ThemeId>> = {
  paper: 'eth-sky',
  blueprint: 'aurora',
  matcha: 'fjord-mint',
  plum: 'cloud-blush',
};

const ETH_SCENARIO_ID_SET = new Set<string>(
  GLAMSTERDAM_SCENARIOS.map((scenario) => scenario.id),
);

function isEthereumScenarioId(value: string): value is ScenarioId {
  return ETH_SCENARIO_ID_SET.has(value);
}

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

function findProtocolInspectable(
  frame: ProtocolFrame,
  id: string,
): ProtocolInspectable | null {
  for (const producer of frame.producers) {
    if (producer.inspect.id === id) {
      return producer.inspect;
    }
  }
  if (frame.voters.inspect.id === id) {
    return frame.voters.inspect;
  }
  if (frame.tier1.inspect.id === id) {
    return frame.tier1.inspect;
  }
  if (frame.tier2.inspect.id === id) {
    return frame.tier2.inspect;
  }
  if (frame.tier3.inspect.id === id) {
    return frame.tier3.inspect;
  }
  for (const node of frame.tier3.graphNodes) {
    if (node.inspect.id === id) {
      return node.inspect;
    }
  }
  for (const block of frame.tier4.ribbon) {
    if (block.inspect.id === id) {
      return block.inspect;
    }
  }
  for (const cell of frame.tier4.footerCells) {
    if (cell.inspect.id === id) {
      return cell.inspect;
    }
  }
  return null;
}

function replaceUrlHash(hash: string): void {
  const target = `#${hash}`;
  if (window.location.hash === target) {
    return;
  }
  try {
    window.history.replaceState(null, '', target);
  } catch {
    return;
  }
}

function bootstrap(): void {
  const stageCanvas = requireElement('stage', HTMLCanvasElement);
  const topBar = requireElement('hud-top', HTMLElement);
  const chainBar = requireElement('chain-bar', HTMLElement);
  const scenarioBar = requireElement('scenario-bar', HTMLElement);
  const phaseBanner = requireElement('phase-banner', HTMLElement);
  const colophonClient = requireElement('colophon-client', HTMLAnchorElement);
  const loupeEl = requireElement('loupe', HTMLElement);
  const drawerEl = requireElement('ticket-drawer', HTMLElement);
  const scrimEl = requireElement('drawer-scrim', HTMLElement);

  let themeId: ThemeId = readSavedTheme();
  let activeChainId: LiveChainId = resolveChainFromHash(window.location.hash);
  let paused = false;
  let scrubbing = false;
  let speed: PlaybackSpeed = 1;
  let sfxEnabled = false;
  let audioEnabled = false;
  let activeDrawerTarget: ActiveDrawerTarget = null;

  const initialTheme = getTheme(themeId);
  applyThemeCssVars(initialTheme);

  const ethereumSim = new GlamsterdamSimulation('live-loop', 20261208);
  const protocolEngines = new Map<ProtocolChainId, ProtocolEngine>();
  const sound = new SoundEngine();
  const loupe = new LoupeController(loupeEl);
  const drawer = new DrawerController(drawerEl, scrimEl, {
    onClose: () => {
      activeDrawerTarget = null;
    },
  });

  const getProtocolEngine = (chainId: ProtocolChainId): ProtocolEngine => {
    const existing = protocolEngines.get(chainId);
    if (existing !== undefined) {
      return existing;
    }
    const created = createProtocolEngine(chainId);
    protocolEngines.set(chainId, created);
    return created;
  };

  let currentEthSnapshot: GlamsterdamSnapshot = ethereumSim.getSnapshot();
  let currentProtocolFrame: ProtocolFrame | null = isProtocolChainId(activeChainId)
    ? getProtocolEngine(activeChainId).getFrame()
    : null;

  let ethereumStage: ConsensusStage | null = null;
  let protocolStage: ProtocolStage | null = null;

  const getHudState = (): HudViewState => ({
    activeChainId,
    paused,
    speed,
    sfxEnabled,
    audioEnabled,
    theme: themeId,
  });

  const applyChainPresentation = (chainId: LiveChainId, palette: ThemePalette): void => {
    const entry = getLiveChainEntry(chainId);
    const accent = palette.isDark ? entry.accent.primaryDark : entry.accent.primaryLight;
    const soft = palette.isDark ? entry.accent.softDark : entry.accent.softLight;
    const onAccent = contrastInkFor(accent, palette);
    document.documentElement.style.setProperty('--active-chain-accent', accent);
    document.documentElement.style.setProperty('--active-chain-soft', soft);
    document.documentElement.style.setProperty('--active-chain-on-accent', onAccent);
    colophonClient.textContent = entry.clientRef;
    colophonClient.href = entry.clientUrl;
    document.title = `nodnod - ${entry.name} ${entry.forkName} visualizer`;
  };

  const dispatchEthereumEvents = (
    events: readonly ConsensusEvent[],
    snapshot: GlamsterdamSnapshot,
  ): void => {
    if (events.length === 0) {
      return;
    }
    ethereumStage?.handleEvents(events, snapshot);
    for (const event of events) {
      sound.playEvent(event);
    }
  };

  const dispatchProtocolEvents = (events: readonly ProtocolEvent[]): void => {
    if (events.length === 0) {
      return;
    }
    protocolStage?.handleEvents(events);
    for (const event of events) {
      sound.playProtocolEvent(event);
    }
  };

  const mountStageForChain = (chainId: LiveChainId): void => {
    loupe.hide();
    const palette = getTheme(themeId);

    if (!isProtocolChainId(chainId)) {
      if (protocolStage !== null) {
        protocolStage.destroy();
        protocolStage = null;
      }
      if (ethereumStage === null) {
        ethereumStage = new ConsensusStage(stageCanvas, palette, {
          onHover: (payload, clientX, clientY) => {
            if (payload === null) {
              loupe.hide();
            } else {
              loupe.show(payload, clientX, clientY);
            }
          },
          onSelect: (query) => {
            sound.unlock();
            const snapshot = ethereumSim.getSnapshot();
            const entity = ethereumSim.inspect(query);
            if (entity === null) {
              return;
            }
            activeDrawerTarget = { kind: 'eth-entity', query };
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
      }
      ethereumStage.setTheme(palette);
      ethereumStage.resize();
      return;
    }

    if (ethereumStage !== null) {
      ethereumStage.destroy();
      ethereumStage = null;
    }
    if (protocolStage === null) {
      protocolStage = new ProtocolStage(stageCanvas, palette, {
        onHover: (payload, clientX, clientY) => {
          if (payload === null) {
            loupe.hide();
          } else {
            loupe.show(payload, clientX, clientY);
          }
        },
        onSelect: (inspectable) => {
          sound.unlock();
          if (!isProtocolChainId(activeChainId) || currentProtocolFrame === null) {
            return;
          }
          activeDrawerTarget = {
            kind: 'protocol-entity',
            chainId: activeChainId,
            inspectableId: inspectable.id,
          };
          drawer.openProtocolInspectable(inspectable, currentProtocolFrame);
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
    }
    protocolStage.setTheme(palette);
    protocolStage.resize();
  };

  let hud: HudController | null = null;

  const syncHud = (): void => {
    if (hud === null) {
      return;
    }
    const state = getHudState();
    if (!isProtocolChainId(activeChainId)) {
      hud.update(currentEthSnapshot, state);
      return;
    }
    const engine = getProtocolEngine(activeChainId);
    if (currentProtocolFrame === null || currentProtocolFrame.chainId !== activeChainId) {
      currentProtocolFrame = engine.getFrame();
    }
    hud.updateProtocol(currentProtocolFrame, engine.scenarios, state);
  };

  const selectScenario = (scenarioId: string): void => {
    sound.unlock();
    if (!isProtocolChainId(activeChainId)) {
      if (!isEthereumScenarioId(scenarioId)) {
        return;
      }
      currentEthSnapshot = ethereumSim.setScenario(scenarioId);
      ethereumStage?.announceScenario(currentEthSnapshot);
    } else {
      const engine = getProtocolEngine(activeChainId);
      currentProtocolFrame = engine.setScenario(scenarioId);
      const matched = engine.scenarios.find((s) => s.id === scenarioId);
      if (matched !== undefined) {
        protocolStage?.announceScenario(matched);
      }
    }

    syncHud();
    if (
      activeDrawerTarget !== null &&
      (activeDrawerTarget.kind === 'eth-entity' || activeDrawerTarget.kind === 'protocol-entity')
    ) {
      activeDrawerTarget = null;
      drawer.close();
    } else {
      refreshOpenDrawer();
    }
    sound.playTick();
  };

  const openGuideDrawer = (): void => {
    sound.unlock();
    activeDrawerTarget = { kind: 'guide' };
    if (!isProtocolChainId(activeChainId)) {
      drawer.openGuide(currentEthSnapshot, selectScenario);
    } else {
      const engine = getProtocolEngine(activeChainId);
      const frame = currentProtocolFrame ?? engine.getFrame();
      currentProtocolFrame = frame;
      drawer.openProtocolGuide(frame, engine.scenarios, selectScenario);
    }
    sound.playTick();
  };

  const openSpecDrawer = (): void => {
    sound.unlock();
    activeDrawerTarget = { kind: 'spec' };
    if (!isProtocolChainId(activeChainId)) {
      drawer.openChainSpec(currentEthSnapshot);
    } else {
      const engine = getProtocolEngine(activeChainId);
      const frame = currentProtocolFrame ?? engine.getFrame();
      currentProtocolFrame = frame;
      drawer.openProtocolSpec(frame);
    }
    sound.playTick();
  };

  const toggleGuideDrawer = (): void => {
    if (drawer.isOpen() && activeDrawerTarget?.kind === 'guide') {
      drawer.close();
      return;
    }
    openGuideDrawer();
  };

  const refreshOpenDrawer = (): void => {
    if (activeDrawerTarget === null || !drawer.isOpen()) {
      return;
    }
    if (activeDrawerTarget.kind === 'spec') {
      if (!isProtocolChainId(activeChainId)) {
        drawer.openChainSpec(currentEthSnapshot);
      } else {
        const engine = getProtocolEngine(activeChainId);
        const frame = currentProtocolFrame ?? engine.getFrame();
        currentProtocolFrame = frame;
        drawer.openProtocolSpec(frame);
      }
      return;
    }
    if (activeDrawerTarget.kind === 'guide') {
      if (!isProtocolChainId(activeChainId)) {
        drawer.openGuide(currentEthSnapshot, selectScenario);
      } else {
        const engine = getProtocolEngine(activeChainId);
        const frame = currentProtocolFrame ?? engine.getFrame();
        currentProtocolFrame = frame;
        drawer.openProtocolGuide(frame, engine.scenarios, selectScenario);
      }
      return;
    }
    if (activeDrawerTarget.kind === 'eth-entity') {
      if (isProtocolChainId(activeChainId)) {
        activeDrawerTarget = null;
        drawer.close();
        return;
      }
      const entity = ethereumSim.inspect(activeDrawerTarget.query);
      if (entity === null) {
        activeDrawerTarget = null;
        drawer.close();
        return;
      }
      drawer.open(entity, currentEthSnapshot);
      return;
    }
    if (
      !isProtocolChainId(activeChainId) ||
      activeDrawerTarget.chainId !== activeChainId ||
      currentProtocolFrame === null
    ) {
      activeDrawerTarget = null;
      drawer.close();
      return;
    }
    const updated = findProtocolInspectable(
      currentProtocolFrame,
      activeDrawerTarget.inspectableId,
    );
    if (updated === null) {
      activeDrawerTarget = null;
      drawer.close();
      return;
    }
    drawer.openProtocolInspectable(updated, currentProtocolFrame);
  };

  let leftHeld = false;
  let rightHeld = false;
  let lastDrawerRefreshKey = '';

  const syncMoveInput = (): void => {
    const dir: -1 | 0 | 1 =
      leftHeld && !rightHeld ? -1 : rightHeld && !leftHeld ? 1 : 0;
    ethereumStage?.setMoveInput(dir);
    protocolStage?.setMoveInput(dir);
  };

  const advanceActiveRound = (): void => {
    sound.unlock();
    if (!isProtocolChainId(activeChainId)) {
      const result = ethereumSim.advanceSlot();
      currentEthSnapshot = result.snapshot;
      dispatchEthereumEvents(result.events, currentEthSnapshot);
    } else {
      const engine = getProtocolEngine(activeChainId);
      const result = engine.advanceRound();
      currentProtocolFrame = result.frame;
      dispatchProtocolEvents(result.events);
    }
    syncHud();
    refreshOpenDrawer();
  };

  const selectChain = (nextChainId: LiveChainId, syncHash = true): void => {
    if (nextChainId === activeChainId) {
      return;
    }
    sound.unlock();
    activeChainId = nextChainId;
    const entry = getLiveChainEntry(activeChainId);
    if (syncHash) {
      replaceUrlHash(entry.hash);
    }

    if (isProtocolChainId(activeChainId)) {
      currentProtocolFrame = getProtocolEngine(activeChainId).getFrame();
    } else {
      currentProtocolFrame = null;
      currentEthSnapshot = ethereumSim.getSnapshot();
    }

    applyChainPresentation(activeChainId, getTheme(themeId));
    mountStageForChain(activeChainId);
    leftHeld = false;
    rightHeld = false;
    syncMoveInput();
    lastDrawerRefreshKey = '';
    syncHud();

    if (activeDrawerTarget !== null && drawer.isOpen()) {
      if (
        activeDrawerTarget.kind === 'eth-entity' ||
        activeDrawerTarget.kind === 'protocol-entity'
      ) {
        activeDrawerTarget = null;
        drawer.close();
      } else {
        refreshOpenDrawer();
      }
    }
    sound.playTick();
  };

  hud = new HudController(
    { topBar, chainBar, scenarioBar, phaseBanner },
    {
      onSelectChain: (chainId) => selectChain(chainId, true),
      onSeek: (slotTimeMs) => {
        sound.unlock();
        if (!isProtocolChainId(activeChainId)) {
          const clampedMs = Math.max(0, Math.min(SLOT_DURATION_MS - 1, slotTimeMs));
          currentEthSnapshot = ethereumSim.seek(clampedMs);
        } else {
          const engine = getProtocolEngine(activeChainId);
          const duration =
            currentProtocolFrame !== null && currentProtocolFrame.visualDurationMs > 0
              ? currentProtocolFrame.visualDurationMs
              : 8000;
          const clampedMs = Math.max(0, Math.min(duration - 1, slotTimeMs));
          currentProtocolFrame = engine.seek(clampedMs);
        }
        syncHud();
        refreshOpenDrawer();
        sound.playTick();
      },
      onScrubChange: (isScrubbing) => {
        scrubbing = isScrubbing;
      },
      onTogglePause: () => {
        paused = !paused;
        syncHud();
      },
      onCycleSpeed: () => {
        speed = nextSpeed(speed);
        syncHud();
      },
      onNextSlot: () => {
        advanceActiveRound();
      },
      onToggleSfx: () => {
        sfxEnabled = !sfxEnabled;
        sound.setSfxEnabled(sfxEnabled);
        if (sfxEnabled) {
          sound.unlock();
          sound.playTick();
        }
        syncHud();
      },
      onToggleAudio: () => {
        audioEnabled = !audioEnabled;
        sound.setAudioEnabled(audioEnabled);
        if (audioEnabled) {
          sound.unlock();
          sound.playChirp();
        }
        syncHud();
      },
      onCycleTheme: () => {
        themeId = nextTheme(themeId);
        writeSavedTheme(themeId);
        const palette = getTheme(themeId);
        applyThemeCssVars(palette);
        applyChainPresentation(activeChainId, palette);
        hud?.setTheme(themeId);
        ethereumStage?.setTheme(palette);
        protocolStage?.setTheme(palette);
        syncHud();
      },
      onSelectScenario: selectScenario,
      onOpenGuide: openGuideDrawer,
      onOpenSpec: openSpecDrawer,
    },
  );

  hud.setTheme(themeId);
  applyChainPresentation(activeChainId, initialTheme);
  mountStageForChain(activeChainId);
  syncHud();

  window.addEventListener('hashchange', () => {
    const resolved = resolveChainFromHash(window.location.hash);
    if (resolved !== activeChainId) {
      selectChain(resolved, false);
    }
  });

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

    if (
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      event.code.startsWith('Digit') &&
      event.code.length === 6
    ) {
      const digit = Number.parseInt(event.code.slice(5), 10);
      const targetChain = digit >= 1 && digit <= LIVE_CHAIN_ORDER.length
        ? LIVE_CHAIN_ORDER[digit - 1]
        : undefined;
      if (targetChain !== undefined) {
        selectChain(targetChain, true);
        return;
      }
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
        ethereumStage?.triggerKeeperHop();
        protocolStage?.triggerKeeperHop();
        break;
      case 'KeyE':
        sound.unlock();
        ethereumStage?.triggerKeeperChirp();
        protocolStage?.triggerKeeperChirp();
        break;
      case 'KeyG':
        toggleGuideDrawer();
        break;
      case 'KeyP':
        paused = !paused;
        syncHud();
        break;
      case 'KeyN':
        advanceActiveRound();
        break;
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

  const tick = (nowMs: number): void => {
    const rawDelta = nowMs - lastFrameMs;
    lastFrameMs = nowMs;
    const clampedDeltaMs = Math.max(0, Math.min(MAX_FRAME_DELTA_MS, rawDelta));

    if (!isProtocolChainId(activeChainId)) {
      if (!paused && !scrubbing && clampedDeltaMs > 0) {
        const stepped = ethereumSim.step(clampedDeltaMs * speed);
        currentEthSnapshot = stepped.snapshot;
        dispatchEthereumEvents(stepped.events, currentEthSnapshot);
      }

      const refreshKey = `eth:${currentEthSnapshot.slot}:${currentEthSnapshot.quarter}`;
      if (refreshKey !== lastDrawerRefreshKey) {
        lastDrawerRefreshKey = refreshKey;
        refreshOpenDrawer();
      }

      syncHud();
      ethereumStage?.update(clampedDeltaMs / 1000, currentEthSnapshot);
      ethereumStage?.render(currentEthSnapshot);
    } else {
      const engine = getProtocolEngine(activeChainId);
      if (!paused && !scrubbing && clampedDeltaMs > 0) {
        const stepped = engine.step(clampedDeltaMs * speed);
        currentProtocolFrame = stepped.frame;
        dispatchProtocolEvents(stepped.events);
      } else if (currentProtocolFrame === null || currentProtocolFrame.chainId !== activeChainId) {
        currentProtocolFrame = engine.getFrame();
      }

      const frame = currentProtocolFrame;
      const refreshKey = `${frame.chainId}:${frame.roundLabel}:${frame.activePhaseIndex}`;
      if (refreshKey !== lastDrawerRefreshKey) {
        lastDrawerRefreshKey = refreshKey;
        refreshOpenDrawer();
      }

      syncHud();
      protocolStage?.update(clampedDeltaMs / 1000, frame);
      protocolStage?.render(frame);
    }

    window.requestAnimationFrame(tick);
  };

  window.requestAnimationFrame(tick);
}

bootstrap();
