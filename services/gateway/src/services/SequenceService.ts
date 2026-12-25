import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { OBJECT_ID_REGEX } from '@meeshy/shared/utils/object-id';

/**
 * SyncEngine unifié (spec §5, A1) — allocation atomique d'un numéro de séquence
 * monotone PAR utilisateur, consommée par `emitWithSeq`.
 *
 * UNE commande `findAndModify` avec `$inc` et `upsert`, atomique au niveau du
 * document : deux appels simultanés pour le même compte rendent deux valeurs
 * distinctes et croissantes. L'`upsert` de Prisma donnait la même garantie par
 * une TRANSACTION et trois opérations (lire, écrire, relire) ; mesuré sur
 * MongoDB 8.0.40, 50 demandes simultanées pour un compte passent de 2 410 ms à
 * 57 ms (#26453). C'est payé à chaque notification émise, par destinataire.
 *
 * Rend un `number` : les `_seq` restent très en deçà de `Number.MAX_SAFE_INTEGER`.
 */
export class SequenceService {
  constructor(private readonly prisma: PrismaClient) {}

  /** Une commande brute ne vérifie pas ses valeurs comme le client typé : seul un identifiant de compte y entre. */
  async nextSeq(userId: string): Promise<number> {
    if (typeof userId !== 'string' || !OBJECT_ID_REGEX.test(userId)) throw new Error('user_event_seq : identifiant de compte invalide');
    const reply = (await this.prisma.$runCommandRaw({
      findAndModify: 'user_event_seq',
      query: { _id: { $oid: userId } },
      update: { $inc: { lastSeq: { $numberLong: '1' } } },
      upsert: true,
      new: true,
    })) as { readonly value?: { readonly lastSeq?: unknown } | null };
    const seq = Number(reply.value?.lastSeq);
    if (!Number.isSafeInteger(seq)) throw new Error('user_event_seq : aucun numéro rendu');
    return seq;
  }

  /**
   * Lit le dernier `lastSeq` sans l'incrémenter (0 si l'utilisateur n'a jamais
   * émis d'event). Utilisé par l'endpoint `/sync` (A3) pour calculer `hasGap`.
   */
  async currentSeq(userId: string): Promise<number> {
    const row = await this.prisma.userEventSeq.findUnique({
      where: { userId },
      select: { lastSeq: true },
    });
    return row ? Number(row.lastSeq) : 0;
  }
}
