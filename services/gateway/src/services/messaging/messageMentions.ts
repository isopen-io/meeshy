import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { MentionParticipant } from '@meeshy/shared/utils/mention-parser';
import { participationEstVivante } from '../../routes/conversations/utils/access-control';
import { MAX_MENTIONS_PER_MESSAGE } from '../../validation/mention-list.js';
import { protectedPreview } from '../notifications/notification-preview';
import { messageReadership, blockedReaderKeys } from '../../socketio/editedAudience';
import { deadReplyReaders, type SealedQuoteAudience } from '../../socketio/quotedEphemeralAudience';
import { MENTION_RECIPIENT_SELECT, withheldMentionRecipients } from './mentionRecipients';
import { departedAccountUserIds } from './departedAccounts';
import { PARTICIPATION_VIVANTE } from '../../routes/conversations/utils/access-control';

/**
 * Le masque servi quand la relecture des drapeaux ne conclut pas — message
 * introuvable ou lecture en échec. Fail-CLOSED : cf. `loadMessageProtection`.
 */
const PROTECTION_ON_UNKNOWN = { preview: '🔒 💬', locKey: 'notification.hidden_message' } as const;

/**
 * Le message tel que la résolution de mentions le lit. Structural et minimal :
 * les routes de lien de partage ne construisent pas un `Message` Prisma
 * complet, et rien ici n'a besoin de plus que ces trois champs.
 *
 * `senderId` est un `Participant.id` — c'est ce que la colonne `Message.senderId`
 * référence, et c'est donc tout ce que les quatre appelants tiennent. La
 * validation des permissions, elle, raisonne en `User.id` ; la traduction entre
 * les deux vit ICI (cf. `resolveSender`), une fois, plutôt que dans quatre
 * appelants qui auraient chacun l'occasion de l'oublier.
 */
export interface MentionTargetMessage {
  readonly id: string;
  readonly conversationId: string;
  readonly senderId: string;
  /**
   * Échéance du message, reportée sur la notification de mention : celle-ci
   * DÉSIGNE ce message et ne doit pas lui survivre. Optionnelle parce que les
   * transports d'édition ne construisent pas tous un `Message` Prisma complet
   * — absente, aucune échéance, le comportement d'avant.
   */
  readonly expiresAt?: Date | null;
}

/**
 * La seule surface Prisma que la résolution touche. `Pick<PrismaClient, …>`
 * plutôt qu'une interface maison, même raison que `FanOutPrisma` : les
 * délégués générés portent des surcharges que rien de recopié à la main ne
 * satisfait.
 */
/**
 * `conversationShareLink` n'est pas décoratif : la loi du plancher
 * d'historique le lit pour savoir si le lien d'entrée d'un participant
 * autorise l'historique (`editedAudience.ts` → `translationReaders`). Une
 * projection trop ÉTROITE rend la descente impossible EN AVAL sans qu'aucun
 * témoin ne rougisse — c'est la leçon du cycle 124, où dix-sept sites avaient
 * sauté la forme du `select` plutôt que l'appel.
 */
export type MentionPrisma = Pick<
  PrismaClient,
  'participant' | 'user' | 'message' | 'mention' | 'conversationShareLink' | 'userMessageDeletion'
>;

/**
 * L'identité UTILISATEUR derrière le participant expéditeur.
 *
 * `validateMentionPermissions` compare l'expéditeur aux `Participant.userId` des
 * membres — donc à des `User.id`. Lui passer le `Participant.id` que porte
 * `Message.senderId` compare deux espaces disjoints : l'inégalité est toujours
 * vraie, et la règle « on ne se mentionne pas soi-même » d'une conversation
 * directe ne se déclenche jamais.
 *
 * `userId: null` pour un expéditeur anonyme (aucun `User.id`) : il n'est aucun
 * des mentionnés, au pire une auto-mention passe, jamais un tiers rejeté.
 *
 * `OUTSIDER` (#14066) quand le participant expéditeur n'est pas une
 * participation VIVANTE de CETTE conversation — absent, parti, banni, d'une
 * autre conversation : un non-membre ne cite personne. C'est ici, et non dans
 * `validateMentionPermissions`, que l'anonyme se vérifie : seul son
 * `Participant.id` le désigne.
 *
 * Une lecture en ÉCHEC n'est PAS une réponse : elle LÈVE. Rendre `OUTSIDER`
 * ferait conclure à l'édition que plus personne n'est mentionné et détruirait
 * des mentions vivantes ; levée, elle laisse chaque appelant s'abstenir
 * (`UNRESOLVED`) — à l'envoi aucune mention, à l'édition rien de détruit.
 */
type SenderIdentity = { readonly kind: 'member'; readonly userId: string | null } | { readonly kind: 'outsider' };

const OUTSIDER: SenderIdentity = { kind: 'outsider' };

async function resolveSender(
  prisma: Pick<MentionPrisma, 'participant'>,
  message: MentionTargetMessage
): Promise<SenderIdentity> {
  const participant = await prisma.participant.findUnique({
    where: { id: message.senderId },
    select: { userId: true, isActive: true, bannedAt: true, conversationId: true },
  });
  if (!participant || !participationEstVivante(participant) || participant.conversationId !== message.conversationId) {
    return OUTSIDER;
  }
  return { kind: 'member', userId: participant.userId ?? null };
}

/**
 * Les quatre méthodes de `MentionService` que la résolution appelle, en
 * structural pour que le double de test soit trivial et pour qu'une route
 * n'ait pas à importer la classe entière.
 */
export interface MentionResolver {
  extractMentionsWithParticipants(content: string, participants: MentionParticipant[]): string[];
  resolveUsernames(usernames: string[]): Promise<Map<string, { id: string; username: string }>>;
  validateMentionPermissions(
    conversationId: string,
    mentionedUserIds: string[],
    senderId: string | null
  ): Promise<{ validUserIds: string[] }>;
  createMentions(messageId: string, mentionedUserIds: string[]): Promise<void>;
}

/** Ce que le cœur commun établit. Il n'écrit rien, donc il ne conclut rien. */
interface ComputedMentions {
  readonly validatedUserIds: readonly string[];
  readonly validatedUsernames: readonly string[];
}

export interface ResolvedMentions extends ComputedMentions {
  /**
   * Ceux qui n'étaient PAS déjà mentionnés — le seul lot qu'une notification
   * doit atteindre. À la création, c'est l'ensemble complet ; à l'édition, la
   * différence avec les lignes `Mention` déjà en base.
   *
   * Sans lui, chaque édition renotifie tous les mentionnés : dix corrections de
   * frappe valent dix pushes à quelqu'un déjà nommé au premier envoi.
   */
  readonly newlyMentionedUserIds: readonly string[];
  /**
   * `true` quand `validatedUsernames` DÉCRIT l'état du message — y compris
   * lorsqu'il est vide parce que plus rien n'y est mentionné.
   *
   * `false` quand rien n'a pu être établi : service absent, ensemble précédent
   * illisible, résolution en échec. La distinction n'est pas cosmétique — sans
   * elle, un appelant qui recopie `validatedUsernames` dans sa réponse et dans
   * sa diffusion socket rejoue au niveau du PAYLOAD l'effacement que l'unité
   * vient d'empêcher en base : le client cache le vide (`staleTime: Infinity`
   * côté web) et la mention disparaît quand même.
   */
  readonly reconciled: boolean;
}

const NOTHING: ComputedMentions = { validatedUserIds: [], validatedUsernames: [] };

/**
 * RIEN N'A PU ÊTRE ÉTABLI — distinct de `NOTHING`, qui dit « établi, et vide »
 * (#23587). C'est la même distinction que `reconciled`, portée un cran plus
 * bas : sans elle, une lecture en échec sortait sous un verdict établi, que
 * l'appelant recopie dans sa réponse et dans sa diffusion socket, où le client
 * le met en cache. À l'édition, elle faisait de TOUS les mentionnés des
 * partants — donc supprimait leurs lignes `Mention`.
 */
const UNESTABLISHED = 'unestablished' as const;

/** Rien à dire sur ce message : l'appelant garde ce que la base porte déjà. */
const UNRESOLVED: ResolvedMentions = { ...NOTHING, newlyMentionedUserIds: [], reconciled: false };

/** Établi, et vide : ce message ne nomme personne. */
const NO_MENTIONS: ResolvedMentions = { ...UNRESOLVED, reconciled: true };

/**
 * Ce que la lecture des mentionnables PEUT dire, et elle a deux réponses —
 * jamais une seule (#23587).
 *
 * Une liste VIDE est le cas nominal d'une conversation sans membre inscrit ;
 * une lecture EN ÉCHEC n'établit rien. Les deux rendaient `[]`, et le vide
 * d'une panne se lisait alors comme un fait.
 */
type MentionAudience =
  | { readonly kind: 'read'; readonly participants: MentionParticipant[] }
  | { readonly kind: 'unreadable' };

/**
 * Les participants inscrits d'une conversation, sous la forme que le parseur de
 * mentions attend (il résout `@Display Name` autant que `@username`).
 *
 * UNE LECTURE EN ÉCHEC NE DÉGRADE PLUS VERS LA LISTE VIDE (#23587). La raison
 * qui vivait ici — « perdre les mentions par nom d'affichage vaut mieux que
 * perdre le message » — décrivait une PERTE que le code ne faisait pas. Mesuré
 * sur la chaîne réelle : sans participants, `parseMentions('@Alice Dupont')`
 * rend `['@Alice']` (l'espace n'est pas un caractère de nom),
 * `extractMentionsWithParticipants` en retire le `@` et rend `['alice']`, et
 * `resolveUsernames` apparie ce handle au compte dont le username EST `alice`
 * — un membre DIFFÉRENT, qui reçoit la ligne `Mention`, le surlignage servi à
 * tout le fil, et la notification qui perce la sourdine. Avec la liste lisible,
 * la même phrase rend `['adupont']`. **Ce n'était donc pas une perte, c'était
 * une méprise**, et une méprise ne se rattrape pas comme une perte : l'auteur
 * peut renvoyer un message, il ne peut pas retirer la notification reçue par
 * quelqu'un qu'il n'a pas nommé.
 *
 * Le vide ne peut pas distinguer `@bob` (un handle) de `@Alice` (le premier mot
 * d'un nom d'affichage) — seule la liste le dirait, et c'est elle qui manque.
 * Le verdict est donc `unreadable`, et le calcul s'abstient.
 */
async function loadMentionParticipants(
  prisma: Pick<MentionPrisma, 'participant'>,
  conversationId: string,
  onError?: (error: unknown) => void
): Promise<MentionAudience> {
  try {
    const participants = await prisma.participant.findMany({
      where: { conversationId, isActive: true, type: 'user' },
      select: {
        userId: true,
        displayName: true,
        user: { select: { id: true, username: true, displayName: true } },
      },
    });

    return {
      kind: 'read',
      participants: participants
        .filter((p): p is typeof p & { user: NonNullable<typeof p.user> } => p.user !== null)
        .map((p) => ({
          userId: p.user.id,
          username: p.user.username,
          displayName: p.user.displayName ?? p.user.username,
        })),
    };
  } catch (error) {
    onError?.(error);
    return { kind: 'unreadable' };
  }
}

/**
 * Ce que TOUT message porteur d'un `@` doit à ceux qu'il nomme : une ligne
 * `Mention`, un `Message.validatedMentions` à jour, et le lot d'ids que
 * l'éventail de notifications transforme en push.
 *
 * Cette unité existe parce que l'obligation vivait dans une méthode PRIVÉE de
 * `MessageProcessor` (`processMentionsInDB` ← `handleMentionsAndNotifications`
 * ← `saveMessage`). Les deux routes de lien de partage contournent
 * `MessagingService.handleMessage`, donc `MessageProcessor` en entier : un
 * `@alice` envoyé par lien ne produisait AUCUNE ligne `Mention` (absent de
 * l'inbox `/mentions`), AUCUN `validatedMentions` (le web surligne depuis ce
 * champ — le texte restait brut) et AUCUNE notification de mention. Même
 * défaut et même remède que `broadcastLinkMessage`,
 * `runMessagePostSaveEffects`, `emitUnreadCountsToRecipients` et
 * `notifyMessageRecipients` : un point d'appel public que tout écrivain peut
 * atteindre.
 *
 * Le court-circuit vit ICI, pas chez l'appelant : un message sans `@` et sans
 * mention explicite ne doit coûter aucune requête, et c'est une garde qu'un
 * nouvel écrivain oublierait. Aucun appelant n'a à la reproduire.
 *
 * Best-effort de bout en bout — ne lève jamais. Une mention perdue ne doit pas
 * transformer un envoi réussi en 500 ; `onError` laisse l'appelant journaliser
 * dans le contexte de sa requête.
 *
 * Les usernames rendus sont ceux des ids RETENUS par la validation, jamais
 * l'extraction brute : `validatedMentions` est lu par le client pour surligner,
 * donc y laisser un mentionné rejeté surlignerait quelqu'un qui n'a reçu ni
 * ligne `Mention` ni notification.
 */
export async function resolveMessageMentions(params: MentionResolutionParams): Promise<ResolvedMentions> {
  const { prisma, mentionService, message, content, onError } = params;
  const explicit = params.explicitMentionedUserIds ?? [];

  if (!mentionService) return UNRESOLVED;
  if (explicit.length === 0 && !content.includes('@')) return NO_MENTIONS;

  try {
    const resolved = await computeValidatedMentions(params, mentionService, explicit);
    // #23587 — rien établi : on n'écrit rien et on ne CONCLUT rien. `NO_MENTIONS`
    // dirait « établi, ce message ne nomme personne », et l'appelant le
    // propagerait jusqu'au cache du client.
    if (resolved === UNESTABLISHED) return UNRESOLVED;
    if (resolved.validatedUserIds.length === 0) return NO_MENTIONS;

    await mentionService.createMentions(message.id, [...resolved.validatedUserIds]);
    await prisma.message.update({
      where: { id: message.id },
      data: { validatedMentions: [...resolved.validatedUsernames] },
    });

    // Un message neuf ne portait aucune ligne `Mention` : tous ses mentionnés
    // sont des entrants.
    return { ...resolved, newlyMentionedUserIds: resolved.validatedUserIds, reconciled: true };
  } catch (error) {
    onError?.(error);
    return UNRESOLVED;
  }
}

/**
 * La même résolution, mais pour un message qui en portait DÉJÀ : l'édition.
 *
 * Une édition n'est pas une re-création : elle RÉCONCILIE. Trois différences
 * avec `resolveMessageMentions`, et chacune répare un défaut distinct du bloc
 * qui vivait dans la route :
 *
 *  1. **Pas de court-circuit « pas de `@` ».** `validatedMentions` est toujours
 *     réécrit, même vide : un contenu édité qui ne nomme plus personne doit
 *     effacer le champ, là où une création sans `@` ne doit rien écrire.
 *  2. **On ne purge PAS pour recréer.** `Mention.mentionedAt` est l'axe de tri
 *     de l'inbox (`@@index([mentionedUserId, mentionedAt(sort: Desc)])`).
 *     Supprimer puis recréer la ligne d'un mentionné INCHANGÉ lui donne un
 *     horodatage neuf : une mention de trois jours remonte en tête parce que
 *     l'auteur a corrigé une faute de frappe. Seuls les partants sont
 *     supprimés, seuls les entrants sont créés.
 *  3. **`newlyMentionedUserIds` isole les entrants**, qui sont exactement le lot
 *     à notifier. Une purge en bloc détruit l'ensemble précédent et rend la
 *     question insoluble — c'est elle qui forçait à renotifier tout le monde.
 *
 * Ce qu'elle corrige, côté extraction : la route extrayait avec
 * `extractMentions` (handles bruts seulement) là où la création extrait avec
 * `extractMentionsWithParticipants` (qui résout aussi `@Display Name`). Éditer
 * un message contenant `@John Doe` DÉTRUISAIT donc la mention — ligne
 * supprimée, champ remis à `[]` — alors que rien n'avait changé pour elle.
 *
 * Ce qu'elle corrige, côté panne : la route purgeait les lignes AVANT de tenter
 * quoi que ce soit, et remettait `validatedMentions: []` sur service absent
 * comme sur simple exception. Une panne transitoire détruisait des mentions que
 * rien ne reconstruit — personne ne relit le texte après coup. Ici, tout écrit
 * vit dans le chemin de succès : si l'ensemble précédent est illisible ou si la
 * résolution lève, la base reste telle qu'elle était et `reconciled` vaut
 * `false` pour que l'appelant n'efface pas non plus son payload. Préserver une
 * mention périmée vaut mieux que détruire une mention vivante : la première
 * surligne quelqu'un de trop le temps d'une édition, la seconde ne revient
 * jamais.
 */
export async function replaceMessageMentions(params: MentionResolutionParams): Promise<ResolvedMentions> {
  const { prisma, mentionService, message, onError } = params;
  const explicit = params.explicitMentionedUserIds ?? [];

  // Sans service, rien n'est résolvable — donc rien n'est réconciliable. En
  // conclure que le message ne nomme plus personne effacerait les mentions d'un
  // texte qui les porte toujours.
  if (!mentionService) return UNRESOLVED;

  try {
    // L'ensemble précédent est la seule source de « qui est parti » et de « qui
    // est nouveau ». Sa lecture est DANS le try : en échec, la réconciliation
    // ne peut plus garantir qu'elle ne détruit rien, donc elle s'abstient.
    const previousUserIds = (
      await prisma.mention.findMany({
        where: { messageId: message.id },
        select: { mentionedUserId: true },
      })
    ).map((row) => row.mentionedUserId);

    const resolved = await computeValidatedMentions(params, mentionService, explicit);
    // #23587 — même abstention que pour l'ensemble précédent, dix lignes plus
    // haut, et que #14183 pour l'expéditeur : la réconciliation ne peut pas
    // garantir qu'elle ne détruit rien, donc elle ne touche à rien. Sans cette
    // ligne, un vide non établi faisait de TOUS les mentionnés des partants.
    if (resolved === UNESTABLISHED) return UNRESOLVED;

    const previous = new Set(previousUserIds);
    const retained = new Set(resolved.validatedUserIds);
    const departedUserIds = previousUserIds.filter((id) => !retained.has(id));
    const newlyMentionedUserIds = resolved.validatedUserIds.filter((id) => !previous.has(id));

    if (departedUserIds.length > 0) {
      await prisma.mention.deleteMany({
        where: { messageId: message.id, mentionedUserId: { in: departedUserIds } },
      });
    }

    // La garde du lot vide appartient à `createMentions`, qui la porte déjà.
    await mentionService.createMentions(message.id, newlyMentionedUserIds);

    await prisma.message.update({
      where: { id: message.id },
      data: { validatedMentions: [...resolved.validatedUsernames] },
    });

    return { ...resolved, newlyMentionedUserIds, reconciled: true };
  } catch (error) {
    onError?.(error);
    return UNRESOLVED;
  }
}

/**
 * Ce qu'une édition doit aux gens qu'elle vient de nommer : réconcilier les
 * lignes `Mention` ET prévenir les seuls entrants.
 *
 * Les deux moitiés vont ensemble et n'ont de sens qu'ensemble —
 * `newlyMentionedUserIds` n'existe que pour être notifié, et c'est la seule
 * chose que `replaceMessageMentions` produit sans la consommer. Les laisser
 * séparées, c'est ce qui a permis au chemin socket d'écrire le contenu édité
 * sans jamais toucher une mention : `message:edit` est le transport d'édition
 * PRIMAIRE, et il était le cinquième écrivain de la famille — le seul à n'en
 * appeler aucune des deux. Éditer « salut @alice » en « salut @bob » par socket
 * laissait Alice mentionnée en base et ne nommait jamais Bob, ni dans son inbox
 * `/mentions`, ni par notification, ni dans le `validatedMentions` que le web
 * relit pour surligner.
 *
 * Un seul point d'appel public, donc, plutôt que deux appels que le prochain
 * écrivain aurait la même occasion d'oublier à moitié.
 */
export async function reconcileEditedMentions(params: EditedMentionParams): Promise<ResolvedMentions> {
  const resolved = await replaceMessageMentions(params);
  await notifyNewlyMentioned(params, resolved.newlyMentionedUserIds);
  return resolved;
}

/**
 * Le seul lot qu'un push doit atteindre après une édition : les ENTRANTS.
 *
 * Les destinataires du premier envoi ont déjà été prévenus ; renotifier
 * l'ensemble complet ferait de dix corrections de frappe dix pushes pour
 * quelqu'un nommé une seule fois.
 *
 * Best-effort, comme tout le reste de l'unité : une notification perdue ne doit
 * pas défaire une réconciliation réussie. L'appel est donc APRÈS l'écriture, et
 * son échec ne remonte pas — `reconciled` continue de décrire la base.
 */
/**
 * Le masque de protection d'un message, ou `null` s'il n'en porte pas.
 *
 * Fail-CLOSED : une lecture en échec rend le masque le plus restrictif plutôt
 * que rien. C'est l'inverse de l'arbitrage habituel de cette unité (best-effort
 * partout ailleurs), et c'est délibéré — une notification perdue se rattrape,
 * un secret poussé non. Le pire cas est une bannière qui dit « un message »
 * sans son extrait.
 */
async function loadMessageProtection(
  prisma: MentionPrisma,
  messageId: string,
  onError?: (error: unknown) => void
): Promise<{ preview: string; locKey: string } | null> {
  try {
    const row = await prisma.message.findUnique({
      where: { id: messageId },
      select: {
        messageType: true, isEncrypted: true, isViewOnce: true,
        isBlurred: true, effectFlags: true, expiresAt: true, ephemeralDuration: true,
      },
    });
    if (!row) return PROTECTION_ON_UNKNOWN;
    return protectedPreview(row);
  } catch (error) {
    onError?.(error);
    return PROTECTION_ON_UNKNOWN;
  }
}

async function notifyNewlyMentioned(
  params: EditedMentionParams,
  newlyMentionedUserIds: readonly string[]
): Promise<void> {
  const { prisma, notificationService, message, content, editorUserId, onError } = params;
  if (newlyMentionedUserIds.length === 0 || !notificationService) return;
  // #26183 — morte pour ce nommé, ou audience illisible : la bannière porte le texte, elle ne part pas.
  const dead = deadReplyReaders(params.quote);
  if (dead === null) return;

  try {
    const [sender, conversation] = await Promise.all([
      prisma.user.findUnique({
        where: { id: editorUserId },
        select: { username: true, displayName: true, avatar: true },
      }),
      prisma.conversation.findUnique({
        where: { id: message.conversationId },
        // `messageRequestAt` n'est pas une colonne de plus pour le plaisir :
        // c'est ce qui rend la garde #14107 GRATUITE ici (#17074). La lecture
        // existait déjà ; il ne manquait que la colonne — et une projection
        // trop étroite rend une loi impossible en aval sans qu'aucun témoin ne
        // rougisse.
        // #20100 bis — la LOI, pas `isActive` nu, et c'est l'audit adversarial du
        // premier jet qui l'a mesuré. Ce relevé ne sert PAS que des exclusions :
        // il compose aussi le `memberIds` passé en 3e argument de
        // `createMentionNotificationsBatch`, dont le filtre interne
        // (`if (!memberIds.includes(userId)) return false`) est la porte
        // d'ADMISSION du lot de mentions. Et rien ne borne en amont :
        // `MentionService.validateMentionPermissions` épelle bien la loi — mais
        // seulement en portées `interlocutor` et `members`. En portée
        // `directory` (conversation `public`, `global`, `broadcast`) elle valide
        // « tout compte existant », sans filtre d'appartenance, et le dit sur
        // place. Un banni-mais-actif AJOUTÉ par une ÉDITION recevait donc une
        // bannière portant le texte édité, sur sa room `user:<id>` — la seule
        // qui lui reste.
        // #20897 — `id` et la projection du lien d'entrée en plus, et c'est
        // TOUT ce que la porte des liens coûte ici : la lecture existait déjà,
        // il ne manquait que les colonnes. Même mouvement que `messageRequestAt`
        // deux paragraphes plus haut, et même raison — une projection trop
        // étroite rend une loi impossible en aval sans qu'aucun témoin ne
        // rougisse.
        select: { participants: { where: { ...PARTICIPATION_VIVANTE }, select: { ...MENTION_RECIPIENT_SELECT, user: { select: { isActive: true, deletedAt: true } } } } },
      }),
    ]);
    if (!sender || !conversation) return;

    // Cycle 123 bis — le contenu ÉDITÉ d'un message PROTÉGÉ ne part pas vers un
    // ENTRANT. Ce sont des TIERS : éditer un message à vue unique pour y nommer
    // quelqu'un lui poussait le texte en clair sur son écran verrouillé, alors
    // que l'éventail d'envoi masque exactement ce texte.
    //
    // Les drapeaux se relisent ICI plutôt que de descendre par `params` : une
    // garde de confidentialité qui dépend du câblage de l'appelant échoue en
    // montrant PLUS, et les quatre transports d'édition ne construisent pas
    // tous un `Message` complet (`MentionTargetMessage` ne porte que
    // `expiresAt`). La lecture n'a lieu que lorsqu'il y a des entrants à
    // notifier, cas rare sur le chemin d'édition.
    const protection = await loadMessageProtection(prisma, message.id, onError);

    // Le PLANCHER D'HISTORIQUE, relu ICI pour la raison que le paragraphe
    // ci-dessus donne déjà : « une garde de confidentialité qui dépend du
    // câblage de l'appelant échoue en montrant PLUS ».
    //
    // `loadMessageProtection` couvre la vue unique, le flou, l'éphémère et le
    // chiffré — jamais le plancher. Un INSCRIT entré par un lien sans
    // historique recevait donc sur son écran verrouillé le texte intégral d'un
    // message écrit avant son arrivée, dès qu'une édition l'y nommait, pendant
    // que `GET …/messages` et `/sync` le lui refusent. Même raisonnement que le
    // cycle 123 bis au paragraphe précédent — « ce sont des TIERS » — sur la
    // dimension qu'il ne couvrait pas.
    //
    // Sur un message NEUF personne n'est sous plancher (son `createdAt` est
    // postérieur à tout plancher), donc la loi rend `{ kind: 'room' }` sans
    // restreindre : le chemin d'envoi ne paie qu'une requête qui ne rend rien.
    const readership = await messageReadership(prisma, message.conversationId, message.id, onError);
    // `'unknown'` ⇒ on ne sait NI qui est bloqué, NI qui est autorisé, et la
    // bannière est une sortie de CONTENU : elle se tait, comme `message:edited`
    // au même instant. Lire l'ensemble de clés au lieu du verdict rendait ici
    // un ensemble VIDE, donc poussait le texte à TOUS les nommés exactement
    // quand l'autre sortie se fermait — une ignorance collapsée en affirmation
    // (leçon `[]`-vs-`undefined`, cycle 116).
    if (readership.kind === 'unknown') return;
    const blocked = blockedReaderKeys(readership);

    // #17074 — une DEMANDE de message en attente ne sonne PAS, et l'édition
    // était la porte par laquelle elle sonnait quand même. La garde est posée
    // sur l'éventail d'ENVOI (`messageNotificationFanOut`) et sur l'événement
    // socket `mention:created` de cette même édition ; elle manquait à sa
    // NOTIFICATION — c'est-à-dire au seul des trois canaux qui perce la
    // sourdine, pousse un e-mail immédiat et fait PRÉ-ENREGISTRER le texte dans
    // la base locale de l'appareil (la NSE lit `content` sur le fil push).
    //
    // Un inconnu dont la demande n'est pas acceptée obtenait donc, en ÉDITANT
    // son message pour y ajouter `@cible`, exactement ce que le chemin d'envoi
    // venait de lui refuser.
    //
    // Le prédicat est PARTAGÉ avec l'éventail d'envoi (`pendingRequestUserIds`)
    // plutôt que reformulé : c'est la reformulation locale qui avait laissé
    // cette porte ouverte. Il est posé ICI et non chez l'appelant, pour la
    // raison que les deux paragraphes au-dessus donnent déjà — « une garde de
    // confidentialité qui dépend du câblage de l'appelant échoue en montrant
    // PLUS » — et parce que trois des quatre transports d'édition sont des
    // routes REST qui ne passent pas par le handler socket.
    // Les membres VIVANTS, une fois : la clause de la lecture les a déjà
    // bornés, et les deux usages d'en dessous doivent voir le MÊME ensemble.
    const memberUserIds = conversation.participants
      .map((participant) => participant.userId)
      .filter((userId): userId is string => userId !== null);

    // #20897 — la demande en attente ET la mort du lien d'entrée, par la loi
    // que le puits SOCKET applique désormais aussi (`mentionRecipients.ts`).
    // Elle remplace l'appel direct à `pendingRequestUserIds` : deux puits qui
    // partagent un sous-prédicat ont l'air de partager la règle, et c'est
    // précisément ce que le cycle 125 a mesuré de faux.
    //
    // Bornée aux seuls NOMMÉS, pour que la lecture des liens ne dépende pas de
    // la taille du fil : la loi juge les mêmes lignes, en moins grand nombre.
    const namedRows = conversation.participants.filter(
      (participant) => participant.userId !== null && newlyMentionedUserIds.includes(participant.userId),
    );
    const withheld = await withheldMentionRecipients(prisma, {
      conversationId: message.conversationId,
      candidateUserIds: newlyMentionedUserIds,
      rows: namedRows,
    });

    // #18910 — un compte supprimé ou désactivé reste membre après la purge : une édition ne le fait pas sonner.
    const departed = departedAccountUserIds(conversation.participants);

    // #20100 bis — l'APPARTENANCE VIVANTE est un critère d'admission ICI, et pas
    // seulement chez l'appelé. `createMentionNotificationsBatch` refuse déjà ce
    // qui n'est pas dans son 3e argument, donc le resserrement du `where`
    // ci-dessus suffit à fermer la fuite ; mais compter sur le filtre du
    // collaborateur, c'est la forme exacte de « une garde de confidentialité qui
    // dépend du câblage de l'appelant » — deux paragraphes plus haut, sur cette
    // même unité. Un banni-mais-actif validé en portée `directory` restait sinon
    // dans la liste REMISE, et la seule chose qui l'arrêtait vivait chez
    // quelqu'un d'autre.
    const liveMembers = new Set(memberUserIds);

    const admitted = newlyMentionedUserIds.filter(
      (userId) => liveMembers.has(userId) && !blocked.has(userId) && !dead.has(userId) && !withheld.has(userId) && !departed.has(userId)
    );
    if (admitted.length === 0) return;

    await notificationService.createMentionNotificationsBatch(
      [...admitted],
      {
        senderId: editorUserId,
        senderProfile: sender,
        messageContent: protection ? protection.preview : content,
        // Le masque du TEXTE ne suffit pas : sans base déclarée,
        // `createMentionNotification` retombe sur `message-content` et le
        // Prisme réinjecterait la TRADUCTION du même secret dans le corps.
        ...(protection ? { previewBasis: { kind: 'protected-placeholder' as const } } : {}),
        conversationId: message.conversationId,
        messageId: message.id,
        messageExpiresAt: message.expiresAt ?? null,
      },
      memberUserIds
    );
  } catch (error) {
    onError?.(error);
  }
}

/**
 * Le seul créateur que la notification de mention appelle, en structural pour
 * la même raison que `MentionResolver` : le double de test reste trivial et
 * l'unité n'importe pas `NotificationService` en entier.
 */
export interface MentionNotifier {
  createMentionNotificationsBatch(
    mentionedUserIds: string[],
    commonData: {
      senderId: string;
      senderProfile?: { username: string; displayName: string | null; avatar: string | null };
      messageContent: string;
      conversationId: string;
      messageId: string;
      messageExpiresAt?: Date | null;
    },
    memberIds: string[]
  ): Promise<unknown>;
}

interface MentionResolutionParams {
  prisma: MentionPrisma;
  mentionService: MentionResolver | null | undefined;
  message: MentionTargetMessage;
  content: string;
  /** Mentions déjà désignées par le client, en `User.id` — court-circuite l'extraction. */
  explicitMentionedUserIds?: readonly string[];
  onError?: (error: unknown) => void;
}

export interface EditedMentionParams extends MentionResolutionParams {
  /**
   * L'audience de ce que le message CITE (#26183), chargée AVANT cet appel : la
   * bannière d'un ENTRANT porte le texte modifié. Requis ; `NO_SEALED_QUOTE`
   * pour un message qui ne cite rien.
   */
  quote: SealedQuoteAudience;
  /** La liste des membres à notifier se lit sur la conversation. */
  prisma: MentionPrisma & Pick<PrismaClient, 'conversation'>;
  notificationService: MentionNotifier | null | undefined;
  /**
   * L'AUTEUR de l'édition, en `User.id`. C'est lui que la notification nomme,
   * et c'est contre lui que `createMentionNotificationsBatch` filtre l'auto-
   * mention — pas contre `message.senderId`, qui est un `Participant.id`.
   */
  editorUserId: string;
}

/**
 * Le cœur commun : de quoi le contenu parle, qui a le droit d'être nommé.
 * N'écrit RIEN — les deux exports décident de ce qu'ils persistent, parce que
 * c'est précisément là qu'ils diffèrent.
 */
async function computeValidatedMentions(
  params: MentionResolutionParams,
  mentionService: MentionResolver,
  explicit: readonly string[]
): Promise<ComputedMentions | typeof UNESTABLISHED> {
  const { prisma, message, content, onError } = params;

  const usernameByUserId = new Map<string, string>();
  let candidateUserIds: string[] = [];

  if (explicit.length > 0) {
    // Le plafond est celui de l'AUTRE source de la même donnée : l'extraction
    // depuis le contenu tronque à `MAX_MENTIONS_PER_MESSAGE` sur ses deux sites
    // (`MentionService`). La liste explicite n'était bornée nulle part — écart
    // sans conséquence tant qu'elle n'était honorée que par REST, et une entrée
    // non bornée de plus le jour où le transport socket la déclare.
    //
    // Elle TRONQUE, comme l'extraction, plutôt que de rejeter l'envoi : les
    // deux sources décrivent la même intention, et un message ne doit pas
    // échouer pour avoir nommé trop de monde là où l'autre chemin se contente
    // d'en retenir cinquante.
    // DÉDOUBLONNÉE AVANT la troncature (#17073) : l'autre source de la même
    // donnée — l'extraction depuis le contenu — passe par une carte
    // `username → user`, donc elle ne peut pas porter deux fois la même
    // personne. La liste explicite, elle, pouvait : `slice(0, 50)` bornait
    // alors cinquante COPIES au lieu de cinquante personnes, et une charge
    // `[victime ×50]` consommait tout le plafond pour un seul destinataire.
    // Le plafond compte des PERSONNES, comme son nom le dit.
    candidateUserIds = [...new Set(explicit)].slice(0, MAX_MENTIONS_PER_MESSAGE);
  } else {
    const audience = await loadMentionParticipants(prisma, message.conversationId, onError);
    // #23587 — une liste illisible n'établit rien, et surtout elle ne se
    // déguise pas en « personne à nommer » : extraite sans elle, `@Alice
    // Dupont` devient le membre dont le username est `alice`.
    if (audience.kind === 'unreadable') return UNESTABLISHED;
    const extracted = mentionService.extractMentionsWithParticipants(content, audience.participants);
    if (extracted.length === 0) return NOTHING;

    const userMap = await mentionService.resolveUsernames(extracted);
    for (const [username, user] of userMap.entries()) {
      usernameByUserId.set(user.id, username);
    }
    candidateUserIds = Array.from(usernameByUserId.keys());
  }

  if (candidateUserIds.length === 0) return NOTHING;

  const sender = await resolveSender(prisma, message);
  if (sender.kind === 'outsider') return NOTHING;

  const { validUserIds } = await mentionService.validateMentionPermissions(
    message.conversationId,
    candidateUserIds,
    sender.userId
  );
  if (validUserIds.length === 0) return NOTHING;

  if (explicit.length > 0) {
    const users = await prisma.user.findMany({
      where: { id: { in: validUserIds } },
      select: { id: true, username: true },
    });
    for (const user of users) usernameByUserId.set(user.id, user.username);
  }

  const validatedUsernames = validUserIds
    .map((id) => usernameByUserId.get(id))
    .filter((username): username is string => username !== undefined);

  return { validatedUserIds: validUserIds, validatedUsernames };
}
