import type { AppConfig } from "./config";
import type { DbClient } from "./db/client";
import type { RealtimeHubLike } from "./lib/realtime";

export interface AppContext {
  db: DbClient;
  config: AppConfig;
  realtime: RealtimeHubLike;
}
