import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { buildWorkspaceAccessMap, requirePageAccess, requireWorkspaceMember } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId } from "../lib/ids";
import { encryptSecret } from "../lib/secrets";
import {
  generateAiCompletion,
  getAiUsageSummary,
  resolveAiConfig,
  retrieveAccessibleContext,
} from "../services/aiService";
import type { RecordRow } from "../services/databaseService";
import { computeSourceRows, validateRecordInput } from "../services/databaseService";
import { createPage, rebuildPageDerivedData } from "../services/pageService";

const AI_PROVIDERS = ["slack", "google_drive", "github", "gmail", "microsoft_365", "calendar"] as const;

/** Deterministic sandbox documents for AI connectors (adapters would call each provider's API in live mode). */
export function connectorSandboxDocuments(provider: string, query: string): Array<{ title: string; content: string }> {
  const q = query.toLowerCase();
  const fixtures: Record<string, Array<{ title: string; content: string; keywords: string[] }>> = {
    slack: [
      {
        title: "#produto — decisão de roadmap",
        content: "O time aprovou o roadmap do Q3 com foco em colaboração em tempo real e busca unificada.",
        keywords: ["roadmap", "produto", "q3", "colaboração"],
      },
      {
        title: "#engenharia — incidente 42",
        content: "Postmortem do incidente 42: latência de webhooks corrigida com retentativas e DLQ.",
        keywords: ["incidente", "webhook", "latência"],
      },
    ],
    google_drive: [
      {
        title: "Planejamento Anual 2026",
        content: "Documento de planejamento anual com metas de produto, receita e contratações.",
        keywords: ["planejamento", "metas", "2026", "anual"],
      },
    ],
    github: [
      {
        title: "Issue #128 — Editor de blocos",
        content: "Implementar menu slash, arrastar e soltar e blocos sincronizados no editor.",
        keywords: ["issue", "editor", "blocos", "slash"],
      },
    ],
    gmail: [
      {
        title: "Contrato fornecedor — renovação",
        content: "E-mail sobre renovação de contrato do fornecedor com prazo em 30 dias e reajuste de 4%.",
        keywords: ["contrato", "fornecedor", "renovação", "email"],
      },
    ],
    microsoft_365: [
      {
        title: "Teams — reunião de diretoria",
        content: "Ata da reunião de diretoria: orçamento aprovado para expansão e contratação de 5 engenheiros.",
        keywords: ["diretoria", "orçamento", "contratação"],
      },
    ],
    calendar: [
      {
        title: "Agenda — revisão trimestral",
        content: "Reunião de revisão trimestral na sexta-feira às 14h com toda a liderança.",
        keywords: ["agenda", "reunião", "trimestral", "sexta"],
      },
    ],
  };
  const entries = fixtures[provider] ?? [];
  return entries
    .filter(
      (entry) =>
        q === "" ||
        entry.keywords.some((keyword) => q.includes(keyword) || keyword.includes(q)) ||
        entry.title.toLowerCase().includes(q) ||
        entry.content.toLowerCase().includes(q),
    )
    .map((entry) => ({ title: entry.title, content: entry.content }));
}

export function registerAiRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;

  async function requireAiMember(workspaceId: string, userId: string) {
    const { workspace, membership } = await requireWorkspaceMember(db, workspaceId, userId);
    if (membership.role === "guest" || membership.role === "restricted")
      throw errors.forbidden("Guests e membros restritos não usam IA neste workspace");
    const policy = await db.query<{ settings: Record<string, unknown> }>(
      "SELECT settings FROM ai_policies WHERE workspace_id = $1",
      [workspaceId],
    );
    if (policy.rows[0]?.settings.enabled === false)
      throw errors.forbidden("Recursos de IA desabilitados neste workspace");
    return { workspace, membership, policy: policy.rows[0]?.settings ?? {} };
  }

  async function aiConfigView(wid: string) {
    const runtime = await resolveAiConfig(db, config, wid);
    return {
      provider: runtime.provider,
      model: runtime.model || null,
      baseUrl: runtime.baseUrl,
      hasApiKey: Boolean(runtime.apiKey),
      configured: runtime.configured && runtime.provider !== "none",
      source: runtime.source,
      freeUnlimited: true,
      optional: true,
    };
  }

  app.get("/api/workspaces/:wid/ai/config", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    return { config: await aiConfigView(wid) };
  });

  app.put("/api/workspaces/:wid/ai/config", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { workspace, membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) throw errors.forbidden("Somente owner/admin configura IA");
    const input = z
      .object({
        provider: z.enum(["none", "openai", "anthropic", "ollama"]),
        apiKey: z.string().max(500).nullable().optional(),
        baseUrl: z.string().trim().max(500).nullable().optional(),
        model: z.string().trim().max(120).nullable().optional(),
      })
      .parse(request.body);
    const previous = (workspace.settings?.aiConfig ?? {}) as {
      apiKeyEnc?: string | null;
      baseUrl?: string | null;
      model?: string | null;
    };
    let apiKeyEnc: string | null = previous.apiKeyEnc ?? null;
    if (input.apiKey === null || input.apiKey === "") apiKeyEnc = null;
    else if (typeof input.apiKey === "string" && input.apiKey.trim()) {
      apiKeyEnc = encryptSecret(config.signingSecret, input.apiKey.trim());
    }
    const baseUrl = input.baseUrl?.trim() || null;
    const model = input.model?.trim() || null;
    if ((input.provider === "openai" || input.provider === "anthropic") && !apiKeyEnc) {
      throw errors.validation("Informe a chave de API para o provedor selecionado.");
    }
    if (input.provider === "ollama" && !baseUrl) {
      throw errors.validation("Informe a URL base do Ollama (ex.: http://localhost:11434).");
    }
    const nextSettings = {
      ...workspace.settings,
      aiConfig: {
        provider: input.provider,
        apiKeyEnc: input.provider === "none" ? null : apiKeyEnc,
        baseUrl: input.provider === "none" ? null : baseUrl,
        model: input.provider === "none" ? null : model,
      },
    };
    await db.query("UPDATE workspaces SET settings = $2::jsonb, updated_at = now() WHERE id = $1", [
      wid,
      JSON.stringify(nextSettings),
    ]);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "ai.config_updated",
      resourceType: "workspace",
      resourceId: wid,
      metadata: { provider: input.provider, hasApiKey: Boolean(apiKeyEnc) },
    });
    return { config: await aiConfigView(wid) };
  });

  app.get("/api/workspaces/:wid/ai/status", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const usage = await getAiUsageSummary(db, wid);
    const policy = await db.query<{ settings: Record<string, unknown> }>(
      "SELECT settings FROM ai_policies WHERE workspace_id = $1",
      [wid],
    );
    const agents = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM ai_agents WHERE workspace_id = $1",
      [wid],
    );
    const connectors = await db.query<{ provider: string; status: string; name: string }>(
      "SELECT provider, status, name FROM ai_connectors WHERE workspace_id = $1",
      [wid],
    );
    const runtime = await resolveAiConfig(db, config, wid);
    return {
      provider: runtime.provider,
      model: runtime.model || null,
      liveProviderConfigured: runtime.configured && runtime.provider !== "none",
      configured: runtime.configured && runtime.provider !== "none",
      source: runtime.source,
      hasApiKey: Boolean(runtime.apiKey),
      freeUnlimited: true,
      usage,
      policy: {
        enabled: true,
        allowConnectedSearch: true,
        requireConsentForMeetingNotes: true,
        redactPii: true,
        ...(policy.rows[0]?.settings ?? {}),
      },
      agentsCount: Number(agents.rows[0]?.count ?? 0),
      connectors: connectors.rows,
    };
  });

  app.patch("/api/workspaces/:wid/ai/policies", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) throw errors.forbidden();
    const input = z
      .object({
        enabled: z.boolean().optional(),
        allowConnectedSearch: z.boolean().optional(),
        requireConsentForMeetingNotes: z.boolean().optional(),
        redactPii: z.boolean().optional(),
        agentIntersectionPolicy: z.boolean().optional(),
        allowedModels: z.array(z.string().max(60)).optional(),
      })
      .parse(request.body);
    const current = await db.query<{ settings: Record<string, unknown> }>(
      "SELECT settings FROM ai_policies WHERE workspace_id = $1",
      [wid],
    );
    const next = { ...(current.rows[0]?.settings ?? {}), ...input };
    await db.query(
      `INSERT INTO ai_policies (workspace_id, settings, updated_at) VALUES ($1, $2::jsonb, now())
       ON CONFLICT (workspace_id) DO UPDATE SET settings = EXCLUDED.settings, updated_at = now()`,
      [wid, JSON.stringify(next)],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "ai.policy_updated",
      resourceType: "workspace",
      resourceId: wid,
      metadata: { ...input },
    });
    return { policy: next };
  });

  // -------------------------------------------------------------------------
  // Writing assistance (FUN-099)
  // -------------------------------------------------------------------------
  app.post("/api/workspaces/:wid/ai/write", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireAiMember(wid, auth.userId);
    const input = z
      .object({
        action: z.enum(["improve", "fix", "summarize", "translate", "tone", "continue"]).default("improve"),
        text: z.string().min(1).max(20_000),
        tone: z.enum(["formal", "casual", "confiante", "amigável"]).optional(),
        language: z.string().max(40).optional(),
      })
      .parse(request.body);
    const instructionMap: Record<string, string> = {
      improve: "Melhore a clareza e concisão do texto a seguir, preservando o significado.",
      fix: "Corrija gramática, ortografia e pontuação do texto a seguir.",
      summarize: "Resuma o texto a seguir em até 3 frases.",
      translate: `Traduza o texto a seguir para ${input.language ?? "inglês"}.`,
      tone: `Reescreva o texto a seguir com tom ${input.tone ?? "formal"}.`,
      continue: "Continue escrevendo o texto a seguir de forma coerente.",
    };
    const result = await generateAiCompletion(db, config, {
      workspaceId: wid,
      userId: auth.userId,
      action: "writing",
      prompt: `${instructionMap[input.action]}\n\nTexto:\n${input.text}`,
      context: [],
    });
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "ai.writing_used",
      resourceType: "workspace",
      resourceId: wid,
      metadata: { mode: input.action },
    });
    return {
      text: result.text,
      action: input.action,
      provider: result.provider,
      model: result.model,
      freeUnlimited: true,
    };
  });

  // -------------------------------------------------------------------------
  // Chat / workspace Q&A with permission-aware retrieval (FUN-100)
  // -------------------------------------------------------------------------
  app.post("/api/workspaces/:wid/ai/chat", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireAiMember(wid, auth.userId);
    const input = z
      .object({
        sessionId: z.string().nullable().optional(),
        message: z.string().trim().min(1).max(8000),
        agentId: z.string().nullable().optional(),
        pageId: z.string().nullable().optional(),
        useConnectors: z.boolean().default(true),
      })
      .parse(request.body);

    let sessionId = input.sessionId ?? null;
    let agentId: string | null = null;
    let systemExtra = "";
    if (input.agentId) {
      const agentRow = await db.query<{
        id: string;
        name: string;
        instructions: string;
        enabled: boolean;
        tools: unknown[];
      }>("SELECT * FROM ai_agents WHERE id = $1 AND workspace_id = $2", [input.agentId, wid]);
      const agent = agentRow.rows[0];
      if (!agent) throw errors.notFound("Agente não encontrado");
      if (!agent.enabled) throw errors.validation("Agente pausado/desabilitado");
      agentId = agent.id;
      systemExtra = `Você é o agente "${agent.name}". Instruções: ${agent.instructions}`;
    }
    if (sessionId) {
      const session = await db.query("SELECT 1 FROM ai_sessions WHERE id = $1 AND workspace_id = $2 AND user_id = $3", [
        sessionId,
        wid,
        auth.userId,
      ]);
      if (!session.rows[0]) throw errors.notFound("Sessão não encontrada");
    } else {
      sessionId = newId("ais");
      await db.query(
        "INSERT INTO ai_sessions (id, workspace_id, agent_id, user_id, title, page_id) VALUES ($1, $2, $3, $4, $5, $6)",
        [sessionId, wid, agentId, auth.userId, input.message.slice(0, 60), input.pageId ?? null],
      );
      reply.code(201);
    }
    await db.query(
      "INSERT INTO ai_messages (id, workspace_id, session_id, role, content) VALUES ($1, $2, $3, 'user', $4)",
      [newId("aim"), wid, sessionId, input.message],
    );

    // Permission-aware retrieval: only pages visible to this principal (and, for custom agents, granted to the agent).
    let context = await retrieveAccessibleContext(db, {
      workspaceId: wid,
      auth,
      query: input.message,
      limit: 6,
    });
    const policyRow = await db.query<{ settings: Record<string, unknown> }>(
      "SELECT settings FROM ai_policies WHERE workspace_id = $1",
      [wid],
    );
    if (agentId) {
      const grants = await db.query<{ resource_id: string; level: string }>(
        "SELECT resource_id, level FROM acl WHERE workspace_id = $1 AND principal_kind = 'agent' AND principal_id = $2 AND denied = false",
        [wid, agentId],
      );
      const grantedIds = new Set(grants.rows.map((row) => row.resource_id));
      const userAccess = await buildWorkspaceAccessMap(db, { workspaceId: wid, auth });
      const intersect = policyRow.rows[0]?.settings.agentIntersectionPolicy === true;
      context = context.filter(
        (item) => grantedIds.has(item.id) && (!intersect || (userAccess.levels.get(item.id) ?? "none") !== "none"),
      );
    }
    if (input.useConnectors && !agentId) {
      const connectors = await db.query<{ provider: string; status: string }>(
        "SELECT provider, status FROM ai_connectors WHERE workspace_id = $1 AND status IN ('connected','sandbox')",
        [wid],
      );
      for (const connector of connectors.rows) {
        for (const doc of connectorSandboxDocuments(connector.provider, input.message)) {
          context.push({
            id: `connector:${connector.provider}`,
            title: `[${connector.provider}] ${doc.title}`,
            content: doc.content,
            snippet: doc.content.slice(0, 160),
          });
        }
      }
    }
    const completion = await generateAiCompletion(db, config, {
      workspaceId: wid,
      userId: auth.userId,
      agentId,
      action: agentId ? "agent" : "chat",
      prompt: input.message,
      ...(systemExtra ? { system: systemExtra } : {}),
      context: context.map((item) => ({ id: item.id, title: item.title, content: item.content })),
    });
    const messageId = newId("aim");
    await db.query(
      "INSERT INTO ai_messages (id, workspace_id, session_id, role, content, citations) VALUES ($1, $2, $3, 'assistant', $4, $5::jsonb)",
      [messageId, wid, sessionId, completion.text, JSON.stringify(completion.citations)],
    );
    await db.query("UPDATE ai_sessions SET credits_used = credits_used + $2, updated_at = now() WHERE id = $1", [
      sessionId,
      completion.creditsUsed,
    ]);
    return {
      sessionId,
      message: {
        id: messageId,
        role: "assistant",
        content: completion.text,
        citations: completion.citations,
        createdAt: new Date().toISOString(),
      },
      citations: completion.citations,
      provider: completion.provider,
      model: completion.model,
      redacted: completion.redacted,
    };
  });

  app.get("/api/workspaces/:wid/ai/sessions", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const rows = await db.query<{
      id: string;
      agent_id: string | null;
      title: string;
      page_id: string | null;
      status: string;
      credits_used: number;
      created_at: string;
      updated_at: string;
    }>(
      "SELECT id, agent_id, title, page_id, status, credits_used, created_at, updated_at FROM ai_sessions WHERE workspace_id = $1 AND user_id = $2 ORDER BY updated_at DESC LIMIT 100",
      [wid, auth.userId],
    );
    return {
      sessions: rows.rows.map((row) => ({
        id: row.id,
        agentId: row.agent_id,
        title: row.title,
        pageId: row.page_id,
        status: row.status,
        usageUnits: row.credits_used,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    };
  });

  app.get("/api/ai/sessions/:sessionId/messages", async (request) => {
    const { sessionId } = z.object({ sessionId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const session = await db.query<{
      id: string;
      workspace_id: string;
      user_id: string | null;
      title: string;
      agent_id: string | null;
    }>("SELECT id, workspace_id, user_id, title, agent_id FROM ai_sessions WHERE id = $1", [sessionId]);
    const row = session.rows[0];
    if (!row) throw errors.notFound("Sessão não encontrada");
    await requireWorkspaceMember(db, row.workspace_id, auth.userId);
    if (row.user_id !== auth.userId) {
      const member = await db.query<{ role: string }>(
        "SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2",
        [row.workspace_id, auth.userId],
      );
      if (!["owner", "admin"].includes(member.rows[0]?.role ?? "")) throw errors.notFound("Sessão não encontrada");
    }
    const messages = await db.query<{
      id: string;
      role: string;
      content: string;
      citations: unknown[];
      created_at: string;
    }>(
      "SELECT id, role, content, citations, created_at FROM ai_messages WHERE session_id = $1 ORDER BY created_at ASC",
      [sessionId],
    );
    return {
      session: { id: row.id, title: row.title, agentId: row.agent_id },
      messages: messages.rows.map((msg) => ({
        id: msg.id,
        role: msg.role,
        content: msg.content,
        citations: msg.citations,
        createdAt: msg.created_at,
      })),
    };
  });

  app.delete("/api/ai/sessions/:sessionId", async (request) => {
    const { sessionId } = z.object({ sessionId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const result = await db.query<{ workspace_id: string; user_id: string | null }>(
      "SELECT workspace_id, user_id FROM ai_sessions WHERE id = $1",
      [sessionId],
    );
    if (!result.rows[0]) throw errors.notFound("Sessão não encontrada");
    await requireWorkspaceMember(db, result.rows[0].workspace_id, auth.userId);
    if (result.rows[0].user_id !== auth.userId) throw errors.forbidden();
    await db.query("DELETE FROM ai_sessions WHERE id = $1", [sessionId]);
    return { ok: true };
  });

  // Connected search (FUN-101)
  app.post("/api/workspaces/:wid/ai/search", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireAiMember(wid, auth.userId);
    const input = z
      .object({
        query: z.string().trim().min(1).max(500),
        limit: z.number().int().min(1).max(20).default(6),
      })
      .parse(request.body);
    const policyRow = await db.query<{ settings: Record<string, unknown> }>(
      "SELECT settings FROM ai_policies WHERE workspace_id = $1",
      [wid],
    );
    const connectorsEnabled = policyRow.rows[0]?.settings.allowConnectedSearch !== false;
    const context = await retrieveAccessibleContext(db, {
      workspaceId: wid,
      auth,
      query: input.query,
      limit: input.limit,
    });
    if (connectorsEnabled) {
      const connectors = await db.query<{ provider: string; status: string }>(
        "SELECT provider, status FROM ai_connectors WHERE workspace_id = $1 AND status IN ('connected','sandbox')",
        [wid],
      );
      for (const connector of connectors.rows) {
        for (const doc of connectorSandboxDocuments(connector.provider, input.query)) {
          context.push({
            id: `connector:${connector.provider}`,
            title: `[${connector.provider}] ${doc.title}`,
            content: doc.content,
            snippet: doc.content.slice(0, 160),
          });
        }
      }
    }
    const completion = await generateAiCompletion(db, config, {
      workspaceId: wid,
      userId: auth.userId,
      action: "connected_search",
      prompt: input.query,
      context: context.map((item) => ({ id: item.id, title: item.title, content: item.content })),
    });
    return {
      answer: completion.text,
      citations: completion.citations,
      sources: context.map((item) => ({
        id: item.id,
        title: item.title,
        snippet: item.snippet,
        connector: item.id.startsWith("connector:") ? item.id.split(":")[1] : null,
      })),
      provider: completion.provider,
    };
  });

  // -------------------------------------------------------------------------
  // AI Autofill (FUN-102)
  // -------------------------------------------------------------------------
  app.post("/api/records/:recordId/ai/autofill", async (request) => {
    const { recordId } = z.object({ recordId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const input = z
      .object({ property: z.string().min(1), instruction: z.string().max(1000).optional() })
      .parse(request.body);
    const recordRow = await db.query<RecordRow & { page_id: string | null }>(
      "SELECT * FROM records WHERE id = $1 AND deleted_at IS NULL",
      [recordId],
    );
    const record = recordRow.rows[0];
    if (!record) throw errors.notFound("Registro não encontrado");
    if (!record.page_id) throw errors.notFound("Registro sem página");
    await requirePageAccess(db, {
      workspaceId: record.workspace_id,
      auth,
      pageId: record.page_id,
      action: "edit_content",
    });
    const source = await computeSourceRows(db, record.workspace_id, record.data_source_id);
    await requireAiMember(record.workspace_id, auth.userId);
    const property = source.properties.find((item) => item.name === input.property || item.id === input.property);
    if (!property) throw errors.validation("Propriedade não encontrada");
    if (
      [
        "formula",
        "rollup",
        "created_time",
        "created_by",
        "last_edited_time",
        "last_edited_by",
        "unique_id",
        "relation",
      ].includes(property.type)
    ) {
      throw errors.validation("Tipo de propriedade não suportado para autofill");
    }
    const rendered = source.rendered.get(recordId) ?? record.properties;
    const prompt = [
      `Preencha a propriedade "${property.name}" (${property.type}) com base no contexto do registro.`,
      input.instruction ? `Instrução adicional: ${input.instruction}` : "",
      `Contexto do registro: ${JSON.stringify(rendered).slice(0, 4000)}`,
    ]
      .filter(Boolean)
      .join("\n");
    const completion = await generateAiCompletion(db, config, {
      workspaceId: record.workspace_id,
      userId: auth.userId,
      action: "autofill",
      prompt,
      propertyName: property.name,
      recordTitle: String(rendered[source.properties.find((item) => item.type === "title")?.name ?? "Name"] ?? ""),
    });
    let value: unknown = completion.text.trim();
    if (property.type === "number") {
      const parsed = Number(value);
      if (!Number.isFinite(parsed)) throw errors.validation("IA não retornou número válido");
      value = parsed;
    } else if (property.type === "select" || property.type === "status") {
      const options = Array.isArray(property.config.options)
        ? (property.config.options as Array<string | { name?: string }>).map((option) =>
            typeof option === "string" ? option : (option.name ?? ""),
          )
        : [];
      const matched =
        options.find((option) => option.toLowerCase() === String(value).toLowerCase()) ??
        options.find((option) => String(value).toLowerCase().includes(option.toLowerCase()));
      if (!matched)
        throw errors.validation(`Valor sugerido não corresponde às opções de "${property.name}"`, {
          suggestion: value,
          options,
        });
      value = matched;
    } else if (property.type === "checkbox") {
      value = /^(true|sim|yes|1)$/i.test(String(value));
    }
    const validated = await validateRecordInput(db, record.workspace_id, source.properties, {
      ...record.properties,
      [property.name]: value,
    });
    const nextProps = { ...record.properties, ...validated };
    await db.query("UPDATE records SET properties = $2::jsonb, updated_by = $3, updated_at = now() WHERE id = $1", [
      recordId,
      JSON.stringify(nextProps),
      auth.userId,
    ]);
    await recordAudit(db, {
      workspaceId: record.workspace_id,
      actorId: auth.userId,
      action: "ai.autofill_applied",
      resourceType: "record",
      resourceId: recordId,
      metadata: { property: property.name },
    });
    return {
      recordId,
      property: property.name,
      value,
      suggestion: completion.text,
      provider: completion.provider,
    };
  });

  // -------------------------------------------------------------------------
  // Meeting notes / Notetaker adapter (FUN-103)
  // -------------------------------------------------------------------------
  app.post("/api/workspaces/:wid/ai/meeting-notes", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { policy } = await requireAiMember(wid, auth.userId);
    const input = z
      .object({
        title: z.string().trim().min(1).max(200),
        transcript: z.string().max(100_000).optional(),
        audioBase64: z
          .string()
          .max(10 * 1024 * 1024)
          .optional(),
        consent: z.boolean().default(false),
        pageId: z.string().nullable().optional(),
      })
      .parse(request.body);
    if (policy.requireConsentForMeetingNotes !== false && !input.consent) {
      throw errors.validation("Consentimento explícito (consent=true) é obrigatório para gravação/transcrição");
    }
    if (!input.transcript && !input.audioBase64) throw errors.validation("Envie transcript ou audioBase64");
    const id = newId("mtg");
    // Sandbox transcriber adapter: deterministic stub text for audio uploads; live adapter would call speech-to-text.
    const transcript =
      input.transcript ??
      `Transcrição simulada (sandbox) do áudio de "${input.title}": reunião discutiu prazos, responsáveis e próximos passos. Ação: enviar resumo até sexta.`;
    const completion = await generateAiCompletion(db, config, {
      workspaceId: wid,
      userId: auth.userId,
      action: "meeting_notes",
      prompt: `Título: ${input.title}\n\nTranscrição:\n${transcript}`,
      context: [],
    });
    const summary = completion.text;
    const decisions = summary
      .split("\n")
      .filter((line) => line.startsWith("- "))
      .map((line) => line.slice(2));
    const page = await db.transaction(async (tx) =>
      createPage(tx, {
        workspaceId: wid,
        parentType: input.pageId ? "page" : "workspace",
        parentId: input.pageId ?? null,
        title: `Notas: ${input.title}`,
        icon: "🎙️",
        createdBy: auth.userId,
        blocks: [
          { type: "heading_2", content: {}, richText: [{ text: "Resumo" }] },
          ...summary
            .split("\n")
            .filter(Boolean)
            .map((line) => ({
              type: "paragraph",
              content: {},
              richText: [{ text: line.replace(/^#+\s*/, "") }],
            })),
          { type: "heading_2", content: {}, richText: [{ text: "Transcrição" }] },
          { type: "quote", content: {}, richText: [{ text: transcript.slice(0, 1900) }] },
        ],
      }),
    );
    await db.query(
      "INSERT INTO meeting_notes (id, workspace_id, title, page_id, status, transcript, summary, decisions, consent, created_by) VALUES ($1, $2, $3, $4, 'done', $5, $6, $7::jsonb, $8, $9)",
      [id, wid, input.title, page.id, transcript, summary, JSON.stringify(decisions), input.consent, auth.userId],
    );
    await rebuildPageDerivedData(db, page);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "ai.meeting_notes_created",
      resourceType: "meeting_note",
      resourceId: id,
      metadata: { consent: input.consent, pageId: page.id },
    });
    reply.code(201);
    return {
      meetingNote: {
        id,
        title: input.title,
        status: "done",
        transcript,
        summary,
        decisions,
        pageId: page.id,
        consent: input.consent,
      },
    };
  });

  app.get("/api/workspaces/:wid/ai/meeting-notes", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const rows = await db.query<{
      id: string;
      title: string;
      page_id: string | null;
      status: string;
      summary: string;
      decisions: unknown[];
      consent: boolean;
      created_at: string;
    }>(
      "SELECT id, title, page_id, status, summary, decisions, consent, created_at FROM meeting_notes WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 100",
      [wid],
    );
    return {
      meetingNotes: rows.rows.map((row) => ({
        id: row.id,
        title: row.title,
        pageId: row.page_id,
        status: row.status,
        summary: row.summary,
        decisions: row.decisions,
        consent: row.consent,
        createdAt: row.created_at,
      })),
    };
  });

  app.delete("/api/ai/meeting-notes/:noteId", async (request) => {
    const { noteId } = z.object({ noteId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const row = await db.query<{ workspace_id: string; created_by: string | null }>(
      "SELECT workspace_id, created_by FROM meeting_notes WHERE id = $1",
      [noteId],
    );
    if (!row.rows[0]) throw errors.notFound("Nota de reunião não encontrada");
    const { membership } = await requireWorkspaceMember(db, row.rows[0].workspace_id, auth.userId);
    if (row.rows[0].created_by !== auth.userId && !["owner", "admin"].includes(membership.role))
      throw errors.forbidden();
    await db.query("DELETE FROM meeting_notes WHERE id = $1", [noteId]);
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Custom agents, grants and sessions (FUN-104)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/ai/agents", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const rows = await db.query<{
      id: string;
      name: string;
      description: string;
      instructions: string;
      model: string;
      tools: unknown[];
      triggers: unknown[];
      enabled: boolean;
      credit_limit_monthly: number;
      share_level: string;
      created_by: string | null;
      created_at: string;
    }>(
      "SELECT id, name, description, instructions, model, tools, triggers, enabled, credit_limit_monthly, share_level, created_by, created_at FROM ai_agents WHERE workspace_id = $1 ORDER BY created_at DESC",
      [wid],
    );
    return {
      agents: rows.rows.map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        instructions: row.instructions,
        model: row.model,
        tools: row.tools,
        triggers: row.triggers,
        enabled: row.enabled,
        shareLevel: row.share_level,
        createdBy: row.created_by,
        createdAt: row.created_at,
      })),
    };
  });

  app.post("/api/workspaces/:wid/ai/agents", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (membership.role === "guest" || membership.role === "restricted") throw errors.forbidden();
    const input = z
      .object({
        name: z.string().trim().min(1).max(100),
        description: z.string().max(1000).default(""),
        instructions: z.string().max(10_000).default(""),
        model: z.string().max(80).default("stub"),
        tools: z.array(z.string().max(60)).default([]),
        triggers: z.array(z.string().max(60)).default([]),
        enabled: z.boolean().default(true),
        shareLevel: z.enum(["can_view", "can_edit", "full_access"]).default("can_view"),
      })
      .parse(request.body);
    const id = newId("agt");
    await db.query(
      "INSERT INTO ai_agents (id, workspace_id, name, description, instructions, model, tools, triggers, enabled, share_level, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11)",
      [
        id,
        wid,
        input.name,
        input.description,
        input.instructions,
        input.model,
        JSON.stringify(input.tools),
        JSON.stringify(input.triggers),
        input.enabled,
        input.shareLevel,
        auth.userId,
      ],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "ai.agent_created",
      resourceType: "agent",
      resourceId: id,
      metadata: { name: input.name },
    });
    reply.code(201);
    return { agent: { id, ...input } };
  });

  app.patch("/api/ai/agents/:agentId", async (request) => {
    const { agentId } = z.object({ agentId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const existing = await db.query<{ workspace_id: string; created_by: string | null }>(
      "SELECT workspace_id, created_by FROM ai_agents WHERE id = $1",
      [agentId],
    );
    if (!existing.rows[0]) throw errors.notFound("Agente não encontrado");
    const { membership } = await requireWorkspaceMember(db, existing.rows[0].workspace_id, auth.userId);
    if (!["owner", "admin"].includes(membership.role) && existing.rows[0].created_by !== auth.userId)
      throw errors.forbidden();
    const input = z
      .object({
        name: z.string().trim().min(1).max(100).optional(),
        description: z.string().max(1000).optional(),
        instructions: z.string().max(10_000).optional(),
        model: z.string().max(80).optional(),
        tools: z.array(z.string().max(60)).optional(),
        triggers: z.array(z.string().max(60)).optional(),
        enabled: z.boolean().optional(),
        shareLevel: z.enum(["can_view", "can_edit", "full_access"]).optional(),
      })
      .parse(request.body);
    await db.query(
      `UPDATE ai_agents SET name = COALESCE($2, name), description = COALESCE($3, description), instructions = COALESCE($4, instructions),
         model = COALESCE($5, model), tools = COALESCE($6::jsonb, tools), triggers = COALESCE($7::jsonb, triggers),
         enabled = COALESCE($8, enabled), share_level = COALESCE($9, share_level), updated_at = now() WHERE id = $1`,
      [
        agentId,
        input.name ?? null,
        input.description ?? null,
        input.instructions ?? null,
        input.model ?? null,
        input.tools ? JSON.stringify(input.tools) : null,
        input.triggers ? JSON.stringify(input.triggers) : null,
        input.enabled ?? null,
        input.shareLevel ?? null,
      ],
    );
    return { ok: true };
  });

  app.delete("/api/ai/agents/:agentId", async (request) => {
    const { agentId } = z.object({ agentId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const existing = await db.query<{ workspace_id: string; created_by: string | null }>(
      "SELECT workspace_id, created_by FROM ai_agents WHERE id = $1",
      [agentId],
    );
    if (!existing.rows[0]) throw errors.notFound("Agente não encontrado");
    const { membership } = await requireWorkspaceMember(db, existing.rows[0].workspace_id, auth.userId);
    if (!["owner", "admin"].includes(membership.role) && existing.rows[0].created_by !== auth.userId)
      throw errors.forbidden();
    await db.query("DELETE FROM acl WHERE workspace_id = $1 AND principal_kind = 'agent' AND principal_id = $2", [
      existing.rows[0].workspace_id,
      agentId,
    ]);
    await db.query("DELETE FROM ai_agents WHERE id = $1", [agentId]);
    return { ok: true };
  });

  app.get("/api/ai/agents/:agentId/grants", async (request) => {
    const { agentId } = z.object({ agentId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const existing = await db.query<{ workspace_id: string }>("SELECT workspace_id FROM ai_agents WHERE id = $1", [
      agentId,
    ]);
    if (!existing.rows[0]) throw errors.notFound("Agente não encontrado");
    await requireWorkspaceMember(db, existing.rows[0].workspace_id, auth.userId);
    const rows = await db.query<{
      id: string;
      resource_id: string;
      level: string;
      title: string | null;
    }>(
      `SELECT a.id, a.resource_id, a.level, p.title FROM acl a LEFT JOIN pages p ON p.id = a.resource_id
       WHERE a.workspace_id = $1 AND a.principal_kind = 'agent' AND a.principal_id = $2 AND a.denied = false`,
      [existing.rows[0].workspace_id, agentId],
    );
    return {
      grants: rows.rows.map((row) => ({
        id: row.id,
        pageId: row.resource_id,
        level: row.level,
        title: row.title,
      })),
    };
  });

  app.post("/api/ai/agents/:agentId/grants", async (request, reply) => {
    const { agentId } = z.object({ agentId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const existing = await db.query<{ workspace_id: string }>("SELECT workspace_id FROM ai_agents WHERE id = $1", [
      agentId,
    ]);
    if (!existing.rows[0]) throw errors.notFound("Agente não encontrado");
    const input = z
      .object({
        pageId: z.string(),
        level: z.enum(["view", "comment", "edit", "full"]).default("view"),
      })
      .parse(request.body);
    // Only a principal with full access on the page can grant it to an agent.
    await requirePageAccess(db, {
      workspaceId: existing.rows[0].workspace_id,
      auth,
      pageId: input.pageId,
      action: "share",
    });
    const id = newId("acl");
    await db.query(
      `INSERT INTO acl (id, workspace_id, resource_type, resource_id, principal_kind, principal_id, level, created_by)
       VALUES ($1, $2, 'page', $3, 'agent', $4, $5, $6)
       ON CONFLICT (resource_type, resource_id, principal_kind, principal_id) DO UPDATE SET level = EXCLUDED.level, denied = false`,
      [id, existing.rows[0].workspace_id, input.pageId, agentId, input.level, auth.userId],
    );
    await recordAudit(db, {
      workspaceId: existing.rows[0].workspace_id,
      actorId: auth.userId,
      action: "ai.agent_grant_added",
      resourceType: "agent",
      resourceId: agentId,
      metadata: { pageId: input.pageId, level: input.level },
    });
    reply.code(201);
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Skills (FUN-108)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/ai/skills", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const rows = await db.query<{
      id: string;
      name: string;
      description: string;
      instructions: string;
      files: unknown[];
      created_at: string;
    }>(
      "SELECT id, name, description, instructions, files, created_at FROM ai_skills WHERE workspace_id = $1 ORDER BY name",
      [wid],
    );
    return {
      skills: rows.rows.map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        instructions: row.instructions,
        files: row.files,
        createdAt: row.created_at,
      })),
    };
  });

  app.post("/api/workspaces/:wid/ai/skills", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (membership.role === "guest" || membership.role === "restricted") throw errors.forbidden();
    const input = z
      .object({
        name: z.string().trim().min(1).max(100),
        description: z.string().max(500).default(""),
        instructions: z.string().min(1).max(20_000),
        files: z
          .array(z.object({ name: z.string().max(200), content: z.string().max(50_000) }))
          .max(10)
          .default([]),
      })
      .parse(request.body);
    const id = newId("skl");
    await db.query(
      "INSERT INTO ai_skills (id, workspace_id, name, description, instructions, files, created_by) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)",
      [id, wid, input.name, input.description, input.instructions, JSON.stringify(input.files), auth.userId],
    );
    reply.code(201);
    return { skill: { id, ...input } };
  });

  app.patch("/api/ai/skills/:skillId", async (request) => {
    const { skillId } = z.object({ skillId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const row = await db.query<{ workspace_id: string }>("SELECT workspace_id FROM ai_skills WHERE id = $1", [skillId]);
    if (!row.rows[0]) throw errors.notFound("Skill não encontrada");
    const { membership } = await requireWorkspaceMember(db, row.rows[0].workspace_id, auth.userId);
    if (membership.role === "guest" || membership.role === "restricted") throw errors.forbidden();
    const input = z
      .object({
        name: z.string().trim().min(1).max(100).optional(),
        description: z.string().max(500).optional(),
        instructions: z.string().min(1).max(20_000).optional(),
        files: z
          .array(z.object({ name: z.string().max(200), content: z.string().max(50_000) }))
          .max(10)
          .optional(),
      })
      .parse(request.body);
    await db.query(
      "UPDATE ai_skills SET name = COALESCE($2, name), description = COALESCE($3, description), instructions = COALESCE($4, instructions), files = COALESCE($5::jsonb, files), updated_at = now() WHERE id = $1",
      [
        skillId,
        input.name ?? null,
        input.description ?? null,
        input.instructions ?? null,
        input.files ? JSON.stringify(input.files) : null,
      ],
    );
    return { ok: true };
  });

  app.delete("/api/ai/skills/:skillId", async (request) => {
    const { skillId } = z.object({ skillId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const row = await db.query<{ workspace_id: string }>("SELECT workspace_id FROM ai_skills WHERE id = $1", [skillId]);
    if (!row.rows[0]) throw errors.notFound("Skill não encontrada");
    const { membership } = await requireWorkspaceMember(db, row.rows[0].workspace_id, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) throw errors.forbidden();
    await db.query("DELETE FROM ai_skills WHERE id = $1", [skillId]);
    return { ok: true };
  });

  app.post("/api/ai/skills/:skillId/run", async (request) => {
    const { skillId } = z.object({ skillId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const row = await db.query<{
      id: string;
      workspace_id: string;
      name: string;
      instructions: string;
    }>("SELECT * FROM ai_skills WHERE id = $1", [skillId]);
    if (!row.rows[0]) throw errors.notFound("Skill não encontrada");
    await requireAiMember(row.rows[0].workspace_id, auth.userId);
    const input = z.object({ input: z.string().trim().min(1).max(5000) }).parse(request.body);
    const context = await retrieveAccessibleContext(db, {
      workspaceId: row.rows[0].workspace_id,
      auth,
      query: input.input,
      limit: 5,
    });
    const completion = await generateAiCompletion(db, config, {
      workspaceId: row.rows[0].workspace_id,
      userId: auth.userId,
      action: "skill",
      prompt: input.input,
      system: `Skill "${row.rows[0].name}": ${row.rows[0].instructions}`,
      context: context.map((item) => ({ id: item.id, title: item.title, content: item.content })),
    });
    return {
      output: completion.text,
      citations: completion.citations,
      skill: { id: row.rows[0].id, name: row.rows[0].name },
    };
  });

  // -------------------------------------------------------------------------
  // AI connectors (sandbox adapters; secrets come from env, never persisted) (FUN-106)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/ai/connectors", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const rows = await db.query<{
      id: string;
      provider: string;
      name: string;
      status: string;
      config: Record<string, unknown>;
      created_at: string;
    }>(
      "SELECT id, provider, name, status, config, created_at FROM ai_connectors WHERE workspace_id = $1 ORDER BY created_at",
      [wid],
    );
    return {
      connectors: rows.rows.map((row) => ({
        id: row.id,
        provider: row.provider,
        name: row.name,
        status: row.status,
        config: row.config,
        createdAt: row.created_at,
        liveMode: false,
      })),
    };
  });

  app.post("/api/workspaces/:wid/ai/connectors", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) throw errors.forbidden();
    const input = z
      .object({
        provider: z.enum(AI_PROVIDERS),
        name: z.string().trim().min(1).max(100),
        config: z.record(z.string(), z.string().max(200).or(z.number()).or(z.boolean())).default({}),
        connect: z.boolean().default(true),
      })
      .parse(request.body);
    if (Object.keys(input.config).some((key) => /token|secret|password|key/i.test(key))) {
      throw errors.validation(
        "Credenciais não podem ser persistidas em config; configure via variáveis de ambiente do adaptador",
      );
    }
    const id = newId("con");
    await db.query(
      "INSERT INTO ai_connectors (id, workspace_id, provider, name, status, config, created_by) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)",
      [
        id,
        wid,
        input.provider,
        input.name,
        input.connect ? "sandbox" : "disconnected",
        JSON.stringify(input.config),
        auth.userId,
      ],
    );
    reply.code(201);
    return {
      connector: {
        id,
        provider: input.provider,
        name: input.name,
        status: input.connect ? "sandbox" : "disconnected",
        config: input.config,
      },
    };
  });

  app.patch("/api/ai/connectors/:connectorId", async (request) => {
    const { connectorId } = z.object({ connectorId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const row = await db.query<{ workspace_id: string }>("SELECT workspace_id FROM ai_connectors WHERE id = $1", [
      connectorId,
    ]);
    if (!row.rows[0]) throw errors.notFound("Conector não encontrado");
    const { membership } = await requireWorkspaceMember(db, row.rows[0].workspace_id, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) throw errors.forbidden();
    const input = z
      .object({
        name: z.string().trim().min(1).max(100).optional(),
        status: z.enum(["connected", "disconnected", "sandbox"]).optional(),
      })
      .parse(request.body);
    await db.query(
      "UPDATE ai_connectors SET name = COALESCE($2, name), status = COALESCE($3, status), updated_at = now() WHERE id = $1",
      [connectorId, input.name ?? null, input.status ?? null],
    );
    return { ok: true };
  });

  app.delete("/api/ai/connectors/:connectorId", async (request) => {
    const { connectorId } = z.object({ connectorId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const row = await db.query<{ workspace_id: string }>("SELECT workspace_id FROM ai_connectors WHERE id = $1", [
      connectorId,
    ]);
    if (!row.rows[0]) throw errors.notFound("Conector não encontrado");
    const { membership } = await requireWorkspaceMember(db, row.rows[0].workspace_id, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) throw errors.forbidden();
    await db.query("DELETE FROM ai_connectors WHERE id = $1", [connectorId]);
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // External agents (FUN-105)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/ai/external-agents", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const rows = await db.query<{
      id: string;
      name: string;
      client_id: string;
      scopes: string[];
      status: string;
      last_seen_at: string | null;
      created_at: string;
    }>(
      "SELECT id, name, client_id, scopes, status, last_seen_at, created_at FROM external_agents WHERE workspace_id = $1 ORDER BY created_at DESC",
      [wid],
    );
    return {
      externalAgents: rows.rows.map((row) => ({
        id: row.id,
        name: row.name,
        clientId: row.client_id,
        scopes: row.scopes,
        status: row.status,
        lastSeenAt: row.last_seen_at,
        createdAt: row.created_at,
      })),
    };
  });

  app.post("/api/workspaces/:wid/ai/external-agents", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) throw errors.forbidden();
    const input = z
      .object({
        name: z.string().trim().min(1).max(100),
        scopes: z
          .array(z.enum(["read_content", "insert_content", "update_content", "read_comments", "insert_comments"]))
          .default(["read_content"]),
      })
      .parse(request.body);
    const id = newId("ext");
    const clientId = newId("extcli");
    // External agents authenticate through the MCP/API gateway with a token created separately by an admin.
    await db.query(
      "INSERT INTO external_agents (id, workspace_id, name, client_id, scopes) VALUES ($1, $2, $3, $4, $5::jsonb)",
      [id, wid, input.name, clientId, JSON.stringify(input.scopes)],
    );
    reply.code(201);
    return {
      externalAgent: { id, name: input.name, clientId, scopes: input.scopes, status: "active" },
    };
  });

  app.delete("/api/ai/external-agents/:agentId", async (request) => {
    const { agentId } = z.object({ agentId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const row = await db.query<{ workspace_id: string }>("SELECT workspace_id FROM external_agents WHERE id = $1", [
      agentId,
    ]);
    if (!row.rows[0]) throw errors.notFound("Agente externo não encontrado");
    const { membership } = await requireWorkspaceMember(db, row.rows[0].workspace_id, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) throw errors.forbidden();
    await db.query("DELETE FROM external_agents WHERE id = $1", [agentId]);
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // AI usage (free/unlimited, informational only)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/ai/usage", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const usage = await getAiUsageSummary(db, wid);
    const bySession = await db.query<{
      id: string;
      title: string;
      credits_used: number;
      created_at: string;
    }>(
      "SELECT id, title, credits_used, created_at FROM ai_sessions WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 20",
      [wid],
    );
    return {
      ...usage,
      freeUnlimited: true,
      message: "Uso de IA é gratuito e ilimitado na edição open source.",
      sessions: bySession.rows.map((row) => ({
        id: row.id,
        title: row.title,
        units: row.credits_used,
        createdAt: row.created_at,
      })),
    };
  });
}
