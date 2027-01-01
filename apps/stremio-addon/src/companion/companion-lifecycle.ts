import net from 'node:net';
import { resolveBindHost, type ServerMode } from '../config/server-runtime';
import type { RunningStremioAddonServer } from '../server/server';

export interface PortCheckResult {
  readonly available: boolean;
  readonly port: number;
  readonly host: string;
  readonly reason?: string;
}

/**
 * Probes whether a port is free on the configured bind host before launching the server,
 * enforcing loopback-only `127.0.0.1` in `companion` mode and allowing explicit cloud bind hosts.
 */
export async function checkPortAvailable(
  port: number,
  host: string = '127.0.0.1',
  mode: ServerMode = 'companion',
): Promise<PortCheckResult> {
  const safeHost = resolveBindHost(mode, host);
  if (port === 0) {
    return { available: true, port: 0, host: safeHost };
  }

  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        resolve({
          available: false,
          port,
          host: safeHost,
          reason: `Port ${port} is already in use on ${safeHost}. Set PORT=<other> to use a different port.`,
        });
      } else {
        resolve({
          available: false,
          port,
          host: safeHost,
          reason: `Unable to bind ${safeHost}:${port} (${err.code ?? err.message}).`,
        });
      }
    });

    tester.once('listening', () => {
      tester.close(() => {
        resolve({ available: true, port, host: safeHost });
      });
    });

    tester.listen(port, safeHost);
  });
}

export interface GracefulShutdownController {
  readonly shutdown: (signal?: string) => Promise<void>;
  readonly detach: () => void;
}

/**
 * Attaches SIGINT and SIGTERM handlers to gracefully close the HTTP server
 * and purge ephemeral in-memory VTT caches without leaving orphaned sockets.
 */
export function attachGracefulShutdown(
  running: RunningStremioAddonServer,
  onShutdownComplete?: (signal: string) => void,
): GracefulShutdownController {
  let shuttingDown = false;

  const shutdown = async (signal: string = 'manual'): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;

    // Clear ephemeral generated VTT cache on exit
    running.fileService.getCache().clear();
    await running.close();
    onShutdownComplete?.(signal);
  };

  const onSigInt = () => {
    void shutdown('SIGINT');
  };
  const onSigTerm = () => {
    void shutdown('SIGTERM');
  };

  process.on('SIGINT', onSigInt);
  process.on('SIGTERM', onSigTerm);

  return {
    shutdown,
    detach: () => {
      process.off('SIGINT', onSigInt);
      process.off('SIGTERM', onSigTerm);
    },
  };
}
