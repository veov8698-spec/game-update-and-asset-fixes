export type GameplayControlScheme = 'drag' | 'buttons';

export const CONTROL_SCHEME_STORAGE_KEY = 'caramelo_control_scheme_v1';
export const DRAG_TUTORIAL_SEEN_KEY = 'caramelo_drag_tutorial_seen_v1';
export const DRAG_SENSITIVITY_STORAGE_KEY = 'caramelo_drag_gain';
export const MIN_DRAG_SENSITIVITY = 0.6;
export const MAX_DRAG_SENSITIVITY = 1.6;
export const DEFAULT_DRAG_SENSITIVITY = 1.0;

export function clampDragSensitivity(raw: number): number {
  if (!Number.isFinite(raw)) return DEFAULT_DRAG_SENSITIVITY;
  const clamped = Math.max(MIN_DRAG_SENSITIVITY, Math.min(MAX_DRAG_SENSITIVITY, raw));
  return Math.round(clamped * 100) / 100;
}

export function loadDragSensitivity(): number {
  try {
    const raw = localStorage.getItem(DRAG_SENSITIVITY_STORAGE_KEY);
    if (raw === null) return DEFAULT_DRAG_SENSITIVITY;
    const saved = Number(raw);
    if (saved >= MIN_DRAG_SENSITIVITY && saved <= MAX_DRAG_SENSITIVITY) {
      return clampDragSensitivity(saved);
    }
  } catch {
    // Ignore storage access failures in restricted environments
  }
  return DEFAULT_DRAG_SENSITIVITY;
}

export function saveDragSensitivity(value: number): number {
  const clamped = clampDragSensitivity(value);
  try {
    localStorage.setItem(DRAG_SENSITIVITY_STORAGE_KEY, String(clamped));
  } catch {
    // Ignore storage quota or private mode failures
  }
  return clamped;
}

export function resetDragTutorialSeen(): void {
  try {
    localStorage.removeItem(DRAG_TUTORIAL_SEEN_KEY);
  } catch {
    // Ignore storage access failures
  }
}

/**
 * Checks whether the player has already chosen a gameplay control scheme.
 */
export function hasChosenControlScheme(): boolean {
  try {
    const saved = localStorage.getItem(CONTROL_SCHEME_STORAGE_KEY);
    return saved === 'drag' || saved === 'buttons';
  } catch {
    return false;
  }
}

/**
 * Loads the saved gameplay control scheme, defaulting to 'drag' before selection
 * or whenever localStorage is unavailable.
 */
export function loadControlScheme(): GameplayControlScheme {
  try {
    const saved = localStorage.getItem(CONTROL_SCHEME_STORAGE_KEY);
    if (saved === 'drag' || saved === 'buttons') {
      return saved;
    }
  } catch {
    // Ignore storage access failures in restricted environments
  }
  return 'drag';
}

/**
 * Persists the player's selected gameplay control scheme.
 */
export function saveControlScheme(scheme: GameplayControlScheme): void {
  try {
    localStorage.setItem(CONTROL_SCHEME_STORAGE_KEY, scheme);
  } catch {
    // Ignore storage quota or private mode failures
  }
}

/**
 * Checks whether the one-time visual drag tutorial has already been completed.
 */
export function hasSeenDragTutorial(): boolean {
  try {
    return localStorage.getItem(DRAG_TUTORIAL_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Marks the visual drag tutorial as seen so it does not repeat on every match.
 */
export function markDragTutorialSeen(): void {
  try {
    localStorage.setItem(DRAG_TUTORIAL_SEEN_KEY, '1');
  } catch {
    // Ignore storage quota or private mode failures
  }
}

/**
 * Computes the horizontal pixel distance that corresponds to crossing the entire playable road width.
 */
export function computeDragReferenceSpanPx(viewportWidth: number): number {
  const safeWidth = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 390;
  return Math.max(175, Math.min(440, safeWidth * 0.52));
}

/**
 * Advances the target lateral road position incrementally from a pointer movement step.
 * Clamps cleanly to [-roadHalfWidth, +roadHalfWidth] so reversing direction at an edge responds immediately.
 */
export function computeIncrementalDragTargetX(params: {
  currentTargetX: number;
  deltaClientX: number;
  viewportWidth: number;
  roadHalfWidth: number;
  invertTouch?: boolean;
  sensitivity?: number;
}): number {
  const {
    currentTargetX,
    deltaClientX,
    viewportWidth,
    roadHalfWidth,
    invertTouch = false,
    sensitivity = 1.0,
  } = params;

  const spanPx = computeDragReferenceSpanPx(viewportWidth);
  const fullRoadSpan = roadHalfWidth * 2;
  const dir = invertTouch ? -1 : 1;
  const deltaMeters = (deltaClientX / spanPx) * fullRoadSpan * dir * sensitivity;
  const nextX = currentTargetX + deltaMeters;
  return Math.max(-roadHalfWidth, Math.min(roadHalfWidth, nextX));
}

export interface ContinuousDragState {
  pointerId: number;
  anchorX: number;
  anchorY: number;
  lastClientX: number;
  lastClientY: number;
  steerEngaged: boolean;
  gestureX: number;
  gestureY: number;
  gestureAt: number;
  startedAt: number;
  lastAt: number;
  verticalLock: -1 | 0 | 1;
  lastActionAt: number;
  lastSteer: number;
  targetX: number;
  movedSinceDown: boolean;
}

export interface ContinuousDragStepResult {
  nextTargetX: number;
  didSteer: boolean;
  triggerJump: boolean;
  triggerRoll: boolean;
}

/**
 * Creates state for a continuous press-and-drag touch joystick session.
 */
export function createContinuousDragState(
  pointerId: number,
  clientX: number,
  clientY: number,
  initialTargetX: number,
  startedAt = -1
): ContinuousDragState {
  return {
    pointerId,
    anchorX: clientX,
    anchorY: clientY,
    lastClientX: clientX,
    lastClientY: clientY,
    steerEngaged: false,
    gestureX: clientX,
    gestureY: clientY,
    gestureAt: -1,
    startedAt,
    lastAt: -1,
    verticalLock: 0,
    lastActionAt: -Infinity,
    lastSteer: 0,
    targetX: initialTargetX,
    movedSinceDown: false,
  };
}

/**
 * Advances continuous touch joystick steering + vertical jump/roll gestures while the finger stays pressed.
 * - Ignores initial tremor inside `deadzonePx` (~5px).
 * - Responds immediately in both directions once engaged without requiring release/re-press.
 * - Keeps `state.targetX` clamped to road width so reversing direction near edges responds on the first pixel.
 */
export function stepContinuousDragState(
  state: ContinuousDragState,
  params: {
    clientX: number;
    clientY: number;
    viewportWidth: number;
    roadHalfWidth: number;
    nowMs: number;
    invertTouch?: boolean;
    sensitivity?: number;
    deadzonePx?: number;
  }
): ContinuousDragStepResult {
  const {
    clientX,
    clientY,
    viewportWidth,
    roadHalfWidth,
    nowMs,
    invertTouch = false,
    sensitivity = 1.15,
    deadzonePx = 5,
  } = params;

  let didSteer = false;
  let triggerJump = false;
  let triggerRoll = false;

  if (state.startedAt < 0) {
    state.startedAt = nowMs;
  }

  // Measure displacement in CSS pixels. A swipe must have the same reach
  // regardless of how many pointermove events the browser delivered.
  const dx = clientX - state.lastClientX;
  const dy = clientY - state.lastClientY;
  const resetGesture = (x: number, y: number) => {
    state.gestureX = x;
    state.gestureY = y;
    state.gestureAt = nowMs;
  };
  if (state.gestureAt < 0 || nowMs - state.lastAt > 160) {
    resetGesture(state.lastClientX, state.lastClientY);
    state.verticalLock = 0;
  }
  state.lastAt = nowMs;
  state.lastClientX = clientX;
  state.lastClientY = clientY;
  const gx = clientX - state.gestureX;
  const gy = clientY - state.gestureY;
  const vertical = Math.abs(gy) > Math.abs(gx) * 1.24;
  const threshold = Math.max(26, Math.min(38, viewportWidth * 0.075));
  const verticalIntentPx = state.steerEngaged ? Math.max(12, deadzonePx * 2.2) : deadzonePx;

  if (vertical && Math.abs(gy) >= verticalIntentPx) {
    // Isolate a deliberate vertical flick from sideways drift of the thumb.
    state.anchorX = clientX;
    state.steerEngaged = false;
    const direction = gy < 0 ? -1 : 1;
    if (
      Math.abs(gy) >= threshold &&
      nowMs - state.gestureAt <= 320 &&
      direction !== state.verticalLock &&
      nowMs - state.lastActionAt >= 120
    ) {
      triggerJump = direction === -1;
      triggerRoll = direction === 1;
      state.verticalLock = direction;
      state.lastActionAt = nowMs;
      state.movedSinceDown = true;
      resetGesture(clientX, clientY);
    } else if (nowMs - state.gestureAt > 320 || direction === state.verticalLock) {
      resetGesture(clientX, clientY);
    }
  } else {
    const fromAnchor = clientX - state.anchorX;
    let step = dx;
    if (!state.steerEngaged) {
      if (Math.abs(fromAnchor) >= deadzonePx && Math.abs(fromAnchor) > Math.abs(gy)) {
        state.steerEngaged = true;
        step = fromAnchor - Math.sign(fromAnchor) * deadzonePx;
      } else step = 0;
    }
    if (state.steerEngaged && Math.abs(dx) >= Math.abs(dy)) {
      resetGesture(clientX, clientY);
      if (Math.abs(fromAnchor) > 12) state.verticalLock = 0;
    }
    if (step !== 0) {
      const next = computeIncrementalDragTargetX({
        currentTargetX: state.targetX,
        deltaClientX: step,
        viewportWidth,
        roadHalfWidth,
        sensitivity,
        invertTouch,
      });
      didSteer = Math.abs(next - state.targetX) > 0.0001;
      if (didSteer) {
        state.lastSteer = Math.sign(next - state.targetX);
        state.movedSinceDown = true;
        state.targetX = next;
      }
    }
  }

  return {
    nextTargetX: state.targetX,
    didSteer,
    triggerJump,
    triggerRoll,
  };
}

/**
 * Computes a gentle residual settle target when lifting the finger so lateral motion
 * stops smoothly without snapping back or overshooting across lanes.
 */
export function computeGentleDragReleaseTargetX(
  currentX: number,
  currentVx: number,
  roadHalfWidth: number
): number {
  const coastOffset = Math.max(-0.18, Math.min(0.18, currentVx * 0.045));
  return Math.max(-roadHalfWidth, Math.min(roadHalfWidth, currentX + coastOffset));
}

/**
 * Resolves the final lateral target when releasing a continuous drag session:
 * - Short quick flicks (< 180ms) preserve the target so rapid single-swipe dodges finish cleanly.
 * - Sustained press-and-drag releases settle gently right where the player lifted their finger.
 */
export function resolveDragReleaseTargetX(params: {
  currentX: number;
  currentTargetX: number;
  currentVx: number;
  roadHalfWidth: number;
  dragDurationMs: number;
  movedSinceDown: boolean;
}): number {
  const {
    currentX,
    currentTargetX,
    currentVx,
    roadHalfWidth,
    dragDurationMs,
    movedSinceDown,
  } = params;
  const clampedTarget = Math.max(-roadHalfWidth, Math.min(roadHalfWidth, currentTargetX));
  if (!movedSinceDown) return clampedTarget;
  if (dragDurationMs < 180) return clampedTarget;

  const gentle = computeGentleDragReleaseTargetX(currentX, currentVx, roadHalfWidth);
  const remTarget = clampedTarget - currentX;
  const remGentle = gentle - currentX;
  // Never push past the actual thumb stop position when slowing down in the same direction
  if (remTarget * remGentle > 0 && Math.abs(remTarget) < Math.abs(remGentle)) {
    return clampedTarget;
  }
  return gentle;
}

/**
 * Detects whether a quick second-finger tap on open canvas (while steering with finger #1)
 * should fire an ergonomic jump without requiring a full vertical flick.
 */
export function shouldTriggerSecondaryTouchTapJump(params: {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  durationMs: number;
  alreadyActed: boolean;
}): boolean {
  const { startX, startY, endX, endY, durationMs, alreadyActed } = params;
  if (alreadyActed) return false;
  if (durationMs < 0 || durationMs > 240) return false;
  return Math.hypot(endX - startX, endY - startY) <= 14;
}
