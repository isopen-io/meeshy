/**
 * LA DERNIÈRE POSITION D'UN PARTAGE TERMINÉ (#24976, décision porteur du 2026-12-19 sur #24954).
 * L'appareil du lecteur garde le dernier point d'un partage que l'émetteur a ARRÊTÉ ; il ne garde
 * rien d'une fin qu'un fantôme, un retrait ou une baisse de cercle a provoquée. La passerelle ne
 * garde rien elle-même : elle DIT seulement la raison, champ ADDITIF (`reason: 'stopped'`) qu'un
 * ancien client ignore, et dont l'absence vaut « ne garde rien ».
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import {
  captureSharedLocationAccess,
  reflectSharedLocationGhost,
  refreshSharedLocationBetween,
  stopSharedLocation,
} from '../../../../services/sharedLocation/sharedLocationRelay';
import { AMI, demarrer, EMETTEUR, monde, PROCHE, SANG, T0 } from '../../../helpers/shared-location-relay-world';

const fins = (m: ReturnType<typeof monde>, userId: string) =>
  m.vers(userId).filter((e) => e.event === SERVER_EVENTS.SHARED_LOCATION_ENDED).map((e) => e.data);

describe('la fin dit si le lecteur garde le dernier point (#24976)', () => {
  it('un arrêt par l\'émetteur : chaque lecteur servi reçoit la fin avec `reason: stopped`', async () => {
    const m = monde();
    await demarrer(m);
    m.emissions.length = 0;

    await stopSharedLocation(m.deps, EMETTEUR);

    expect(fins(m, AMI)).toEqual([{ userId: EMETTEUR, reason: 'stopped' }]);
    expect(fins(m, PROCHE)).toEqual([{ userId: EMETTEUR, reason: 'stopped' }]);
    expect(fins(m, SANG)).toEqual([{ userId: EMETTEUR, reason: 'stopped' }]);
  });

  it('un retrait du lecteur : la fin sans raison, donc rien de gardé', async () => {
    const m = monde();
    await demarrer(m);
    m.emissions.length = 0;

    await demarrer(m, [{ userId: AMI, precision: 'exact' }]);

    expect(fins(m, PROCHE)).toEqual([{ userId: EMETTEUR }]);
  });

  it('l\'entrée en fantôme : la fin sans raison', async () => {
    const m = monde();
    await demarrer(m);
    m.emissions.length = 0;

    await m.ecrireCompte(EMETTEUR, { locationGhostAt: new Date(T0) });
    await reflectSharedLocationGhost(m.deps, EMETTEUR, 'entered');

    expect(fins(m, AMI)).toEqual([{ userId: EMETTEUR }]);
  });

  it('une baisse sous Ami : la fin sans raison', async () => {
    const m = monde();
    await demarrer(m);
    m.emissions.length = 0;

    const avant = await captureSharedLocationAccess(m.deps, { userA: EMETTEUR, userB: AMI });
    await m.lier(EMETTEUR, AMI, 'ACQUAINTANCE');
    await refreshSharedLocationBetween(m.deps, { userA: EMETTEUR, userB: AMI, before: avant });

    expect(fins(m, AMI)).toEqual([{ userId: EMETTEUR }]);
  });
});
