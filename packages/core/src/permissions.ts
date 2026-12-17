/**
 * Permission domain - FUN-002, FUN-003, FUN-004, FUN-005, FUN-075..FUN-081.
 * Pure functions implementing the blueprint "broadest access wins" model
 * (02-functional/06-permission-behavior.md §7.2) with optional explicit deny.
 */

export type AccessLevel = "none" | "view" | "comment" | "edit" | "full";

export const ACCESS_RANK: Record<AccessLevel, number> = {
  none: 0,
  view: 1,
  comment: 2,
  edit: 3,
  full: 4,
};

function principalIsRestricted(principal: Principal): boolean {
  return principal.isRestricted === true || principal.role === "restricted";
}

export function maxAccess(a: AccessLevel, b: AccessLevel): AccessLevel {
  return ACCESS_RANK[a] >= ACCESS_RANK[b] ? a : b;
}

export type WorkspaceRole = "owner" | "admin" | "member" | "restricted" | "guest";

export type GrantSource =
  | "creator"
  | "direct"
  | "group"
  | "teamspace"
  | "teamspace_default"
  | "workspace"
  | "page_level_rule"
  | "public_link"
  | "connection"
  | "agent"
  | "linked_view";

export interface AclEntry {
  resourceType: "page" | "database" | "data_source" | "record" | "agent" | "view" | "teamspace";
  resourceId: string;
  principalKind: "user" | "group" | "workspace" | "public" | "connection" | "agent";
  principalId: string;
  level: AccessLevel;
  denied?: boolean;
  source?: GrantSource;
}

export interface ResourceNode {
  id: string;
  workspaceId: string;
  type: AclEntry["resourceType"];
  parentId?: string | null;
  databaseId?: string | null;
  teamspaceId?: string | null;
  createdBy?: string;
  unlinkedFromParent?: boolean;
  unlinkedFromTeamspace?: boolean;
  inPrivateSection?: boolean;
  inTrash?: boolean;
  generalAccess?: "private" | "workspace" | "public";
}

export interface TeamspaceInfo {
  id: string;
  isDefault?: boolean;
  defaultLevel?: AccessLevel;
  members?: Record<string, "owner" | "member">;
  defaultWorkspaceAccess?: AccessLevel;
}

export interface Principal {
  userId?: string;
  role: WorkspaceRole;
  groupIds: readonly string[];
  teamspaceRoles?: Record<string, "owner" | "member">;
  isGuest?: boolean;
  isRestricted?: boolean;
  connectionId?: string;
  agentId?: string;
  isPublic?: boolean;
}

export interface PublicLink {
  resourceId: string;
  level: AccessLevel;
  expiresAt?: string | null;
  revoked?: boolean;
}

export interface EffectiveAccessInput {
  principal: Principal;
  resource: ResourceNode;
  resources: ReadonlyMap<string, ResourceNode>;
  acl: readonly AclEntry[];
  teamspaces?: ReadonlyMap<string, TeamspaceInfo>;
  publicLinks?: readonly PublicLink[];
  pageLevelRules?: readonly { resourceId: string; userId: string; level: AccessLevel }[];
  workspaceSettings?: {
    denyOverrides?: boolean;
    disableGuests?: boolean;
    disablePublicLinks?: boolean;
    breakGlassUserIds?: readonly string[];
  };
  now?: Date;
}

export interface EffectiveAccess {
  level: AccessLevel;
  sources: Array<{ level: AccessLevel; source: GrantSource; resourceId: string }>;
  denied: boolean;
}

export interface EffectiveAccessOptions {
  includeDenied?: boolean;
}

/** Computes effective access on a single resource, including ancestry and teamspace grants. */
export function effectiveAccess(input: EffectiveAccessInput): EffectiveAccess {
  const { principal, resource, resources, acl } = input;
  const now = input.now ?? new Date();
  const workspaceSettings = input.workspaceSettings ?? {};
  const sources: EffectiveAccess["sources"] = [];

  if (principal.agentId) {
    return agentAccess(principal.agentId, resource.id, acl);
  }

  if (principal.isPublic) {
    if (workspaceSettings.disablePublicLinks || principal.isGuest) {
      return { level: "none", sources: [], denied: false };
    }
    const link = activePublicLink(input.publicLinks ?? [], resource.id, now);
    if (!link) return { level: "none", sources: [], denied: false };
    return {
      level: link.level,
      sources: [{ level: link.level, source: "public_link", resourceId: resource.id }],
      denied: false,
    };
  }

  if (principal.connectionId) {
    return connectionAccess(principal.connectionId, resource, resources, acl);
  }

  if (principal.isGuest && workspaceSettings.disableGuests) {
    return { level: "none", sources: [], denied: false };
  }

  if (principal.userId && resource.createdBy === principal.userId) {
    sources.push({ level: "full", source: "creator", resourceId: resource.id });
  }

  // Private section override removes inherited grants for that page only.
  if (!resource.inPrivateSection || resource.createdBy === principal.userId) {
    for (const node of lineage(resource, resources)) {
      if (node.id !== resource.id && resource.unlinkedFromParent) continue;
      if (node.id !== resource.id && isUnlinkedAt(resource, node, resources)) continue;
      for (const entry of acl) {
        if (entry.resourceId !== node.id || entry.denied) continue;
        if (entry.principalKind === "user" && entry.principalId === principal.userId) {
          sources.push({ level: entry.level, source: "direct", resourceId: node.id });
        } else if (entry.principalKind === "group" && principal.groupIds.includes(entry.principalId)) {
          sources.push({ level: entry.level, source: "group", resourceId: node.id });
        } else if (entry.principalKind === "workspace" && entry.principalId === resource.workspaceId) {
          if (canUseWorkspaceGrant(principal)) {
            sources.push({ level: entry.level, source: "workspace", resourceId: node.id });
          }
        }
      }
    }

    // Workspace-wide "everyone at workspace" general access.
    if (
      resource.generalAccess === "workspace" &&
      canUseWorkspaceGrant(principal) &&
      !principalIsRestricted(principal) &&
      !principal.isGuest
    ) {
      sources.push({ level: "view", source: "workspace", resourceId: resource.id });
    }

    // Teamspace grants.
    if (resource.teamspaceId && !resource.unlinkedFromTeamspace) {
      const teamspace = input.teamspaces?.get(resource.teamspaceId);
      if (teamspace) {
        const membership = principal.teamspaceRoles?.[teamspace.id] ?? teamspace.members?.[principal.userId ?? ""];
        if (membership === "owner") {
          sources.push({ level: "full", source: "teamspace", resourceId: resource.id });
        } else {
          if (teamspace.isDefault && !principalIsRestricted(principal) && !principal.isGuest) {
            sources.push({
              level: teamspace.defaultLevel ?? "view",
              source: "teamspace_default",
              resourceId: resource.id,
            });
          }
          if (membership === "member") {
            const memberLevel = teamspaceMemberLevel(teamspace, principal);
            if (memberLevel !== "none") {
              sources.push({ level: memberLevel, source: "teamspace", resourceId: resource.id });
            }
          } else if (
            teamspace.defaultWorkspaceAccess &&
            canUseWorkspaceGrant(principal) &&
            !principalIsRestricted(principal) &&
            !principal.isGuest
          ) {
            sources.push({
              level: teamspace.defaultWorkspaceAccess,
              source: "teamspace",
              resourceId: resource.id,
            });
          }
        }
      }
    }

    // Page-level access rules for database records (person/created_by rules).
    if (principal.userId && input.pageLevelRules) {
      for (const rule of input.pageLevelRules) {
        if (rule.resourceId === resource.id && rule.userId === principal.userId) {
          sources.push({ level: rule.level, source: "page_level_rule", resourceId: resource.id });
        }
      }
    }

    // Database entries: when the database itself is not readable, only direct/linked grants survive.
    if (resource.type === "record" && resource.databaseId) {
      const database = resources.get(resource.databaseId);
      if (database) {
        const dbAccess = effectiveAccessWithoutRules(input, database);
        if (dbAccess.level === "none") {
          const directSources = sources.filter(
            (s) => s.source === "direct" || s.source === "creator" || s.source === "linked_view",
          );
          return finalize(directSources, input, resource);
        }
      }
    }
  }

  return finalize(sources, input, resource);
}

function effectiveAccessWithoutRules(input: EffectiveAccessInput, database: ResourceNode): EffectiveAccess {
  return effectiveAccess({
    ...input,
    resource: database,
    pageLevelRules: undefined,
  });
}

function finalize(
  sources: EffectiveAccess["sources"],
  input: EffectiveAccessInput,
  resource: ResourceNode,
): EffectiveAccess {
  const { principal, acl } = input;
  const workspaceSettings = input.workspaceSettings ?? {};
  const explicitDeny =
    workspaceSettings.denyOverrides === true &&
    (principal.userId !== undefined || principal.groupIds.length > 0) &&
    acl.some(
      (entry) =>
        entry.denied === true &&
        entry.resourceId === resource.id &&
        ((entry.principalKind === "user" && entry.principalId === principal.userId) ||
          (entry.principalKind === "group" && principal.groupIds.includes(entry.principalId))),
    );
  const breakGlass =
    principal.userId !== undefined && (workspaceSettings.breakGlassUserIds ?? []).includes(principal.userId);
  if (explicitDeny && !breakGlass) {
    return { level: "none", sources: [], denied: true };
  }

  let level: AccessLevel = "none";
  for (const source of sources) level = maxAccess(level, source.level);
  // Guests can never hold more than edit unless the workspace explicitly allows it.
  if (principal.isGuest && level === "full" && resource.type !== "record") {
    level = "edit";
  }
  return { level, sources, denied: false };
}

function canUseWorkspaceGrant(principal: Principal): boolean {
  return !principal.isGuest && principal.role !== "guest";
}

function isUnlinkedAt(
  resource: ResourceNode,
  ancestor: ResourceNode,
  resources: ReadonlyMap<string, ResourceNode>,
): boolean {
  // If an intermediate node is unlinked from parent, grants above it do not propagate.
  let cursor: ResourceNode | undefined = resource;
  while (cursor && cursor.id !== ancestor.id) {
    if (cursor.id !== resource.id && cursor.unlinkedFromParent) return true;
    cursor = cursor.parentId ? resources.get(cursor.parentId) : undefined;
  }
  return false;
}

function teamspaceMemberLevel(teamspace: TeamspaceInfo, _principal: Principal): AccessLevel {
  // Teamspace members receive the teamspace default level for content inside it.
  return teamspace.defaultLevel ?? "view";
}

function lineage(resource: ResourceNode, resources: ReadonlyMap<string, ResourceNode>): ResourceNode[] {
  const result: ResourceNode[] = [];
  const seen = new Set<string>();
  let cursor: ResourceNode | undefined = resource;
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    result.push(cursor);
    if (cursor.parentId) {
      cursor = resources.get(cursor.parentId);
    } else if (cursor.type === "record" && cursor.databaseId) {
      cursor = resources.get(cursor.databaseId);
    } else {
      cursor = undefined;
    }
  }
  return result;
}

function activePublicLink(links: readonly PublicLink[], resourceId: string, now: Date): PublicLink | undefined {
  return links.find((link) => {
    if (link.resourceId !== resourceId || link.revoked) return false;
    if (!link.expiresAt) return true;
    return new Date(link.expiresAt).getTime() > now.getTime();
  });
}

function connectionAccess(
  connectionId: string,
  resource: ResourceNode,
  resources: ReadonlyMap<string, ResourceNode>,
  acl: readonly AclEntry[],
): EffectiveAccess {
  if (resource.type === "agent") return { level: "none", sources: [], denied: false };
  let level: AccessLevel = "none";
  const sources: EffectiveAccess["sources"] = [];
  for (const node of lineage(resource, resources)) {
    for (const entry of acl) {
      if (
        entry.principalKind === "connection" &&
        entry.principalId === connectionId &&
        entry.resourceId === node.id &&
        !entry.denied
      ) {
        level = maxAccess(level, entry.level);
        sources.push({ level: entry.level, source: "connection", resourceId: node.id });
      }
    }
  }
  return { level, sources, denied: false };
}

/** Custom agents have their own ACL and never inherit from their creator (FUN-PERM-116). */
function agentAccess(agentId: string, resourceId: string, acl: readonly AclEntry[]): EffectiveAccess {
  const matching = acl.filter(
    (entry) =>
      entry.principalKind === "agent" &&
      entry.principalId === agentId &&
      entry.resourceId === resourceId &&
      !entry.denied,
  );
  let level: AccessLevel = "none";
  const sources: EffectiveAccess["sources"] = [];
  for (const entry of matching) {
    level = maxAccess(level, entry.level);
    sources.push({ level: entry.level, source: "agent", resourceId });
  }
  return { level, sources, denied: false };
}

export type ContentAction =
  | "view"
  | "comment"
  | "edit_content"
  | "create_record"
  | "edit_structure"
  | "share"
  | "delete_permanently"
  | "export"
  | "publish"
  | "move"
  | "restore";

const REQUIRED_LEVEL: Record<ContentAction, AccessLevel> = {
  view: "view",
  comment: "comment",
  edit_content: "edit",
  create_record: "comment",
  edit_structure: "full",
  share: "full",
  delete_permanently: "full",
  export: "view",
  publish: "full",
  move: "full",
  restore: "full",
};

export function canPerform(level: AccessLevel, action: ContentAction): boolean {
  return ACCESS_RANK[level] >= ACCESS_RANK[REQUIRED_LEVEL[action]];
}

export type WorkspaceAction =
  | "edit_workspace_settings"
  | "manage_members"
  | "manage_groups"
  | "invite_guests"
  | "manage_billing"
  | "configure_sso"
  | "manage_domains"
  | "manage_compliance"
  | "disable_guests"
  | "disable_publishing"
  | "disable_export"
  | "create_agents"
  | "manage_integrations"
  | "export_workspace"
  | "admin_api"
  | "revoke_sessions"
  | "manage_audit";

const ROLE_ACTIONS: Record<WorkspaceRole, readonly WorkspaceAction[]> = {
  owner: [
    "edit_workspace_settings",
    "manage_members",
    "manage_groups",
    "invite_guests",
    "manage_billing",
    "configure_sso",
    "manage_domains",
    "manage_compliance",
    "disable_guests",
    "disable_publishing",
    "disable_export",
    "create_agents",
    "manage_integrations",
    "export_workspace",
    "admin_api",
    "revoke_sessions",
    "manage_audit",
  ],
  admin: ["manage_members", "manage_groups", "invite_guests", "create_agents", "revoke_sessions", "manage_audit"],
  member: ["create_agents", "manage_integrations"],
  restricted: [],
  guest: [],
};

export function canWorkspaceAction(role: WorkspaceRole, action: WorkspaceAction): boolean {
  return ROLE_ACTIONS[role].includes(action);
}

export type Capability =
  | "read_content"
  | "insert_content"
  | "update_content"
  | "read_comments"
  | "insert_comments"
  | "read_user_info_with_email"
  | "read_user_info_without_email"
  | "view_agents"
  | "edit_agents";

export const CAPABILITY_GROUPS: Record<Capability, string> = {
  read_content: "content",
  insert_content: "content",
  update_content: "content",
  read_comments: "comments",
  insert_comments: "comments",
  read_user_info_with_email: "user_info",
  read_user_info_without_email: "user_info",
  view_agents: "agents",
  edit_agents: "agents",
};

/** Capabilities are ANDed with content grants (FUN-081, FUN-115). */
export function hasCapability(capabilities: readonly Capability[], required: Capability): boolean {
  if (capabilities.includes(required)) return true;
  if (required === "read_user_info_without_email") {
    return capabilities.includes("read_user_info_with_email");
  }
  return false;
}

export function capabilitiesAllow(capabilities: readonly Capability[], required: readonly Capability[]): boolean {
  return required.every((cap) => hasCapability(capabilities, cap));
}

/** Validates a capability set, enforcing the blueprint's implication rules. */
export function normalizeCapabilities(capabilities: readonly Capability[]): Capability[] {
  const set = new Set(capabilities);
  if (set.has("read_user_info_with_email")) set.add("read_user_info_without_email");
  return [...set];
}

/** Open-source edition: no commercial guest quota (ADR-0001). */
export function guestLimitForPlan(_plan: "free" | "plus" | "business" | "enterprise"): number {
  return Number.POSITIVE_INFINITY;
}
