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

  it('un second appui pendant le SOS ne relance aucune alerte', async () => {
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
    expect(m.poussesA(SANG2)).toEqual(['alert']);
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
