import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Link, navigate } from "../navigation";
import type { PageSummary } from "../types";
import { Icon, PageIcon } from "./Icon";
import { EmptyState, ErrorBanner, errorMessage, LoadingBlock, Modal, useToast } from "./ui";

function useLoad<T>(path: string): {
  data: T | null;
  error: string | null;
  reload: () => Promise<void>;
} {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    setError(null);
    try {
      setData(await api.get<T>(path));
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }, [path]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, reload };
}

export function SearchPage(props: { workspaceId: string }) {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState("workspace");
  const [types, setTypes] = useState("");
  const [results, setResults] = useState<
    Array<{
      id: string;
      type: string;
      title: string;
      snippet: string;
      pageId: string | null;
      icon: string | null;
      score: number;
    }>
  >([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useState<HTMLInputElement | null>(null);
  const commands = useMemo(
    () =>
      [
        { label: "Nova página em branco", path: "__new_page__", hint: "criar página" },
        { label: "Abrir Inbox", path: "/app/inbox", hint: "notificações" },
        { label: "Abrir Calendário", path: "/app/calendar", hint: "eventos" },
        { label: "Abrir Lume IA", path: "/app/ai", hint: "chat ia agentes" },
        { label: "Abrir Templates", path: "/app/templates", hint: "marketplace" },
        { label: "Abrir Automações", path: "/app/automations", hint: "regras botões" },
        { label: "Abrir Configurações", path: "/app/settings", hint: "perfil membros" },
        { label: "Abrir Admin & Segurança", path: "/app/admin", hint: "audit sso scim" },
        { label: "Abrir Desenvolvedores", path: "/app/developers", hint: "api tokens webhooks" },
        { label: "Abrir Lixeira", path: "/app/trash", hint: "restaurar" },
      ].filter(
        (command) =>
          !query.trim() ||
          command.label.toLowerCase().includes(query.toLowerCase()) ||
          command.hint.includes(query.toLowerCase()),
      ),
    [query],
  );
  useEffect(() => {
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ q: query, scope, limit: "30" });
        if (types) params.set("types", types);
        const response = await api.get<{ results: typeof results; total: number }>(
          `/api/workspaces/${props.workspaceId}/search?${params.toString()}`,
        );
        setResults(response.results);
        setTotal(response.total);
      } catch (caught) {
        setError(errorMessage(caught));
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [query, scope, types, props.workspaceId]);
  function openCommand(path: string) {
    if (path === "__new_page__") {
      void api
        .post<{ page: PageSummary }>(`/api/workspaces/${props.workspaceId}/pages`, { title: "" })
        .then((result) => navigate(`/app/page/${result.page.id}`))
        .catch((caught) => setError(errorMessage(caught)));
    } else navigate(path);
  }
  return (
    <div className="page-container narrow">
      <div className="page-header">
        <div>
          <h1>Busca e Command Search</h1>
          <p className="page-subtitle">
            Busque páginas, databases, registros e comentários acessíveis. Atalho: Ctrl + K.
          </p>
        </div>
      </div>
      <div className="panel" style={{ marginBottom: 16 }}>
        <label className="sr-only" htmlFor="search-input">
          Buscar no workspace
        </label>
        <input
          id="search-input"
          ref={(element) => {
            inputRef[1](element);
          }}
          className="input"
          autoFocus
          placeholder="Buscar páginas, databases, registros…"
          style={{ fontSize: "var(--text-lg)", minHeight: 44 }}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="row" style={{ marginTop: 10 }}>
          <select
            className="select"
            style={{ width: "auto" }}
            aria-label="Escopo da busca"
            value={scope}
            onChange={(event) => setScope(event.target.value)}
          >
            <option value="workspace">Todo o workspace</option>
            <option value="recent">Recentes</option>
            <option value="favorites">Favoritos</option>
          </select>
          <select
            className="select"
            style={{ width: "auto" }}
            aria-label="Filtrar por tipo"
            value={types}
            onChange={(event) => setTypes(event.target.value)}
          >
            <option value="">Todos os tipos</option>
            <option value="page">Páginas</option>
            <option value="database">Databases</option>
            <option value="record">Registros</option>
            <option value="comment">Comentários</option>
          </select>
          <span className="small">{loading ? "Buscando…" : `${total} resultado(s)`}</span>
        </div>
      </div>
      {error ? <ErrorBanner message={error} /> : null}
      {commands.length > 0 ? (
        <section style={{ marginBottom: 16 }}>
          <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Comandos</h2>
          <div className="panel" style={{ padding: 0 }}>
            {commands.map((command) => (
              <button
                key={command.path}
                type="button"
                className="item-row"
                style={{
                  width: "100%",
                  border: 0,
                  background: "transparent",
                  textAlign: "left",
                  cursor: "pointer",
                }}
                onClick={() => openCommand(command.path)}
              >
                <Icon name="command" size={15} />
                <span style={{ flex: 1 }}>{command.label}</span>
                <span className="small">{command.hint}</span>
              </button>
            ))}
          </div>
        </section>
      ) : null}
      <section>
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Resultados</h2>
        {results.length === 0 && !loading ? (
          <EmptyState
            title="Nenhum resultado"
            hint="Tente outro termo ou ajuste os filtros. Se a busca parecer desatualizada, peça um reindex em Configurações, aba Workspace."
          />
        ) : null}
        <div className="stack">
          {results.map((result) => (
            <Link
              key={`${result.type}:${result.id}`}
              to={
                result.pageId
                  ? `/app/page/${result.pageId}`
                  : result.type === "database"
                    ? `/app/db/${result.id}`
                    : "/app"
              }
              className="card"
              style={{ textDecoration: "none", color: "inherit" }}
            >
              <div className="row-between">
                <strong>
                  <PageIcon
                    icon={
                      result.icon ??
                      (result.type === "database"
                        ? "database"
                        : result.type === "comment"
                          ? "message-circle"
                          : "file-text")
                    }
                    size={15}
                  />{" "}
                  {result.title}
                </strong>
                <span className="badge badge-muted">{result.type}</span>
              </div>
              <p className="small" style={{ marginTop: 6 }}>
                {result.snippet}
              </p>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}

interface ActivityEntry {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string;
  resourceTitle: string;
  resourceIcon: string | null;
  actorName: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  count: number;
}

const ACTIVITY_VERBS: Record<string, string> = {
  "page.created": "criou a página",
  "page.updated": "atualizou a página",
  "page.trashed": "moveu para a lixeira",
  "page.deleted_permanently": "excluiu permanentemente",
  "page.restored": "restaurou",
  "page.duplicated": "duplicou",
  "page.moved": "moveu",
  "page.locked": "bloqueou",
  "page.unlocked": "desbloqueou",
  "page.version_restored": "restaurou uma versão de",
  "page.access_updated": "alterou o compartilhamento de",
  "page.access_revoked": "removeu um acesso de",
  "workspace.created": "criou o workspace",
  "workspace.settings_updated": "atualizou as configurações do workspace",
  "workspace.deleted": "excluiu o workspace",
  "workspace.invitation_created": "enviou um convite para o workspace",
  "workspace.invitation_accepted": "aceitou o convite do workspace",
  "workspace.member_role_updated": "alterou o papel de um membro",
  "workspace.member_removed": "removeu um membro do workspace",
  "database.created": "criou o database",
  "database.updated": "atualizou o database",
  "database.deleted": "excluiu o database",
  "data_source.created": "criou uma fonte de dados em",
  "data_source.updated": "atualizou uma fonte de dados de",
  "data_source.deleted": "removeu uma fonte de dados de",
  "property.created": "criou uma propriedade em",
  "property.updated": "atualizou uma propriedade de",
  "property.deleted": "removeu uma propriedade de",
  "view.created": "criou uma visão em",
  "record.created": "criou um registro em",
  "comment.created": "comentou em",
  comment: "comentou em",
  "comment.replied": "respondeu um comentário em",
  "file.uploaded": "enviou um arquivo para",
  "template.created": "publicou um template",
  "template.installed": "instalou um template",
  "automation.created": "criou uma automação",
  "button.executed": "executou um botão",
  "teamspace.created": "criou o teamspace",
  "teamspace.updated": "atualizou o teamspace",
  "teamspace.member_added": "adicionou uma pessoa ao teamspace",
  "group.created": "criou um grupo",
  "integration.connected": "conectou uma integração",
  "integration.action_executed": "executou uma ação de integração",
  "integration.inbound_received": "recebeu dados de uma integração",
  "mail.account_connected": "conectou uma conta de e-mail",
  "mail.account_disconnected": "desconectou uma conta de e-mail",
  "webhook.created": "criou um webhook",
  "webhook.updated": "atualizou um webhook",
  "webhook.deleted": "removeu um webhook",
  "webhook.delivery_replayed": "reenviou uma entrega de webhook",
  "webhook.secret_rotated": "rotacionou o segredo de um webhook",
  "token.created": "criou um token de acesso",
  "token.revoked": "revogou um token de acesso",
  "oauth.authorization_granted": "autorizou um aplicativo OAuth",
  "ai.config_updated": "atualizou a configuração de IA",
  "ai.policy_updated": "atualizou a política de IA",
  "ai.writing_used": "usou a IA para escrita",
  "ai.meeting_notes_created": "gerou notas de reunião com IA",
  "ai.agent_created": "criou um agente de IA",
  "ai.agent_grant_added": "adicionou uma permissão a um agente de IA",
  "ai.autofill_applied": "aplicou preenchimento automático com IA",
  "export.completed": "exportou conteúdo do workspace",
  "import.completed": "importou conteúdo para o workspace",
  "search.reindexed": "reindexou a busca do workspace",
  "sso.configured": "configurou o SSO",
  "sso.test_idp_configured": "configurou um IdP de teste",
  "sso.login_succeeded": "entrou com SSO",
  "sso.login_failed": "teve uma tentativa de login SSO recusada",
  "scim.enabled": "ativou o SCIM",
  "scim.disabled": "desativou o SCIM",
  "scim.user_provisioned": "provisionou um usuário via SCIM",
  "scim.user_deprovisioned": "desprovisionou um usuário via SCIM",
  "scim.group_created": "criou um grupo via SCIM",
  "domain.claim_created": "adicionou um domínio",
  "domain.verified": "verificou um domínio",
  "domain.removed": "removeu um domínio",
  "retention.updated": "atualizou a política de retenção",
  "retention.executed": "executou a política de retenção",
  "legal_hold.created": "aplicou um legal hold",
  "legal_hold.released": "liberou um legal hold",
  "legal_hold.exported": "exportou dados sob legal hold",
  "admin.report_created": "gerou um relatório administrativo",
  "admin.session_revoked": "revogou uma sessão",
  "user.logged_in": "entrou no workspace",
  "user.registered": "criou a conta",
  "suggestion.accepted": "aceitou uma sugestão",
  connected_search: "usou a busca conectada",
  meeting_notes: "gerou notas de reunião",
  autofill: "usou o preenchimento automático",
  writing: "usou a IA para escrita",
  skill: "usou uma skill de IA",
  share: "compartilhou um item",
  view: "visualizou um item",
  edit_content: "editou o conteúdo",
  edit_structure: "editou a estrutura",
};

const ACTIVITY_NO_TITLE = new Set([
  "workspace.created",
  "workspace.settings_updated",
  "workspace.deleted",
  "workspace.invitation_created",
  "workspace.invitation_accepted",
  "workspace.member_role_updated",
  "workspace.member_removed",
  "user.logged_in",
  "user.registered",
  "export.completed",
  "import.completed",
  "search.reindexed",
  "sso.configured",
  "sso.test_idp_configured",
  "sso.login_succeeded",
  "sso.login_failed",
  "scim.enabled",
  "scim.disabled",
  "retention.updated",
  "retention.executed",
  "admin.report_created",
  "admin.session_revoked",
  "ai.config_updated",
  "ai.policy_updated",
]);

function activityVerb(item: ActivityEntry): string {
  if (item.action === "page.updated") {
    if (item.count > 1) return "fez atualizações na página";
    const fields = Array.isArray(item.metadata?.fields)
      ? (item.metadata.fields as unknown[]).filter((field): field is string => typeof field === "string")
      : [];
    if (fields.length === 1) {
      if (fields[0] === "title") return "atualizou o título da página";
      if (fields[0] === "icon") return "alterou o ícone da página";
      if (fields[0] === "cover") return "alterou a capa da página";
      if (fields[0] === "layout") return "alterou o layout da página";
    }
    return "atualizou a página";
  }
  return ACTIVITY_VERBS[item.action] ?? "fez uma atualização no workspace";
}

function activityShowsTitle(item: ActivityEntry): boolean {
  if (ACTIVITY_NO_TITLE.has(item.action)) return false;
  if (item.resourceType === "workspace") return false;
  return Boolean(item.resourceTitle);
}

export function InboxPage(props: { workspaceId: string }) {
  const { notify } = useToast();
  const notifications = useLoad<{
    notifications: Array<{
      id: string;
      type: string;
      title: string;
      body: string;
      pageId: string | null;
      readAt: string | null;
      createdAt: string;
    }>;
    unread: number;
  }>(`/api/workspaces/${props.workspaceId}/notifications`);
  const activity = useLoad<{ activity: ActivityEntry[] }>(`/api/workspaces/${props.workspaceId}/activity`);
  const reminders = useLoad<{
    reminders: Array<{
      id: string;
      title: string;
      remindAt: string;
      channel: string;
      recurrence: string | null;
      sentAt: string | null;
    }>;
  }>(`/api/workspaces/${props.workspaceId}/reminders`);
  const [title, setTitle] = useState("");
  const [remindAt, setRemindAt] = useState("");
  const [recurrence, setRecurrence] = useState("");
  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>Inbox e atividade</h1>
          <p className="page-subtitle">Notificações, atividade recente e lembretes.</p>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          onClick={async () => {
            await api.post(`/api/workspaces/${props.workspaceId}/notifications/read-all`, {});
            await notifications.reload();
          }}
        >
          Marcar todas como lidas
        </button>
      </div>
      <div className="grid-2">
        <section>
          <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>
            Notificações{" "}
            {notifications.data ? <span className="badge">{notifications.data.unread} não lidas</span> : null}
          </h2>
          {notifications.error ? <ErrorBanner message={notifications.error} /> : null}
          <div className="panel" style={{ padding: 0 }}>
            {!notifications.data ? (
              <LoadingBlock />
            ) : notifications.data.notifications.length === 0 ? (
              <div style={{ padding: 16 }} className="muted">
                Nenhuma notificação.
              </div>
            ) : (
              notifications.data.notifications.map((item) => (
                <div
                  key={item.id}
                  className="item-row"
                  style={{ background: item.readAt ? undefined : "var(--color-accent-subtle)" }}
                >
                  <div style={{ flex: 1 }}>
                    <strong>{item.title}</strong>
                    <div className="small">{item.body}</div>
                    <div className="small">
                      {formatDate(item.createdAt)}
                      {item.pageId ? (
                        <>
                          {" "}
                          · <Link to={`/app/page/${item.pageId}`}>Abrir página</Link>
                        </>
                      ) : null}
                    </div>
                  </div>
                  {!item.readAt ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={async () => {
                        await api.post(`/api/workspaces/${props.workspaceId}/notifications/${item.id}/read`, {});
                        await notifications.reload();
                      }}
                    >
                      Lida
                    </button>
                  ) : null}
                </div>
              ))
            )}
          </div>
          <h2 style={{ fontSize: "var(--text-lg)", margin: "20px 0 8px" }}>Lembretes</h2>
          <div className="panel" style={{ marginBottom: 10 }}>
            <div className="row">
              <input
                className="input"
                style={{ flex: 1 }}
                placeholder="Título do lembrete"
                aria-label="Título do lembrete"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
              <input
                className="input"
                style={{ width: 210 }}
                type="datetime-local"
                aria-label="Data e hora do lembrete"
                value={remindAt}
                onChange={(event) => setRemindAt(event.target.value)}
              />
              <select
                className="select"
                style={{ width: "auto" }}
                aria-label="Recorrência"
                value={recurrence}
                onChange={(event) => setRecurrence(event.target.value)}
              >
                <option value="">Uma vez</option>
                <option value="daily">Diário</option>
                <option value="weekly">Semanal</option>
                <option value="monthly">Mensal</option>
              </select>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!title.trim() || !remindAt}
                onClick={async () => {
                  try {
                    await api.post(`/api/workspaces/${props.workspaceId}/reminders`, {
                      title,
                      remindAt: new Date(remindAt).toISOString(),
                      recurrence: recurrence || null,
                    });
                    setTitle("");
                    setRemindAt("");
                    await reminders.reload();
                    notify("Lembrete criado.");
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                Criar
              </button>
            </div>
          </div>
          <div className="panel" style={{ padding: 0 }}>
            {reminders.data?.reminders.length ? (
              reminders.data.reminders.map((reminder) => (
                <div key={reminder.id} className="item-row">
                  <div style={{ flex: 1 }}>
                    <strong>{reminder.title}</strong>
                    <div className="small">
                      {formatDate(reminder.remindAt)} · {reminder.channel}
                      {reminder.recurrence ? ` · ${reminder.recurrence}` : ""}
                      {reminder.sentAt ? " · enviado" : ""}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={async () => {
                      await api.delete(`/api/reminders/${reminder.id}`);
                      await reminders.reload();
                    }}
                  >
                    Excluir
                  </button>
                </div>
              ))
            ) : (
              <div style={{ padding: 16 }} className="muted">
                Nenhum lembrete agendado.
              </div>
            )}
          </div>
        </section>
        <section>
          <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Atividade</h2>
          {activity.error ? <ErrorBanner message={activity.error} /> : null}
          <div className="panel" style={{ padding: 0 }}>
            {!activity.data ? (
              <LoadingBlock />
            ) : activity.data.activity.length === 0 ? (
              <div style={{ padding: 16 }} className="muted">
                Sem atividade registrada.
              </div>
            ) : (
              activity.data.activity.map((item) => (
                <div key={item.id} className="item-row activity-row">
                  <span className="activity-icon" aria-hidden="true">
                    <PageIcon icon={item.resourceIcon} size={16} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="activity-line">
                      <strong>{item.actorName ?? "Sistema"}</strong> {activityVerb(item)}
                      {activityShowsTitle(item) ? (
                        <>
                          {" "}
                          <strong>{item.resourceTitle}</strong>
                        </>
                      ) : null}
                    </div>
                    <div className="small">
                      {formatDate(item.createdAt)}
                      {item.count > 1 ? ` · ${item.count} atualizações agrupadas` : ""}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

export function TrashPage(props: { workspaceId: string; onChanged: () => void }) {
  const { notify } = useToast();
  const trash = useLoad<{ pages: PageSummary[] }>(`/api/workspaces/${props.workspaceId}/trash`);
  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>Lixeira</h1>
          <p className="page-subtitle">
            Itens excluídos podem ser restaurados ou excluídos permanentemente. Páginas sob legal hold ativo não podem
            ser purgadas.
          </p>
        </div>
      </div>
      {trash.error ? <ErrorBanner message={trash.error} /> : null}
      {!trash.data ? (
        <LoadingBlock />
      ) : trash.data.pages.length === 0 ? (
        <EmptyState title="Lixeira vazia" hint="Itens excluídos aparecem aqui." />
      ) : (
        <div className="panel" style={{ padding: 0 }}>
          {trash.data.pages.map((page) => (
            <div key={page.id} className="item-row">
              <PageIcon icon={page.icon} size={16} />
              <div style={{ flex: 1 }}>
                <strong>{page.title || "Sem título"}</strong>
                <div className="small">Excluída em {formatDate(page.trashedAt)}</div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  try {
                    await api.post(`/api/pages/${page.id}/restore`, {});
                    await trash.reload();
                    props.onChanged();
                    notify("Página restaurada.");
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                Restaurar
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={async () => {
                  if (!window.confirm("Excluir permanentemente? Esta ação não pode ser desfeita.")) return;
                  try {
                    await api.delete(`/api/pages/${page.id}/permanent`);
                    await trash.reload();
                    props.onChanged();
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                Excluir permanentemente
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function TemplatesPage(props: { workspaceId: string; onChanged: () => void }) {
  const { notify } = useToast();
  const templates = useLoad<{
    templates: Array<{
      id: string;
      title: string;
      description: string;
      category: string;
      icon: string;
      isPublic: boolean;
      installs: number;
      blockCount: number;
      authorName: string | null;
    }>;
  }>("/api/templates");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [newCategory, setNewCategory] = useState("geral");
  const pages = useLoad<{ pages: PageSummary[] }>(`/api/workspaces/${props.workspaceId}/pages`);
  const [sourcePageId, setSourcePageId] = useState("");
  const filtered = (templates.data?.templates ?? []).filter(
    (template) =>
      (!search || template.title.toLowerCase().includes(search.toLowerCase())) &&
      (!category || template.category === category),
  );
  async function createTemplate() {
    try {
      let payload: Record<string, unknown> = {
        blocks: [
          { type: "heading_2", content: {}, richText: [{ text: title }] },
          { type: "paragraph", content: {}, richText: [] },
        ],
      };
      if (sourcePageId) {
        const pageDetail = await api.get<{ blocks: unknown[] }>(`/api/pages/${sourcePageId}`);
        payload = { blocks: pageDetail.blocks };
      }
      await api.post(`/api/workspaces/${props.workspaceId}/templates`, {
        title,
        description,
        category: newCategory,
        icon: "file-text",
        payload,
        isPublic: true,
        isPaid: false,
        priceCents: 0,
      });
      setCreating(false);
      setTitle("");
      setDescription("");
      await templates.reload();
      notify("Template publicado gratuitamente.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>Templates e Marketplace</h1>
          <p className="page-subtitle">Todos os templates são gratuitos.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
          <Icon name="plus" size={15} /> Publicar template
        </button>
      </div>
      <div className="row" style={{ marginBottom: 16 }}>
        <input
          className="input"
          style={{ maxWidth: 280 }}
          placeholder="Buscar templates…"
          aria-label="Buscar templates"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <input
          className="input"
          style={{ maxWidth: 180 }}
          placeholder="Categoria"
          aria-label="Filtrar categoria"
          value={category}
          onChange={(event) => setCategory(event.target.value)}
        />
      </div>
      {templates.error ? <ErrorBanner message={templates.error} /> : null}
      {!templates.data ? (
        <LoadingBlock />
      ) : filtered.length === 0 ? (
        <EmptyState title="Nenhum template encontrado" />
      ) : (
        <div className="grid-3">
          {filtered.map((template) => (
            <article key={template.id} className="card stack">
              <PageIcon icon={template.icon} size={28} />
              <div>
                <strong>{template.title}</strong>
                <div className="small">
                  {template.category} · {template.blockCount} blocos · {template.installs} instalações
                </div>
              </div>
              <p className="small">{template.description || "Sem descrição."}</p>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={async () => {
                  try {
                    const result = await api.post<{ pageId?: string; databaseId?: string }>(
                      `/api/templates/${template.id}/install`,
                      { workspaceId: props.workspaceId },
                    );
                    notify("Template instalado.");
                    props.onChanged();
                    await templates.reload();
                    if (result.pageId) navigate(`/app/page/${result.pageId}`);
                    else if (result.databaseId) navigate(`/app/db/${result.databaseId}`);
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                Usar template
              </button>
            </article>
          ))}
        </div>
      )}
      {creating ? (
        <Modal
          title="Publicar template"
          onClose={() => setCreating(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setCreating(false)}>
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!title.trim()}
                onClick={() => void createTemplate()}
              >
                Publicar
              </button>
            </>
          }
        >
          <div className="field">
            <label className="label" htmlFor="tpl-title">
              Título
            </label>
            <input id="tpl-title" className="input" value={title} onChange={(event) => setTitle(event.target.value)} />
          </div>
          <div className="field">
            <label className="label" htmlFor="tpl-desc">
              Descrição
            </label>
            <textarea
              id="tpl-desc"
              className="textarea"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="tpl-cat">
              Categoria
            </label>
            <input
              id="tpl-cat"
              className="input"
              value={newCategory}
              onChange={(event) => setNewCategory(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="tpl-source">
              Copiar blocos de uma página (opcional)
            </label>
            <select
              id="tpl-source"
              className="select"
              value={sourcePageId}
              onChange={(event) => setSourcePageId(event.target.value)}
            >
              <option value="">Usar estrutura padrão</option>
              {(pages.data?.pages ?? []).map((page) => (
                <option key={page.id} value={page.id}>
                  {page.title || "Sem título"}
                </option>
              ))}
            </select>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

export function AutomationsPage(props: { workspaceId: string }) {
  const { notify } = useToast();
  const automations = useLoad<{
    automations: Array<{
      id: string;
      name: string;
      enabled: boolean;
      databaseId: string | null;
      definition: { trigger: { type: string }; actions: unknown[] };
    }>;
  }>(`/api/workspaces/${props.workspaceId}/automations`);
  const databases = useLoad<{ databases: Array<{ id: string; name: string }> }>(
    `/api/workspaces/${props.workspaceId}/databases`,
  );
  const [modal, setModal] = useState(false);
  const [name, setName] = useState("");
  const [triggerType, setTriggerType] = useState("record.created");
  const [databaseId, setDatabaseId] = useState("");
  const [changedProperty, setChangedProperty] = useState("");
  const [actionType, setActionType] = useState("send_notification");
  const [message, setMessage] = useState("");
  const [propertyName, setPropertyName] = useState("");
  const [propertyValue, setPropertyValue] = useState("");
  const [url, setUrl] = useState("");
  const [runs, setRuns] = useState<
    Array<{
      id: string;
      status: string;
      startedAt?: string;
      started_at?: string;
      actionsLog?: unknown[];
      actions_log?: unknown[];
      error: string | null;
    }>
  >([]);
  const [runsFor, setRunsFor] = useState<string | null>(null);
  async function create() {
    const actionConfig: Record<string, unknown> =
      actionType === "edit_property"
        ? { property: propertyName, value: propertyValue }
        : actionType === "send_notification"
          ? { message }
          : actionType === "open_url" || actionType === "send_webhook"
            ? { url }
            : { prompt: message };
    try {
      await api.post(`/api/workspaces/${props.workspaceId}/automations`, {
        name,
        databaseId: databaseId || null,
        trigger: {
          type: triggerType,
          config: triggerType === "record.property_changed" ? { property: changedProperty } : {},
        },
        actions: [{ type: actionType, config: actionConfig }],
      });
      setModal(false);
      setName("");
      setMessage("");
      setUrl("");
      await automations.reload();
      notify("Automação criada.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>Automações e botões</h1>
          <p className="page-subtitle">
            Regras de gatilho e ação com histórico de execuções e proteção contra loops. Sem cotas comerciais.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setModal(true)}>
          <Icon name="plus" size={15} /> Nova automação
        </button>
      </div>
      {automations.error ? <ErrorBanner message={automations.error} /> : null}
      {!automations.data ? (
        <LoadingBlock />
      ) : automations.data.automations.length === 0 ? (
        <EmptyState
          title="Nenhuma automação"
          hint="Crie regras como: quando o status mudar, enviar notificação."
          action={
            <button type="button" className="btn btn-primary" onClick={() => setModal(true)}>
              Criar automação
            </button>
          }
        />
      ) : (
        <div className="stack">
          {automations.data.automations.map((automation) => (
            <article key={automation.id} className="card">
              <div className="row-between">
                <div>
                  <strong>{automation.name}</strong>
                  <div className="small">
                    Gatilho: {automation.definition.trigger.type} · {automation.definition.actions.length} ação(ões)
                  </div>
                </div>
                <div className="row">
                  <span className={`badge ${automation.enabled ? "badge-success" : "badge-muted"}`}>
                    {automation.enabled ? "Ativa" : "Pausada"}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      try {
                        await api.patch(`/api/automations/${automation.id}`, {
                          enabled: !automation.enabled,
                        });
                        await automations.reload();
                      } catch (caught) {
                        notify(errorMessage(caught), "error");
                      }
                    }}
                  >
                    {automation.enabled ? "Pausar" : "Ativar"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      try {
                        await api.post(`/api/automations/${automation.id}/run`, {});
                        notify("Execução manual disparada.");
                      } catch (caught) {
                        notify(errorMessage(caught), "error");
                      }
                    }}
                  >
                    <Icon name="play" size={13} /> Executar
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      const result = await api.get<{ runs: typeof runs }>(`/api/automations/${automation.id}/runs`);
                      setRuns(result.runs);
                      setRunsFor(automation.id);
                    }}
                  >
                    Execuções
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={async () => {
                      if (!window.confirm("Excluir automação?")) return;
                      await api.delete(`/api/automations/${automation.id}`);
                      await automations.reload();
                    }}
                  >
                    Excluir
                  </button>
                </div>
              </div>
              {runsFor === automation.id ? (
                <div className="panel" style={{ marginTop: 10 }}>
                  <div className="row-between">
                    <strong>Execuções recentes</strong>
                    <button type="button" className="btn btn-sm" onClick={() => setRunsFor(null)}>
                      Fechar
                    </button>
                  </div>
                  {runs.length === 0 ? (
                    <p className="small">Nenhuma execução registrada.</p>
                  ) : (
                    runs.map((run) => (
                      <div key={run.id} className="small">
                        {formatDate(run.startedAt ?? run.started_at ?? null)} ·{" "}
                        <span className={`badge ${run.status === "success" ? "badge-success" : "badge-danger"}`}>
                          {run.status}
                        </span>{" "}
                        {run.error ?? ""}
                      </div>
                    ))
                  )}
                </div>
              ) : null}
            </article>
          ))}
        </div>
      )}
      {modal ? (
        <Modal
          title="Nova automação"
          onClose={() => setModal(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setModal(false)}>
                Cancelar
              </button>
              <button type="button" className="btn btn-primary" disabled={!name.trim()} onClick={() => void create()}>
                Criar automação
              </button>
            </>
          }
        >
          <div className="field">
            <label className="label" htmlFor="atm-name">
              Nome
            </label>
            <input id="atm-name" className="input" value={name} onChange={(event) => setName(event.target.value)} />
          </div>
          <div className="field">
            <label className="label" htmlFor="atm-trigger">
              Gatilho
            </label>
            <select
              id="atm-trigger"
              className="select"
              value={triggerType}
              onChange={(event) => setTriggerType(event.target.value)}
            >
              <option value="record.created">Registro criado</option>
              <option value="record.property_changed">Propriedade alterada</option>
              <option value="record.entered_date_window">Entrou na janela de data</option>
              <option value="form.submitted">Formulário enviado</option>
              <option value="button.clicked">Botão clicado</option>
              <option value="schedule.daily">Agendado (diário)</option>
            </select>
          </div>
          {triggerType === "record.property_changed" ? (
            <div className="field">
              <label className="label" htmlFor="atm-prop">
                Propriedade monitorada
              </label>
              <input
                id="atm-prop"
                className="input"
                value={changedProperty}
                onChange={(event) => setChangedProperty(event.target.value)}
                placeholder="Status"
              />
            </div>
          ) : null}
          <div className="field">
            <label className="label" htmlFor="atm-db">
              Database (opcional)
            </label>
            <select
              id="atm-db"
              className="select"
              value={databaseId}
              onChange={(event) => setDatabaseId(event.target.value)}
            >
              <option value="">Qualquer database</option>
              {(databases.data?.databases ?? []).map((database) => (
                <option key={database.id} value={database.id}>
                  {database.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="label" htmlFor="atm-action">
              Ação
            </label>
            <select
              id="atm-action"
              className="select"
              value={actionType}
              onChange={(event) => setActionType(event.target.value)}
            >
              <option value="send_notification">Enviar notificação</option>
              <option value="edit_property">Editar propriedade</option>
              <option value="send_webhook">Enviar webhook</option>
              <option value="open_url">Abrir URL</option>
              <option value="add_comment">Adicionar comentário</option>
              <option value="create_record">Criar registro</option>
              <option value="run_ai">Executar IA</option>
            </select>
          </div>
          {actionType === "edit_property" ? (
            <div className="row">
              <input
                className="input"
                placeholder="Propriedade"
                aria-label="Propriedade"
                value={propertyName}
                onChange={(event) => setPropertyName(event.target.value)}
              />
              <input
                className="input"
                placeholder="Valor (use {{trigger.Campo}})"
                aria-label="Valor"
                value={propertyValue}
                onChange={(event) => setPropertyValue(event.target.value)}
              />
            </div>
          ) : null}
          {["send_notification", "add_comment", "run_ai"].includes(actionType) ? (
            <div className="field">
              <label className="label" htmlFor="atm-msg">
                {actionType === "run_ai" ? "Prompt" : "Mensagem"}
              </label>
              <textarea
                id="atm-msg"
                className="textarea"
                value={message}
                onChange={(event) => setMessage(event.target.value)}
              />
            </div>
          ) : null}
          {["send_webhook", "open_url"].includes(actionType) ? (
            <div className="field">
              <label className="label" htmlFor="atm-url">
                URL
              </label>
              <input
                id="atm-url"
                className="input"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://…"
              />
            </div>
          ) : null}
        </Modal>
      ) : null}
    </div>
  );
}

export function CalendarPage(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const from = new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1).toISOString();
  const to = new Date(cursor.getFullYear(), cursor.getMonth() + 2, 0).toISOString();
  const data = useLoad<{
    events: Array<{
      id: string;
      title: string;
      description: string;
      startAt: string;
      endAt: string;
      allDay: boolean;
      provider: string;
    }>;
    items: Array<{
      id: string;
      source: string;
      title: string;
      startAt: string;
      endAt: string;
      pageId: string | null;
    }>;
    connections: Array<{ provider: string; status: string; name: string }>;
  }>(`/api/workspaces/${props.workspaceId}/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  const [modal, setModal] = useState(false);
  const [title, setTitle] = useState("");
  const [startAt, setStartAt] = useState("");
  const [endAt, setEndAt] = useState("");
  const [description, setDescription] = useState("");
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const startOffset = new Date(year, month, 1).getDay();
  const cells = Array.from({ length: 42 }, (_, index) => new Date(year, month, 1 - startOffset + index));
  const byDate = new Map<string, Array<{ id: string; title: string; kind: "event" | "db"; startAt: string }>>();
  for (const event of data.data?.events ?? []) {
    const key = event.startAt.slice(0, 10);
    byDate.set(key, [
      ...(byDate.get(key) ?? []),
      { id: event.id, title: event.title, kind: "event", startAt: event.startAt },
    ]);
  }
  for (const item of data.data?.items ?? []) {
    const key = item.startAt.slice(0, 10);
    byDate.set(key, [
      ...(byDate.get(key) ?? []),
      { id: item.id, title: item.title, kind: "db", startAt: item.startAt },
    ]);
  }
  async function createEvent() {
    try {
      await api.post(`/api/workspaces/${props.workspaceId}/calendar/events`, {
        title,
        description,
        startAt: new Date(startAt).toISOString(),
        endAt: new Date(endAt || startAt).toISOString(),
        allDay: false,
      });
      setModal(false);
      setTitle("");
      setDescription("");
      setStartAt("");
      setEndAt("");
      await data.reload();
      notify("Evento criado.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>Calendário</h1>
          <p className="page-subtitle">
            Eventos locais, registros de databases com datas e conexões Google/Microsoft (sandbox).
          </p>
        </div>
        <div className="row">
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Mês anterior"
            onClick={() => setCursor(new Date(year, month - 1, 1))}
          >
            <Icon name="chevron-left" size={14} />
          </button>
          <strong>{cursor.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}</strong>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Próximo mês"
            onClick={() => setCursor(new Date(year, month + 1, 1))}
          >
            <Icon name="chevron-right" size={14} />
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setModal(true)}>
            <Icon name="plus" size={14} /> Evento
          </button>
          <a
            className="btn btn-sm"
            href={`/api/workspaces/${props.workspaceId}/calendar.ics`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Exportar .ics
          </a>
        </div>
      </div>
      {data.error ? <ErrorBanner message={data.error} /> : null}
      <div className="calendar-grid" role="grid" aria-label="Calendário mensal">
        {["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"].map((day) => (
          <div key={day} className="calendar-weekday">
            {day}
          </div>
        ))}
        {cells.map((date) => {
          const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
          return (
            <div key={iso} className={`calendar-cell${date.getMonth() === month ? "" : " other-month"}`}>
              <div>{date.getDate()}</div>
              {(byDate.get(iso) ?? []).map((entry) => (
                <button
                  key={`${entry.kind}:${entry.id}`}
                  type="button"
                  className={`calendar-event${entry.kind === "db" ? " event-db" : ""}`}
                  title={entry.title}
                  onClick={() => {
                    if (entry.kind === "event") {
                      if (window.confirm(`Excluir evento "${entry.title}"?`))
                        void api.delete(`/api/calendar/events/${entry.id}`).then(() => data.reload());
                    } else {
                      void data.reload();
                    }
                  }}
                >
                  {entry.title}
                </button>
              ))}
            </div>
          );
        })}
      </div>
      <p className="small" style={{ marginTop: 10 }}>
        Conexões de calendário:{" "}
        {(data.data?.connections ?? []).map((connection) => `${connection.name} (${connection.status})`).join(", ") ||
          "nenhuma - conecte Google Calendar ou Microsoft 365 em Configurações, aba Integrações (modo sandbox sem credenciais)."}{" "}
        Itens verdes vêm de databases; clique para detalhes.
      </p>
      {modal ? (
        <Modal
          title="Novo evento"
          onClose={() => setModal(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setModal(false)}>
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!title.trim() || !startAt}
                onClick={() => void createEvent()}
              >
                Criar evento
              </button>
            </>
          }
        >
          <div className="field">
            <label className="label" htmlFor="cal-title">
              Título
            </label>
            <input id="cal-title" className="input" value={title} onChange={(event) => setTitle(event.target.value)} />
          </div>
          <div className="field">
            <label className="label" htmlFor="cal-start">
              Início
            </label>
            <input
              id="cal-start"
              className="input"
              type="datetime-local"
              value={startAt}
              onChange={(event) => setStartAt(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="cal-end">
              Fim
            </label>
            <input
              id="cal-end"
              className="input"
              type="datetime-local"
              value={endAt}
              onChange={(event) => setEndAt(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="cal-desc">
              Descrição
            </label>
            <textarea
              id="cal-desc"
              className="textarea"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
