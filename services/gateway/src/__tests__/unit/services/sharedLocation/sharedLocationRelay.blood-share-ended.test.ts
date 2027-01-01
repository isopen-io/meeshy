/**
 * #14685 — l'expiration d'un partage à durée émet le MÊME événement neutre que
 * les autres fins du Sang : `blood:share-ended` { userId }, sans raison, à côté
 * de `location:share-ended` inchangé. Passée SON échéance, un lecteur ne reçoit
 * plus rien ; le rafraîchissement qui le constate lui dit que le partage est
 * terminé, sans dire que c'est l'échéance.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { refreshSharedLocationBetween, startSharedLocation } from '../../../../services/sharedLocation/sharedLocationRelay';
import { AMI, EMETTEUR, HEURE, monde, PARIS, PROCHE } from '../../../helpers/shared-location-relay-world';

const TERMINE = 'blood:share-ended';

const demarrerAvecEcheances = (m: ReturnType<typeof monde>) =>
  startSharedLocation(m.deps, EMETTEUR, {
    recipients: [
      { userId: AMI, precision: 'exact', expiresInSeconds: 3600 },
      { userId: PROCHE, precision: 'exact' },
    ],
    durationMinutes: 480,
    position: PARIS,
  });

describe('#14685 — l’expiration d’un partage à durée dit la fin, sans raison', () => {
  it('passée son échéance, le lecteur reçoit `location:share-ended` inchangé ET `blood:share-ended` { userId } seul', async () => {
    const m = monde();
    await demarrerAvecEcheances(m);
    m.avancer(HEURE + 1);
    m.emissions.length = 0;

    await refreshSharedLocationBetween(m.deps, { userA: EMETTEUR, userB: AMI });

    expect(m.vers(AMI).map((e) => [e.event, e.data])).toEqual(
      expect.arrayContaining([
        [SERVER_EVENTS.SHARED_LOCATION_ENDED, { userId: EMETTEUR }],
        [TERMINE, { userId: EMETTEUR }],
      ]),
    );
    expect(m.vers(AMI)).toHaveLength(2);
    expect(Object.keys(m.vers(AMI, TERMINE)[0]?.data ?? {})).toEqual(['userId']);
  });

  it('avant son échéance, le rafraîchissement ne dit pas la fin', async () => {
    const m = monde();
    await demarrerAvecEcheances(m);
    m.emissions.length = 0;

    await refreshSharedLocationBetween(m.deps, { userA: EMETTEUR, userB: AMI });

    expect(m.vers(AMI).filter((e) => e.event === TERMINE)).toEqual([]);
  });

  it('un lecteur dont l’échéance court encore ne reçoit rien de la fin d’un autre', async () => {
    const m = monde();
    await demarrerAvecEcheances(m);
    m.avancer(HEURE + 1);
    m.emissions.length = 0;

    await refreshSharedLocationBetween(m.deps, { userA: EMETTEUR, userB: AMI });
    await refreshSharedLocationBetween(m.deps, { userA: EMETTEUR, userB: PROCHE });

    expect(m.vers(PROCHE).filter((e) => e.event === TERMINE || e.event === SERVER_EVENTS.SHARED_LOCATION_ENDED)).toEqual([]);
  });
});
