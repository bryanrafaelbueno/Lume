import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { type BuiltApp, buildApp } from "../src/app";

interface Session {
  cookie: string;
  csrf: string;
  userId: string;
}

let built: BuiltApp;
let baseHttpUrl = "";
let baseWsUrl = "";

async function register(email: string, name: string): Promise<Session> {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name, password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookieHeader = Array.isArray(setCookie) ? setCookie[0]! : String(setCookie);
  return { cookie: cookieHeader.split(";")[0]!, csrf: body.csrfToken, userId: body.user.id };
}

function headers(session: Session, extra: Record<string, string> = {}) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf, ...extra };
}

async function createWorkspace(session: Session, name: string) {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/workspaces",
    headers: headers(session),
    payload: { name },
  });
  expect(response.statusCode, response.body).toBe(201);
  return (response.json() as { workspace: { id: string } }).workspace;
}

class WsProbe {
  readonly messages: Array<Record<string, unknown>> = [];
  closeCode: number | null = null;
  private waiters: Array<() => void> = [];

  constructor(readonly socket: WebSocket) {
    socket.on("message", (raw) => {
      try {
        this.messages.push(JSON.parse(raw.toString()) as Record<string, unknown>);
      } catch {
        this.messages.push({ raw: raw.toString() });
      }
      for (const waiter of this.waiters) waiter();
    });
    socket.on("close", (code) => {
      this.closeCode = code;
      for (const waiter of this.waiters) waiter();
    });
  }

  async waitFor(predicate: (messages: WsProbe["messages"]) => boolean, timeoutMs = 5000): Promise<void> {
    const started = Date.now();
    while (!predicate(this.messages)) {
      if (Date.now() - started > timeoutMs)
        throw new Error(`Timeout waiting for WS message; received: ${this.messages.length}`);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 25);
        this.waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }
}

function connect(session: Session, pageId: string): Promise<WsProbe> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`${baseWsUrl}/ws?pageId=${encodeURIComponent(pageId)}`, {
      headers: { Cookie: session.cookie },
    });
    const probe = new WsProbe(socket);
    socket.once("open", () => resolve(probe));
    socket.once("error", reject);
  });
}

beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test" }, memoryDb: true });
  await built.app.listen({ port: 0, host: "127.0.0.1" });
  const address = built.app.server.address();
  if (!address || typeof address === "string") throw new Error("Server address unavailable");
  baseHttpUrl = `http://127.0.0.1:${address.port}`;
  baseWsUrl = `ws://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await built.app.close();
  await built.close();
});

describe("Real-time collaboration - 25 clients, optimistic conflict and revocation (VFY-TC-137/138/141)", () => {
  it("propagates presence/cursors to 25 simultaneous clients and drops revoked sessions with 4003", async () => {
    const owner = await register(`ws-owner-${Date.now()}@example.com`, "Owner WS");
    const memberEmail = `ws-member-${Date.now()}@example.com`;
    const member = await register(memberEmail, "Member WS");
    const workspace = await createWorkspace(owner, "WS Realtime");
    const pageResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: headers(owner),
      payload: { title: "Realtime Page", text: "Initial block" },
    });
    expect(pageResponse.statusCode, pageResponse.body).toBe(201);
    const pageId = (pageResponse.json() as { page: { id: string } }).page.id;

    const invite2 = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/invitations`,
      headers: headers(owner),
      payload: { email: memberEmail, role: "member" },
    });
    expect(invite2.statusCode, invite2.body).toBe(201);
    const token = (invite2.json() as { inviteToken: string }).inviteToken;
    const accept = await built.app.inject({
      method: "POST",
      url: `/api/invitations/${token}/accept`,
      headers: headers(member),
      payload: {},
    });
    expect(accept.statusCode, accept.body).toBe(200);

    const grant = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: headers(owner),
      payload: { entries: [{ principalKind: "user", principalId: member.userId, level: "edit" }] },
    });
    expect(grant.statusCode, grant.body).toBe(200);

    const firstPage = await built.app.inject({ method: "GET", url: `/api/pages/${pageId}`, headers: headers(owner) });
    const block = (firstPage.json() as { blocks: Array<{ id: string; version: number }> }).blocks[0]!;

    // 25 clients connected simultaneously (13 owner + 12 member).
    const connections: Array<{ probe: WsProbe; session: Session }> = [];
    for (let index = 0; index < 25; index += 1) {
      const session = index % 2 === 0 ? owner : member;
      const probe = await connect(session, pageId);
      connections.push({ probe, session });
    }
    await Promise.all(
      connections.map(({ probe }) => probe.waitFor((messages) => messages.some((m) => m.type === "hello"))),
    );
    await connections[0]!.probe.waitFor((messages) =>
      messages.some((m) => m.type === "presence.update" && Array.isArray(m.presence) && m.presence.length >= 2),
    );
    const presenceUpdate = connections[0]!.probe.messages.find(
      (m) => m.type === "presence.update" && Array.isArray(m.presence) && m.presence.length >= 2,
    )?.presence as Array<{ userId: string }>;
    expect(presenceUpdate.length).toBe(2);

    // Cursor sent by one client is delivered to the others via broadcast.
    connections[0]!.probe.socket.send(JSON.stringify({ type: "presence.cursor", blockId: block.id, offset: 0 }));
    await Promise.all(
      connections.map(({ probe }, index) =>
        probe
          .waitFor((messages) =>
            messages.some((m) => m.type === "presence.update" && JSON.stringify(m).includes(block.id)),
          )
          .catch((error) => {
            throw new Error(
              `conn ${index} close=${probe.closeCode} msgs=${JSON.stringify(probe.messages.slice(-2))}: ${error instanceof Error ? error.message : error}`,
            );
          }),
      ),
    );
    expect(connections.every(({ probe }) => probe.messages.some((m) => m.type === "presence.update"))).toBe(true);

    // Concurrent edit on the same block: optimistic version control (one 200, other 412).
    const editA = built.app.inject({
      method: "PATCH",
      url: `/api/blocks/${block.id}`,
      headers: headers(owner),
      payload: { text: "Edit A", version: block.version },
    });
    const editB = built.app.inject({
      method: "PATCH",
      url: `/api/blocks/${block.id}`,
      headers: headers(member),
      payload: { text: "Edit B", version: block.version },
    });
    const [resultA, resultB] = await Promise.all([editA, editB]);
    const statuses = [resultA.statusCode, resultB.statusCode].sort();
    expect(statuses, `${resultA.body} | ${resultB.body}`).toEqual([200, 412]);
    const winner = resultA.statusCode === 200 ? resultA : resultB;
    const nextVersion = (winner.json() as { block: { version: number } }).block.version;
    expect(nextVersion).toBe(block.version + 1);
    const retry = await built.app.inject({
      method: "PATCH",
      url: `/api/blocks/${block.id}`,
      headers: resultA.statusCode === 412 ? headers(owner) : headers(member),
      payload: { text: "Reconciled edit", version: nextVersion },
    });
    expect(retry.statusCode, retry.body).toBe(200);
    const finalPage = await built.app.inject({ method: "GET", url: `/api/pages/${pageId}`, headers: headers(owner) });
    expect(JSON.stringify((finalPage.json() as { blocks: unknown[] }).blocks)).toContain("Reconciled edit");

    // Comment create/reaction/edit/delete events reach connected clients live.
    const commentResponse = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(owner),
      payload: { content: "Live comment" },
    });
    expect(commentResponse.statusCode, commentResponse.body).toBe(201);
    const commentId = (commentResponse.json() as { comment: { id: string } }).comment.id;
    const memberProbes = connections
      .filter(({ session }) => session.userId === member.userId)
      .map(({ probe }) => probe);
    const ownerProbes = connections.filter(({ session }) => session.userId === owner.userId).map(({ probe }) => probe);
    await Promise.all(
      memberProbes.map((probe) =>
        probe.waitFor((messages) =>
          messages.some((message) => message.type === "comment.created" && message.commentId === commentId),
        ),
      ),
    );
    const reactResponse = await built.app.inject({
      method: "POST",
      url: `/api/comments/${commentId}/reactions`,
      headers: headers(member),
      payload: { emoji: "👍" },
    });
    expect([200, 201]).toContain(reactResponse.statusCode);
    await Promise.all(
      ownerProbes.map((probe) =>
        probe.waitFor((messages) =>
          messages.some(
            (message) =>
              message.type === "comment.reaction" && message.commentId === commentId && message.emoji === "👍",
          ),
        ),
      ),
    );
    const unreactResponse = await built.app.inject({
      method: "DELETE",
      url: `/api/comments/${commentId}/reactions/${encodeURIComponent("👍")}`,
      headers: headers(member),
    });
    expect(unreactResponse.statusCode, unreactResponse.body).toBe(200);
    await Promise.all(
      ownerProbes.map((probe) =>
        probe.waitFor((messages) =>
          messages.some(
            (message) =>
              message.type === "comment.reaction" &&
              message.commentId === commentId &&
              message.emoji === "👍" &&
              message.removed === true,
          ),
        ),
      ),
    );
    const commentEdit = await built.app.inject({
      method: "PATCH",
      url: `/api/comments/${commentId}`,
      headers: headers(owner),
      payload: { content: "Live comment edited" },
    });
    expect(commentEdit.statusCode, commentEdit.body).toBe(200);
    await Promise.all(
      memberProbes.map((probe) =>
        probe.waitFor((messages) =>
          messages.some((message) => message.type === "comment.updated" && message.commentId === commentId),
        ),
      ),
    );
    const commentDelete = await built.app.inject({
      method: "DELETE",
      url: `/api/comments/${commentId}`,
      headers: headers(owner),
    });
    expect(commentDelete.statusCode, commentDelete.body).toBe(200);
    await Promise.all(
      memberProbes.map((probe) =>
        probe.waitFor((messages) =>
          messages.some((message) => message.type === "comment.deleted" && message.commentId === commentId),
        ),
      ),
    );

    // Access revocation drops all member WebSockets with code 4003.
    const access = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/access`,
      headers: headers(owner),
    });
    const entry = (access.json() as { entries: Array<{ id: string; principalId: string }> }).entries.find(
      (item) => item.principalId === member.userId,
    )!;
    expect(entry).toBeTruthy();
    const revoke = await built.app.inject({
      method: "DELETE",
      url: `/api/pages/${pageId}/access/entries/${entry.id}`,
      headers: headers(owner),
    });
    expect(revoke.statusCode, revoke.body).toBe(200);
    const memberConnections = connections.filter(({ session }) => session.userId === member.userId);
    await Promise.all(memberConnections.map(({ probe }) => probe.waitFor(() => probe.closeCode !== null)));
    expect(memberConnections.every(({ probe }) => probe.closeCode === 4003)).toBe(true);
    // Post-revocation read is denied.
    const deniedAfterRevoke = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: { cookie: member.cookie },
    });
    expect([403, 404]).toContain(deniedAfterRevoke.statusCode);
    // Owner remains connected.
    expect(
      connections
        .filter(({ session }) => session.userId === owner.userId)
        .every(({ probe }) => probe.closeCode === null),
    ).toBe(true);

    // CSWSH: handshake with disallowed Origin is rejected with 4003.
    const evilProbe = await new Promise<WsProbe>((resolve, reject) => {
      const socket = new WebSocket(`${baseWsUrl}/ws?pageId=${encodeURIComponent(pageId)}`, {
        headers: { Cookie: owner.cookie, Origin: "https://evil.example" },
      });
      const probe = new WsProbe(socket);
      socket.once("open", () => resolve(probe));
      socket.once("error", reject);
    });
    await evilProbe.waitFor(() => evilProbe.closeCode !== null);
    expect(evilProbe.closeCode).toBe(4003);

    for (const { probe } of connections) {
      if (probe.socket.readyState === 1) probe.socket.close();
    }
    void baseHttpUrl;
  }, 30_000);
});
