/**
 * #19434 — « Notifications de ses nouveautés » sur la fiche d'UNE personne :
 * `GET|PUT /relations/:userId/settings` servent et écrivent `newsNotify`.
 *
 * Le GET sert l'état EFFECTIF pour ce lecteur : l'exception posée (suivre est jugé au plancher
 * Connaissance), sinon le défaut de la famille « publication » (Proche et au-dessus) — jamais le
 * cran réel que l'auteur a choisi, qui ne regarde que lui. Le PUT n'écrit que MA ligne, pour une
 * personne liée ; l'autre n'en reçoit rien.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn() }));

import { relationsRoutes } from '../../../../routes/relations';
import { relationPersonSettingsSchema } from '@meeshy/shared/types/relation-person-settings';
import { freezeClock, thawClock } from '../../../helpers/relation-app';
import { AUTRE, MOI, NOW, buildBringApp, lien, type BringAppOptions, type BringTestApp } from '../../../helpers/bring-app';

const appli = (options: BringAppOptions = { liens: [lien('CLOSE', 'CLOSE')] }): Promise<BringTestApp> =>
  buildBringApp(async (a) => { await a.register(relationsRoutes, { prefix: '/api/v1/relations' }); }, options);

const regler = (app: BringTestApp, body: unknown) => app.call('PUT', `/api/v1/relations/${MOI}/settings`, body, AUTRE);
const lire = (app: BringTestApp) => app.call('GET', `/api/v1/relations/${MOI}/settings`, undefined, AUTRE);

beforeEach(() => freezeClock(NOW));
afterEach(() => thawClock());

describe('#19434 — newsNotify servi', () => {
  it('sans exception, un Proche est prévenu par défaut', async () => {
    const app = await appli();
    const res = await lire(app);
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body.data.newsNotify).toBe(true);
    expect(relationPersonSettingsSchema.parse(res.body.data).newsNotify).toBe(true);
  });

  it('sans exception, un simple Ami ne l’est pas', async () => {
    const app = await appli({ liens: [lien('FRIEND', 'FRIEND')] });
    const res = await lire(app);
    await app.close();

    expect(res.body.data.newsNotify).toBe(false);
  });

  it('le cran que l’auteur a réellement choisi ne se lit pas chez le lecteur', async () => {
    const app = await appli({ liens: [lien('CLOSE', 'CLOSE')], personnes: { [MOI]: { notification: { circlePublicationPost: 'NOBODY' } } } });
    const res = await lire(app);
    await app.close();

    expect(res.body.data.newsNotify).toBe(true);
  });

  it('une Connaissance qui suit est prévenue', async () => {
    const app = await appli({ liens: [lien('ACQUAINTANCE', 'ACQUAINTANCE')], reglages: [{ ownerId: AUTRE, otherId: MOI, bringBlockedAt: null, newsNotify: true }] });
    const res = await lire(app);
    await app.close();

    expect(res.body.data.newsNotify).toBe(true);
  });

  it('un Proche qui s’est tu ne l’est plus', async () => {
    const app = await appli({ reglages: [{ ownerId: AUTRE, otherId: MOI, bringBlockedAt: null, newsNotify: false }] });
    const res = await lire(app);
    await app.close();

    expect(res.body.data.newsNotify).toBe(false);
  });

  it('une exception « suivre » restée après la rupture du lien ne promet rien', async () => {
    const app = await appli({ liens: [], reglages: [{ ownerId: AUTRE, otherId: MOI, bringBlockedAt: null, newsNotify: true }] });
    const res = await lire(app);
    await app.close();

    expect(res.body.data.newsNotify).toBe(false);
  });

  it('un blocage éteint « suivre »', async () => {
    const app = await appli({
      liens: [lien('CLOSE', 'CLOSE')],
      personnes: { [MOI]: { blockedUserIds: [AUTRE] } },
      reglages: [{ ownerId: AUTRE, otherId: MOI, bringBlockedAt: null, newsNotify: true }],
    });
    const res = await lire(app);
    await app.close();

    expect(res.body.data.newsNotify).toBe(false);
  });
});

describe('#19434 — newsNotify écrit', () => {
  it('suivre une Connaissance écrit MA ligne, la réponse le sert, et seuls mes appareils l’apprennent', async () => {
    const app = await appli({ liens: [lien('ACQUAINTANCE', 'ACQUAINTANCE')] });
    const res = await regler(app, { newsNotify: true });
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body.data.newsNotify).toBe(true);
    expect(app.reglages.get(`${AUTRE}:${MOI}`)).toMatchObject({ newsNotify: true });
    expect(app.reglages.has(`${MOI}:${AUTRE}`)).toBe(false);
    expect(app.emissions.map((e) => e.room)).toEqual([`user:${AUTRE}`]);
  });

  it('se taire chez un Proche écrit `false`', async () => {
    const app = await appli();
    const res = await regler(app, { newsNotify: false });
    await app.close();

    expect(res.body.data.newsNotify).toBe(false);
    expect(app.reglages.get(`${AUTRE}:${MOI}`)).toMatchObject({ newsNotify: false });
  });

  it('`null` efface l’exception : on revient au défaut par cercle', async () => {
    const app = await appli({ liens: [lien('ACQUAINTANCE', 'ACQUAINTANCE')], reglages: [{ ownerId: AUTRE, otherId: MOI, bringBlockedAt: null, newsNotify: true }] });
    const res = await regler(app, { newsNotify: null });
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body.data.newsNotify).toBe(false);
    expect(app.reglages.get(`${AUTRE}:${MOI}`)).toMatchObject({ newsNotify: null });
  });

  it('sans lien, rien ne s’écrit : le même 404 qu’une personne inconnue', async () => {
    const app = await appli({ liens: [] });
    const res = await regler(app, { newsNotify: true });
    await app.close();

    expect(res.status).toBe(404);
    expect(app.reglages.size).toBe(0);
  });

  it('une valeur qui n’est pas un booléen : 400', async () => {
    const app = await appli();
    const res = await regler(app, { newsNotify: 'true' });
    await app.close();

    expect(res.status).toBe(400);
    expect(app.reglages.size).toBe(0);
  });

  it('entre Sangs verrouillés, se taire reste permis : ce n’est ni un partage ni une réception d’outil', async () => {
    const app = await appli({ liens: [lien('BLOOD', 'BLOOD')] });
    const res = await regler(app, { newsNotify: false });
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body.data.newsNotify).toBe(false);
  });
});
