/**
 * LA DISTANCE D'UN SANG (#18752, PRX-01) — « à 3,2 km », calculée par la passerelle depuis les deux
 * dernières positions du Sang déjà rangées. Elle n'apprend RIEN de plus que la position déjà servie :
 * servie à un lecteur seulement si la position de l'autre lui est ouverte (la porte de la carte) ET que
 * la sienne est ouverte à l'autre ; arrondie ; jamais une coordonnée ; aucun push, aucune notification.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { BLOOD_DISTANCE_CONFIG } from '@meeshy/shared/types/blood-distance';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import {
  bloodDistanceSnapshotFor,
  reconcileBloodDistancesOfAccount,
  refreshBloodDistanceBetween,
  refreshBloodDistancesAfterMove,
  refreshBloodDistancesAround,
  type BloodDistanceDeps,
} from '../../../../services/bloodDistance/bloodDistanceRelay';
import { updateBloodLocationSettings } from '../../../../services/bloodLocation/bloodLocationService';
import { ADULT_BIRTH } from '../../../helpers/messaging-circle-world';
import {
  A_300_M,
  A_5_KM,
  AMI,
  AUTRE_MODERATEUR,
  AUTRE_SANG,
  BLOQUE,
  MINUTE,
  MODERATEUR,
  MOI,
  PARIS,
  PROCHE,
  SANG,
  T0,
  TOUT_PARTAGE,
  bloodLocationWorld,
  bloodWorldAvecConsentements,
  type BloodLocationWorld,
} from '../../../helpers/blood-location-world';
import { batteryCacheInMemory } from '../battery/batteryWorld';
import { prepareAccountExit } from '../../../../services/relations/accountExitLive';
import { revokeTeamSharesOf } from '../../../../services/relations/teamShareGrant';
import { accountExitDepsAround } from '../relations/accountExitWorld';

const UPDATED = SERVER_EVENTS.BLOOD_DISTANCE_UPDATED;
const CLEARED = SERVER_EVENTS.BLOOD_DISTANCE_CLEARED;
const ADMIN = '6400000000000000000000f9';
const INCONNU = '6400000000000000000000f8';

function monde(world: BloodLocationWorld = bloodWorldAvecConsentements()) {
  const cache = batteryCacheInMemory();
  const deps: BloodDistanceDeps = { location: world.deps, cache, io: world.deps.io };
  return { w: world, cache, deps };
}

/** Deux points frais, MOI à Paris et SANG à 300 m. */
function aTroisCentsMetres(world?: BloodLocationWorld) {
  const m = monde(world);
  m.w.poser(MOI, PARIS);
  m.w.poser(SANG, A_300_M);
  return m;
}

const recu = (w: BloodLocationWorld, userId: string, event: string) => w.vers(userId, event).map((e) => e.data);

describe('la distance servie aux deux Sangs, arrondie, sans coordonnée', () => {
  it('chacun reçoit SA distance à l\'autre, arrondie à 100 m, datée et bornée par la fraîcheur', async () => {
    const { w, deps } = aTroisCentsMetres();

    await refreshBloodDistancesAround(deps, MOI);

    const state = { distance: { meters: 300, bucket: 'meters' }, measuredAt: new Date(T0).toISOString(), expiresAt: new Date(T0 + BLOOD_DISTANCE_CONFIG.freshMinutes * MINUTE).toISOString() };
    expect(recu(w, MOI, UPDATED)).toEqual([{ userId: SANG, state: { userId: SANG, ...state } }]);
    expect(recu(w, SANG, UPDATED)).toEqual([{ userId: MOI, state: { userId: MOI, ...state } }]);
  });

  it('la charge ne porte aucune coordonnée, aucune précision, aucun horodatage de point', async () => {
    const { w, deps } = aTroisCentsMetres();

    await refreshBloodDistancesAround(deps, MOI);

    const [charge] = recu(w, MOI, UPDATED);
    expect(Object.keys(charge).sort()).toEqual(['state', 'userId']);
    expect(Object.keys(charge.state as object).sort()).toEqual(['distance', 'expiresAt', 'measuredAt', 'userId']);
    expect(JSON.stringify(w.emissions)).not.toMatch(/latitude|longitude|accuracy/);
  });

  it('ni push ni notification : aucune ligne Notification, seuls les deux événements de distance partent', async () => {
    const { w, deps } = aTroisCentsMetres();

    await refreshBloodDistancesAround(deps, MOI);

    expect(w.notifications.rows()).toEqual([]);
    expect(new Set(w.emissions.map((e) => e.event))).toEqual(new Set([UPDATED]));
  });

  it('un déplacement qui garde la valeur arrondie ne ré-émet rien ; une valeur nouvelle repart', async () => {
    const { w, deps } = aTroisCentsMetres();
    await refreshBloodDistancesAround(deps, MOI);
    w.avancer(MINUTE);
    w.poser(SANG, { ...A_300_M, latitude: A_300_M.latitude + 0.0001 });

    await refreshBloodDistanceBetween(deps, { userA: MOI, userB: SANG });
    expect(recu(w, MOI, UPDATED)).toHaveLength(1);

    w.avancer(MINUTE);
    w.poser(SANG, A_5_KM);
    await refreshBloodDistanceBetween(deps, { userA: MOI, userB: SANG });
    expect(recu(w, MOI, UPDATED).map((d) => (d.state as { distance: unknown }).distance)).toEqual([
      { meters: 300, bucket: 'meters' },
      { meters: 4_800, bucket: 'km' },
    ]);
  });

  it('une valeur inchangée repart quand son expiration recule d\'au moins le délai de rafraîchissement', async () => {
    const { w, deps } = aTroisCentsMetres();
    await refreshBloodDistancesAround(deps, MOI);
    w.avancer(BLOOD_DISTANCE_CONFIG.refreshMinutes * MINUTE);
    w.poser(MOI, PARIS);
    w.poser(SANG, A_300_M);

    await refreshBloodDistanceBetween(deps, { userA: MOI, userB: SANG });

    expect(recu(w, MOI, UPDATED)).toHaveLength(2);
  });

  it('une position trop ancienne ne sert aucune distance', async () => {
    const { w, deps } = monde();
    w.poser(SANG, A_300_M, T0 - BLOOD_DISTANCE_CONFIG.freshMinutes * MINUTE - 1);
    w.poser(MOI, PARIS);

    await refreshBloodDistancesAround(deps, MOI);

    expect(w.emissions).toEqual([]);
    expect(await bloodDistanceSnapshotFor(deps, MOI)).toEqual({ items: [] });
  });

  it('sans MA position fraîche, je ne reçois pas la distance — et l\'autre non plus', async () => {
    const { w, deps } = monde();
    w.poser(SANG, A_300_M);

    await refreshBloodDistancesAround(deps, MOI);

    expect(w.emissions).toEqual([]);
  });

  it('une position trop imprécise (plus de 1 km cumulé) ne sert aucune distance', async () => {
    const { w, deps } = monde();
    w.poser(MOI, { ...PARIS, accuracy: 900 });
    w.poser(SANG, { ...A_5_KM, accuracy: 200 });

    await refreshBloodDistancesAround(deps, MOI);

    expect(w.emissions).toEqual([]);
  });

  it('un point arrivé à une vitesse impossible ne sert aucune distance', async () => {
    const { w, deps } = monde();
    w.poser(MOI, PARIS);
    w.poser(SANG, { ...A_300_M, implausible: true });

    await refreshBloodDistancesAround(deps, MOI);

    expect(w.emissions).toEqual([]);
  });
});

describe('la porte : la position déjà ouverte, dans les deux sens', () => {
  it('un Proche, un Ami et un bloqué ne reçoivent rien, même avec un consentement écrit', async () => {
    const w = bloodLocationWorld({ consents: [PROCHE, AMI, BLOQUE].flatMap((id) => [[MOI, id, TOUT_PARTAGE] as const, [id, MOI, TOUT_PARTAGE] as const]) });
    const { deps } = monde(w);
    [MOI, PROCHE, AMI, BLOQUE].forEach((id) => w.poser(id, id === MOI ? PARIS : A_300_M));

    await Promise.all([PROCHE, AMI, BLOQUE].map((id) => refreshBloodDistanceBetween(deps, { userA: MOI, userB: id })));

    expect(w.emissions).toEqual([]);
    expect((await bloodDistanceSnapshotFor(deps, MOI)).items).toEqual([]);
  });

  it('l\'autre me retire sa position : je perds la distance, et lui la sienne à moi', async () => {
    const { w, deps } = aTroisCentsMetres();
    await refreshBloodDistancesAround(deps, MOI);
    w.consentir(SANG, MOI, { locationHistoryShared: false });

    await refreshBloodDistanceBetween(deps, { userA: MOI, userB: SANG });

    expect(recu(w, MOI, CLEARED)).toEqual([{ userId: SANG }]);
    expect(recu(w, SANG, CLEARED)).toEqual([{ userId: MOI }]);
  });

  it('je coupe la réception de sa position : je perds la distance, lui la garde et rien ne lui dit la coupure', async () => {
    const { w, deps } = aTroisCentsMetres();
    await refreshBloodDistancesAround(deps, MOI);
    w.consentir(MOI, SANG, { ...TOUT_PARTAGE, bloodLocationMutedAt: new Date(T0 - MINUTE) });

    await refreshBloodDistanceBetween(deps, { userA: MOI, userB: SANG });

    expect(recu(w, MOI, CLEARED)).toEqual([{ userId: SANG }]);
    expect(w.vers(SANG).map((e) => e.event)).toEqual([UPDATED]);
  });

  it('le fantôme global de l\'un efface la distance chez les deux', async () => {
    const { w, deps } = aTroisCentsMetres();
    await refreshBloodDistancesAround(deps, MOI);
    await updateBloodLocationSettings(w.deps, SANG, { ghost: true });

    await refreshBloodDistancesAround(deps, SANG);

    expect(recu(w, MOI, CLEARED)).toEqual([{ userId: SANG }]);
    expect(recu(w, SANG, CLEARED)).toEqual([{ userId: MOI }]);
  });

  it('le fantôme ciblé posé par MOI envers un Sang efface la paire, l\'autre Sang garde la sienne', async () => {
    const { w, deps } = aTroisCentsMetres();
    w.poser(AUTRE_SANG, A_5_KM);
    await refreshBloodDistancesAround(deps, MOI);
    await updateBloodLocationSettings(w.deps, MOI, { ghost: true, userId: SANG });

    await refreshBloodDistancesAround(deps, MOI);

    expect(recu(w, SANG, CLEARED)).toEqual([{ userId: MOI }]);
    expect(recu(w, MOI, CLEARED)).toEqual([{ userId: SANG }]);
    expect(recu(w, AUTRE_SANG, CLEARED)).toEqual([]);
  });

  it('hors drapeau de la position du Sang, la distance n\'existe pas', async () => {
    const { w, deps } = aTroisCentsMetres(bloodWorldAvecConsentements({ horsDrapeau: [SANG] }));

    await refreshBloodDistancesAround(deps, MOI);

    expect(w.emissions).toEqual([]);
  });

  it('entre deux comptes de l\'équipe, sans lien, la distance s\'ouvre quand chacun consent sa position', async () => {
    const w = bloodLocationWorld({
      links: [],
      users: [
        { id: MODERATEUR, birthDate: ADULT_BIRTH, role: 'MODERATOR' },
        { id: AUTRE_MODERATEUR, birthDate: ADULT_BIRTH, role: 'ADMIN' },
      ],
      consents: [
        [AUTRE_MODERATEUR, MODERATEUR, { locationHistoryShared: true }],
        [MODERATEUR, AUTRE_MODERATEUR, { locationHistoryShared: true }],
      ],
    });
    const { deps } = monde(w);
    w.poser(MODERATEUR, PARIS);
    w.poser(AUTRE_MODERATEUR, A_5_KM);

    await refreshBloodDistancesAround(deps, MODERATEUR);

    expect(recu(w, MODERATEUR, UPDATED).map((d) => d.userId)).toEqual([AUTRE_MODERATEUR]);
    expect(recu(w, AUTRE_MODERATEUR, UPDATED).map((d) => d.userId)).toEqual([MODERATEUR]);
  });

  it('un ADMIN face à un utilisateur sans lien ne reçoit rien, même s\'il force la paire', async () => {
    const w = bloodLocationWorld({
      links: [],
      users: [
        { id: ADMIN, birthDate: ADULT_BIRTH, role: 'ADMIN' },
        { id: INCONNU, birthDate: ADULT_BIRTH, role: 'USER' },
      ],
      consents: [[INCONNU, ADMIN, { locationHistoryShared: true }], [ADMIN, INCONNU, { locationHistoryShared: true }]],
    });
    const { deps } = monde(w);
    w.poser(ADMIN, PARIS);
    w.poser(INCONNU, A_300_M);

    await refreshBloodDistancesAround(deps, ADMIN);
    await refreshBloodDistanceBetween(deps, { userA: ADMIN, userB: INCONNU });

    expect(w.emissions).toEqual([]);
    expect((await bloodDistanceSnapshotFor(deps, ADMIN)).items).toEqual([]);
  });
});

describe('le rattrapage', () => {
  it('rend la distance servie, sans l\'émettre au lecteur, et le range au registre : une coupure la lui efface', async () => {
    const { w, deps } = aTroisCentsMetres();

    const { items } = await bloodDistanceSnapshotFor(deps, MOI);

    expect(items.map((item) => [item.userId, item.distance])).toEqual([[SANG, { meters: 300, bucket: 'meters' }]]);
    expect(recu(w, MOI, UPDATED)).toEqual([]);
    w.consentir(SANG, MOI, { locationHistoryShared: false });
    await refreshBloodDistanceBetween(deps, { userA: MOI, userB: SANG });
    expect(recu(w, MOI, CLEARED)).toEqual([{ userId: SANG }]);
  });

  it('aucun lecteur n\'est rangé sans état servi : rien au cache, et une coupure ne lui envoie rien', async () => {
    const { w, cache, deps } = monde();
    w.poser(MOI, PARIS);

    expect(await bloodDistanceSnapshotFor(deps, MOI)).toEqual({ items: [] });
    expect([...cache.entries.keys()].filter((key) => key.startsWith('blood-distance:pair'))).toEqual([]);
    w.consentir(SANG, MOI, { locationHistoryShared: false });
    await refreshBloodDistanceBetween(deps, { userA: MOI, userB: SANG });
    expect(w.emissions).toEqual([]);
  });

  it('un verrou de paire resté pris tait la paire au lieu de lever', async () => {
    const { cache, deps } = aTroisCentsMetres();
    const [low, high] = [MOI, SANG].map((id) => id.toLowerCase()).sort();
    await cache.setnx(`blood-distance:lock:${low}:${high}`, 'autre', 30);

    expect(await bloodDistanceSnapshotFor(deps, MOI)).toEqual({ items: [] });
  }, 15_000);

  it('servir la distance note la consultation de la position, une ligne par fenêtre', async () => {
    const { w, deps } = aTroisCentsMetres();

    await refreshBloodDistancesAround(deps, MOI);
    await bloodDistanceSnapshotFor(deps, MOI);

    expect(w.consultations.rows.map((row) => [row.observerId, row.observedId]).sort()).toEqual([[MOI, SANG], [SANG, MOI]].sort());
  });

  it('le rangé est scellé : ni identifiant, ni distance en clair dans le cache', async () => {
    const prev = process.env.SECRETS_AT_REST_KEY;
    process.env.SECRETS_AT_REST_KEY = 'a2tra2tra2tra2tra2tra2tra2tra2tra2tra2tra2s=';
    try {
      const { cache, deps } = aTroisCentsMetres();

      await refreshBloodDistancesAround(deps, MOI);

      const stored = [...cache.entries.entries()].filter(([key]) => key.startsWith('blood-distance:pair'));
      expect(stored).toHaveLength(1);
      expect(stored[0][1].value).not.toContain(SANG);
      expect(stored[0][1].value).not.toContain('meters');
      expect((await bloodDistanceSnapshotFor(deps, MOI)).items.map((item) => item.userId)).toEqual([SANG]);
    } finally {
      if (prev === undefined) delete process.env.SECRETS_AT_REST_KEY;
      else process.env.SECRETS_AT_REST_KEY = prev;
    }
  });
});

describe('le coût — borné', () => {
  it('un compte ne recalcule ses paires qu\'une fois par fenêtre, quel que soit son rythme de points', async () => {
    const { w, deps } = aTroisCentsMetres();
    await refreshBloodDistancesAfterMove(deps, MOI);
    w.avancer(1000);
    w.poser(SANG, A_5_KM);

    await refreshBloodDistancesAfterMove(deps, MOI);
    expect(recu(w, MOI, UPDATED)).toHaveLength(1);

    w.avancer(BLOOD_DISTANCE_CONFIG.recomputeSeconds * 1000);
    await refreshBloodDistancesAfterMove(deps, MOI);
    expect(recu(w, MOI, UPDATED)).toHaveLength(2);
  });
});

describe('la sortie de compte', () => {
  it('un compte devenu inutilisable voit sa distance s\'effacer chez ses Sangs, sans rien pour qui ne la voyait pas', async () => {
    const { w, deps } = aTroisCentsMetres();
    await refreshBloodDistancesAround(deps, MOI);
    const sang = w.prisma.user.rows.find((row) => row.id === SANG);
    if (sang) Object.assign(sang, { deactivatedAt: new Date(T0) });

    await reconcileBloodDistancesOfAccount(deps, SANG);

    expect(recu(w, MOI, CLEARED)).toEqual([{ userId: SANG }]);
    expect(recu(w, AUTRE_SANG, CLEARED)).toEqual([]);
  });

  it('la sortie écrite par accountExitLive emporte la distance, chez les Sangs qui la voyaient', async () => {
    const { w, deps } = aTroisCentsMetres();
    await refreshBloodDistancesAround(deps, MOI);
    const base = { prisma: w.deps.prisma as never, io: w.deps.io, now: w.deps.now };

    const finir = await prepareAccountExit({ ...accountExitDepsAround(base, {}), bloodDistance: deps }, SANG);
    const sang = w.prisma.user.rows.find((row) => row.id === SANG);
    if (sang) Object.assign(sang, { deletedAt: new Date(T0) });
    await finir({ forget: true });

    expect(recu(w, MOI, CLEARED)).toEqual([{ userId: SANG }]);
  });

  it('la fin de l\'accord d\'équipe (rôle retiré) efface la distance entre deux collègues sans lien', async () => {
    const w = bloodLocationWorld({
      links: [],
      users: [
        { id: MODERATEUR, birthDate: ADULT_BIRTH, role: 'MODERATOR' },
        { id: AUTRE_MODERATEUR, birthDate: ADULT_BIRTH, role: 'ADMIN' },
      ],
      consents: [
        [AUTRE_MODERATEUR, MODERATEUR, { locationHistoryShared: true }],
        [MODERATEUR, AUTRE_MODERATEUR, { locationHistoryShared: true }],
      ],
    });
    const { deps } = monde(w);
    w.poser(MODERATEUR, PARIS);
    w.poser(AUTRE_MODERATEUR, A_5_KM);
    await refreshBloodDistancesAround(deps, MODERATEUR);
    const moderateur = w.prisma.user.rows.find((row) => row.id === MODERATEUR);
    if (moderateur) Object.assign(moderateur, { role: 'USER' });

    await revokeTeamSharesOf(w.prisma as never, { userId: MODERATEUR, now: new Date(T0), bloodDistance: deps });

    expect(recu(w, AUTRE_MODERATEUR, CLEARED)).toEqual([{ userId: MODERATEUR }]);
    expect(recu(w, MODERATEUR, CLEARED)).toEqual([{ userId: AUTRE_MODERATEUR }]);
  });
});
