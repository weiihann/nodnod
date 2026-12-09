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
  ProtocolPhase,
} from './core/protocol.ts';
import type { ScenarioId } from './core/types.ts';
import { DrawerController } from './ui/drawer.ts';
import {
  HudController,
  type HudViewState,
  type PlaybackSpeed,
} from './ui/hud.ts';
import { LoupeController } from './ui/loupe.ts';
import { HighwayStage } from './visual/archetypes/highwayStage.ts';
import { HubConveyorStage } from './visual/archetypes/hubConveyorStage.ts';
import type { ArchetypeStage, StageCallbacks } from './visual/archetypes/shared.ts';
import { WheelArchStage } from './visual/archetypes/wheelArchStage.ts';
import { ConsensusStage } from './visual/stage.ts';
import {
  DEFAULT_THEME_ID,
  applyThemeCssVars,
  contrastInkFor,
  getTheme,
  type ThemePalette,
} from './visual/themes.ts';

const MAX_FRAME_DELTA_MS = 50;
const ETH_SHOWCASE_POINTS_MS: readonly [number, number, number, number] = [
  1200,
  4200,
  6800,
  10200,
];

function getEthQuarterIndex(slotTimeMs: number): number {
  if (slotTimeMs < 3000) {
    return 0;
  }
  if (slotTimeMs < 6000) {
    return 1;
  }
  if (slotTimeMs < 9000) {
    return 2;
  }
  return 3;
}

function getProtocolShowcaseMs(phase: ProtocolPhase): number {
  return Math.round(phase.startMs + (phase.endMs - phase.startMs) * 0.72);
}

type ProtocolArchetypeKind = 'highway' | 'hub-conveyor' | 'wheel-arch';

function getProtocolArchetypeKind(chainId: ProtocolChainId): ProtocolArchetypeKind {
  switch (chainId) {
    case 'solana-alpenglow':
    case 'sei-giga':
      return 'highway';
    case 'monad-bft':
    case 'hyperliquid-bft':
    case 'tempo-simplex':
      return 'hub-conveyor';
    case 'bsc-parlia':
      return 'wheel-arch';
  }
}

function createArchetypeStage(
  kind: ProtocolArchetypeKind,
  canvas: HTMLCanvasElement,
  palette: ThemePalette,
  callbacks: StageCallbacks,
): ArchetypeStage {
  switch (kind) {
    case 'highway':
      return new HighwayStage(canvas, palette, callbacks);
    case 'hub-conveyor':
      return new HubConveyorStage(canvas, palette, callbacks);
    case 'wheel-arch':
      return new WheelArchStage(canvas, palette, callbacks);
  }
}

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

const ETH_SCENARIO_ID_SET = new Set<string>(
  GLAMSTERDAM_SCENARIOS.map((scenario) => scenario.id),
);

function isEthereumScenarioId(value: string): value is ScenarioId {
  return ETH_SCENARIO_ID_SET.has(value);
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
  const colophonControls = document.querySelector('.colophon-controls');
  if (colophonControls !== null) {
    colophonControls.textContent =
      'P pause · [/] step · A/D walk · ? Guide · CLICK to inspect';
  }
  const loupeEl = requireElement('loupe', HTMLElement);
  const drawerEl = requireElement('ticket-drawer', HTMLElement);
  const scrimEl = requireElement('drawer-scrim', HTMLElement);

  let activeChainId: LiveChainId = resolveChainFromHash(window.location.hash);
  let paused = false;
  let scrubbing = false;
  let speed: PlaybackSpeed = 1;
  let sfxEnabled = false;
  let audioEnabled = false;
  let activeDrawerTarget: ActiveDrawerTarget = null;

  const skyPalette = getTheme(DEFAULT_THEME_ID);
  applyThemeCssVars(skyPalette);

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
  let protocolStage: ArchetypeStage | null = null;
  let activeProtocolArchetype: ProtocolArchetypeKind | null = null;

  const getHudState = (): HudViewState => ({
    activeChainId,
    paused,
    speed,
    sfxEnabled,
    audioEnabled,
  });

  const applyChainPresentation = (chainId: LiveChainId, palette: ThemePalette): void => {
    const entry = getLiveChainEntry(chainId);
    const accent = entry.accent.primaryLight;
    const soft = entry.accent.softLight;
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

    if (!isProtocolChainId(chainId)) {
      if (protocolStage !== null) {
        protocolStage.destroy();
        protocolStage = null;
        activeProtocolArchetype = null;
      }
      if (ethereumStage === null) {
        ethereumStage = new ConsensusStage(stageCanvas, skyPalette, {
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
      ethereumStage.setTheme(skyPalette);
      ethereumStage.resize();
      return;
    }

    if (ethereumStage !== null) {
      ethereumStage.destroy();
      ethereumStage = null;
    }
    const targetArchetype = getProtocolArchetypeKind(chainId);
    if (protocolStage !== null && activeProtocolArchetype !== targetArchetype) {
      protocolStage.destroy();
      protocolStage = null;
      activeProtocolArchetype = null;
    }
    if (protocolStage === null) {
      protocolStage = createArchetypeStage(targetArchetype, stageCanvas, skyPalette, {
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
      activeProtocolArchetype = targetArchetype;
    }
    protocolStage.setTheme(skyPalette);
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

  const stepConsensusPhase = (direction: -1 | 1): void => {
    sound.unlock();
    paused = true;

    if (!isProtocolChainId(activeChainId)) {
      const currentIdx = getEthQuarterIndex(currentEthSnapshot.slotTimeMs);
      if (direction > 0) {
        if (currentIdx + 1 < ETH_SHOWCASE_POINTS_MS.length) {
          const nextMs = ETH_SHOWCASE_POINTS_MS[currentIdx + 1] ?? 10200;
          currentEthSnapshot = ethereumSim.seek(nextMs);
        } else {
          const advanced = ethereumSim.advanceSlot();
          dispatchEthereumEvents(advanced.events, advanced.snapshot);
          currentEthSnapshot = ethereumSim.seek(ETH_SHOWCASE_POINTS_MS[0]);
        }
      } else if (currentIdx > 0) {
        const prevMs = ETH_SHOWCASE_POINTS_MS[currentIdx - 1] ?? 1200;
        currentEthSnapshot = ethereumSim.seek(prevMs);
      } else {
        currentEthSnapshot = ethereumSim.seek(0);
      }
    } else {
      const engine = getProtocolEngine(activeChainId);
      const frame =
        currentProtocolFrame !== null && currentProtocolFrame.chainId === activeChainId
          ? currentProtocolFrame
          : engine.getFrame();
      const phases = frame.phases;
      const currentIdx = frame.activePhaseIndex;

      if (direction > 0) {
        if (currentIdx + 1 < phases.length) {
          const nextPhase = phases[currentIdx + 1];
          if (nextPhase !== undefined) {
            currentProtocolFrame = engine.seek(getProtocolShowcaseMs(nextPhase));
          }
        } else {
          const advanced = engine.advanceRound();
          dispatchProtocolEvents(advanced.events);
          const firstPhase = advanced.frame.phases[0];
          currentProtocolFrame =
            firstPhase !== undefined
              ? engine.seek(getProtocolShowcaseMs(firstPhase))
              : advanced.frame;
        }
      } else if (currentIdx > 0) {
        const prevPhase = phases[currentIdx - 1];
        if (prevPhase !== undefined) {
          currentProtocolFrame = engine.seek(getProtocolShowcaseMs(prevPhase));
        }
      } else {
        currentProtocolFrame = engine.seek(0);
      }
    }

    syncHud();
    refreshOpenDrawer();
    sound.playTick();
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

    applyChainPresentation(activeChainId, skyPalette);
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
      onPrevStep: () => {
        stepConsensusPhase(-1);
      },
      onNextStep: () => {
        stepConsensusPhase(1);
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
      onSelectScenario: selectScenario,
      onOpenGuide: openGuideDrawer,
      onOpenSpec: openSpecDrawer,
    },
  );

  applyChainPresentation(activeChainId, skyPalette);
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
      case 'BracketLeft':
      case 'ArrowLeft':
        event.preventDefault();
        stepConsensusPhase(-1);
        break;
      case 'BracketRight':
      case 'ArrowRight':
        event.preventDefault();
        stepConsensusPhase(1);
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
