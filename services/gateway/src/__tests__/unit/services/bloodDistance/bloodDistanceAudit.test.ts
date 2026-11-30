/**
 * LA DISTANCE D'UN SANG (#18752) — témoins de l'audit adversarial du lot serveur.
 *
 * 1. La distance DÉRIVE de la position : la suivre en continu doit laisser au journal de l'autre la même
 *    trace que consulter sa carte en continu, une ligne par fenêtre — pas une seule à l'ouverture.
 * 2. Le rattrapage ne lit aucun point d'un Sang dont la position est fermée au lecteur : sa durée ne doit
 *    pas dire si cet autre a rangé une position dans l'heure, et un lecteur ne doit pas faire travailler
 *    la base pour chaque Sang à chaque appel.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { BLOOD_MAP_CONSULTATION_WINDOW_MINUTES } from '@meeshy/shared/types/blood-location';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import {
  bloodDistanceSnapshotFor,
  refreshBloodDistanceBetween,
  refreshBloodDistancesAround,
  type BloodDistanceDeps,
} from '../../../../services/bloodDistance/bloodDistanceRelay';
import { A_300_M, A_5_KM, AUTRE_SANG, MINUTE, MOI, PARIS, SANG, bloodWorldAvecConsentements } from '../../../helpers/blood-location-world';
import { batteryCacheInMemory } from '../battery/batteryWorld';

const UPDATED = SERVER_EVENTS.BLOOD_DISTANCE_UPDATED;

function deuxSangsFrais() {
  const w = bloodWorldAvecConsentements();
  const cache = batteryCacheInMemory();
  const deps: BloodDistanceDeps = { location: w.deps, cache, io: w.deps.io };
  w.poser(MOI, PARIS);
  w.poser(SANG, A_300_M);
  return { w, cache, deps };
}

const lignesDe = (w: ReturnType<typeof bloodWorldAvecConsentements>, observer: string, observed: string) =>
  w.consultations.rows.filter((row) => row.observerId === observer && row.observedId === observed);

describe('le journal des consultations suit la distance servie dans le temps', () => {
  it('une distance suivie au-delà d\'une fenêtre de la carte y laisse une ligne de plus', async () => {
    const { w, deps } = deuxSangsFrais();
    await refreshBloodDistancesAround(deps, MOI);
    expect(lignesDe(w, MOI, SANG)).toHaveLength(1);

    w.avancer((BLOOD_MAP_CONSULTATION_WINDOW_MINUTES + 5) * MINUTE);
    w.poser(MOI, PARIS);
    w.poser(SANG, A_5_KM);
    await refreshBloodDistanceBetween(deps, { userA: MOI, userB: SANG });

    expect(w.vers(MOI, UPDATED)).toHaveLength(2);
    expect(lignesDe(w, MOI, SANG)).toHaveLength(2);
    expect(lignesDe(w, SANG, MOI)).toHaveLength(2);
  });

  it('dans la même fenêtre, une distance qui change ne gonfle pas le journal', async () => {
    const { w, deps } = deuxSangsFrais();
    await refreshBloodDistancesAround(deps, MOI);
    w.avancer(MINUTE);
    w.poser(SANG, A_5_KM);

    await refreshBloodDistanceBetween(deps, { userA: MOI, userB: SANG });

    expect(w.vers(MOI, UPDATED)).toHaveLength(2);
    expect(lignesDe(w, MOI, SANG)).toHaveLength(1);
  });
});

describe('le rattrapage ne lit rien de qui ne m\'ouvre pas sa position', () => {
  it('aucun point d\'un Sang qui m\'a retiré sa position n\'est lu', async () => {
    const { w, deps } = deuxSangsFrais();
    w.consentir(SANG, MOI, { locationShared: false, locationHistoryShared: false });
    const lus: unknown[] = [];
    const findFirst = w.points.findFirst;
    w.points.findFirst = (args: Parameters<typeof findFirst>[0]) => {
      lus.push(args?.where?.ownerId);
      return findFirst(args);
    };

    expect(await bloodDistanceSnapshotFor(deps, MOI)).toEqual({ items: [] });

    expect(lus).not.toContain(SANG);
  });

  it('un Sang ouvert reste servi, et un état rangé d\'un Sang désormais fermé s\'efface', async () => {
    const { w, deps } = deuxSangsFrais();
    w.poser(AUTRE_SANG, A_5_KM);
    await refreshBloodDistancesAround(deps, MOI);
    w.consentir(SANG, MOI, { locationShared: false, locationHistoryShared: false });

    const snapshot = await bloodDistanceSnapshotFor(deps, MOI);

    expect(snapshot.items.map((item) => item.userId)).toEqual([AUTRE_SANG]);
    expect(w.vers(MOI, SERVER_EVENTS.BLOOD_DISTANCE_CLEARED).map((e) => e.data)).toEqual([{ userId: SANG }]);
  });
});
