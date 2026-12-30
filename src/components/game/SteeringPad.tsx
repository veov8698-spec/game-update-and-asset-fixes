import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useI18n } from '../../i18n';

type Direction = -1 | 0 | 1;
type Controls = {
  setHoldLeft?: (down: boolean) => void;
  setHoldRight?: (down: boolean) => void;
  left: () => void;
  right: () => void;
};

function triggerSubtleHaptic(ms = 8): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      const ua = (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } })
        .userActivation;
      if (ua && !ua.hasBeenActive) return;
      navigator.vibrate(ms);
    }
  } catch {
    // Ignore unsupported or blocked haptics
  }
}

export function SteeringPad({
  controls,
  inverted,
}: {
  controls: React.RefObject<Controls | null>;
  inverted: boolean;
}) {
  const { tr } = useI18n();
  const active = useRef<number | null>(null);
  const center = useRef(0);
  const held = useRef<Direction>(0);
  const [pressed, setPressed] = useState<Direction>(0);

  function steer(side: Direction, haptic = false) {
    const dir = (inverted ? -side : side) as Direction;
    if (dir === held.current) return;
    const api = controls.current;
    if (held.current < 0) api?.setHoldLeft?.(false);
    if (held.current > 0) api?.setHoldRight?.(false);
    if (dir < 0) api?.setHoldLeft?.(true);
    if (dir > 0) api?.setHoldRight?.(true);
    held.current = dir;
    setPressed(side);
    if (haptic && side !== 0) {
      triggerSubtleHaptic(8);
    }
  }

  function end(event: React.PointerEvent<HTMLDivElement>) {
    if (active.current !== event.pointerId) return;
    event.stopPropagation();
    const id = active.current;
    active.current = null;
    try {
      if (event.currentTarget.hasPointerCapture?.(id)) {
        event.currentTarget.releasePointerCapture(id);
      }
    } catch {
      // Ignore synthetic pointer capture edge cases
    }
    steer(0);
  }

  useEffect(() => {
    const reset = () => {
      active.current = null;
      held.current = 0;
      setPressed(0);
      controls.current?.setHoldLeft?.(false);
      controls.current?.setHoldRight?.(false);
    };
    window.addEventListener('blur', reset);
    document.addEventListener('visibilitychange', reset);
    return () => {
      window.removeEventListener('blur', reset);
      document.removeEventListener('visibilitychange', reset);
      if (held.current < 0) controls.current?.setHoldLeft?.(false);
      if (held.current > 0) controls.current?.setHoldRight?.(false);
      held.current = 0;
      active.current = null;
    };
  }, [controls, inverted]);

  return (
    <div
      className="road-steering-pad"
      data-testid="steering-pad"
      data-no-drag-steer="true"
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (e.button !== 0 || active.current !== null) return;
        e.preventDefault();
        e.stopPropagation();
        const rect = e.currentTarget.getBoundingClientRect();
        center.current = rect.left + rect.width / 2;
        active.current = e.pointerId;
        try {
          e.currentTarget.setPointerCapture?.(e.pointerId);
        } catch {
          // Ignore synthetic pointer capture edge cases
        }
        steer(e.clientX < center.current ? -1 : 1, e.pointerType !== 'mouse');
      }}
      onPointerMove={(e) => {
        if (active.current !== e.pointerId) return;
        const dx = e.clientX - center.current;
        if (Math.abs(dx) > 6) {
          steer(dx < 0 ? -1 : 1, e.pointerType !== 'mouse');
        }
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
    >
      {([-1, 1] as const).map((side) => (
        <button
          key={side}
          type="button"
          data-testid={side < 0 ? 'btn-left' : 'btn-right'}
          aria-label={tr(side < 0 ? 'Virar para Esquerda' : 'Virar para Direita')}
          aria-pressed={pressed === side}
          onClick={(e) => {
            if (e.detail !== 0) return;
            if ((side < 0) !== inverted) controls.current?.left();
            else controls.current?.right();
          }}
        >
          {side < 0 ? <ChevronLeft /> : <ChevronRight />}
        </button>
      ))}
    </div>
  );
}
