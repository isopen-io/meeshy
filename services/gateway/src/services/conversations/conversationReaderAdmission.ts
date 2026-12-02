/**
 * **UN lecteur est-il ADMIS dans UNE conversation ?** — la lecture et les deux
 * lois, tenues ensemble (#21037).
 *
 * ─── Pourquoi une unité, et pas trois lignes chez l'appelant ────────────────
 *
 * Trois sites du seul sous-système des mentions ont posé cette question le
 * 2026-11-29, et les trois l'ont posée différemment : `isActive` nu
 * (`/mentions/messages/:messageId`, #21029), `PARTICIPATION_VIVANTE` sans le
 * lien (`/mentions/suggestions`, ce lot), et la loi complète
 * (`/mentions/me`, #20969). **Une règle qui doit être retapée à chaque site est
 * une règle qu'un site finira par ne pas avoir** — la leçon que
 * `editedAudience.ts` porte depuis son propre lot.
 *
 * Et l'audit adversarial de #21029 a mesuré que ce qui manque n'est pas
 * seulement la LOI : c'est la **PORTÉE**. Retirer `conversationId` d'une telle
 * lecture laissait 64 témoins verts en ouvrant la porte à tout le monde, parce
 * que la loi du lien admet dès qu'UNE ligne admet et qu'une ligne sans lien est
 * admise sans aucune requête. Ici la portée est un PARAMÈTRE : on ne peut pas
 * l'oublier sans que le type s'y oppose.
 *
 * ─── Ce que cette unité juge, et ce qu'elle ne juge pas ─────────────────────
 *
 * Elle juge l'**APPARTENANCE** : participation vivante (active ET jamais
 * bannie, `bannedAt` étant ABSENT du document d'un participant jamais banni —
 * l'orthographe compte) et **mort du lien d'entrée**.
 *
 * Elle ne juge **ni le plancher d'historique** (il dépend du MESSAGE, pas du
 * lecteur seul, et `loadReaderHistoryFloor` possède sa propre lecture ET sa
 * propre projection pour que son verdict ne puisse pas être dégradé par un lot
 * qui touche celle-ci), **ni le masquage personnel**, **ni la demande de
 * message en attente** — cette dernière n'étant pas un interdit de lecture mais
 * de SOLLICITATION (#21030, mesuré le 2026-11-29 après qu'un lot l'eut prise
 * pour l'autre et dut être retiré).
 *
 * ─── La population que la mort d'un lien retient ici ────────────────────────
 *
 * `userId` est REQUIS, donc tout sujet de cette unité a un COMPTE, donc
 * `withoutDeadShareLinks` ne peut le retirer que sur l'**ÉCHÉANCE** : fermeture,
 * suppression et révocation différée ne valent que pour les porteurs SANS compte
 * (décision #20896 (2)). Ce n'est pas un trou, c'est la totalité de ce que cette
 * porte peut refuser — et le dire évite qu'on « élargisse » la garde en changeant
 * le produit.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { LINKED_READER_SELECT, withoutDeadShareLinks } from '../attachments/fileReaderAdmission';
import { PARTICIPATION_VIVANTE } from '../../routes/conversations/utils/access-control';

export type ConversationReaderAdmissionPrisma = Pick<PrismaClient, 'participant' | 'conversationShareLink'>;

/**
 * Le plafond de la lecture. La clé unique `(conversationId, userId,
 * sessionTokenHash)` ne permet qu'UNE ligne à un inscrit, mais la loi du lien
 * juge l'ENSEMBLE des lignes du lecteur (« on accorde dès qu'une ligne
 * accorde ») : tronquer à 1 pourrait refuser à tort si le schéma était
 * contourné, et la sonde à 2 se trompe du côté ouvert de cette loi-ci plutôt
 * que du côté fermé. Ce dépôt a déjà payé de s'être fié à cette unicité pour
 * porter une garde (retrait de #20971).
 */
const READER_ROWS_CAP = 2;

/**
 * `true` si ce lecteur est admis dans cette conversation, `false` sinon.
 *
 * Fail-CLOSED par construction : aucune ligne admise ⇒ `false`. Lue dans
 * l'autre sens, « pas de ligne » voudrait dire « rien ne s'oppose », donc
 * servirait PLUS — c'est exactement ce que faisaient les portes que #20969 et
 * #21029 ont dû reprendre.
 *
 * Propage ses erreurs : `withoutDeadShareLinks` ferme déjà les conversations
 * dont un lien décidait quand la lecture des liens tombe, et un appelant qui
 * absorberait le reste servirait sur la foi d'une base illisible.
 */
export async function readerAdmittedToConversation(
  prisma: ConversationReaderAdmissionPrisma,
  params: { readonly conversationId: string; readonly userId: string; readonly now?: Date },
): Promise<boolean> {
  const rows = await prisma.participant.findMany({
    // La PORTÉE est ici, et elle est un paramètre : `conversationId` ne peut
    // pas être oublié sans que le type s'y oppose.
    where: { conversationId: params.conversationId, userId: params.userId, ...PARTICIPATION_VIVANTE },
    select: { id: true, userId: true, ...LINKED_READER_SELECT },
    take: READER_ROWS_CAP,
  });
  if (rows.length === 0) return false;
  return (await withoutDeadShareLinks(prisma, rows, params.now ?? new Date())).length > 0;
}
