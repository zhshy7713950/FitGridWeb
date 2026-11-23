import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { BrandMark } from "@/components/icons";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { LoginBrand } from "@/features/auth/login-brand";
import { LoginForm } from "@/features/auth/login-form";
import styles from "@/features/auth/login.module.css";
import { safeReturnPath } from "@/lib/app-paths";
import { isUiDemoMode } from "@/lib/ui-demo";
import { getOptionalSession } from "@/server/auth/session";

export default async function LoginPage({ searchParams }: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const user = isUiDemoMode() ? null : await getOptionalSession(await headers());
  if (user) redirect("/grids");

  const raw = (await searchParams).returnTo;
  const returnTo = safeReturnPath(Array.isArray(raw) ? raw[0] : raw);

  return (
    <main className={styles.page}>
      <div className={styles.floatingBar}>
        <ThemeToggle floating />
      </div>
      <LoginBrand />
      <section className={styles.console} aria-labelledby="login-title">
        <div className={styles.consoleBox}>
          <div className={styles.mobileBrand}>
            <BrandMark size={36} />
            <div>
              <div className={styles.mobileBrandTitle}>FitGrid</div>
              <div className={styles.mobileBrandSubtitle}>精密网格交易与 ETF 估值工作台</div>
            </div>
          </div>
          <div>
            <h2 id="login-title">登录策略空间</h2>
            <p className={styles.panelIntro}>私有邀请制访问，请使用受邀账户进入工作台。</p>
          </div>
          <LoginForm returnTo={returnTo} />
          <p className={styles.securityNote}>
            连续输错密码将触发速率退避保护；支持 12–128 位高强度口令与便携加密备份恢复。
          </p>
        </div>
      </section>
    </main>
  );
}
