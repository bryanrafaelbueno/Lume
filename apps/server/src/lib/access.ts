import {
  type AccessLevel,
  type AclEntry,
  type Capability,
  type ContentAction,
  canPerform,
  canWorkspaceAction,
  effectiveAccess,
  hasCapability,
  type PublicLink,
  type ResourceNode,
  type TeamspaceInfo,
  type WorkspaceAction,
  type WorkspaceRole,
} from "@lume/core";
import type { DbClient } from "../db/client";
import type { AuthContext } from "./auth";
import { errors } from "./errors";

export interface WorkspaceRow {
  id: string;
  name: string;
  slug: string;
  icon: string;
  plan: string;
  settings: Record<string, unknown>;
  created_by: string;
  created_at: string;
}

export interface MembershipRow {
  workspace_id: string;
  user_id: string;
  role: WorkspaceRole;
  status: string;
  expires_at: string | null;
}

export interface PageRow {
  id: string;
  workspace_id: string;
  parent_type: string;
  parent_id: string | null;
  title: string;
  icon: string | null;
  cover: string | null;
  layout: Record<string, unknown>;
  is_locked: boolean;
  is_archived: boolean;
  archived_at: string | null;
  in_trash: boolean;
  trashed_at: string | null;
  position: string;
  teamspace_id: string | null;
  created_by: string | null;
  updated_by: string | null;
  updated_at: string;
  created_at: string;
  public_slug: string | null;
  general_access: "private" | "workspace" | "public";
  public_level: AccessLevel;
  public_expires_at: string | null;
  unlinked_from_parent: boolean;
  unlinked_from_teamspace: boolean;
  in_private_section: boolean;
  is_template: boolean;
  template_category: string | null;
  deleted_at: string | null;
  verified_at?: string | null;
  verification_expires_at?: string | null;
  verified_by?: string | null;
  verification_expiry_notified_at?: string | null;
  archived_by?: string | null;
}

export interface AccessResult {
  level: AccessLevel;
  page: PageRow;
  workspace: WorkspaceRow;
  membership: MembershipRow | null;
  role: WorkspaceRole;
  userId: string | null;
  capabilities: Capability[] | null;
  sources: Array<{ level: AccessLevel; source: string; resourceId: string }>;
}

export async function getWorkspace(db: DbClient, workspaceId: string): Promise<WorkspaceRow> {
  const result = await db.query<WorkspaceRow>("SELECT * FROM workspaces WHERE id = $1 AND deleted_at IS NULL", [
    workspaceId,
  ]);
  const workspace = result.rows[0];
  if (!workspace) throw errors.notFound("Workspace not found");
  return workspace;
}

export async function getWorkspaceForSlug(db: DbClient, slug: string): Promise<WorkspaceRow | null> {
  const result = await db.query<WorkspaceRow>("SELECT * FROM workspaces WHERE slug = $1 AND deleted_at IS NULL", [
    slug,
  ]);
  return result.rows[0] ?? null;
}

export async function getMembership(
  db: DbClient,
  workspaceId: string,
  userId: string | null | undefined,
): Promise<MembershipRow | null> {
  if (!userId) return null;
  const result = await db.query<MembershipRow>(
    `SELECT * FROM workspace_members
     WHERE workspace_id = $1 AND user_id = $2 AND status = 'active'
       AND (expires_at IS NULL OR expires_at > now())`,
    [workspaceId, userId],
  );
  return result.rows[0] ?? null;
}

export async function listWorkspacesForUser(
  db: DbClient,
  userId: string,
): Promise<Array<WorkspaceRow & { role: WorkspaceRole }>> {
  const result = await db.query<WorkspaceRow & { role: WorkspaceRole }>(
    `SELECT w.*, wm.role FROM workspaces w
     JOIN workspace_members wm ON wm.workspace_id = w.id
     WHERE wm.user_id = $1 AND wm.status = 'active' AND w.deleted_at IS NULL
       AND (wm.expires_at IS NULL OR wm.expires_at > now())
     ORDER BY w.created_at ASC`,
    [userId],
  );
  return result.rows;
}

export function assertWorkspaceAction(role: WorkspaceRole, action: WorkspaceAction): void {
  if (!canWorkspaceAction(role, action)) {
    throw errors.forbidden("Your role does not allow executing this administrative action");
  }
}

export async function requireWorkspaceMember(
  db: DbClient,
  workspaceId: string,
  userId: string,
): Promise<{ workspace: WorkspaceRow; membership: MembershipRow }> {
  const workspace = await getWorkspace(db, workspaceId);
  const membership = await getMembership(db, workspaceId, userId);
  if (!membership) throw errors.notFound("Workspace not found");
  return { workspace, membership };
}

export async function buildPrincipal(
  db: DbClient,
  workspaceId: string,
  userId: string | null,
): Promise<{
  principal: {
    userId?: string;
    role: WorkspaceRole;
    groupIds: string[];
    teamspaceRoles: Record<string, "owner" | "member">;
    isGuest: boolean;
    isRestricted: boolean;
  };
  membership: MembershipRow | null;
}> {
  if (!userId) {
    return {
      principal: {
        role: "guest",
        groupIds: [],
        teamspaceRoles: {},
        isGuest: true,
        isRestricted: false,
      },
      membership: null,
    };
  }
  const membership = await getMembership(db, workspaceId, userId);
  const role: WorkspaceRole = membership?.role ?? "guest";
  const groups = await db.query<{ group_id: string }>(
    `SELECT gm.group_id FROM group_members gm JOIN groups g ON g.id = gm.group_id
     WHERE gm.user_id = $1 AND g.workspace_id = $2`,
    [userId, workspaceId],
  );
  const teams = await db.query<{ team_id: string; role: "owner" | "member" }>(
    `SELECT tm.team_id, tm.role FROM team_members tm JOIN teams t ON t.id = tm.team_id
     WHERE tm.user_id = $1 AND t.workspace_id = $2 AND t.archived_at IS NULL`,
    [userId, workspaceId],
  );
  const teamspaceRoles: Record<string, "owner" | "member"> = {};
  for (const team of teams.rows) teamspaceRoles[team.team_id] = team.role;
  return {
    principal: {
      userId,
      role,
      groupIds: groups.rows.map((row) => row.group_id),
      teamspaceRoles,
      isGuest: role === "guest",
      isRestricted: role === "restricted",
    },
    membership,
  };
}

async function loadLineage(db: DbClient, workspaceId: string, page: PageRow): Promise<PageRow[]> {
  const lineage: PageRow[] = [page];
  const seen = new Set<string>([page.id]);
  let cursor = page;
  while (cursor.parent_id) {
    if (cursor.parent_type === "page") {
      const parentResult = await db.query<PageRow>("SELECT * FROM pages WHERE id = $1 AND workspace_id = $2", [
        cursor.parent_id,
        workspaceId,
      ]);
      const parent = parentResult.rows[0];
      if (!parent || seen.has(parent.id)) break;
      // Unlink stops inheritance at the child, handled by node flag on child.
      seen.add(parent.id);
      lineage.push(parent);
      cursor = parent;
      continue;
    }
    if (cursor.parent_type === "database") {
      const dbResult = await db.query<{ page_id: string | null }>(
        "SELECT page_id FROM databases WHERE id = $1 AND workspace_id = $2",
        [cursor.parent_id, workspaceId],
      );
      const pageId = dbResult.rows[0]?.page_id;
      if (!pageId || seen.has(pageId)) break;
      const parentResult = await db.query<PageRow>("SELECT * FROM pages WHERE id = $1 AND workspace_id = $2", [
        pageId,
        workspaceId,
      ]);
      const parent = parentResult.rows[0];
      if (!parent) break;
      seen.add(parent.id);
      lineage.push(parent);
      cursor = parent;
      continue;
    }
    if (cursor.parent_type === "data_source") {
      const dsResult = await db.query<{ database_id: string }>(
        "SELECT database_id FROM data_sources WHERE id = $1 AND workspace_id = $2",
        [cursor.parent_id, workspaceId],
      );
      const dbId = dsResult.rows[0]?.database_id;
      if (!dbId) break;
      const dbResult = await db.query<{ page_id: string | null }>(
        "SELECT page_id FROM databases WHERE id = $1 AND workspace_id = $2",
        [dbId, workspaceId],
      );
      const pageId = dbResult.rows[0]?.page_id;
      if (!pageId || seen.has(pageId)) break;
      const parentResult = await db.query<PageRow>("SELECT * FROM pages WHERE id = $1 AND workspace_id = $2", [
        pageId,
        workspaceId,
      ]);
      const parent = parentResult.rows[0];
      if (!parent) break;
      seen.add(parent.id);
      lineage.push(parent);
      cursor = parent;
      continue;
    }
    break;
  }
  return lineage;
}

function toResourceNode(page: PageRow): ResourceNode {
  return {
    id: page.id,
    workspaceId: page.workspace_id,
    type: "page",
    parentId: page.parent_type === "page" ? page.parent_id : null,
    teamspaceId: page.teamspace_id,
    ...(page.created_by ? { createdBy: page.created_by } : {}),
    unlinkedFromParent: page.unlinked_from_parent,
    unlinkedFromTeamspace: page.unlinked_from_teamspace,
    inPrivateSection: page.in_private_section,
    inTrash: page.in_trash,
    generalAccess: page.general_access,
  };
}

async function evaluateForPrincipal(
  db: DbClient,
  workspace: WorkspaceRow,
  page: PageRow,
  lineage: PageRow[],
  principal: Awaited<ReturnType<typeof buildPrincipal>>["principal"],
  options: { includePageRules?: boolean } = {},
): Promise<{
  level: AccessLevel;
  sources: Array<{ level: AccessLevel; source: string; resourceId: string }>;
}> {
  const lineageIds = lineage.map((item) => item.id);
  const aclRows = await db.query<{
    resource_id: string;
    principal_kind: AclEntry["principalKind"];
    principal_id: string;
    level: AccessLevel;
    denied: boolean;
  }>(
    `SELECT resource_id, principal_kind, principal_id, level, denied FROM acl
     WHERE workspace_id = $1 AND resource_type = 'page' AND resource_id = ANY($2::text[])`,
    [workspace.id, lineageIds],
  );
  const acl: AclEntry[] = aclRows.rows.map((row) => ({
    resourceType: "page",
    resourceId: row.resource_id,
    principalKind: row.principal_kind,
    principalId: row.principal_id,
    level: row.level,
    denied: row.denied,
  }));
  const databasePermissionRows = await db.query<{
    page_id: string;
    principal_kind: "user" | "group";
    principal_id: string;
    level: AccessLevel;
  }>(
    `SELECT d.page_id, dp.principal_kind, dp.principal_id, dp.level
     FROM database_permissions dp JOIN databases d ON d.id = dp.database_id
     WHERE dp.workspace_id = $1 AND d.page_id = ANY($2::text[]) AND dp.level <> 'none'`,
    [workspace.id, lineageIds],
  );
  for (const row of databasePermissionRows.rows) {
    if (!row.page_id) continue;
    const matches =
      (row.principal_kind === "user" && row.principal_id === principal.userId) ||
      (row.principal_kind === "group" && principal.groupIds.includes(row.principal_id));
    if (!matches) continue;
    acl.push({
      resourceType: "page",
      resourceId: row.page_id,
      principalKind: row.principal_kind,
      principalId: row.principal_id,
      level: row.level,
      denied: false,
    });
  }
  const resources = new Map<string, ResourceNode>();
  for (const item of lineage) resources.set(item.id, toResourceNode(item));

  const teamspaceIds = [...new Set(lineage.map((item) => item.teamspace_id).filter((id): id is string => Boolean(id)))];
  const teamspaces = new Map<string, TeamspaceInfo>();
  if (teamspaceIds.length > 0) {
    const teamRows = await db.query<{
      id: string;
      is_default: boolean;
      default_level: AccessLevel;
    }>(
      "SELECT id, is_default, default_level FROM teams WHERE workspace_id = $1 AND id = ANY($2::text[]) AND archived_at IS NULL",
      [workspace.id, teamspaceIds],
    );
    for (const team of teamRows.rows) {
      const members = await db.query<{ user_id: string; role: "owner" | "member" }>(
        "SELECT user_id, role FROM team_members WHERE team_id = $1",
        [team.id],
      );
      const map: Record<string, "owner" | "member"> = {};
      for (const member of members.rows) map[member.user_id] = member.role;
      teamspaces.set(team.id, {
        id: team.id,
        isDefault: team.is_default,
        defaultLevel: team.default_level,
        members: map,
      });
    }
  }

  const publicLinks: PublicLink[] = [];
  for (const item of lineage) {
    if (item.general_access === "public" && item.public_slug) {
      publicLinks.push({
        resourceId: item.id,
        level: item.public_level,
        expiresAt: item.public_expires_at,
      });
    }
  }

  const pageLevelRules: Array<{ resourceId: string; userId: string; level: AccessLevel }> = [];
  if (options.includePageRules !== false && principal.userId) {
    const record = await db.query<{
      data_source_id: string;
      properties: Record<string, unknown>;
      created_by: string | null;
    }>(
      "SELECT data_source_id, properties, created_by FROM records WHERE page_id = $1 AND workspace_id = $2 AND deleted_at IS NULL",
      [page.id, workspace.id],
    );
    const recordRow = record.rows[0];
    if (recordRow) {
      const rules = await db.query<{ property_id: string; level: AccessLevel; property_type: string | null }>(
        `SELECT r.property_id, r.level, p.type AS property_type
         FROM page_access_rules r
         LEFT JOIN database_properties p
           ON p.data_source_id = r.data_source_id AND (p.name = r.property_id OR p.id = r.property_id)
         WHERE r.data_source_id = $1 AND r.workspace_id = $2`,
        [recordRow.data_source_id, workspace.id],
      );
      for (const rule of rules.rows) {
        const matches =
          rule.property_type === "created_by"
            ? recordRow.created_by === principal.userId
            : (() => {
                const raw = recordRow.properties[rule.property_id];
                const ids = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
                return ids.includes(principal.userId!);
              })();
        if (matches) {
          pageLevelRules.push({ resourceId: page.id, userId: principal.userId, level: rule.level });
        }
      }
    }
  }

  const result = effectiveAccess({
    principal: {
      ...principal,
      ...(principal.role === "guest" && principal.userId ? { isGuest: true } : {}),
    },
    resource: resources.get(page.id)!,
    resources,
    acl,
    teamspaces,
    publicLinks,
    pageLevelRules,
    workspaceSettings: {
      denyOverrides: workspace.settings.denyOverrides === true,
      disableGuests: workspace.settings.disableGuests === true,
      disablePublicLinks: workspace.settings.disablePublicLinks === true,
      breakGlassUserIds: Array.isArray(workspace.settings.breakGlassUserIds)
        ? (workspace.settings.breakGlassUserIds as string[])
        : [],
    },
  });
  return {
    level: result.level,
    sources: result.sources.map((source) => ({
      level: source.level,
      source: source.source,
      resourceId: source.resourceId,
    })),
  };
}

export async function resolvePageAccess(
  db: DbClient,
  input: { workspaceId: string; auth: AuthContext; pageId: string; publicRequest?: boolean },
): Promise<AccessResult | null> {
  const workspace = await getWorkspace(db, input.workspaceId);
  const pageResult = await db.query<PageRow>("SELECT * FROM pages WHERE id = $1 AND workspace_id = $2", [
    input.pageId,
    workspace.id,
  ]);
  const page = pageResult.rows[0];
  if (!page) return null;
  const auth = input.auth;
  if (auth?.kind === "token" && auth.workspaceId && auth.workspaceId !== workspace.id) return null;

  const isPublic = input.publicRequest === true || !auth;
  if (isPublic) {
    const publicPrincipal = {
      role: "guest" as WorkspaceRole,
      groupIds: [],
      teamspaceRoles: {},
      isGuest: false,
      isRestricted: false,
    };
    // Skip guest restrictions for anonymous public link visitors; core still enforces public link expiry.
    const evaluated = await evaluateForAnonymous(db, workspace, page, publicPrincipal);
    if (evaluated.level === "none") return null;
    return {
      level: evaluated.level,
      page,
      workspace,
      membership: null,
      role: "guest",
      userId: null,
      capabilities: null,
      sources: evaluated.sources,
    };
  }

  const authenticated = auth!;
  const built = await buildPrincipal(db, workspace.id, authenticated.userId);
  const lineage = await loadLineage(db, workspace.id, page);
  const capabilities = authenticated.kind === "token" ? authenticated.capabilities : null;
  if (!built.membership) {
    // Authenticated non-member can still access pages reachable via public link.
    const evaluated = await evaluateForAnonymous(db, workspace, page, built.principal);
    if (evaluated.level === "none") return null;
    return {
      level: evaluated.level,
      page,
      workspace,
      membership: null,
      role: "guest",
      userId: authenticated.userId,
      capabilities,
      sources: evaluated.sources,
    };
  }
  const evaluated = await evaluateForPrincipal(db, workspace, page, lineage, built.principal);
  if (evaluated.level === "none" && page.general_access === "public") {
    const publicEval = await evaluateForAnonymous(db, workspace, page, built.principal, lineage);
    if (publicEval.level !== "none") {
      return {
        level: publicEval.level,
        page,
        workspace,
        membership: built.membership!,
        role: built.membership!.role,
        userId: authenticated.userId,
        capabilities,
        sources: publicEval.sources,
      };
    }
  }
  if (evaluated.level === "none") return null;
  return {
    level: evaluated.level,
    page,
    workspace,
    membership: built.membership!,
    role: built.membership!.role,
    userId: authenticated.userId,
    capabilities,
    sources: evaluated.sources,
  };
}

async function evaluateForAnonymous(
  db: DbClient,
  workspace: WorkspaceRow,
  page: PageRow,
  basePrincipal: Awaited<ReturnType<typeof buildPrincipal>>["principal"],
  preloadedLineage?: PageRow[],
): Promise<{
  level: AccessLevel;
  sources: Array<{ level: AccessLevel; source: string; resourceId: string }>;
}> {
  const lineage = preloadedLineage ?? (await loadLineage(db, workspace.id, page));
  const publicPrincipal = {
    ...basePrincipal,
    isGuest: false,
    isRestricted: false,
    groupIds: [],
    teamspaceRoles: {},
    ...(basePrincipal.userId ? {} : { userId: undefined }),
  };
  const publicLinks: PublicLink[] = lineage
    .filter((item) => item.general_access === "public" && item.public_slug)
    .map((item) => ({
      resourceId: item.id,
      level: item.public_level,
      expiresAt: item.public_expires_at,
    }));
  if (publicLinks.length === 0) return { level: "none", sources: [] };
  // Public evaluation uses the core directly with the public link attached to the root page.
  const resources = new Map<string, ResourceNode>();
  for (const item of lineage) resources.set(item.id, toResourceNode(item));
  const result = effectiveAccess({
    principal: { ...publicPrincipal, isPublic: true },
    resource: resources.get(page.id)!,
    resources,
    acl: [],
    publicLinks: publicLinks.map((link) => (link.resourceId === page.id ? link : { ...link, resourceId: page.id })),
    workspaceSettings: { disablePublicLinks: workspace.settings.disablePublicLinks === true },
  });
  return {
    level: result.level,
    sources: result.sources.map((source) => ({
      level: source.level,
      source: source.source,
      resourceId: source.resourceId,
    })),
  };
}

function capabilityForAction(action: ContentAction): Capability {
  switch (action) {
    case "view":
    case "export":
      return "read_content";
    case "comment":
      return "read_comments";
    case "edit_content":
      return "update_content";
    case "create_record":
      return "insert_content";
    case "restore":
    case "move":
      return "update_content";
    case "edit_structure":
    case "share":
    case "delete_permanently":
    case "publish":
      return "update_content";
    default:
      return "read_content";
  }
}

export async function requirePageAccess(
  db: DbClient,
  input: {
    workspaceId: string;
    auth: AuthContext;
    pageId: string;
    action: ContentAction;
    publicRequest?: boolean;
  },
): Promise<AccessResult> {
  const access = await resolvePageAccess(db, input);
  if (!access) throw errors.notFound("Page not found");
  if (input.auth?.kind === "token") {
    const required = capabilityForAction(input.action);
    if (!hasCapability(input.auth.capabilities, required)) {
      throw errors.forbidden(`Token lacks required capability: ${required}`);
    }
    if (
      input.action === "comment" &&
      !hasCapability(input.auth.capabilities, "insert_comments") &&
      access.level === "comment"
    ) {
      throw errors.forbidden("Token lacks capability insert_comments");
    }
  }
  if (!canPerform(access.level, input.action)) {
    if (access.level === "none") throw errors.notFound("Page not found");
    throw errors.forbidden("Insufficient permission for this action");
  }
  return access;
}

export async function requirePageView(
  db: DbClient,
  input: { workspaceId: string; auth: AuthContext; pageId: string; publicRequest?: boolean },
): Promise<AccessResult> {
  return requirePageAccess(db, { ...input, action: "view" });
}

/** Locked pages are read-only for every principal until explicitly unlocked. */
export function assertPageUnlocked(access: { page: { is_locked: boolean } }): void {
  if (access.page.is_locked) throw errors.forbidden("Page is locked");
}

export interface WorkspaceAccessMap {
  workspace: WorkspaceRow;
  membership: MembershipRow | null;
  role: WorkspaceRole;
  userId: string | null;
  capabilities: Capability[] | null;
  pages: PageRow[];
  levels: Map<string, AccessLevel>;
}

/**
 * Loads every page of a workspace and evaluates effective access in memory using the
 * same core algorithm as single-resource checks. Used by listing and search so ACL
 * filtering never leaks private pages (FUN-073/FUN-074, FUN-075).
 */
export async function buildWorkspaceAccessMap(
  db: DbClient,
  input: { workspaceId: string; auth: NonNullable<AuthContext> },
): Promise<WorkspaceAccessMap> {
  const workspace = await getWorkspace(db, input.workspaceId);
  const auth = input.auth;
  if (auth.kind === "token" && auth.workspaceId && auth.workspaceId !== workspace.id) {
    throw errors.notFound("Workspace not found");
  }
  const pageRows = await db.query<PageRow>(
    "SELECT * FROM pages WHERE workspace_id = $1 AND deleted_at IS NULL ORDER BY position ASC, created_at ASC",
    [workspace.id],
  );
  const pages = pageRows.rows;
  const pagesById = new Map(pages.map((page) => [page.id, page]));
  const databases = await db.query<{ id: string; page_id: string | null }>(
    "SELECT id, page_id FROM databases WHERE workspace_id = $1",
    [workspace.id],
  );
  const databasePage = new Map(databases.rows.map((row) => [row.id, row.page_id]));
  const dataSources = await db.query<{ id: string; database_id: string }>(
    "SELECT id, database_id FROM data_sources WHERE workspace_id = $1",
    [workspace.id],
  );
  const dataSourcePage = new Map(dataSources.rows.map((row) => [row.id, databasePage.get(row.database_id) ?? null]));

  const built = await buildPrincipal(db, workspace.id, auth.userId);
  const membership = built.membership;
  if (!membership) {
    return {
      workspace,
      membership: null,
      role: "guest",
      userId: auth.userId,
      capabilities: null,
      pages: [],
      levels: new Map(),
    };
  }
  const aclRows = await db.query<{
    resource_id: string;
    principal_kind: AclEntry["principalKind"];
    principal_id: string;
    level: AccessLevel;
    denied: boolean;
  }>(
    "SELECT resource_id, principal_kind, principal_id, level, denied FROM acl WHERE workspace_id = $1 AND resource_type = 'page'",
    [workspace.id],
  );
  const acl: AclEntry[] = aclRows.rows.map((row) => ({
    resourceType: "page",
    resourceId: row.resource_id,
    principalKind: row.principal_kind,
    principalId: row.principal_id,
    level: row.level,
    denied: row.denied,
  }));
  const databasePermissionRows = await db.query<{
    page_id: string;
    principal_kind: "user" | "group";
    principal_id: string;
    level: AccessLevel;
  }>(
    `SELECT d.page_id, dp.principal_kind, dp.principal_id, dp.level
     FROM database_permissions dp JOIN databases d ON d.id = dp.database_id
     WHERE dp.workspace_id = $1 AND d.page_id IS NOT NULL AND dp.level <> 'none'`,
    [workspace.id],
  );
  for (const row of databasePermissionRows.rows) {
    if (!row.page_id) continue;
    const matches =
      (row.principal_kind === "user" && row.principal_id === built.principal.userId) ||
      (row.principal_kind === "group" && built.principal.groupIds.includes(row.principal_id));
    if (!matches) continue;
    acl.push({
      resourceType: "page",
      resourceId: row.page_id,
      principalKind: row.principal_kind,
      principalId: row.principal_id,
      level: row.level,
      denied: false,
    });
  }
  const teams = await db.query<{ id: string; is_default: boolean; default_level: AccessLevel }>(
    "SELECT id, is_default, default_level FROM teams WHERE workspace_id = $1 AND archived_at IS NULL",
    [workspace.id],
  );
  const teamMembers = await db.query<{
    team_id: string;
    user_id: string;
    role: "owner" | "member";
  }>(
    "SELECT tm.team_id, tm.user_id, tm.role FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE t.workspace_id = $1",
    [workspace.id],
  );
  const teamspaces = new Map<string, TeamspaceInfo>();
  for (const team of teams.rows) {
    const members: Record<string, "owner" | "member"> = {};
    for (const member of teamMembers.rows) {
      if (member.team_id === team.id) members[member.user_id] = member.role;
    }
    teamspaces.set(team.id, {
      id: team.id,
      isDefault: team.is_default,
      defaultLevel: team.default_level,
      members,
    });
  }
  const resources = new Map<string, ResourceNode>();
  for (const page of pages) resources.set(page.id, toResourceNode(page));

  const records = await db.query<{
    page_id: string | null;
    data_source_id: string;
    properties: Record<string, unknown>;
    created_by: string | null;
  }>(
    "SELECT page_id, data_source_id, properties, created_by FROM records WHERE workspace_id = $1 AND deleted_at IS NULL AND page_id IS NOT NULL",
    [workspace.id],
  );
  const rules = await db.query<{
    data_source_id: string;
    property_id: string;
    level: AccessLevel;
    property_type: string | null;
  }>(
    `SELECT r.data_source_id, r.property_id, r.level, p.type AS property_type
     FROM page_access_rules r
     LEFT JOIN database_properties p
       ON p.data_source_id = r.data_source_id AND (p.name = r.property_id OR p.id = r.property_id)
     WHERE r.workspace_id = $1`,
    [workspace.id],
  );
  const recordByPage = new Map(records.rows.map((row) => [row.page_id!, row]));
  const pageLevelRules: Array<{ resourceId: string; userId: string; level: AccessLevel }> = [];
  if (built.principal.userId) {
    for (const rule of rules.rows) {
      for (const record of records.rows) {
        if (record.data_source_id !== rule.data_source_id || !record.page_id) continue;
        const matches =
          rule.property_type === "created_by"
            ? record.created_by === built.principal.userId
            : (() => {
                const raw = record.properties[rule.property_id];
                const ids = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
                return ids.includes(built.principal.userId!);
              })();
        if (matches) {
          pageLevelRules.push({
            resourceId: record.page_id,
            userId: built.principal.userId,
            level: rule.level,
          });
        }
      }
    }
  }

  const publicLinks: PublicLink[] = pages
    .filter((page) => page.general_access === "public" && page.public_slug)
    .map((page) => ({
      resourceId: page.id,
      level: page.public_level,
      expiresAt: page.public_expires_at,
    }));

  const levels = new Map<string, AccessLevel>();
  for (const page of pages) {
    // Database/data-source page lookups are not needed for lineage; parent_id chains point to page IDs.
    const pageResources = new Map(resources);
    let parent = page.parent_id;
    let parentType = page.parent_type;
    let guard = 0;
    while (parent && guard < 50) {
      guard += 1;
      let parentPageId: string | null = null;
      if (parentType === "page") parentPageId = parent;
      else if (parentType === "database") parentPageId = databasePage.get(parent) ?? null;
      else if (parentType === "data_source") parentPageId = dataSourcePage.get(parent) ?? null;
      if (!parentPageId) break;
      const parentPage = pagesById.get(parentPageId);
      if (!parentPage || parentPage.id === page.id) break;
      if (!pageResources.has(parentPage.id)) pageResources.set(parentPage.id, toResourceNode(parentPage));
      parent = parentPage.parent_id;
      parentType = parentPage.parent_type;
    }
    const notSecuredToken = auth.kind === "token" && !hasCapability(auth.capabilities, "read_content");
    if (notSecuredToken) {
      levels.set(page.id, "none");
      continue;
    }
    // Public link grants view/comment to workspace members viewing a public page.
    const result = effectiveAccess({
      principal: built.principal,
      resource: resources.get(page.id)!,
      resources: pageResources,
      acl,
      teamspaces,
      publicLinks,
      pageLevelRules,
      workspaceSettings: {
        denyOverrides: workspace.settings.denyOverrides === true,
        disableGuests: workspace.settings.disableGuests === true,
        disablePublicLinks: workspace.settings.disablePublicLinks === true,
        breakGlassUserIds: Array.isArray(workspace.settings.breakGlassUserIds)
          ? (workspace.settings.breakGlassUserIds as string[])
          : [],
      },
    });
    levels.set(page.id, result.level);
  }
  void recordByPage;
  return {
    workspace,
    membership,
    role: membership.role,
    userId: auth.userId,
    capabilities: auth.kind === "token" ? auth.capabilities : null,
    pages,
    levels,
  };
}

/** Resolves a public page slug that currently allows live collaborative editing. */
export async function findEditablePublicPage(
  db: DbClient,
  slug: string,
): Promise<{ page: PageRow; workspace: WorkspaceRow } | null> {
  const result = await db.query<PageRow>(
    "SELECT * FROM pages WHERE public_slug = $1 AND general_access = 'public' AND deleted_at IS NULL AND in_trash = false LIMIT 1",
    [slug],
  );
  const page = result.rows[0];
  if (!page || page.public_level !== "edit") return null;
  if (page.public_expires_at && new Date(page.public_expires_at).getTime() < Date.now()) return null;
  let workspace: WorkspaceRow;
  try {
    workspace = await getWorkspace(db, page.workspace_id);
  } catch {
    return null;
  }
  if (workspace.settings.disablePublicLinks === true) return null;
  return { page, workspace };
}
