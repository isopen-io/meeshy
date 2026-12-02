/**
 * LA DISTANCE D'UN SANG par REST (#18752, PRX-01) — le rattrapage `GET /relations/distances`. La réponse
 * traverse le VRAI sérialiseur : un champ servi est un champ déclaré, et une coordonnée qui fuirait du
 * relais ne quitte jamais la passerelle.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => {
  const logger = { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() };
  return { enhancedLogger: { ...logger, child: () => logger } };
});
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn(), logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const snapshot = jest.fn<(deps: unknown, readerId: string) => Promise<unknown>>();
jest.mock('../../../../services/bloodDistance/bloodDistanceRelay', () => ({ bloodDistanceSnapshotFor: (deps: unknown, readerId: string) => snapshot(deps, readerId) }));

import { relationsRoutes } from '../../../../routes/relations';
import { AUTRE, MOI, buildBringApp, lien } from '../../../helpers/bring-app';

const ETAT = { userId: AUTRE, distance: { meters: 3200, bucket: 'km' }, measuredAt: '2026-11-30T10:00:00.000Z', expiresAt: '2026-11-30T11:00:00.000Z' };

const appli = () => buildBringApp(async (a) => { await a.register(relationsRoutes, { prefix: '/api/v1/relations' }); }, { liens: [lien('BLOOD', 'BLOOD')] });

describe('GET /relations/distances', () => {
  it('rend les distances du lecteur authentifié, champ par champ', async () => {
    snapshot.mockResolvedValueOnce({ items: [ETAT] });
    const app = await appli();
    const reponse = await app.call('GET', '/api/v1/relations/distances', undefined, MOI);
    await app.close();

    expect(reponse.status).toBe(200);
    expect(reponse.body.data).toEqual({ items: [ETAT] });
    expect(snapshot.mock.calls.at(-1)?.[1]).toBe(MOI);
  });

  it('une coordonnée ou une précision glissée par le relais ne sort pas', async () => {
    snapshot.mockResolvedValueOnce({ items: [{ ...ETAT, latitude: 48.85, longitude: 2.35, distance: { ...ETAT.distance, accuracy: 6, rawMeters: 3214 } }] });
    const app = await appli();
    const reponse = await app.call('GET', '/api/v1/relations/distances', undefined, MOI);
    await app.close();

    expect(reponse.body.data).toEqual({ items: [ETAT] });
  });

  it('un relais qui lève rend 500, sans détail', async () => {
    snapshot.mockRejectedValueOnce(new Error('redis'));
    const app = await appli();
    const reponse = await app.call('GET', '/api/v1/relations/distances', undefined, MOI);
    await app.close();

    expect(reponse.status).toBe(500);
    expect(JSON.stringify(reponse.body)).not.toContain('redis');
  });
});
