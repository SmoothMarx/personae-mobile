/**
 * 0.39.0 — the iPad's drag controller (long-press to lift, floating row, lit drop targets,
 * edge auto-scroll). One hook owns the press timer, the ghost position, the measured drop
 * targets and the hit-testing; the screen and the rail only register targets and spread
 * `dragProps(payload)` on the views that can be dragged.
 *
 * Why PanResponder and not a gesture library: the app ships neither
 * react-native-gesture-handler nor reanimated, and a native dependency would change the iOS
 * build for a feature that is a few hundred lines of pure JS.
 *
 * How a drag starts, in three beats (no hover on touch, so the rhythm is the whole gesture):
 *   1. touch down — `onStartShouldSetPanResponderCapture` sees the touch WITHOUT claiming it
 *      (the Pressable under the finger still owns taps and the list still scrolls), and starts
 *      the LONG_PRESS_MS timer;
 *   2. after the hold — the payload becomes armed and the ghost appears under the finger;
 *   3. first move — `onMoveShouldSetPanResponder` claims the responder for the armed row only,
 *      the drop targets are measured once, and every move re-runs the pure `resolveDrop`.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, PanResponder } from 'react-native';
import {
  DRAG_SLOP_PX,
  EDGE_SCROLL_BAND,
  LONG_PRESS_MS,
  moveOnto,
  resolveDrop,
  type DragPayload,
  type DropAction,
  type DropTarget,
} from './dnd';

export type DragScroll = {
  /** Scroll the list by dy pixels (nested under the finger's edge band). */
  scrollBy: (dy: number) => void;
  /** The visible window of the scrolling list, in window coordinates. */
  bounds: () => { top: number; bottom: number } | null;
};

type Rect = { key: string; payload: DropTarget; x: number; y: number; w: number; h: number };
type TargetEntry = { view: any; payload: DropTarget };
type ArmState = { key: string; payload: DragPayload; timer: ReturnType<typeof setTimeout> };

export function useDragController(options: {
  onDrop: (action: DropAction) => void;
  scroll?: React.MutableRefObject<DragScroll | null>;
}) {
  const { onDrop } = options;
  const dropRef = useRef(onDrop);
  dropRef.current = onDrop;

  const [ghost, setGhost] = useState<DragPayload | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const highlightRef = useRef<string | null>(null);

  const ghostX = useRef(new Animated.Value(0)).current;
  const ghostY = useRef(new Animated.Value(0)).current;

  const targets = useRef(new Map<string, TargetEntry>());
  const rects = useRef<Rect[]>([]);
  const arm = useRef<ArmState | null>(null);
  const drag = useRef<DragPayload | null>(null);
  const point = useRef({ x: 0, y: 0 });
  const liftedAt = useRef(0);
  const scrollTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  /** True from the lift until the drop/cancel — the screen re-measures on scroll while it is. */
  const draggingRef = useRef(false);

  const setHighlightIf = useCallback((key: string | null) => {
    if (highlightRef.current === key) return;
    highlightRef.current = key;
    setHighlight(key);
  }, []);

  const stopScroll = useCallback(() => {
    if (scrollTimer.current) clearInterval(scrollTimer.current);
    scrollTimer.current = null;
  }, []);

  /** Drop everything: the arm timer, the ghost, the highlight, the auto-scroll. */
  const reset = useCallback(() => {
    if (arm.current) clearTimeout(arm.current.timer);
    arm.current = null;
    drag.current = null;
    draggingRef.current = false;
    stopScroll();
    setGhost(null);
    setHighlightIf(null);
  }, [setHighlightIf, stopScroll]);

  /** A press that stayed a press (a tap, a folder toggle, a row open): the arm must die. */
  const cancel = useCallback(() => {
    if (drag.current) return; // a drag in flight is not cancelled by a press
    if (arm.current) clearTimeout(arm.current.timer);
    arm.current = null;
    if (ghost) setGhost(null);
  }, [ghost]);

  /** The lift happened but the finger never moved: a later tap must not select the lifted row. */
  const justLifted = useCallback(() => Date.now() - liftedAt.current < 1200, []);

  const measureAll = useCallback(() => {
    rects.current = [];
    const entries = [...targets.current.entries()];
    if (!entries.length) return;
    const out: Rect[] = [];
    let pending = entries.length;
    const finish = () => {
      rects.current = out;
    };
    for (const [key, entry] of entries) {
      try {
        entry.view.measureInWindow((x: number, y: number, w: number, h: number) => {
          if (Number.isFinite(x) && Number.isFinite(y) && w > 0 && h > 0) {
            out.push({ key, payload: entry.payload, x, y, w, h });
          }
          pending -= 1;
          if (pending <= 0) finish();
        });
      } catch {
        pending -= 1;
        if (pending <= 0) finish();
      }
    }
    // A view that never answers (unmounted between the press and the measure) must not stall
    // the drag: browser-safety timeout fills the rects with whatever answered.
    setTimeout(finish, 220);
  }, []);

  const hitTest = useCallback((x: number, y: number): DropTarget[] => {
    return rects.current
      .filter((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h)
      .sort((a, b) => a.w * a.h - b.w * b.h)
      .map((r) => r.payload);
  }, []);

  const moveTo = useCallback(
    (x: number, y: number) => {
      const payload = drag.current;
      if (!payload) return;
      point.current = { x, y };
      ghostX.setValue(x - 20);
      ghostY.setValue(y - 44);
      const verdict = resolveDrop(payload, hitTest(x, y));
      setHighlightIf(verdict.highlight);
      const scroll = options.scroll?.current;
      const bounds = scroll ? scroll.bounds() : null;
      if (scroll && bounds) {
        if (y < bounds.top + EDGE_SCROLL_BAND) scroll.scrollBy(-22);
        else if (y > bounds.bottom - EDGE_SCROLL_BAND) scroll.scrollBy(22);
      }
    },
    [ghostX, ghostY, hitTest, options.scroll, setHighlightIf],
  );

  const finishDrag = useCallback(() => {
    const payload = drag.current;
    let action: DropAction | null = null;
    if (payload) {
      const verdict = resolveDrop(payload, hitTest(point.current.x, point.current.y));
      action = verdict.action;
    }
    reset();
    if (action) dropRef.current(action);
  }, [hitTest, reset]);

  // The auto-scroll keeps ticking while the finger rests in the edge band (the move events stop
  // when the finger is still). One interval, owned by the drag's lifetime.
  useEffect(() => {
    if (!ghost) return undefined;
    scrollTimer.current = setInterval(() => {
      if (!drag.current) return;
      const scroll = options.scroll?.current;
      const bounds = scroll ? scroll.bounds() : null;
      if (!scroll || !bounds) return;
      const { y } = point.current;
      if (y < bounds.top + EDGE_SCROLL_BAND) scroll.scrollBy(-22);
      else if (y > bounds.bottom - EDGE_SCROLL_BAND) scroll.scrollBy(22);
    }, 60);
    return () => stopScroll();
  }, [ghost, options.scroll, stopScroll]);

  /** Spread onto a View that wraps the draggable content (never the Pressable itself — a
   *  Pressable's own responder props must stay its own). */
  const dragProps = useCallback(
    (payload: DragPayload) => {
      const pan = PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onStartShouldSetPanResponderCapture: (evt) => {
          const { pageX, pageY } = evt.nativeEvent;
          if (drag.current) return false;
          if (arm.current) clearTimeout(arm.current.timer);
          const timer = setTimeout(() => {
            // The hold completed: arm and lift (the ghost appears under the finger right away).
            const current = arm.current;
            if (!current || current.payload.key !== payload.key) return;
            liftedAt.current = Date.now();
            drag.current = payload;
            draggingRef.current = true;
            point.current = { x: pageX, y: pageY };
            ghostX.setValue(pageX - 20);
            ghostY.setValue(pageY - 44);
            setGhost(payload);
            measureAll();
          }, LONG_PRESS_MS);
          arm.current = { key: payload.key, payload, timer };
          return false;
        },
        onMoveShouldSetPanResponder: (_evt, gesture) => {
          if (!drag.current || drag.current.key !== payload.key) return false;
          return Math.abs(gesture.dx) + Math.abs(gesture.dy) > DRAG_SLOP_PX;
        },
        onMoveShouldSetPanResponderCapture: (_evt, gesture) => {
          if (!drag.current || drag.current.key !== payload.key) return false;
          return Math.abs(gesture.dx) + Math.abs(gesture.dy) > DRAG_SLOP_PX;
        },
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          // The gesture is ours now: measure fresh (the list may have scrolled since the arm).
          measureAll();
        },
        onPanResponderMove: (evt, gesture) => {
          const x = Number.isFinite(gesture.moveX) && gesture.moveX ? gesture.moveX : evt.nativeEvent.pageX;
          const y = Number.isFinite(gesture.moveY) && gesture.moveY ? gesture.moveY : evt.nativeEvent.pageY;
          moveTo(x, y);
        },
        onPanResponderRelease: () => finishDrag(),
        onPanResponderTerminate: () => finishDrag(),
      });
      return pan.panHandlers;
    },
    [finishDrag, ghostX, ghostY, measureAll, moveTo, setHighlightIf],
  );

  /** A ref callback registering one drop target view (`registerTarget(key, payload)`). */
  const registerTarget = useCallback((key: string, payload: DropTarget) => {
    return (view: any) => {
      if (view) targets.current.set(key, { view, payload });
      else targets.current.delete(key);
    };
  }, []);

  return {
    ghost,
    ghostX,
    ghostY,
    highlight,
    dragProps,
    registerTarget,
    cancel,
    reset,
    justLifted,
    draggingRef,
    remeasure: measureAll,
  };
}

/** The ids of one profile in drawn order — what a session re-order writes as `session-order-v1`. */
export function orderWithMove(ids: readonly string[], moved: string, onto: string): string[] {
  return moveOnto(ids, moved, onto);
}
