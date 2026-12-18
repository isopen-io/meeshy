/**
 * #23353 — LE RETRAIT CHERCHE L'ALERTE LÀ OÙ LE VRAI PRODUCTEUR L'ÉCRIT.
 *
 * Les témoins de retrait posent des lignes à la main (`actor: { id }`). Celui-ci les fait écrire par
 * la chaîne réelle — `bloodProximityNotifierOf` → `NotificationService.createNotification` (sanitisation
 * de l'acteur comprise) — puis joue chaque portée de retrait sur le document persisté. Si le producteur
 * rangeait l'identité de l'autre ailleurs que sous `actor.id`, ou `userId` sous une autre forme, aucun
 * retrait ne la trouverait, et ces témoins tomberaient.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  ...jest.requireActual<Record<string, unknown>>('../../../../utils/logger-enhanced'),
  notificationLogger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { NotificationService } from '../../../../services/notifications/NotificationService';
import { bloodProximityNotifierOf } from '../../../../services/bloodLocation/bloodProximityNotice';
import {
  retractBloodProximityNotices,
  type BloodProximityRetraction,
} from '../../../../services/bloodLocation/bloodProximityRetraction';
import { notificationRawStore, type StoredNotification } from '../../../helpers/notification-raw-store';

const LINA = '64c000000000000000000001';
const MOI = '64c000000000000000000002';
const TIERS = '64c000000000000000000003';

const PERSONNES: Record<string, Record<string, unknown>> = {
  [LINA]: { id: LINA, username: 'lina', displayName: 'Lina', avatar: null, systemLanguage: 'fr' },
  [MOI]: { id: MOI, username: 'moi', displayName: 'Moi', avatar: null, systemLanguage: 'fr' },
};

const VIDE_PAR_METHODE: Record<string, unknown> = { findMany: [], findRaw: [], count: 0, groupBy: [] };

/** Une base où chaque modèle répond « rien », sauf les personnes (vivantes), et dont `notification.create` rend ce qu'il écrit. */
function baseDuProducteur(ecrites: Record<string, unknown>[]) {
  const modele = (nom: string) => new Proxy({}, {
    get: (_cible, methode: string) => async (args: { where?: { id?: string | { in?: string[] } }; data?: Record<string, unknown> }) => {
      const id = args.where?.id;
      if (nom === 'user' && methode === 'findUnique') return typeof id === 'string' ? PERSONNES[id] ?? null : null;
      if (nom === 'user' && methode === 'findMany') return (typeof id === 'object' ? id.in ?? [] : []).filter((x) => x in PERSONNES).map((x) => PERSONNES[x]);
      if (nom === 'notification' && methode === 'create') {
        const ligne = { id: `n${ecrites.length + 1}`, ...args.data };
        ecrites.push(ligne);
        return ligne;
      }
      return methode in VIDE_PAR_METHODE ? VIDE_PAR_METHODE[methode] : null;
    },
  });
  return new Proxy({}, { get: (_cible, nom: string) => modele(nom) });
}

async function alerteEcriteParLeProducteur(): Promise<StoredNotification> {
  const ecrites: Record<string, unknown>[] = [];
  const prisma = baseDuProducteur(ecrites);
  const notifier = bloodProximityNotifierOf({ prisma: prisma as never, notifications: new NotificationService(prisma as never) });
  const id = await notifier!({ recipientId: MOI, otherId: LINA, distanceMeters: 500 } as never);
  expect(id).toBe('n1');
  return ecrites[0] as unknown as StoredNotification;
}

const retire = async (scope: BloodProximityRetraction) => {
  const store = notificationRawStore([await alerteEcriteParLeProducteur()]);
  const retirees = await retractBloodProximityNotices(store.prisma as never, null, scope);
  return { retirees, restantes: store.rows().length };
};

describe('#23353 — chaque portée de retrait trouve l’alerte écrite par le vrai producteur', () => {
  it('l’alerte persistée nomme Lina sous `actor.id` et appartient à MOI', async () => {
    const ligne = await alerteEcriteParLeProducteur();
    expect(ligne).toMatchObject({ userId: MOI, type: 'blood_proximity', actor: { id: LINA } });
  });

  it.each<[string, BloodProximityRetraction]>([
    ['at — Lina ferme la proximité à MOI', { kind: 'at', ownerId: LINA, readerId: MOI }],
    ['named — Lina entre en fantôme global', { kind: 'named', ownerId: LINA }],
    ['everywhere — Lina efface son historique', { kind: 'everywhere', ownerId: LINA }],
    ['everywhere — MOI efface le sien (sa cloche)', { kind: 'everywhere', ownerId: MOI }],
  ])('%s : l’alerte part', async (_nom, scope) => {
    await expect(retire(scope)).resolves.toEqual({ retirees: 1, restantes: 0 });
  });

  it.each<[string, BloodProximityRetraction]>([
    ['at — Lina ferme la proximité à un TIERS', { kind: 'at', ownerId: LINA, readerId: TIERS }],
    ['at — MOI ferme la sienne à Lina', { kind: 'at', ownerId: MOI, readerId: LINA }],
    ['named — un TIERS entre en fantôme', { kind: 'named', ownerId: TIERS }],
  ])('%s : l’alerte reste', async (_nom, scope) => {
    await expect(retire(scope)).resolves.toEqual({ retirees: 0, restantes: 1 });
  });
});
