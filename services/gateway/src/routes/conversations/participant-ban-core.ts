import type { PrismaClient } from '@meeshy/shared/prisma/client'
import { MemberRole } from '@meeshy/shared/types/role-types'
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events'
import { actorHasMinimumRole } from '@meeshy/shared/utils/conversation-authority';
import { resolveConversationId } from '../../utils/conversation-id-cache'
import { invalidateParticipantLookup } from '../../utils/participant-lookup-cache'
import { enhancedLogger } from '../../utils/logger-enhanced.js'
import { liftBanOnly, resolveBanWrite, resolveUnbanWrite } from '../../services/conversations/conversationBanState'
import { returningMemberRefusalFor } from '../../services/conversations/newMemberAdmission'
import { MEMBERSHIP_WITHHELD_CODES } from '@meeshy/shared/types/membership-withheld'
import {
  communityWithheld,
  conversationIsClosed,
  membershipWithheld,
  salonEntryWithheld,
  withheldByConversationClosedAfterWrite,
  type MembershipWithheld,
} from '../../services/conversations/unbanMembershipWithheld'
import { cutClearTalkieOnEndToEndReturn, pairsSealedBeforeReturn } from '../../services/conversations/endToEndReturnTalkieCut'
import { applyCommunityAdmission, loadSalonCommunity, planSalonEntry } from '../../services/conversations/communityMembershipSync'
import { checkSalonEntry, writeSalonAdmission } from '../../services/conversations/salonEntryConfirmation'
import { communityMemberAnnouncerOverIO } from '../../services/community-member-broadcast'
import { givenBackOnFailure, hostedCommunityAdmissionBudget } from '../../services/conversations/communitySalonAdmissionBudget'
import type { CommunityAdmissionBudget } from '../../services/conversations/memberAdmission'
import { emitConversationMemberCountEvent } from '../../socketio/emitConversationMemberCount'
import { withPlatformTitles } from '../../socketio/withPlatformTitles'
import { endConversationMembership } from '../../socketio/endConversationMembership'
import { resolveTargetParticipant, identifyTarget } from './utils/target-participant'
import { participantActionRefusal } from './utils/participant-authority'
import { accorder, refuser, type VerdictDeGeste } from './utils/participant-geste-verdict'
import type { PasserelleSocketDeConversation } from './utils/participant-geste-socket'
import { postConversationNotice, noticeActor, noticeDelivery } from '../../services/conversations/conversationNotice'
import { announceConversationLanguageChange } from '../../services/message-translation/conversationLanguageChanges'
import { noteConversationReturned } from '../../services/conversations/conversationReturned'
import { guestShareLinkId } from '../../services/shareLinkReadGate'
import { releaseAgentRoleFor } from '../../services/conversations/releaseAgentRole'

const logger = enhancedLogger.child({ module: 'ConversationBanCore' })

/**
 * **Les NOYAUX de `PATCH …/participants/:userId/ban` et `…/unban`** — extraits
 * de `ban.ts` le 2026-09-01 (#4713).
 *
 * Les deux gestes sont ici parce qu'ils partagent leur LOI (le plancher
 * `MODERATOR` puis `participantActionRefusal` au même rang — décision porteur
 * du 2026-08-29 : « on lève un bannissement qu'on aurait pu poser »), leur
 * résolution de cible sous les deux colonnes, et leur éventail. Les séparer en
 * deux fichiers aurait mis cette symétrie à la merci d'un correctif appliqué
 * d'un seul côté — exactement ce que l'asymétrie corrigée en août avait coûté.
 *
 * Le gestionnaire ne garde que le schéma, l'authentification et la traduction
 * du verdict — patron de `chargerPostsProches` (`routes/posts/nearby.ts`,
 * #4346). L'extraction est un DÉPLACEMENT : aucun ordre d'appel Prisma n'a
 * bougé, aucun message ni statut de refus n'a changé.
 *
 * **Aucun `try/catch` n'a été ajouté**, et c'est délibéré : les deux
 * gestionnaires d'origine n'en portaient pas, une exception y remontant au
 * gestionnaire d'erreurs de Fastify. En envelopper un ici changerait le CORPS
 * servi sur panne — ce qu'une extraction n'a pas à faire.
 */

export type DemandeDeBannissement = {
  readonly prisma: PrismaClient
  /** Le segment d'URL : un `Conversation.id` ou un identifiant lisible. */
  readonly conversationIdentifier: string
  /** Le segment d'URL de la CIBLE : un `User.id` **ou** un `Participant.id`. */
  readonly targetKey: string
  readonly currentUserId: string
  readonly platformRole: string | undefined
  readonly socketIO: PasserelleSocketDeConversation | null | undefined
  /** #20740 — le budget des ajouts que paie un retour dans la communauté ; par défaut celui du serveur posé. */
  readonly communityBudget?: CommunityAdmissionBudget | null
}

export type BannissementServi = {
  readonly participantId: string
  readonly userId: string | null
  readonly bannedAt: string
  readonly closedShareLinkId: string | null
}

/**
 * #23621, #23654 — pourquoi le bannissement est levé SANS rendre l'appartenance.
 * Le modérateur le lit au lieu de croire la personne réintégrée : `code` stable
 * (`@meeshy/shared/types/membership-withheld` ou le code d'origine du refus de
 * la paire), `message` lisible, `existingConversationId` quand la paire a ouvert
 * un autre tête-à-tête depuis, `retryAfter` quand le budget des ajouts est épuisé.
 */
export type AppartenanceRetenue = MembershipWithheld

export type LeveeServie = {
  readonly participantId: string
  readonly userId: string | null
  /** #23621 — l'appartenance a-t-elle été rendue ? Le même champ que l'événement `participant-unbanned`. */
  readonly membershipRestored: boolean
  /** Présent seulement quand une règle (conversation close, paire, communauté, budget, relecture) a retenu l'appartenance. */
  readonly membershipWithheld?: AppartenanceRetenue
}

/**
 * #23621 — ce que la levée sert EN PLUS de l'identité de la cible. Déclaré ici,
 * à côté de `LeveeServie`, et répandu dans les DEUX schémas de réponse (alias
 * `…/unban` et route fusionnée) : `fast-json-stringify` supprime en silence ce
 * qu'un schéma ne déclare pas.
 */
export const leveeServieResponseProperties = {
  membershipRestored: { type: 'boolean', description: 'Whether membership was given back along with the lifted ban' },
  membershipWithheld: {
    type: 'object',
    description: 'Why membership was NOT given back (closed conversation, pair rule, community refusal, addition budget, failed re-check); absent when nothing withheld it',
    properties: {
      code: { type: 'string' },
      message: { type: 'string' },
      existingConversationId: { type: 'string', description: 'The conversation the pair opened since, to open instead' },
      retryAfter: { type: 'integer', description: 'Seconds before retrying (COMMUNITY_ADDITION_BUDGET_EXCEEDED)' },
    },
  },
} as const

/** #23621 — une conversation close ou obsolète ne rend d'appartenance à personne (la levée n'est pas une réouverture). */
export const CONVERSATION_CLOSED_WITHHELD: AppartenanceRetenue = membershipWithheld(MEMBERSHIP_WITHHELD_CODES.CONVERSATION_CLOSED)

const retenue = (refus: AppartenanceRetenue): AppartenanceRetenue => ({
  code: refus.code,
  message: refus.message,
  ...(refus.existingConversationId ? { existingConversationId: refus.existingConversationId } : {}),
  ...(refus.retryAfter !== undefined ? { retryAfter: refus.retryAfter } : {}),
})

export async function bannirParticipant(
  demande: DemandeDeBannissement,
): Promise<VerdictDeGeste<BannissementServi>> {
  const { prisma, currentUserId, socketIO } = demande

  const id = await resolveConversationId(prisma, demande.conversationIdentifier) ?? demande.conversationIdentifier

  const currentParticipant = await prisma.participant.findFirst({
    where: { conversationId: id, userId: currentUserId, isActive: true },
    // `displayName` : le banneur est l'ACTEUR de l'avis de retrait (#7593).
    select: { id: true, role: true, displayName: true },
  })

  if (!currentParticipant) {
    return refuser(404, 'Vous ne participez pas à cette conversation')
  }

  const actor = {
    conversationRole: currentParticipant.role,
    platformRole: demande.platformRole,
  }

  // Le PLANCHER, opposé avant de chercher la cible. Il n'existait pas : la
  // seule comparaison était celle des rangs, si bien qu'un simple MEMBRE
  // bannissait toute ligne dont le rang était illisible (niveau 0) — une
  // graphie inconnue, une ligne héritée. Bannir est un geste de MODÉRATION ;
  // il exige le titre, puis la portée.
  if (!actorHasMinimumRole(actor, MemberRole.MODERATOR)) {
    return refuser(403, 'Vous n\'avez pas les droits pour bannir un participant')
  }

  // La cible se résout sous les DEUX colonnes. `:userId` porte un `User.id`
  // pour un membre inscrit, un `Participant.id` pour un visiteur venu par un
  // lien partagé — qui n'a aucune ligne `User`, donc qu'un filtre sur la
  // seule colonne `userId` ne trouvait jamais.
  //
  // `isActive` et `leftAt` sont lus, pas filtrés : la cible peut être un
  // ancien membre — bannir quelqu'un déjà parti est ce qui l'empêche de
  // revenir — et l'écriture ne doit alors pas réécrire la date de son départ.
  const targetParticipant = await resolveTargetParticipant(prisma, id, demande.targetKey)

  if (!targetParticipant) {
    return refuser(404, 'Participant introuvable')
  }

  if (targetParticipant.bannedAt !== null) {
    return refuser(400, 'Ce participant est déjà banni')
  }

  // L'acteur porte son rôle de PLATEFORME (#3941) ; la cible non — la
  // décision porteur dit ce qu'un administrateur peut FAIRE, pas ce qui
  // le protège. Au NIVEAU du créateur et jamais au-dessus, donc aucun
  // des deux ne bannit l'autre.
  //
  // La comparaison vit maintenant dans `participant-authority.ts`, d'où
  // `DELETE …/participants/:key` et `PATCH …/role` la lisent aussi : elle
  // était ÉCRITE ici, en clair, et les deux autres gestes s'en passaient.
  const refusal = participantActionRefusal({
    actor,
    targetRole: targetParticipant.role,
    floor: MemberRole.MODERATOR,
  })
  if (refusal) {
    return refuser(
      403,
      refusal === 'below-floor'
        ? 'Vous n\'avez pas les droits pour bannir un participant'
        : 'Vous ne pouvez pas bannir un participant de rang égal ou supérieur',
    )
  }

  const now = new Date()
  const ban = resolveBanWrite(targetParticipant, now)
  await prisma.participant.update({
    where: { id: targetParticipant.id },
    data: ban.data,
  })
  invalidateParticipantLookup(targetParticipant.id, id)
  if (targetParticipant.isActive) {
    announceConversationLanguageChange({ kind: 'departure', conversationId: id })
  }

  // #7593 — bannir un membre ACTIF le RETIRE : la liste des restants dit
  // « Demo a retiré Bob ». Bannir quelqu'un déjà parti ne sort personne.
  if (targetParticipant.isActive) {
    await postConversationNotice(
      { prisma, ...noticeDelivery(socketIO) },
      {
        conversationId: id,
        notice: {
          kind: 'member-removed',
          actor: noticeActor(currentParticipant),
          target: noticeActor({ id: targetParticipant.id, displayName: targetParticipant.displayName ?? '' }),
        },
      },
    )
  }

  // Bannir sort la personne ET ferme la porte par laquelle elle est entrée.
  // Sortir quelqu'un en laissant son lien ouvert ne protège de rien : il
  // suffit de le rouvrir pour revenir sous un autre pseudonyme, et un
  // visiteur sans compte n'a QUE ce chemin.
  //
  // Ce qui est fermé, c'est la PORTE, pas la salle : les personnes déjà
  // entrées par ce lien restent membres. Et il n'y a rien à fermer pour un
  // créateur ou un membre ajouté à la main, qui n'ont pas de `shareLinkId`.
  // Le lien se lit comme aux autres portes : la colonne d'abord, la session
  // embarquée en repli (#10465). La fermeture est bornée à CETTE conversation :
  // une ligne héritée dont la session nommerait le lien d'une autre ne donne
  // pas au modérateur d'ici le pouvoir de le fermer.
  // Bannir rend aussi le RÔLE D'AGENT qui parlait à sa place (#20208). Sans
  // ce retrait, la ligne survivait au bannissement et ne se périmait jamais —
  // `touchUserRoles` la rajeunissant chaque fois qu'elle SERT. La LECTURE est
  // fermée depuis #20111 : ce retrait ne garde donc rien de plus contre la
  // parole, il rend la place au vivier, la vérité à l'administration, et il
  // évite les scans à vide d'un fil dont tous les rôles sont des sortis.
  await releaseAgentRoleFor({ prisma, conversationId: id, userId: targetParticipant.userId })

  let closedShareLinkId: string | null = null
  const entryShareLinkId = guestShareLinkId(targetParticipant)
  if (entryShareLinkId) {
    try {
      const closed = await prisma.conversationShareLink.updateMany({
        where: { id: entryShareLinkId, conversationId: id },
        data: { isActive: false },
      })
      closedShareLinkId = closed.count > 0 ? entryShareLinkId : null
    } catch (linkError) {
      // Le bannissement, lui, est ÉCRIT. Un lien déjà supprimé ne doit pas
      // faire échouer le geste qui compte — mais il se dit, sans quoi
      // l'appelant croirait la porte fermée.
      logger.error('ban: share link close failed', linkError as Error)
    }
  }

  const io = socketIO?.getManager()?.getIO()

  const manager = socketIO?.getManager()
  if (io) {
    // Effectif APRÈS le bannissement, et rooms personnelles des membres
    // restants : la room de conversation seule n'atteignait pas l'écran de
    // LISTE, qui rend pourtant cet effectif.
    const remaining = await withPlatformTitles(prisma, await prisma.participant.findMany({
      where: { conversationId: id, isActive: true },
      // `role`, puis le rôle de plateforme : les deux titres qui ouvrent
      // l'effectif ENTIER (`canViewExactMemberCount`), que le fanout doit
      // connaître PAR DESTINATAIRE.
      select: { id: true, userId: true, role: true },
    }))

    // Le banni ferme la chaîne. La room de conversation ne l'atteint que
    // s'il a le FIL ouvert ; sur l'écran de liste — hors de cette room —
    // ses appareils gardaient une ligne que `GET /conversations` ne sert
    // plus, et qu'ils PERSISTENT, jusqu'au prochain delta (tombstone
    // `bannedAt`). Même écart, même correctif que `leave.ts` et que le
    // retrait par un admin (`participants.ts`).
    //
    // Vrai même quand `membershipEnded` est faux : bannir un ex-membre ne
    // retire aucune ligne de sa liste, il n'y en avait plus. Le retrait
    // côté client est idempotent, c'est ce qui permet de ne pas gater ici.
    const audience = [...remaining, { id: targetParticipant.id, userId: targetParticipant.userId }]
    emitConversationMemberCountEvent({
      io,
      conversationId: id,
      participants: audience,
      event: SERVER_EVENTS.CONVERSATION_PARTICIPANT_BANNED,
      payload: {
        conversationId: id,
        // `participantId` TOUJOURS, `userId` NUL sans compte — cf.
        // `identifyTarget`. Les clients retirent sur `participantId`.
        ...identifyTarget(targetParticipant),
        bannedBy: { id: currentUserId },
        bannedAt: now.toISOString(),
        ...(closedShareLinkId ? { closedShareLinkId } : {}),
        // Faux quand la cible avait déjà quitté : sans cette distinction, tout
        // client qui décrémente son compteur de membres sur cet événement le
        // décrémente pour quelqu'un qui n'y était plus. `memberCount`
        // ci-dessous rend ce raisonnement inutile pour qui le lit — le
        // drapeau reste pour les clients qui décomptent encore.
        membershipEnded: ban.membershipEnded,
      },
      memberCount: remaining.length,
    })

    // La fin d'appartenance, en un seul geste : `endConversationMembership`
    // éteint le partage de position que le banni tenait dans le fil AVANT de
    // sortir ses sockets de la room, parce que c'est par cette room que son
    // propre appareil apprend qu'il doit couper le GPS. Voir l'unité pour
    // l'ordre des trois et pourquoi il compte.
    //
    // Appelée même quand `membershipEnded` est faux : bannir un ex-membre
    // n'éteint rien qui vive (le départ l'a déjà fait), et l'extinction est
    // idempotente — c'est ce qui permet de ne pas gater ici, exactement comme
    // pour l'annonce ci-dessus.
    // Room personnelle : `userId ?? id` — un participant sans ligne `User` en
    // a une, nommée d'après son `Participant.id`.
    await endConversationMembership({
      io,
      manager,
      conversationId: id,
      userId: targetParticipant.userId ?? targetParticipant.id,
    })
  }

  return accorder({
    ...identifyTarget(targetParticipant),
    bannedAt: now.toISOString(),
    // Nommé plutôt que deviné : l'écran des liens doit pouvoir marquer CE
    // lien fermé sans relire toute la liste.
    closedShareLinkId,
  })
}

export async function leverBannissementDeParticipant(
  demande: DemandeDeBannissement,
): Promise<VerdictDeGeste<LeveeServie>> {
  const { prisma, currentUserId, socketIO } = demande

  const id = await resolveConversationId(prisma, demande.conversationIdentifier) ?? demande.conversationIdentifier

  const currentParticipant = await prisma.participant.findFirst({
    where: { conversationId: id, userId: currentUserId, isActive: true },
    select: { id: true, role: true, conversation: { select: { communityId: true, type: true, isActive: true, encryptionMode: true, encryptionEnabledAt: true, deletedAt: true } } },
  })

  if (!currentParticipant) {
    return refuser(404, 'Vous ne participez pas à cette conversation')
  }

  const actor = {
    conversationRole: currentParticipant.role,
    platformRole: demande.platformRole,
  }

  // ─── Décision produit du 2026-08-29 : lever un bannissement s'autorise
  // comme le poser ────────────────────────────────────────────────────────
  //
  // Cette porte exigeait `ADMIN` pendant que `/ban` se contentait d'un rang
  // supérieur à la cible. **Un modérateur posait donc un bannissement qu'il
  // ne pouvait pas lever** : la moitié destructrice du geste était à sa
  // portée, la moitié réparatrice non. Ce n'est pas une précaution, c'est un
  // piège — le seul recours de la personne bannie devenait de trouver un
  // administrateur, et le modérateur qui s'était trompé ne pouvait pas se
  // corriger lui-même.
  //
  // Tranché dans le sens qui SUPPRIME l'asymétrie sans retirer de pouvoir :
  // **on lève un bannissement qu'on aurait pu poser**, exactement. C'est la
  // règle des outils de modération du marché (une même permission couvre
  // ban et unban), et surtout elle n'élargit RIEN — toute personne qu'un
  // modérateur peut désormais débannir est une personne qu'il peut, dans la
  // seconde, bannir de nouveau. Le rang qu'il franchit ici, il le franchit
  // déjà dans l'autre sens.
  //
  // Conséquence assumée, et elle va dans le sens de la protection : un
  // ADMIN ne libère plus un ADMIN banni (rang égal). Seul le CRÉATEUR
  // pouvait bannir cet admin ; lui seul le relève. Une décision reste à la
  // main de qui avait l'autorité de la prendre.
  //
  // Le plancher est opposé AVANT la lecture de la cible : un simple membre
  // n'a rien à apprendre de l'existence d'un bannissement.
  if (!actorHasMinimumRole(actor, MemberRole.MODERATOR)) {
    return refuser(403, 'Vous n\'avez pas les droits pour lever un bannissement')
  }

  // Mêmes deux colonnes qu'au bannissement — sans quoi on saurait bannir un
  // visiteur sans compte et jamais le débannir.
  //
  // `leftAt` et `bannedAt` disent si le bannissement avait mis fin à une
  // appartenance ou frappé quelqu'un qui était déjà parti — cf.
  // `conversationBanState.ts`. Sans eux, débannir REND une appartenance que
  // le bannissement n'avait jamais prise.
  //
  // Le lien fermé par le bannissement n'est PAS rouvert : c'est une décision
  // séparée, qui se prend sur l'écran des liens. Rouvrir d'office
  // rétablirait une porte que l'hôte a peut-être fermée pour d'autres
  // raisons — et le débannissement ne rend que ce que le bannissement a pris
  // à CETTE personne.
  const resolved = await resolveTargetParticipant(prisma, id, demande.targetKey)
  const targetParticipant = resolved?.bannedAt ? resolved : null

  if (!targetParticipant) {
    return refuser(404, 'Participant banni introuvable')
  }

  // La MÊME loi que le bannissement, au mot près — c'est tout l'objet de la
  // décision ci-dessus.
  const unbanRefusal = participantActionRefusal({
    actor,
    targetRole: targetParticipant.role,
    floor: MemberRole.MODERATOR,
  })
  if (unbanRefusal) {
    return refuser(
      403,
      unbanRefusal === 'below-floor'
        ? 'Vous n\'avez pas les droits pour lever un bannissement'
        : 'Vous ne pouvez pas lever le bannissement d\'un participant de rang égal ou supérieur',
    )
  }

  // #16703 — rendre le salon, c'est y faire RENTRER : dans une communauté
  // privée, la loi de `planSalonEntry` décide, l'appelant étant celui qui
  // débannit. Refusé, le bannissement est levé quand même (la porte n'est
  // plus fermée par CE geste) mais l'appartenance n'est pas rendue.
  // #16188 (audit de #19080, E1) — rendre l'appartenance, c'est faire REVENIR :
  // dans un tête-à-tête chiffré de bout en bout, seul un membre de sa paire y
  // revient (`returningMemberRefusalFor`). Refusé, le bannissement est levé quand
  // même, l'appartenance n'est pas rendue — l'issue du refus d'une communauté.
  // #23621 — une conversation close ou obsolète ne rouvre pas par une levée de
  // bannissement : seule une action d'administration distincte la rouvre
  // (même règle que `restore-for-me`). Et ce qui retient l'appartenance se DIT.
  const unbanWrite = resolveUnbanWrite(targetParticipant)
  const closedRefusal = unbanWrite.membershipRestored && currentParticipant.conversation && conversationIsClosed(currentParticipant.conversation)
    ? CONVERSATION_CLOSED_WITHHELD
    : null
  const pairRefusal = unbanWrite.membershipRestored && !closedRefusal
    ? await returningMemberRefusalFor(prisma, {
        conversationId: id,
        conversation: currentParticipant.conversation,
        returningUserId: targetParticipant.userId,
        leftAt: targetParticipant.leftAt,
      })
    : null
  const ruleWithheld = closedRefusal ?? pairRefusal
  const proposedUnban = ruleWithheld ? liftBanOnly() : unbanWrite
  const community = proposedUnban.membershipRestored
    ? await loadSalonCommunity(prisma, { communityId: currentParticipant.conversation?.communityId, actorId: currentUserId })
    : null
  const communityAdmission = await planSalonEntry(
    prisma,
    community,
    targetParticipant.userId ? { kind: 'registered', userId: targetParticipant.userId } : { kind: 'guest' },
  )
  // #20740 — faire RENTRER dans la communauté quelqu'un qui l'a quittée (ou
  // qui n'en était plus) est un ajout sans accord : il paie le budget, et un
  // refus lève le bannissement sans rendre l'appartenance, comme un refus de
  // la communauté. Une cible restée membre n'entre pas : elle ne coûte rien.
  const budget = demande.communityBudget === undefined ? hostedCommunityAdmissionBudget() : demande.communityBudget
  const entersCommunity = communityAdmission.kind === 'admitted' && communityAdmission.creations.length + communityAdmission.reactivations.length > 0
  const spend = community && entersCommunity && budget ? await budget(currentUserId, communityAdmission) : null
  const throttled = spend !== null && !spend.verdict.allowed
  const communityRefusal = proposedUnban.membershipRestored ? communityWithheld(communityAdmission, throttled ? spend.verdict.retryAfter : null) : null
  const unban = communityRefusal ? liftBanOnly() : proposedUnban
  // #23572 — la paire se juge sur l'état d'AVANT l'écriture.
  const sealedBefore = unban.membershipRestored
    ? await pairsSealedBeforeReturn(prisma, { conversationId: id, conversation: currentParticipant.conversation, returningUserId: targetParticipant.userId })
    : undefined
  await givenBackOnFailure(throttled ? null : spend, prisma.participant.update({
    where: { id: targetParticipant.id },
    data: unban.data,
  }))
  // #23654 — une clôture commise entre la lecture et l'écriture ne laisse pas
  // l'appartenance rendue dans un fil clos : la conversation se relit juste
  // après l'écriture de la ligne, AVANT l'adhésion à la communauté — sans quoi
  // la cible entrait dans la communauté (annoncée, budget débité) pour un salon
  // qu'elle ne retrouve pas. La ligne se referme à son état d'avant et le débit
  // se rend.
  const closedAfterWrite = unban.membershipRestored
    ? await withheldByConversationClosedAfterWrite(prisma, { conversationId: id, participantId: targetParticipant.id, userId: targetParticipant.userId ?? null, leftAtBefore: targetParticipant.leftAt, now: new Date() })
    : null
  if (closedAfterWrite && spend && !throttled) await spend.rendre()
  // #20900 — une adhésion qui lève referme la ligne rendue (son `leftAt` d'avant) et rend le débit.
  // Le bannissement, lui, est déjà levé : la panne se rend comme un refus de la
  // communauté — sans quoi le geste répondait 500 sur un ban levé que plus rien
  // n'annonçait, et que le modérateur ne pouvait plus rejouer (aucune cible bannie).
  const salonEntry = community && targetParticipant.userId && !closedAfterWrite ? {
    community, admission: communityAdmission, userId: targetParticipant.userId, participantId: targetParticipant.id, conversationId: id, now: new Date(),
    withdrawTo: { leftAt: targetParticipant.leftAt },
  } : null
  const admissionFailed = salonEntry && communityAdmission.kind === 'admitted' && !throttled
    ? await givenBackOnFailure(spend, writeSalonAdmission(prisma, salonEntry, (guard) =>
        applyCommunityAdmission(prisma, guard.communityId, communityAdmission, communityMemberAnnouncerOverIO(prisma, socketIO?.getManager()?.getIO())))).then(
        () => false,
        (error: unknown) => { logger.error('unban: community admission failed, salon not given back', error as Error); return true },
      )
    : false
  // #20890 — un retrait de la communauté commis entre le verdict et l'écriture
  // ne laisse pas l'appartenance rendue : la ligne se referme, et le geste se
  // rend comme un refus de la communauté (bannissement levé, salon non rendu) :
  // la ligne retrouve son `leftAt` d'avant, celui que `liftBanOnly` aurait gardé.
  // #23654 — et chaque démenti dit SA cause : adhésion en panne, retrait, relecture illisible.
  const salonRefusal = unban.membershipRestored && salonEntry
    ? salonEntryWithheld(admissionFailed ? 'admission-failed' : await checkSalonEntry(prisma, salonEntry))
    : null
  const withheld = ruleWithheld ?? communityRefusal ?? closedAfterWrite ?? salonRefusal
  const served = salonRefusal || closedAfterWrite ? liftBanOnly() : unban
  invalidateParticipantLookup(targetParticipant.id, id)
  if (served.membershipRestored) {
    await noteConversationReturned(prisma, id)
    announceConversationLanguageChange({ kind: 'arrival', conversationId: id, language: targetParticipant.language, readerUserId: targetParticipant.userId })
    // #23438 — la paire redevient chiffrée pour la porte du talkie : sa voix en clair s'arrête.
    await cutClearTalkieOnEndToEndReturn(prisma, { conversationId: id, conversation: currentParticipant.conversation, returningUserId: targetParticipant.userId, sealedBefore })
  }

  const manager = socketIO?.getManager()
  const io = manager?.getIO()
  // Exact inverse of the ban eviction above: the ban pulled every socket of
  // this user out of `conversation:<id>`, and nothing puts them back until
  // they reconnect (AuthHandler._joinUserConversations) or their client
  // happens to emit `conversation:join`. Left un-rejoined, the unbanned user
  // is in the worst possible state — `connectedUsers` reports them ONLINE,
  // so every sender skips the offline delivery queue for them, while no live
  // room event reaches them: messages, reactions, edits and receipts sent
  // meanwhile are lost outright rather than replayed on reconnect (the
  // hazard AuthHandler documents when a room join fails).
  //
  // Awaited BEFORE the broadcast. Ce n'est PLUS ce qui garantit que la
  // cible apprenne sa réintégration — la diffusion chaîne désormais les
  // rooms personnelles des membres actifs, dont la sienne dès que
  // l'appartenance est restaurée. L'ordre reste : rebrancher d'abord, c'est
  // s'assurer qu'aucun événement de room émis entre les deux ne lui manque.
  // A join failure is logged, never fatal — the broadcast still goes out
  // for the remaining members.
  //
  // Conditionné à `membershipRestored` : quand le bannissement avait frappé
  // quelqu'un déjà parti, il n'y a aucune éviction à défaire, et rebrancher
  // ses sockets le ferait entrer dans une conversation qu'il avait quittée
  // de lui-même.
  if (manager && served.membershipRestored) {
    // Room personnelle : `userId ?? id`, comme partout ailleurs — un
    // participant sans ligne `User` a une room nommée d'après son
    // `Participant.id`.
    const targetRoomKey = targetParticipant.userId ?? targetParticipant.id
    try {
      await manager.joinUserToConversationRoom(targetRoomKey, id)
    } catch (err) {
      logger.error('Failed to re-join unbanned user to conversation room', {
        userId: targetRoomKey,
        conversationId: id,
        err,
      })
    }
  }

  if (io) {
    // Effectif APRÈS la levée : quand elle restaure l'appartenance, la
    // cible est de nouveau active et figure donc dans ce compte ET dans
    // l'audience — elle apprend ainsi son retour sur sa propre ligne de
    // liste, ce que la room de conversation ne pouvait pas lui dire.
    const remaining = await withPlatformTitles(prisma, await prisma.participant.findMany({
      where: { conversationId: id, isActive: true },
      // `role`, puis le rôle de plateforme : les deux titres qui ouvrent
      // l'effectif ENTIER (`canViewExactMemberCount`), que le fanout doit
      // connaître PAR DESTINATAIRE.
      select: { id: true, userId: true, role: true },
    }))

    emitConversationMemberCountEvent({
      io,
      conversationId: id,
      participants: remaining,
      event: SERVER_EVENTS.CONVERSATION_PARTICIPANT_UNBANNED,
      payload: {
        conversationId: id,
        // `participantId` TOUJOURS, `userId` NUL sans compte — cf.
        // `identifyTarget`.
        ...identifyTarget(targetParticipant),
        // Le bannissement est levé dans tous les cas ; l'appartenance, non.
        // Les compteurs de membres des clients suivent ce champ, pas
        // l'événement.
        membershipRestored: served.membershipRestored,
      },
      memberCount: remaining.length,
    })
  }

  return accorder({
    ...identifyTarget(targetParticipant),
    membershipRestored: served.membershipRestored,
    ...(withheld ? { membershipWithheld: retenue(withheld) } : {}),
  })
}
