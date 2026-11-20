"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode, type SVGProps } from "react";
import { GridIcon } from "@/components/icons";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import type { SessionUser } from "@/features/auth/types";
import { browserBasePath } from "@/lib/app-paths";
import { LogoutButton } from "./logout-button";
import styles from "./app-shell.module.css";

function AlertIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
      <path d="M10 21h4" />
    </svg>
  );
}

function NotificationIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d="M22 12h-4l-3 7-4-14-3 7H2" />
    </svg>
  );
}

function SecurityIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d="M12 3 5 6v5c0 4.6 2.8 8.2 7 10 4.2-1.8 7-5.4 7-10V6l-7-3Z" />
      <path d="m9.5 12.2 1.7 1.8 3.6-4" />
    </svg>
  );
}

function AccountsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <circle cx="9" cy="8" r="3" />
      <path d="M3.5 19c.4-3.4 2.2-5 5.5-5s5.1 1.6 5.5 5M16 7h5M18.5 4.5v5" />
    </svg>
  );
}

function DataIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <ellipse cx="12" cy="5" rx="7" ry="3" />
      <path d="M5 5v7c0 1.7 3.1 3 7 3s7-1.3 7-3V5M5 12v7c0 1.7 3.1 3 7 3s7-1.3 7-3v-7" />
    </svg>
  );
}

function appPathname(pathname: string): string {
  const basePath = browserBasePath();
  if (basePath && pathname.startsWith(`${basePath}/`)) return pathname.slice(basePath.length);
  return pathname;
}

function hierarchicalBackLink(pathname: string): { href: string; label: string } | null {
  const normalized = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname;
  const segments = normalized.split("/").filter(Boolean);

  if (segments[0] === "price-alerts") {
    if (segments.length === 3 && segments[2] === "edit") return { href: `/price-alerts/${segments[1]}`, label: "返回提醒详情" };
    if (segments.length === 2) return { href: "/price-alerts", label: "返回股价提醒" };
  }
  if (segments[0] !== "grids") return null;
  if (segments.length === 3 && (segments[2] === "edit" || segments[2] === "valuation")) {
    return { href: `/grids/${segments[1]}`, label: "返回产品详情" };
  }
  if (segments.length === 2) {
    return { href: "/grids", label: "返回网格产品" };
  }
  return null;
}

function breadcrumbTitle(pathname: string): string {
  const normalized = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname;
  const segments = normalized.split("/").filter(Boolean);
  if (segments[0] === "grids") {
    if (segments[1] === "new") return "新建网格策略";
    if (segments[1] === "import") return "导入网格数据";
    if (segments[2] === "valuation") return "估值观察";
    if (segments[2] === "edit") return "编辑网格策略";
    if (segments.length === 2) return "网格明细";
    return "网格策略";
  }
  if (segments[0] === "price-alerts") {
    if (segments[1] === "new") return "创建股价提醒";
    if (segments[2] === "edit") return "编辑股价提醒";
    if (segments.length === 2) return "提醒详情";
    return "股价提醒";
  }
  if (normalized === "/settings/notifications") return "通知设置";
  if (normalized === "/settings/security") return "安全设置";
  if (normalized === "/admin") return "账号管理";
  if (normalized === "/admin/data") return "数据管理";
  return "工作台";
}

export function AppShell({ user, children }: { user: SessionUser; children: ReactNode }) {
  const pathname = appPathname(usePathname());
  const gridsCurrent = pathname === "/grids" || pathname.startsWith("/grids/");
  const alertsCurrent = pathname === "/price-alerts" || pathname.startsWith("/price-alerts/");
  const backLink = hierarchicalBackLink(pathname);
  const currentTitle = breadcrumbTitle(pathname);
  const navigationRef = useRef<HTMLElement>(null);

  useEffect(() => {
    navigationRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView?.({
      block: "nearest",
      inline: "nearest",
    });
  }, [pathname]);

  const avatarInitial = (user.username.trim().charAt(0) || "F").toUpperCase();

  return (
    <div className={styles.shell}>
      <header className={styles.topbar}>
        <div className={styles.topbarLeft}>
          {backLink ? (
            <Link className={styles.backAction} href={backLink.href}>
              <span aria-hidden="true">←</span>
              <span>{backLink.label}</span>
            </Link>
          ) : (
            <span className={styles.mobileBrand} aria-hidden="true">FG</span>
          )}
          <div className={styles.breadcrumb}>
            <span>工作台</span>
            <span aria-hidden="true">/</span>
            <strong>{currentTitle}</strong>
          </div>
        </div>

        <div className={styles.topbarRight}>
          <div className={styles.userPill}>
            <span className={styles.userAvatar} aria-hidden="true">{avatarInitial}</span>
            <span className={styles.username} title={user.username}>
              {user.username}
            </span>
            <span className={styles.role}>{user.role === "admin" ? "管理员" : "普通用户"}</span>
          </div>
          <ThemeToggle />
          <LogoutButton />
        </div>
      </header>

      <nav ref={navigationRef} aria-label="主导航" className={styles.sidebar}>
        <div className={styles.brand}>
          <div className={styles.brandMark} aria-hidden="true">
            <GridIcon />
          </div>
          <span className={styles.brandName}>FitGrid</span>
        </div>

        <div className={styles.navSection}>
          <div className={styles.navGroupLabel}>投研与策略</div>
          <Link href="/grids" aria-current={gridsCurrent ? "page" : undefined}>
            <GridIcon />
            <span>网格产品</span>
          </Link>
          <Link href="/price-alerts" aria-current={alertsCurrent ? "page" : undefined}>
            <AlertIcon />
            <span>股价提醒</span>
          </Link>

          {user.role === "admin" ? (
            <>
              <div className={styles.navGroupLabel}>管理</div>
              <Link href="/admin" aria-current={pathname === "/admin" ? "page" : undefined}>
                <AccountsIcon />
                <span>账号管理</span>
              </Link>
              <Link href="/admin/data" aria-current={pathname === "/admin/data" ? "page" : undefined}>
                <DataIcon />
                <span>数据管理</span>
              </Link>
            </>
          ) : null}

          <div className={styles.navGroupLabel}>系统</div>
          <Link href="/settings/notifications" aria-current={pathname === "/settings/notifications" ? "page" : undefined}>
            <NotificationIcon />
            <span>通知设置</span>
          </Link>
          <Link href="/settings/security" aria-current={pathname === "/settings/security" ? "page" : undefined}>
            <SecurityIcon />
            <span>安全设置</span>
          </Link>
        </div>
      </nav>

      <main className={styles.content}>{children}</main>
    </div>
  );
}
