"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { ClientApiError, type FieldErrors } from "@/lib/api-client";
import { browserUnauthorizedRedirect } from "@/lib/app-paths";
import { changePassword as changePasswordRequest } from "./account-api";
import { SettingsTabs } from "./settings-tabs";
import styles from "./security.module.css";

type PasswordChange = (
  currentPassword: string,
  newPassword: string,
  signal?: AbortSignal,
) => Promise<void>;

function requestIdSuffix(requestId?: string): string {
  return requestId ? ` 请求 ID：${requestId}` : "";
}

export function SecurityPage({
  changePassword = changePasswordRequest,
}: {
  changePassword?: PasswordChange;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState("");
  const [pending, setPending] = useState(false);
  const [succeeded, setSucceeded] = useState(false);
  const [retryAfter, setRetryAfter] = useState(0);
  const submissionLock = useRef(false);
  const mounted = useRef(false);
  const requestGeneration = useRef(0);
  const activeController = useRef<AbortController | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      requestGeneration.current += 1;
      activeController.current?.abort();
      activeController.current = null;
    };
  }, []);

  useEffect(() => {
    if (retryAfter <= 0) return;
    const timer = window.setTimeout(() => {
      setRetryAfter((value) => Math.max(0, value - 1));
    }, 1_000);
    return () => window.clearTimeout(timer);
  }, [retryAfter]);

  function validate(): FieldErrors {
    const errors: FieldErrors = {};
    if (currentPassword.length === 0) {
      errors.currentPassword = ["请输入当前密码"];
    }
    if (newPassword.length < 12 || newPassword.length > 128) {
      errors.newPassword = ["新密码长度必须为 12–128 个字符"];
    }
    if (confirmation !== newPassword) {
      errors.confirmation = ["两次输入的新密码不一致"];
    }
    return errors;
  }

  function clearFieldError(field: string): void {
    setFieldErrors((errors) => {
      if (!errors[field]) return errors;
      const next = { ...errors };
      delete next[field];
      return next;
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submissionLock.current || retryAfter > 0 || succeeded) return;

    const errors = validate();
    setFieldErrors(errors);
    setFormError("");
    if (Object.keys(errors).length > 0) return;

    submissionLock.current = true;
    setPending(true);
    const controller = new AbortController();
    const generation = ++requestGeneration.current;
    activeController.current = controller;
    const isCurrent = () =>
      mounted.current &&
      requestGeneration.current === generation &&
      activeController.current === controller &&
      !controller.signal.aborted;

    try {
      await changePassword(currentPassword, newPassword, controller.signal);
    } catch (caught) {
      if (!isCurrent()) return;
      setCurrentPassword("");

      if (caught instanceof ClientApiError) {
        const serverErrors = { ...(caught.fieldErrors ?? {}) };
        if (caught.code === "CURRENT_PASSWORD_INVALID") {
          serverErrors.currentPassword = [caught.message];
        }
        setFieldErrors(serverErrors);
        setRetryAfter(caught.status === 429 ? caught.retryAfterSeconds ?? 1 : 0);
        setFormError(`${caught.message}${requestIdSuffix(caught.requestId)}`);
        if (caught.status === 401 && caught.code !== "CURRENT_PASSWORD_INVALID") {
          browserUnauthorizedRedirect();
        }
      } else {
        setFieldErrors({});
        setRetryAfter(0);
        setFormError("网络连接失败，请重试");
      }

      activeController.current = null;
      submissionLock.current = false;
      setPending(false);
      return;
    }

    if (!isCurrent()) return;
    activeController.current = null;
    setCurrentPassword("");
    setNewPassword("");
    setConfirmation("");
    setSucceeded(true);
  }

  const pwdPct = Math.min(100, Math.round((newPassword.length / 20) * 100));
  const pwdTone =
    newPassword.length >= 12
      ? "var(--emerald)"
      : newPassword.length >= 6
        ? "var(--amber)"
        : "var(--rose)";

  return (
    <div className={styles.page}>
      <SettingsTabs
        active="security"
        title="修改密码"
        badge={
          <div className={styles.securityState} aria-label="会话保护状态">
            <span className={styles.signal} aria-hidden="true" />
            <span>会话保护已启用</span>
          </div>
        }
      />

      <section className={styles.settingsCard} aria-labelledby="password-operation-title">
        <header className={styles.cardHead}>
          <h2 id="password-operation-title">登录密码与会话安全</h2>
          <span className={styles.tag}>12–128 位</span>
        </header>

        <div className={styles.policyStrip}>
          <div>
            <span>当前设备会话</span>
            <strong>改密后保持登录</strong>
          </div>
          <div>
            <span>其他设备会话</span>
            <strong className={styles.policyAmber}>改密后全部撤销</strong>
          </div>
        </div>

        {succeeded ? (
          <section className={styles.success} role="status" aria-live="polite">
            <span className={styles.successIcon} aria-hidden="true">
              ✓
            </span>
            <div>
              <h3>密码更新完成</h3>
              <p>密码已更新，其他设备的会话已撤销</p>
            </div>
          </section>
        ) : (
          <form className={styles.form} onSubmit={submit} noValidate>
            <SecurityField
              id="security-current-password"
              label="当前密码"
              error={fieldErrors.currentPassword?.[0]}
            >
              <input
                id="security-current-password"
                name="currentPassword"
                type="password"
                autoComplete="current-password"
                maxLength={128}
                value={currentPassword}
                aria-invalid={!!fieldErrors.currentPassword}
                aria-describedby={
                  fieldErrors.currentPassword ? "security-current-password-error" : undefined
                }
                onChange={(event) => {
                  setCurrentPassword(event.target.value);
                  clearFieldError("currentPassword");
                }}
              />
            </SecurityField>

            <SecurityField
              id="security-new-password"
              label="新密码"
              hint="12–128 个字符"
              error={fieldErrors.newPassword?.[0]}
              meter={
                <div className={styles.pwdMeter} aria-hidden="true">
                  <div
                    className={styles.pwdMeterFill}
                    style={{ width: `${pwdPct}%`, background: pwdTone }}
                  />
                </div>
              }
            >
              <input
                id="security-new-password"
                name="newPassword"
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                value={newPassword}
                aria-invalid={!!fieldErrors.newPassword}
                aria-describedby={
                  fieldErrors.newPassword
                    ? "security-new-password-error"
                    : "security-new-password-hint"
                }
                onChange={(event) => {
                  setNewPassword(event.target.value);
                  clearFieldError("newPassword");
                }}
              />
            </SecurityField>

            <SecurityField
              id="security-confirmation"
              label="确认新密码"
              error={fieldErrors.confirmation?.[0]}
            >
              <input
                id="security-confirmation"
                name="passwordConfirmation"
                type="password"
                autoComplete="new-password"
                maxLength={128}
                value={confirmation}
                aria-invalid={!!fieldErrors.confirmation}
                aria-describedby={
                  fieldErrors.confirmation ? "security-confirmation-error" : undefined
                }
                onChange={(event) => {
                  setConfirmation(event.target.value);
                  clearFieldError("confirmation");
                }}
              />
            </SecurityField>

            {formError ? (
              <p className={styles.publicError} role="alert">
                {formError}
                {retryAfter > 0 ? ` ${retryAfter} 秒后可重试。` : ""}
              </p>
            ) : null}

            <button className={styles.submit} disabled={pending || retryAfter > 0}>
              {pending ? "正在更新…" : retryAfter > 0 ? `${retryAfter} 秒后重试` : "修改密码"}
            </button>
          </form>
        )}
      </section>
    </div>
  );
}

function SecurityField({
  id,
  label,
  hint,
  error,
  meter,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  meter?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={styles.field}>
      <label className={styles.fieldLabel} htmlFor={id}>
        {label}
      </label>
      {children}
      {meter}
      {error ? (
        <span className={styles.fieldError} id={`${id}-error`}>
          {error}
        </span>
      ) : hint ? (
        <span className={styles.hint} id={`${id}-hint`}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}
