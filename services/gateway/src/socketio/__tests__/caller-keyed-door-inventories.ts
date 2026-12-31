/**
 * **L'INVENTAIRE DES PORTES À CLÉ D'APPELANT** (#20155).
 *
 * Deux inventaires, et il ne faut jamais les fondre — c'est l'acquis de
 * #20091/#20100, repris ici parce qu'il vaut de toute famille de cliquet :
 *
 * - `PORTES_DELIBEREMENT_LARGES` — « ce site DOIT rester large », avec sa
 *   raison INSTRUITE ;
 * - `PORTES_MESUREES_NON_INSTRUITES` — « on ne sait pas encore ce que ce site
 *   décide », avec sa famille.
 *
 * > « Décidé large » et « pas encore instruit » ne sont pas la même phrase, et
 * > les confondre transforme une dette en autorisation — dans un inventaire
 * > unique, on lira toujours « décidé ».
 *
 * ## Les familles nomment une FORME, jamais un verdict
 *
 * C'est la précaution la plus importante de ce fichier, et elle vient d'une
 * mesure. Le balayage voit *une lecture singulière, keyée sur une identité
 * scalaire, dont la clause n'épelle pas la loi*. Il ne voit **pas** si cette
 * identité est celle de l'APPELANT : `id: authContext.participantId` et
 * `id: message.senderId` ont la même forme et ne posent pas la même question —
 * la première résout l'appelant, la seconde hydrate un TIERS pour le notifier.
 *
 * Un premier jeu d'étiquettes les avait fondues sous « résolution de
 * participant », ce qui se lisait comme un verdict (« ce sont des portes »)
 * alors que ce n'était qu'une forme. Les étiquettes décrivent donc ce qui est
 * LISIBLE, et la question qu'un site de cette liste pose reste entière :
 *
 * > **« Qui AUTORISE ce que cette clause rend ? »** — et il faut suivre la
 * > valeur jusqu'au site qui refuse. Une clause nue n'est pas une fuite : le
 * > `CLAUDE.md` de la passerelle le dit depuis #20183, où cette même question
 * > a mesuré FAUSSE l'affirmation portée sur `messages-send.ts`, dont la clause
 * > figure dans cette liste et dont l'autorisation vit en aval (#10440).
 *
 * ## Ce que la présence d'une ligne ici veut dire, et ne veut pas dire
 *
 * Elle veut dire : « cette lecture est keyée sur une identité et sa clause
 * n'épelle pas la participation vivante ». Elle ne veut PAS dire « défaut » —
 * et la valeur du cliquet n'est pas dans cette liste, elle est dans ce qui la
 * fait TOMBER : une porte NEUVE de cette forme force la question au lot qui
 * l'ajoute, au lieu de la lui laisser découvrir deux jours plus tard par un
 * audit (#20104, #20135, #20136, trois défauts de cette famille livrés en deux
 * jours).
 */
export type FamilleDePorte =
  /** `conversationId` + une identité : l'appartenance de quelqu'un à une conversation. */
  | 'clause-d-appartenance'
  /** `id: X` seul : une ligne nommée par sa clé primaire — appelant OU tiers, la forme ne le dit pas. */
  | 'clause-par-cle-primaire'
  /** Un fichier d'APPEL, qui a ses propres bornes de cycle de vie (`leftAt`). */
  | 'clause-d-appel'
  /** Une identité SANS conversation : la portée vient d'ailleurs, ou de nulle part. */
  | 'clause-par-utilisateur-sans-conversation'
  /**
   * Le fichier vit sous un chemin d'ADMINISTRATION — et c'est TOUT ce que
   * l'étiquette dit.
   *
   * Elle s'appelait `clause-admin` et se décrivait « lit une CIBLE et non
   * l'appelant » : un VERDICT, et précisément celui que l'en-tête de ce
   * fichier déclare illisible pour l'instrument. Le chemin est observable ; ce
   * que la lecture désigne ne l'est pas.
   */
  | 'clause-sous-surface-d-administration'
  /**
   * L'identité comparée EN CODE sur une liste de participants.
   *
   * Elle s'appelait `predicat-sans-loi` — un verdict, et tautologique : toute
   * entrée de `PORTES_MESUREES_NON_INSTRUITES` est nue par construction, donc
   * « sans loi » ne discriminait rien.
   */
  | 'predicat-d-identite-en-code'
  /**
   * Le même prédicat, mais sur `CallSession.participants` — une AUTRE TABLE
   * qui porte le même nom de relation.
   *
   * Le discriminant des prédicats s'ancre sur le NOM de propriété
   * (`participants.some(`), et `CallSession` partage ce nom — le `CLAUDE.md`
   * de la passerelle le dit déjà du cliquet des audiences (« une RELATION, que
   * `CallSession` partage »). Ces lignes sont des portes RÉELLES — l'une garde
   * l'accès à la TRANSCRIPTION d'un appel — mais la loi n'y porte pas sur la
   * ligne lue : elle porte sur le `participant` IMBRIQUÉ
   * (`p.participant?.userId`), donc sur la projection d'en face.
   *
   * Étiquetées à part plutôt qu'écartées : les écarter demanderait au balayage
   * de résoudre un type, et les fondre dans la famille voisine ferait croire
   * qu'un même resserrement les répare.
   */
  | 'predicat-sur-participants-d-appel';

export const PORTES_DELIBEREMENT_LARGES: ReadonlyMap<string, string> = new Map([
  [
    'routes/conversations/sharing-invite.ts#clause:id: verdict.participantId',
    "Aucun APPELANT : `POST …/invite` relit, par sa clé primaire, la ligne que `admitConversationMember` VIENT d'écrire pour la personne ajoutée (#4557) — l'identifiant sort du verdict de l'admission, jamais de la requête. La lecture n'autorise rien : l'appartenance de l'inviteur, son rang et l'entrée de la cible sont jugés en amont, et elle ne sert qu'à composer la réponse par `serializeConversationParticipant`.",
  ],
  [
    'services/conversations/salonWithdrawalReplay.ts#clause:id: participantId, isActive: true',
    "Aucun APPELANT : le rejeu horaire d'une fermeture de salon manquée (#20950, #21034) lit, par sa clé primaire, la ligne qu'il va refermer — l'identifiant vient du registre de la passerelle, jamais d'une requête. La lecture n'autorise rien : elle prend l'état d'avant, que la fermeture exige ensuite dans son `where`. Un banni-mais-actif y est précisément ce qu'on referme ; resserrer le laisserait actif.",
  ],
  [
    'services/conversations/salonWithdrawalReplay.ts#clause:id: missed.participantId, isActive: false, leftAt: closure.wrote.leftAt',
    "Aucun APPELANT : le même rejeu relit la ligne qu'il VIENT de refermer pour savoir si quelqu'un l'a réécrite depuis (#21034). Elle ne sert ni n'autorise rien ; une lecture qui lève répond « toujours fermée », et c'est la fin d'appartenance qui suit (fail-closed). La réouverture, elle, porte `unsetOrNull(bannedAt)` dans son propre `where`.",
  ],
  [
    'routes/conversations/utils/target-participant.ts#clause:conversationId, userId: key',
    "La CIBLE d'un geste de gestion, pas l'appelant — largeur instruite SUR PLACE depuis #10465 : « bannir quelqu'un déjà parti est un geste légitime (c'est ce qui l'empêche de revenir par un lien), et c'est l'appelant qui décide ce qu'il exige de l'état ». Resserrer rendrait un banni INTROUVABLE, donc impossible à débannir : la loi appliquée ici retirerait le seul geste qui le répare.",
  ],
  [
    'routes/conversations/utils/target-participant.ts#clause:conversationId, id: key',
    "La même lecture sous l'AUTRE colonne — un invité de lien n'a aucune ligne `User`, sa seule identité est son `Participant.id` (#10465). Même raison, et les deux doivent rester d'accord : resserrer une seule rendrait la cible atteignable sous une identité et pas sous l'autre.",
  ],
  [
    'services/messaging/arrivalFloor.ts#clause:id: participantId',
    "Aucune PORTE : le chemin de l'accusé a déjà admis ce participant quand il demande d'où partent ses accusés (#26466). La lecture ne sert rien et n'autorise rien, elle rend une BORNE. Resserrer ferait manquer la ligne d'un membre sorti entre-temps, donc rendrait « aucune borne » : l'accusé graverait toute l'histoire d'avant lui, plus LARGE que ce que la loi veut fermer.",
  ],
  [
    'services/official-agent/agentConversation.ts#clause:conversationId, userId: agentId, conversation: { type: \'direct\' }',
    "Aucun APPELANT : la clause nomme le COMPTE DE L'AGENT et dit seulement si cette conversation est un tête-à-tête avec lui (#24284). Elle sert à NE PAS mentionner, nourrir ni annoncer l'agent ailleurs, et n'ouvre rien : la réponse, elle, passe par l'accord de la personne et par la garde d'auteur du pont. Resserrer à la participation vivante ferait oublier à un échange quitté qu'il était celui de l'agent.",
  ],
  [
    'routes/conversation-encryption.ts#prédicat:(participant) => participant.userId === userId',
    "DÉJÀ INSTRUIT par l'inventaire FRÈRE, qui nomme `memberOf`. `audience-law-inventories.ts` porte `routes/conversation-encryption.ts#0` en `DELIBERATELY_WIDE` : « la lecture UNIQUE des trois routes de régime porte TROIS questions : une PORTE (`memberOf`), un REFUS par égalité exacte (`pairOfMembers` — un tête-à-tête chiffré reste à DEUX, #16188) et une AUDIENCE (`participantUserRooms`). Resserrer servirait la troisième et casserait la deuxième — sur le chemin que rien ne ramène en clair (#12949). C'est la famille de convergence #20093, et elle se tranche là, pas ici. » La CLAUSE doit donc rester large ; le correctif de la PORTE est la loi EN CODE dans `memberOf` (`participationEstVivante(p)`, le patron de `communities/core.ts:780`), jamais un resserrement de `REGIME_SELECT`. Suivi : #20254 pour le prédicat, #20093 pour la convergence de la clause. Reclasser cette ligne en « pas encore instruit » — ce que la première version de cet inventaire faisait — est exactement la confusion que ce fichier existe pour empêcher, prise par l'autre bout.",
  ],
  [
    'services/posts/postVisibility.ts#clause:userId: authorId, isActive: true, ...NOT_YET_ACCEPTED, conversation: ...',
    'INSTRUIT (#26885) : une ligne trouvée REFUSE. La clause cherche la demande de message que l’auteur n’a pas acceptée, ' +
      'et sa présence ferme la réaction à une story ; la restreindre à la participation vivante rouvrirait ce qu’elle ferme.',
  ],
]);

/**
 * **Les deux exemptions ANNONCÉES par #20155 ne sont PAS dans ce relevé, et
 * c'est une mesure, pas un oubli.**
 *
 * Le critère de fin demandait de porter « le créateur d'un groupe (#20100) » et
 * « le créateur d'un lien (#20135) » avec leur raison. Vérifié : aucune des
 * deux ne produit de clé ici, et chacune pour une raison DIFFÉRENTE — ce qui
 * dit quelque chose du périmètre de ce balayage, et pas du dépôt :
 *
 * - le **créateur d'un groupe** est cherché par son RANG (`role`), non par une
 *   identité : sa clause ne nomme personne, donc elle reste une AUDIENCE et
 *   vit dans l'inventaire de l'autre cliquet, à sa place ;
 * - le **créateur d'un lien** se reconnaît à `link.createdBy === userId` — une
 *   colonne de PROPRIÉTÉ sur une AUTRE table. Ni une clause de `Participant`,
 *   ni un prédicat sur une liste de participants : **c'est un troisième genre,
 *   que ce balayage ne couvre pas** (décision produit #20189).
 *
 * > Une exemption qu'on recopie d'une issue sans la confronter au relevé est
 * > une AFFIRMATION. La première version de ce fichier portait une clé
 * > inventée (`access-control.ts#clause:0`) qu'aucun balayage ne produit : un
 * > inventaire qui nomme une clé inexistante ne gèle rien, et se lit pourtant
 * > comme une décision instruite.
 */

/**
 * Mesurées, PAS instruites. Chaque ligne porte sa famille, qui nomme une
 * FORME — voir l'avertissement du haut de ce fichier.
 *
 * Suivi : #20155 (ce cliquet) ; les sites dont l'autorisation vit en aval
 * relèvent de la question du `CLAUDE.md` de la passerelle, pas d'un
 * resserrement mécanique.
 *
 * **Un site de cette liste a déjà son issue : #20254.**
 * `routes/conversation-encryption.ts#prédicat:0` — `REGIME_SELECT` charge ses
 * membres sous `where: { isActive: true }` nu, et `memberOf` les parcourt par
 * `participant.userId === userId` sans loi pour alimenter
 * `actorHasMinimumRole` sur les TROIS routes du régime de chiffrement : un
 * modérateur actif-et-banni agit encore sur le régime E2EE d'une conversation
 * dont il est exclu. Lot de cryptographie et de contrôle d'accès, donc audit
 * adversarial avant fusion (#9226) — pas un resserrement de passage.
 */
/**
 * Mesurées, PAS instruites. Chaque ligne porte sa famille, qui nomme une
 * FORME — voir l'avertissement du haut de ce fichier.
 *
 * Suivi : #20155 (ce cliquet) ; les sites dont l'autorisation vit en aval
 * relèvent de la question du `CLAUDE.md` de la passerelle, pas d'un
 * resserrement mécanique.
 *
 * **Un site de cette liste a déjà son issue : #20254.**
 * `routes/conversation-encryption.ts#prédicat:0` — `REGIME_SELECT` charge ses
 * membres sous `where: { isActive: true }` nu, et `memberOf` les parcourt par
 * `participant.userId === userId` sans loi pour alimenter
 * `actorHasMinimumRole` sur les TROIS routes du régime de chiffrement : un
 * modérateur actif-et-banni agit encore sur le régime E2EE d'une conversation
 * dont il est exclu. Lot de cryptographie et de contrôle d'accès, donc audit
 * adversarial avant fusion (#9226) — pas un resserrement de passage.
 */
export const PORTES_MESUREES_NON_INSTRUITES: ReadonlyMap<string, FamilleDePorte> = new Map([
  ['routes/admin/anonymous-users.ts#clause:id: participantId, type: \'anonymous\'', 'clause-sous-surface-d-administration'],
  ['routes/admin/conversation-settings-sovereign.ts#clause:conversationId: conversation.id, userId, isActive: true', 'clause-sous-surface-d-administration'],
  ['routes/admin/conversation-settings-sovereign.ts#clause:id: participant.id', 'clause-sous-surface-d-administration'],
  ['routes/admin/users.ts#prédicat:(p) => p.userId === userId', 'predicat-d-identite-en-code'],
  ['routes/attachments/metadata.ts#clause:conversationId, userId: authContext.userId, isActive: true,', 'clause-d-appartenance'],
  ['routes/attachments/metadata.ts#clause:conversationId: message.conversationId, userId: authContext.userId, i...', 'clause-d-appartenance'],
  ['routes/attachments/metadata.ts#clause:id: authContext.participantId [0]', 'clause-par-cle-primaire'],
  ['routes/attachments/metadata.ts#clause:id: authContext.participantId [1]', 'clause-par-cle-primaire'],
  ['routes/calls-consultation.ts#clause:conversationId, userId, isActive: true', 'clause-d-appel'],
  ['routes/calls-lifecycle.ts#clause:conversationId: call.conversationId, id: participantId, isActive: true', 'clause-d-appel'],
  ['routes/calls-lifecycle.ts#clause:conversationId: call.conversationId, userId, isActive: true [0]', 'clause-d-appel'],
  ['routes/calls-lifecycle.ts#clause:conversationId: call.conversationId, userId, isActive: true [1]', 'clause-d-appel'],
  ['routes/calls-lifecycle.ts#clause:conversationId: call.conversationId, userId: participantId, isActive:...', 'clause-d-appel'],
  ['routes/calls-lifecycle.ts#clause:userId, conversationId, isActive: true', 'clause-d-appel'],
  ['routes/calls-lifecycle.ts#clause:userId, conversationId: call.conversationId, isActive: true', 'clause-d-appel'],
  ['routes/conversation-encryption.ts#clause:userId: actorUserId, conversationId: conversation.id, isActive: true', 'clause-d-appartenance'],
  ['routes/conversations/core-lifecycle.ts#clause:conversationId: conversationId, userId: userId, isActive: true [0]', 'clause-d-appartenance'],
  ['routes/conversations/core-lifecycle.ts#clause:conversationId: conversationId, userId: userId, isActive: true [1]', 'clause-d-appartenance'],
  ['routes/conversations/delete-for-me.ts#clause:conversationId, userId, isActive: true', 'clause-d-appartenance'],
  ['routes/conversations/leave.ts#clause:conversationId: id, userId, isActive: true', 'clause-d-appartenance'],
  ['routes/conversations/link-admission-registered.ts#clause:id: entry.participantId', 'clause-par-cle-primaire'],
  ['routes/conversations/message-request.ts#clause:conversationId, userId, isActive: true', 'clause-d-appartenance'],
  ['routes/conversations/messages-advanced-edit.ts#clause:userId: userId, isActive: true', 'clause-par-utilisateur-sans-conversation'],
  ['routes/conversations/messages-list.ts#clause:id: authRequest.authContext.participantId', 'clause-par-cle-primaire'],
  ['routes/conversations/messages-list.ts#clause:userId, conversationId, isActive: true', 'clause-d-appartenance'],
  ['routes/conversations/messages-send.ts#clause:userId, conversationId, isActive: true', 'clause-d-appartenance'],
  ['routes/conversations/messages-view-once.ts#clause:conversationId: message.conversationId, userId, isActive: true', 'clause-d-appartenance'],
  ['routes/conversations/messages-view-once.ts#clause:id: authRequest.authContext.participantId, conversationId: message.co...', 'clause-d-appartenance'],
  ['routes/conversations/participant-ban-core.ts#clause:conversationId: id, userId: currentUserId, isActive: true [0]', 'clause-d-appartenance'],
  ['routes/conversations/participant-ban-core.ts#clause:conversationId: id, userId: currentUserId, isActive: true [1]', 'clause-d-appartenance'],
  ['routes/conversations/participant-removal.ts#clause:conversationId: conversationId, userId: currentUserId, isActive: true', 'clause-d-appartenance'],
  ['routes/conversations/participant-rights-core.ts#clause:id: participantId, conversationId, isActive: true', 'clause-d-appartenance'],
  ['routes/conversations/participant-role-core.ts#clause:conversationId: conversationId, userId: currentUserId, isActive: true', 'clause-d-appartenance'],
  ['routes/conversations/participant-role-core.ts#clause:id: participantId', 'clause-par-cle-primaire'],
  ['routes/conversations/participants-reads.ts#clause:id: participantId, conversationId', 'clause-d-appartenance'],
  ['routes/conversations/participants-writes.ts#clause:conversationId: conversationId, userId: currentUserId, isActive: true', 'clause-d-appartenance'],
  ['routes/conversations/readerParticipant.ts#clause:conversationId, userId: authContext.userId, isActive: true', 'clause-d-appartenance'],
  ['routes/conversations/reopen-direct.ts#prédicat:(p: any) => p.userId === userId', 'predicat-d-identite-en-code'],
  ['routes/conversations/restore-for-me.ts#clause:conversationId, userId', 'clause-d-appartenance'],
  ['routes/conversations/restore-for-me.ts#clause:id: participant.id', 'clause-par-cle-primaire'],
  ['routes/conversations/shared-translations.ts#clause:id: caller.id', 'clause-par-cle-primaire'],
  ['routes/conversations/utils/list-row-reader.ts#prédicat:(p) => (isGuest ? p.id === reader.viewerId : p.userId === reader.view...', 'predicat-d-identite-en-code'],
  ['routes/messages-reads.ts#clause:userId: userId, isActive: true', 'clause-par-utilisateur-sans-conversation'],
  ['routes/reports/target.ts#clause:conversationId, userId: qui.userId, isActive: true', 'clause-d-appartenance'],
  ['routes/reports/target.ts#clause:id: qui.participantId, conversationId, isActive: true', 'clause-d-appartenance'],
  ['routes/signal-protocol.ts#clause:userId, conversationId, isActive: true', 'clause-d-appartenance'],
  ['routes/signal-protocol.ts#clause:userId: recipientUserId, conversationId, isActive: true', 'clause-d-appartenance'],
  ['routes/tracking-links/creation.ts#clause:conversationId, userId, isActive: true', 'clause-d-appartenance'],
  ['routes/translation-non-blocking.ts#clause:userId: authContext.userId, conversationId: resolvedConversationId, i...', 'clause-d-appartenance'],
  ['routes/user-deletions.ts#clause:conversationId, userId, isActive: true,', 'clause-d-appartenance'],
  ['routes/user-deletions.ts#clause:userId, isActive: true', 'clause-par-utilisateur-sans-conversation'],
  ['services/CallService.ts#clause:conversationId, id: participantId, isActive: true', 'clause-d-appel'],
  ['services/CallService.ts#clause:conversationId: call.conversationId, id: participantId, ...(call.invi...', 'clause-d-appel'],
  ['services/CallService.ts#clause:userId: call.initiatorId, conversationId: call.conversationId [0]', 'clause-d-appel'],
  ['services/CallService.ts#clause:userId: call.initiatorId, conversationId: call.conversationId [1]', 'clause-d-appel'],
  ['services/CallService.ts#prédicat:(p) => p.participant?.userId === requestingUserId', 'predicat-sur-participants-d-appel'],
  ['services/EphemeralRecipientExpiryService.ts#clause:id: participantId', 'clause-par-cle-primaire'],
  ['services/InitService.ts#clause:conversationId: globalConversation.id, userId: adminUser.id', 'clause-d-appartenance'],
  ['services/InitService.ts#clause:conversationId: globalConversation.id, userId: bigbossUser.id', 'clause-d-appartenance'],
  ['services/MentionService.ts#clause:conversationId, userId, isActive: true', 'clause-d-appartenance'],
  ['services/MessageMediaConsumptionService.ts#clause:id: participantId', 'clause-par-cle-primaire'],
  ['services/MessageReadStatusService.ts#clause:id: participantId', 'clause-par-cle-primaire'],
  ['services/appearance/conversationAppearanceGuard.ts#clause:userId, conversationId, isActive: true', 'clause-d-appartenance'],
  ['services/attachments/attachmentUseAdmission.ts#clause:conversationId, userId, isActive: true', 'clause-d-appartenance'],
  ['services/attachments/uploaderIdentity.ts#clause:id: participantId', 'clause-par-cle-primaire'],
  ['services/attachments/uploaderIdentity.ts#clause:id: uploadedBy', 'clause-par-cle-primaire'],
  ['services/calls/callHistoryList.ts#clause:conversationId: call.conversationId, userId, isActive: true', 'clause-d-appel'],
  ['services/calls/callHistoryList.ts#clause:userId, isActive: true', 'clause-d-appel'],
  ['services/calls/callInvitation.ts#clause:conversationId: call.conversationId, userId: input.userId [0]', 'clause-d-appel'],
  ['services/calls/callInvitation.ts#clause:conversationId: call.conversationId, userId: input.userId [1]', 'clause-d-appel'],
  ['services/calls/callInvitation.ts#clause:conversationId: input.conversationId, userId: input.inviteeUserId', 'clause-d-appel'],
  ['services/calls/callInvitation.ts#clause:conversationId: input.conversationId, userId: input.inviterUserId, is...', 'clause-d-appel'],
  ['services/calls/callSessionReadAccess.ts#clause:conversationId: call.conversationId, userId', 'clause-d-appel'],
  ['services/calls/callSessionReadAccess.ts#clause:conversationId: call.conversationId, userId, isActive: true', 'clause-d-appel'],
  ['services/conversationPreferencesSync.ts#clause:userId, conversationId, isActive: true', 'clause-d-appartenance'],
  ['services/conversations/ensureGlobalConversationMembership.ts#clause:conversationId: globalConversation.id, userId: input.userId', 'clause-d-appartenance'],
  ['services/conversations/shareLinkArrivalAnnounce.ts#clause:id: params.participantId', 'clause-par-cle-primaire'],
  ['services/e2ee/key-access.ts#clause:userId: targetUserId, conversationId: { in: conversationIds }, isActi...', 'clause-d-appartenance'],
  ['services/e2ee/signal-conversation-admission.ts#clause:conversationId, userId, isActive: true', 'clause-d-appartenance'],
  ['services/external-conversation/open-external-conversation.ts#clause:userId, isActive: true', 'clause-par-utilisateur-sans-conversation'],
  ['services/message-translation/MessageTranslationService.ts#clause:id: attachment.message.senderId', 'clause-par-cle-primaire'],
  ['services/message-translation/MessageTranslationStore.ts#clause:id: senderId', 'clause-par-cle-primaire'],
  ['services/messaging/MessageProcessor.ts#clause:id: senderId', 'clause-par-cle-primaire'],
  ['services/messaging/MessageProcessor.ts#clause:id: senderParticipantId', 'clause-par-cle-primaire'],
  ['services/messaging/MessagingService.ts#clause:id: participantId', 'clause-par-cle-primaire'],
  ['services/messaging/MessagingService.ts#clause:userId, conversationId', 'clause-d-appartenance'],
  ['services/messaging/conversationWriteAdmission.ts#clause:id: params.senderParticipantId', 'clause-par-cle-primaire'],
  ['services/messaging/conversationWriteAdmission.ts#clause:id: senderParticipantId', 'clause-par-cle-primaire'],
  ['services/messaging/copyAttachments.ts#clause:id: params.requesterParticipantId', 'clause-par-cle-primaire'],
  ['services/messaging/e2eeSendAdmission.ts#clause:id: participantId', 'clause-par-cle-primaire'],
  ['services/messaging/ephemeralCountdown.ts#clause:id: participantId', 'clause-par-cle-primaire'],
  ['services/messaging/messageMentions.ts#clause:id: message.senderId', 'clause-par-cle-primaire'],
  ['services/messaging/messageNotificationFanOut.ts#clause:id: originalMessage.senderId', 'clause-par-cle-primaire'],
  ['services/messaging/messageNotificationFanOut.ts#clause:id: senderParticipantId', 'clause-par-cle-primaire'],
  ['services/messaging/messageReadAccess.ts#clause:id: participantId', 'clause-par-cle-primaire'],
  ['services/messaging/messageRequests.ts#clause:conversationId: params.conversationId, isActive: true, userId: params...', 'clause-d-appartenance'],
  ['services/messaging/messageRequests.ts#clause:conversationId: params.conversationId, userId: params.userId, isActiv...', 'clause-d-appartenance'],
  ['services/messaging/messageRequests.ts#clause:id: participantId', 'clause-par-cle-primaire'],
  ['services/messaging/storyReplyAdmission.ts#clause:conversationId: params.conversationId, userId: story.authorId, isActi...', 'clause-d-appartenance'],
  ['services/messaging/storyReplyAdmission.ts#clause:id: senderParticipantId', 'clause-par-cle-primaire'],
  ['services/messaging/voicemailAdmission.ts#clause:id: input.senderParticipantId', 'clause-par-cle-primaire'],
  ['services/notifications/reactionNotify.ts#clause:id', 'clause-par-cle-primaire'],
  ['services/posts/directContactVisibility.ts#clause:userId: b, isActive: true, conversationId: { in: aMemberships.map((m)...', 'clause-d-appartenance'],
  ['services/relations/messageInteractions.ts#prédicat:(p) => p.userId === sender && (p.messageRequestAt instanceof Date || ...', 'predicat-d-identite-en-code'],
  ['services/reports/reportedContentAuthor.ts#clause:id: senderId', 'clause-par-cle-primaire'],
  ['services/talkie/talkieGate.ts#clause:userId: b, isActive: true, conversationId: { in: mine.map((m) => m.co...', 'clause-d-appartenance'],
  ['services/unreadCountOfParticipant.ts#clause:conversationId, isActive: true, OR: [ { id: participantIdOrUserId }, ...', 'clause-d-appartenance'],
  ['services/voice-cloning-gate.ts#clause:id: participantId', 'clause-par-cle-primaire'],
  ['services/world/worldConversation.ts#clause:conversationId, userId: account.id', 'clause-d-appartenance'],
  ['services/world/worldParticipantCard.ts#clause:id: participantId, conversationId: world.id', 'clause-d-appartenance'],
  // #24282 — DÉMÉNAGÉE du manager avec la réaction de l'agent : l'auteur du message, à prévenir.
  ['socketio/agent-reaction-bridge.ts#clause:id: message.senderId', 'clause-par-cle-primaire'],
  ['socketio/MeeshySocketIOManager.ts#clause:id: userId', 'clause-par-cle-primaire'],
  ['socketio/agent-response-bridge.ts#clause:userId: response.asUserId, conversationId: response.conversationId, i...', 'clause-d-appartenance'],
  ['socketio/call-invite-events.ts#clause:conversationId: request.conversationId, userId: request.inviterUserId...', 'clause-d-appel'],
  ['socketio/call-invite-lifecycle.ts#clause:conversationId: invitation.conversationId, userId: invitation.invitee...', 'clause-d-appel'],
  // appels-12 (#26465) — la ligne a DÉMÉNAGÉ de `CallEventsHandler.ts`, où le balayage ne savait pas la juger (source
  // homonyme) : la participation à l'appel de `call:force-leave`, lue après la porte d'appartenance vivante.
  ['socketio/call-leave-events.ts#prédicat:(p) => p.participant?.userId === userId && !p.leftAt', 'predicat-sur-participants-d-appel'],
  ['socketio/handlers/ConversationHandler.ts#clause:conversationId: normalizedId, userId', 'clause-d-appartenance'],
  ['socketio/handlers/guestLinkWatch.ts#clause:id: guest.id', 'clause-par-cle-primaire'],
  // #24541 — la clause a DÉMÉNAGÉ, elle n'est pas neuve : `StatusHandler._resolveIdentity`
  // (budget de taille) l'a portée dans `typingIdentityCache`, `userId` renommé
  // `participantId`. Même famille, même lecture : l'identité d'un invité de lien.
  ['socketio/handlers/typingIdentityCache.ts#clause:id: participantId', 'clause-par-cle-primaire'],
  // #23885 — les deux clauses ont DÉMÉNAGÉ, elles ne sont pas neuves : l'extraction
  // de `LocationHandler._resolveParticipantId` (budget de taille, #4426) les a
  // portées ici telles quelles, `context` renommé `caller`. Même famille, même
  // raison : c'est la clause d'APPARTENANCE des trois verbes de position en
  // direct, et elle choisit sa COLONNE parce que `Participant.userId` est nul
  // pour un invité de lien.
  ['socketio/handlers/liveLocationCaller.ts#clause:id: caller.participantId, conversationId, isActive: true', 'clause-d-appartenance'],
  ['socketio/handlers/liveLocationCaller.ts#clause:userId: caller.userId, conversationId, isActive: true', 'clause-d-appartenance'],
  ['socketio/utils/participant-resolver.ts#clause:id: anonymousParticipantId, conversationId', 'clause-d-appartenance'],
  ['socketio/utils/participant-resolver.ts#clause:userId, conversationId', 'clause-d-appartenance'],
] as ReadonlyArray<readonly [string, FamilleDePorte]>);

/**
 * Ce que le balayage PUBLIE faute de savoir le juger — jamais de silence (#20091).
 *
 * `StatusHandler.ts#prédicat/source-introuvable:0` y est entré avec #20990, et
 * c'est un ÉCHANGE de visibilité qu'il faut dire au lieu de le laisser passer
 * pour une perte : le prédicat `(p) => p.userId === userId` tournait sur une
 * lecture `participant.findMany` ÉCRITE SUR PLACE, que ce balayage savait lire ;
 * il tourne désormais sur le retour de `scanActiveParticipants`, le site unique
 * de la borne — donc une source que ce balayage-ci ne sait plus suivre.
 *
 * Le site n'est pas devenu moins gardé, il a changé d'instrument : il a QUITTÉ
 * l'inventaire des clauses nues de `audience-law-inventories.ts` (sa décision y
 * a déménagé sur l'entrée `conversationAudienceRooms.ts#1`, dont il est le
 * second consommateur) et il a GAGNÉ la borne, la sonde `cap + 1`, le journal de
 * troncature et le verdict de complétude.
 *
 * **Un balayage qui perd un site de vue n'est pas la mesure de ce que ce site
 * garde.** Apprendre à celui-ci à traverser un appel partagé lui ferait rendre
 * des verts sur une intuition — ce que son propre doc-comment refuse. La
 * publication est donc la réponse juste, et sa raison vit ici.
 *
 * **Il en porte DEUX depuis #21083, et le second n'est pas un site de plus :
 * c'est le même, devenu une question à TROIS réponses.** Le prédicat unique
 * (`p.userId === userId`) écrasait « invité de lien, donc sans cercle » et « on
 * ne sait pas » sur un même `false`, et c'est l'ignorance qui héritait du
 * régime le plus permissif. La loi s'écrit maintenant en deux interrogations —
 * la colonne `userId`, puis la colonne `id` — dans `typerParticipationOf`, dont
 * le paramètre garde le nom `participants` PRÉCISÉMENT pour que ce balayage
 * continue de les voir : extraire une loi dans une unité nommée ne doit pas
 * coûter la visibilité qu'on avait sur elle.
 */
export const PORTES_NON_JUGEABLES_GELEES: ReadonlyArray<string> = [
  'routes/conversations/participant-rights-core.ts#clause/where-illisible:0',
  'routes/conversations/participants-reads.ts#clause/where-illisible:0',
  'routes/conversations/participants-reads.ts#clause/where-illisible:1',
  'routes/conversations/utils/list-activity.ts#clause/where-illisible:0',
  'routes/messages-reads.ts#clause/where-illisible:0',
  'routes/messages-reads.ts#clause/where-illisible:1',
  'routes/messages-writes.ts#clause/where-illisible:0',
  'routes/reactions.ts#clause/where-illisible:0',
  'services/MentionService.ts#clause/where-illisible:0',
  'services/MentionService.ts#prédicat/source-ambigue:0',
  'services/ReactionService.ts#prédicat/source-ambigue:0',
  'services/ReactionService.ts#prédicat/source-ambigue:1',
  'services/calls/callSessionReadAccess.ts#prédicat/source-introuvable:0',
  'services/historyFloor.ts#clause/where-illisible:0',
  'services/messaging/captureNoticeVisibility.ts#clause/where-illisible:0',
  'services/messaging/captureNoticeVisibility.ts#clause/where-illisible:1',
  'services/messaging/messageReadAccess.ts#clause/where-illisible:0',
  'services/shareLinkReadGate.ts#clause/where-illisible:0',
  'socketio/handlers/StatusHandler.ts#prédicat/source-introuvable:0',
  'socketio/handlers/StatusHandler.ts#prédicat/source-introuvable:1',
];
