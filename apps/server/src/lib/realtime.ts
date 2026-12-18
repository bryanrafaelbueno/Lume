import type { WebSocket } from "ws";

export interface RealtimeClient {
  socket: WebSocket;
  userId: string;
  userName: string;
  workspaceId: string;
  pageId: string;
  color: string;
  icon?: string | null;
  cursor?: { blockId?: string; offset?: number };
  alive: boolean;
}

export interface RealtimeHubLike {
  join(client: RealtimeClient): void;
  leave(client: RealtimeClient): void;
  broadcastPage(pageId: string, message: unknown): void;
  broadcastWorkspace(workspaceId: string, message: unknown): void;
  presence(pageId: string): Array<{
    userId: string;
    name: string;
    color: string;
    icon: string | null;
    cursor?: { blockId?: string; offset?: number };
  }>;
  kickPage(pageId: string): void;
  kickPageUser(pageId: string, userId: string): void;
  kickWorkspaceMember(workspaceId: string, userId: string): void;
}

export class RealtimeHub implements RealtimeHubLike {
  private readonly pages = new Map<string, Set<RealtimeClient>>();
  private readonly workspaces = new Set<RealtimeClient>();

  join(client: RealtimeClient): void {
    let set = this.pages.get(client.pageId);
    if (!set) {
      set = new Set();
      this.pages.set(client.pageId, set);
    }
    set.add(client);
    this.workspaces.add(client);
    this.broadcastPage(client.pageId, {
      type: "presence.update",
      presence: this.presence(client.pageId),
    });
  }

  leave(client: RealtimeClient): void {
    const set = this.pages.get(client.pageId);
    if (set) {
      set.delete(client);
      if (set.size === 0) this.pages.delete(client.pageId);
    }
    this.workspaces.delete(client);
    this.broadcastPage(client.pageId, {
      type: "presence.update",
      presence: this.presence(client.pageId),
    });
  }

  presence(pageId: string): Array<{
    userId: string;
    name: string;
    color: string;
    icon: string | null;
    cursor?: { blockId?: string; offset?: number };
  }> {
    const set = this.pages.get(pageId);
    if (!set) return [];
    const seen = new Map<
      string,
      {
        userId: string;
        name: string;
        color: string;
        icon: string | null;
        cursor?: { blockId?: string; offset?: number };
      }
    >();
    for (const client of set) {
      const existing = seen.get(client.userId);
      // Keep the most recent cursor available when the same user has
      // multiple tabs/clients connected at the same time.
      if (existing && !client.cursor) continue;
      seen.set(client.userId, {
        userId: client.userId,
        name: client.userName,
        color: client.color,
        icon: client.icon ?? null,
        ...(client.cursor ? { cursor: client.cursor } : {}),
      });
    }
    return [...seen.values()];
  }

  broadcastPage(pageId: string, message: unknown): void {
    const set = this.pages.get(pageId);
    if (!set) return;
    const payload = JSON.stringify(message);
    for (const client of set) {
      if (client.socket.readyState === 1) client.socket.send(payload);
    }
  }

  broadcastWorkspace(workspaceId: string, message: unknown): void {
    const payload = JSON.stringify(message);
    for (const client of this.workspaces) {
      if (client.workspaceId === workspaceId && client.socket.readyState === 1) client.socket.send(payload);
    }
  }

  kickPage(pageId: string): void {
    const set = this.pages.get(pageId);
    if (!set) return;
    for (const client of set) {
      client.socket.close(4003, "permission_revoked");
    }
  }

  kickPageUser(pageId: string, userId: string): void {
    const set = this.pages.get(pageId);
    if (!set) return;
    for (const client of set) {
      if (client.userId === userId) client.socket.close(4003, "permission_revoked");
    }
  }

  kickWorkspaceMember(workspaceId: string, userId: string): void {
    for (const client of this.workspaces) {
      if (client.workspaceId === workspaceId && client.userId === userId) {
        client.socket.close(4003, "permission_revoked");
      }
    }
  }
}
