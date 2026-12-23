import { closeSync, constants as fsConstants, existsSync, fstatSync, openSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const MAX_MOUNTED_SECRET_BYTES = 64 * 1024; // 64 KB cap for mounted secret files

const O_NOFOLLOW_FLAG = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0;

export interface MountedSecretOptions {
  /** Environment variable pointing to a mounted secret file (e.g. `/run/secrets/subdl_api_key`). */
  readonly fileEnvName: string;
  /** Optional direct environment variable fallback (trimmed). */
  readonly valueEnvName?: string;
  /** Optional default Docker secret path checked if `fileEnvName` is unset (e.g. `/run/secrets/...`). */
  readonly defaultSecretFilePath?: string;
  readonly env?: NodeJS.ProcessEnv;
}

/**
 * Reads a secret strictly from a mounted regular file (`*_FILE` or `/run/secrets/*`),
 * enforcing regular-file checks, size limits, and `O_NOFOLLOW` where supported by the OS.
 */
export function readMountedSecretFile(filePath: string): string {
  const resolvedPath = resolve(filePath);
  const fd = openSync(resolvedPath, fsConstants.O_RDONLY | O_NOFOLLOW_FLAG);
  try {
    const stats = fstatSync(fd);
    if (!stats.isFile()) {
      throw new Error(`Secret path "${resolvedPath}" is not a regular file.`);
    }
    if (stats.size > MAX_MOUNTED_SECRET_BYTES) {
      throw new Error(`Secret file "${resolvedPath}" exceeds ${MAX_MOUNTED_SECRET_BYTES} bytes.`);
    }
    return readFileSync(fd, 'utf-8').trim();
  } finally {
    closeSync(fd);
  }
}

/**
 * Resolves a runtime secret preferring explicit `*_FILE`, then `defaultSecretFilePath` if present,
 * then optional `valueEnvName`. Never logs secret values.
 */
export function resolveSecretFromFileOrEnv(options: MountedSecretOptions): string {
  const env = options.env ?? process.env;
  const explicitFile = env[options.fileEnvName]?.trim();

  if (explicitFile) {
    if (!existsSync(explicitFile)) {
      throw new Error(
        `Configured secret file via ${options.fileEnvName} does not exist: "${explicitFile}".`,
      );
    }
    return readMountedSecretFile(explicitFile);
  }

  if (options.defaultSecretFilePath && existsSync(options.defaultSecretFilePath)) {
    return readMountedSecretFile(options.defaultSecretFilePath);
  }

  if (options.valueEnvName) {
    return (env[options.valueEnvName] ?? '').trim();
  }

  return '';
}
