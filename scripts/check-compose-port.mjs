import { isIP } from 'node:net';
import { pathToFileURL } from 'node:url';

function isIpv6Loopback(rawIp) {
  const ip = rawIp.toLowerCase();
  if (ip === '::1') {
    return true;
  }

  // Handle IPv4-mapped IPv6 addresses such as ::ffff:127.0.0.1
  if (ip.startsWith('::ffff:')) {
    const v4Part = ip.slice('::ffff:'.length);
    return isIP(v4Part) === 4 && v4Part.startsWith('127.');
  }

  // Handle expanded/non-canonical IPv6 loopback forms (e.g. 0:0:0:0:0:0:0:1)
  if (!ip.includes('::')) {
    const parts = ip.split(':');
    if (parts.length !== 8) return false;
    return parts.every((part, idx) => {
      const value = Number.parseInt(part, 16);
      if (Number.isNaN(value)) return false;
      return idx === 7 ? value === 1 : value === 0;
    });
  }

  return false;
}

function isLoopbackIp(host) {
  const family = isIP(host);
  if (family === 4) {
    return host.startsWith('127.');
  }
  if (family === 6) {
    return isIpv6Loopback(host);
  }
  return false;
}

function parseBindingLine(line) {
  // Docker Compose v2 outputs Go's `invalid IP:0` when a port has no host binding.
  if (line === 'invalid IP:0') {
    return { kind: 'unexposed', host: null, port: 0, raw: line };
  }

  let host;
  let portStr;

  const ipv6Match = /^\[([^\]]+)\]:(\d+)$/.exec(line);
  if (ipv6Match) {
    host = ipv6Match[1];
    portStr = ipv6Match[2];
  } else {
    const ipv4Match = /^([^:]+):(\d+)$/.exec(line);
    if (!ipv4Match) {
      return { kind: 'invalid', raw: line, reason: `Unrecognized port mapping format: "${line}"` };
    }
    host = ipv4Match[1];
    portStr = ipv4Match[2];
  }

  const port = Number(portStr);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { kind: 'invalid', raw: line, reason: `Invalid host port in mapping: "${line}"` };
  }

  const family = isIP(host);
  if (family === 0) {
    return { kind: 'invalid', raw: line, reason: `Invalid host IP address in mapping: "${line}"` };
  }

  if (isLoopbackIp(host)) {
    return { kind: 'loopback', host, port, family, raw: line };
  }

  return { kind: 'public', host, port, family, raw: line };
}

/**
 * Classifies `docker compose port <service> <port>` stdout in a strict, fail-closed manner.
 *
 * Possible `status` values:
 * - `unexposed`: no published host binding (empty output or Docker Compose v2 `invalid IP:0`)
 * - `loopback`: published exclusively on IPv4/IPv6 loopback (`127.0.0.0/8`, `::1`, `::ffff:127.*`)
 * - `public`: published on a wildcard (`0.0.0.0`, `::`), LAN, or public IP interface
 * - `invalid`: unknown, ambiguous, mixed, or malformed mapping output
 */
export function classifyComposePortMapping(rawOutput) {
  const lines = String(rawOutput ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    return { status: 'unexposed', bindings: [], reason: 'No host port binding reported.' };
  }

  const parsed = lines.map(parseBindingLine);

  const invalid = parsed.find((item) => item.kind === 'invalid');
  if (invalid) {
    return { status: 'invalid', bindings: parsed, reason: invalid.reason };
  }

  const hasUnexposed = parsed.some((item) => item.kind === 'unexposed');
  const hasPublished = parsed.some((item) => item.kind !== 'unexposed');
  if (hasUnexposed && hasPublished) {
    return {
      status: 'invalid',
      bindings: parsed,
      reason: 'Ambiguous mixed unexposed and published port mappings.',
    };
  }

  if (hasUnexposed) {
    return {
      status: 'unexposed',
      bindings: parsed,
      reason: 'Docker Compose reported no host binding (invalid IP:0).',
    };
  }

  const publicBindings = parsed.filter((item) => item.kind === 'public');
  if (publicBindings.length > 0) {
    return {
      status: 'public',
      bindings: parsed,
      reason: `Port mapped to non-loopback address: ${publicBindings.map((b) => b.raw).join(', ')}`,
    };
  }

  return {
    status: 'loopback',
    bindings: parsed,
    reason: `Port mapped exclusively to loopback: ${parsed.map((b) => b.raw).join(', ')}`,
  };
}

/**
 * Verifies Docker inspect `.NetworkSettings.Ports` JSON confirms a container port
 * has zero published host bindings.
 */
export function isInspectPortUnexposed(rawPortsJson, containerPortKey = '5432/tcp') {
  let parsed;
  try {
    parsed = JSON.parse(String(rawPortsJson ?? ''));
  } catch {
    return { ok: false, reason: 'Could not parse Docker inspect NetworkSettings.Ports JSON.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'Unexpected NetworkSettings.Ports structure.' };
  }
  const bindings = parsed[containerPortKey];
  if (bindings === undefined || bindings === null || (Array.isArray(bindings) && bindings.length === 0)) {
    return { ok: true };
  }
  return {
    ok: false,
    reason: `Docker inspect reports published bindings for ${containerPortKey}: ${JSON.stringify(bindings)}`,
  };
}

function runCli() {
  const args = process.argv.slice(2);
  const allowLoopback = args.includes('--allow-loopback');
  const inspectFlagIdx = args.indexOf('--inspect-ports');
  const inspectPortsJson = inspectFlagIdx >= 0 ? args[inspectFlagIdx + 1] : undefined;
  const positional = args.filter(
    (arg, idx) =>
      arg !== '--allow-loopback' &&
      (inspectFlagIdx < 0 || (idx !== inspectFlagIdx && idx !== inspectFlagIdx + 1)),
  );
  const rawOutput = positional[0] ?? '';

  const classification = classifyComposePortMapping(rawOutput);
  if (classification.status === 'invalid' || classification.status === 'public') {
    console.error(`ERROR: ${classification.status.toUpperCase()} port mapping — ${classification.reason}`);
    process.exit(1);
  }
  if (classification.status === 'loopback' && !allowLoopback) {
    console.error(`ERROR: Port is published on loopback, which is disallowed by this check — ${classification.reason}`);
    process.exit(1);
  }
  if (classification.status === 'unexposed' && inspectPortsJson !== undefined) {
    const inspectCheck = isInspectPortUnexposed(inspectPortsJson, '5432/tcp');
    if (!inspectCheck.ok) {
      console.error(`ERROR: ${inspectCheck.reason}`);
      process.exit(1);
    }
  }
  console.log(`OK: PostgreSQL port 5432 status=${classification.status} (${classification.reason})`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli();
}
