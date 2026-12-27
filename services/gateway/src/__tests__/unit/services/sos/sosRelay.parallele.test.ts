/**
 * UN APPAREIL LENT NE RETARDE PERSONNE (#26472) — l'alerte et la fin du SOS partent à tous les lecteurs en même temps ;
 * chacun est inscrit dès que SON appareil a reçu l'alerte, sans attendre celui des autres ; et le SOS d'une personne
 * n'attend jamais celui d'une autre dans le balayage.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { triggerSos } from '../../../../services/sos/sosRelay';
import { MIN, PERSONNE, PROCHE, SANG, SANG2, monde } from './sosWorld';

/** Laisse avancer tout ce qui n'attend pas un push suspendu. */
const laisserPasser = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30));

describe('un appareil lent ne retarde ni l’alerte ni la fin des autres', () => {
  it.each([[SANG, SANG2], [SANG2, SANG]])('le push de %s ne répond pas : %s reçoit l’événement et le push tout de suite', async (lent, autre) => {
    const m = monde();
    const reprendre = m.suspendre(lent);
    const declenchement = m.declencher();
    await laisserPasser();
    expect(m.evenementsVers(lent)).toEqual([SERVER_EVENTS.SOS_STARTED]);
    expect(m.evenementsVers(autre)).toEqual([SERVER_EVENTS.SOS_STARTED]);
    expect(m.poussesA(autre)).toEqual(['alert']);
    reprendre();
    expect(await declenchement).toMatchObject({ kind: 'started', reached: 2 });
  });

  it('un Sang déjà joint reçoit le push de fin même si l’alerte d’un autre est encore en vol', async () => {
    const m = monde();
    const reprendre = m.suspendre(SANG2);
    const declenchement = m.declencher();
    await laisserPasser();
    await m.terminer();
    expect(m.poussesA(SANG)).toEqual(['alert', 'ended']);
    reprendre();
    await declenchement;
    expect(m.poussesA(SANG2)).toEqual(['alert', 'ended']);
    expect(m.vers(SANG2).at(-1)).toMatchObject({ event: SERVER_EVENTS.SOS_ENDED });
  });

  it('le push de fin d’un appareil lent ne retient pas la fin des autres', async () => {
    const m = monde();
    await m.declencher();
    const reprendre = m.suspendre(SANG);
    const reprendre2 = m.suspendre(SANG2);
    const fin = m.terminer();
    await laisserPasser();
    for (const id of [SANG, SANG2]) {
      expect(m.evenementsVers(id).at(-1)).toBe(SERVER_EVENTS.SOS_ENDED);
      expect(m.poussesA(id)).toEqual(['alert', 'ended']);
    }
    reprendre();
    reprendre2();
    expect(await fin).toBe(true);
  });
});

describe('un SOS relancé pendant le délai d’expiration', () => {
  it('sonne chez les Sangs sans attendre le push de fin de l’épisode précédent, et cette fin n’efface pas la nouvelle alerte', async () => {
    const m = monde();
    await m.declencher();
    m.avancer(2 * MIN);
    await m.balayer();
    m.avancer(58 * MIN + 5000);
    const reprendre = m.suspendre(PROCHE);
    const relance = m.declencher();
    await laisserPasser();
    expect(m.poussesA(PROCHE)).toEqual(['alert', 'ended']);
    expect(m.poussesA(SANG)).toEqual(['alert', 'alert']);
    expect(m.evenementsVers(SANG).slice(-2)).toEqual([SERVER_EVENTS.SOS_ENDED, SERVER_EVENTS.SOS_STARTED]);
    reprendre();
    expect(await relance).toMatchObject({ kind: 'started', reached: 2 });
  });
});

describe('le balayage ne fait pas attendre un SOS derrière un autre', () => {
  it('l’escalade de la première personne ne répond pas : la seconde est quand même invitée à appeler les secours', async () => {
    const m = monde();
    await m.declencher();
    await triggerSos(m.deps, { userId: SANG2, trigger: {} });
    m.avancer(5 * MIN);
    const reprendre = m.suspendre(PROCHE);
    const passe = m.balayer();
    await laisserPasser();
    expect(m.poussesA(PROCHE)).toEqual(['alert']);
    expect(m.evenementsVers(SANG2)).toContain(SERVER_EVENTS.SOS_EMERGENCY_NUMBER_DUE);
    reprendre();
    expect(await passe).toBe(2);
    expect(m.evenementsVers(PERSONNE)).toContain(SERVER_EVENTS.SOS_EMERGENCY_NUMBER_DUE);
  });
});
