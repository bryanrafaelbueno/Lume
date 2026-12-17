import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { formatDate, useLocale } from "../i18n";
import type { PageSummary, UserSummary, Workspace } from "../types";
import type { CurrentUser } from "./Auth";
import { Icon, PageIcon } from "./Icon";
import { IconPicker } from "./IconPicker";
import { EmptyState, errorMessage, LoadingBlock, useToast } from "./ui";

const TABS = [
  ["profile", "Perfil e conta"],
  ["workspace", "Workspace"],
  ["members", "Membros e convites"],
  ["teamspaces", "Teamspaces"],
  ["groups", "Grupos"],
  ["integrations", "Integrações"],
  ["importexport", "Importar e exportar"],
  ["ai", "IA (opcional)"],
  ["about", "Sobre (open source)"],
] as const;

export function SettingsPage(props: {
  workspaceId: string;
  workspace: Workspace;
  user: CurrentUser;
  onUserUpdate: (user: CurrentUser) => void;
  onWorkspaceUpdate: (workspace: Workspace) => void;
  onChanged: () => void;
}) {
  const { t } = useLocale();
  const [tab, setTab] = useState<string>("profile");
  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>{t("settings.title")}</h1>
          <p className="page-subtitle">Conta, workspace, membros, integrações e dados.</p>
        </div>
      </div>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Seções de configurações">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" className={tab === id ? "active" : ""} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </nav>
        <div className="settings-content">
          {tab === "profile" ? <ProfileTab user={props.user} onUserUpdate={props.onUserUpdate} /> : null}
          {tab === "workspace" ? (
            <WorkspaceTab
              workspace={props.workspace}
              workspaceId={props.workspaceId}
              onWorkspaceUpdate={props.onWorkspaceUpdate}
            />
          ) : null}
          {tab === "members" ? <MembersTab workspaceId={props.workspaceId} /> : null}
          {tab === "teamspaces" ? <TeamspacesTab workspaceId={props.workspaceId} /> : null}
          {tab === "groups" ? <GroupsTab workspaceId={props.workspaceId} /> : null}
          {tab === "integrations" ? <IntegrationsTab workspaceId={props.workspaceId} /> : null}
          {tab === "importexport" ? (
            <ImportExportTab workspaceId={props.workspaceId} onChanged={props.onChanged} />
          ) : null}
          {tab === "ai" ? <AiSettingsTab workspaceId={props.workspaceId} /> : null}
          {tab === "about" ? <AboutTab workspaceId={props.workspaceId} /> : null}
        </div>
      </div>
    </div>
  );
}

function ProfileTab(props: { user: CurrentUser; onUserUpdate: (user: CurrentUser) => void }) {
  const { notify } = useToast();
  const [name, setName] = useState(props.user.name);
  const [timezone, setTimezone] = useState(props.user.timezone || "UTC");
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [sessions, setSessions] = useState<
    Array<{
      id: string;
      createdAt: string;
      ip: string | null;
      userAgent: string | null;
      current: boolean;
    }>
  >([]);
  const loadSessions = useCallback(async () => {
    try {
      setSessions((await api.get<{ sessions: typeof sessions }>("/api/auth/sessions")).sessions);
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Perfil</h2>
        <div className="field">
          <label className="label" htmlFor="profile-name">
            Nome
          </label>
          <input id="profile-name" className="input" value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="field">
          <label className="label" htmlFor="profile-tz">
            Fuso horário (IANA)
          </label>
          <input
            id="profile-tz"
            className="input"
            value={timezone}
            onChange={(event) => setTimezone(event.target.value)}
            placeholder="America/Sao_Paulo"
          />
        </div>
        <div className="field">
          <label className="label">E-mail</label>
          <div className="panel">{props.user.email}</div>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={async () => {
            try {
              const result = await api.patch<{ user: CurrentUser }>("/api/users/me", {
                name,
                timezone,
              });
              props.onUserUpdate(result.user);
              notify("Perfil atualizado.");
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Salvar perfil
        </button>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Autenticação em dois fatores (TOTP)</h2>
        <p className="small" style={{ marginBottom: 8 }}>
          Status: {props.user.mfaEnabled ? "ativado" : "desativado"}.
        </p>
        {!props.user.mfaEnabled ? (
          !mfaSetup ? (
            <button
              type="button"
              className="btn"
              onClick={async () => {
                try {
                  setMfaSetup(await api.post<{ secret: string; otpauthUrl: string }>("/api/auth/mfa/setup", {}));
                } catch (caught) {
                  notify(errorMessage(caught), "error");
                }
              }}
            >
              Configurar MFA
            </button>
          ) : (
            <div className="stack">
              <p className="small">
                Adicione ao seu app autenticador: <code className="code-block">{mfaSetup.otpauthUrl}</code>
              </p>
              <div className="row">
                <input
                  className="input"
                  style={{ maxWidth: 160 }}
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="Código 6 dígitos"
                  aria-label="Código MFA"
                  value={mfaCode}
                  onChange={(event) => setMfaCode(event.target.value.replace(/\D/g, ""))}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={async () => {
                    try {
                      await api.post("/api/auth/mfa/verify", { code: mfaCode });
                      props.onUserUpdate({ ...props.user, mfaEnabled: true });
                      setMfaSetup(null);
                      notify("MFA ativado.");
                    } catch (caught) {
                      notify(errorMessage(caught), "error");
                    }
                  }}
                >
                  Ativar MFA
                </button>
              </div>
            </div>
          )
        ) : (
          <div className="row">
            <input
              className="input"
              style={{ maxWidth: 160 }}
              inputMode="numeric"
              maxLength={6}
              placeholder="Código 6 dígitos"
              aria-label="Código MFA para desativar"
              value={mfaCode}
              onChange={(event) => setMfaCode(event.target.value.replace(/\D/g, ""))}
            />
            <button
              type="button"
              className="btn btn-danger"
              onClick={async () => {
                try {
                  await api.post("/api/auth/mfa/disable", { code: mfaCode });
                  props.onUserUpdate({ ...props.user, mfaEnabled: false });
                  notify("MFA desativado.");
                } catch (caught) {
                  notify(errorMessage(caught), "error");
                }
              }}
            >
              Desativar MFA
            </button>
          </div>
        )}
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Senha</h2>
        <div className="field">
          <label className="label" htmlFor="pwd-current">
            Senha atual
          </label>
          <input
            id="pwd-current"
            className="input"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="pwd-new">
            Nova senha
          </label>
          <input
            id="pwd-new"
            className="input"
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
          />
        </div>
        <button
          type="button"
          className="btn"
          disabled={!currentPassword || !newPassword}
          onClick={async () => {
            try {
              await api.post("/api/users/me/password", { currentPassword, newPassword });
              setCurrentPassword("");
              setNewPassword("");
              notify("Senha alterada; outras sessões foram revogadas.");
              await loadSessions();
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Alterar senha
        </button>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Sessões ativas</h2>
        <div className="stack">
          {sessions.map((session) => (
            <div key={session.id} className="item-row">
              <div style={{ flex: 1 }}>
                <strong>{session.current ? "Sessão atual" : "Sessão"}</strong>
                <div className="small">
                  {session.ip ?? "IP desconhecido"} · {formatDate(session.createdAt)}
                </div>
              </div>
              {!session.current ? (
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={async () => {
                    await api.delete(`/api/auth/sessions/${session.id}`);
                    await loadSessions();
                  }}
                >
                  Revogar
                </button>
              ) : null}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function WorkspaceTab(props: {
  workspace: Workspace;
  workspaceId: string;
  onWorkspaceUpdate: (workspace: Workspace) => void;
}) {
  const { notify } = useToast();
  const [name, setName] = useState(props.workspace.name);
  const [icon, setIcon] = useState(props.workspace.icon);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [settings, setSettings] = useState<Record<string, unknown>>(props.workspace.settings ?? {});
  const [importStatus, setImportStatus] = useState<string | null>(null);
  useEffect(() => {
    setSettings(props.workspace.settings ?? {});
  }, [props.workspace]);
  async function save() {
    try {
      const result = await api.patch<{ workspace: Workspace }>(`/api/workspaces/${props.workspaceId}`, {
        name,
        icon,
        settings,
      });
      props.onWorkspaceUpdate(result.workspace);
      notify("Workspace atualizado.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  const flags: Array<[string, string]> = [
    ["disableGuests", "Desabilitar guests"],
    ["disablePublicLinks", "Desabilitar links públicos, Sites e formulários"],
    ["limitTeamspaceCreationToOwners", "Somente owners criam teamspaces"],
    ["allowMembersInviteGuests", "Membros podem convidar guests"],
    ["allowPageAccessRequests", "Permitir solicitações de acesso"],
    ["aiEnabled", "Habilitar recursos de IA"],
    ["aiPiiRedaction", "Redigir PII antes de enviar à IA"],
    ["aiRequireConsent", "Exigir consentimento em gravações de reunião"],
    ["aiAgentIntersectionPolicy", "Agentes só respondem com interseção das permissões do usuário"],
  ];
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Geral</h2>
        <div className="field">
          <label className="label" htmlFor="ws-name">
            Nome
          </label>
          <input id="ws-name" className="input" value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="field">
          <span className="label">Ícone</span>
          <button
            type="button"
            className="icon-field-btn"
            aria-label="Alterar ícone do workspace"
            onClick={() => setIconPickerOpen(true)}
          >
            <span className="icon-field-glyph">
              <PageIcon icon={icon} size={20} emojiLabel="Ícone do workspace" />
            </span>
            <span className="icon-field-value">Escolher ícone</span>
            <Icon name="chevron-down" size={14} />
          </button>
          {iconPickerOpen ? (
            <IconPicker
              title="Escolher ícone do workspace"
              value={icon}
              onSelect={(value) => setIcon(value)}
              onClose={() => setIconPickerOpen(false)}
            />
          ) : null}
        </div>
        <div className="field">
          <label className="label">URL do workspace</label>
          <div className="panel">
            /app · slug público: <code>{props.workspace.slug}</code>
          </div>
        </div>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Políticas e segurança</h2>
        <div className="stack">
          {flags.map(([key, label]) => (
            <label key={key} className="checkbox-row">
              <input
                type="checkbox"
                checked={Boolean(settings[key])}
                onChange={(event) => setSettings({ ...settings, [key]: event.target.checked })}
              />{" "}
              {label}
            </label>
          ))}
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <button type="button" className="btn btn-primary" onClick={() => void save()}>
            Salvar configurações
          </button>
        </div>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Índice de busca</h2>
        <p className="small" style={{ marginBottom: 8 }}>
          Reconstrói o índice assíncrono de busca para páginas, registros e comentários.
        </p>
        <button
          type="button"
          className="btn"
          onClick={async () => {
            try {
              const result = await api.post<{
                result: { pages: number; records: number; comments: number };
              }>(`/api/workspaces/${props.workspaceId}/search/reindex`, {});
              setImportStatus(
                `Indexado: ${result.result.pages} páginas, ${result.result.records} registros, ${result.result.comments} comentários.`,
              );
              notify("Busca reindexada.");
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Reindexar busca
        </button>
        {importStatus ? (
          <p className="small" style={{ marginTop: 8 }}>
            {importStatus}
          </p>
        ) : null}
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Zona de risco</h2>
        <button
          type="button"
          className="btn btn-danger"
          onClick={async () => {
            if (!window.confirm("Excluir o workspace? Todos os dados ficarão inacessíveis.")) return;
            try {
              await api.delete(`/api/workspaces/${props.workspaceId}`);
              notify("Workspace excluído. Recarregando…");
              window.location.href = "/app";
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Excluir workspace
        </button>
      </section>
    </div>
  );
}

function MembersTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const { t } = useLocale();
  const [data, setData] = useState<{
    members: UserSummary[];
    invitations: Array<{
      id: string;
      email: string;
      role: string;
      expiresAt: string;
      pageId: string | null;
      level: string | null;
    }>;
  } | null>(null);
  const [pages, setPages] = useState<PageSummary[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [pageId, setPageId] = useState("");
  const [level, setLevel] = useState("view");
  const [inviteToken, setInviteToken] = useState<string | null>(null);
  const load = useCallback(async () => {
    const [members, pagesResult] = await Promise.all([
      api.get<NonNullable<typeof data>>(`/api/workspaces/${props.workspaceId}/members`),
      api.get<{ pages: PageSummary[] }>(`/api/workspaces/${props.workspaceId}/pages`),
    ]);
    setData(members);
    setPages(pagesResult.pages);
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, notify]);
  if (!data) return <LoadingBlock />;
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Convidar pessoa</h2>
        <div className="row">
          <input
            className="input"
            style={{ flex: 1, minWidth: 200 }}
            type="email"
            placeholder="email@exemplo.com"
            aria-label="E-mail do convidado"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <select
            className="select"
            style={{ width: "auto" }}
            aria-label="Papel"
            value={role}
            onChange={(event) => setRole(event.target.value)}
          >
            <option value="member">Membro</option>
            <option value="admin">Admin</option>
            <option value="restricted">Membro restrito</option>
            <option value="guest">Guest</option>
            <option value="owner">Owner</option>
          </select>
          {role === "guest" ? (
            <>
              <select
                className="select"
                style={{ maxWidth: 200 }}
                aria-label="Página do guest"
                value={pageId}
                onChange={(event) => setPageId(event.target.value)}
              >
                <option value="">Página…</option>
                {pages.map((page) => (
                  <option key={page.id} value={page.id}>
                    {page.title || "Sem título"}
                  </option>
                ))}
              </select>
              <select
                className="select"
                style={{ width: "auto" }}
                aria-label="Nível do guest"
                value={level}
                onChange={(event) => setLevel(event.target.value)}
              >
                <option value="view">Leitura</option>
                <option value="comment">Comentário</option>
                <option value="edit">Edição</option>
                <option value="full">Total</option>
              </select>
            </>
          ) : null}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!email.trim() || (role === "guest" && !pageId)}
            onClick={async () => {
              try {
                const result = await api.post<{ inviteToken: string }>(
                  `/api/workspaces/${props.workspaceId}/invitations`,
                  { email: email.trim(), role, ...(role === "guest" ? { pageId, level } : {}) },
                );
                setInviteToken(result.inviteToken);
                setEmail("");
                await load();
                notify("Convite criado.");
              } catch (caught) {
                notify(errorMessage(caught), "error");
              }
            }}
          >
            {t("common.invite")}
          </button>
        </div>
        {inviteToken ? (
          <p className="small" style={{ marginTop: 8 }}>
            Link do convite:{" "}
            <code>
              {window.location.origin}/invite/{inviteToken}
            </code>
          </p>
        ) : null}
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Membros ({data.members.length})</h2>
        <div className="stack">
          {data.members.map((member) => (
            <div key={member.userId} className="item-row">
              <div style={{ flex: 1 }}>
                <strong>{member.name}</strong>
                <div className="small">{member.email}</div>
              </div>
              <select
                className="select input-sm"
                style={{ width: "auto" }}
                aria-label={`Papel de ${member.name}`}
                value={member.role}
                onChange={async (event) => {
                  try {
                    await api.patch(`/api/workspaces/${props.workspaceId}/members/${member.userId}`, {
                      role: event.target.value,
                    });
                    await load();
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                <option value="owner">Owner</option>
                <option value="admin">Admin</option>
                <option value="member">Membro</option>
                <option value="restricted">Restrito</option>
                <option value="guest">Guest</option>
              </select>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={async () => {
                  if (!window.confirm(`Remover ${member.name}?`)) return;
                  try {
                    await api.delete(`/api/workspaces/${props.workspaceId}/members/${member.userId}`);
                    await load();
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                Remover
              </button>
            </div>
          ))}
        </div>
        {data.invitations.length > 0 ? (
          <>
            <h3 style={{ fontSize: "var(--text-md)", margin: "14px 0 6px" }}>Convites pendentes</h3>
            {data.invitations.map((invitation) => (
              <div key={invitation.id} className="small">
                {invitation.email} · {invitation.role} · expira {formatDate(invitation.expiresAt)}
              </div>
            ))}
          </>
        ) : null}
      </section>
    </div>
  );
}

function TeamspacesTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [teamspaces, setTeamspaces] = useState<
    Array<{
      id: string;
      name: string;
      description: string;
      privacy: string;
      isDefault: boolean;
      defaultLevel: string;
      archivedAt: string | null;
    }>
  >([]);
  const [name, setName] = useState("");
  const [privacy, setPrivacy] = useState("open");
  const load = useCallback(async () => {
    setTeamspaces(
      (await api.get<{ teamspaces: typeof teamspaces }>(`/api/workspaces/${props.workspaceId}/teamspaces`)).teamspaces,
    );
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, notify]);
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Novo teamspace</h2>
        <div className="row">
          <input
            className="input"
            style={{ flex: 1 }}
            placeholder="Nome do teamspace"
            aria-label="Nome do teamspace"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <select
            className="select"
            style={{ width: "auto" }}
            aria-label="Privacidade"
            value={privacy}
            onChange={(event) => setPrivacy(event.target.value)}
          >
            <option value="open">Aberto</option>
            <option value="closed">Fechado</option>
            <option value="private">Privado</option>
          </select>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!name.trim()}
            onClick={async () => {
              try {
                await api.post(`/api/workspaces/${props.workspaceId}/teamspaces`, {
                  name,
                  privacy,
                });
                setName("");
                await load();
              } catch (caught) {
                notify(errorMessage(caught), "error");
              }
            }}
          >
            Criar
          </button>
        </div>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Teamspaces</h2>
        {teamspaces.length === 0 ? (
          <EmptyState title="Nenhum teamspace" />
        ) : (
          teamspaces.map((team) => (
            <div key={team.id} className="item-row">
              <div style={{ flex: 1 }}>
                <strong>{team.name}</strong>
                <div className="small">
                  {team.privacy} · nível padrão {team.defaultLevel} {team.isDefault ? "· default" : ""}{" "}
                  {team.archivedAt ? "· arquivado" : ""}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  try {
                    await api.patch(`/api/workspaces/${props.workspaceId}/teamspaces/${team.id}`, {
                      isDefault: !team.isDefault,
                    });
                    await load();
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                {team.isDefault ? "Remover default" : "Tornar default"}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  try {
                    await api.post(`/api/workspaces/${props.workspaceId}/teamspaces/${team.id}/members`, {
                      role: "member",
                    });
                    notify("Você entrou no teamspace.");
                    await load();
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                Entrar
              </button>
            </div>
          ))
        )}
      </section>
    </div>
  );
}

function GroupsTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [groups, setGroups] = useState<
    Array<{
      id: string;
      name: string;
      description: string;
      members: Array<{ userId: string; name: string; email: string }>;
    }>
  >([]);
  const [members, setMembers] = useState<UserSummary[]>([]);
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const load = useCallback(async () => {
    const [groupResult, memberResult] = await Promise.all([
      api.get<{ groups: typeof groups }>(`/api/workspaces/${props.workspaceId}/groups`),
      api.get<{ members: UserSummary[] }>(`/api/workspaces/${props.workspaceId}/members`),
    ]);
    setGroups(groupResult.groups);
    setMembers(memberResult.members.filter((member) => member.role !== "guest"));
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, notify]);
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Novo grupo</h2>
        <div className="field">
          <label className="label" htmlFor="grp-name">
            Nome
          </label>
          <input id="grp-name" className="input" value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="field">
          <span className="label">Membros</span>
          <div className="row">
            {members.map((member) => (
              <label key={member.userId} className="checkbox-row">
                <input
                  type="checkbox"
                  checked={selected.includes(member.userId)}
                  onChange={(event) =>
                    setSelected((current) =>
                      event.target.checked ? [...current, member.userId] : current.filter((id) => id !== member.userId),
                    )
                  }
                />{" "}
                {member.name}
              </label>
            ))}
          </div>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!name.trim()}
          onClick={async () => {
            try {
              await api.post(`/api/workspaces/${props.workspaceId}/groups`, {
                name,
                memberIds: selected,
              });
              setName("");
              setSelected([]);
              await load();
              notify("Grupo criado.");
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Criar grupo
        </button>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Grupos</h2>
        {groups.length === 0 ? (
          <EmptyState title="Nenhum grupo" />
        ) : (
          groups.map((group) => (
            <div key={group.id} className="item-row">
              <div style={{ flex: 1 }}>
                <strong>{group.name}</strong>
                <div className="small">{group.members.map((member) => member.name).join(", ") || "Sem membros"}</div>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={async () => {
                  if (!window.confirm(`Excluir grupo ${group.name}?`)) return;
                  await api.delete(`/api/workspaces/${props.workspaceId}/groups/${group.id}`);
                  await load();
                }}
              >
                Excluir
              </button>
            </div>
          ))
        )}
      </section>
    </div>
  );
}

export function IntegrationsTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [catalog, setCatalog] = useState<
    Array<{
      id: string;
      name: string;
      description: string;
      actions: string[];
      configuredMode: string;
    }>
  >([]);
  const [connections, setConnections] = useState<
    Array<{ id: string; provider: string; name: string; status: string; mode: string }>
  >([]);
  const [events, setEvents] = useState<
    Array<{ id: string; provider: string; direction: string; eventType: string; createdAt: string }>
  >([]);
  const load = useCallback(async () => {
    const [catalogResult, connResult, eventsResult] = await Promise.all([
      api.get<{ providers: typeof catalog }>("/api/integrations/catalog"),
      api.get<{ connections: typeof connections }>(`/api/workspaces/${props.workspaceId}/integrations`),
      api.get<{ events: typeof events }>(`/api/workspaces/${props.workspaceId}/integrations/events?limit=20`),
    ]);
    setCatalog(catalogResult.providers);
    setConnections(connResult.connections);
    setEvents(eventsResult.events);
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, notify]);
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 8 }}>Catálogo de integrações</h2>
        <p className="small" style={{ marginBottom: 10 }}>
          Adaptadores funcionam em modo sandbox sem credenciais; em produção configure os tokens apenas via variáveis de
          ambiente do servidor.
        </p>
        <div className="grid-2">
          {catalog.map((provider) => (
            <div key={provider.id} className="panel">
              <div className="row-between">
                <strong>{provider.name}</strong>
                <span className={`badge ${provider.configuredMode === "connected" ? "badge-success" : "badge-muted"}`}>
                  {provider.configuredMode === "connected" ? "credenciais configuradas" : "sandbox"}
                </span>
              </div>
              <p className="small" style={{ margin: "6px 0" }}>
                {provider.description}
              </p>
              <div className="row">
                {provider.actions.slice(0, 4).map((action) => (
                  <span key={action} className="chip">
                    {action}
                  </span>
                ))}
              </div>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                style={{ marginTop: 8 }}
                onClick={async () => {
                  try {
                    await api.post(`/api/workspaces/${props.workspaceId}/integrations`, {
                      provider: provider.id,
                      config: {},
                    });
                    await load();
                    notify(`${provider.name} conectado.`);
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                Conectar
              </button>
            </div>
          ))}
        </div>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>Conexões</h2>
        {connections.length === 0 ? (
          <p className="small">Nenhuma conexão.</p>
        ) : (
          connections.map((connection) => (
            <div key={connection.id} className="item-row">
              <div style={{ flex: 1 }}>
                <strong>{connection.name}</strong>
                <div className="small">
                  {connection.provider} · {connection.status} · modo {connection.mode}
                </div>
              </div>
              <select
                className="select input-sm"
                style={{ width: "auto" }}
                aria-label="Ação de teste"
                defaultValue=""
                onChange={async (event) => {
                  if (!event.target.value) return;
                  try {
                    const result = await api.post<{ mode: string }>(
                      `/api/workspaces/${props.workspaceId}/integrations/${connection.id}/actions/${event.target.value}`,
                      {
                        payload:
                          connection.provider === "slack"
                            ? { channel: "#geral", text: "Olá do Lume!" }
                            : { title: "Teste do Lume", repo: "lume/demo" },
                      },
                    );
                    notify(`Ação executada em modo ${result.mode}.`);
                    await load();
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                  event.target.value = "";
                }}
              >
                <option value="">Testar ação…</option>
                <option value="post_message">Slack: post_message</option>
                <option value="create_issue">GitHub: create_issue</option>
                <option value="trigger_webhook">Automação: trigger_webhook</option>
                <option value="ping">ping</option>
              </select>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={async () => {
                  await api.delete(`/api/workspaces/${props.workspaceId}/integrations/${connection.id}`);
                  await load();
                }}
              >
                Remover
              </button>
            </div>
          ))
        )}
        {events.length > 0 ? (
          <>
            <h3 style={{ fontSize: "var(--text-md)", margin: "12px 0 6px" }}>Eventos recentes</h3>
            {events.slice(0, 8).map((event) => (
              <div key={event.id} className="small">
                {formatDate(event.createdAt)} · {event.provider} · {event.direction} · {event.eventType}
              </div>
            ))}
          </>
        ) : null}
      </section>
    </div>
  );
}

function ImportExportTab(props: { workspaceId: string; onChanged: () => void }) {
  const { notify } = useToast();
  const [format, setFormat] = useState("markdown");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function importFile(file: File) {
    setBusy(true);
    try {
      const isZip = file.name.endsWith(".zip");
      let body: Record<string, unknown>;
      if (isZip) {
        const buffer = await file.arrayBuffer();
        let binary = "";
        const bytes = new Uint8Array(buffer);
        for (let index = 0; index < bytes.length; index += 0x8000)
          binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
        body = {
          format: "notion-export",
          base64: btoa(binary),
          filename: file.name,
          title: title || file.name,
        };
      } else {
        const text = await file.text();
        const detected = file.name.endsWith(".csv")
          ? "csv"
          : /\.html?$/i.test(file.name)
            ? "html"
            : /\.json$/i.test(file.name)
              ? "json"
              : "markdown";
        body = {
          format: detected,
          content: text,
          filename: file.name,
          title: title || file.name.replace(/\.[^.]+$/, ""),
        };
      }
      const result = await api.post<{
        pageIds: string[];
        databaseId: string | null;
        recordsImported: number;
        blocksImported: number;
      }>(`/api/workspaces/${props.workspaceId}/import`, body);
      setStatus(
        `Importado: ${result.pageIds.length} página(s), ${result.recordsImported} registro(s), ${result.blocksImported} blocos.`,
      );
      props.onChanged();
      notify("Importação concluída.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>Importar conteúdo</h2>
        <div className="grid-2">
          <div>
            <div className="field">
              <label className="label" htmlFor="imp-format">
                Formato
              </label>
              <select
                id="imp-format"
                className="select"
                value={format}
                onChange={(event) => setFormat(event.target.value)}
              >
                <option value="markdown">Markdown</option>
                <option value="html">HTML</option>
                <option value="csv">CSV</option>
                <option value="json">JSON portável (Lume export)</option>
                <option value="notion-export">ZIP (Markdown/HTML/CSV - export Notion-like)</option>
              </select>
            </div>
            <div className="field">
              <label className="label" htmlFor="imp-title">
                Título (opcional)
              </label>
              <input
                id="imp-title"
                className="input"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
            {!["notion-export"].includes(format) ? (
              <div className="field">
                <label className="label" htmlFor="imp-content">
                  Conteúdo
                </label>
                <div className="import-editor">
                  <div className="import-editor-bar" aria-hidden="true">
                    <span className="import-editor-dot" />
                    <span className="import-editor-format">{format}</span>
                    <span className="import-editor-count">{content.length.toLocaleString("pt-BR")} caracteres</span>
                  </div>
                  <textarea
                    id="imp-content"
                    className="textarea import-editor-input"
                    rows={8}
                    value={content}
                    onChange={(event) => setContent(event.target.value)}
                    placeholder="Cole aqui o Markdown, HTML, CSV ou JSON…"
                  />
                </div>
              </div>
            ) : null}
            {!["notion-export"].includes(format) ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!content.trim() || busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const result = await api.post<{
                      pageIds: string[];
                      databaseId: string | null;
                      recordsImported: number;
                      blocksImported: number;
                    }>(`/api/workspaces/${props.workspaceId}/import`, {
                      format,
                      content,
                      title: title || undefined,
                    });
                    setStatus(
                      `Importado: ${result.pageIds.length} página(s), ${result.recordsImported} registro(s), ${result.blocksImported} blocos.`,
                    );
                    props.onChanged();
                    notify("Importação concluída.");
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Importar conteúdo
              </button>
            ) : null}
          </div>
          <div className="panel">
            <h3 style={{ fontSize: "var(--text-md)", marginBottom: 8 }}>Enviar arquivo</h3>
            <p className="small" style={{ marginBottom: 8 }}>
              Suporta .md, .html, .csv, .json e .zip (export Notion-like). Limite de 20 MiB.
            </p>
            <input
              type="file"
              aria-label="Arquivo para importar"
              accept=".md,.markdown,.html,.htm,.csv,.json,.zip"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void importFile(file);
              }}
            />
            {busy ? (
              <p className="small" style={{ marginTop: 8 }}>
                Processando…
              </p>
            ) : null}
          </div>
        </div>
        {status ? (
          <div className="banner banner-success" style={{ marginTop: 10 }}>
            {status}
          </div>
        ) : null}
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>Exportar workspace</h2>
        <p className="small" style={{ marginBottom: 10 }}>
          Exportação completa exige papel owner. Inclui páginas em Markdown, databases em CSV e JSON portável.
        </p>
        <div className="row">
          {(["json", "notion-export", "html", "markdown", "pdf"] as const).map((item) => (
            <a
              key={item}
              className="btn"
              href={`/api/workspaces/${props.workspaceId}/export?format=${item}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Exportar {item === "notion-export" ? "ZIP" : item.toUpperCase()}
            </a>
          ))}
        </div>
      </section>
    </div>
  );
}

function AboutTab(props: { workspaceId: string }) {
  const [info, setInfo] = useState<Record<string, unknown> | null>(null);
  useEffect(() => {
    api
      .get<Record<string, unknown>>(`/api/workspaces/${props.workspaceId}/entitlements`)
      .then(setInfo)
      .catch(() => undefined);
  }, [props.workspaceId]);
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 8 }}>Lume Open Source</h2>
        <div className="banner">Projeto open source sob licença MIT.</div>
        {info ? <pre className="code-block">{JSON.stringify(info, null, 2)}</pre> : <LoadingBlock />}
      </section>
    </div>
  );
}

function AiSettingsTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [config, setConfig] = useState<{
    provider: string;
    model: string | null;
    baseUrl: string | null;
    hasApiKey: boolean;
    configured: boolean;
    source: string;
  } | null>(null);
  const [provider, setProvider] = useState("none");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const result = await api.get<{ config: NonNullable<typeof config> }>(
      `/api/workspaces/${props.workspaceId}/ai/config`,
    );
    setConfig(result.config);
    setProvider(result.config.provider === "stub" ? "none" : result.config.provider);
    setBaseUrl(result.config.baseUrl ?? "");
    setModel(result.config.model ?? "");
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, notify]);
  if (!config) return <LoadingBlock />;
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 8 }}>Provedor de IA (opcional)</h2>
        <p className="small" style={{ marginBottom: 12 }}>
          A plataforma funciona normalmente sem IA. Para usar chat, escrita, agentes e automações de IA, configure uma
          API de sua escolha (OpenAI, Anthropic ou Ollama). A chave é criptografada em repouso e nunca é exibida
          novamente.
        </p>
        <div className="banner" style={{ marginBottom: 12 }}>
          Status:{" "}
          {config.configured
            ? `configurado via ${config.source === "workspace" ? "workspace" : "servidor"} (${config.provider})`
            : "não configurado - recursos de IA desabilitados até você informar uma API"}
        </div>
        <div className="field">
          <label className="label" htmlFor="ai-provider">
            Provedor
          </label>
          <select
            id="ai-provider"
            className="select"
            value={provider}
            onChange={(event) => setProvider(event.target.value)}
          >
            <option value="none">Nenhum (desativado)</option>
            <option value="openai">OpenAI / compatível com OpenAI</option>
            <option value="anthropic">Anthropic</option>
            <option value="ollama">Ollama (local)</option>
          </select>
        </div>
        {provider !== "none" ? (
          <>
            <div className="field">
              <label className="label" htmlFor="ai-base-url">
                URL base da API {provider === "ollama" ? "(obrigatória)" : "(opcional)"}
              </label>
              <input
                id="ai-base-url"
                className="input"
                placeholder={
                  provider === "openai"
                    ? "https://api.openai.com/v1"
                    : provider === "anthropic"
                      ? "https://api.anthropic.com"
                      : "http://localhost:11434"
                }
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
              />
              {provider === "openai" ? (
                <p className="small" style={{ marginTop: 4 }}>
                  Aceita a URL base (ex.: https://api.openai.com/v1) ou o endpoint completo (.../chat/completions).
                </p>
              ) : null}
            </div>
            {provider !== "ollama" ? (
              <div className="field">
                <label className="label" htmlFor="ai-api-key">
                  Chave de API
                </label>
                <input
                  id="ai-api-key"
                  className="input"
                  type="password"
                  autoComplete="off"
                  placeholder={
                    config.hasApiKey ? "Chave salva - deixe em branco para manter" : "Informe sua chave de API"
                  }
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                />
                {config.hasApiKey ? (
                  <label className="checkbox-row" style={{ marginTop: 6 }}>
                    <input type="checkbox" onChange={(event) => setApiKey(event.target.checked ? " " : "")} /> Remover
                    chave salva
                  </label>
                ) : null}
              </div>
            ) : null}
            <div className="field">
              <label className="label" htmlFor="ai-model">
                Modelo (opcional)
              </label>
              <input
                id="ai-model"
                className="input"
                placeholder={
                  provider === "openai"
                    ? "gpt-4o-mini"
                    : provider === "anthropic"
                      ? "claude-3-5-haiku-latest"
                      : "llama3.2"
                }
                value={model}
                onChange={(event) => setModel(event.target.value)}
              />
            </div>
          </>
        ) : null}
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const payload: Record<string, unknown> = {
                provider,
                baseUrl: baseUrl.trim() || null,
                model: model.trim() || null,
              };
              if (provider !== "none" && provider !== "ollama") {
                const key = apiKey.trim();
                if (key === " ") payload.apiKey = null;
                else if (key) payload.apiKey = key;
                if (!key && !config.hasApiKey) throw new Error("Informe a chave de API.");
              }
              if (provider === "none") payload.apiKey = null;
              await api.put(`/api/workspaces/${props.workspaceId}/ai/config`, payload);
              setApiKey("");
              await load();
              notify("Configuração de IA salva.");
            } catch (caught) {
              notify(errorMessage(caught), "error");
            } finally {
              setBusy(false);
            }
          }}
        >
          Salvar configuração de IA
        </button>
      </section>
    </div>
  );
}
