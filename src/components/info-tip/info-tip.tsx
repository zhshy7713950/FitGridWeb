"use client";

import { useEffect, useId, useRef, useState } from "react";
import styles from "./info-tip.module.css";

interface PopoverCoords {
  left: number;
  top: number;
  maxWidth: number;
  below: boolean;
}

export function InfoTip({
  text,
  label = "查看说明",
}: {
  text: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const tooltipId = useId();

  const updateCoords = () => {
    const trigger = triggerRef.current;
    if (!trigger || typeof window === "undefined") return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth || 390;
    const maxWidth = Math.min(260, Math.max(160, vw - 24));
    const centeredLeft = rect.left + rect.width / 2 - maxWidth / 2;
    const left = Math.max(12, Math.min(vw - maxWidth - 12, centeredLeft));
    const below = rect.top < 90;
    const top = below ? rect.bottom + 8 : rect.top - 8;
    setCoords({ left, top, maxWidth, below });
  };

  useEffect(() => {
    if (!open) return;
    updateCoords();

    function onDocPointerDown(event: PointerEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    function onViewportChange() {
      setOpen(false);
    }

    document.addEventListener("pointerdown", onDocPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onViewportChange);
    return () => {
      document.removeEventListener("pointerdown", onDocPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onViewportChange);
    };
  }, [open]);

  return (
    <span
      ref={wrapRef}
      className={styles.wrap}
      onMouseEnter={() => {
        updateCoords();
        setOpen(true);
      }}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        ref={triggerRef}
        type="button"
        className={styles.trigger}
        aria-label={label}
        aria-expanded={open}
        aria-describedby={tooltipId}
        title={text}
        onFocus={() => {
          updateCoords();
          setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onClick={(e) => {
          e.stopPropagation();
          if (!open) updateCoords();
          setOpen((prev) => !prev);
        }}
      >
        i
      </button>
      <span
        id={tooltipId}
        role="tooltip"
        hidden={!open}
        className={`${styles.popover} ${coords?.below ? styles.popoverBelow : ""}`}
        style={
          open && coords
            ? {
                left: `${coords.left}px`,
                top: `${coords.top}px`,
                maxWidth: `${coords.maxWidth}px`,
              }
            : undefined
        }
      >
        {text}
      </span>
    </span>
  );
}
