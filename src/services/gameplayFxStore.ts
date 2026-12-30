import { useSyncExternalStore } from 'react';
import type { CashDenomination } from '../game/builders';
import type { HudSnapshot } from '../components/RunnerCanvas';
import type { PowerUpId } from '../game/powersCatalog';

export interface RunCashBills {
  n10: number;
  n50: number;
  n100: number;
  n200: number;
}

export interface RunCashState {
  amount: number;
  cashPopActive: boolean;
  lastCashDenom: CashDenomination;
  runBills: RunCashBills;
}

export interface VehiclePassBlurFx {
  id: number;
  side: 'left' | 'right';
  intensity: number;
}

export interface LensSplashFx {
  id: number;
  intensity: number;
}

export interface LeafSplashFx {
  id: number;
  intensity: number;
}

export interface BlueHitFlashFx {
  id: number;
  quality: 'weak' | 'good' | 'perfect';
}

export interface BiteFeedbackBadgeFx {
  id: number;
  text: string;
  tone: 'perfect' | 'good' | 'weak' | 'miss';
}

export interface PowerHudNoticeFx {
  id: number;
  text: string;
  tone: 'info' | 'warn';
  powerId: PowerUpId;
}

export interface TransientFxState {
  vehiclePassBlur: VehiclePassBlurFx | null;
  lensSplash: LensSplashFx | null;
  leafSplash: LeafSplashFx | null;
  blueHitFlash: BlueHitFlashFx | null;
  redDamageFlash: number | null;
  soulLiberatedBadge: number | null;
  biteFeedbackBadge: BiteFeedbackBadgeFx | null;
  dodgeFeedbackBadge: number | null;
  powerHudNotice: PowerHudNoticeFx | null;
}

export interface MotionBlurFxSnapshot {
  intensity: number;
  steerBiasX: number;
  radialZoom: number;
}

export type LensWaterBurstPreset = 'splash' | 'spray' | 'drizzle';

export interface CameraLensMotionState {
  lateralVel: number;
  speedRatio: number;
  accelSurge: number;
  drizzleIntensity: number;
}

const DEFAULT_RUN_BILLS: RunCashBills = { n10: 0, n50: 0, n100: 0, n200: 0 };

let runCashState: RunCashState = {
  amount: 0,
  cashPopActive: false,
  lastCashDenom: 10,
  runBills: { ...DEFAULT_RUN_BILLS },
};

let transientFxState: TransientFxState = {
  vehiclePassBlur: null,
  lensSplash: null,
  leafSplash: null,
  blueHitFlash: null,
  redDamageFlash: null,
  soulLiberatedBadge: null,
  biteFeedbackBadge: null,
  dodgeFeedbackBadge: null,
  powerHudNotice: null,
};

const runCashListeners = new Set<() => void>();
const transientFxListeners = new Set<() => void>();

// ============================================================================
// Canal Imperativo Zero-GC / Zero-Re-Render para Motion Blur Periférico
// ============================================================================
const motionBlurState: MotionBlurFxSnapshot = {
  intensity: 0,
  steerBiasX: 0,
  radialZoom: 0,
};
let motionBlurDomEl: HTMLElement | null = null;
let lastAppliedBlurAlpha = -1;
let lastAppliedBlurSteer = 0;
let lastAppliedBlurZoom = 0;

function clampUnit(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampSignedUnit(v: number): number {
  return v < -1 ? -1 : v > 1 ? 1 : v;
}

function flushMotionBlurToDom(force = false): void {
  const el = motionBlurDomEl;
  if (!el) return;

  const alpha = motionBlurState.intensity;
  const steer = motionBlurState.steerBiasX;
  const zoom = motionBlurState.radialZoom;

  if (alpha <= 0) {
    if (force || lastAppliedBlurAlpha !== 0) {
      lastAppliedBlurAlpha = 0;
      lastAppliedBlurSteer = 0;
      lastAppliedBlurZoom = 0;
      el.style.opacity = '0';
      el.style.visibility = 'hidden';
      el.style.setProperty('--cm-mblur-alpha', '0');
      el.style.setProperty('--cm-mblur-skew', '0deg');
      el.style.setProperty('--cm-mblur-dir', '0');
      el.style.setProperty('--cm-mblur-zoom', '1');
    }
    return;
  }

  if (
    !force &&
    lastAppliedBlurAlpha > 0 &&
    Math.abs(alpha - lastAppliedBlurAlpha) < 0.012 &&
    Math.abs(steer - lastAppliedBlurSteer) < 0.024 &&
    Math.abs(zoom - lastAppliedBlurZoom) < 0.022
  ) {
    return;
  }

  const wasHidden = lastAppliedBlurAlpha <= 0;
  lastAppliedBlurAlpha = alpha;
  lastAppliedBlurSteer = steer;
  lastAppliedBlurZoom = zoom;

  if (wasHidden || force) {
    el.style.visibility = 'visible';
  }
  el.style.opacity = alpha.toFixed(3);
  el.style.setProperty('--cm-mblur-alpha', alpha.toFixed(3));
  el.style.setProperty('--cm-mblur-skew', `${(steer * 7.5).toFixed(2)}deg`);
  el.style.setProperty('--cm-mblur-dir', steer.toFixed(3));
  el.style.setProperty('--cm-mblur-zoom', (1 + zoom * 0.032).toFixed(4));
}

export function registerMotionBlurDomElement(el: HTMLElement | null): void {
  motionBlurDomEl = el;
  if (el) {
    flushMotionBlurToDom(true);
  }
}

/**
 * Atualiza o Motion Blur periférico sem disparar re-renders no React (60fps Zero-GC).
 * Aceita `(intensity, steerBiasX?, radialZoom?)` ou um objeto `MotionBlurFxSnapshot`.
 */
export function updateMotionBlurFx(
  intensityOrSnapshot: number | MotionBlurFxSnapshot,
  steerBiasX = 0,
  radialZoom = 0
): void {
  let rawIntensity: number;
  let rawSteer: number;
  let rawZoom: number;

  if (typeof intensityOrSnapshot === 'object' && intensityOrSnapshot !== null) {
    rawIntensity = intensityOrSnapshot.intensity;
    rawSteer = intensityOrSnapshot.steerBiasX;
    rawZoom = intensityOrSnapshot.radialZoom;
  } else {
    rawIntensity = intensityOrSnapshot as number;
    rawSteer = steerBiasX;
    rawZoom = radialZoom;
  }

  const cleanIntensity = rawIntensity < 0.03 ? 0 : clampUnit(rawIntensity);
  if (cleanIntensity === 0 && motionBlurState.intensity === 0) {
    return;
  }

  motionBlurState.intensity = cleanIntensity;
  motionBlurState.steerBiasX = cleanIntensity === 0 ? 0 : clampSignedUnit(rawSteer);
  motionBlurState.radialZoom = cleanIntensity === 0 ? 0 : clampUnit(rawZoom);
  flushMotionBlurToDom(false);
}

export function getMotionBlurFxState(): Readonly<MotionBlurFxSnapshot> {
  return motionBlurState;
}

export function resetMotionBlurFx(): void {
  motionBlurState.intensity = 0;
  motionBlurState.steerBiasX = 0;
  motionBlurState.radialZoom = 0;
  flushMotionBlurToDom(true);
}

// ============================================================================
// Canal Imperativo Zero-GC para Gotículas de Água na Lente & Reação à Câmera
// ============================================================================
const cameraLensMotionState: CameraLensMotionState = {
  lateralVel: 0,
  speedRatio: 0,
  accelSurge: 0,
  drizzleIntensity: 0,
};

type LensWaterWakeCallback = (
  burstIntensity?: number,
  preset?: LensWaterBurstPreset,
  lateralBias?: number
) => void;

let lensWaterWakeCb: LensWaterWakeCallback | null = null;

export function registerLensWaterCanvasWake(cb: LensWaterWakeCallback | null): void {
  lensWaterWakeCb = cb;
}

/**
 * Alimenta a inércia física das gotas na lente (curvas rápidas, inclinação e velocidade)
 * com custo Zero-GC e zero re-render.
 */
export function updateCameraLensMotion(
  lateralVel: number,
  speedRatio: number,
  accelSurge = 0
): void {
  cameraLensMotionState.lateralVel = Number.isFinite(lateralVel) ? lateralVel : 0;
  cameraLensMotionState.speedRatio = clampUnit(Number.isFinite(speedRatio) ? speedRatio : 0);
  cameraLensMotionState.accelSurge = Number.isFinite(accelSurge) ? accelSurge : 0;
}

/**
 * Controla garoa / respingos finos contínuos na lente (`0` desliga e deixa secar).
 */
export function setLensDrizzleIntensity(intensity: number): void {
  const next = intensity < 0.015 ? 0 : clampUnit(intensity);
  const prev = cameraLensMotionState.drizzleIntensity;
  cameraLensMotionState.drizzleIntensity = next;
  if (next > 0 && prev === 0 && lensWaterWakeCb) {
    lensWaterWakeCb(0, 'drizzle', 0);
  }
}

/**
 * Dispara respingos ópticos na lente diretamente no `<canvas>` (sem re-render React).
 */
export function triggerLensWaterBurst(
  intensity = 1,
  preset: LensWaterBurstPreset = 'splash',
  lateralBias = 0
): void {
  if (lensWaterWakeCb) {
    lensWaterWakeCb(clampUnit(intensity * 0.85 + 0.15), preset, clampSignedUnit(lateralBias));
  }
}

export function getCameraLensMotionState(): Readonly<CameraLensMotionState> {
  return cameraLensMotionState;
}

export function resetCameraLensWaterFx(): void {
  cameraLensMotionState.lateralVel = 0;
  cameraLensMotionState.speedRatio = 0;
  cameraLensMotionState.accelSurge = 0;
  cameraLensMotionState.drizzleIntensity = 0;
}

function notifyListeners(listeners: Set<() => void>): void {
  listeners.forEach((listener) => listener());
}

export function getRunCashState(): RunCashState {
  return runCashState;
}

export function subscribeRunCashState(listener: () => void): () => void {
  runCashListeners.add(listener);
  return () => {
    runCashListeners.delete(listener);
  };
}

export function setRunCashState(
  updater: RunCashState | ((prev: RunCashState) => RunCashState)
): void {
  const next = typeof updater === 'function' ? updater(runCashState) : updater;
  if (Object.is(next, runCashState)) return;
  runCashState = next;
  notifyListeners(runCashListeners);
}

export function resetRunCashState(): void {
  setRunCashState({
    amount: 0,
    cashPopActive: false,
    lastCashDenom: 10,
    runBills: { ...DEFAULT_RUN_BILLS },
  });
}

export function useRunCashState(): RunCashState {
  return useSyncExternalStore(subscribeRunCashState, getRunCashState, getRunCashState);
}

export function getTransientFxState(): TransientFxState {
  return transientFxState;
}

export function subscribeTransientFxState(listener: () => void): () => void {
  transientFxListeners.add(listener);
  return () => {
    transientFxListeners.delete(listener);
  };
}

export function setTransientFxState(
  updater: TransientFxState | ((prev: TransientFxState) => TransientFxState)
): void {
  const next = typeof updater === 'function' ? updater(transientFxState) : updater;
  if (Object.is(next, transientFxState)) return;
  transientFxState = next;
  notifyListeners(transientFxListeners);
}

export function patchTransientFxState(patch: Partial<TransientFxState>): void {
  let changed = false;
  for (const key of Object.keys(patch) as Array<keyof TransientFxState>) {
    if (!Object.is(transientFxState[key], patch[key])) {
      changed = true;
      break;
    }
  }
  if (!changed) return;
  setTransientFxState({ ...transientFxState, ...patch });
}

export function resetTransientFxState(): void {
  resetMotionBlurFx();
  resetCameraLensWaterFx();
  if (
    transientFxState.vehiclePassBlur === null &&
    transientFxState.lensSplash === null &&
    transientFxState.leafSplash === null &&
    transientFxState.blueHitFlash === null &&
    transientFxState.redDamageFlash === null &&
    transientFxState.soulLiberatedBadge === null &&
    transientFxState.biteFeedbackBadge === null &&
    transientFxState.dodgeFeedbackBadge === null &&
    transientFxState.powerHudNotice === null
  ) {
    return;
  }
  setTransientFxState({
    vehiclePassBlur: null,
    lensSplash: null,
    leafSplash: null,
    blueHitFlash: null,
    redDamageFlash: null,
    soulLiberatedBadge: null,
    biteFeedbackBadge: null,
    dodgeFeedbackBadge: null,
    powerHudNotice: null,
  });
}

export function useTransientFxState(): TransientFxState {
  return useSyncExternalStore(
    subscribeTransientFxState,
    getTransientFxState,
    getTransientFxState
  );
}

/**
 * Checks only the coarse HUD flags read by TropicalVilaRunner itself so frequent
 * coin/bite/combo/speed/heart updates stay isolated inside leaf HUD widgets.
 */
export function hasRootHudStructureChanged(prev: HudSnapshot, next: HudSnapshot): boolean {
  return (
    prev.isIntroCutscene !== next.isIntroCutscene ||
    prev.tutorialPhase !== next.tutorialPhase ||
    prev.brawlFinaleActive !== next.brawlFinaleActive ||
    prev.missionVictorySequenceActive !== next.missionVictorySequenceActive ||
    prev.hardcoreFinaleAct !== next.hardcoreFinaleAct ||
    prev.hardcoreFinaleDialogueBeat !== next.hardcoreFinaleDialogueBeat ||
    Boolean(prev.hardcoreEvilSpeechVisible) !== Boolean(next.hardcoreEvilSpeechVisible)
  );
}
