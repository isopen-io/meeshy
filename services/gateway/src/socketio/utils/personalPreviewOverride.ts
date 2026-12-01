import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { logger } from '../../utils/logger';
import {
  applyPersonalHistoryHiding,
  loadPersonalHistoryHidingByUser,
  NO_PERSONAL_HIDING,
} from '../../services/personalHistoryFilter';
import { applyHistoryFloor } from '../../services/historyFloor';
import { withoutCaptureNotices } from '../../services/messaging/captureNoticeVisibility';
import { scanMessageMasking } from '../../services/personalMessageMasking';

/**
 * L'aperçu de ligne de liste POUSSÉ, rendu au masquage personnel de chaque
 * lecteur.
 *
 * `resolveVisibleLastMessage` fait déjà ce travail pour les surfaces de LECTURE
 * (`GET /conversations`, la recherche de conversations). Le fan-out temps réel
 * en était l'angle mort exact : `emitConversationPreviewUpdate` recalcule UN
 * dernier message global (`deletedAt: null` — la pierre tombale du « supprimer
 * pour tous », et rien d'autre) puis le pousse tel quel dans la room
 * personnelle de chaque participant. Le masquage personnel vit dans deux autres
 * tables, qu'aucun `deletedAt` ne croise.
 *
 * Conséquence, à la lettre : un lecteur qui a fait « supprimer pour moi » sur le
 * dernier message voyait ce message REVENIR dans sa ligne de liste à la
 * mutation suivante de la conversation — une édition d'un autre message, une
 * suppression, une traduction qui atterrit. Sa liste réaffichait ce qu'il venait
 * d'en retirer, et le REST lui donnait raison au refetch suivant : les deux
 * moitiés du même produit se contredisaient selon le canal. Même classe pour
 * `clearHistoryBefore` — « effacer l'historique » sur un appareil, puis la ligne
 * qui ressuscite le dernier message d'avant l'effacement.
 *
 * ## Deux temps, parce que la question chaude n'est pas la question complète
 *
 * L'appelant tourne sur le chemin le plus fréquenté du service (chaque
 * traduction qui atterrit le déclenche). La question chaude est étroite — « CE
 * message-ci est-il masqué pour l'un d'eux ? » — et se pose en deux lectures
 * indexées qui ne portent que sur lui :
 *
 *   1. la sonde : `userId IN (…) AND messageId = <l'aperçu>` sur la clé unique
 *      `userId_messageId`, plus les seuls seuils d'effacement POSTÉRIEURS à ce
 *      message. Un lecteur qui n'a rien masqué n'apparaît dans ni l'une ni
 *      l'autre, et la fonction s'arrête là — c'est le cas de l'écrasante
 *      majorité des diffusions ;
 *   2. le repli, payé par les seuls lecteurs concernés : leur masquage COMPLET
 *      (`loadPersonalHistoryHidingByUser`) puis un `findFirst` chacun. Le
 *      masquage complet n'est pas un luxe — masquer les trois derniers messages
 *      est un geste ordinaire, et un repli calculé sur le seul message sondé
 *      rendrait le suivant, masqué lui aussi.
 *
 * C'est la même économie en deux temps que `resolveVisibleLastMessage` énonce
 * pour la liste REST, restatée par LECTEUR au lieu de par conversation.
 *
 * ## Repli OUVERT
 *
 * Ne lève jamais : une sonde en échec rend une carte vide, donc l'aperçu global
 * pour tout le monde — exactement l'état d'avant ce module. Même arbitrage que
 * `loadPersonalHistoryHiding` (« serving unfiltered »), et il vaut a fortiori
 * ici : l'appelant est lui-même un canal best-effort, et faire disparaître la
 * ligne de liste de toute une conversation parce qu'une table de préférences
 * est illisible serait un dégât bien plus grand que l'aperçu qu'on rate.
 */

export interface PersonalPreviewOverridePrisma {
  readonly message: {
    findFirst(args: unknown): Promise<unknown>;
  };
  readonly userMessageDeletion: {
    findMany(args: unknown): Promise<Array<{ userId: string }>>;
  };
  readonly userConversationPreferences: {
    findMany(args: unknown): Promise<Array<{ userId: string }>>;
  };
}

/**
 * Un destinataire de l'aperçu poussé. Nommé par `participantId` — un
 * participant sans compte a une room personnelle et un plancher, mais aucune
 * ligne dans les deux tables de masquage (`userId: null`).
 */
export interface PreviewReader {
  readonly participantId: string;
  readonly userId: string | null;
  /** Plancher d'historique (`services/historyFloor`) ; `null`/absent = tout. */
  readonly historyFloor?: Date | null;
}

export interface PersonalPreviewOverrideParams {
  readonly conversationId: string;
  /** L'aperçu global recalculé par l'appelant. `null` = plus rien à masquer. */
  readonly latest: { readonly id: string; readonly createdAt: Date } | null;
  readonly readers: readonly PreviewReader[];
  /** La projection de l'appelant, pour que le remplaçant ait exactement sa forme. */
  readonly select: Record<string, unknown>;
}

const isString = (value: string | null | undefined): value is string => typeof value === 'string';

/**
 * Rend `participantId -> son propre dernier message visible`, et NE CONTIENT
 * QUE les lecteurs pour qui l'aperçu global est masqué — par masquage
 * personnel, ou parce qu'il précède leur plancher d'historique. Une valeur
 * `null` dit « aucun aperçu à montrer » (historique entièrement effacé, ou rien
 * d'écrit depuis l'arrivée), ce qu'un appelant doit distinguer de l'absence de
 * clé — d'où `Map.has`, jamais `Map.get() ?? …`.
 */
export async function resolvePersonalPreviewOverrides<M>(
  prisma: PersonalPreviewOverridePrisma,
  params: PersonalPreviewOverrideParams,
): Promise<Map<string, M | null>> {
  const { conversationId, latest, readers, select } = params;
  const overrides = new Map<string, M | null>();
  if (!latest || readers.length === 0) return overrides;

  const belowFloor = (reader: PreviewReader): boolean =>
    reader.historyFloor != null && latest.createdAt < reader.historyFloor;
  const ids = [...new Set(readers.map((reader) => reader.userId).filter(isString))];

  // #20986 — la SONDE est partagée (`services/personalMessageMasking.ts`).
  //
  // Elle vivait ici, en ligne, et l'extrait d'une réaction — même ligne de
  // liste, même room personnelle, même paire de tables — n'appliquait aucune de
  // ces deux lois. Une loi écrite en ligne chez un consommateur n'est pas une
  // loi du dépôt : c'est une loi de ce consommateur.
  //
  // L'arbitrage d'une lecture tombée ne change PAS ici, et c'est la raison pour
  // laquelle la sonde rend un verdict au lieu de décider : ce site dégrade en
  // OUVERT (carte vide ⇒ aperçu global pour tout le monde, l'état d'avant ce
  // module), quand l'extrait d'une réaction dégrade en FERMÉ. Faire disparaître
  // la ligne de liste de toute une conversation parce qu'une table de
  // préférences est illisible serait un dégât bien plus grand que l'aperçu
  // qu'on rate ; se taire sur « Alice a réagi ❤️ » ne coûte presque rien.
  const scan = await scanMessageMasking(prisma, { conversationId, message: latest, userIds: ids });
  if (!scan.complete) {
    logger.warn('[personalPreviewOverride] hiding probe failed, pushing the global preview', {
      conversationId,
      error: scan.cause instanceof Error ? scan.cause.message : String(scan.cause),
    });
    return new Map();
  }

  try {
    const hidingUsers = scan.hiddenFor;
    const affected = readers.filter(
      (reader) => belowFloor(reader) || (reader.userId !== null && hidingUsers.has(reader.userId)),
    );
    if (affected.length === 0) return overrides;

    const affectedUserIds = [...new Set(affected.map((reader) => reader.userId).filter(isString))];
    const hidingByUser = affectedUserIds.length === 0
      ? new Map<string, typeof NO_PERSONAL_HIDING>()
      : await loadPersonalHistoryHidingByUser(prisma as unknown as PrismaClient, {
          userIds: affectedUserIds,
          conversationId,
        });

    await Promise.all(
      affected.map(async (reader) => {
        const hiding = (reader.userId !== null ? hidingByUser.get(reader.userId) : undefined) ?? NO_PERSONAL_HIDING;
        const replacement = (await prisma.message.findFirst({
          where: applyPersonalHistoryHiding(
            applyHistoryFloor(withoutCaptureNotices({ conversationId, deletedAt: null }), reader.historyFloor ?? null),
            hiding,
          ),
          orderBy: { createdAt: 'desc' },
          select,
        })) as M | null;
        overrides.set(reader.participantId, replacement ?? null);
      }),
    );

    return overrides;
  } catch (error) {
    // Rapporté ICI et pas au `onError` de l'appelant : la diffusion n'a pas
    // échoué, elle a dégradé. La remonter comme un échec ferait consigner une
    // erreur d'aperçu à une édition qui a bel et bien servi le sien.
    logger.warn('[personalPreviewOverride] hiding probe failed, pushing the global preview', {
      conversationId,
      error: error instanceof Error ? error.message : String(error),
    });
    return new Map();
  }
}
