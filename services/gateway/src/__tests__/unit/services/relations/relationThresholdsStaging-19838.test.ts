/**
 * LE STAGING APPLIQUE SES SEUILS ABAISSÉS (#19838). Le conteneur de staging porte
 * `MEESHY_ENV=staging` et `NODE_ENV=production`, jamais `DEPLOY_ENV` : les seuils
 * se lisent par `isStagingEnvironment(MEESHY_ENV)`, en UN site partagé.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadProgressByPartner, loadRelationProgress } from '../../../../services/relations/relationProgress';
import { thresholdsNow } from '../../../../services/relations/relationRequestGate';
import { relationThresholdsOf } from '../../../../services/relations/relationThresholdsNow';
import { pairInteractionStore } from '../../../helpers/pair-interaction-store';

const LOW = '5f0000000000000000000001';
const HIGH = '5f0000000000000000000002';
const NOW = new Date('2026-10-31T10:00:00Z');

const STAGING = { MEESHY_ENV: 'staging', NODE_ENV: 'production' } as const;
const PRODUCTION = { MEESHY_ENV: 'production', NODE_ENV: 'production' } as const;

const withEnv = async <T>(env: Readonly<Record<string, string | undefined>>, run: () => Promise<T> | T): Promise<T> => {
  const keys = ['MEESHY_ENV', 'NODE_ENV', 'DEPLOY_ENV'] as const;
  const saved = keys.map((key) => [key, process.env[key]] as const);
  keys.forEach((key) => {
    const value = env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  });
  try {
    return await run();
  } finally {
    saved.forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  }
};

describe('les seuils de cercles suivent MEESHY_ENV', () => {
  it('sur le staging, une paire Ami toute neuve attend une semaine, une paire Proche deux', async () => {
    const store = pairInteractionStore({ days: [] });

    const [friend, close] = await withEnv(STAGING, () => Promise.all([
      loadRelationProgress(store.prisma, { userA: LOW, userB: HIGH, level: 'FRIEND', levelSince: null, now: NOW }),
      loadRelationProgress(store.prisma, { userA: LOW, userB: HIGH, level: 'CLOSE', levelSince: NOW, now: NOW }),
    ]));

    expect(friend.series.needed).toBe(1);
    expect(close.series.needed).toBe(2);
  });

  it('le progrès par partenaire lit les mêmes seuils', async () => {
    const store = pairInteractionStore({ days: [] });

    const byPartner = await withEnv(STAGING, () =>
      loadProgressByPartner(store.prisma, { userId: LOW, targets: [{ otherId: HIGH, level: 'FRIEND', levelSince: null }], now: NOW }),
    );

    expect(byPartner.get(HIGH)?.series.needed).toBe(1);
  });

  it('la porte des demandes lit les seuils du staging', async () => {
    const thresholds = await withEnv(STAGING, () => thresholdsNow());

    expect(thresholds.close.activeWeeks).toBe(1);
    expect(thresholds.blood.activeWeeks).toBe(2);
  });

  it('la production garde ses seuils, MEESHY_ENV absent ou « production »', async () => {
    const store = pairInteractionStore({ days: [] });

    const declared = await withEnv(PRODUCTION, () =>
      loadRelationProgress(store.prisma, { userA: LOW, userB: HIGH, level: 'FRIEND', levelSince: null, now: NOW }),
    );
    const absent = await withEnv({ NODE_ENV: 'production' }, () => thresholdsNow());

    expect(declared.series.needed).toBe(4);
    expect(absent.blood.activeWeeks).toBe(12);
  });

  it('un MEESHY_ENV de production l’emporte sur un DEPLOY_ENV qui dirait staging', () => {
    expect(relationThresholdsOf({ MEESHY_ENV: 'production', DEPLOY_ENV: 'staging' }).close.activeWeeks).toBe(4);
    expect(relationThresholdsOf({ DEPLOY_ENV: 'staging' }).close.activeWeeks).toBe(1);
  });

  it('aucun lecteur des seuils ne relit l’environnement à la main', () => {
    const dir = join(__dirname, '../../../../services/relations');
    const readers = ['relationRequestGate.ts', 'relationProgress.ts', 'autoAcquaintance.ts'];

    readers.forEach((file) => {
      expect(readFileSync(join(dir, file), 'utf8')).not.toMatch(/relationThresholdsFor\(process\.env/);
    });
  });
});
