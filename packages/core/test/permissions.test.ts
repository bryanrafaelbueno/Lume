import { describe, expect, it } from "vitest";
import {
  type AclEntry,
  canPerform,
  canWorkspaceAction,
  capabilitiesAllow,
  effectiveAccess,
  guestLimitForPlan,
  hasCapability,
  normalizeCapabilities,
  type Principal,
  type ResourceNode,
  type TeamspaceInfo,
} from "../src";

const member: Principal = { userId: "u1", role: "member", groupIds: ["g1"], teamspaceRoles: {} };
const guest: Principal = { userId: "u2", role: "guest", groupIds: [], isGuest: true };
const restricted: Principal = { userId: "u3", role: "restricted", groupIds: [] };

function node(id: string, extra: Partial<ResourceNode> = {}): ResourceNode {
  return { id, workspaceId: "w1", type: "page", ...extra };
}

function map(...nodes: ResourceNode[]): Map<string, ResourceNode> {
  return new Map(nodes.map((item) => [item.id, item]));
}

describe("Permissions - VFY-TC-007 precedence, inheritance, unlink and broadest wins", () => {
  const parent = node("parent", { createdBy: "owner" });
  const child = node("child", { parentId: "parent", createdBy: "owner" });
  const resources = map(parent, child);
  const acl: AclEntry[] = [
    {
      resourceType: "page",
      resourceId: "parent",
      principalKind: "group",
      principalId: "g1",
      level: "view",
    },
    {
      resourceType: "page",
      resourceId: "child",
      principalKind: "user",
      principalId: "u1",
      level: "edit",
    },
  ];

  it("inherits parent grants and combines with direct grants using broadest wins", () => {
    const result = effectiveAccess({ principal: member, resource: child, resources, acl });
    expect(result.level).toBe("edit");
    expect(result.sources.map((source) => source.source)).toEqual(expect.arrayContaining(["group", "direct"]));
  });

  it("stops inheritance when the child is unlinked from parent", () => {
    const unlinked = node("child", {
      parentId: "parent",
      createdBy: "owner",
      unlinkedFromParent: true,
    });
    const result = effectiveAccess({
      principal: member,
      resource: unlinked,
      resources: map(parent, unlinked),
      acl,
    });
    expect(result.level).toBe("edit");
    const withoutDirect: AclEntry[] = [acl[0]!];
    expect(
      effectiveAccess({
        principal: member,
        resource: unlinked,
        resources: map(parent, unlinked),
        acl: withoutDirect,
      }).level,
    ).toBe("none");
  });

  it("propagates grants through intermediate nodes unless an intermediate is unlinked", () => {
    const middle = node("middle", {
      parentId: "parent",
      createdBy: "owner",
      unlinkedFromParent: true,
    });
    const leaf = node("leaf", { parentId: "middle", createdBy: "owner" });
    const result = effectiveAccess({
      principal: member,
      resource: leaf,
      resources: map(parent, middle, leaf),
      acl: [acl[0]!],
    });
    expect(result.level).toBe("none");
  });

  it("grants creator full access and applies private-section override to inherited grants", () => {
    const result = effectiveAccess({ principal: member, resource: child, resources, acl: [] });
    expect(result.level).toBe("none");
    const own = effectiveAccess({
      principal: { ...member, userId: "owner" },
      resource: child,
      resources,
      acl: [],
    });
    expect(own.level).toBe("full");
    const privatePage = node("priv", {
      parentId: "parent",
      createdBy: "owner",
      inPrivateSection: true,
    });
    const privateAccess = effectiveAccess({
      principal: member,
      resource: privatePage,
      resources: map(parent, privatePage),
      acl: [acl[0]!],
    });
    expect(privateAccess.level).toBe("none");
  });

  it("applies optional explicit deny when enabled and honors break-glass", () => {
    const denyAcl: AclEntry[] = [
      ...acl,
      {
        resourceType: "page",
        resourceId: "child",
        principalKind: "user",
        principalId: "u1",
        level: "none",
        denied: true,
      },
    ];
    expect(effectiveAccess({ principal: member, resource: child, resources, acl: denyAcl }).level).toBe("edit");
    const denied = effectiveAccess({
      principal: member,
      resource: child,
      resources,
      acl: denyAcl,
      workspaceSettings: { denyOverrides: true },
    });
    expect(denied).toMatchObject({ level: "none", denied: true });
    const breakGlass = effectiveAccess({
      principal: member,
      resource: child,
      resources,
      acl: denyAcl,
      workspaceSettings: { denyOverrides: true, breakGlassUserIds: ["u1"] },
    });
    expect(breakGlass.level).toBe("edit");
    expect(breakGlass.denied).toBe(false);
  });

  it("maps access levels to actions", () => {
    expect(canPerform("view", "view")).toBe(true);
    expect(canPerform("view", "comment")).toBe(false);
    expect(canPerform("comment", "comment")).toBe(true);
    expect(canPerform("comment", "edit_content")).toBe(false);
    expect(canPerform("edit", "edit_content")).toBe(true);
    expect(canPerform("edit", "share")).toBe(false);
    expect(canPerform("full", "edit_structure")).toBe(true);
    expect(canPerform("full", "share")).toBe(true);
  });
});

describe("Permissions - VFY-TC-008 teamspaces, groups, guests and restricted members", () => {
  const teamspace: TeamspaceInfo = {
    id: "ts1",
    isDefault: true,
    defaultLevel: "view",
    members: { u4: "member" },
  };
  const teamspaces = new Map([["ts1", teamspace]]);

  it("gives teamspace owners full access and members the default level", () => {
    const page = node("p1", { teamspaceId: "ts1", createdBy: "owner" });
    const owner = effectiveAccess({
      principal: { ...member, teamspaceRoles: { ts1: "owner" } },
      resource: page,
      resources: map(page),
      acl: [],
      teamspaces,
    });
    expect(owner.level).toBe("full");
    const memberAccess = effectiveAccess({
      principal: { ...member, userId: "u4", groupIds: [], teamspaceRoles: { ts1: "member" } },
      resource: page,
      resources: map(page),
      acl: [],
      teamspaces,
    });
    expect(memberAccess.level).toBe("view");
  });

  it("gives default teamspace access to members but not restricted members or guests", () => {
    const page = node("p1", { teamspaceId: "ts1", createdBy: "owner" });
    expect(
      effectiveAccess({
        principal: member,
        resource: page,
        resources: map(page),
        acl: [],
        teamspaces,
      }).level,
    ).toBe("view");
    expect(
      effectiveAccess({
        principal: restricted,
        resource: page,
        resources: map(page),
        acl: [],
        teamspaces,
      }).level,
    ).toBe("none");
    expect(
      effectiveAccess({
        principal: guest,
        resource: page,
        resources: map(page),
        acl: [],
        teamspaces,
      }).level,
    ).toBe("none");
  });

  it("never grants workspace-wide access to guests or restricted members", () => {
    const page = node("p1", { generalAccess: "workspace" });
    expect(effectiveAccess({ principal: member, resource: page, resources: map(page), acl: [] }).level).toBe("view");
    expect(effectiveAccess({ principal: restricted, resource: page, resources: map(page), acl: [] }).level).toBe(
      "none",
    );
    expect(effectiveAccess({ principal: guest, resource: page, resources: map(page), acl: [] }).level).toBe("none");
  });

  it("caps guest access at edit and blocks guests when disabled", () => {
    const page = node("p1", { createdBy: "owner" });
    const acl: AclEntry[] = [
      {
        resourceType: "page",
        resourceId: "p1",
        principalKind: "user",
        principalId: "u2",
        level: "full",
      },
    ];
    expect(effectiveAccess({ principal: guest, resource: page, resources: map(page), acl }).level).toBe("edit");
    expect(
      effectiveAccess({
        principal: guest,
        resource: page,
        resources: map(page),
        acl,
        workspaceSettings: { disableGuests: true },
      }).level,
    ).toBe("none");
  });

  it("enforces workspace role matrix and guest plan limit", () => {
    expect(canWorkspaceAction("owner", "manage_billing")).toBe(true);
    expect(canWorkspaceAction("admin", "manage_billing")).toBe(false);
    expect(canWorkspaceAction("admin", "manage_members")).toBe(true);
    expect(canWorkspaceAction("member", "manage_members")).toBe(false);
    expect(canWorkspaceAction("guest", "manage_integrations")).toBe(false);
    // Open source edition (ADR-0001): no commercial guest quota.
    expect(guestLimitForPlan("free")).toBe(Number.POSITIVE_INFINITY);
    expect(guestLimitForPlan("plus")).toBe(Number.POSITIVE_INFINITY);
  });

  it("filters database records when the database itself is unreadable", () => {
    const database = node("db1", { type: "database", createdBy: "owner" });
    const record = node("rec1", { type: "record", databaseId: "db1", createdBy: "owner" });
    const resources = map(database, record);
    const acl: AclEntry[] = [
      {
        resourceType: "record",
        resourceId: "rec1",
        principalKind: "user",
        principalId: "u1",
        level: "view",
      },
    ];
    expect(effectiveAccess({ principal: member, resource: record, resources, acl }).level).toBe("view");
    const inherited: AclEntry[] = [
      {
        resourceType: "database",
        resourceId: "db1",
        principalKind: "user",
        principalId: "u1",
        level: "edit",
      },
    ];
    expect(effectiveAccess({ principal: member, resource: record, resources, acl: inherited }).level).toBe("edit");
  });
});

describe("Permissions - VFY-TC-009 connection capabilities, PAT and OAuth", () => {
  it("requires exact capability and applies implication rules", () => {
    expect(hasCapability(["read_content"], "read_content")).toBe(true);
    expect(hasCapability(["read_content"], "update_content")).toBe(false);
    expect(hasCapability(["read_comments"], "read_content")).toBe(false);
    expect(hasCapability(["read_user_info_with_email"], "read_user_info_without_email")).toBe(true);
    expect(hasCapability(["read_user_info_without_email"], "read_user_info_with_email")).toBe(false);
    expect(capabilitiesAllow(["read_content", "insert_comments"], ["read_content", "insert_comments"])).toBe(true);
    expect(normalizeCapabilities(["read_user_info_with_email"])).toContain("read_user_info_without_email");
  });

  it("scopes connection access to granted pages and their children", () => {
    const parent = node("p1", { createdBy: "owner" });
    const child = node("p2", { parentId: "p1", createdBy: "owner" });
    const resources = map(parent, child);
    const acl: AclEntry[] = [
      {
        resourceType: "page",
        resourceId: "p1",
        principalKind: "connection",
        principalId: "conn1",
        level: "edit",
      },
    ];
    const principal: Principal = { role: "member", groupIds: [], connectionId: "conn1" };
    expect(effectiveAccess({ principal, resource: child, resources, acl }).level).toBe("edit");
    const unrelated = node("p3", { createdBy: "owner" });
    expect(
      effectiveAccess({
        principal,
        resource: unrelated,
        resources: map(parent, child, unrelated),
        acl,
      }).level,
    ).toBe("none");
  });

  it("does not let a custom agent inherit creator permissions", () => {
    const page = node("p1", { createdBy: "owner" });
    const resources = map(page);
    const acl: AclEntry[] = [
      {
        resourceType: "page",
        resourceId: "p1",
        principalKind: "user",
        principalId: "owner",
        level: "full",
      },
    ];
    const agentPrincipal: Principal = {
      role: "member",
      groupIds: [],
      agentId: "agent1",
      userId: "owner",
    };
    expect(effectiveAccess({ principal: agentPrincipal, resource: page, resources, acl }).level).toBe("none");
    const withAgentGrant: AclEntry[] = [
      ...acl,
      {
        resourceType: "page",
        resourceId: "p1",
        principalKind: "agent",
        principalId: "agent1",
        level: "view",
      },
    ];
    expect(effectiveAccess({ principal: agentPrincipal, resource: page, resources, acl: withAgentGrant }).level).toBe(
      "view",
    );
  });

  it("enforces public link expiry and revocation", () => {
    const page = node("p1", { createdBy: "owner" });
    const publicPrincipal: Principal = { role: "guest", groupIds: [], isPublic: true };
    const future = new Date(Date.now() + 60_000).toISOString();
    expect(
      effectiveAccess({
        principal: publicPrincipal,
        resource: page,
        resources: map(page),
        acl: [],
        publicLinks: [{ resourceId: "p1", level: "view", expiresAt: future }],
      }).level,
    ).toBe("view");
    expect(
      effectiveAccess({
        principal: publicPrincipal,
        resource: page,
        resources: map(page),
        acl: [],
        publicLinks: [{ resourceId: "p1", level: "view", expiresAt: "2000-01-01T00:00:00Z" }],
      }).level,
    ).toBe("none");
    expect(
      effectiveAccess({
        principal: publicPrincipal,
        resource: page,
        resources: map(page),
        acl: [],
        publicLinks: [{ resourceId: "p1", level: "view", revoked: true }],
      }).level,
    ).toBe("none");
  });
});
