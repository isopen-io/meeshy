import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RESTART_BOUNDS, restartBackoffMs } from './peer-link';

/**
 * #25361 : les bornes de reprise d'un lien de MAILLAGE sont une loi à trois miroirs. Ce témoin lit les sources
 * d'iOS (`WebRTCGroupPeerLink.swift`) et d'Android (`GroupSignalRouting.kt`) et les confronte à `RESTART_BOUNDS.mesh`.
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const read = (path: string): string => readFileSync(resolve(root, path), 'utf8');
const ios = read('apps/ios/Meeshy/Features/Call/Services/WebRTC/WebRTCGroupPeerLink.swift');
const android = read('apps/android/core/model/src/main/kotlin/me/meeshy/sdk/model/call/group/GroupSignalRouting.kt');
const number = (source: string, pattern: RegExp): number => {
  const match = pattern.exec(source);
  if (match?.[1] === undefined) throw new Error(`motif introuvable : ${pattern}`);
  return Number(match[1].replace(/_/g, ''));
};

describe('bornes du maillage : web = iOS = Android', () => {
  const mesh = RESTART_BOUNDS.mesh;

  test('la grâce avant de dire la coupure', () => {
    expect(number(ios, /static let disconnectGrace: Duration = \.seconds\((\d+)\)/) * 1000).toBe(mesh.graceMs);
    expect(number(android, /DISCONNECT_GRACE_MS: Long = ([\d_]+)/)).toBe(mesh.graceMs);
  });

  test('le nombre de reprises', () => {
    expect(number(ios, /static let maxRestartAttempts = (\d+)/)).toBe(mesh.maxAttempts);
    expect(number(android, /MAX_RESTART_ATTEMPTS: Int = (\d+)/)).toBe(mesh.maxAttempts);
  });

  test('le recul : base et plafond', () => {
    expect(number(ios, /\.seconds\(min\((\d+) \* \(1 << \(attempt - 2\)\), \d+\)\)/) * 1000).toBe(mesh.backoffBaseMs);
    expect(number(ios, /\.seconds\(min\(\d+ \* \(1 << \(attempt - 2\)\), (\d+)\)\)/) * 1000).toBe(mesh.backoffMaxMs);
    expect(number(android, /minOf\(([\d_]+)L \* \(1L shl/)).toBe(mesh.backoffBaseMs);
    expect(number(android, /\(1L shl \(attempt - 2\)\), ([\d_]+)L\)/)).toBe(mesh.backoffMaxMs);
  });

  test('la cadence qui en sort : 0, 2, 4, 8, 16 s', () => {
    expect([1, 2, 3, 4, 5].map((attempt) => restartBackoffMs(attempt, 0.5, 'mesh'))).toEqual([0, 2_000, 4_000, 8_000, 16_000]);
  });
});
