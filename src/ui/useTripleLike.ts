import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, MouseEvent as ReactMouseEvent } from 'react';

export const TRIPLE_HOLD_START_MS = 120;
export const TRIPLE_HOLD_COMPLETE_MS = 620;
export const TRIPLE_HOLD_CHARGE_MS = TRIPLE_HOLD_COMPLETE_MS - TRIPLE_HOLD_START_MS;
const MOVE_CANCEL_PX = 12;

export function useTripleLike(onTriple: () => void) {
  const [charging, setCharging] = useState(false);
  const [bursting, setBursting] = useState(false);
  const startTimer = useRef<number | null>(null);
  const completeTimer = useRef<number | null>(null);
  const burstTimer = useRef<number | null>(null);
  const pointer = useRef<{ id: number; x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const callbackRef = useRef(onTriple);
  callbackRef.current = onTriple;

  const clearHoldTimers = () => {
    if (startTimer.current !== null) { window.clearTimeout(startTimer.current); startTimer.current = null; }
    if (completeTimer.current !== null) { window.clearTimeout(completeTimer.current); completeTimer.current = null; }
    pointer.current = null;
    setCharging(false);
  };

  useEffect(() => () => {
    clearHoldTimers();
    if (burstTimer.current !== null) { window.clearTimeout(burstTimer.current); burstTimer.current = null; }
  }, []);

  const handlers = {
    onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      clearHoldTimers();
      suppressClick.current = false;
      pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
      startTimer.current = window.setTimeout(() => {
        startTimer.current = null;
        if (pointer.current) setCharging(true);
      }, TRIPLE_HOLD_START_MS);
      completeTimer.current = window.setTimeout(() => {
        completeTimer.current = null;
        pointer.current = null;
        suppressClick.current = true;
        setCharging(false);
        setBursting(true);
        if (burstTimer.current !== null) window.clearTimeout(burstTimer.current);
        burstTimer.current = window.setTimeout(() => {
          burstTimer.current = null;
          setBursting(false);
        }, 720);
        callbackRef.current();
      }, TRIPLE_HOLD_COMPLETE_MS);
    },
    onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (!pointer.current || pointer.current.id !== event.pointerId) return;
      if (Math.hypot(event.clientX - pointer.current.x, event.clientY - pointer.current.y) > MOVE_CANCEL_PX) {
        clearHoldTimers();
      }
    },
    onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (pointer.current?.id === event.pointerId) clearHoldTimers();
    },
    onPointerCancel: () => { clearHoldTimers(); },
    onPointerLeave: () => { if (pointer.current) clearHoldTimers(); },
    onContextMenu: (event: ReactMouseEvent<HTMLButtonElement>) => {
      if (charging || suppressClick.current) event.preventDefault();
    },
  };

  const consumeSuppressClick = () => {
    if (!suppressClick.current) return false;
    suppressClick.current = false;
    return true;
  };

  return { charging, bursting, handlers, consumeSuppressClick };
}
