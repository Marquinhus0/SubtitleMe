import type { Pool, PoolClient, PoolConfig, QueryResult } from 'pg';
import { redactSensitiveData } from '../security/log-redaction.js';
import { resolveSecretFromFileOrEnv } from '../security/mounted-secrets.js';
import {
  DatabaseConfigurationError,
  DatabaseExecutionError,
  type SqlClient,
  type SqlExecutor,
  type SqlQueryResult,
} from './db-types.js';

export interface PgPoolOptions {
  connectionString?: string;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
  ssl?: boolean;
  maxConnections?: number;
  idleTimeoutMs?: number;
  connectionTimeoutMs?: number;
  statementTimeoutMs?: number;
  /** Optional Pool constructor override for deterministic unit testing. */
  poolFactory?: (config: PoolConfig) => Pool;
}

function parseBoundedInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
  envName: string,
): number {
  if (!raw || raw.trim() === '') return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new DatabaseConfigurationError(
      `Invalid ${envName}: "${raw}". Expected integer between ${min} and ${max}.`,
    );
  }
  return parsed;
}

function sanitizeDbErrorMessage(err: unknown, secretsToRedact: readonly string[]): string {
  const raw = err instanceof Error ? err.message : 'Database operation failed';
  return redactSensitiveData(raw, secretsToRedact);
}

function normalizePgResult<T extends Record<string, unknown>>(
  result: QueryResult<T> | readonly QueryResult<T>[],
): SqlQueryResult<T> {
  if (Array.isArray(result)) {
    if (result.length === 0) {
      return { rows: [], rowCount: 0 };
    }
    const last = result[result.length - 1];
    if (!last || typeof last !== 'object' || !Array.isArray(last.rows)) {
      throw new DatabaseExecutionError(
        'PostgreSQL returned an unexpected multi-statement query result format.',
      );
    }
    return {
      rows: last.rows,
      rowCount: last.rowCount ?? last.rows.length,
    };
  }

  if (!result || typeof result !== 'object' || !('rows' in result) || !Array.isArray(result.rows)) {
    throw new DatabaseExecutionError(
      'PostgreSQL returned an unexpected query result format.',
    );
  }

  return {
    rows: result.rows,
    rowCount: result.rowCount ?? result.rows.length,
  };
}

export function resolvePgPoolConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  overrides: PgPoolOptions = {},
): {
  poolConfig: PoolConfig;
  summary: ReturnType<SqlExecutor['getPoolConfigSummary']>;
  secretsToRedact: readonly string[];
} {
  const maxConnections =
    overrides.maxConnections ?? parseBoundedInt(env.PG_POOL_MAX, 10, 1, 100, 'PG_POOL_MAX');
  const idleTimeoutMs =
    overrides.idleTimeoutMs ??
    parseBoundedInt(env.PG_IDLE_TIMEOUT_MS, 30_000, 1_000, 300_000, 'PG_IDLE_TIMEOUT_MS');
  const connectionTimeoutMs =
    overrides.connectionTimeoutMs ??
    parseBoundedInt(env.PG_CONNECT_TIMEOUT_MS, 5_000, 500, 60_000, 'PG_CONNECT_TIMEOUT_MS');
  const statementTimeoutMs =
    overrides.statementTimeoutMs ??
    parseBoundedInt(env.PG_STATEMENT_TIMEOUT_MS, 10_000, 500, 120_000, 'PG_STATEMENT_TIMEOUT_MS');

  const sslEnabled =
    overrides.ssl ?? (env.PGSSLMODE === 'require' || env.PGSSLMODE === 'verify-full');

  const directUrl =
    overrides.connectionString ??
    (resolveSecretFromFileOrEnv({
      fileEnvName: 'DATABASE_URL_FILE',
      valueEnvName: 'DATABASE_URL',
      env,
    }) ||
      undefined);

  const secretsToRedact: string[] = [];

  if (directUrl) {
    try {
      const parsed = new URL(directUrl);
      if (parsed.password) secretsToRedact.push(parsed.password, decodeURIComponent(parsed.password));
    } catch {
      throw new DatabaseConfigurationError('DATABASE_URL is not a valid PostgreSQL connection URI.');
    }

    const poolConfig: PoolConfig = {
      connectionString: directUrl,
      max: maxConnections,
      idleTimeoutMillis: idleTimeoutMs,
      connectionTimeoutMillis: connectionTimeoutMs,
      statement_timeout: statementTimeoutMs,
      allowExitOnIdle: false,
      ...(sslEnabled ? { ssl: { rejectUnauthorized: env.PGSSLMODE !== 'no-verify' } } : {}),
    };

    return {
      poolConfig,
      summary: {
        maxConnections,
        idleTimeoutMs,
        connectionTimeoutMs,
        statementTimeoutMs,
        sslEnabled,
      },
      secretsToRedact,
    };
  }

  const host = (overrides.host ?? env.PGHOST ?? '').trim();
  const port = overrides.port ?? parseBoundedInt(env.PGPORT, 5432, 1, 65535, 'PGPORT');
  const database = (overrides.database ?? env.PGDATABASE ?? 'subtitleme').trim();
  const user = (overrides.user ?? env.PGUSER ?? 'subtitleme').trim();
  const password =
    overrides.password ??
    (resolveSecretFromFileOrEnv({
      fileEnvName: 'POSTGRES_PASSWORD_FILE',
      valueEnvName: 'PGPASSWORD',
      defaultSecretFilePath: '/run/secrets/postgres_password',
      env,
    }) ||
      resolveSecretFromFileOrEnv({
        fileEnvName: 'PGPASSWORD_FILE',
        valueEnvName: 'POSTGRES_PASSWORD',
        env,
      }) ||
      undefined);

  if (!host) {
    throw new DatabaseConfigurationError(
      'PostgreSQL configuration missing: provide DATABASE_URL / DATABASE_URL_FILE or PGHOST + POSTGRES_PASSWORD_FILE.',
    );
  }
  if (!password) {
    throw new DatabaseConfigurationError(
      'PostgreSQL password missing: mount /run/secrets/postgres_password (POSTGRES_PASSWORD_FILE) or configure DATABASE_URL.',
    );
  }

  secretsToRedact.push(password);

  const poolConfig: PoolConfig = {
    host,
    port,
    database,
    user,
    password,
    max: maxConnections,
    idleTimeoutMillis: idleTimeoutMs,
    connectionTimeoutMillis: connectionTimeoutMs,
    statement_timeout: statementTimeoutMs,
    allowExitOnIdle: false,
    ...(sslEnabled ? { ssl: { rejectUnauthorized: env.PGSSLMODE !== 'no-verify' } } : {}),
  };

  return {
    poolConfig,
    summary: {
      maxConnections,
      idleTimeoutMs,
      connectionTimeoutMs,
      statementTimeoutMs,
      sslEnabled,
    },
    secretsToRedact,
  };
}

/**
 * Bounded, secret-redacting PostgreSQL connection pool implementing `SqlExecutor`.
 */
export class PgDatabasePool implements SqlExecutor {
  private readonly pool: Pool;
  private readonly summary: ReturnType<SqlExecutor['getPoolConfigSummary']>;
  private readonly secretsToRedact: readonly string[];
  private closed = false;

  public static async create(
    options: PgPoolOptions = {},
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<PgDatabasePool> {
    if (options.poolFactory) {
      return new PgDatabasePool(options, env);
    }
    const { Pool: PgPool } = await import('pg');
    return new PgDatabasePool(
      {
        ...options,
        poolFactory: (cfg) => new PgPool(cfg),
      },
      env,
    );
  }

  public constructor(options: PgPoolOptions = {}, env: NodeJS.ProcessEnv = process.env) {
    const resolved = resolvePgPoolConfigFromEnv(env, options);
    this.summary = resolved.summary;
    this.secretsToRedact = resolved.secretsToRedact;
    if (!options.poolFactory) {
      throw new DatabaseConfigurationError(
        'Use PgDatabasePool.create() for runtime PostgreSQL connections or supply poolFactory.',
      );
    }
    this.pool = options.poolFactory(resolved.poolConfig);

    this.pool.on('error', (err) => {
      const safeMsg = sanitizeDbErrorMessage(err, this.secretsToRedact);
      console.error(`[cloud-db] Idle PostgreSQL client error: ${safeMsg}`);
    });
  }

  public getPoolConfigSummary(): ReturnType<SqlExecutor['getPoolConfigSummary']> {
    return this.summary;
  }

  public async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: readonly unknown[] = [],
  ): Promise<SqlQueryResult<T>> {
    if (this.closed) {
      throw new DatabaseExecutionError('PostgreSQL pool has already been closed.', 'POOL_CLOSED');
    }
    try {
      const result =
        params.length > 0
          ? await this.pool.query<T>(sql, [...params])
          : await this.pool.query<T>(sql);
      return normalizePgResult(
        result as unknown as QueryResult<T> | readonly QueryResult<T>[],
      );
    } catch (err) {
      if (err instanceof DatabaseExecutionError) {
        throw err;
      }
      const code =
        typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string'
          ? err.code
          : undefined;
      throw new DatabaseExecutionError(
        sanitizeDbErrorMessage(err, this.secretsToRedact),
        code,
      );
    }
  }

  public async transaction<T>(fn: (tx: SqlClient) => Promise<T>): Promise<T> {
    if (this.closed) {
      throw new DatabaseExecutionError('PostgreSQL pool has already been closed.', 'POOL_CLOSED');
    }

    let client: PoolClient;
    try {
      client = await this.pool.connect();
    } catch (err) {
      throw new DatabaseExecutionError(sanitizeDbErrorMessage(err, this.secretsToRedact));
    }

    const txClient: SqlClient = {
      query: async <R extends Record<string, unknown> = Record<string, unknown>>(
        sql: string,
        params: readonly unknown[] = [],
      ): Promise<SqlQueryResult<R>> => {
        try {
          const result =
            params.length > 0
              ? await client.query<R>(sql, [...params])
              : await client.query<R>(sql);
          return normalizePgResult(
            result as unknown as QueryResult<R> | readonly QueryResult<R>[],
          );
        } catch (err) {
          if (err instanceof DatabaseExecutionError) {
            throw err;
          }
          const code =
            typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string'
              ? err.code
              : undefined;
          throw new DatabaseExecutionError(
            sanitizeDbErrorMessage(err, this.secretsToRedact),
            code,
          );
        }
      },
    };

    try {
      await client.query('BEGIN');
      const output = await fn(txClient);
      await client.query('COMMIT');
      return output;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackErr) {
        console.error(
          `[cloud-db] Transaction rollback failed: ${sanitizeDbErrorMessage(rollbackErr, this.secretsToRedact)}`,
        );
      }
      if (err instanceof DatabaseExecutionError) {
        throw err;
      }
      const code =
        typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string'
          ? err.code
          : undefined;
      throw new DatabaseExecutionError(
        sanitizeDbErrorMessage(err, this.secretsToRedact),
        code,
      );
    } finally {
      client.release();
    }
  }

  public async ping(): Promise<boolean> {
    if (this.closed) return false;
    try {
      await this.query('SELECT 1 AS ok');
      return true;
    } catch {
      return false;
    }
  }

  public async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.pool.end();
  }
}
