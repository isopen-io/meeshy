/**
 * @jest-environment node
 *
 * La Gloire d'un succès ne se perd plus sur une panne d'un instant : le succès était gravé d'abord,
 * et tout passage suivant sautait un succès déjà gravé sans jamais lui verser sa Gloire.
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { ACHIEVEMENT_FAMILIES, familyId } from '@meeshy/shared/types/achievement-families';
import { achievementKey, tiersOf } from '@meeshy/shared/types/achievement-catalog';

import { graveEtAnnonce } from '../../../../services/achievements/AchievementAnnounce';
import { fakeGameDb, seedUser, USER } from '../../../../services/game/__tests__/fakeGameDb';

const FAMILY = ACHIEVEMENT_FAMILIES.find((family) => familyId(family) === 'message.send.count')!;
const [FIRST, SECOND] = tiersOf(FAMILY);
const KEYS = [FIRST, SECOND].map((tier) => achievementKey(FAMILY, tier));

const pass = (db: ReturnType<typeof fakeGameDb>) =>
  graveEtAnnonce({ prisma: db.prisma, userId: USER, family: FAMILY, valeur: SECOND, origin: 'balayage' });

const milestones = (db: ReturnType<typeof fakeGameDb>) => db.engagementMilestone.rows.map((row) => row.milestoneKey);
const paid = (db: ReturnType<typeof fakeGameDb>) => db.gloryLedger.rows.filter((row) => row.reason === 'achievement').map((row) => row.requestId);

describe('la Gloire d’un succès se rejoue', () => {
  afterEach(() => jest.restoreAllMocks());

  it('une panne au moment du crédit : le passage suivant verse la Gloire de chaque palier', async () => {
    const db = fakeGameDb();
    seedUser(db);
    jest.spyOn(db.gloryLedger, 'create').mockRejectedValueOnce(new Error('base indisponible'));

    await pass(db);
    await pass(db);

    expect(paid(db).sort()).toEqual(KEYS.map((key) => `achievement:${key}`).sort());
    expect(milestones(db).sort()).toEqual([...KEYS].sort());
  });

  it('un passage rejoué ne grave ni ne verse rien de plus', async () => {
    const db = fakeGameDb();
    seedUser(db);

    await pass(db);
    await pass(db);

    expect(paid(db)).toHaveLength(2);
    expect(milestones(db)).toHaveLength(2);
  });

  it('un arrêt entre la Gloire et le succès : le passage suivant grave le succès sans payer deux fois', async () => {
    const db = fakeGameDb();
    seedUser(db);
    jest.spyOn(db.engagementMilestone, 'create').mockRejectedValueOnce(new Error('processus arrêté'));

    await expect(pass(db)).rejects.toThrow('processus arrêté');
    await pass(db);

    expect(paid(db)).toHaveLength(2);
    expect(milestones(db).sort()).toEqual([...KEYS].sort());
  });

  it('un succès gravé avant la Gloire n’est pas payé après coup', async () => {
    const db = fakeGameDb();
    seedUser(db);
    db.engagementMilestone.rows.push({ id: 'ancien', userId: USER, milestoneType: 'achievement', milestoneKey: KEYS[0] });

    await pass(db);

    expect(paid(db)).toEqual([`achievement:${KEYS[1]}`]);
  });
});
