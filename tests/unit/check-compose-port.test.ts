import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifyComposePortMapping,
  isInspectPortUnexposed,
} from '../../scripts/check-compose-port.mjs';

const CLI_PATH = resolve(process.cwd(), 'scripts/check-compose-port.mjs');

function runCli(args: string[]): { status: number; output: string } {
  try {
    const out = execFileSync(process.execPath, [CLI_PATH, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, output: out };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return { status: e.status ?? 1, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

describe('Sprint 32.5.2 — Docker Compose Port Mapping Classifier', () => {
  it('classifies empty output and Docker Compose v2 "invalid IP:0" as unexposed', () => {
    expect(classifyComposePortMapping('').status).toBe('unexposed');
    expect(classifyComposePortMapping('   \n  ').status).toBe('unexposed');
    expect(classifyComposePortMapping('invalid IP:0').status).toBe('unexposed');
    expect(classifyComposePortMapping('invalid IP:0\n').status).toBe('unexposed');
  });

  it('classifies IPv4 and IPv6 loopback addresses as loopback', () => {
    expect(classifyComposePortMapping('127.0.0.1:5432').status).toBe('loopback');
    expect(classifyComposePortMapping('127.0.0.2:54329').status).toBe('loopback');
    expect(classifyComposePortMapping('[::1]:5432').status).toBe('loopback');
    expect(classifyComposePortMapping('[0:0:0:0:0:0:0:1]:5432').status).toBe('loopback');
    expect(classifyComposePortMapping('[::ffff:127.0.0.1]:5432').status).toBe('loopback');
    expect(classifyComposePortMapping('127.0.0.1:5432\n[::1]:5432').status).toBe('loopback');
  });

  it('rejects wildcard, LAN, and public IPv4/IPv6 bindings as public', () => {
    expect(classifyComposePortMapping('0.0.0.0:5432').status).toBe('public');
    expect(classifyComposePortMapping('[::]:5432').status).toBe('public');
    expect(classifyComposePortMapping('[0:0:0:0:0:0:0:0]:5432').status).toBe('public');
    expect(classifyComposePortMapping('[::ffff:0.0.0.0]:5432').status).toBe('public');
    expect(classifyComposePortMapping('192.168.1.10:5432').status).toBe('public');
    expect(classifyComposePortMapping('10.0.0.5:5432').status).toBe('public');
    expect(classifyComposePortMapping('203.0.113.10:5432').status).toBe('public');
    expect(classifyComposePortMapping('[2001:db8::1]:5432').status).toBe('public');
    // Mixed loopback + public MUST fail closed as public
    expect(classifyComposePortMapping('127.0.0.1:5432\n0.0.0.0:5432').status).toBe('public');
  });

  it('fails closed as invalid on malformed, ambiguous, or unknown outputs', () => {
    expect(classifyComposePortMapping('invalid IP:5432').status).toBe('invalid');
    expect(classifyComposePortMapping('invalid IP:0\n0.0.0.0:5432').status).toBe('invalid');
    expect(classifyComposePortMapping('invalid IP:0\n127.0.0.1:5432').status).toBe('invalid');
    expect(classifyComposePortMapping('::1:5432').status).toBe('invalid');
    expect(classifyComposePortMapping('localhost:5432').status).toBe('invalid');
    expect(classifyComposePortMapping('127.0.0.1:0').status).toBe('invalid');
    expect(classifyComposePortMapping('127.0.0.1:99999').status).toBe('invalid');
    expect(classifyComposePortMapping('999.0.0.1:5432').status).toBe('invalid');
    expect(classifyComposePortMapping('garbage').status).toBe('invalid');
  });

  it('cross-validates Docker inspect NetworkSettings.Ports JSON strictly', () => {
    expect(isInspectPortUnexposed('{}')).toEqual({ ok: true });
    expect(isInspectPortUnexposed('{"5432/tcp":null}')).toEqual({ ok: true });
    expect(isInspectPortUnexposed('{"5432/tcp":[]}')).toEqual({ ok: true });
    expect(isInspectPortUnexposed('{"5432/tcp":[{"HostIp":"0.0.0.0","HostPort":"5432"}]}').ok).toBe(
      false,
    );
    expect(isInspectPortUnexposed('not-json').ok).toBe(false);
    expect(isInspectPortUnexposed('[]').ok).toBe(false);
  });

  it('enforces fail-closed exit codes via CLI for unexposed, loopback, public, and invalid inputs', () => {
    expect(runCli(['invalid IP:0', '--inspect-ports', '{"5432/tcp":null}']).status).toBe(0);
    expect(
      runCli([
        'invalid IP:0',
        '--inspect-ports',
        '{"5432/tcp":[{"HostIp":"0.0.0.0","HostPort":"5432"}]}',
      ]).status,
    ).toBe(1);
    expect(runCli(['0.0.0.0:5432']).status).toBe(1);
    expect(runCli(['[::]:5432']).status).toBe(1);
    expect(runCli(['127.0.0.1:5432']).status).toBe(1);
    expect(runCli(['127.0.0.1:5432', '--allow-loopback']).status).toBe(0);
    expect(runCli(['[::1]:5432', '--allow-loopback']).status).toBe(0);
    expect(runCli(['invalid IP:5432']).status).toBe(1);
  });
});
