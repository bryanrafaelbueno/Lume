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
  locale: "pt-BR" | "en-US" | "es-ES";
  theme: "light" | "dark" | "system";
  timezone: string;
  isOrgOwner: boolean;
  mfaEnabled: boolean;
}

export function AuthPage(props: {
  onAuthenticated: (user: CurrentUser, csrfToken: string) => void;
  inviteToken?: string;
}) {
  const { t } = useLocale();
  const { notify } = useToast();
  const [mode, setMode] = useState<"login" | "register" | "forgot" | "reset">("login");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [mfaRequired, setMfaRequired] = useState(false);
  const [resetToken, setResetToken] = useState("");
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
        const result = await api.tokenRequest<{ sandboxResetToken?: string }>("/api/auth/password/forgot", { email });
        notify("Se o e-mail existir, enviaremos instruções de redefinição.");
        if (result.sandboxResetToken) {
          setResetToken(result.sandboxResetToken);
          setMode("reset");
        }
      } else if (mode === "reset") {
        await api.tokenRequest("/api/auth/password/reset", { token: resetToken, newPassword });
        notify("Senha redefinida com sucesso. Faça login.");
        setMode("login");
      }
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === "mfa_required") {
        setMfaRequired(true);
        setError("Digite o código de 6 dígitos do seu app autenticador.");
      } else {
        setError(caught instanceof Error ? caught.message : "Erro ao autenticar");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-hero" aria-label="Sobre o Lume Workspace">
        <div className="brand" style={{ color: "#fff" }}>
          <span className="brand-mark" style={{ background: "transparent" }}>
            <LumeLogo size={30} title="Lume" />
          </span>
          <span style={{ fontSize: "1.2rem" }}>Lume Workspace</span>
        </div>
        <h1>Seu workspace colaborativo, livre e open source.</h1>
        <p>
          Páginas, databases, views, fórmulas, colaboração em tempo real, IA com provedor plugável e API completa — sem
          assinaturas, sem billing, sem paywall.
        </p>
        <div className="auth-features">
          <div className="auth-feature">
            <Icon name="file-text" size={15} /> Editor de blocos completo
          </div>
          <div className="auth-feature">
            <Icon name="database" size={15} /> Databases e 10 tipos de view
          </div>
          <div className="auth-feature">
            <Icon name="users" size={15} /> Colaboração e comentários
          </div>
          <div className="auth-feature">
            <Icon name="bot" size={15} /> IA gratuita e ilimitada
          </div>
          <div className="auth-feature">
            <Icon name="plug" size={15} /> API, MCP, webhooks e CLI
          </div>
          <div className="auth-feature">
            <Icon name="lock" size={15} /> RLS e isolamento multi-tenant
          </div>
        </div>
        <p className="small" style={{ color: "rgba(255,255,255,.75)" }}>
          Licença MIT · Edição open source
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
                  ? "Recuperar senha"
                  : "Redefinir senha"}
          </h2>
          <p className="muted" style={{ marginBottom: 16, fontSize: "var(--text-sm)" }}>
            {mode === "register"
              ? "Crie uma conta gratuita. Todos os recursos são liberados."
              : mode === "login"
                ? "Entre para acessar seus workspaces."
                : mode === "forgot"
                  ? "Informe seu e-mail para gerar um token de redefinição."
                  : "Escolha uma nova senha forte (mínimo 10 caracteres, letras e números)."}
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
                <span className="small">Mínimo de 10 caracteres, combinando letras e números.</span>
              ) : null}
            </div>
          )}
          {mode === "login" && mfaRequired && (
            <div className="field">
              <label className="label" htmlFor="auth-mfa">
                Código MFA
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
                  Token de redefinição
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
                  Nova senha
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
                  ? "Enviar instruções"
                  : "Redefinir senha"}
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
              Você está aceitando um convite. Entre ou crie uma conta com o e-mail convidado.
            </p>
          ) : null}
        </form>
      </section>
    </main>
  );
}
