/**
 * #20697 — une alerte « un Sang s'approche » disait OÙ se trouvait celui qu'elle nomme. Quatre gestes
 * éteignaient ce partage sans la retirer, et la ligne restait jusqu'à son échéance (2 h) :
 * - le FANTÔME GLOBAL : toute alerte qui me NOMME, chez chacun de mes Sangs ; ma propre cloche reste
 *   (elle dit où sont les autres, pas où je suis) ;
 * - le FANTÔME CIBLÉ envers un Sang : les alertes qui me nomment chez lui, et elles seules ;
 * - la fin d'un accord donné HORS RITUEL entre collègues de l'équipe (#16814) ;
 * - la coupure de RÉCEPTION posée par le lecteur (`bloodLocationMuted`, route de réglage — témoin
 *   dans `relation-person-settings.test.ts`).
 *
 * Jugé sur des DOCUMENTS : chaque témoin pose les lignes qu'une vraie collection porterait, joue le
 * geste, et lit ce qui reste.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { retractBloodProximityNotices } from '../../../../services/bloodLocation/bloodProximityRetraction';
import { updateBloodLocationSettings } from '../../../../services/bloodLocation/bloodLocationService';
import { writeLocationGhost } from '../../../../services/sharedLocation/locationGhost';
import { notificationRawStore, type StoredNotification } from '../../../helpers/notification-raw-store';
import { AUTRE_SANG, MOI, SANG, T0, bloodWorldAvecConsentements } from '../../../helpers/blood-location-world';

const alerte = (id: string, userId: string, actorId: string): StoredNotification => ({
  id, userId, type: 'blood_proximity', actor: { id: actorId }, expiresAt: new Date(T0 + 3_600_000),
});
const batterie = (id: string, userId: string, actorId: string): StoredNotification => ({
  id, userId, type: 'battery_low', actor: { id: actorId }, expiresAt: null,
});
const ids = (rows: readonly StoredNotification[]) => rows.map((row) => row.id).sort();

const lignes = (): StoredNotification[] => [
  alerte('me-nomme-chez-sang', SANG, MOI),
  alerte('me-nomme-chez-autre', AUTRE_SANG, MOI),
  alerte('ma-cloche', MOI, SANG),
  alerte('entre-eux', SANG, AUTRE_SANG),
  batterie('batterie-qui-me-nomme', SANG, MOI),
];

describe('#20697 — la portée « nommé » : toute alerte qui me nomme, nulle part ailleurs', () => {
  it('retire les alertes qui me nomment chez TOUS mes Sangs, garde ma cloche et les autres types', async () => {
    const store = notificationRawStore(lignes());

    await expect(retractBloodProximityNotices(store.prisma as never, null, { kind: 'named', ownerId: MOI })).resolves.toBe(2);
    expect(ids(store.rows())).toEqual(['batterie-qui-me-nomme', 'entre-eux', 'ma-cloche']);
  });
});

describe('#20697 — le fantôme efface ce que l’alerte disait de moi', () => {
  const ghostDb = (store: ReturnType<typeof notificationRawStore>) => {
    const w = bloodWorldAvecConsentements();
    return { ...(w.prisma as object), notification: store.prisma.notification } as never;
  };

  it('entrer en fantôme GLOBAL retire les alertes qui me nomment chez mes Sangs', async () => {
    const store = notificationRawStore(lignes());

    await writeLocationGhost(ghostDb(store), MOI, true, new Date(T0));

    expect(ids(store.rows())).toEqual(['batterie-qui-me-nomme', 'entre-eux', 'ma-cloche']);
  });

  it('un retrait en panne LÈVE avant l’écriture : le compte n’est pas en fantôme, et le rejeu le solde', async () => {
    const store = notificationRawStore(lignes());
    const db = ghostDb(store) as { user: { findUnique: (a: unknown) => Promise<{ locationGhostAt: Date | null } | null> } };
    const enPanne = { ...(db as object), notification: { findRaw: async () => { throw new Error('mongo injoignable'); }, deleteMany: async () => ({ count: 0 }) } } as never;

    await expect(writeLocationGhost(enPanne, MOI, true, new Date(T0))).rejects.toThrow('mongo injoignable');
    expect((await db.user.findUnique({ where: { id: MOI }, select: { locationGhostAt: true } }))?.locationGhostAt ?? null).toBeNull();

    await writeLocationGhost(db as never, MOI, true, new Date(T0));
    expect(ids(store.rows())).toEqual(['batterie-qui-me-nomme', 'entre-eux', 'ma-cloche']);
  });

  it('une alerte jugée juste avant le fantôme et insérée pendant l’écriture est rattrapée', async () => {
    const store = notificationRawStore(lignes());
    const db = ghostDb(store) as { user: { updateMany: (a: unknown) => Promise<unknown> } };
    const course = { ...(db as object), user: { ...db.user, updateMany: async (a: unknown) => { store.insert(alerte('en-course', SANG, MOI)); return db.user.updateMany(a); } } } as never;

    await writeLocationGhost(course, MOI, true, new Date(T0));

    expect(ids(store.rows())).toEqual(['batterie-qui-me-nomme', 'entre-eux', 'ma-cloche']);
  });

  it('SORTIR du fantôme ne retire rien', async () => {
    const store = notificationRawStore(lignes());
    const db = ghostDb(store);
    await writeLocationGhost(db, MOI, true, new Date(T0));
    store.insert(alerte('apres-retour', SANG, MOI));

    await writeLocationGhost(db, MOI, false, new Date(T0 + 1));

    expect(ids(store.rows())).toContain('apres-retour');
  });

  it('le fantôme CIBLÉ envers un Sang ne retire que les alertes qui me nomment chez lui', async () => {
    const w = bloodWorldAvecConsentements({ notifications: lignes() });

    await expect(updateBloodLocationSettings(w.deps, MOI, { ghost: true, userId: SANG })).resolves.toEqual({ ok: true });

    expect(ids(w.notifications.rows())).toEqual(['batterie-qui-me-nomme', 'entre-eux', 'ma-cloche', 'me-nomme-chez-autre']);
  });

  it('lever le fantôme ciblé, ou ne régler que le rayon, ne retire rien', async () => {
    const w = bloodWorldAvecConsentements({ notifications: lignes() });

    await updateBloodLocationSettings(w.deps, MOI, { ghost: false, userId: SANG });
    await updateBloodLocationSettings(w.deps, MOI, { proximityRadiusMeters: 800, userId: SANG });

    expect(ids(w.notifications.rows())).toHaveLength(5);
  });
});
