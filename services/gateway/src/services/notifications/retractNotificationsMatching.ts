/**
 * LE geste « filtre puis retrait » des notifications que la passerelle désigne par un chemin JSON
 * (`actor.id`) que Prisma ne filtre pas sur MongoDB (#23359). Il servait en deux copies : l'alerte de
 * proximité entre Sangs (`bloodLocation/bloodProximityRetraction.ts`) et les alertes de paire du
 * téléphone injoignable, de l'inactivité et du bien-être (`phoneReachability/phoneReachabilityDeps.ts`).
 *
 * Les lignes RELUES sont supprimées, puis annoncées (`notification:deleted` sur les appareils
 * connectés, push de révocation ailleurs) : l'ensemble supprimé et l'ensemble annoncé sont les mêmes
 * par construction. Chaque ligne passe par `retractedNotificationOf`, le site unique qui lit
 * `delivery.pushSent`.
 *
 * `written` — la ligne que le geste appelant vient d'écrire et dont le push part sans être attendu
 * (#20689) : elle est révoquée sans lire `pushSent`, et annoncée même si un autre retrait l'a déjà
 * supprimée.
 *
 * Une panne de la base LÈVE : le geste qui l'appelle répond en erreur et le rejeu le solde. Une panne
 * de l'annonce, non : la ligne est déjà partie. À la différence de `retractNotificationRows`, la
 * lecture n'est pas bornée à un destinataire : le filtre de l'appelant décide de sa portée.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { retractedNotificationOf, type RetractedNotification } from './retractedNotifications';

export type NotificationRetractionAnnouncer = {
  readonly announceNotificationsRetracted: (rows: readonly RetractedNotification[]) => Promise<void>;
};

export type NotificationRetraction = {
  readonly filter: Readonly<Record<string, unknown>>;
  readonly written?: { readonly id: string; readonly userId: string };
};

type RawId = { readonly $oid?: string } | string | null | undefined;
type RawRow = { readonly _id?: RawId; readonly userId?: RawId; readonly type?: unknown; readonly context?: unknown; readonly delivery?: unknown };

const idOf = (value: RawId): string | null => (typeof value === 'string' ? value : value?.$oid ?? null);

const PROJECTION = { _id: 1, userId: 1, type: 1, context: 1, delivery: 1 } as const;

function retractedRowsOf(raw: readonly RawRow[], writtenId: string | null): readonly RetractedNotification[] {
  return raw.flatMap((row) => {
    const id = idOf(row._id);
    const userId = idOf(row.userId);
    if (!id || !userId) return [];
    const retracted = retractedNotificationOf({ id, userId, type: row.type, context: row.context, delivery: row.delivery });
    return [id === writtenId ? { ...retracted, pushSent: true } : retracted];
  });
}

function announcedOf(rows: readonly RetractedNotification[], written: NotificationRetraction['written']): readonly RetractedNotification[] {
  if (!written || rows.some((row) => row.id === written.id)) return rows;
  return [...rows, { id: written.id, userId: written.userId, pushSent: true }];
}

/** Supprime puis annonce ; rend le nombre de lignes supprimées. Une panne de la base LÈVE. */
export async function retractNotificationsMatching(
  prisma: Pick<PrismaClient, 'notification'>,
  announcer: NotificationRetractionAnnouncer | null,
  retraction: NotificationRetraction,
): Promise<number> {
  const raw = (await prisma.notification.findRaw({
    filter: retraction.filter as never,
    options: { projection: PROJECTION },
  })) as unknown as readonly RawRow[];
  const rows = retractedRowsOf(raw, retraction.written?.id ?? null);
  const announced = announcedOf(rows, retraction.written);
  if (announced.length === 0) return 0;
  if (rows.length > 0) await prisma.notification.deleteMany({ where: { id: { in: rows.map((row) => row.id) } } });
  await announcer?.announceNotificationsRetracted(announced).catch(() => undefined);
  return rows.length;
}
