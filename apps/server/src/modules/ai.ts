import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import {
  assertPageUnlocked,
  buildWorkspaceAccessMap,
  requirePageAccess,
  requirePageView,
  requireWorkspaceMember,
} from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId } from "../lib/ids";
import { encryptSecret } from "../lib/secrets";
import {
  generateAiCompletion,
  getAiUsageSummary,
  PAGE_EDIT_SYSTEM_PROMPT,
  resolveAiConfig,
  resolveTranscriptionConfig,
  retrieveAccessibleContext,
  transcribeAudio,
} from "../services/aiService";
import type { RecordRow } from "../services/databaseService";
import { computeSourceRows, validateRecordInput } from "../services/databaseService";
import {
  getOAuthAccessToken,
  OAUTH_PROVIDERS,
  type OAuthProvider,
  oauthProviderConfigured,
  workspaceHasOAuthConnection,
} from "../services/oauthProviders";
import {
  blocksToSearchContent,
  createPage,
  getPageRow,
  listBlocksFlat,
  rebuildPageDerivedData,
} from "../services/pageService";

const AI_PROVIDERS = ["google_drive", "github", "gmail", "calendar"] as const;

const AI_PROVIDER_INFO: Record<(typeof AI_PROVIDERS)[number], { label: string; envVars: string[] }> = {
  google_drive: {
    label: "Google Drive",
    envVars: ["LUME_GOOGLE_CLIENT_ID", "LUME_GOOGLE_CLIENT_SECRET"],
  },
  github: { label: "GitHub", envVars: ["LUME_GITHUB_CLIENT_ID", "LUME_GITHUB_CLIENT_SECRET"] },
  gmail: {
    label: "Gmail",
    envVars: ["LUME_GOOGLE_CLIENT_ID", "LUME_GOOGLE_CLIENT_SECRET"],
  },
  calendar: {
    label: "Google Calendar",
    envVars: ["LUME_GOOGLE_CLIENT_ID", "LUME_GOOGLE_CLIENT_SECRET"],
  },
};

function aiOAuthProvider(provider: string): OAuthProvider | null {
  if (provider === "github") return "github";
  if (provider === "google_drive" || provider === "gmail" || provider === "calendar") return "google";
  return null;
}

export function registerAiRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;

  async function connectorConfigured(provider: string, workspaceId: string): Promise<boolean> {
    const oauthProvider = aiOAuthProvider(provider);
    if (!oauthProvider || !OAUTH_PROVIDERS.includes(oauthProvider)) return false;
    if (!oauthProviderConfigured(config, oauthProvider)) return false;
    return workspaceHasOAuthConnection(db, workspaceId, oauthProvider);
  }

  /** Retrieves connector documents from the live provider using workspace OAuth connections. */
  async function connectorDocuments(
    provider: string,
    workspaceId: string,
    userId: string,
    query: string,
  ): Promise<Array<{ title: string; content: string }>> {
    const oauthProvider = aiOAuthProvider(provider);
    if (!oauthProvider) return [];
    try {
      const oauth = await getOAuthAccessToken(db, config, oauthProvider, workspaceId, userId);
      if (!oauth) return [];
      const token = oauth.accessToken;
      if (provider === "github") {
        const base = config.githubApiUrl.replace(/\/+$/, "");
        const response = await fetch(`${base}/search/issues?q=${encodeURIComponent(query)}&per_page=3`, {
          headers: {
            authorization: `Bearer ${token}`,
            accept: "application/vnd.github+json",
            "user-agent": "Lume-Workspace",
          },
          signal: AbortSignal.timeout(8000),
        });
        if (response.ok) {
          const data = (await response.json()) as {
            items?: Array<{ title?: string; body?: string | null; html_url?: string; number?: number }>;
          };
          return (data.items ?? []).slice(0, 3).map((item) => ({
            title: `#${item.number ?? ""} ${item.title ?? "GitHub item"}`.trim(),
            content: `${item.body ?? ""}\n${item.html_url ?? ""}`.trim(),
          }));
        }
      }
      if (provider === "google_drive") {
        const safeQuery = query.replace(/'/g, "");
        const response = await fetch(
          `https://www.googleapis.com/drive/v3/files?pageSize=3&fields=files(id,name,mimeType,description)&q=${encodeURIComponent(`name contains '${safeQuery}' or fullText contains '${safeQuery}'`)}`,
          { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) },
        );
        if (response.ok) {
          const data = (await response.json()) as {
            files?: Array<{ name?: string; mimeType?: string; description?: string }>;
          };
          return (data.files ?? []).slice(0, 3).map((item) => ({
            title: item.name ?? "Google Drive file",
            content: `${item.mimeType ?? ""} ${item.description ?? ""}`.trim(),
          }));
        }
      }
      if (provider === "gmail") {
        const gmailBase = config.googleGmailApiUrl.replace(/\/+$/, "");
        const response = await fetch(`${gmailBase}/users/me/messages?maxResults=3&q=${encodeURIComponent(query)}`, {
          headers: { authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(8000),
        });
        if (response.ok) {
          const list = (await response.json()) as { messages?: Array<{ id: string }> };
          const docs: Array<{ title: string; content: string }> = [];
          for (const item of (list.messages ?? []).slice(0, 3)) {
            const msg = await fetch(
              `${gmailBase}/users/me/messages/${item.id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From`,
              { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) },
            );
            if (!msg.ok) continue;
            const detail = (await msg.json()) as {
              snippet?: string;
              payload?: { headers?: Array<{ name?: string; value?: string }> };
            };
            const subject = detail.payload?.headers?.find((h) => h.name === "Subject")?.value ?? "Email";
            docs.push({ title: subject, content: detail.snippet ?? "" });
          }
          if (docs.length > 0) return docs;
        }
      }
      if (provider === "calendar") {
        const calendarBase = config.googleCalendarApiUrl.replace(/\/+$/, "");
        const response = await fetch(
          `${calendarBase}/calendars/primary/events?maxResults=3&q=${encodeURIComponent(query)}&singleEvents=true&orderBy=startTime&timeMin=${encodeURIComponent(new Date().toISOString())}`,
          { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) },
        );
        if (response.ok) {
          const data = (await response.json()) as {
            items?: Array<{ summary?: string; description?: string; start?: { dateTime?: string; date?: string } }>;
          };
          return (data.items ?? []).slice(0, 3).map((item) => ({
            title: item.summary ?? "Calendar event",
            content: `${item.start?.dateTime ?? item.start?.date ?? ""} ${item.description ?? ""}`.trim(),
          }));
        }
      }
    } catch {
      // Provider errors yield no connector results.
    }
    return [];
  }

  async function requireAiMember(workspaceId: string, userId: string) {
    const { workspace, membership } = await requireWorkspaceMember(db, workspaceId, userId);
    if (membership.role === "guest" || membership.role === "restricted")
      throw errors.forbidden("Guests and restricted members cannot use AI in this workspace");
    const policy = await db.query<{ settings: Record<string, unknown> }>(
      "SELECT settings FROM ai_policies WHERE workspace_id = $1",
      [workspaceId],
    );
    if (policy.rows[0]?.settings.enabled === false)
      throw errors.forbidden("AI features are disabled in this workspace");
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
      optional: true,
    };
  }

  async function transcriptionConfigView(wid: string) {
    const runtime = await resolveTranscriptionConfig(db, config, wid);
    return {
      provider: runtime.provider,
      model: runtime.provider === "none" ? null : runtime.model || null,
      baseUrl: runtime.baseUrl,
      hasApiKey: Boolean(runtime.apiKey),
      configured: runtime.configured && runtime.provider !== "none",
      source: runtime.source,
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
    if (!["owner", "admin"].includes(membership.role)) throw errors.forbidden("Only owner/admin can configure AI");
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
      throw errors.validation("Provide the API key for the selected provider.");
    }
    if (input.provider === "ollama" && !baseUrl) {
      throw errors.validation("Provide the Ollama base URL (e.g. http://localhost:11434).");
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

  app.get("/api/workspaces/:wid/ai/transcription-config", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    return { config: await transcriptionConfigView(wid) };
  });

  app.put("/api/workspaces/:wid/ai/transcription-config", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { workspace, membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) {
      throw errors.forbidden("Only owner/admin can configure audio transcription");
    }
    const input = z
      .object({
        provider: z.enum(["none", "openai"]),
        apiKey: z.string().max(500).nullable().optional(),
        baseUrl: z.string().trim().max(500).nullable().optional(),
        model: z.string().trim().max(120).nullable().optional(),
      })
      .parse(request.body);
    const previous = (workspace.settings?.transcriptionConfig ?? {}) as {
      apiKeyEnc?: string | null;
    };
    let apiKeyEnc: string | null = previous.apiKeyEnc ?? null;
    if (input.apiKey === null || input.apiKey === "") apiKeyEnc = null;
    else if (typeof input.apiKey === "string" && input.apiKey.trim()) {
      apiKeyEnc = encryptSecret(config.signingSecret, input.apiKey.trim());
    }
    let baseUrl = input.baseUrl?.trim() || null;
    if (baseUrl) {
      try {
        const parsed = new URL(baseUrl);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("unsupported protocol");
      } catch {
        throw errors.validation("Transcription base URL must be a valid http(s) URL.");
      }
      baseUrl = baseUrl.replace(/\/+$/, "");
    }
    const model = input.model?.trim() || null;
    if (input.provider === "openai" && !apiKeyEnc && !baseUrl) {
      throw errors.validation("Provide the API key or a base URL for the transcription provider.");
    }
    const nextSettings = {
      ...workspace.settings,
      transcriptionConfig: {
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
      action: "ai.transcription_config_updated",
      resourceType: "workspace",
      resourceId: wid,
      metadata: { provider: input.provider, hasApiKey: Boolean(apiKeyEnc && input.provider !== "none") },
    });
    return { config: await transcriptionConfigView(wid) };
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
    const transcriptionRuntime = await resolveTranscriptionConfig(db, config, wid);
    return {
      provider: runtime.provider,
      model: runtime.model || null,
      liveProviderConfigured: runtime.configured && runtime.provider !== "none",
      configured: runtime.configured && runtime.provider !== "none",
      source: runtime.source,
      hasApiKey: Boolean(runtime.apiKey),
      transcription: {
        provider: transcriptionRuntime.provider,
        model: transcriptionRuntime.provider === "none" ? null : transcriptionRuntime.model || null,
        configured: transcriptionRuntime.configured && transcriptionRuntime.provider !== "none",
        source: transcriptionRuntime.source,
      },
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
        action: z
          .enum(["improve", "fix", "summarize", "translate", "tone", "continue", "explain", "reformat", "custom"])
          .default("improve"),
        text: z.string().max(60_000),
        tone: z.enum(["formal", "casual", "confident", "friendly"]).optional(),
        language: z.string().max(40).optional(),
        instruction: z.string().trim().min(1).max(2000).optional(),
      })
      .parse(request.body);
    if (input.action === "custom" && !input.instruction) {
      throw errors.validation("Provide an instruction for the custom AI action.");
    }
    if (input.action !== "custom" && !input.text.trim()) {
      throw errors.validation("Provide text for the AI action.");
    }
    const toneLabel = input.tone ?? "formal";
    const instructionMap: Record<string, string> = {
      improve: "Improve the clarity and conciseness of the following text while preserving the meaning.",
      fix: "Fix the grammar, spelling and punctuation of the following text.",
      summarize: "Summarize the following text in at most 3 sentences.",
      translate: `Translate the following text to ${input.language ?? "English"}.`,
      tone: `Rewrite the following text in a ${toneLabel} tone.`,
      continue: "Continue writing the following text coherently.",
      explain: "Explain the following text clearly and concisely.",
      reformat:
        "Reformat the following text so it is clean, well-structured and easy to read while preserving the meaning.",
      custom: input.instruction ?? "",
    };
    const result = await generateAiCompletion(db, config, {
      workspaceId: wid,
      userId: auth.userId,
      action: "writing",
      prompt: `${instructionMap[input.action]}\nReturn only the resulting text.\n\nText:\n${input.text}`,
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
        message: z.string().trim().min(1).max(20_000),
        agentId: z.string().nullable().optional(),
        pageId: z.string().nullable().optional(),
        useConnectors: z.boolean().default(true),
        mode: z.enum(["chat", "page_edit"]).default("chat"),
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
      if (!agent) throw errors.notFound("Agent not found");
      if (!agent.enabled) throw errors.validation("Agent is paused/disabled");
      agentId = agent.id;
      systemExtra = `You are the agent "${agent.name}". Instructions: ${agent.instructions}`;
    }
    if (input.mode === "page_edit") {
      systemExtra = [systemExtra, PAGE_EDIT_SYSTEM_PROMPT].filter(Boolean).join("\n\n");
    }
    let history: Array<{ role: "user" | "assistant"; content: string }> = [];
    if (sessionId) {
      const session = await db.query("SELECT 1 FROM ai_sessions WHERE id = $1 AND workspace_id = $2 AND user_id = $3", [
        sessionId,
        wid,
        auth.userId,
      ]);
      if (!session.rows[0]) throw errors.notFound("Session not found");
      const previousMessages = await db.query<{ role: string; content: string }>(
        "SELECT role, content FROM ai_messages WHERE session_id = $1 AND role IN ('user', 'assistant') ORDER BY created_at DESC, id DESC LIMIT 8",
        [sessionId],
      );
      history = previousMessages.rows.reverse().map((row) => ({
        role: row.role === "assistant" ? ("assistant" as const) : ("user" as const),
        content: row.content.slice(0, 16_000),
      }));
      while (history[0]?.role === "assistant") history.shift();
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
    if (input.pageId) {
      const page = await getPageRow(db, input.pageId);
      if (page.workspace_id !== wid) throw errors.notFound("Page not found");
      await requirePageView(db, { workspaceId: wid, auth, pageId: page.id });
      const pageBlocks = await listBlocksFlat(db, page.id);
      const pageBody = blocksToSearchContent(pageBlocks, 500_000);
      const pageTitle = page.title || "Untitled page";
      const pageContent = [`Page title: ${pageTitle}`, pageBody].filter(Boolean).join("\n");
      context = [
        {
          id: page.id,
          title: pageTitle,
          content: pageContent,
          snippet: pageContent.slice(0, 160),
        },
        ...context.filter((item) => item.id !== page.id),
      ];
    }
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
        "SELECT provider, status FROM ai_connectors WHERE workspace_id = $1 AND status = 'connected'",
        [wid],
      );
      for (const connector of connectors.rows) {
        for (const doc of await connectorDocuments(connector.provider, wid, auth.userId, input.message)) {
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
      history,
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
    if (!row) throw errors.notFound("Session not found");
    await requireWorkspaceMember(db, row.workspace_id, auth.userId);
    if (row.user_id !== auth.userId) {
      const member = await db.query<{ role: string }>(
        "SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2",
        [row.workspace_id, auth.userId],
      );
      if (!["owner", "admin"].includes(member.rows[0]?.role ?? "")) throw errors.notFound("Session not found");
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
    if (!result.rows[0]) throw errors.notFound("Session not found");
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
        "SELECT provider, status FROM ai_connectors WHERE workspace_id = $1 AND status = 'connected'",
        [wid],
      );
      for (const connector of connectors.rows) {
        for (const doc of await connectorDocuments(connector.provider, wid, auth.userId, input.query)) {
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
    if (!record) throw errors.notFound("Record not found");
    if (!record.page_id) throw errors.notFound("Record has no page");
    const access = await requirePageAccess(db, {
      workspaceId: record.workspace_id,
      auth,
      pageId: record.page_id,
      action: "edit_content",
    });
    assertPageUnlocked(access);
    const source = await computeSourceRows(db, record.workspace_id, record.data_source_id);
    await requireAiMember(record.workspace_id, auth.userId);
    const property = source.properties.find((item) => item.name === input.property || item.id === input.property);
    if (!property) throw errors.validation("Property not found");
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
      throw errors.validation("Property type not supported for autofill");
    }
    const rendered = source.rendered.get(recordId) ?? record.properties;
    const prompt = [
      `Fill the property "${property.name}" (${property.type}) based on the record context.`,
      input.instruction ? `Additional instruction: ${input.instruction}` : "",
      `Record context: ${JSON.stringify(rendered).slice(0, 4000)}`,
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
      if (!Number.isFinite(parsed)) throw errors.validation("AI did not return a valid number");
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
        throw errors.validation(`Suggested value does not match the options for "${property.name}"`, {
          suggestion: value,
          options,
        });
      value = matched;
    } else if (property.type === "checkbox") {
      value = /^(true|yes|1)$/i.test(String(value));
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
          .max(20 * 1024 * 1024)
          .optional(),
        audioMimeType: z.string().max(120).optional(),
        consent: z.boolean().default(false),
        pageId: z.string().nullable().optional(),
      })
      .parse(request.body);
    if (policy.requireConsentForMeetingNotes !== false && !input.consent) {
      throw errors.validation("Explicit consent (consent=true) is required for recording/transcription");
    }
    if (!input.transcript?.trim() && !input.audioBase64) throw errors.validation("Send transcript or audioBase64");
    if (input.pageId) {
      const parent = await getPageRow(db, input.pageId);
      if (parent.workspace_id !== wid) throw errors.notFound("Page not found");
      const parentAccess = await requirePageAccess(db, {
        workspaceId: wid,
        auth,
        pageId: parent.id,
        action: "edit_content",
      });
      assertPageUnlocked(parentAccess);
    }
    const id = newId("mtg");
    const transcript = input.transcript?.trim()
      ? input.transcript.trim()
      : (
          await transcribeAudio(db, config, wid, {
            audioBase64: input.audioBase64!,
            audioMimeType: input.audioMimeType ?? null,
            title: input.title,
          })
        ).transcript;
    const completion = await generateAiCompletion(db, config, {
      workspaceId: wid,
      userId: auth.userId,
      action: "meeting_notes",
      prompt: `Title: ${input.title}\n\nTranscript:\n${transcript}`,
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
        title: `Notes: ${input.title}`,
        icon: "🎙️",
        createdBy: auth.userId,
        blocks: [
          { type: "heading_2", content: {}, richText: [{ text: "Summary" }] },
          ...summary
            .split("\n")
            .filter(Boolean)
            .map((line) => ({
              type: "paragraph",
              content: {},
              richText: [{ text: line.replace(/^#+\s*/, "") }],
            })),
          { type: "heading_2", content: {}, richText: [{ text: "Transcript" }] },
          ...Array.from({ length: Math.ceil(transcript.length / 1800) }, (_, index) => ({
            type: "quote",
            content: {},
            richText: [{ text: transcript.slice(index * 1800, (index + 1) * 1800) }],
          })),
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
    if (!row.rows[0]) throw errors.notFound("Meeting note not found");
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
        model: z.string().max(80).default("default"),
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
    if (!existing.rows[0]) throw errors.notFound("Agent not found");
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
    if (!existing.rows[0]) throw errors.notFound("Agent not found");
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
    if (!existing.rows[0]) throw errors.notFound("Agent not found");
    await requireWorkspaceMember(db, existing.rows[0].workspace_id, auth.userId);
    const rows = await db.query<{
      id: string;
      resource_id: string;
      level: string;
      title: string | null;
      icon: string | null;
    }>(
      `SELECT a.id, a.resource_id, a.level, p.title, p.icon FROM acl a LEFT JOIN pages p ON p.id = a.resource_id
       WHERE a.workspace_id = $1 AND a.principal_kind = 'agent' AND a.principal_id = $2 AND a.denied = false
       ORDER BY a.created_at ASC`,
      [existing.rows[0].workspace_id, agentId],
    );
    return {
      grants: rows.rows.map((row) => ({
        id: row.id,
        pageId: row.resource_id,
        level: row.level,
        title: row.title,
        icon: row.icon,
      })),
    };
  });

  app.post("/api/ai/agents/:agentId/grants", async (request, reply) => {
    const { agentId } = z.object({ agentId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const existing = await db.query<{ workspace_id: string }>("SELECT workspace_id FROM ai_agents WHERE id = $1", [
      agentId,
    ]);
    if (!existing.rows[0]) throw errors.notFound("Agent not found");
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

  app.delete("/api/ai/agents/:agentId/grants/:grantId", async (request) => {
    const { agentId, grantId } = z.object({ agentId: z.string(), grantId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const existing = await db.query<{ workspace_id: string }>("SELECT workspace_id FROM ai_agents WHERE id = $1", [
      agentId,
    ]);
    if (!existing.rows[0]) throw errors.notFound("Agent not found");
    const workspaceId = existing.rows[0].workspace_id;
    const grant = await db.query<{ resource_id: string }>(
      `SELECT resource_id FROM acl
       WHERE id = $1 AND workspace_id = $2 AND resource_type = 'page' AND principal_kind = 'agent' AND principal_id = $3`,
      [grantId, workspaceId, agentId],
    );
    if (!grant.rows[0]) throw errors.notFound("Grant not found");
    await requirePageAccess(db, {
      workspaceId,
      auth,
      pageId: grant.rows[0].resource_id,
      action: "share",
    });
    await db.query("DELETE FROM acl WHERE id = $1", [grantId]);
    await recordAudit(db, {
      workspaceId,
      actorId: auth.userId,
      action: "ai.agent_grant_removed",
      resourceType: "agent",
      resourceId: agentId,
      metadata: { grantId, pageId: grant.rows[0].resource_id },
    });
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
    if (!row.rows[0]) throw errors.notFound("Skill not found");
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
    if (!row.rows[0]) throw errors.notFound("Skill not found");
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
    if (!row.rows[0]) throw errors.notFound("Skill not found");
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
  // AI connectors (server environment credentials, never persisted) (FUN-106)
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
    const connectorStatus = new Map<string, boolean>();
    for (const provider of AI_PROVIDERS) {
      connectorStatus.set(provider, await connectorConfigured(provider, wid));
    }
    return {
      connectors: rows.rows.map((row) => {
        const configured = connectorStatus.get(row.provider) ?? false;
        const status = row.status === "disconnected" ? "disconnected" : configured ? "connected" : "error";
        return {
          id: row.id,
          provider: row.provider,
          name: row.name,
          status,
          config: row.config,
          createdAt: row.created_at,
          liveMode: configured && row.status === "connected",
        };
      }),
      providers: AI_PROVIDERS.map((provider) => {
        const oauthProvider = aiOAuthProvider(provider);
        return {
          provider,
          label: AI_PROVIDER_INFO[provider].label,
          configured: connectorStatus.get(provider) ?? false,
          appConfigured: oauthProvider ? oauthProviderConfigured(config, oauthProvider) : false,
          envVars: AI_PROVIDER_INFO[provider].envVars,
        };
      }),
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
        "Credentials cannot be persisted in config; configure them via the adapter environment variables",
      );
    }
    if (input.connect && !(await connectorConfigured(input.provider, wid))) {
      throw errors.validation(
        `Connect ${AI_PROVIDER_INFO[input.provider].label} in Settings -> Connections before enabling this search source.`,
      );
    }
    const id = newId("con");
    const status = input.connect ? "connected" : "disconnected";
    await db.query(
      "INSERT INTO ai_connectors (id, workspace_id, provider, name, status, config, created_by) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)",
      [id, wid, input.provider, input.name, status, JSON.stringify(input.config), auth.userId],
    );
    reply.code(201);
    return {
      connector: {
        id,
        provider: input.provider,
        name: input.name,
        status,
        config: input.config,
      },
    };
  });

  app.patch("/api/ai/connectors/:connectorId", async (request) => {
    const { connectorId } = z.object({ connectorId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const row = await db.query<{ workspace_id: string; provider: string }>(
      "SELECT workspace_id, provider FROM ai_connectors WHERE id = $1",
      [connectorId],
    );
    if (!row.rows[0]) throw errors.notFound("Connector not found");
    const { membership } = await requireWorkspaceMember(db, row.rows[0].workspace_id, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) throw errors.forbidden();
    const input = z
      .object({
        name: z.string().trim().min(1).max(100).optional(),
        status: z.enum(["connected", "disconnected", "error"]).optional(),
      })
      .parse(request.body);
    if (input.status === "connected" && !(await connectorConfigured(row.rows[0].provider, row.rows[0].workspace_id))) {
      throw errors.validation(
        `Connect ${AI_PROVIDER_INFO[row.rows[0].provider as (typeof AI_PROVIDERS)[number]].label} in Settings -> Connections before enabling this connector.`,
      );
    }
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
    if (!row.rows[0]) throw errors.notFound("Connector not found");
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
    if (!row.rows[0]) throw errors.notFound("External agent not found");
    const { membership } = await requireWorkspaceMember(db, row.rows[0].workspace_id, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) throw errors.forbidden();
    await db.query("DELETE FROM external_agents WHERE id = $1", [agentId]);
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // AI usage (informational only; provider costs belong to the user)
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
      message: "AI uses the user-configured API; provider costs are the user's responsibility.",
      sessions: bySession.rows.map((row) => ({
        id: row.id,
        title: row.title,
        units: row.credits_used,
        createdAt: row.created_at,
      })),
    };
  });
}
