"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { lockDocumentForModal } from "@/lib/modal-isolation";
import styles from "./drawer.module.css";

type DrawerProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  headerExtra?: ReactNode;
  closeLabel?: string;
  footer?: ReactNode;
  children: ReactNode;
  busy?: boolean;
};

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  headerExtra,
  closeLabel = "关闭",
  footer,
  children,
  busy = false,
}: DrawerProps) {
  const titleId = useId();
  const layerRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const previousFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const restoreDocument = layerRef.current
      ? lockDocumentForModal(layerRef.current)
      : () => undefined;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!busy) onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;

      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          "button:not(:disabled):not([aria-hidden='true']), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])",
        ),
      );
      if (!focusable.length) {
        event.preventDefault();
        dialogRef.current.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (
        document.activeElement === dialogRef.current ||
        !dialogRef.current.contains(document.activeElement)
      ) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      restoreDocument();
      if (previousFocused && previousFocused.isConnected) {
        previousFocused.focus();
      }
    };
  }, [open, busy]);

  if (!open) return null;

  return (
    <div ref={layerRef} className={styles.layer}>
      <button
        type="button"
        className={styles.backdrop}
        tabIndex={-1}
        aria-label={closeLabel}
        disabled={busy}
        onClick={() => {
          if (!busy) onClose();
        }}
      />
      <aside
        ref={dialogRef}
        className={styles.drawer}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className={styles.handle} aria-hidden="true" />
        <header className={styles.head}>
          <div className={styles.headTitle}>
            <div className={styles.titleRow}>
              <h2 id={titleId}>{title}</h2>
              {headerExtra}
            </div>
            {subtitle ? <p className={styles.subtitle}>{subtitle}</p> : null}
          </div>
          <button
            ref={closeRef}
            type="button"
            className={styles.closeBtn}
            disabled={busy}
            onClick={onClose}
          >
            {closeLabel}
          </button>
        </header>
        <div className={styles.body}>{children}</div>
        {footer ? <footer className={styles.foot}>{footer}</footer> : null}
      </aside>
    </div>
  );
}
