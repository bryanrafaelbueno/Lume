import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

async function register(email: string, name: string) {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name, password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id, email };
}

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

async function uploadFile(
  session: { cookie: string; csrf: string },
  workspaceId: string,
  filename: string,
  mimeType: string,
  content: string,
) {
  const boundary = `----lumeEmojiBoundary${Date.now()}`;
  const response = await built.app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/files`,
    headers: { ...headers(session), "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mimeType}\r\n\r\n${content}\r\n--${boundary}--\r\n`,
    ),
  });
  expect(response.statusCode, response.body).toBe(201);
  return (response.json() as { file: { id: string } }).file.id;
}

beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test", signingSecret: "emojis-test-secret" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Workspace custom emojis", () => {
  it("creates, validates, edits, restricts and deletes custom emojis with permissions", async () => {
    const stamp = Date.now();
    const owner = await register(`emoji-owner-${stamp}@example.com`, "Emoji Owner");
    const member = await register(`emoji-member-${stamp}@example.com`, "Emoji Member");
    const other = await register(`emoji-other-${stamp}@example.com`, "Emoji Other");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Emoji Workspace" },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
    for (const user of [member, other]) {
      const invite = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/invitations`,
        headers: headers(owner),
        payload: { email: user.email, role: "member" },
      });
      const accepted = await built.app.inject({
        method: "POST",
        url: `/api/invitations/${(invite.json() as { inviteToken: string }).inviteToken}/accept`,
        headers: headers(user),
      });
      expect(accepted.statusCode, accepted.body).toBe(200);
    }
    const pngBytes = "fake-png-bytes-for-emoji";
    const imageFileId = await uploadFile(member, workspaceId, "party-parrot.png", "image/png", pngBytes);
    const secondImageFileId = await uploadFile(owner, workspaceId, "rocket.png", "image/png", `${pngBytes}-2`);
    const textFileId = await uploadFile(owner, workspaceId, "notes.txt", "text/plain", "not an image");

    const emptyList = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/emojis`,
      headers: { cookie: member.cookie },
    });
    expect(emptyList.statusCode, emptyList.body).toBe(200);
    expect(emptyList.json()).toMatchObject({ emojis: [], restrictCreation: false, canCreate: true });

    const invalidName = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/emojis`,
      headers: headers(member),
      payload: { name: "bad name!", fileId: imageFileId },
    });
    expect(invalidName.statusCode).toBe(400);
    const invalidFile = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/emojis`,
      headers: headers(member),
      payload: { name: "bad-file", fileId: textFileId },
    });
    expect(invalidFile.statusCode).toBe(400);
    const missingFile = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/emojis`,
      headers: headers(member),
      payload: { name: "missing-file", fileId: "fil_missing" },
    });
    expect(missingFile.statusCode).toBe(400);

    const created = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/emojis`,
      headers: headers(member),
      payload: { name: "Party Parrot", fileId: imageFileId },
    });
    expect(created.statusCode, created.body).toBe(201);
    const emoji = (
      created.json() as {
        emoji: {
          id: string;
          name: string;
          fileId: string;
          url: string;
          createdByName: string;
          isOwner: boolean;
          canManage: boolean;
        };
      }
    ).emoji;
    expect(emoji).toMatchObject({
      name: "party-parrot",
      fileId: imageFileId,
      url: `/api/icons/file/${imageFileId}`,
      createdByName: "Emoji Member",
      isOwner: true,
      canManage: true,
    });
    const duplicate = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/emojis`,
      headers: headers(owner),
      payload: { name: "PARTY-PARROT", fileId: secondImageFileId },
    });
    expect(duplicate.statusCode).toBe(409);

    const listForOwner = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/emojis`,
      headers: { cookie: owner.cookie },
    });
    expect(
      (listForOwner.json() as { emojis: Array<{ id: string; isOwner: boolean; canManage: boolean }> }).emojis.find(
        (item) => item.id === emoji.id,
      ),
    ).toMatchObject({ isOwner: false, canManage: true });

    const otherEdit = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}/emojis/${emoji.id}`,
      headers: headers(other),
      payload: { name: "hijacked" },
    });
    expect(otherEdit.statusCode).toBe(403);
    const ownerEdit = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}/emojis/${emoji.id}`,
      headers: headers(owner),
      payload: { name: "Party Bird" },
    });
    expect(ownerEdit.statusCode, ownerEdit.body).toBe(200);
    expect((ownerEdit.json() as { emoji: { name: string } }).emoji.name).toBe("party-bird");

    const restrict = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { restrictCustomEmojiCreation: true } },
    });
    expect(restrict.statusCode, restrict.body).toBe(200);
    const memberCreateRestricted = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/emojis`,
      headers: headers(member),
      payload: { name: "blocked-emoji", fileId: secondImageFileId },
    });
    expect(memberCreateRestricted.statusCode).toBe(403);
    const ownerCreate = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/emojis`,
      headers: headers(owner),
      payload: { name: "rocket", fileId: secondImageFileId },
    });
    expect(ownerCreate.statusCode, ownerCreate.body).toBe(201);
    const ownerEmojiId = (ownerCreate.json() as { emoji: { id: string } }).emoji.id;
    const memberListRestricted = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/emojis`,
      headers: { cookie: member.cookie },
    });
    expect(memberListRestricted.json()).toMatchObject({ restrictCreation: true, canCreate: false });
    const memberEditsOwn = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}/emojis/${emoji.id}`,
      headers: headers(member),
      payload: { name: "party-parrot" },
    });
    expect(memberEditsOwn.statusCode, memberEditsOwn.body).toBe(200);
    const otherDelete = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspaceId}/emojis/${emoji.id}`,
      headers: headers(other),
    });
    expect(otherDelete.statusCode).toBe(403);
    const ownerDelete = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspaceId}/emojis/${ownerEmojiId}`,
      headers: headers(owner),
    });
    expect(ownerDelete.statusCode, ownerDelete.body).toBe(200);
    const memberDeleteOwn = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspaceId}/emojis/${emoji.id}`,
      headers: headers(member),
    });
    expect(memberDeleteOwn.statusCode, memberDeleteOwn.body).toBe(200);
    const afterDelete = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/emojis`,
      headers: { cookie: owner.cookie },
    });
    expect((afterDelete.json() as { emojis: unknown[] }).emojis).toHaveLength(0);
  });
});
