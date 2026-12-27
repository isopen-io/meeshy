/**
 * UNE ALERTE DE CHUTE NON REÇUE REPART (#26472) — par push seul, vers les Sangs prévenus au départ et qu'aucun appareil
 * n'a servis ; la loi est relue avant chaque renvoi ; plus rien dès que la personne répond, retire son accord, ou que
 * la chute a plus de trente minutes.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { FALL_DETECTION_CONFIG } from '@meeshy/shared/types/fall-detection';
import { refreshFallBetween, reportFall, sweepOwedFalls } from '../../../../services/fallDetection/fallRelay';
import { owedFalls } from '../../../../services/fallDetection/fallStore';
import { sealedPseudonym } from '../../../../utils/secret-at-rest';
import { MIN, PERSONNE, SANG, SANG_REFUSE, monde } from './fallWorld';

const SEC = 1000;
const AUTRE = '6400000000000000000000ff';
const alertesA = (m: ReturnType<typeof monde>, readerId: string): number => m.poussesA(readerId).filter((kind) => kind === 'detected').length;

async function balayerPendant(m: ReturnType<typeof monde>, duree: number, readerId: string): Promise<readonly number[]> {
  const ages: number[] = [];
  for (let age = 15 * SEC; age <= duree; age += 15 * SEC) {
    m.avancer(15 * SEC);
    const avant = alertesA(m, readerId);
    await sweepOwedFalls(m.deps);
    if (alertesA(m, readerId) > avant) ages.push(age / SEC);
  }
  return ages;
}

describe('une alerte de chute qu’aucun appareil n’a reçue', () => {
  it('repart une fois, par push seul, puis plus rien une fois reçue ; la réponse la suit', async () => {
    const m = monde();
    m.nonLivreA(SANG);
    expect(await m.rapporter()).toEqual({ kind: 'recorded' });
    const evenements = m.vers(SANG).length;
    m.livreA(SANG);
    expect(await balayerPendant(m, 5 * MIN, SANG)).toEqual([30]);
    expect(m.vers(SANG)).toHaveLength(evenements);
    expect(m.pushes.at(-1)).toMatchObject({ kind: 'detected', at: m.pushes[0]!.at, urgent: m.pushes[0]!.urgent });
    await m.repondre();
    expect(m.poussesA(SANG)).toEqual(['detected', 'detected', 'responded']);
  });

  it('la passerelle s’arrête avant le push : l’alerte repart à la reprise', async () => {
    const m = monde();
    m.pendantLaPosition(() => Promise.reject(new Error('passerelle arrêtée')));
    const arretee = { ...m.deps, prisma: m.deps.prisma, lastPositionFor: () => new Promise<null>(() => undefined) };
    reportFall(arretee, { userId: PERSONNE, detectedAt: new Date(m.deps.now()).toISOString() }).catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(m.pushes).toEqual([]);
    m.avancer(45 * SEC);
    await sweepOwedFalls(m.deps);
    expect(m.poussesA(SANG)).toEqual(['detected']);
  });

  it('les renvois s’espacent, et cessent quand la chute devient trop ancienne', async () => {
    const m = monde();
    m.nonLivreA(SANG);
    await m.rapporter();
    const ages = await balayerPendant(m, 2 * 60 * MIN, SANG);
    expect(ages).toEqual([30, 60, 120, 240, 480, 960]);
    expect(Math.max(...ages)).toBeLessThan(FALL_DETECTION_CONFIG.maxReportAgeMinutes * 60);
    expect(await m.cache.members('fall:owed')).toEqual([]);
  });

  it('au-delà du plafond quotidien, le renvoi ne perce pas plus que l’alerte', async () => {
    const m = monde();
    for (let i = 0; i < 3; i += 1) {
      await m.rapporter(new Date(m.deps.now()).toISOString());
      await m.repondre();
      m.avancer(40 * MIN);
    }
    m.nonLivreA(SANG);
    await m.rapporter(new Date(m.deps.now()).toISOString());
    expect(m.pushes.at(-1)).toMatchObject({ kind: 'detected', urgent: false });
    m.livreA(SANG);
    expect(await balayerPendant(m, MIN, SANG)).toEqual([30]);
    expect(m.pushes.at(-1)).toMatchObject({ readerId: SANG, kind: 'detected', urgent: false });
  });
});

describe('le renvoi respecte les droits du moment', () => {
  it.each([
    ['la personne a répondu', async (m: ReturnType<typeof monde>) => void (await m.repondre())],
    ['l’accord a été retiré', (m: ReturnType<typeof monde>) => m.retirerEtPurger()],
    ['l’accord a été retiré sans que l’épisode soit purgé', async (m: ReturnType<typeof monde>) => m.retirerAccord()],
    ['le Sang a bloqué la personne', async (m: ReturnType<typeof monde>) => m.bloquer(SANG)],
    ['la personne a exclu ce Sang', async (m: ReturnType<typeof monde>) => m.retirerA(SANG)],
  ])('%s : aucun push', async (_cas, geste) => {
    const m = monde();
    m.nonLivreA(SANG);
    await m.rapporter();
    m.livreA(SANG);
    await geste(m);
    await balayerPendant(m, 5 * MIN, SANG);
    expect(alertesA(m, SANG)).toBe(1);
    expect(m.vers(SANG).at(-1)).toMatchObject({ event: SERVER_EVENTS.FALL_CLEARED });
  });

  it.each([
    ['la personne a répondu', async (m: ReturnType<typeof monde>) => void (await m.repondre())],
    ['l’accord a été retiré', (m: ReturnType<typeof monde>) => m.retirerEtPurger()],
  ])('%s : l’épisode sort aussitôt du suivi, rien n’en reste au repos', async (_cas, geste) => {
    const m = monde();
    m.nonLivreA(SANG);
    await m.rapporter();
    expect(await m.cache.members('fall:owed')).toHaveLength(1);
    await geste(m);
    expect(await m.cache.members('fall:owed')).toEqual([]);
    expect([...m.cache.entries.keys()].filter((key) => key.startsWith('fall:owed-who:'))).toEqual([]);
  });

  it('un Sang devenu lecteur pendant l’épisode voit l’état, sans jamais recevoir l’alerte', async () => {
    const m = monde();
    m.nonLivreA(SANG);
    await m.rapporter();
    m.rendreA(SANG_REFUSE);
    await refreshFallBetween(m.deps, { userA: PERSONNE, userB: SANG_REFUSE });
    await balayerPendant(m, 5 * MIN, SANG);
    expect(m.vers(SANG_REFUSE)).toHaveLength(1);
    expect(m.poussesA(SANG_REFUSE)).toEqual([]);
  });

  it('la personne répond pendant le renvoi : la réponse suit l’alerte', async () => {
    const m = monde();
    m.nonLivreA(SANG);
    await m.rapporter();
    m.livreA(SANG);
    m.avancer(30 * SEC);
    m.pendantLePush(() => m.repondre());
    await sweepOwedFalls(m.deps);
    expect(m.poussesA(SANG)).toEqual(['detected', 'detected', 'responded']);
  });
});

describe('le renvoi ne sonne qu’une fois', () => {
  it('deux passerelles balaient ensemble', async () => {
    const m = monde();
    m.nonLivreA(SANG);
    await m.rapporter();
    m.livreA(SANG);
    m.avancer(30 * SEC);
    await Promise.all([sweepOwedFalls(m.deps), sweepOwedFalls(m.deps)]);
    expect(m.poussesA(SANG)).toEqual(['detected', 'detected']);
  });

  it('un premier push de 45 s : le balayage sert l’autre Sang, et l’éventail qui reprend ne le sonne pas une seconde fois', async () => {
    const m = monde();
    m.rendreA(SANG_REFUSE);
    m.pendantLePush(async () => {
      m.avancer(45 * SEC);
      await sweepOwedFalls(m.deps);
    });
    await m.rapporter();
    const lent = m.pushes[0]!.readerId;
    expect(alertesA(m, lent === SANG ? SANG_REFUSE : SANG)).toBe(1);
  });

  it('l’alerte livrée mais inscrite nulle part (verrou resté pris) ne repart pas', async () => {
    const m = monde();
    m.verrouPrisApresLePush();
    await m.rapporter();
    m.libererVerrou();
    expect(await balayerPendant(m, 5 * MIN, SANG)).toEqual([]);
  });

  it('le registre du balayage indisponible ne fait pas échouer un rapport rangé', async () => {
    const m = monde();
    const deps = { ...m.deps, cache: { ...m.deps.cache, addMember: () => Promise.reject(new Error('Redis indisponible')) } };
    expect(await reportFall(deps, { userId: PERSONNE, detectedAt: new Date(m.deps.now()).toISOString() })).toEqual({ kind: 'recorded' });
    expect(m.poussesA(SANG)).toEqual(['detected']);
  });

  it('une personne dont l’épisode ne se lit plus ne retient pas les autres ; la passe le dit par un nombre, sans rien nommer', async () => {
    const m = monde();
    m.nonLivreA(SANG);
    await m.rapporter();
    await owedFalls.add(m.cache, AUTRE, 600);
    m.livreA(SANG);
    m.avancer(30_000);
    const deps = {
      ...m.deps,
      cache: { ...m.cache, setnx: (key: string, value: string, ttl?: number) => (key.endsWith(sealedPseudonym('fall.key', AUTRE)) ? Promise.reject(new Error(`clé ${AUTRE}`)) : m.cache.setnx(key, value, ttl)) },
    };
    const passe = await sweepOwedFalls(deps).then(() => '', (error: Error) => error.message);
    expect(m.poussesA(SANG)).toEqual(['detected', 'detected']);
    expect(passe).toContain('1 alerte(s)');
    expect(passe).not.toContain(AUTRE);
  });

  it('un épisode illisible ne retient pas les autres', async () => {
    const m = monde();
    m.nonLivreA(SANG);
    await m.rapporter();
    await m.cache.addMember('fall:owed', 'pseudonyme-illisible');
    await m.cache.set('fall:owed-who:pseudonyme-illisible', 'v1:x:y:z');
    m.livreA(SANG);
    expect(await balayerPendant(m, MIN, SANG)).toEqual([30]);
  });
});
