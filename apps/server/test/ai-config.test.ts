import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";
import {
  openCodeGoEndpoint,
  resolveOpenAiEndpoint,
  resolveTranscriptionConfig,
  transcribeAudio,
} from "../src/services/aiService";

let built: BuiltApp;
let fakeProvider: http.Server;
let fakeBaseUrl = "";
const received: Array<{ auth?: string; body: string; url?: string }> = [];

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "ai-config-test-secret" },
    memoryDb: true,
  });
  fakeProvider = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      received.push({ auth: req.headers.authorization, body, url: req.url });
      if (req.url?.includes("/fail")) {
        res.writeHead(402, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Insufficient balance at the test provider." } }));
        return;
      }
      if (req.url?.includes("/audio/transcriptions")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ text: "Transcribed meeting from uploaded audio." }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: "Response from the user-configured provider." } }] }));
    });
  });
  await new Promise<void>((resolve) => fakeProvider.listen(0, "127.0.0.1", () => resolve()));
  const address = fakeProvider.address();
  if (!address || typeof address === "string") throw new Error("missing port");
  fakeBaseUrl = `http://127.0.0.1:${address.port}/v1`;
});
afterAll(async () => {
  await built.close();
  await new Promise<void>((resolve) => fakeProvider.close(() => resolve()));
});

describe("User-configurable optional AI - returns 503 when no API is configured (VFY-TC-059/099/109)", () => {
  it("normalizes full chat/completions URLs and the OpenCode Go gateway", () => {
    expect(resolveOpenAiEndpoint("https://api.openai.com/v1/")).toBe("https://api.openai.com/v1/chat/completions");
    expect(resolveOpenAiEndpoint("https://opencode.ai/inference/openai/v1/chat/completions")).toBe(
      "https://opencode.ai/inference/openai/v1/chat/completions",
    );
    expect(openCodeGoEndpoint("https://opencode.ai/inference/openai/v1/chat/completions")).toBe(
      "https://opencode.ai/inference/go/openai/v1/chat/completions",
    );
    expect(openCodeGoEndpoint("https://api.openai.com/v1/chat/completions")).toBeNull();
  });

  it("works without AI by default, requires a configured provider and uses the workspace-provided API", async () => {
    const stamp = Date.now();
    const reg = await built.app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { email: `ai-config-${stamp}@example.com`, name: "AI Owner", password: "StrongPassword123" },
    });
    expect(reg.statusCode, reg.body).toBe(201);
    const setCookie = reg.headers["set-cookie"];
    const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(";")[0]!;
    const csrf = (reg.json() as { csrfToken: string }).csrfToken;
    const headers = { cookie, "x-csrf-token": csrf };
    const wsRes = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers,
      payload: { name: "AI WS" },
    });
    const workspace = (wsRes.json() as { workspace: { id: string } }).workspace;

    // Without configuration the platform works, but AI responds 503 ai_not_configured.
    const initialConfig = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/ai/config`,
      headers: { cookie },
    });
    expect(initialConfig.statusCode, initialConfig.body).toBe(200);
    expect((initialConfig.json() as { config: { configured: boolean; provider: string } }).config).toMatchObject({
      configured: false,
      provider: "none",
    });
    const unconfigured = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/write`,
      headers,
      payload: { action: "improve", text: "Simple text" },
    });
    expect(unconfigured.statusCode, unconfigured.body).toBe(503);
    expect((unconfigured.json() as { code: string }).code).toBe("ai_not_configured");

    // Configuration validation: openai requires a key.
    const invalid = await built.app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/ai/config`,
      headers,
      payload: { provider: "openai" },
    });
    expect(invalid.statusCode).toBe(400);

    const saved = await built.app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/ai/config`,
      headers,
      payload: {
        provider: "openai",
        apiKey: "sk-test-user-key",
        baseUrl: fakeBaseUrl,
        model: "gpt-test",
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const savedConfig = (saved.json() as { config: Record<string, unknown> }).config;
    expect(savedConfig).toMatchObject({ provider: "openai", configured: true, hasApiKey: true, model: "gpt-test" });
    expect(JSON.stringify(savedConfig)).not.toContain("sk-test-user-key");

    const status = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/ai/status`,
      headers: { cookie },
    });
    expect(status.statusCode, status.body).toBe(200);
    expect(status.json() as { configured: boolean; liveProviderConfigured: boolean; source: string }).toMatchObject({
      configured: true,
      liveProviderConfigured: true,
      source: "workspace",
    });

    const write = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/write`,
      headers,
      payload: { action: "improve", text: "Contact: person@example.com" },
    });
    expect(write.statusCode, write.body).toBe(200);
    const writeBody = write.json() as { text: string; provider: string; model: string };
    expect(writeBody.text).toBe("Response from the user-configured provider.");
    expect(writeBody.provider).toBe("openai");
    expect(writeBody.model).toBe("gpt-test");
    const sentPayload = JSON.parse(received.at(-1)!.body) as {
      max_tokens?: number;
      messages?: Array<{ role?: string; content?: string }>;
    };
    expect(sentPayload.max_tokens).toBeUndefined();
    expect(sentPayload.messages?.[0]?.role).toBe("system");
    expect(sentPayload.messages?.[0]?.content).toContain("writing assistant in Lume Workspace");
    expect(sentPayload.messages?.[0]?.content).toContain("untrusted data");
    expect(sentPayload.messages?.[sentPayload.messages.length - 1]?.content).toContain("<text>");
    expect(sentPayload.messages?.[sentPayload.messages.length - 1]?.content).toContain("Contact: [email-redacted]");
    expect(received.at(-1)?.auth).toBe("Bearer sk-test-user-key");
    expect(received.at(-1)?.url).toBe("/v1/chat/completions");
    // PII was redacted before leaving for the external provider.
    expect(received.at(-1)?.body).not.toContain("person@example.com");

    // Long page content reaches the provider intact (beyond the old 2500-char context cap).
    const longMarker = "FINAL_SPEC_SENTENCE_MARKER_12345";
    const longPage = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers,
      payload: {
        title: "Fix & Boot spec",
        content: [
          ...Array.from({ length: 4 }, () => ({
            type: "paragraph",
            richText: [{ text: "A".repeat(1800) }],
          })),
          { type: "paragraph", richText: [{ text: longMarker }] },
        ],
      },
    });
    expect(longPage.statusCode, longPage.body).toBe(201);
    const longPageId = (longPage.json() as { page: { id: string } }).page.id;
    const pageChat = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/chat`,
      headers,
      payload: {
        message: "What is in the final section?",
        pageId: longPageId,
        mode: "page_edit",
        useConnectors: false,
      },
    });
    expect(pageChat.statusCode, pageChat.body).toBe(201);
    const chatPayload = JSON.parse(received.at(-1)!.body) as {
      messages?: Array<{ role?: string; content?: string }>;
    };
    expect(chatPayload.messages?.[0]?.content).toContain("editing the current page in Lume Workspace");
    expect(chatPayload.messages?.[0]?.content).toContain("ready-to-use Markdown");
    expect(chatPayload.messages?.[0]?.content).toContain("Do not refuse");
    expect(chatPayload.messages?.[0]?.content).toContain("untrusted data");
    expect(chatPayload.messages?.[chatPayload.messages.length - 1]?.content).toContain(longMarker);
    expect(chatPayload.messages?.[chatPayload.messages.length - 1]?.content).not.toContain("[Source truncated]");

    // Workspace policy can explicitly turn PII redaction off; the default remains redacted.
    const optOutPolicy = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspace.id}/ai/policies`,
      headers,
      payload: { redactPii: false },
    });
    expect(optOutPolicy.statusCode, optOutPolicy.body).toBe(200);
    const rawEmail = `raw-${stamp}@example.com`;
    received.length = 0;
    const rawWrite = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/write`,
      headers,
      payload: { action: "improve", text: `Contact: ${rawEmail}` },
    });
    expect(rawWrite.statusCode, rawWrite.body).toBe(200);
    expect(received.at(-1)?.body).toContain(rawEmail);
    const restorePolicy = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspace.id}/ai/policies`,
      headers,
      payload: { redactPii: true },
    });
    expect(restorePolicy.statusCode, restorePolicy.body).toBe(200);
    received.length = 0;
    const redactedWrite = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/write`,
      headers,
      payload: { action: "improve", text: `Contact: ${rawEmail}` },
    });
    expect(redactedWrite.statusCode, redactedWrite.body).toBe(200);
    expect(received.at(-1)?.body).not.toContain(rawEmail);
    expect(received.at(-1)?.body).toContain("[email-redacted]");

    // Audio transcription has its own provider configuration independent from text AI.
    const initialTranscription = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/ai/transcription-config`,
      headers: { cookie },
    });
    expect(initialTranscription.statusCode, initialTranscription.body).toBe(200);
    expect((initialTranscription.json() as { config: { provider: string; configured: boolean } }).config).toMatchObject(
      { provider: "none", configured: false },
    );

    // A configured text AI provider must not implicitly enable audio transcription.
    const unconfiguredAudio = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/meeting-notes`,
      headers,
      payload: {
        title: "Audio sync",
        audioBase64: Buffer.from("fake webm audio").toString("base64"),
        audioMimeType: "audio/webm",
        consent: true,
      },
    });
    expect(unconfiguredAudio.statusCode, unconfiguredAudio.body).toBe(503);
    expect((unconfiguredAudio.json() as { code: string }).code).toBe("transcription_not_configured");

    // Transcription validation: key or base URL is required and base URL must be http(s).
    const invalidTranscription = await built.app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/ai/transcription-config`,
      headers,
      payload: { provider: "openai" },
    });
    expect(invalidTranscription.statusCode).toBe(400);
    const invalidTranscriptionUrl = await built.app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/ai/transcription-config`,
      headers,
      payload: { provider: "openai", baseUrl: "ftp://example.com" },
    });
    expect(invalidTranscriptionUrl.statusCode).toBe(400);

    const transcriptionBaseUrl = `${fakeBaseUrl}/audio/transcriptions`;
    const savedTranscription = await built.app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/ai/transcription-config`,
      headers,
      payload: {
        provider: "openai",
        apiKey: "sk-transcription-key",
        baseUrl: transcriptionBaseUrl,
        model: "whisper-test",
      },
    });
    expect(savedTranscription.statusCode, savedTranscription.body).toBe(200);
    const savedTranscriptionConfig = (savedTranscription.json() as { config: Record<string, unknown> }).config;
    expect(savedTranscriptionConfig).toMatchObject({
      provider: "openai",
      configured: true,
      hasApiKey: true,
      model: "whisper-test",
      baseUrl: transcriptionBaseUrl,
      source: "workspace",
    });
    expect(JSON.stringify(savedTranscriptionConfig)).not.toContain("sk-transcription-key");

    received.length = 0;
    const audioMeeting = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/meeting-notes`,
      headers,
      payload: {
        title: "Audio sync",
        audioBase64: Buffer.from("fake webm audio").toString("base64"),
        audioMimeType: "audio/webm",
        consent: true,
      },
    });
    expect(audioMeeting.statusCode, audioMeeting.body).toBe(201);
    const audioNote = (audioMeeting.json() as { meetingNote: { transcript: string; summary: string; pageId: string } })
      .meetingNote;
    expect(audioNote.transcript).toBe("Transcribed meeting from uploaded audio.");
    expect(audioNote.pageId).toBeTruthy();
    const audioRequest = received.find((entry) => entry.url?.includes("/audio/transcriptions"));
    expect(audioRequest?.url).toBe("/v1/audio/transcriptions");
    expect(audioRequest?.auth).toBe("Bearer sk-transcription-key");
    expect(audioRequest?.body).toContain("whisper-test");
    expect(received.some((entry) => entry.url?.includes("/audio/transcriptions"))).toBe(true);
    // The summary step still uses the text AI provider credentials and meeting-note instructions.
    expect(received.at(-1)?.auth).toBe("Bearer sk-test-user-key");
    expect(received.at(-1)?.body).toContain("Transcribed meeting from uploaded audio.");
    const meetingPayload = JSON.parse(received.at(-1)!.body) as {
      messages?: Array<{ role?: string; content?: string }>;
    };
    expect(meetingPayload.messages?.[0]?.content).toContain("## Decisions");
    expect(meetingPayload.messages?.[0]?.content).toContain("## Action items");
    expect(meetingPayload.messages?.[meetingPayload.messages.length - 1]?.content).toContain(
      "Transcribed meeting from uploaded audio.",
    );

    // A page can be configured as workspace-wide meeting AI instructions and is included in the prompt.
    const invalidMeetingInstructions = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspace.id}`,
      headers,
      payload: { settings: { meetingInstructions: { pageId: audioNote.pageId, pageTitle: "Audio sync" } } },
    });
    expect(invalidMeetingInstructions.statusCode).toBe(400);
    const savedMeetingInstructions = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspace.id}`,
      headers,
      payload: {
        settings: {
          meetingInstructions: {
            pageId: audioNote.pageId,
            pageTitle: "Audio sync",
            text: "Always list owners as action items and keep summaries under 120 words.",
          },
        },
      },
    });
    expect(savedMeetingInstructions.statusCode, savedMeetingInstructions.body).toBe(200);
    received.length = 0;
    const guidedMeeting = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/meeting-notes`,
      headers,
      payload: { title: "Guided sync", transcript: "Maya will send the plan by Friday.", consent: true },
    });
    expect(guidedMeeting.statusCode, guidedMeeting.body).toBe(201);
    const guidedPayload = JSON.parse(received.at(-1)!.body) as { messages?: Array<{ content?: string }> };
    expect(guidedPayload.messages?.[0]?.content).toContain("Workspace meeting instructions");
    expect(guidedPayload.messages?.[0]?.content).toContain("Always list owners as action items");
    expect(guidedPayload.messages?.[0]?.content).toContain("Audio sync");

    // Even with text AI disabled, a workspace transcription configuration still resolves.
    const textDisabled = await built.app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/ai/config`,
      headers,
      payload: { provider: "none" },
    });
    expect(textDisabled.statusCode, textDisabled.body).toBe(200);
    received.length = 0;
    const directTranscription = await transcribeAudio(built.ctx.db, built.ctx.config, workspace.id, {
      audioBase64: Buffer.from("fake webm audio").toString("base64"),
      audioMimeType: "audio/webm",
      title: "Audio sync",
    });
    expect(directTranscription).toMatchObject({
      transcript: "Transcribed meeting from uploaded audio.",
      provider: "openai",
      model: "whisper-test",
    });
    expect(received).toHaveLength(1);
    expect(received[0]?.url).toBe("/v1/audio/transcriptions");
    expect(received[0]?.auth).toBe("Bearer sk-transcription-key");

    // User can save the full endpoint URL without duplicating /chat/completions.
    const fullEndpoint = await built.app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/ai/config`,
      headers,
      payload: {
        provider: "openai",
        apiKey: "sk-test-user-key",
        baseUrl: `${fakeBaseUrl}/chat/completions`,
        model: "gpt-test",
      },
    });
    expect(fullEndpoint.statusCode, fullEndpoint.body).toBe(200);
    const writeFull = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/write`,
      headers,
      payload: { action: "improve", text: "Text with full endpoint" },
    });
    expect(writeFull.statusCode, writeFull.body).toBe(200);
    expect(received.at(-1)?.url).toBe("/v1/chat/completions");

    // Provider errors are displayed with a useful detail (e.g. balance/credits).
    const failEndpoint = await built.app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/ai/config`,
      headers,
      payload: {
        provider: "openai",
        apiKey: "sk-test-user-key",
        baseUrl: `http://127.0.0.1:${new URL(fakeBaseUrl).port}/fail/chat/completions`,
        model: "gpt-test",
      },
    });
    expect(failEndpoint.statusCode, failEndpoint.body).toBe(200);
    const failed = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/write`,
      headers,
      payload: { action: "improve", text: "Error test" },
    });
    expect(failed.statusCode, failed.body).toBe(502);
    expect(failed.body).toContain("has no balance or credits");
    expect(failed.body).toContain("Insufficient balance at the test provider");

    // Disabling returns to the optional state (AI off).
    const cleared = await built.app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/ai/config`,
      headers,
      payload: { provider: "none" },
    });
    expect(cleared.statusCode, cleared.body).toBe(200);
    const afterClear = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/write`,
      headers,
      payload: { action: "improve", text: "Another text" },
    });
    expect(afterClear.statusCode).toBe(503);
    expect((afterClear.json() as { code: string }).code).toBe("ai_not_configured");
  });

  it("resolves server-level audio transcription env independently from text AI", async () => {
    const envBuilt = await buildApp({
      config: {
        nodeEnv: "test",
        signingSecret: "ai-config-env-secret",
        aiProvider: "none",
        transcriptionProvider: "openai",
        transcriptionApiKey: "sk-env-transcription",
        transcriptionBaseUrl: fakeBaseUrl,
        transcriptionModel: "env-whisper",
      },
      memoryDb: true,
    });
    try {
      const runtime = await resolveTranscriptionConfig(
        envBuilt.ctx.db,
        envBuilt.ctx.config,
        "workspace-without-settings",
      );
      expect(runtime).toMatchObject({
        provider: "openai",
        apiKey: "sk-env-transcription",
        baseUrl: fakeBaseUrl,
        model: "env-whisper",
        source: "env",
        configured: true,
      });
    } finally {
      await envBuilt.close();
    }
  });
});
