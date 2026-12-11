"use client";

import Lenis from "lenis";
import { useEffect } from "react";

/** Site-wide smooth scrolling (Lenis). Nested scrollers (lists inside cards) keep their own scroll. Off for "reduce motion". */
export function SmoothScroll() {
  useEffect(() => {
    const lenis = new Lenis({ lerp: 0.14, wheelMultiplier: 1.25, touchMultiplier: 1.4, smoothWheel: true, autoRaf: true, allowNestedScroll: true, anchors: true, respectReducedMotion: true });
    (window as unknown as { __lenis?: Lenis }).__lenis = lenis;
    return () => {
      lenis.destroy();
      delete (window as unknown as { __lenis?: Lenis }).__lenis;
    };
  }, []);
  return null;
}
