/**
 * QUI peut lire un fichier protégé — un prédicat, deux côtés (#9600, #9646).
 *
 * La route qui SERT les octets (adresse signée, routes par identifiant :
 * `attachmentReadVerdict.ts`) et la remise temps réel qui DISTRIBUE les
 * adresses signées (`socketio/readerSignedDelivery.ts`) jugent le même
 * participant. Deux prédicats dériveraient : la remise signerait une adresse
 * que la route refuse, ou pire, la route servirait ce que la remise n'aurait
 * jamais dû adresser.
 *
 *  - **actif** (`isActive`) ;
 *  - **jamais banni** : `bannedAt` absent OU nul. Une ligne peut être active
 *    ET bannie (bannie pendant qu'elle était inactive, puis rallumée par
 *    `restore-for-me` avant #10436 — voir `PARTICIPATION_VIVANTE`), et la
 *    colonne est ABSENTE du document de tout participant jamais banni
 *    (`utils/prisma-unset.ts`) ;
 *  - **entré par un lien qui ADMET ENCORE** : la loi partagée
 *    `shareLinkStillAdmits` (`services/shareLinkReadGate.ts`), qui juge les
 *    QUATRE morts d'un lien — échéance, fermeture (`isActive: false`),
 *    suppression de la ligne, et révocation DIFFÉRÉE. Jusqu'à #20906, cette
 *    porte ne lisait que la DATE : un lien fermé par un admin ou supprimé
 *    répondait « admis », et ses invités téléchargeaient les octets. Une
 *    lecture de liens qui échoue ferme tous les invités dont un lien décidait.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { PARTICIPATION_VIVANTE } from '../../routes/conversations/utils/access-control';
import { logger } from '../../utils/logger';
import {
  guestShareLinkId,
  linkGuestKindOf,
  MISSING_SHARE_LINK,
  SHARE_LINK_ADMISSION_SELECT,
  shareLinkStillAdmits,
  type GuestShareLinkRow,
} from '../shareLinkReadGate';

/**
 * L'admission d'un lecteur de fichier EST l'appartenance vivante — et c'est
 * désormais la MÊME constante, pas une seconde expression de la règle (#16690).
 *
 * Les deux valeurs étaient écrites séparément et byte pour byte identiques
 * (`{ isActive: true, ...unsetOrNull('bannedAt') }`). Deux définitions d'une
 * seule règle divergent au premier cycle qui en touche une : c'est la « jumelle »
 * du § `services/gateway/CLAUDE.md`, ici sous un nom qui la rendait invisible —
 * on ne cherche pas `PARTICIPATION_VIVANTE` en lisant `fileReaderAdmission`.
 *
 * Le NOM survit parce qu'il dit l'USAGE (quelle porte, pour quel contenu), et le
 * cliquet des audiences (`conversation-audience-living-participation`) ne
 * l'accepte comme épellation de la loi que parce que le témoin voisin prouve
 * cette identité.
 *
 * ─── CE QU'ELLE NE GARANTIT PAS ─────────────────────────────────────────────
 *
 * **Elle ne regarde NI `joinedAt` NI `historyVisibleFrom` : elle ne dispense pas
 * du PLANCHER D'HISTORIQUE.** Un invité entré par un lien qui refuse
 * l'historique est « admis » au sens de cette porte, et n'a pourtant le droit de
 * lire aucun message antérieur à son arrivée.
 *
 * Tout appelant qui sert du CONTENU de message — texte, transcription,
 * traduction, adresse de fichier — doit donc interroger `messageReadership()`
 * (`socketio/editedAudience.ts`) EN PLUS de cette admission.
 *
 * La phrase vivait chez UN de ses appelants (`editedAudience.ts`), où elle était
 * juste et ne pointait rien : `emitAttachmentUpdated` s'autorisait sur la même
 * porte pour servir une transcription Whisper, sans plancher, et le commentaire
 * décrivait mot pour mot son défaut un fichier plus loin (#18613). Elle est ici
 * parce que c'est ici que le prochain usager la lira. Détail :
 * `tasks/lessons/2026-11-15-un-commentaire-juste-peut-decrire-un-site-qui-ne-l-est-pas.md`.
 */
export const ADMITTED_FILE_READER_WHERE = PARTICIPATION_VIVANTE;

/**
 * **LA PROJECTION QUE CETTE PORTE EXIGE, et elle vit AVEC la porte** — audit
 * adversarial de #20906, constat le plus cher du lot.
 *
 * Le lot avait élargi trois `select` à la main en y mettant `joinedAt` et
 * `shareLinkId`, et avait écrit que le lien se lisait « avec le repli
 * `anonymousSession.shareLinkId` ». **Mesuré faux** : aucune des trois
 * projections ne demandait `anonymousSession`, donc le repli ne se déclenchait
 * JAMAIS, donc une ligne dont l'id de lien ne vit que sur la session était
 * « sans lien » — admise inconditionnellement, les quatre morts comprises. La
 * forme vit en production : `historyFloor.ts` la documente et
 * `ExpiredShareLinksCleanupService` la pagine explicitement.
 *
 * Trois mutations l'ont confirmé : retirer `joinedAt` de deux des trois
 * projections ne faisait tomber AUCUN témoin, et `tsc` restait muet.
 *
 * > **Une projection qu'une porte EXIGE ne se recopie pas : elle est exportée
 * > PAR la porte, et son type la rend obligatoire.** `LinkedReaderRow` déclare
 * > les trois champs REQUIS — un appelant qui en omet un ne compile plus, là où
 * > il retombait en silence sur « aucun lien, donc admis ».
 */
export const LINKED_READER_SELECT = {
  type: true,
  shareLinkId: true,
  joinedAt: true,
  anonymousSession: { select: { shareLinkId: true } },
} as const;

/**
 * Ce que cette porte lit d'un lecteur : sa POPULATION (`type` — l'inscrit entré
 * par lien n'est fermé que par l'échéance, #20896), son lien d'entrée (colonne
 * OU session) et sa date d'arrivée — `joinedAt` ne décide que sous une
 * révocation en attente, et il y est fail-closed (#20906).
 *
 * Les champs sont REQUIS (voir `LINKED_READER_SELECT`) : c'est le compilateur
 * qui tient la projection, aucun témoin ne peut la voir.
 */
export type LinkedReaderRow = GuestShareLinkRow & {
  readonly type: string | null;
  readonly joinedAt: Date | null;
};

export async function withoutClosedShareLinks<T extends LinkedReaderRow>(
  prisma: Pick<PrismaClient, 'conversationShareLink'>,
  participants: readonly T[],
  now: Date,
): Promise<readonly T[]> {
  // `guestShareLinkId` et non `p.shareLinkId` : un invité peut ne porter son
  // lien que sur sa SESSION, et c'est le repli que les deux autres lecteurs du
  // dépôt consultent déjà (`guestShareLinkId`, `shareLinkGuestsOf`). Cette
  // porte ne lisait que la colonne du participant, si bien qu'une ligne qui ne
  // portait que le second était « sans lien », donc admise.
  const linkOf = (p: T): string | null => guestShareLinkId(p);
  const linkIds = [...new Set(participants.flatMap((p) => { const id = linkOf(p); return id ? [id] : []; }))];
  if (linkIds.length === 0) return participants;
  try {
    const links = await prisma.conversationShareLink.findMany({
      where: { id: { in: linkIds } },
      select: SHARE_LINK_ADMISSION_SELECT,
    });
    const byId = new Map(links.map((link) => [link.id, link]));
    return participants.filter((p) => {
      const id = linkOf(p);
      if (!id) return true;
      const link = byId.get(id);
      // Un lien dont la LIGNE n'est pas revenue est SUPPRIMÉ : `MISSING_SHARE_LINK`
      // le dit à la loi, qui refuse l'invité ANONYME — et garde l'inscrit, pour
      // qui #3734 n'est pas tranché (#20896).
      return shareLinkStillAdmits(
        link ?? MISSING_SHARE_LINK,
        { joinedAt: p.joinedAt, kind: linkGuestKindOf(p.type) },
        now,
      );
    });
  } catch (error) {
    logger.warn('[file-reader-admission] share link lookup failed — every link guest is closed', {
      error: error instanceof Error ? error.message : String(error),
    });
    return participants.filter((p) => !linkOf(p));
  }
}

/**
 * L'alias de l'ancien nom est RETIRÉ, pas déprécié — audit adversarial de
 * #20906, N5. Le renommage ne renommait rien : les QUATRE appelants de
 * production nommaient encore `withoutExpiredShareLinks`, donc l'usage de
 * l'alias était de 100 % et sa dépréciation purement décorative. Sous #9223 un
 * ancien chemin se retire à zéro usage MESURÉ — ici la migration des quatre
 * sites est mécanique, et `tsc` mesure le zéro.
 */

