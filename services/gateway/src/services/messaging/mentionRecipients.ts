/**
 * **QUI, parmi des personnes NOMMÉES, a le droit de recevoir le TEXTE** — la
 * loi que les deux sorties de l'ÉDITION partagent (#20897).
 *
 * ─── Le bon axe n'est pas le PUITS, c'est `puits × (ENVOI | ÉDITION)` ────────
 *
 * La première rédaction de ce module disait « une mention a DEUX puits ».
 * L'audit adversarial a mesuré que `mention:created` a **TROIS émetteurs de
 * production**, et que ce module ne ferme que la colonne ÉDITION. C'est la
 * leçon 261 que ce module cite plus bas, rejouée sur lui : la seconde
 * affirmation d'une énumération — « ce sont LES sorties » — n'avait pas été
 * vérifiée.
 *
 * | sortie | ÉDITION | ENVOI |
 * |---|---|---|
 * | `mention:created` (socket) | `emitMentionCreated` — **ici** | `emitMentionCreated` depuis les deux `broadcastNewMessage` — **ici** aussi, depuis #20970 |
 * | notification push + e-mail | `notifyNewlyMentioned` — **ici** | `messageNotificationFanOut` — `PARTICIPATION_VIVANTE` + demande + `withoutDeadShareLinks` (#20966) |
 * | `GET /mentions/me` (PULL) | plancher d'historique + lien, depuis #20969 (`routes/mentions.ts`) | idem |
 *
 * **Les trois lignes sont closes POUR LA MORT DU LIEN depuis le 2026-11-29**,
 * chacune par son lot : #20897 l'ÉDITION, #20966 le push d'ENVOI, #20969 le
 * canal PULL, #20970 les deux émetteurs socket d'ENVOI. **Le qualificatif
 * n'est pas une précaution de style** — ce module s'ouvre sur le récit d'une
 * énumération trop large, et « closes » tout court se lira « plus rien ne fuit
 * pour ce lecteur », ce qui est faux :
 *
 * - l'APPARTENANCE n'est jugée par personne ici (#20967, § « Ce que ce module
 *   NE juge PAS ») ;
 * - sur le MÊME envoi, `message:new` vers `conversation:<id>`,
 *   `conversation:updated` vers `user:<id>` et l'enfilage hors ligne 48 h
 *   portent tous la même chaîne vers un lecteur au lien échu, sans aucune
 *   clause de lien — mesuré le 2026-11-29, et c'est #20968 ;
 * - le stock de `GET /notifications` n'est purgé par rien (#20998) ;
 * - `GET /mentions/me` sert encore le texte au porteur d'une DEMANDE en
 *   attente (#20971).
 *
 * Ce module ferme UNE mort sur quatre pour la population des inscrits, sur
 * DEUX canaux d'une sortie qui en a plusieurs. C'est utile et c'est étroit.
 *
 * ─── Dans la colonne ÉDITION, les deux sorties divergeaient ─────────────────
 *
 * | garde | notification | `mention:created` |
 * |---|---|---|
 * | plancher d'historique (`blockedReaderKeys`) | oui | oui |
 * | `readership.kind === 'unknown'` ⇒ rien | oui | oui |
 * | auto-mention | — | oui |
 * | appartenance VIVANTE (#20100 bis) | oui | non — **décision produit**, voir ci-dessous |
 * | demande de message en attente (#14107, #17074) | oui | **1 transport sur 4** |
 * | lien de partage MORT (#20896) | **non** | **non** |
 *
 * Les deux dernières lignes sont ce que ce module ferme. **Elles ne se lisent
 * PAS sur la même population**, et c'est l'autre constat de l'audit : le lien se
 * juge sur les participations VIVANTES déjà lues, la demande en attente sur
 * TOUTE ligne de la conversation (voir `pendingMentionRecipients`).
 *
 * ─── Ce que ce module NE juge PAS, et pourquoi ──────────────────────────────
 *
 * **L'appartenance vivante reste chez le seul puits qui l'avait.** L'imposer au
 * socket rendrait la mention d'un NON-MEMBRE en conversation publique
 * entièrement inerte — `MentionService.validateMentionPermissions` l'autorise
 * explicitement en portée `directory` (`public`, `global`, `broadcast`, « tout
 * compte existant », #7852), et la notification l'exclut déjà (#20100 bis) :
 * la mention n'aurait plus aucun effet. Ce n'est pas une fuite — le contenu est
 * celui d'une conversation publique — c'est une question de produit, et elle
 * vit dans son issue.
 *
 * **Le plancher d'historique n'est pas ici non plus**, et pour une raison de
 * forme : il dépend du MESSAGE (`messageReadership(conversationId, messageId)`),
 * pas du destinataire, et ses deux puits le résolvent déjà chacun avec le
 * verdict ENTIER — `{ kind: 'unknown' }` compris, que personne ne doit
 * collapser en « personne n'est bloqué » (leçon `[]`-vs-`undefined`, cycle 116).
 *
 * ─── La population que la mort d'un lien retient VRAIMENT ───────────────────
 *
 * Un `@` désigne un `User.id`, donc tout nommé est un INSCRIT — et la loi des
 * quatre morts ne retire l'inscrit entré par lien que sur l'ÉCHÉANCE
 * (`fileReaderAdmission`, décision #20896 (2) : fermeture, suppression et
 * révocation différée ne valent que pour les porteurs SANS COMPTE). **Ce module
 * ferme donc UNE mort sur quatre pour cette population, et c'est écrit ici pour
 * que personne ne lise « les quatre »** — c'est exactement le scénario que
 * l'audit de #20855 avait mesuré (« lien échu, Bob inscrit, édition qui le
 * nomme »).
 *
 * L'intérêt de passer par `withoutDeadShareLinks` plutôt que par un test
 * d'échéance local est là : si #20908 tranche un jour que l'inscrit suit les
 * trois autres morts, les deux puits en héritent sans qu'on y revienne.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import {
  LINKED_READER_SELECT,
  withoutDeadShareLinks,
  type ShareLinkBoundParticipant,
} from '../attachments/fileReaderAdmission';
import { logger } from '../../utils/logger';
import { scanLiveParticipants } from '../../socketio/conversationAudienceRooms';

/**
 * Ce qu'une ligne de participation doit porter pour que cette loi s'applique —
 * et chaque champ est là parce qu'un prédicat le lit :
 *
 * - `id` nomme la ligne, parce que `withoutDeadShareLinks` rend un
 *   SOUS-ENSEMBLE et que le complément se calcule par identité de ligne, jamais
 *   par `User.id` (deux participations d'une même personne sont possibles) ;
 * - `userId` est REQUIS par `ShareLinkBoundParticipant` : la loi du lien ne
 *   s'applique pas à la même population selon la mort, donc elle doit savoir à
 *   qui elle parle. Un `select` qui l'oublie ne compile pas ;
 * - `messageRequestAt` est ce que `pendingRequestUserIds` EXIGE — une ligne sans
 *   la colonne n'est pas jugée, et c'est un défaut de `select`, pas une
 *   autorisation.
 */
export type MentionRecipientRow = ShareLinkBoundParticipant & {
  readonly id: string;
  readonly messageRequestAt?: Date | null;
};

/**
 * **LA PROJECTION QUE CETTE LOI EXIGE, exportée PAR la loi** — même discipline
 * que `LINKED_READER_SELECT` (#20906), et pour la même raison mesurée : un
 * champ non projeté vaut `undefined`, donc son prédicat ne se déclenche jamais,
 * donc la garde est inerte sans qu'aucun témoin ne rougisse.
 */
export const MENTION_RECIPIENT_SELECT = {
  id: true,
  userId: true,
  messageRequestAt: true,
  ...LINKED_READER_SELECT,
} as const;

/**
 * La surface Prisma de la loi : la lecture des liens, ET celle des demandes en
 * attente — qui est une lecture À PART, pour la raison écrite sur
 * `pendingMentionRecipients`.
 */
export type MentionRecipientPrisma = Pick<PrismaClient, 'conversationShareLink' | 'participant'>;

/**
 * Les `User.id` à qui le texte ne doit PAS partir, parmi des participations
 * DÉJÀ LUES.
 *
 * Un ENSEMBLE de ce qu'on retient, et non la liste de ce qu'on sert : les deux
 * puits ont chacun d'autres exclusions à cumuler (plancher, auto-mention,
 * appartenance, compte parti), et un ensemble se compose sans que l'ordre des
 * gardes change le verdict.
 *
 * La lecture des liens n'a pas de valeur d'ignorance à rendre : elle échoue en
 * montrant MOINS — `withoutDeadShareLinks` ne garde alors que les participants
 * dont aucun lien ne décidait, donc tout porteur de lien est retenu ici.
 */
/**
 * **Les porteurs d'une DEMANDE DE MESSAGE EN ATTENTE, lus SANS clause
 * d'activité** — et c'est le point de cette unité (audit de #20897, constat 1).
 *
 * `withoutPendingMessageRequests` (`MentionService`) n'a jamais porté ni
 * `isActive` ni `bannedAt` : elle juge TOUTE ligne `Participant` de la
 * conversation. Le premier jet de ce lot a déplacé la garde de son site d'appel
 * vers la loi — ce qui était juste — et l'a du même coup fait lire par
 * `scanLiveParticipants`, donc sous `PARTICIPATION_VIVANTE` : **la règle n'a pas
 * changé de prédicat, elle a changé de POPULATION LUE.**
 *
 * La population perdue n'était pas théorique. `messageRequestAt` n'est effacé
 * que par `messageRequests.ts`, dont le `where` exige `isActive: true` ; or
 * `delete-for-me.ts`, `leave.ts` et `participant-ban-core.ts` écrivent
 * `isActive: false` sans y toucher. Quelqu'un qui **se débarrasse** d'une
 * demande de message garde donc sa marque pour toujours, sur une ligne que
 * l'audience vivante ne voit plus — et son compte, lui, reste parfaitement
 * actif, donc sa room personnelle est peuplée.
 *
 * > **Déplacer une garde vers un site unique, c'est aussi changer ce qu'elle
 * > LIT.** La question à poser n'est pas seulement « le prédicat est-il le même
 * > ? » mais « la POPULATION sur laquelle il s'applique est-elle la même ? ».
 *
 * Une lecture tombée retient TOUS les candidats : c'est l'arbitrage de la garde
 * d'origine, dont le `catch` rendait `[]` — soit « personne ne passe ».
 */
async function pendingMentionRecipients(
  prisma: Pick<PrismaClient, 'participant'>,
  conversationId: string,
  candidateUserIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (candidateUserIds.length === 0) return new Set();
  try {
    const rows = await prisma.participant.findMany({
      where: { conversationId, userId: { in: [...candidateUserIds] }, messageRequestAt: { not: null } },
      select: { userId: true },
    });
    return new Set(rows.flatMap((row) => (row.userId == null ? [] : [row.userId])));
  } catch (error) {
    logger.warn('[mention-recipients] pending message request read failed — every named recipient withheld', {
      conversationId,
      error: error instanceof Error ? error.message : String(error),
    });
    return new Set(candidateUserIds);
  }
}

export async function withheldMentionRecipients(
  prisma: MentionRecipientPrisma,
  params: {
    /** La conversation, pour la lecture des demandes — qui ne passe pas par `rows`. */
    readonly conversationId: string;
    /** Les personnes NOMMÉES, en `User.id` : la borne des deux lectures. */
    readonly candidateUserIds: readonly string[];
    /** Les participations VIVANTES de ces personnes, déjà lues par l'appelant. */
    readonly rows: readonly MentionRecipientRow[];
    readonly now?: Date;
  },
): Promise<ReadonlySet<string>> {
  const { conversationId, candidateUserIds, rows } = params;
  const now = params.now ?? new Date();
  const admitted = await withoutDeadShareLinks(prisma, rows, now);
  // **La loi du lien juge des LIGNES ; la question posée ici porte sur une
  // PERSONNE.** Le schéma autorise plusieurs participations d'un même `User.id`
  // dans une conversation — sa clé unique est
  // `(conversationId, userId, sessionTokenHash)` — donc une personne peut
  // porter à la fois une ligne entrée par un lien ÉCHU et une appartenance
  // pleine. Retenir sur « UNE de ses lignes n'est pas admise » lui retirerait
  // sa mention à cause d'une ligne qu'elle n'utilise plus : un fail-closed sur
  // le chemin NOMINAL, c'est-à-dire la forme de défaut que ce dépôt paie le
  // plus cher. On admet donc dès qu'UNE ligne admet, et on retient quand
  // AUCUNE ne le fait.
  const admittedUserIds = new Set(
    admitted.flatMap((row) => (row.userId == null ? [] : [row.userId])),
  );

  const withheld = new Set<string>();
  for (const row of rows) {
    // Une participation sans compte n'est jamais NOMMÉE : elle n'a pas de
    // `User.id` à retenir, et l'y pousser fabriquerait une clé que personne ne
    // compare — une garde inerte, pas une garde stricte.
    if (row.userId == null) continue;
    if (!admittedUserIds.has(row.userId)) withheld.add(row.userId);
  }
  // **La DEMANDE en attente se lit à part, et la polarité est l'INVERSE de
  // celle du lien, délibérément.** Le lien ouvre un DROIT : on l'accorde dès
  // qu'une ligne l'accorde. La demande en attente est une RESTRICTION : on la
  // garde dès qu'une ligne la porte. Les deux sont des règles par PERSONNE, et
  // elles ne se composent pas dans le même sens parce qu'elles n'ont pas la
  // même nature — l'argument du lien (« retenir sur une seule ligne serait un
  // fail-closed nominal ») ne se transpose donc PAS ici, où le fail-closed est
  // précisément ce qu'on veut.
  const pending = await pendingMentionRecipients(prisma, conversationId, candidateUserIds);
  for (const userId of pending) withheld.add(userId);
  return withheld;
}

/** La surface Prisma de la LECTURE, distincte de celle de la loi. */
export type MentionRecipientLoadPrisma = Pick<PrismaClient, 'participant'>;

/**
 * Le plafond de la lecture — large, parce qu'il n'est pas la vraie borne.
 *
 * La vraie borne est la liste des NOMMÉS (`MAX_MENTIONS_PER_MESSAGE` de l'autre
 * côté). Celui-ci n'existe que pour le cas tordu d'une personne qui porte
 * PLUSIEURS participations dans la même conversation — ce que le schéma permet,
 * sa clé unique étant `(conversationId, userId, sessionTokenHash)` — et pour
 * passer par le site UNIQUE de la borne, de la sonde `cap + 1` et du verdict de
 * complétude (#20020). Une troncature rend `null`, donc RIEN : une lecture
 * tronquée pourrait faire disparaître la ligne au lien mort et ADMETTRE, ce qui
 * est le seul sens où ce défaut coûte quelque chose.
 */
export const MENTION_RECIPIENT_SCAN_CAP = 500;

/**
 * Les participations des seules personnes NOMMÉES — `null` si la lecture tombe.
 *
 * ─── Pourquoi la lecture est bornée par les NOMMÉS ──────────────────────────
 *
 * Le puits de notification tient ses lignes d'une lecture qu'il fait DÉJÀ (les
 * participants de la conversation) ; le puits socket n'a aucune lecture, et lui
 * faire relire la conversation entière ferait payer à chaque édition un fil de
 * mille personnes pour juger trois nommés. `MAX_MENTIONS_PER_MESSAGE` borne
 * l'autre côté : la lecture est donc EXACTE et bon marché, ce que l'issue
 * #20897 avait elle-même proposé.
 *
 * ─── `null` est une réponse, et elle ferme ──────────────────────────────────
 *
 * Une lecture tombée ne dit NI qui est retenu, NI qui est admis. L'appelant se
 * tait — le même arbitrage que `readership.kind === 'unknown'` prend au même
 * instant sur la même charge, et la raison est identique : un ensemble VIDE
 * transformerait une ignorance en affirmation (« personne n'est retenu »).
 *
 * Un nommé SANS participation vivante ne rend aucune ligne, donc n'est pas
 * retenu : c'est le régime de la portée `directory`, voulu et gelé par un
 * témoin (§ « Ce que ce module NE juge PAS »).
 */
export async function loadMentionRecipientRows(
  prisma: MentionRecipientLoadPrisma,
  conversationId: string,
  candidateUserIds: readonly string[],
  onError?: (error: unknown) => void,
): Promise<readonly MentionRecipientRow[] | null> {
  if (candidateUserIds.length === 0) return [];
  // Par le site UNIQUE de la borne (`scanLiveParticipants`), et non par un
  // `findMany` à la main : c'est lui qui porte la sonde `cap + 1`, le journal de
  // troncature et le verdict de complétude, et le cliquet `#20020` relève toute
  // lecture de cette question qui le contourne. Le rétrécissement passe par
  // `narrowing`, donc sous un `AND` : un appelant ne peut qu'ajouter une
  // conjonction, jamais écraser `isActive` ni l'`OR` de `bannedAt`.
  const scan = await scanLiveParticipants<MentionRecipientRow>(
    prisma,
    conversationId,
    { ...MENTION_RECIPIENT_SELECT },
    {
      scanLabel: 'mention-recipients',
      cap: MENTION_RECIPIENT_SCAN_CAP,
      narrowing: [{ userId: { in: [...candidateUserIds] } }],
      ...(onError ? { onError } : {}),
    },
  );
  return scan.complete ? scan.rows : null;
}
