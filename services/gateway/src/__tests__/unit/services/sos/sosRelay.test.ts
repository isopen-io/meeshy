/**
 * LE SOS (#14148, SEC-01) ET SON ACCUSÉ (#21115, VIE-02) — un appui long prévient tout de suite
 * chaque Sang (position et batterie données par la personne, sans consentement stocké) ; chacun
 * accuse « Je l'ai vu » ou « J'arrive », la personne voit QUI, les lecteurs ne voient que des
 * comptes ; sans accusé en 2 min, les Proches désignés le reçoivent ; à 5 min, le numéro
 * d'urgence est proposé ; la fin est annoncée à tous. Rien vers un lecteur que la loi refuse.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { ownSosState, sosSnapshotFor } from '../../../../services/sos/sosRelay';
import { ADMIN, AMI, ANALYSTE, BLOQUEUR, MIN, PERSONNE, PROCHE, PROCHE_NON_DESIGNE, SANG, SANG2, SEC, T0, monde } from './sosWorld';

const DEBUT = new Date(T0).toISOString();
const FIN = new Date(T0 + 60 * MIN).toISOString();
const POSITION = { latitude: 48.85, longitude: 2.35, accuracy: 12, recordedAt: DEBUT };

describe('le SOS part tout de suite vers chaque Sang', () => {
  it('chaque Sang reçoit l’état, la position et la batterie données par la personne, et le push qui sonne', async () => {
    const m = monde();
    const outcome = await m.declencher({ position: POSITION, battery: { level: 23, charging: false } });
    expect(outcome).toMatchObject({ kind: 'started', reached: 2 });
    expect(m.vers(SANG)).toEqual([{
      room: ROOMS.user(SANG),
      event: SERVER_EVENTS.SOS_STARTED,
      data: {
        userId: PERSONNE,
        state: { userId: PERSONNE, startedAt: DEBUT, expiresAt: FIN, discreet: false, via: 'blood', position: POSITION, battery: { level: 23, charging: false }, seenCount: 0, comingCount: 0, myAck: null, escalated: false },
      },
    }]);
    expect(m.poussesA(SANG)).toEqual(['alert']);
    expect(m.poussesA(SANG2)).toEqual(['alert']);
  });

  it('Proche, Ami, bloqueur, équipe face à un utilisateur : rien, pas même le push', async () => {
    const m = monde();
    await m.declencher();
    for (const id of [PROCHE, PROCHE_NON_DESIGNE, AMI, BLOQUEUR, ANALYSTE, ADMIN]) expect(m.vers(id)).toEqual([]);
    expect(new Set(m.pushes.map((p) => p.toUserId))).toEqual(new Set([SANG, SANG2]));
  });

  it('entre comptes de l’équipe, le SOS part au collègue comme à un Sang (#16623)', async () => {
    const m = monde({ role: 'MODERATOR' });
    await m.declencher();
    expect(m.evenementsVers(ANALYSTE)).toEqual([SERVER_EVENTS.SOS_STARTED]);
    expect(m.evenementsVers(ADMIN)).toEqual([SERVER_EVENTS.SOS_STARTED]);
  });

  it('un second appui pendant le SOS ne relance pas ceux qui ont reçu l’alerte', async () => {
    const m = monde();
    await m.declencher();
    m.avancer(10 * SEC);
    expect(await m.declencher()).toMatchObject({ kind: 'already' });
    expect(m.poussesA(SANG)).toEqual(['alert']);
  });

  it('un SOS discret le dit aux lecteurs, pour qu’ils n’appellent pas à voix haute', async () => {
    const m = monde();
    await m.declencher({ discreet: true });
    expect((m.vers(SANG)[0]!.data.state as { discreet: boolean }).discreet).toBe(true);
    expect(m.pushes.find((p) => p.toUserId === SANG)).toMatchObject({ kind: 'alert', discreet: true });
  });
});

describe('la position en direct', () => {
  it('une position plus récente part à chaque lecteur servi, jamais ailleurs', async () => {
    const m = monde();
    await m.declencher();
    m.avancer(30 * SEC);
    expect(await m.position(48.9)).toBe(true);
    const update = m.vers(SANG).find((e) => e.event === SERVER_EVENTS.SOS_UPDATED)!;
    expect((update.data.state as { position: { latitude: number } }).position.latitude).toBe(48.9);
    expect(m.vers(PROCHE)).toEqual([]);
  });

  it('sans SOS en cours, une position n’est ni rangée ni servie', async () => {
    const m = monde();
    expect(await m.position(48.9)).toBe(false);
    expect(m.emissions).toEqual([]);
  });
});

describe('l’accusé', () => {
  it('la personne voit QUI a vu et qui arrive ; les lecteurs ne voient que des comptes', async () => {
    const m = monde();
    await m.declencher();
    m.avancer(20 * SEC);
    expect(await m.accuser(SANG, 'seen')).toBe('recorded');
    expect(await m.accuser(SANG2, 'coming')).toBe('recorded');
    expect(m.vers(PERSONNE).map((e) => e.data)).toEqual([
      { userId: SANG, kind: 'seen', at: new Date(T0 + 20 * SEC).toISOString() },
      { userId: SANG2, kind: 'coming', at: new Date(T0 + 20 * SEC).toISOString() },
    ]);
    expect(m.poussesA(PERSONNE)).toEqual(['ack', 'ack']);
    const last = m.vers(SANG).filter((e) => e.event === SERVER_EVENTS.SOS_UPDATED).at(-1)!;
    expect(last.data.state).toMatchObject({ seenCount: 2, comingCount: 1, myAck: 'seen' });
    expect(JSON.stringify(m.vers(SANG))).not.toContain(SANG2);
    const own = await ownSosState(m.deps, PERSONNE);
    expect(own?.acks.map((a) => [a.userId, a.kind])).toEqual([[SANG, 'seen'], [SANG2, 'coming']]);
  });

  it('un lecteur à qui le SOS n’est pas servi ne peut pas accuser', async () => {
    const m = monde();
    await m.declencher();
    expect(await m.accuser(PROCHE, 'seen')).toBe('not-found');
    expect(await m.accuser(AMI, 'coming')).toBe('not-found');
    expect(m.vers(PERSONNE)).toEqual([]);
  });

  it('le même accusé, rejoué, ne repousse rien', async () => {
    const m = monde();
    await m.declencher();
    await m.accuser(SANG, 'coming');
    expect(await m.accuser(SANG, 'seen')).toBe('unchanged');
    expect(m.poussesA(PERSONNE)).toEqual(['ack']);
  });
});

describe('l’escalade et le numéro d’urgence', () => {
  it('sans accusé en 2 min, le Proche DÉSIGNÉ le reçoit ; l’Ami désigné et le Proche non désigné, jamais', async () => {
    const m = monde();
    await m.declencher();
    m.avancer(119 * SEC);
    await m.balayer();
    expect(m.vers(PROCHE)).toEqual([]);
    m.avancer(1 * SEC);
    await m.balayer();
    expect(m.vers(PROCHE)[0]).toMatchObject({ event: SERVER_EVENTS.SOS_STARTED, data: { state: { via: 'escalation', escalated: true } } });
    expect(m.poussesA(PROCHE)).toEqual(['alert']);
    expect(m.vers(AMI)).toEqual([]);
    expect(m.vers(PROCHE_NON_DESIGNE)).toEqual([]);
    expect((m.vers(SANG).at(-1)!.data.state as { escalated: boolean }).escalated).toBe(true);
    await m.balayer();
    expect(m.poussesA(PROCHE)).toEqual(['alert']);
  });

  it('un accusé de Sang avant 2 min, et l’escalade n’a pas lieu', async () => {
    const m = monde();
    await m.declencher();
    await m.accuser(SANG, 'seen');
    m.avancer(10 * MIN);
    await m.balayer();
    expect(m.vers(PROCHE)).toEqual([]);
    expect(m.evenementsVers(PERSONNE)).not.toContain(SERVER_EVENTS.SOS_EMERGENCY_NUMBER_DUE);
  });

  it('sans aucun Sang, l’escalade attend quand même 2 min', async () => {
    const m = monde({ sansSang: true });
    expect(await m.declencher()).toMatchObject({ kind: 'started', reached: 0 });
    m.avancer(2 * MIN);
    await m.balayer();
    expect(m.evenementsVers(PROCHE)).toEqual([SERVER_EVENTS.SOS_STARTED]);
  });

  it('à 5 min sans accusé, la personne est invitée à appeler les secours, une seule fois', async () => {
    const m = monde();
    await m.declencher();
    m.avancer(5 * MIN);
    await m.balayer();
    await m.balayer();
    expect(m.evenementsVers(PERSONNE).filter((e) => e === SERVER_EVENTS.SOS_EMERGENCY_NUMBER_DUE)).toHaveLength(1);
    expect(m.poussesA(PERSONNE)).toEqual(['emergency']);
  });

  it('le Proche en escalade peut accuser', async () => {
    const m = monde();
    await m.declencher();
    m.avancer(2 * MIN);
    await m.balayer();
    expect(await m.accuser(PROCHE, 'coming')).toBe('recorded');
  });
});

describe('la fin', () => {
  it('la fin part à chaque lecteur servi, et le push de fin à qui a reçu l’alerte', async () => {
    const m = monde();
    m.nonLivreA(SANG2);
    await m.declencher();
    m.avancer(2 * MIN);
    await m.balayer();
    expect(await m.terminer()).toBe(true);
    for (const id of [SANG, SANG2, PROCHE]) expect(m.vers(id).at(-1)).toMatchObject({ event: SERVER_EVENTS.SOS_ENDED, data: { userId: PERSONNE, reason: 'ended' } });
    expect(m.poussesA(SANG)).toEqual(['alert', 'ended']);
    expect(m.poussesA(SANG2)).not.toContain('ended');
    expect(m.poussesA(PROCHE)).toEqual(['alert', 'ended']);
    expect(await sosSnapshotFor(m.deps, SANG)).toEqual({ items: [] });
    expect(await m.terminer()).toBe(false);
  });

  it('au bout d’une heure, le SOS expire et chacun en est prévenu', async () => {
    const m = monde();
    await m.declencher();
    await m.accuser(SANG, 'seen');
    m.avancer(60 * MIN);
    await m.balayer();
    expect(m.vers(SANG).at(-1)).toMatchObject({ event: SERVER_EVENTS.SOS_ENDED, data: { reason: 'expired' } });
    expect(await ownSosState(m.deps, PERSONNE)).toBeNull();
  });

  it('un Sang qui bloque la personne en cours de SOS en sort au prochain envoi', async () => {
    const m = monde();
    await m.declencher();
    m.bloquer(SANG2);
    m.avancer(10 * SEC);
    await m.position(48.9);
    expect(m.vers(SANG2).at(-1)).toMatchObject({ event: SERVER_EVENTS.SOS_ENDED, data: { reason: 'withdrawn' } });
    expect(await m.accuser(SANG2, 'seen')).toBe('not-found');
  });
});

describe('le rattrapage', () => {
  it('un lecteur servi retrouve le SOS en cours ; un autre ne voit rien', async () => {
    const m = monde();
    await m.declencher({ position: POSITION });
    expect((await sosSnapshotFor(m.deps, SANG)).items).toHaveLength(1);
    expect(await sosSnapshotFor(m.deps, PROCHE)).toEqual({ items: [] });
    expect(await sosSnapshotFor(m.deps, AMI)).toEqual({ items: [] });
  });
});

describe('le code d’annulation protège aussi les réglages (audit B1)', () => {
  it('une fois le code réglé, le retirer ou le changer exige le code en cours', async () => {
    const m = monde();
    expect(await m.regler({ cancelCode: '424242' })).toMatchObject({ kind: 'saved', settings: { hasCancelCode: true } });
    expect(await m.regler({ cancelCode: null })).toEqual({ kind: 'code-required' });
    expect(await m.regler({ cancelCode: null, currentCode: '000000' })).toEqual({ kind: 'code-invalid' });
    expect(await m.regler({ cancelCode: '111111' })).toEqual({ kind: 'code-required' });
    expect(await m.finAutorisee()).toBe('code-required');
    expect(await m.regler({ cancelCode: null, currentCode: '424242' })).toMatchObject({ kind: 'saved', settings: { hasCancelCode: false } });
    expect(await m.finAutorisee()).toBe('allowed');
  });

  it('retirer un Proche désigné exige le code en cours ; en ajouter un, non', async () => {
    const m = monde();
    await m.regler({ cancelCode: '424242' });
    expect(await m.regler({ escalationUserIds: [PROCHE] })).toEqual({ kind: 'code-required' });
    expect(await m.regler({ escalationUserIds: [PROCHE, AMI, PROCHE_NON_DESIGNE] })).toMatchObject({ kind: 'saved' });
    expect(await m.regler({ escalationUserIds: [PROCHE], currentCode: '424242' })).toMatchObject({ kind: 'saved', settings: { escalationUserIds: [PROCHE] } });
  });

  it('pendant un SOS, ni le code ni la liste d’escalade ne peuvent être affaiblis, même avec le code', async () => {
    const m = monde();
    await m.regler({ cancelCode: '424242' });
    await m.declencher();
    expect(await m.regler({ cancelCode: null, currentCode: '424242' })).toEqual({ kind: 'sos-live' });
    expect(await m.regler({ escalationUserIds: [], currentCode: '424242' })).toEqual({ kind: 'sos-live' });
    expect(await m.regler({ escalationUserIds: [PROCHE, AMI, PROCHE_NON_DESIGNE] })).toEqual({ kind: 'code-required' });
    expect(await m.regler({ escalationUserIds: [PROCHE, AMI, PROCHE_NON_DESIGNE], currentCode: '424242' })).toMatchObject({ kind: 'saved' });
    expect(await m.finAutorisee()).toBe('code-required');
  });
});

describe('aucun SOS fantôme après la fin (audit M1)', () => {
  it('fini pendant la boucle d’alerte : chaque lecteur déjà sonné reçoit la fin et le push de fin, après son alerte', async () => {
    const m = monde();
    m.auProchainPush(async () => {
      await m.terminer();
    });
    await m.declencher();
    for (const id of [SANG, SANG2]) {
      expect(m.vers(id).at(-1)).toMatchObject({ event: SERVER_EVENTS.SOS_ENDED });
      expect(m.poussesA(id).at(-1)).toBe('ended');
    }
    expect(await sosSnapshotFor(m.deps, SANG)).toEqual({ items: [] });
  });

  it('une position servie APRÈS que la fin est passée est suivie d’une fin', async () => {
    const m = monde();
    await m.declencher();
    m.bloquer(SANG2);
    m.auProchainPush(async () => {
      await m.terminer();
    });
    m.avancer(5 * SEC);
    await m.position(48.9);
    expect(m.vers(SANG).at(-1)).toMatchObject({ event: SERVER_EVENTS.SOS_ENDED });
  });
});

describe('l’expiration prévient vraiment (audit M2)', () => {
  it('le cache garde l’épisode au-delà de l’heure, le temps que le balayage annonce l’expiration', async () => {
    const m = monde();
    await m.declencher();
    m.avancer(60 * MIN + 10 * SEC);
    await m.balayer();
    expect(m.vers(SANG).at(-1)).toMatchObject({ event: SERVER_EVENTS.SOS_ENDED, data: { reason: 'expired' } });
    expect(m.poussesA(SANG).at(-1)).toBe('ended');
  });
});

describe('un SOS discret ne montre rien chez la personne (audit M3)', () => {
  it('ni l’accusé ni le numéro d’urgence ne poussent quoi que ce soit chez elle ; le socket suffit', async () => {
    const m = monde();
    await m.declencher({ discreet: true });
    await m.accuser(SANG, 'coming');
    expect(m.evenementsVers(PERSONNE)).toContain(SERVER_EVENTS.SOS_ACK_RECEIVED);
    expect(m.poussesA(PERSONNE)).toEqual([]);
  });
});

describe('l’accusé d’un lecteur qui sort ne compte plus (audit M4)', () => {
  it('un Sang qui accuse puis bloque n’empêche ni l’escalade ni le numéro d’urgence', async () => {
    const m = monde();
    await m.declencher();
    await m.accuser(SANG2, 'seen');
    m.bloquer(SANG2);
    m.avancer(10 * SEC);
    await m.position(48.9);
    expect((await ownSosState(m.deps, PERSONNE))?.acks).toEqual([]);
    m.avancer(5 * MIN);
    await m.balayer();
    expect(m.evenementsVers(PROCHE)).toContain(SERVER_EVENTS.SOS_STARTED);
    expect(m.evenementsVers(PERSONNE)).toContain(SERVER_EVENTS.SOS_EMERGENCY_NUMBER_DUE);
  });
});

describe('« atteints » compte les appareils qui ont reçu l’alerte (audit M5)', () => {
  it('un Sang dont aucun appareil n’a reçu le push n’est pas compté', async () => {
    const m = monde();
    m.nonLivreA(SANG2);
    expect(await m.declencher()).toMatchObject({ kind: 'started', reached: 1 });
  });
});

describe('chaque fin nomme son épisode, et aucun ne finit en silence (contre-audit)', () => {
  it('la fin porte le début de l’épisode qu’elle ferme', async () => {
    const m = monde();
    await m.declencher();
    await m.terminer();
    expect(m.vers(SANG).at(-1)).toMatchObject({ event: SERVER_EVENTS.SOS_ENDED, data: { userId: PERSONNE, reason: 'ended', startedAt: DEBUT } });
  });

  it('terminer pendant le délai d’expiration annonce l’expiration à chacun', async () => {
    const m = monde();
    await m.declencher();
    m.avancer(60 * MIN + 5 * SEC);
    expect(await m.terminer()).toBe(false);
    expect(m.vers(SANG).at(-1)).toMatchObject({ event: SERVER_EVENTS.SOS_ENDED, data: { reason: 'expired', startedAt: DEBUT } });
  });

  it('relancer pendant le délai d’expiration annonce d’abord l’expiration de l’épisode précédent', async () => {
    const m = monde();
    await m.declencher();
    m.avancer(2 * MIN);
    await m.balayer();
    m.avancer(58 * MIN + 5 * SEC);
    await m.declencher();
    expect(m.evenementsVers(PROCHE).at(-1)).toBe(SERVER_EVENTS.SOS_ENDED);
    expect(m.vers(SANG).slice(-2).map((e) => e.event)).toEqual([SERVER_EVENTS.SOS_ENDED, SERVER_EVENTS.SOS_STARTED]);
  });
});
