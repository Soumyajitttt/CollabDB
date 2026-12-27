"use client";

import { useEffect, useRef, useState } from "react";

let show: ((message: string) => void) | null = null;

/** A short confirmation. Call it only after the server has agreed. */
export const toast = (message: string) => show?.(message);

export function Toaster() {
  const ref = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState<{ text: string; id: number } | null>(null);

  useEffect(() => {
    show = (text) => setCurrent((c) => ({ text, id: (c?.id ?? 0) + 1 }));
    return () => { show = null; };
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!current || !el?.showPopover) return;
    // Re-opening puts it above a modal dialog that was opened in the meantime.
    if (el.matches(":popover-open")) el.hidePopover();
    el.showPopover();
    const t = setTimeout(() => el.hidePopover(), 3500);
    return () => clearTimeout(t);
  }, [current]);

  return <div ref={ref} popover="manual" className="toast" role="status">{current?.text}</div>;
}
