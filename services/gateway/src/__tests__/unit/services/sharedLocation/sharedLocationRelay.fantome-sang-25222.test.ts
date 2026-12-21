/**
 * LE PARTAGE TEMPORAIRE SOUS LE FANTÔME GLOBAL ÉPARGNE LE SANG QUI TIENT LE VERROU (#25222, décision
 * porteur du 2026-12-20). Le fantôme coupe le partage pour tous ses destinataires, sauf pour le Sang
 * pour qui l'émetteur a donné l'accord au palier à la version courante : à l'entrée il ne reçoit pas la
 * fin, ses positions suivantes partent, son rattrapage le sert. Un Sang sans accord, un Ami, et tout
 * destinataire quand le juge ne conclut pas, reçoivent la fin comme avant.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { BLOOD_BUNDLE_VERSION } from '@meeshy/shared/utils/blood-bundle';
import { reflectSharedLocationGhost, sharedLocationEndedFor, sharedLocationSnapshotFor, updateSharedLocation } from '../../../../services/sharedLocation/sharedLocationRelay';
import { AMI, demarrer, EMETTEUR, monde, PLUS_LOIN, SANG, T0 } from '../../../helpers/shared-location-relay-world';

const SANG_SANS_ACCORD = '6300000000000000000000b2';
const ACCORD = { ownerId: EMETTEUR, otherId: SANG, bloodBundleAcceptedAt: new Date(T0 - 86_400_000), bloodBundleVersion: BLOOD_BUNDLE_VERSION };
const DESTINATAIRES = [{ userId: AMI, precision: 'exact' }, { userId: SANG, precision: 'exact' }, { userId: SANG_SANS_ACCORD, precision: 'exact' }];

const mondeSang = () => monde({ links: [[EMETTEUR, SANG_SANS_ACCORD, 'BLOOD']], users: [{ id: SANG_SANS_ACCORD }], settings: [ACCORD] });
type Monde = ReturnType<typeof mondeSang>;
const enFantome = (m: Monde) => m.ecrireCompte(EMETTEUR, { locationGhostAt: new Date(T0) });
const evenements = (m: Monde, userId: string) => m.vers(userId).map((e) => e.event);

/** Le juge ne conclut pas : la lecture des accords au palier lève, les autres réglages répondent. */
function jugeEnPanne(m: Monde): void {
  const findMany = m.settings.findMany;
  Object.assign(m.settings, {
    findMany: (args: { where?: Record<string, unknown> } = {}) =>
      args.where && 'bloodBundleAcceptedAt' in args.where ? Promise.reject(new Error('base injoignable')) : findMany(args as never),
  });
}

describe('le fantôme global n’atteint pas le partage du Sang qui tient le verrou (#25222)', () => {
  it('à l’entrée, le Sang qui tient le verrou ne reçoit pas la fin ; l’Ami et le Sang sans accord la reçoivent', async () => {
    const m = mondeSang();
    await demarrer(m, DESTINATAIRES);
    m.emissions.length = 0;

    await enFantome(m);
    await reflectSharedLocationGhost(m.deps, EMETTEUR, 'entered');

    expect(evenements(m, SANG)).toEqual([]);
    expect(evenements(m, AMI)).toEqual([SERVER_EVENTS.SHARED_LOCATION_ENDED]);
    expect(evenements(m, SANG_SANS_ACCORD)).toEqual([SERVER_EVENTS.SHARED_LOCATION_ENDED]);
  });

  it('en fantôme, la position suivante part vers le seul Sang qui tient le verrou', async () => {
    const m = mondeSang();
    await demarrer(m, DESTINATAIRES);
    await enFantome(m);
    await reflectSharedLocationGhost(m.deps, EMETTEUR, 'entered');
    m.emissions.length = 0;

    m.avancer(60_000);
    await updateSharedLocation(m.deps, EMETTEUR, PLUS_LOIN);

    expect(evenements(m, SANG)).toEqual([SERVER_EVENTS.SHARED_LOCATION_CHANGED]);
    expect(m.emissions.filter((e) => e.event === SERVER_EVENTS.SHARED_LOCATION_CHANGED)).toHaveLength(1);
  });

  it('le rattrapage en fantôme sert le Sang qui tient le verrou, et lui seul', async () => {
    const m = mondeSang();
    await demarrer(m, DESTINATAIRES);
    await enFantome(m);
    await reflectSharedLocationGhost(m.deps, EMETTEUR, 'entered');

    expect((await sharedLocationSnapshotFor(m.deps, SANG, {})).items.map((item) => item.userId)).toEqual([EMETTEUR]);
    expect((await sharedLocationSnapshotFor(m.deps, AMI, {})).items).toEqual([]);
    expect((await sharedLocationSnapshotFor(m.deps, SANG_SANS_ACCORD, {})).items).toEqual([]);
  });

  it('l’entrée range la fin parmi les partages terminés de l’Ami, pas de celui que le partage sert encore', async () => {
    const m = mondeSang();
    await demarrer(m, DESTINATAIRES);
    m.avancer(60_000);
    await enFantome(m);
    await reflectSharedLocationGhost(m.deps, EMETTEUR, 'entered');

    expect(await sharedLocationEndedFor(m.deps, AMI)).toHaveLength(1);
    expect(await sharedLocationEndedFor(m.deps, SANG)).toEqual([]);
  });

  it('un compte déjà en fantôme qui démarre un partage sert le Sang qui tient le verrou, et personne d’autre', async () => {
    const m = mondeSang();
    await enFantome(m);

    await demarrer(m, DESTINATAIRES);

    expect(evenements(m, SANG)).toEqual([SERVER_EVENTS.SHARED_LOCATION_CHANGED]);
    expect(evenements(m, AMI)).toEqual([]);
    expect(evenements(m, SANG_SANS_ACCORD)).toEqual([]);
  });

  it('un juge qui ne conclut pas : le fantôme coupe, le Sang qui tient le verrou reçoit la fin', async () => {
    const m = mondeSang();
    await demarrer(m, DESTINATAIRES);
    m.emissions.length = 0;
    jugeEnPanne(m);

    await enFantome(m);
    await reflectSharedLocationGhost(m.deps, EMETTEUR, 'entered');

    expect(evenements(m, SANG)).toEqual([SERVER_EVENTS.SHARED_LOCATION_ENDED]);
    expect((await sharedLocationSnapshotFor(m.deps, SANG, {})).items).toEqual([]);
  });
});
