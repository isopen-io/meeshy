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
 *  - **entré par un lien qui ADMET ENCORE** : la loi des QUATRE morts d'un lien
 *    (`services/shareLinkAdmission.ts`, #20896) — échéance pour TOUT porteur ;
 *    fermeture, ligne disparue et révocation en attente pour les porteurs SANS
 *    COMPTE. Une lecture de liens qui échoue ferme tous les porteurs dont un
 *    lien décidait.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { PARTICIPATION_VIVANTE } from '../../routes/conversations/utils/access-control';
import { logger } from '../../utils/logger';
import {
  ADMISSION_UNREAD,
  SHARE_LINK_ADMISSION_SELECT,
  admissionRead,
  shareLinkAdmissionEnd,
  type AdmissionDate,
  type ShareLinkAdmissionRow,
} from '../shareLinkAdmission';
import { guestShareLinkId } from '../shareLinkReadGate';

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
 * Ce que la porte exige d'une ligne de participation — et pourquoi `userId` y
 * est REQUIS.
 *
 * La loi du lien ne s'applique pas à la même population selon la mort du lien
 * (#20896), donc la porte doit savoir à qui elle parle. Un `select` qui oublie
 * `userId` ne compile plus : c'est la seule garde possible, puisqu'un double
 * Prisma rend ce qu'on lui dit quel que soit son `select` (§ Language
 * Resolution, troisième piège).
 *
 * Les deux champs OPTIONNELS ne sont pas un relâchement, ils portent chacun une
 * précision que seuls certains appelants peuvent offrir :
 *
 * - `joinedAt` DATE l'admission, ce qu'une révocation en attente compare. Absent,
 *   la loi **s'abstient** sur cette seule mort (`AdmissionDate`), les trois
 *   autres tranchant sans date ;
 * - `anonymousSession.shareLinkId` est le REPLI du lien d'entrée, que
 *   `guestShareLinkId` lit déjà pour les quatre portes d'invité (#10440).
 *   Absent, seule la colonne décide — exactement comme avant ce lot.
 */
export type ShareLinkBoundParticipant = {
  readonly shareLinkId?: string | null;
  /** `null` = porteur SANS COMPTE. Jamais omis : la population décide de la loi. */
  readonly userId: string | null;
  readonly joinedAt?: Date | string | null;
  readonly anonymousSession?: { readonly shareLinkId?: string | null } | null;
};

/**
 * **LA PROJECTION QUE CETTE PORTE EXIGE, exportée PAR la porte** (#20906).
 *
 * Les deux champs optionnels ci-dessus portent chacun une dégradation ÉCRITE :
 * sans `joinedAt` la loi s'abstient sur la révocation différée, sans
 * `anonymousSession` « seule la colonne décide — exactement comme avant ce
 * lot ». Les deux phrases sont justes ; ce qui manquait est que **les trois
 * lectures d'audience étaient précisément dans ce cas**, et que rien ne le
 * montrait : un champ non projeté vaut `undefined`, donc le repli ne se
 * déclenche jamais, donc une ligne dont l'id de lien ne vit que sur la SESSION
 * est « sans lien » — admise, les quatre morts comprises.
 *
 * La forme vit en production : `historyFloor.ts` la documente (lignes migrées
 * par `migrate-to-participant-model.ts`, qui n'écrit QUE la copie) et
 * `ExpiredShareLinksCleanupService.shareLinkIdsHeldByActiveGuests` la PAGINE
 * explicitement.
 *
 * > **Une dégradation documentée n'est pas une dégradation choisie.** Le
 * > doc-comment dit ce qui arrive quand la colonne manque ; il ne dit pas chez
 * > QUI elle manque. Une projection qu'une porte exige se recopie donc chez ses
 * > appelants — d'où cette constante, que les trois lectures copient plutôt que
 * > de retaper quatre clés.
 *
 * `userId` n'y figure pas : il est REQUIS par le type, donc déjà tenu par le
 * compilateur chez chaque appelant, et il appartient à la composition des rooms
 * autant qu'à cette porte.
 */
export const LINKED_READER_SELECT = {
  shareLinkId: true,
  joinedAt: true,
  anonymousSession: { select: { shareLinkId: true } },
} as const;

/**
 * Les participants que leur lien d'entrée ADMET ENCORE.
 *
 * ─── Le nom DIT la loi depuis #20907 ────────────────────────────────────────
 *
 * Il s'est appelé `withoutDeadShareLinks` du temps où l'échéance était la
 * seule mort lue, et il a gardé ce nom un lot de trop — #20896 avait élargi la
 * loi pendant que deux lots en vol (#20855, #20846) écrivaient les fichiers qui
 * l'appellent, et la règle d'asymétrie du dépôt interdit de disputer un fichier
 * pour un gain de prose. La dette a donc été CONSIGNÉE (#20907) puis soldée dès
 * les deux PR atterries, ce qui est la forme normale : un nom trop étroit se
 * tient par une issue, jamais par un commentaire qui s'excuse.
 *
 * ─── Qui est retiré, et par quelle mort ─────────────────────────────────────
 *
 * | mort du lien | porteur SANS COMPTE | porteur INSCRIT |
 * |---|---|---|
 * | `expiresAt` dépassé | retiré | retiré (inchangé) |
 * | lien FERMÉ (`isActive: false`) | **retiré** | gardé — décision #20896 (2) |
 * | ligne du lien SUPPRIMÉE | **retiré** | gardé — idem |
 * | révocation DIFFÉRÉE en attente | **retiré** | gardé — idem |
 *
 * Les trois lignes du milieu ne font qu'APPLIQUER, sur le chemin temps réel, la
 * révocation que le produit a déjà tranchée pour les invités sans compte
 * (#10470, #10492) et que quatre portes leur opposent déjà (`guestAccessEnd` :
 * REST, connexion socket, minuteur, rafraîchissement de session). Leur absence
 * ici était une DIVERGENCE entre deux lecteurs du même fait, pas un régime :
 * pendant la fenêtre d'une révocation différée — jusqu'à une heure sur un lien
 * de plus de 200 invités, le balayage horaire étant le dernier recours — le REST
 * répondait « accès retiré » pendant que la room servait messages, traductions
 * et adresses SIGNÉES de fichiers.
 *
 * **L'INSCRIT entré par lien est laissé tel quel, et c'est une décision.** Sa
 * ligne porte `type: 'user'` et `shareLinkId` pour toujours ; aucun chemin ne le
 * révoque, aucun minuteur ne l'arme, et `shareLinkActiveGuestsWhere` ne le voit
 * pas (`type: 'anonymous'`). Le retirer d'un fil dont il est membre à part
 * entière parce que l'hôte a fermé un lien d'invitation est un changement de
 * PRODUIT visible — il perdrait la conversation —, pas un resserrement de garde.
 * Il se décide par #20896 (2), pas par un lot d'audience. L'échéance continue
 * de le retirer : c'est le régime d'avant ce lot, et le retourner dans l'autre
 * sens serait le même changement non instruit.
 *
 * ─── Ce qui PROUVE un compte, et pourquoi c'est l'égalité LÂCHE ──────────────
 *
 * Le discriminant est la PRÉSENCE d'un `User.id`, jamais l'absence d'un `null` :
 * `routes/conversations/link-admission-guest.ts` crée l'invité sans `userId`, et
 * Prisma **n'écrit pas** une colonne optionnelle qu'on ne lui donne pas — la
 * colonne est donc ABSENTE du document, comme `bannedAt` l'est de tout
 * participant jamais banni (`@meeshy/shared/utils/prisma-unset`). Un
 * `userId !== null` strict aurait rendu `true` sur un `undefined`, donc aurait
 * traité tout invité sans compte en INSCRIT : le correctif aurait été un NO-OP
 * en production, sous des témoins verts, les doubles Prisma rendant le `null`
 * explicite qu'on leur donne.
 *
 * C'est l'orthographe que la loi d'appartenance emploie déjà pour la même raison
 * (`participationEstVivante` : `row.bannedAt == null`), et la polarité est celle
 * d'une porte de confidentialité : on ouvre le régime le plus large sur une
 * PREUVE de compte, jamais sur l'absence de preuve du contraire.
 *
 * Le risque symétrique est un `select` qui oublie `userId` : sous l'égalité
 * lâche, ses lignes passent pour des porteurs sans compte, et les trois morts
 * nouvelles **éjectent alors des membres légitimes** de l'audience. Qui le
 * garde — mesuré par l'audit adversarial de #20896, parce que ce doc-comment a
 * d'abord affirmé « le TYPE », ce qui est vrai de la MOITIÉ des appelants :
 *
 * | appelant | ce qui le garde |
 * |---|---|
 * | `attachmentReadVerdict` (octets, deux moitiés) | le TYPE — `TS2741` sous la mutation |
 * | `readerSignedDelivery` (adresses signées) | le TYPE — son `findMany` est inféré |
 * | `conversationAudienceRooms.loadAdmittedAudience` | un TÉMOIN, pas le type |
 * | `translationReaders` (scan admis) | un TÉMOIN, pas le type |
 *
 * Les deux derniers passent par `scanLiveParticipants<Row>(…, select: Record<string, unknown>, …)`,
 * qui rend `as Row[]` : le `select` n'est pas lié au type, et `Row` est DÉCLARÉ
 * par l'appelant. Retirer la colonne compile donc à zéro erreur. Ce qui les
 * garde est `socketio/__tests__/admittedAudienceProjectionApplied.test.ts`, dont
 * le double APPLIQUE la projection — un double aveugle au `select` resterait
 * vert pendant qu'en production Prisma ne rend pas la colonne.
 *
 * > **Une garde ANNONCÉE par un doc-comment n'est pas une garde.** Celle-ci
 * > valait de deux appelants sur quatre, et les deux qui n'avaient aucun filet
 * > sont précisément ceux dont la liste décide d'une diffusion.
 */
export async function withoutDeadShareLinks<T extends ShareLinkBoundParticipant>(
  prisma: Pick<PrismaClient, 'conversationShareLink'>,
  participants: readonly T[],
  now: Date,
): Promise<readonly T[]> {
  const linkIdOf = (participant: T): string | null => guestShareLinkId(participant);
  const linkIds = [...new Set(participants.flatMap((p) => { const id = linkIdOf(p); return id ? [id] : []; }))];
  if (linkIds.length === 0) return participants;
  try {
    const links = await prisma.conversationShareLink.findMany({
      where: { id: { in: linkIds } },
      select: SHARE_LINK_ADMISSION_SELECT,
    });
    const byId = new Map<string, ShareLinkAdmissionRow>(links.map((link) => [link.id, link]));
    return participants.filter((participant) => {
      const linkId = linkIdOf(participant);
      if (!linkId) return true;
      const death = shareLinkAdmissionEnd({
        link: byId.get(linkId) ?? null,
        admittedAt: admissionDateOf(participant),
        now,
      });
      if (death === null) return true;
      if (death === 'expired') return false;
      return hasAccount(participant);
    });
  } catch (error) {
    logger.warn('[file-reader-admission] share link lookup failed — every link guest is closed', {
      error: error instanceof Error ? error.message : String(error),
    });
    return participants.filter((p) => !linkIdOf(p));
  }
}

/**
 * La PREUVE qu'une participation porte un compte — égalité lâche, parce que la
 * colonne est absente du document d'un invité sans compte et non `null`
 * (doc-comment ci-dessus).
 */
const hasAccount = (participant: ShareLinkBoundParticipant): boolean => participant.userId != null;

/**
 * Ce que CETTE porte sait de la date d'admission — et ici, pas de date veut dire
 * pas LUE.
 *
 * `Participant.joinedAt` est `@default(now())` : aucune ligne vivante n'en est
 * dépourvue, donc une date qui manque à l'une de ces lignes ne dit rien du
 * porteur — elle dit que le `select` de l'appelant ne l'a pas demandée. Les
 * trois audiences socket sont exactement dans ce cas.
 *
 * **La première version discriminait sur la PRÉSENCE DE LA CLÉ**
 * (`'joinedAt' in participant`), et la seconde passe de l'audit a mesuré que le
 * piège avait seulement déménagé : `{ joinedAt: undefined }` — ce que produit le
 * `spread` le plus anodin — rendait le fail-closed, l'omission rendait
 * l'abstention, et les deux sont TYPE-IDENTIQUES, donc `tsc` ne pouvait pas les
 * séparer. Lire la VALEUR en égalité lâche ferme ce piège, et ferme du même coup
 * la dépendance à un comportement de Prisma qu'on ne peut pas mesurer sans base
 * (une colonne sélectionnée mais absente du document rend-elle `null` ou rien ?)
 * : ici, les deux mènent au même verdict.
 *
 * Le fail-closed sur une ligne ABÎMÉE reste, lui, chez `guestAccessEnd`, le seul
 * site qui lit la ligne pour elle-même et pour qui `null` est une information.
 */
const admissionDateOf = (participant: ShareLinkBoundParticipant): AdmissionDate =>
  participant.joinedAt == null ? ADMISSION_UNREAD : admissionRead(participant.joinedAt);
