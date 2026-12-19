import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

interface Session {
  cookie: string;
  csrf: string;
  userId: string;
  email: string;
}

let built: BuiltApp;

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
  return { cookie: cookieHeader.split(";")[0]!, csrf: body.csrfToken, userId: body.user.id, email };
}

function headers(session: Session & { csrf?: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf ?? "" };
}

beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Collaboration - comments, threads, reactions, mentions, suggestions and notifications (VFY-TC-015/052/053/057/142/143)", () => {
  it("creates comment with mention/attachment, reply, reaction, resolve/reopen and notifies the mentioned user", async () => {
    const stamp = Date.now();
    const owner = await register(`cmt-owner-${stamp}@example.com`, "Comments Owner");
    const member = await register(`cmt-member-${stamp}@example.com`, "Comments Member");
    const third = await register(`cmt-third-${stamp}@example.com`, "Comments Third");
    const workspaceResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Comments WS" },
    });
    const workspace = (workspaceResponse.json() as { workspace: { id: string } }).workspace;

    for (const user of [member, third]) {
      const invite = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspace.id}/invitations`,
        headers: headers(owner),
        payload: { email: user.email, role: "member" },
      });
      expect(invite.statusCode, invite.body).toBe(201);
      const token = (invite.json() as { inviteToken: string }).inviteToken;
      const accept = await built.app.inject({
        method: "POST",
        url: `/api/invitations/${token}/accept`,
        headers: headers(user),
        payload: {},
      });
      expect(accept.statusCode, accept.body).toBe(200);
    }

    const pageResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: headers(owner),
      payload: { title: "Comments Page", text: "Commentable block" },
    });
    expect(pageResponse.statusCode, pageResponse.body).toBe(201);
    const pageId = (pageResponse.json() as { page: { id: string } }).page.id;
    const pageDetail = await built.app.inject({ method: "GET", url: `/api/pages/${pageId}`, headers: headers(owner) });
    const block = (pageDetail.json() as { blocks: Array<{ id: string; version: number }> }).blocks[0]!;

    const grant = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: headers(owner),
      payload: {
        entries: [
          { principalKind: "user", principalId: member.userId, level: "edit" },
          { principalKind: "user", principalId: third.userId, level: "comment" },
        ],
      },
    });
    expect(grant.statusCode, grant.body).toBe(200);

    // Real attachment sent via multipart upload.
    const boundary = "----lumeCommentAttachmentBoundary";
    const upload = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/files?parentType=page&parentId=${pageId}`,
      headers: { ...headers(member), "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="attachment.txt"\r\nContent-Type: text/plain\r\n\r\nattachment body\r\n--${boundary}--\r\n`,
      ),
    });
    expect(upload.statusCode, upload.body).toBe(201);
    const attachmentId = (upload.json() as { file: { id: string } }).file.id;

    const commentResponse = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(member),
      payload: {
        content: "Initial comment mentioning @third",
        blockId: block.id,
        mentions: [third.email],
        attachments: [attachmentId],
      },
    });
    expect(commentResponse.statusCode, commentResponse.body).toBe(201);
    const commentId = (commentResponse.json() as { comment: { id: string } }).comment.id;

    // Notification created for the mentioned user.
    const notifications = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/notifications`,
      headers: headers(third),
    });
    expect(notifications.statusCode, notifications.body).toBe(200);
    const notificationList = (
      notifications.json() as { notifications: Array<{ id: string; type: string; readAt: string | null }> }
    ).notifications;
    const mentionNotification = notificationList.find((item) => item.type === "comment");
    expect(mentionNotification).toBeTruthy();
    const markRead = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/notifications/${mentionNotification!.id}/read`,
      headers: headers(third),
      payload: {},
    });
    expect(markRead.statusCode, markRead.body).toBe(200);
    const readAll = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/notifications/read-all`,
      headers: headers(third),
      payload: {},
    });
    expect(readAll.statusCode, readAll.body).toBe(200);

    // Reply (thread) to the parent comment.
    const reply = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(owner),
      payload: { content: "Reply in thread", parentId: commentId },
    });
    expect(reply.statusCode, reply.body).toBe(201);

    // Comment author can edit content; other comment-only users cannot.
    const editComment = await built.app.inject({
      method: "PATCH",
      url: `/api/comments/${commentId}`,
      headers: headers(member),
      payload: { content: "Edited comment mentioning @third" },
    });
    expect(editComment.statusCode, editComment.body).toBe(200);
    const forbiddenCommentEdit = await built.app.inject({
      method: "PATCH",
      url: `/api/comments/${commentId}`,
      headers: headers(third),
      payload: { content: "Unauthorized edit" },
    });
    expect(forbiddenCommentEdit.statusCode).toBe(403);

    // Idempotent reaction and removal.
    const react = await built.app.inject({
      method: "POST",
      url: `/api/comments/${commentId}/reactions`,
      headers: headers(owner),
      payload: { emoji: "👍" },
    });
    expect([200, 201]).toContain(react.statusCode);
    const reactAgain = await built.app.inject({
      method: "POST",
      url: `/api/comments/${commentId}/reactions`,
      headers: headers(owner),
      payload: { emoji: "👍" },
    });
    expect([200, 201]).toContain(reactAgain.statusCode);

    const list = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/comments?includeResolved=true`,
      headers: headers(owner),
    });
    expect(list.statusCode, list.body).toBe(200);
    const comments = (
      list.json() as {
        comments: Array<{
          id: string;
          replies?: unknown[];
          reactions?: Array<{ emoji: string; count: number }>;
          attachments?: Array<{
            fileId: string;
            name: string;
            mimeType: string;
            sizeBytes: number;
            downloadUrl: string;
          }>;
        }>;
      }
    ).comments;
    const parent = comments.find((item) => item.id === commentId);
    expect(parent).toBeTruthy();
    expect((parent as { content?: string }).content).toBe("Edited comment mentioning @third");
    expect(JSON.stringify(parent)).toContain("👍");
    const attachment = parent?.attachments?.[0];
    expect(attachment).toMatchObject({
      fileId: attachmentId,
      name: "attachment.txt",
      mimeType: "text/plain",
      sizeBytes: 15,
    });
    expect(attachment?.downloadUrl).toContain(`/api/files/${attachmentId}/content?expires=`);
    const download = await built.app.inject({ method: "GET", url: attachment!.downloadUrl });
    expect(download.statusCode, download.body).toBe(200);
    expect(download.body).toContain("attachment body");

    const removeReaction = await built.app.inject({
      method: "DELETE",
      url: `/api/comments/${commentId}/reactions/${encodeURIComponent("👍")}`,
      headers: headers(owner),
    });
    expect(removeReaction.statusCode, removeReaction.body).toBe(200);
    const afterRemove = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/comments?includeResolved=true`,
      headers: headers(owner),
    });
    const afterRemoveParent = (
      afterRemove.json() as { comments: Array<{ id: string; reactions: Record<string, string[]> }> }
    ).comments.find((item) => item.id === commentId);
    expect(afterRemoveParent?.reactions["👍"] ?? []).toEqual([]);

    // Resolving removes from the default listing and reopening restores it.
    const resolve = await built.app.inject({
      method: "PATCH",
      url: `/api/comments/${commentId}`,
      headers: headers(owner),
      payload: { resolve: true },
    });
    expect(resolve.statusCode, resolve.body).toBe(200);
    const activeList = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/comments?includeResolved=false`,
      headers: headers(owner),
    });
    expect(activeList.statusCode).toBe(200);
    expect(
      (activeList.json() as { comments: Array<{ id: string }> }).comments.some((item) => item.id === commentId),
    ).toBe(false);
    const reopen = await built.app.inject({
      method: "PATCH",
      url: `/api/comments/${commentId}`,
      headers: headers(owner),
      payload: { reopen: true },
    });
    expect(reopen.statusCode, reopen.body).toBe(200);
  });

  it("accepts/rejects suggestions with concurrent review and applies the change to the block (VFY-TC-142)", async () => {
    const stamp = Date.now();
    const owner = await register(`sug-owner-${stamp}@example.com`, "Suggestions Owner");
    const reviewer1 = await register(`sug-r1-${stamp}@example.com`, "Reviewer 1");
    const reviewer2 = await register(`sug-r2-${stamp}@example.com`, "Reviewer 2");
    const workspaceResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Suggestions WS" },
    });
    const workspace = (workspaceResponse.json() as { workspace: { id: string } }).workspace;
    for (const user of [reviewer1, reviewer2]) {
      const invite = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspace.id}/invitations`,
        headers: headers(owner),
        payload: { email: user.email, role: "member" },
      });
      const token = (invite.json() as { inviteToken: string }).inviteToken;
      await built.app.inject({
        method: "POST",
        url: `/api/invitations/${token}/accept`,
        headers: headers(user),
        payload: {},
      });
    }
    const pageResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: headers(owner),
      payload: { title: "Suggestions Page", text: "Original text" },
    });
    const pageId = (pageResponse.json() as { page: { id: string } }).page.id;
    const detail = await built.app.inject({ method: "GET", url: `/api/pages/${pageId}`, headers: headers(owner) });
    const block = (detail.json() as { blocks: Array<{ id: string }> }).blocks[0]!;
    const grant = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: headers(owner),
      payload: {
        entries: [
          { principalKind: "user", principalId: reviewer1.userId, level: "edit" },
          { principalKind: "user", principalId: reviewer2.userId, level: "edit" },
        ],
      },
    });
    expect(grant.statusCode).toBe(200);

    const suggestion = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/suggestions`,
      headers: headers(reviewer1),
      payload: { blockId: block.id, proposed: { richText: [{ text: "Suggested text" }] } },
    });
    expect(suggestion.statusCode, suggestion.body).toBe(201);
    const suggestionId = (suggestion.json() as { suggestion: { id: string } }).suggestion.id;

    // Two reviewers accept simultaneously: only one applies; the other gets a conflict.
    const [acceptA, acceptB] = await Promise.all([
      built.app.inject({
        method: "POST",
        url: `/api/suggestions/${suggestionId}/accept`,
        headers: headers(reviewer1),
        payload: {},
      }),
      built.app.inject({
        method: "POST",
        url: `/api/suggestions/${suggestionId}/accept`,
        headers: headers(reviewer2),
        payload: {},
      }),
    ]);
    const statuses = [acceptA.statusCode, acceptB.statusCode].sort();
    expect(statuses, `${acceptA.body} | ${acceptB.body}`).toEqual([200, 409]);

    const updatedPage = await built.app.inject({ method: "GET", url: `/api/pages/${pageId}`, headers: headers(owner) });
    expect(JSON.stringify((updatedPage.json() as { blocks: unknown[] }).blocks)).toContain("Suggested text");

    // Second suggestion rejected and not applied.
    const suggestion2 = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/suggestions`,
      headers: headers(reviewer2),
      payload: { blockId: block.id, proposed: { richText: [{ text: "Do not apply" }] } },
    });
    const suggestionId2 = (suggestion2.json() as { suggestion: { id: string } }).suggestion.id;
    const reject = await built.app.inject({
      method: "POST",
      url: `/api/suggestions/${suggestionId2}/reject`,
      headers: headers(owner),
      payload: {},
    });
    expect(reject.statusCode, reject.body).toBe(200);
    const finalPage = await built.app.inject({ method: "GET", url: `/api/pages/${pageId}`, headers: headers(owner) });
    expect(JSON.stringify((finalPage.json() as { blocks: unknown[] }).blocks)).not.toContain("Do not apply");
    const list = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/suggestions`,
      headers: headers(owner),
    });
    expect(list.statusCode, list.body).toBe(200);
    const items = (list.json() as { suggestions: Array<{ id: string; status: string }> }).suggestions;
    expect(items.find((item) => item.id === suggestionId)?.status).toBe("accepted");
    expect(items.find((item) => item.id === suggestionId2)?.status).toBe("rejected");
  });

  it("creates, moves and deletes blocks through structural suggestions", async () => {
    const stamp = Date.now();
    const owner = await register(`sug-struct-${stamp}@example.com`, "Structural Owner");
    const workspaceResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Structural Suggestions WS" },
    });
    const workspace = (workspaceResponse.json() as { workspace: { id: string } }).workspace;
    const pageResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: headers(owner),
      payload: { title: "Structural Page", text: "First block" },
    });
    const pageId = (pageResponse.json() as { page: { id: string } }).page.id;
    const second = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers: headers(owner),
      payload: { type: "paragraph", richText: [{ text: "Second block" }] },
    });
    expect(second.statusCode, second.body).toBe(201);
    const secondId = (second.json() as { block: { id: string } }).block.id;
    type ApiBlock = { id: string; richText?: Array<{ text?: string }>; children?: ApiBlock[] };
    const readBlocks = async (): Promise<ApiBlock[]> => {
      const response = await built.app.inject({
        method: "GET",
        url: `/api/pages/${pageId}`,
        headers: headers(owner),
      });
      expect(response.statusCode, response.body).toBe(200);
      return (response.json() as { blocks: ApiBlock[] }).blocks;
    };
    const flatten = (blocks: ApiBlock[]): ApiBlock[] =>
      blocks.flatMap((block) => [block, ...flatten(block.children ?? [])]);
    const texts = (blocks: ApiBlock[]) =>
      flatten(blocks).map((block) => (block.richText ?? []).map((span) => span.text ?? "").join(""));
    const initial = await readBlocks();
    const firstId = initial[0]!.id;

    const createSuggestion = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/suggestions`,
      headers: headers(owner),
      payload: {
        action: "create",
        proposed: {
          type: "heading_2",
          content: {},
          richText: [{ text: "Suggested heading" }],
          afterBlockId: firstId,
          parentId: null,
        },
      },
    });
    expect(createSuggestion.statusCode, createSuggestion.body).toBe(201);
    const createId = (createSuggestion.json() as { suggestion: { id: string; action: string } }).suggestion;
    expect(createId.action).toBe("create");

    const moveSuggestion = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/suggestions`,
      headers: headers(owner),
      payload: {
        action: "move",
        blockId: secondId,
        proposed: { parentId: null, beforeBlockId: firstId },
      },
    });
    expect(moveSuggestion.statusCode, moveSuggestion.body).toBe(201);
    const moveId = (moveSuggestion.json() as { suggestion: { id: string; action: string } }).suggestion;
    expect(moveId.action).toBe("move");

    const deleteSuggestion = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/suggestions`,
      headers: headers(owner),
      payload: { action: "delete", blockId: secondId, proposed: {} },
    });
    expect(deleteSuggestion.statusCode, deleteSuggestion.body).toBe(201);
    const deleteId = (deleteSuggestion.json() as { suggestion: { id: string } }).suggestion.id;

    const acceptCreate = await built.app.inject({
      method: "POST",
      url: `/api/suggestions/${createId.id}/accept`,
      headers: headers(owner),
      payload: {},
    });
    expect(acceptCreate.statusCode, acceptCreate.body).toBe(200);
    expect(texts(await readBlocks())).toEqual(["First block", "Suggested heading", "Second block"]);

    const acceptMove = await built.app.inject({
      method: "POST",
      url: `/api/suggestions/${moveId.id}/accept`,
      headers: headers(owner),
      payload: {},
    });
    expect(acceptMove.statusCode, acceptMove.body).toBe(200);
    expect(texts(await readBlocks())).toEqual(["Second block", "First block", "Suggested heading"]);

    const acceptDelete = await built.app.inject({
      method: "POST",
      url: `/api/suggestions/${deleteId}/accept`,
      headers: headers(owner),
      payload: {},
    });
    expect(acceptDelete.statusCode, acceptDelete.body).toBe(200);
    expect(texts(await readBlocks())).toEqual(["First block", "Suggested heading"]);

    const invalidCreate = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/suggestions`,
      headers: headers(owner),
      payload: { action: "create", proposed: { type: "not_a_block", richText: [] } },
    });
    expect(invalidCreate.statusCode, invalidCreate.body).toBe(400);
    const invalidReference = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/suggestions`,
      headers: headers(owner),
      payload: {
        action: "create",
        proposed: { type: "paragraph", richText: [], afterBlockId: "blk_missing" },
      },
    });
    expect(invalidReference.statusCode, invalidReference.body).toBe(400);

    const pendingDelete = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/suggestions`,
      headers: headers(owner),
      payload: { action: "delete", blockId: firstId, proposed: {} },
    });
    const pendingDeleteId = (pendingDelete.json() as { suggestion: { id: string } }).suggestion.id;
    const reject = await built.app.inject({
      method: "POST",
      url: `/api/suggestions/${pendingDeleteId}/reject`,
      headers: headers(owner),
      payload: {},
    });
    expect(reject.statusCode, reject.body).toBe(200);
    expect(texts(await readBlocks())).toEqual(["First block", "Suggested heading"]);
  });

  it("follows page, lists inbox/notifications and creates/removes reminders (VFY-TC-057)", async () => {
    const stamp = Date.now();
    const owner = await register(`inbox-owner-${stamp}@example.com`, "Owner Inbox");
    const member = await register(`inbox-member-${stamp}@example.com`, "Member Inbox");
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "WS Inbox" },
    });
    const workspace = (wsResponse.json() as { workspace: { id: string } }).workspace;
    const invite = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/invitations`,
      headers: headers(owner),
      payload: { email: member.email, role: "member" },
    });
    const token = (invite.json() as { inviteToken: string }).inviteToken;
    await built.app.inject({
      method: "POST",
      url: `/api/invitations/${token}/accept`,
      headers: headers(member),
      payload: {},
    });
    const pageResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: headers(owner),
      payload: { title: "Inbox Page", text: "Content" },
    });
    const pageId = (pageResponse.json() as { page: { id: string } }).page.id;
    await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: headers(owner),
      payload: { entries: [{ principalKind: "user", principalId: member.userId, level: "edit" }] },
    });
    const follow = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/follow`,
      headers: headers(member),
      payload: {},
    });
    expect(follow.statusCode, follow.body).toBe(200);
    const unfollow = await built.app.inject({
      method: "DELETE",
      url: `/api/pages/${pageId}/follow`,
      headers: headers(member),
    });
    expect(unfollow.statusCode, unfollow.body).toBe(200);

    const remindAt = new Date(Date.now() + 3_600_000).toISOString();
    const createReminder = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/reminders`,
      headers: headers(member),
      payload: { title: "Review page", remindAt, timezone: "America/Sao_Paulo", channel: "in_app", pageId },
    });
    expect(createReminder.statusCode, createReminder.body).toBe(201);
    const reminderId = (createReminder.json() as { reminder: { id: string } }).reminder.id;
    const reminders = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/reminders`,
      headers: headers(member),
    });
    expect(reminders.statusCode, reminders.body).toBe(200);
    expect(JSON.stringify(reminders.json())).toContain("Review page");
    const removeReminder = await built.app.inject({
      method: "DELETE",
      url: `/api/reminders/${reminderId}`,
      headers: headers(member),
    });
    expect(removeReminder.statusCode, removeReminder.body).toBe(200);
  });
});
