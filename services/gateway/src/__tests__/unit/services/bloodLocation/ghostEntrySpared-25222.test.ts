/**
 * L'ENTRÉE EN FANTÔME GLOBAL NE RETIRE RIEN AU SANG QUI TIENT LE VERROU (#25222, décision porteur du
 * 2026-12-20) : ses alertes « tout près » qui me nomment restent, puisqu'il continue de recevoir ma
 * position ; chez tous les autres Sangs elles partent, comme avant (#20697). Un juge qui ne conclut pas
 * n'épargne personne : tout part. Jugé sur des DOCUMENTS, le filtre brut évalué ligne à ligne. L'oubli
 * de #24979 suit la même loi.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { BLOOD_BUNDLE_VERSION } from '@meeshy/shared/utils/blood-bundle';
import { bloodProximityRetractionFilter } from '../../../../services/bloodLocation/bloodProximityRetraction';
import { ghostEntryForgetAudience, writeLocationGhost } from '../../../../services/sharedLocation/locationGhost';
import { notificationRawStore, type StoredNotification } from '../../../helpers/notification-raw-store';
import { AUTRE_SANG, MOI, SANG, T0, TOUT_PARTAGE, bloodLocationWorld } from '../../../helpers/blood-location-world';
import { AMI, EMETTEUR, MINEUR, SANS_ACCORD, VERROU, ghostLockWorld, withFailingSettings } from '../../../helpers/ghost-blood-lock-world';

const ACCORD = { bloodBundleAcceptedAt: new Date(T0 - 86_400_000), bloodBundleVersion: BLOOD_BUNDLE_VERSION };
const alerte = (id: string, userId: string, actorId: string): StoredNotification => ({
  id, userId, type: 'blood_proximity', actor: { id: actorId }, expiresAt: new Date(T0 + 3_600_000),
});
const lignes = (): StoredNotification[] => [
  alerte('me-nomme-chez-sang-au-verrou', SANG, MOI),
  alerte('me-nomme-chez-autre-sang', AUTRE_SANG, MOI),
  alerte('ma-cloche', MOI, SANG),
];
const ids = (rows: readonly StoredNotification[]) => rows.map((row) => row.id).sort();

function dbAvecAccord(store: ReturnType<typeof notificationRawStore>, options: { readonly judgeFails?: boolean } = {}) {
  const w = bloodLocationWorld({ consents: [[MOI, SANG, { ...TOUT_PARTAGE, ...ACCORD }], [MOI, AUTRE_SANG, TOUT_PARTAGE]] });
  const settings = w.prisma.relationFeatureSetting;
  const findMany = (args: { where?: Record<string, unknown> } = {}) =>
    options.judgeFails && args.where && 'bloodBundleAcceptedAt' in args.where ? Promise.reject(new Error('base injoignable')) : settings.findMany(args as never);
  return { ...w.prisma, relationFeatureSetting: { ...settings, findMany }, notification: store.prisma.notification } as never;
}

describe('#25222 — l’entrée en fantôme garde les alertes du Sang qui tient le verrou', () => {
  it('chez le Sang au verrou l’alerte reste ; chez l’autre Sang elle part ; ma cloche reste', async () => {
    const store = notificationRawStore(lignes());

    await writeLocationGhost(dbAvecAccord(store), MOI, true, new Date(T0));

    expect(ids(store.rows())).toEqual(['ma-cloche', 'me-nomme-chez-sang-au-verrou']);
  });

  it('un juge qui ne conclut pas : toutes les alertes qui me nomment partent', async () => {
    const store = notificationRawStore(lignes());

    await writeLocationGhost(dbAvecAccord(store, { judgeFails: true }), MOI, true, new Date(T0));

    expect(ids(store.rows())).toEqual(['ma-cloche']);
  });

  it('une exclusion vide ne change pas le filtre de #20697', () => {
    expect(bloodProximityRetractionFilter({ kind: 'named', ownerId: MOI, except: [] })).toEqual(bloodProximityRetractionFilter({ kind: 'named', ownerId: MOI }));
  });
});

describe('#25222 — l’oubli de #24979 à l’entrée n’atteint pas le Sang qui tient le verrou', () => {
  it('chaque ami garde l’oubli de #24979, sauf le Sang qui tient le verrou', async () => {
    const { prisma } = ghostLockWorld();
    const audience = await ghostEntryForgetAudience(prisma, EMETTEUR);
    expect(audience).not.toContain(VERROU);
    expect(audience).toEqual(expect.arrayContaining([SANS_ACCORD, AMI, MINEUR]));
  });

  it('un juge qui ne conclut pas : l’oubli atteint aussi le Sang au verrou', async () => {
    const { prisma } = ghostLockWorld();
    const audience = await ghostEntryForgetAudience(withFailingSettings(prisma, new Error('base injoignable')), EMETTEUR);
    expect(audience).toEqual(expect.arrayContaining([VERROU, SANS_ACCORD, AMI, MINEUR]));
  });
});
