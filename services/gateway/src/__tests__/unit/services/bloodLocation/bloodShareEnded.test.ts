/**
 * #14685 — le signal NEUTRE « partage du Sang terminé » : `notifyBloodShareEnded`
 * envoie `blood:share-ended` { userId } — et RIEN d'autre — dans la room
 * `user:<lecteur>`, sous le drapeau du Sang, sans jamais lever ni pousser.
 * C'est le même événement, quelle que soit la cause (retrait d'un consentement,
 * expiration, sortie du Sang) : aucune raison ne voyage.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { notifyBloodShareEnded } from '../../../../services/bloodLocation/bloodShareEnded';
import { MOI, SANG, bloodLocationWorld } from '../../../helpers/blood-location-world';

const TERMINE = SERVER_EVENTS.BLOOD_SHARE_ENDED;

describe('#14685 — `notifyBloodShareEnded`', () => {
  it('émet une seule fois dans la room du lecteur, la charge réduite à `userId`', async () => {
    const w = bloodLocationWorld();

    await notifyBloodShareEnded(w.deps, { emitterId: MOI, readerId: SANG });

    expect(w.emissions).toEqual([{ room: `user:${SANG}`, event: TERMINE, data: { userId: MOI } }]);
    expect(Object.keys(w.vers(SANG, TERMINE)[0]?.data ?? {})).toEqual(['userId']);
  });

  it('rien quand le lecteur est hors du drapeau du Sang', async () => {
    const w = bloodLocationWorld({ horsDrapeau: [SANG] });

    await notifyBloodShareEnded(w.deps, { emitterId: MOI, readerId: SANG });

    expect(w.emissions).toEqual([]);
  });

  it('sans socket, le geste résout sans lever', async () => {
    const w = bloodLocationWorld();

    await expect(Promise.resolve(notifyBloodShareEnded({ ...w.deps, io: undefined }, { emitterId: MOI, readerId: SANG }))).resolves.toBeUndefined();
  });

  it('une émission qui lève ne remonte pas : le geste ne casse rien', async () => {
    const w = bloodLocationWorld();
    const ioQuiLeve = { to: () => ({ emit: () => { throw new Error('socket fermée'); } }) } as unknown as typeof w.deps.io;

    await expect(Promise.resolve(notifyBloodShareEnded({ ...w.deps, io: ioQuiLeve }, { emitterId: MOI, readerId: SANG }))).resolves.toBeUndefined();
  });
});
