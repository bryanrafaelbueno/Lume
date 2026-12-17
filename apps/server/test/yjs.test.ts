import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import * as Y from "yjs";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;
let wsBase = "";

interface Session {
  cookie: string;
  csrf: string;
  userId: string;
  email: string;
}

async function register(email: string, name: string): Promise<Session> {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name, password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const setCookie = response.headers["set-cookie"];
  return {
    cookie: (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(";")[0]!,
    csrf: (response.json() as { csrfToken: string }).csrfToken,
    userId: (response.json() as { user: { id: string } }).user.id,
    email,
  };
}
const headers = (s: Session) => ({ cookie: s.cookie, "x-csrf-token": s.csrf });
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
const unb64 = (v: string) => new Uint8Array(Buffer.from(v, "base64"));

function openSocket(session: Session, pageId: string) {
  const messages: Array<Record<string, unknown>> = [];
  const socket = new WebSocket(`${wsBase}/ws?pageId=${encodeURIComponent(pageId)}`, {
    headers: { Cookie: session.cookie },
  });
  socket.on("message", (raw) => {
    try {
      messages.push(JSON.parse(raw.toString()) as Record<string, unknown>);
    } catch {
      // ignore
    }
  });
  const opened = new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", reject);
  });
  const waitFor = async (predicate: (m: Array<Record<string, unknown>>) => boolean, timeoutMs = 5000) => {
    const started = Date.now();
    while (!predicate(messages)) {
      if (Date.now() - started > timeoutMs) throw new Error(`Timeout WS Yjs; messages=${JSON.stringify(messages)}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  return { socket, messages, opened, waitFor };
}

beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test" }, memoryDb: true });
  await built.app.listen({ port: 0, host: "127.0.0.1" });
  const addr = built.app.server.address();
  if (!addr || typeof addr === "string") throw new Error("missing address");
  wsBase = `ws://127.0.0.1:${addr.port}`;
});
afterAll(async () => {
  await built.app.close();
  await built.close();
});

describe("Yjs CRDT - sync via WebSocket, persistence and authorization (VFY-TC-052/137/138/140)", () => {
  it("converges concurrent edits from two clients on the same Y.Text and persists the document", async () => {
    const stamp = Date.now();
    const owner = await register(`yjs-owner-${stamp}@example.com`, "Owner Yjs");
    const member = await register(`yjs-member-${stamp}@example.com`, "Member Yjs");
    const viewer = await register(`yjs-viewer-${stamp}@example.com`, "Viewer Yjs");
    const wsRes = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "WS Yjs" },
    });
    const workspace = (wsRes.json() as { workspace: { id: string } }).workspace;
    for (const user of [member, viewer]) {
      const inv = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspace.id}/invitations`,
        headers: headers(owner),
        payload: { email: user.email, role: "member" },
      });
      const token = (inv.json() as { inviteToken: string }).inviteToken;
      await built.app.inject({
        method: "POST",
        url: `/api/invitations/${token}/accept`,
        headers: headers(user),
        payload: {},
      });
    }
    const pageRes = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: headers(owner),
      payload: { title: "Yjs Page", text: "Initial" },
    });
    const pageId = (pageRes.json() as { page: { id: string } }).page.id;
    await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: headers(owner),
      payload: {
        entries: [
          { principalKind: "user", principalId: member.userId, level: "edit" },
          { principalKind: "user", principalId: viewer.userId, level: "view" },
        ],
      },
    });

    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const textA = docA.getText("block:shared");
    const textB = docB.getText("block:shared");
    const updatesA: Uint8Array[] = [];
    const updatesB: Uint8Array[] = [];
    docA.on("update", (update: Uint8Array) => updatesA.push(update));
    docB.on("update", (update: Uint8Array) => updatesB.push(update));

    const clientA = openSocket(owner, pageId);
    const clientB = openSocket(member, pageId);
    await Promise.all([clientA.opened, clientB.opened]);
    clientA.socket.send(JSON.stringify({ type: "yjs.sync", stateVector: b64(Y.encodeStateVector(docA)) }));
    await clientA.waitFor((m) => m.some((msg) => msg.type === "yjs.sync"));
    const initial = clientA.messages.find((m) => m.type === "yjs.sync")!.update as string;
    Y.applyUpdate(docA, unb64(initial));
    updatesA.length = 0;

    // Concurrent offline edits on both clients.
    textA.insert(0, "AAA ");
    const updA = updatesA[0]!;
    updatesB.length = 0;
    textB.insert(textB.length, " BBB");
    const updB = updatesB[0]!;

    clientA.socket.send(JSON.stringify({ type: "yjs.update", update: b64(updA) }));
    clientB.socket.send(JSON.stringify({ type: "yjs.update", update: b64(updB) }));
    await clientA.waitFor((m) => m.filter((msg) => msg.type === "yjs.update").length >= 2);
    await clientB.waitFor((m) => m.filter((msg) => msg.type === "yjs.update").length >= 2);
    for (const msg of clientA.messages.filter((m) => m.type === "yjs.update")) {
      Y.applyUpdate(docB, unb64(msg.update as string));
    }
    for (const msg of clientB.messages.filter((m) => m.type === "yjs.update")) {
      Y.applyUpdate(docA, unb64(msg.update as string));
    }
    expect(textA.toString()).toBe(textB.toString());
    expect(textA.toString()).toContain("AAA");
    expect(textA.toString()).toContain("BBB");

    // Persistence: a third client loads the state via HTTP.
    const persisted = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/yjs`,
      headers: headers(owner),
    });
    expect(persisted.statusCode, persisted.body).toBe(200);
    const docC = new Y.Doc();
    Y.applyUpdate(docC, unb64((persisted.json() as { state: string }).state));
    expect(docC.getText("block:shared").toString()).toBe(textA.toString());

    // Viewer cannot apply updates (403).
    const forbidden = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/yjs/update`,
      headers: headers(viewer),
      payload: { update: b64(updA) },
    });
    expect(forbidden.statusCode).toBe(403);
    // Owner can apply via HTTP and receive WS broadcast.
    const beforeBroadcast = clientA.messages.filter((m) => m.type === "yjs.update").length;
    const docD = new Y.Doc();
    Y.applyUpdate(docD, unb64((persisted.json() as { state: string }).state));
    const docDUpdates: Uint8Array[] = [];
    docD.on("update", (u: Uint8Array) => docDUpdates.push(u));
    docD.getText("block:shared").insert(0, "HTTP ");
    const applied = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/yjs/update`,
      headers: headers(owner),
      payload: { update: b64(docDUpdates[0]!) },
    });
    expect(applied.statusCode, applied.body).toBe(200);
    await clientA.waitFor((m) => m.filter((msg) => msg.type === "yjs.update").length > beforeBroadcast);

    clientA.socket.close();
    clientB.socket.close();
  }, 30_000);

  it("allows public link guests to join Yjs multiplayer and persists public block edits", async () => {
    const stamp = Date.now();
    const owner = await register(`yjs-public-owner-${stamp}@example.com`, "Owner Public Yjs");
    const wsRes = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Public Yjs WS" },
    });
    const workspace = (wsRes.json() as { workspace: { id: string } }).workspace;
    const pageRes = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: headers(owner),
      payload: { title: "Public Yjs Page", text: "Seed text" },
    });
    const pageId = (pageRes.json() as { page: { id: string } }).page.id;
    const access = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: headers(owner),
      payload: { generalAccess: "public", publicLevel: "edit" },
    });
    expect(access.statusCode, access.body).toBe(200);
    const accessJson = access.json() as { generalAccess: { slug: string; level: string }; publicUrl: string };
    expect(accessJson.generalAccess.level).toBe("edit");
    const slug = accessJson.generalAccess.slug;

    const detail = await built.app.inject({ method: "GET", url: `/api/pages/${pageId}`, headers: headers(owner) });
    const blocks = (detail.json() as { blocks: Array<{ id: string; richText?: Array<{ text: string }> }> }).blocks;
    const block = blocks.find((item) => (item.richText ?? []).map((span) => span.text).join("") === "Seed text");
    expect(block).toBeTruthy();
    const blockId = block!.id;

    const guestMessages: Array<Record<string, unknown>> = [];
    const guestSocket = new WebSocket(
      `${wsBase}/ws?pageId=${encodeURIComponent(pageId)}&slug=${encodeURIComponent(slug)}&guestId=guest_test123&guestName=GuestTest`,
    );
    guestSocket.on("message", (raw) => guestMessages.push(JSON.parse(raw.toString()) as Record<string, unknown>));
    const guestOpened = new Promise<void>((resolve, reject) => {
      guestSocket.once("open", () => resolve());
      guestSocket.once("error", reject);
    });
    const waitGuest = async (predicate: (messages: Array<Record<string, unknown>>) => boolean, timeoutMs = 5000) => {
      const started = Date.now();
      while (!predicate(guestMessages)) {
        if (Date.now() - started > timeoutMs) throw new Error(`Timeout guest WS; ${JSON.stringify(guestMessages)}`);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    const ownerClient = openSocket(owner, pageId);
    await Promise.all([guestOpened, ownerClient.opened]);
    await waitGuest((messages) => messages.some((message) => message.type === "hello"));
    ownerClient.socket.send(JSON.stringify({ type: "yjs.sync", stateVector: b64(Y.encodeStateVector(new Y.Doc())) }));
    await ownerClient.waitFor((messages) => messages.some((message) => message.type === "yjs.sync"));

    const guestDoc = new Y.Doc();
    guestSocket.send(JSON.stringify({ type: "yjs.sync", stateVector: b64(Y.encodeStateVector(guestDoc)) }));
    await waitGuest((messages) => messages.some((message) => message.type === "yjs.sync"));
    const syncUpdate = guestMessages.find((message) => message.type === "yjs.sync")!.update as string;
    Y.applyUpdate(guestDoc, unb64(syncUpdate));
    expect(guestDoc.getText(`block:${blockId}`).toString()).toBe("Seed text");

    const guestUpdates: Uint8Array[] = [];
    guestDoc.on("update", (update: Uint8Array) => guestUpdates.push(update));
    guestDoc.getText(`block:${blockId}`).insert(guestDoc.getText(`block:${blockId}`).length, " + guest");
    guestSocket.send(JSON.stringify({ type: "yjs.update", update: b64(guestUpdates[0]!) }));
    await ownerClient.waitFor((messages) => messages.some((message) => message.type === "yjs.update"));
    const ownerDoc = new Y.Doc();
    Y.applyUpdate(
      ownerDoc,
      unb64(ownerClient.messages.find((message) => message.type === "yjs.sync")!.update as string),
    );
    for (const message of ownerClient.messages.filter((item) => item.type === "yjs.update")) {
      Y.applyUpdate(ownerDoc, unb64(message.update as string));
    }
    expect(ownerDoc.getText(`block:${blockId}`).toString()).toContain("+ guest");

    const publicYjs = await built.app.inject({ method: "GET", url: `/api/public/pages/${slug}/yjs` });
    expect(publicYjs.statusCode, publicYjs.body).toBe(200);
    const publicState = publicYjs.json() as { revision: number; state: string };
    const publicDoc = new Y.Doc();
    Y.applyUpdate(publicDoc, unb64(publicState.state));
    expect(publicDoc.getText(`block:${blockId}`).toString()).toContain("+ guest");

    const httpDoc = new Y.Doc();
    Y.applyUpdate(httpDoc, unb64(publicState.state));
    const httpUpdates: Uint8Array[] = [];
    httpDoc.on("update", (update: Uint8Array) => httpUpdates.push(update));
    httpDoc.getText(`block:${blockId}`).insert(httpDoc.getText(`block:${blockId}`).length, " + http");
    const httpUpdate = await built.app.inject({
      method: "POST",
      url: `/api/public/pages/${slug}/yjs/update`,
      payload: { update: b64(httpUpdates[0]!), guestId: "guest_http123" },
    });
    expect(httpUpdate.statusCode, httpUpdate.body).toBe(200);
    expect((httpUpdate.json() as { revision: number }).revision).toBeGreaterThan(publicState.revision);
    const publicYjsAfter = await built.app.inject({
      method: "GET",
      url: `/api/public/pages/${slug}/yjs?since=${publicState.revision}`,
    });
    const afterState = publicYjsAfter.json() as { revision: number; state?: string };
    expect(afterState.state).toBeTruthy();
    const afterDoc = new Y.Doc();
    Y.applyUpdate(afterDoc, unb64(afterState.state!));
    expect(afterDoc.getText(`block:${blockId}`).toString()).toContain("+ http");

    const publicPatch = await built.app.inject({
      method: "PATCH",
      url: `/api/public/pages/${slug}/blocks/${blockId}`,
      payload: { text: "Guest persisted text" },
    });
    expect(publicPatch.statusCode, publicPatch.body).toBe(200);
    const publicPage = await built.app.inject({ method: "GET", url: `/api/public/pages/${slug}` });
    expect(publicPage.statusCode, publicPage.body).toBe(200);
    expect(publicPage.body).toContain("Guest persisted text");
    expect((publicPage.json() as { page: { canEdit: boolean; publicLevel: string } }).page).toMatchObject({
      canEdit: true,
      publicLevel: "edit",
    });

    await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: headers(owner),
      payload: { generalAccess: "public", publicLevel: "view" },
    });
    const blockedPatch = await built.app.inject({
      method: "PATCH",
      url: `/api/public/pages/${slug}/blocks/${blockId}`,
      payload: { text: "Should fail" },
    });
    expect(blockedPatch.statusCode).toBe(404);

    guestSocket.close();
    ownerClient.socket.close();
  }, 30_000);
});
