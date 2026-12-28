"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import gsap from "gsap";

/**
 * When `step` changes, the new card grows or shrinks from the old card's height and its content rises in.
 * Put the returned ref on the element that wraps the cards (all but one of them hidden or unmounted).
 */
export function useCardSwap(step: string) {
  const stage = useRef<HTMLDivElement>(null);
  const height = useRef(0);
  const shown = useRef(step);

  // Runs after layout, so during a step change this still holds the old height.
  useEffect(() => {
    const el = stage.current!;
    const watch = new ResizeObserver(() => { height.current = el.offsetHeight; });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    const card = [...stage.current!.children].find((c) => (c as HTMLElement).offsetHeight > 0) as HTMLElement | undefined;
    if (!card || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    gsap.killTweensOf(card);
    gsap.set(card, { clearProps: "height,overflow" });
    gsap.fromTo(card, { height: height.current, overflow: "hidden" },
      { height: card.offsetHeight, duration: 0.45, ease: "power3.inOut", clearProps: "height,overflow" });
    // the name field has its own animation and must stay hidden while signing in
    gsap.fromTo([...card.children].filter((c) => !c.classList.contains("auth-name")), { opacity: 0, y: 10 },
      { opacity: 1, y: 0, duration: 0.35, delay: 0.12, stagger: 0.04, ease: "power2.out", clearProps: "opacity,transform" });
    gsap.fromTo(".auth-sub", { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: 0.4, ease: "power2.out" });
  }, [step]);

  return stage;
}
