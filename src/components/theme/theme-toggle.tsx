"use client";

import { useSyncExternalStore } from "react";
import { getServerTheme, getTheme, setTheme, subscribeToTheme, themeOptions } from "./theme";
import styles from "./theme-toggle.module.css";

export function ThemeToggle({ floating = false }: { floating?: boolean }) {
  const theme = useSyncExternalStore(subscribeToTheme, getTheme, getServerTheme);

  return (
    <div
      className={`${styles.switch}${floating ? ` ${styles.floating}` : ""}`}
      role="group"
      aria-label="外观主题"
    >
      {themeOptions.map((option) => (
        <button
          key={option.value}
          type="button"
          className={styles.option}
          aria-pressed={theme === option.value}
          onClick={() => setTheme(option.value)}
        >
          <span className={styles.swatch} data-swatch={option.value} aria-hidden="true" />
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  );
}
