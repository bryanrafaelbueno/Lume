import { type FormEvent, useState } from "react";
import { ApiError, api, setCsrfToken } from "../api";
import { useLocale } from "../i18n";
import { navigate } from "../navigation";
import { Icon, LumeLogo } from "./Icon";
import { Spinner, useToast } from "./ui";

export interface CurrentUser {
  id: string;
  email: string;
  name: string;
  avatarColor: string;
  avatarIcon?: string | null;
  locale: "pt-BR" | "en-US" | "es-ES";
  theme: "light" | "dark" | "system";
  timezone: string;
  isOrgOwner: boolean;
  mfaEnabled: boolean;
  weekStartsOn?: 0 | 1;
  startupPage?: "last" | "home";
  enterForNewLine?: boolean;
  dateFormat?: "relative" | "mdy" | "dmy" | "ymd";
  autoTimezone?: boolean;
  numberFormat?: "default" | "comma" | "dot";
  profileDiscoverable?: boolean;
  aiFollowUp?: "automatic" | "steer" | "queue";
  showTextDirection?: boolean;
  aiAssistantName?: string;
  aiAssistantIcon?: string;
  aiAssistantInstructions?: string;
  aiAssistantInstructionsPageId?: string | null;
  aiAssistantInstructionsPageTitle?: string | null;
  notificationPreferences?: {
    comments: boolean;
    sharing: boolean;
    reminders: boolean;
    invitations: boolean;
    email?: boolean;
    pageUpdatesEmail?: boolean;
    workspaceDigestEmail?: boolean;
    productUpdateEmails?: boolean;
    digestFrequency?: "daily" | "weekly";
  };
}

export function AuthPage(props: {
  onAuthenticated: (user: CurrentUser, csrfToken: string) => void;
  inviteToken?: string;
  joinToken?: string;
}) {
  const { t } = useLocale();
  const { notify } = useToast();
  const initialResetToken =
    typeof window !== "undefined" ? (new URLSearchParams(window.location.search).get("resetToken") ?? "") : "";
  const [mode, setMode] = useState<"login" | "register" | "forgot" | "reset">(initialResetToken ? "reset" : "login");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [mfaRequired, setMfaRequired] = useState(false);
  const [resetToken, setResetToken] = useState(initialResetToken);
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === "login") {
        const result = await api.tokenRequest<{ user: CurrentUser; csrfToken: string }>("/api/auth/login", {
          email,
          password,
          ...(mfaRequired && mfaCode ? { mfaCode } : {}),
        });
        setCsrfToken(result.csrfToken);
        props.onAuthenticated(result.user, result.csrfToken);
      } else if (mode === "register") {
        const result = await api.tokenRequest<{ user: CurrentUser; csrfToken: string }>("/api/auth/register", {
          email,
          name,
          password,
        });
        setCsrfToken(result.csrfToken);
        if (props.inviteToken) {
          await api.post(`/api/invitations/${encodeURIComponent(props.inviteToken)}/accept`, {}, {});
          navigate("/app");
        }
        props.onAuthenticated(result.user, result.csrfToken);
      } else if (mode === "forgot") {
        await api.tokenRequest("/api/auth/password/forgot", { email });
        notify("If the email exists, reset instructions are on their way.");
        setMode("reset");
      } else if (mode === "reset") {
        await api.tokenRequest("/api/auth/password/reset", { token: resetToken, newPassword });
        notify("Password reset successfully. Please sign in.");
        setMode("login");
        setResetToken("");
      }
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === "mfa_required") {
        setMfaRequired(true);
        setError("Enter the 6-digit code from your authenticator app.");
      } else {
        setError(caught instanceof Error ? caught.message : "Failed to authenticate");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-hero" aria-label="About Lume Workspace">
        <div className="brand" style={{ color: "#fff" }}>
          <span className="brand-mark" style={{ background: "transparent" }}>
            <LumeLogo size={30} title="Lume" />
          </span>
          <span style={{ fontSize: "1.2rem" }}>Lume Workspace</span>
        </div>
        <h1>Your collaborative workspace.</h1>
        <p>Pages, databases, projects and real-time collaboration, all in one place.</p>
        <div className="auth-features">
          <div className="auth-feature">
            <Icon name="file-text" size={15} /> Pages and documents
          </div>
          <div className="auth-feature">
            <Icon name="database" size={15} /> Databases and flexible views
          </div>
          <div className="auth-feature">
            <Icon name="users" size={15} /> Collaboration and comments
          </div>
          <div className="auth-feature">
            <Icon name="bot" size={15} /> Lume AI assistant
          </div>
          <div className="auth-feature">
            <Icon name="plug" size={15} /> Templates and automations
          </div>
          <div className="auth-feature">
            <Icon name="lock" size={15} /> Private workspaces and permissions
          </div>
        </div>
        <p className="small" style={{ color: "rgba(255,255,255,.75)" }}>
          Open source under the MIT License
        </p>
      </section>
      <section className="auth-panel">
        <form className="auth-card" onSubmit={submit}>
          <h2>
            {mode === "login"
              ? t("auth.login")
              : mode === "register"
                ? t("auth.register")
                : mode === "forgot"
                  ? "Recover password"
                  : "Reset password"}
          </h2>
          <p className="muted" style={{ marginBottom: 16, fontSize: "var(--text-sm)" }}>
            {mode === "register"
              ? "Create an account."
              : mode === "login"
                ? "Sign in to access your workspaces."
                : mode === "forgot"
                  ? "Enter your email and we'll send you reset instructions."
                  : "Choose a new strong password (at least 10 characters, letters and numbers)."}
          </p>
          {error ? (
            <div className="banner banner-error" role="alert">
              {error}
            </div>
          ) : null}
          {(mode === "login" || mode === "register" || mode === "forgot") && (
            <div className="field">
              <label className="label" htmlFor="auth-email">
                {t("auth.email")}
              </label>
              <input
                id="auth-email"
                className="input"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
          )}
          {mode === "register" && (
            <div className="field">
              <label className="label" htmlFor="auth-name">
                {t("auth.name")}
              </label>
              <input
                id="auth-name"
                className="input"
                autoComplete="name"
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
          )}
          {(mode === "login" || mode === "register") && (
            <div className="field">
              <label className="label" htmlFor="auth-password">
                {t("auth.password")}
              </label>
              <input
                id="auth-password"
                className="input"
                type="password"
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                required
                minLength={mode === "register" ? 10 : 1}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              {mode === "register" ? (
                <span className="small">At least 10 characters, combining letters and numbers.</span>
              ) : null}
            </div>
          )}
          {mode === "login" && mfaRequired && (
            <div className="field">
              <label className="label" htmlFor="auth-mfa">
                MFA code
              </label>
              <input
                id="auth-mfa"
                className="input"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                required
                value={mfaCode}
                onChange={(event) => setMfaCode(event.target.value.replace(/\D/g, ""))}
              />
            </div>
          )}
          {mode === "reset" && (
            <>
              <div className="field">
                <label className="label" htmlFor="auth-reset-token">
                  Reset code
                </label>
                <input
                  id="auth-reset-token"
                  className="input"
                  required
                  value={resetToken}
                  onChange={(event) => setResetToken(event.target.value)}
                />
              </div>
              <div className="field">
                <label className="label" htmlFor="auth-new-password">
                  New password
                </label>
                <input
                  id="auth-new-password"
                  className="input"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={10}
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                />
              </div>
            </>
          )}
          <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
            {submitting ? <Spinner /> : null}
            {mode === "login"
              ? t("auth.login")
              : mode === "register"
                ? t("auth.register")
                : mode === "forgot"
                  ? "Send instructions"
                  : "Reset password"}
          </button>
          <div className="auth-switch">
            {mode === "login" ? (
              <>
                <button type="button" onClick={() => setMode("forgot")}>
                  {t("auth.forgot")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("register");
                    setError(null);
                  }}
                >
                  {t("auth.noAccount")}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setError(null);
                }}
              >
                {t("auth.haveAccount")}
              </button>
            )}
          </div>
          {props.inviteToken ? (
            <p className="small" style={{ marginTop: 12 }}>
              You are accepting an invitation. Sign in or create an account with the invited email.
            </p>
          ) : props.joinToken ? (
            <p className="small" style={{ marginTop: 12 }}>
              You are joining a workspace through an invite link. Sign in or create an account to continue.
            </p>
          ) : null}
        </form>
      </section>
    </main>
  );
}
