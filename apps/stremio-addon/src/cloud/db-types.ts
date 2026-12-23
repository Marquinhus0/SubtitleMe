/**
 * Database abstraction contracts for SubtitleMe Cloud Persistence.
 *
 * Domain and repository layers depend exclusively on `SqlClient` / `SqlExecutor`
 * so business logic never couples directly to `pg` internals.
 */

export type SqlPrimitive = string | number | boolean | Date | null | Record<string, unknown>;

export interface SqlQueryResult<T extends Record<string, unknown> = Record<string, unknown>> {
  readonly rows: readonly T[];
  readonly rowCount: number;
}

export interface SqlClient {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<SqlQueryResult<T>>;
}

export interface SqlExecutor extends SqlClient {
  transaction<T>(fn: (tx: SqlClient) => Promise<T>): Promise<T>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
  getPoolConfigSummary(): {
    maxConnections: number;
    idleTimeoutMs: number;
    connectionTimeoutMs: number;
    statementTimeoutMs: number;
    sslEnabled: boolean;
  };
}

export class DatabaseConfigurationError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'DatabaseConfigurationError';
  }
}

export class DatabaseExecutionError extends Error {
  public readonly code: string | undefined;

  public constructor(message: string, code?: string) {
    super(message);
    this.name = 'DatabaseExecutionError';
    this.code = code;
  }
}
