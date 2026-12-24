import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({
    config: {
      nodeEnv: "test",
      signingSecret: "product-update-segment-secret",
      mailProvider: "resend",
      resendApiKey: "re_test_key",
      mailFrom: "Lume <no-reply@example.com>",
      aiProvider: "none",
    },
    memoryDb: true,
  });
});
afterAll(async () => {
  await built.close();
});

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

async function registerEmail(email: string, name: string) {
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

async function invite(
  owner: { cookie: string; csrf: string },
  member: { cookie: string; csrf: string; email: string },
  workspaceId: string,
  role: "admin" | "member" | "guest",
) {
  const response = await built.app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/invitations`,
    headers: headers(owner),
    payload: { email: member.email, role },
  });
  expect(response.statusCode, response.body).toBe(201);
  const token = (response.json() as { inviteToken: string }).inviteToken;
  const accept = await built.app.inject({
    method: "POST",
    url: `/api/invitations/${token}/accept`,
    headers: headers(member),
  });
  expect(accept.statusCode, accept.body).toBe(200);
}

async function enableUpdates(user: { cookie: string; csrf: string }) {
  const response = await built.app.inject({
    method: "PATCH",
    url: "/api/users/me",
    headers: headers(user),
    payload: { notificationPreferences: { productUpdateEmails: true } },
  });
  expect(response.statusCode, response.body).toBe(200);
}

describe("Product update audience segments", () => {
  it("filters opted-in recipients by roles, groups, email domains and exclusions and stores segment", async () => {
    const stamp = Date.now();
    const owner = await registerEmail(`segment-owner-${stamp}@alpha.test`, "Segment Owner");
    const admin = await registerEmail(`segment-admin-${stamp}@alpha.test`, "Segment Admin");
    const memberA = await registerEmail(`segment-members-${stamp}@alpha.test`, "Segment Member A");
    const memberB = await registerEmail(`segment-memberb-${stamp}@beta.test`, "Segment Member B");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: `Segment WS ${stamp}` },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
    await invite(owner, admin, workspaceId, "admin");
    await invite(owner, memberA, workspaceId, "member");
    await invite(owner, memberB, workspaceId, "member");
    for (const user of [owner, admin, memberA, memberB]) await enableUpdates(user);

    const groupResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/groups`,
      headers: headers(owner),
      payload: { name: "Design", memberIds: [memberA.userId] },
    });
    expect(groupResponse.statusCode, groupResponse.body).toBe(201);
    const groupId = (groupResponse.json() as { group: { id: string } }).group.id;

    const queue = (segment: Record<string, unknown>, subject = "Segmented update") =>
      built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/product-updates`,
        headers: headers(owner),
        payload: { subject, body: "Body for segment test", segment },
      });
    const deliveriesFor = async (campaignId: string) => {
      const response = await built.app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/product-updates/${campaignId}/deliveries`,
        headers: headers(owner),
      });
      expect(response.statusCode, response.body).toBe(200);
      return response.json() as {
        campaign: { segment: Record<string, unknown> | null; recipientCount: number };
        deliveries: Array<{ email: string; userName: string | null }>;
      };
    };

    const adminCampaign = await queue({ roles: ["admin"] }, "Admins only");
    expect(adminCampaign.statusCode, adminCampaign.body).toBe(201);
    const adminBody = adminCampaign.json() as {
      campaign: { id: string; recipientCount: number; segment: { roles: string[] } };
    };
    expect(adminBody.campaign.recipientCount).toBe(1);
    expect(adminBody.campaign.segment).toEqual({ roles: ["admin"] });
    const adminDeliveries = await deliveriesFor(adminBody.campaign.id);
    expect(adminDeliveries.deliveries.map((row) => row.email)).toEqual([admin.email]);
    expect(adminDeliveries.campaign.segment).toEqual({ roles: ["admin"] });

    const alphaMembers = await queue({ roles: ["member"], emailDomains: ["@ALPHA.test"] }, "Alpha members");
    expect(alphaMembers.statusCode, alphaMembers.body).toBe(201);
    const alphaBody = alphaMembers.json() as { campaign: { id: string; recipientCount: number } };
    expect(alphaBody.campaign.recipientCount).toBe(1);
    const alphaDeliveries = await deliveriesFor(alphaBody.campaign.id);
    expect(alphaDeliveries.deliveries.map((row) => row.email)).toEqual([memberA.email]);
    expect(alphaDeliveries.campaign.segment).toEqual({ roles: ["member"], emailDomains: ["alpha.test"] });

    const groupCampaign = await queue({ groupIds: [groupId] }, "Design group");
    expect(groupCampaign.statusCode, groupCampaign.body).toBe(201);
    const groupBody = groupCampaign.json() as { campaign: { id: string; recipientCount: number } };
    expect(groupBody.campaign.recipientCount).toBe(1);
    expect((await deliveriesFor(groupBody.campaign.id)).deliveries.map((row) => row.email)).toEqual([memberA.email]);

    const betaCampaign = await queue({ roles: ["member"], emailDomains: ["beta.test"] }, "Beta members");
    expect(betaCampaign.statusCode, betaCampaign.body).toBe(201);
    expect(((await betaCampaign.json()) as { campaign: { recipientCount: number } }).campaign.recipientCount).toBe(1);
    expect(
      (await deliveriesFor((betaCampaign.json() as { campaign: { id: string } }).campaign.id)).deliveries.map(
        (row) => row.email,
      ),
    ).toEqual([memberB.email]);

    const excludedAll = await queue({ groupIds: [groupId], excludeUserIds: [memberA.userId] });
    expect(excludedAll.statusCode).toBe(400);
    expect(excludedAll.body).toContain("No workspace members match this audience segment");

    const ownersOnly = await queue({ roles: ["owner"] }, "Owners only");
    expect(ownersOnly.statusCode, ownersOnly.body).toBe(201);
    expect(((await ownersOnly.json()) as { campaign: { recipientCount: number } }).campaign.recipientCount).toBe(1);

    const invalidGroup = await queue({ groupIds: ["grp_missing"] });
    expect(invalidGroup.statusCode).toBe(400);
    expect(invalidGroup.body).toContain("outside this workspace");

    const invalidDomain = await queue({ emailDomains: ["bad domain"] });
    expect(invalidDomain.statusCode).toBe(400);
    expect(invalidDomain.body).toContain("Invalid email domain");

    const memberForbidden = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/product-updates`,
      headers: headers(memberA),
      payload: { subject: "Nope", body: "Nope", segment: { roles: ["owner"] } },
    });
    expect(memberForbidden.statusCode).toBe(403);

    const list = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/product-updates`,
      headers: headers(owner),
    });
    expect(list.statusCode, list.body).toBe(200);
    const listBody = list.json() as {
      campaigns: Array<{ id: string; segment: { roles?: string[]; emailDomains?: string[] } | null }>;
    };
    expect(listBody.campaigns.find((campaign) => campaign.id === adminBody.campaign.id)?.segment).toEqual({
      roles: ["admin"],
    });
    expect(listBody.campaigns.find((campaign) => campaign.id === alphaBody.campaign.id)?.segment).toEqual({
      roles: ["member"],
      emailDomains: ["alpha.test"],
    });

    const audit = await built.ctx.db.query<{ metadata: Record<string, unknown> }>(
      "SELECT metadata FROM audit_logs WHERE workspace_id = $1 AND action = 'product_update.queued' ORDER BY created_at ASC",
      [workspaceId],
    );
    expect(audit.rows.some((row) => JSON.stringify(row.metadata).includes('"roles":["admin"]'))).toBe(true);
  });
});
