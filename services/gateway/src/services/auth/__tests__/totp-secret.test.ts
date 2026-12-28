/**
 * L'écriture scellée du secret du second facteur est un réglage : allumé sans clé, il ne scelle rien, et le démarrage
 * le dit — sinon l'exploitant croirait les secrets scellés.
 *
 * @jest-environment node
 */

import crypto from 'crypto';
import { afterEach, describe, expect, it, jest } from '@jest/globals';

const mockWarn = jest.fn();
jest.mock('../../../utils/logger-enhanced', () => {
  const actual = jest.requireActual<typeof import('../../../utils/logger-enhanced')>('../../../utils/logger-enhanced');
  const child = (bindings: Record<string, unknown>) => ({ ...actual.enhancedLogger.child(bindings), warn: (...args: unknown[]) => mockWarn(...args) });
  return { ...actual, enhancedLogger: { ...actual.enhancedLogger, child } };
});

import { announceTotpSealing } from '../totp-secret';

const env = { ...process.env };
afterEach(() => {
  process.env = { ...env };
  mockWarn.mockClear();
});

const demarrer = ({ allume, cle }: { allume: boolean; cle: string | null }) => {
  if (allume) process.env.TOTP_SECRETS_SEALED = 'true';
  else delete process.env.TOTP_SECRETS_SEALED;
  if (cle === null) delete process.env.SECRETS_AT_REST_KEY;
  else process.env.SECRETS_AT_REST_KEY = cle;
  announceTotpSealing();
  return mockWarn.mock.calls;
};

describe('au démarrage', () => {
  it.each([['sans clé', null], ['avec une clé malformée', 'trop-courte']])('réglage allumé %s : un avertissement, un seul', (_cas, cle) => {
    expect(demarrer({ allume: true, cle })).toHaveLength(1);
  });

  it.each([
    ['allumé avec une clé valide', { allume: true, cle: crypto.randomBytes(32).toString('base64') }],
    ['éteint', { allume: false, cle: null }],
  ])('réglage %s : rien à signaler', (_cas, reglage) => {
    expect(demarrer(reglage)).toEqual([]);
  });
});
