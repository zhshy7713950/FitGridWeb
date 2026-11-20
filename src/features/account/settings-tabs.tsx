"use client";

import Link from "next/link";
import styles from "@/features/account/security.module.css";

export function SettingsTabs({
  active,
  title,
  badge,
}: {
  active: "notifications" | "security";
  title: string;
  badge?: React.ReactNode;
}) {
  return (
    <header className={styles.settingsHeader}>
      <div className={styles.settingsTitleRow}>
        <h1>{title}</h1>
        {badge}
      </div>
      <nav className={styles.settingsTabs} aria-label="设置分类">
        <Link
          href="/settings/notifications"
          aria-current={active === "notifications" ? "page" : undefined}
        >
          通知设置
        </Link>
        <Link
          href="/settings/security"
          aria-current={active === "security" ? "page" : undefined}
        >
          安全设置
        </Link>
      </nav>
    </header>
  );
}
