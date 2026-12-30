import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTROL_SCHEME_STORAGE_KEY,
  DRAG_SENSITIVITY_STORAGE_KEY,
  DRAG_TUTORIAL_SEEN_KEY,
  clampDragSensitivity,
  computeDragReferenceSpanPx,
  computeGentleDragReleaseTargetX,
  computeIncrementalDragTargetX,
  createContinuousDragState,
  hasChosenControlScheme,
  hasSeenDragTutorial,
  loadControlScheme,
  loadDragSensitivity,
  markDragTutorialSeen,
  resetDragTutorialSeen,
  resolveDragReleaseTargetX,
  saveControlScheme,
  saveDragSensitivity,
  shouldTriggerSecondaryTouchTapJump,
  stepContinuousDragState,
} from './controlScheme';

function installMockLocalStorage(initial: Record<string, string> = {}): Record<string, string> {
  const store: Record<string, string> = { ...initial };
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    get length() {
      return Object.keys(store).length;
    },
    clear() {
      for (const k of Object.keys(store)) delete store[k];
    },
    getItem(key: string) {
      return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
    },
    setItem(key: string, value: string) {
      store[key] = String(value);
    },
    removeItem(key: string) {
      delete store[key];
    },
    key(idx: number) {
      return Object.keys(store)[idx] ?? null;
    },
  };
  return store;
}

describe('controlScheme helpers', () => {
  beforeEach(() => {
    installMockLocalStorage();
  });

  it('tracks whether the user has explicitly selected a control scheme', () => {
    assert.equal(hasChosenControlScheme(), false);
    assert.equal(loadControlScheme(), 'drag');

    saveControlScheme('buttons');
    assert.equal(hasChosenControlScheme(), true);
    assert.equal(loadControlScheme(), 'buttons');

    saveControlScheme('drag');
    assert.equal(localStorage.getItem(CONTROL_SCHEME_STORAGE_KEY), 'drag');
    assert.equal(loadControlScheme(), 'drag');
  });

  it('clamps reference drag span for mobile and desktop viewports', () => {
    assert.equal(computeDragReferenceSpanPx(240), 175);
    assert.ok(Math.abs(computeDragReferenceSpanPx(390) - 202.8) < 0.01);
    assert.equal(computeDragReferenceSpanPx(1440), 440);
  });

  it('steers incrementally, respects invertTouch, and clamps cleanly at road edges', () => {
    const roadHalf = 2.7;
    const vw = 400; // spanPx = 208

    const movedRight = computeIncrementalDragTargetX({
      currentTargetX: 0,
      deltaClientX: 104,
      viewportWidth: vw,
      roadHalfWidth: roadHalf,
      invertTouch: false,
    });
    assert.ok(Math.abs(movedRight - 2.7) < 0.001);

    // Pushing past edge clamps at +2.7 and immediately responds when reversing left
    const clampedAtEdge = computeIncrementalDragTargetX({
      currentTargetX: 2.5,
      deltaClientX: 200,
      viewportWidth: vw,
      roadHalfWidth: roadHalf,
    });
    assert.equal(clampedAtEdge, 2.7);

    const reversedFromEdge = computeIncrementalDragTargetX({
      currentTargetX: clampedAtEdge,
      deltaClientX: -52,
      viewportWidth: vw,
      roadHalfWidth: roadHalf,
    });
    assert.ok(Math.abs(reversedFromEdge - 1.35) < 0.001);

    const invertedLeft = computeIncrementalDragTargetX({
      currentTargetX: 0,
      deltaClientX: 52,
      viewportWidth: vw,
      roadHalfWidth: roadHalf,
      invertTouch: true,
    });
    assert.ok(Math.abs(invertedLeft - -1.35) < 0.001);
  });

  it('persists one-time drag visual tutorial completion', () => {
    assert.equal(hasSeenDragTutorial(), false);
    markDragTutorialSeen();
    assert.equal(localStorage.getItem(DRAG_TUTORIAL_SEEN_KEY), '1');
    assert.equal(hasSeenDragTutorial(), true);
  });

  it('acts as continuous touch joystick with deadzone, instant bidirectional reversal, and swipe-up jump', () => {
    const state = createContinuousDragState(7, 195, 520, 0);

    // Small involuntary touch tremor inside 5px deadzone does not steer
    const tremor = stepContinuousDragState(state, {
      clientX: 198,
      clientY: 521,
      viewportWidth: 390,
      roadHalfWidth: 2.7,
      nowMs: 100,
    });
    assert.equal(tremor.didSteer, false);
    assert.equal(state.steerEngaged, false);
    assert.equal(tremor.nextTargetX, 0);

    // Drag right -> steers right
    const moveRight = stepContinuousDragState(state, {
      clientX: 255,
      clientY: 520,
      viewportWidth: 390,
      roadHalfWidth: 2.7,
      nowMs: 116,
    });
    assert.equal(moveRight.didSteer, true);
    assert.equal(state.steerEngaged, true);
    assert.ok(moveRight.nextTargetX > 1.0);

    // Without lifting finger, slide left back across center -> immediately steers left
    const reverseLeft = stepContinuousDragState(state, {
      clientX: 150,
      clientY: 520,
      viewportWidth: 390,
      roadHalfWidth: 2.7,
      nowMs: 132,
    });
    assert.equal(reverseLeft.didSteer, true);
    assert.ok(reverseLeft.nextTargetX < 0);

    // Drag up while still holding -> triggers jump
    const swipeUp = stepContinuousDragState(state, {
      clientX: 150,
      clientY: 465,
      viewportWidth: 390,
      roadHalfWidth: 2.7,
      nowMs: 160,
    });
    assert.equal(swipeUp.triggerJump, true);

    // Gentle release never snaps back to 0 or overflows road bounds
    const settled = computeGentleDragReleaseTargetX(1.9, 6.0, 2.7);
    assert.ok(settled > 1.9 && settled <= 2.1);
    assert.equal(computeGentleDragReleaseTargetX(2.65, 10, 2.7), 2.7);
  });

  it('does not fire accidental jumps during wide curved sideways drags', () => {
    const state = createContinuousDragState(9, 80, 540, 0);
    // Curved sideways sweep across 240px while thumb drifts 42px upward gradually
    const steps = [
      { x: 140, y: 528, t: 16 },
      { x: 200, y: 516, t: 32 },
      { x: 260, y: 506, t: 48 },
      { x: 320, y: 498, t: 64 },
    ];
    for (const s of steps) {
      const res = stepContinuousDragState(state, {
        clientX: s.x,
        clientY: s.y,
        viewportWidth: 390,
        roadHalfWidth: 2.7,
        nowMs: s.t,
      });
      assert.equal(res.triggerJump, false);
      assert.equal(res.triggerRoll, false);
    }

    // Deliberate vertical upward flick still triggers jump cleanly
    const intentionalJump = stepContinuousDragState(state, {
      clientX: 322,
      clientY: 452,
      viewportWidth: 390,
      roadHalfWidth: 2.7,
      nowMs: 90,
    });
    assert.equal(intentionalJump.triggerJump, true);
  });

  it('persists clamped drag sensitivity and allows resetting the gesture tutorial', () => {
    assert.equal(loadDragSensitivity(), 1.0);
    assert.equal(clampDragSensitivity(0.2), 0.6);
    assert.equal(clampDragSensitivity(2.8), 1.6);
    assert.equal(clampDragSensitivity(Number.NaN), 1.0);

    assert.equal(saveDragSensitivity(1.25), 1.25);
    assert.equal(localStorage.getItem(DRAG_SENSITIVITY_STORAGE_KEY), '1.25');
    assert.equal(loadDragSensitivity(), 1.25);

    markDragTutorialSeen();
    assert.equal(hasSeenDragTutorial(), true);
    resetDragTutorialSeen();
    assert.equal(hasSeenDragTutorial(), false);
  });

  it('triggers downward roll flick cleanly and keeps horizontal steering smooth across minor vertical tremor', () => {
    const state = createContinuousDragState(11, 200, 500, 0, 100);

    // Engage horizontal steering to the right
    const steer1 = stepContinuousDragState(state, {
      clientX: 230,
      clientY: 500,
      viewportWidth: 390,
      roadHalfWidth: 2.7,
      nowMs: 116,
    });
    assert.equal(steer1.didSteer, true);
    assert.equal(state.steerEngaged, true);

    // Tiny 7px vertical thumb tremor while still steering right must NOT break steerEngaged
    const minorJitter = stepContinuousDragState(state, {
      clientX: 234,
      clientY: 507,
      viewportWidth: 390,
      roadHalfWidth: 2.7,
      nowMs: 132,
    });
    assert.equal(minorJitter.triggerRoll, false);
    assert.equal(state.steerEngaged, true);
    assert.equal(minorJitter.didSteer, true);

    // Intentional downward flick triggers roll without firing jump
    const rollFlick = stepContinuousDragState(state, {
      clientX: 236,
      clientY: 552,
      viewportWidth: 390,
      roadHalfWidth: 2.7,
      nowMs: 160,
    });
    assert.equal(rollFlick.triggerRoll, true);
    assert.equal(rollFlick.triggerJump, false);
  });

  it('preserves quick dodge flick targets while gently settling sustained press-and-drag releases', () => {
    // Quick 90ms dodge swipe: keep full target so fast lane change finishes
    const quickFlick = resolveDragReleaseTargetX({
      currentX: 0.35,
      currentTargetX: 1.5,
      currentVx: 8.5,
      roadHalfWidth: 2.7,
      dragDurationMs: 90,
      movedSinceDown: true,
    });
    assert.equal(quickFlick, 1.5);

    // Sustained 360ms drag release: settle smoothly near currentX instead of drifting to stale target
    const sustained = resolveDragReleaseTargetX({
      currentX: 1.1,
      currentTargetX: 2.5,
      currentVx: 6.0,
      roadHalfWidth: 2.7,
      dragDurationMs: 360,
      movedSinceDown: true,
    });
    assert.ok(sustained > 1.1 && sustained <= 1.28);

    // Never push past where the player actually stopped when target is closer than coast
    const closeStop = resolveDragReleaseTargetX({
      currentX: 1.1,
      currentTargetX: 1.15,
      currentVx: 6.0,
      roadHalfWidth: 2.7,
      dragDurationMs: 360,
      movedSinceDown: true,
    });
    assert.equal(closeStop, 1.15);
  });

  it('detects quick second-finger tap jump while ignoring holds, drags, or already-acted touches', () => {
    assert.equal(
      shouldTriggerSecondaryTouchTapJump({
        startX: 300,
        startY: 500,
        endX: 304,
        endY: 496,
        durationMs: 110,
        alreadyActed: false,
      }),
      true
    );
    assert.equal(
      shouldTriggerSecondaryTouchTapJump({
        startX: 300,
        startY: 500,
        endX: 302,
        endY: 501,
        durationMs: 320,
        alreadyActed: false,
      }),
      false
    );
    assert.equal(
      shouldTriggerSecondaryTouchTapJump({
        startX: 300,
        startY: 500,
        endX: 300,
        endY: 465,
        durationMs: 90,
        alreadyActed: false,
      }),
      false
    );
    assert.equal(
      shouldTriggerSecondaryTouchTapJump({
        startX: 300,
        startY: 500,
        endX: 302,
        endY: 500,
        durationMs: 80,
        alreadyActed: true,
      }),
      false
    );
  });
});
