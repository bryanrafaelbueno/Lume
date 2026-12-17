import fs from "node:fs";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { Pool, type PoolClient } from "pg";

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DbClient {
  readonly kind: "pglite" | "postgres";
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<QueryResult<T>>;
  exec(sql: string): Promise<void>;
  transaction<T>(work: (tx: DbClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

class PGliteDbClient implements DbClient {
  readonly kind = "pglite" as const;

  constructor(private readonly db: PGlite) {}

  async query<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<QueryResult<T>> {
    const result = await this.db.query<T>(text, params as never[]);
    return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
  }

  async exec(sql: string): Promise<void> {
    await this.db.exec(sql);
  }

  async transaction<T>(work: (tx: DbClient) => Promise<T>): Promise<T> {
    return this.db.transaction(async (transaction) => {
      const wrapped = new PGliteTransactionClient(transaction as unknown as PGlite);
      return work(wrapped);
    });
  }

  async close(): Promise<void> {
    await this.db.close();
  }
}

class PGliteTransactionClient extends PGliteDbClient {
  override async transaction<T>(work: (tx: DbClient) => Promise<T>): Promise<T> {
    return work(this);
  }
}

class PostgresDbClient implements DbClient {
  readonly kind = "postgres" as const;

  constructor(
    private readonly pool: Pool | PoolClient,
    private readonly releaseOnClose = false,
  ) {}

  async query<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<QueryResult<T>> {
    const result = await this.pool.query(text, params);
    return { rows: result.rows as T[], rowCount: result.rowCount ?? result.rows.length };
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async transaction<T>(work: (tx: DbClient) => Promise<T>): Promise<T> {
    const client = await (this.pool as Pool).connect();
    try {
      await client.query("BEGIN");
      const tx = new PostgresDbClient(client);
      const result = await work(tx);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    if (this.releaseOnClose) {
      (this.pool as PoolClient).release();
      return;
    }
    await (this.pool as Pool).end();
  }
}

export async function createDbClient(options: {
  databaseUrl?: string | null;
  dataDir?: string;
  memory?: boolean;
}): Promise<DbClient> {
  if (options.databaseUrl) {
    const pool = new Pool({ connectionString: options.databaseUrl, max: 10 });
    const client = new PostgresDbClient(pool);
    await client.query("SELECT 1");
    return client;
  }
  const { PGlite } = await import("@electric-sql/pglite");
  if (options.memory) {
    return new PGliteDbClient(new PGlite());
  }
  const dataDir = options.dataDir ?? path.resolve(process.cwd(), ".data");
  const pgliteDir = path.join(dataDir, "pglite");
  fs.mkdirSync(pgliteDir, { recursive: true });
  return new PGliteDbClient(new PGlite(pgliteDir));
}
