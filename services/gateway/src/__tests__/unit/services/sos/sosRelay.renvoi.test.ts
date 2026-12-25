/**
 * UNE ALERTE SOS NON REÇUE REPART (#26472) — vers le lecteur qu'aucun appareil n'a servi, et lui seul ; ses droits sont
 * relus avant chaque renvoi ; les renvois s'espacent, et s'arrêtent dès qu'il l'a reçue, qu'il a accusé, ou que la
 * personne a mis fin au SOS.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { endSos, triggerSos } from '../../../../services/sos/sosRelay';
import { readSos, storeSos } from '../../../../services/sos/sosStore';
import { MIN, PERSONNE, PROCHE, SANG, SANG2, SEC, monde } from './sosWorld';

const laisserPasser = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30));
const alertesA = (m: ReturnType<typeof monde>, userId: string): number => m.poussesA(userId).filter((kind) => kind === 'alert').length;

/** Fait passer `duree` au rythme du balayage (15 s) ; rend l'âge du SOS à chaque nouvelle alerte vers `userId`. */
async function balayerPendant(m: ReturnType<typeof monde>, duree: number, userId: string): Promise<readonly number[]> {
  const ages: number[] = [];
  for (let age = 15 * SEC; age <= duree; age += 15 * SEC) {
    m.avancer(15 * SEC);
    const avant = alertesA(m, userId);
    await m.balayer();
    if (alertesA(m, userId) > avant) ages.push(age / SEC);
  }
  return ages;
}

describe('un nouvel appui relance l’alerte vers ceux qu’elle n’a pas atteints', () => {
  it('le Sang manqué est sonné de nouveau, celui qui l’a reçue ne l’est pas, et la réponse compte les deux', async () => {
    const m = monde();
    m.nonLivreA(SANG2);
    expect(await m.declencher()).toMatchObject({ kind: 'started', reached: 1 });
    m.livreA(SANG2);
    m.avancer(3 * SEC);
    expect(await m.declencher()).toMatchObject({ kind: 'already', reached: 2 });
    expect(m.poussesA(SANG2)).toEqual(['alert', 'alert']);
    expect(m.poussesA(SANG)).toEqual(['alert']);
    expect(m.evenementsVers(SANG2)).toEqual([SERVER_EVENTS.SOS_STARTED, SERVER_EVENTS.SOS_UPDATED]);
    await m.terminer();
    expect(m.poussesA(SANG2).at(-1)).toBe('ended');
  });

  it('l’envoi encore en vol n’est pas doublé', async () => {
    const m = monde();
    const reprendre = m.suspendre(SANG2);
    const premier = m.declencher();
    await laisserPasser();
    m.avancer(5 * SEC);
    expect(await m.declencher()).toMatchObject({ kind: 'already', reached: 1 });
    expect(m.poussesA(SANG2)).toEqual(['alert']);
    reprendre();
    await premier;
  });

  it('le Sang qui a bloqué la personne entre-temps ne reçoit plus rien d’autre que la sortie', async () => {
    const m = monde();
    m.nonLivreA(SANG2);
    await m.declencher();
    m.livreA(SANG2);
    m.bloquer(SANG2);
    m.avancer(30 * SEC);
    expect(await m.declencher()).toMatchObject({ kind: 'already', reached: 1 });
    expect(m.poussesA(SANG2)).toEqual(['alert']);
    expect(m.vers(SANG2).at(-1)).toMatchObject({ event: SERVER_EVENTS.SOS_ENDED, data: { reason: 'withdrawn' } });
  });
});

describe('le balayage relance l’alerte sans attendre un nouvel appui', () => {
  it('un push échoué repart, puis plus rien une fois l’alerte reçue', async () => {
    const m = monde();
    m.nonLivreA(SANG2);
    await m.declencher();
    m.livreA(SANG2);
    const ages = await balayerPendant(m, 2 * MIN, SANG2);
    expect(ages).toEqual([30]);
    expect(m.poussesA(SANG)).toEqual(['alert']);
    await m.terminer();
    expect(m.poussesA(SANG2)).toEqual(['alert', 'alert', 'ended']);
  });

  it('la passerelle arrêtée pendant l’envoi : l’alerte repart à la reprise', async () => {
    const m = monde();
    m.suspendre(SANG);
    m.suspendre(SANG2);
    m.declencher().catch(() => undefined);
    await laisserPasser();
    m.oublierLesSuspens();
    m.avancer(45 * SEC);
    await m.balayer();
    for (const id of [SANG, SANG2]) expect(m.poussesA(id)).toEqual(['alert', 'alert']);
    expect(await m.declencher()).toMatchObject({ kind: 'already', reached: 2 });
  });

  it('le Sang qui a bloqué la personne n’est pas relancé', async () => {
    const m = monde();
    m.nonLivreA(SANG2);
    await m.declencher();
    m.livreA(SANG2);
    m.bloquer(SANG2);
    await balayerPendant(m, 2 * MIN, SANG2);
    expect(m.poussesA(SANG2)).toEqual(['alert']);
    expect(m.vers(SANG2).at(-1)).toMatchObject({ event: SERVER_EVENTS.SOS_ENDED, data: { reason: 'withdrawn' } });
  });

  it('le Sang qui a accusé depuis son écran ouvert n’est pas relancé', async () => {
    const m = monde();
    m.nonLivreA(SANG2);
    await m.declencher();
    expect(await m.accuser(SANG2, 'seen')).toBe('recorded');
    expect(await balayerPendant(m, 10 * MIN, SANG2)).toEqual([]);
  });

  it('le Proche appelé par l’escalade et manqué est relancé à son tour', async () => {
    const m = monde();
    m.nonLivreA(PROCHE);
    await m.declencher();
    m.avancer(2 * MIN);
    await m.balayer();
    expect(m.poussesA(PROCHE)).toEqual(['alert']);
    m.livreA(PROCHE);
    expect(await balayerPendant(m, 2 * MIN, PROCHE)).toEqual([30]);
  });

  it('dès que la personne met fin au SOS, plus aucun renvoi', async () => {
    const m = monde();
    m.nonLivreA(SANG2);
    await m.declencher();
    m.avancer(15 * SEC);
    await m.terminer();
    m.livreA(SANG2);
    expect(await balayerPendant(m, 10 * MIN, SANG2)).toEqual([]);
    expect(m.vers(SANG2).at(-1)).toMatchObject({ event: SERVER_EVENTS.SOS_ENDED });
  });

  it('la personne met fin au SOS pendant le renvoi : la fin suit l’alerte', async () => {
    const m = monde();
    m.nonLivreA(SANG2);
    await m.declencher();
    m.livreA(SANG2);
    m.avancer(30 * SEC);
    m.auProchainPush(async () => {
      await m.terminer();
    });
    await m.balayer();
    expect(m.poussesA(SANG2)).toEqual(['alert', 'alert', 'ended']);
    expect(m.vers(SANG2).at(-1)).toMatchObject({ event: SERVER_EVENTS.SOS_ENDED });
  });
});

describe('les renvois ne sonnent pas en boucle', () => {
  it('sur une heure sans livraison, ils s’espacent de plus en plus', async () => {
    const m = monde();
    m.nonLivreA(SANG2);
    await m.declencher();
    const ages = await balayerPendant(m, 60 * MIN - 15 * SEC, SANG2);
    expect(ages).toEqual([30, 60, 120, 240, 480, 960, 1920]);
    expect(alertesA(m, SANG)).toBe(1);
  });

  it('deux passerelles qui balaient ensemble ne sonnent qu’une fois', async () => {
    const m = monde();
    m.nonLivreA(SANG2);
    await m.declencher();
    m.livreA(SANG2);
    m.avancer(30 * SEC);
    await Promise.all([m.balayer(), m.balayer(), m.declencher()]);
    expect(m.poussesA(SANG2)).toEqual(['alert', 'alert']);
  });

  it('un SOS sans rien à renvoyer n’écrit rien à chaque passe', async () => {
    const m = monde();
    await m.declencher();
    const avant = m.emissions.length;
    m.avancer(30 * SEC);
    expect(await m.balayer()).toBe(0);
    expect(m.emissions).toHaveLength(avant);
  });
});

describe('un SOS rangé par la version précédente', () => {
  it('sans liste d’alertes dues, les lecteurs servis ni atteints ni accusés sont relancés', async () => {
    const m = monde();
    await m.declencher();
    const stored = await readSos(m.deps.cache, PERSONNE);
    const { owed, ...ancien } = { ...stored!, deliveredTo: [SANG] };
    expect(owed).toEqual([]);
    await storeSos(m.deps.cache, PERSONNE, ancien as unknown as NonNullable<typeof stored>, m.deps.now());
    m.avancer(45 * SEC);
    await m.balayer();
    expect(m.poussesA(SANG2)).toEqual(['alert', 'alert']);
    expect(m.poussesA(SANG)).toEqual(['alert']);
  });
});

describe('le cache indisponible', () => {
  it('arrêter le SOS échoue franchement au lieu de répondre « aucun SOS » pendant qu’il court encore', async () => {
    const m = monde();
    await m.declencher();
    const deps = { ...m.deps, cache: { ...m.deps.cache, get: (key: string) => (key.startsWith('sos:state') ? Promise.resolve(null) : m.deps.cache.get(key)), getStrict: () => Promise.reject(new Error('Redis indisponible')) } };
    await expect(endSos(deps, PERSONNE)).rejects.toThrow('Redis indisponible');
    expect(await m.terminer()).toBe(true);
  });

  it('le registre du balayage refuse l’inscription : l’alerte part quand même vers chaque Sang', async () => {
    const m = monde();
    const deps = { ...m.deps, cache: { ...m.deps.cache, addMember: () => Promise.reject(new Error('Redis indisponible')) } };
    expect(await triggerSos(deps, { userId: PERSONNE, trigger: {} })).toMatchObject({ kind: 'started', reached: 2 });
    for (const id of [SANG, SANG2]) expect(m.poussesA(id)).toEqual(['alert']);
  });
});
