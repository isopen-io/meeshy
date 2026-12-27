/**
 * LA LIGNE DE LISTE, composée depuis ce que la page sait déjà. Aucune lecture ici : la même entrée rend la même ligne,
 * à `GET /conversations` comme à `GET /sync?conversationRow=list` (#26660).
 *
 * L'ordre des clés compte : l'ETag signe le JSON de la ligne.
 */
import { generateDefaultConversationTitle } from '@meeshy/shared/utils/conversation-helpers';
import { listRankFromColumns } from '@meeshy/shared/utils/conversation-list-rank';
import { inheritedEphemeralExpiresAt } from '@meeshy/shared/utils/ephemeral-countdown';
import { presentMemberCount } from '@meeshy/shared/utils/member-visibility';
import { participantAccountClosure, participantActivity, resolveParticipantAvatar, resolveParticipantDisplayName } from '@meeshy/shared/utils/participant-helpers';
import { accountIdentityVersion, authorProfileDecor } from '../../../services/appearance/authorProfileDecor';
import { participantProfileDecor } from '../../../services/appearance/profileDecor';
import { memberCountServedToViewer, membersServedToViewer } from '../../../services/guests/guestMemberVisibility';
import { withoutRequestFields } from '../../../services/messaging/messageRequests';
import { viewOnceConsumptionKey } from '../../../services/messaging/readViewOnceConsumption';
import { servePostReplyCitation } from '../../../services/messaging/servedPostReply';
import { startupPackIndex } from '../../../services/packs/PackIndex';
import { presenceFor } from '../../users/presence-gate';
import type { ConversationListPreviewSender, ConversationListRow } from '../core-selects';
import { projectReadCursorBoundary } from '../read-cursor-projection';
import { servedListRowRestriction } from '../viewerWriteRestriction';
import { isPreviewWithheld, resolvePreviewProtection } from './last-message-nature';
import { buildLastMessagePreviewTranslations } from './last-message-preview';
import { projectListLastMessageBody } from './list-last-message-body';
import type { ListRowFacts } from './list-row-facts';
import { seesExactMemberCount } from './list-row-reader';

type Member = ConversationListRow['participants'][number];
type Preview = ConversationListRow['messages'][number];

/**
 * Un membre tel que ce lecteur le voit. Les connexions vivantes priment sur la colonne `isOnline`, et la loi d'accès
 * prime sur les deux. La bannière de profil n'est levée qu'en tête-à-tête : ailleurs, le client l'ignore.
 */
function projectMember(member: Member, isDirect: boolean, { reader, presence }: ListRowFacts) {
  const liveOnline = reader.presenceChecker?.isOnline(member.userId ?? member.id);
  const visible = presenceFor(presence.viewer, presence.visibility, member.userId);
  const profileDecor = participantProfileDecor(startupPackIndex(), member.user);
  const activity = participantActivity(member);
  return {
    ...withoutRequestFields(member),
    ...(profileDecor === undefined ? {} : { profileDecor }),
    ...participantAccountClosure(member),
    banner: isDirect ? (member.user?.banner ?? null) : null,
    isOnline: visible.showOnline ? (liveOnline ?? activity.isOnline) : false,
    lastActiveAt: visible.showLastSeenTimestamp ? activity.lastActiveAt : null,
    user: member.userId
      ? {
          ...member.user,
          isOnline: visible.showOnline ? (liveOnline ?? member.user?.isOnline) : false,
          lastActiveAt: visible.showLastSeenTimestamp ? member.user?.lastActiveAt : null,
          ...accountIdentityVersion(member.user),
        }
      : null,
  };
}

/** Un tête-à-tête n'a pas de titre obligatoire : le client y résout le nom de l'interlocuteur. */
function titleOf(row: ConversationListRow, members: readonly ReturnType<typeof projectMember>[], viewerId: string): string | null {
  if (row.type === 'direct') return row.title || null;
  if (row.title && row.title.trim() !== '') return row.title;
  return generateDefaultConversationTitle(
    members.map((member) => ({
      id: member.userId ?? undefined,
      displayName: member.user?.displayName ?? undefined,
      username: member.user?.username,
      firstName: member.user?.firstName,
      lastName: member.user?.lastName,
    })),
    viewerId,
  );
}

/**
 * #6111, #7545 — la protection de l'aperçu, par le prédicat du socket, avec l'échéance servie à CE lecteur : elle
 * gouverne le contenu, sa carte du Prisme et sa langue d'origine d'un seul verdict.
 */
function previewGuard(preview: Preview | undefined, { servedExpiry, quotedDeaths }: ListRowFacts) {
  if (!preview) return { protection: null, servedExpiresAt: undefined };
  const own = servedExpiry.has(preview.id) ? servedExpiry.get(preview.id) ?? null : undefined;
  const quotedDeathAt = quotedDeaths.get(preview.id) ?? null;
  const servedExpiresAt = quotedDeathAt ? inheritedEphemeralExpiresAt([own, quotedDeathAt]) : own;
  return { protection: resolvePreviewProtection({ ...preview, servedExpiresAt, quotedDeathAt }), servedExpiresAt };
}

/**
 * #10945 — l'expéditeur d'aperçu part SANS sa jointure `user` : elle porte la colonne brute `equippedAvatarRing`, déjà
 * résolue en `profileDecor`, et ne doit pas dépendre du sérialiseur pour être retenue.
 */
function withoutNestedUser<T extends { readonly user?: unknown }>(sender: T): Omit<T, 'user'> {
  const { user: _user, ...rest } = sender;
  return rest;
}

function projectSender(sender: ConversationListPreviewSender | null, { reader, presence }: ListRowFacts) {
  if (!sender) return null;
  const liveOnline = reader.presenceChecker?.isOnline(sender.userId ?? sender.id);
  const visible = presenceFor(presence.viewer, presence.visibility, sender.userId);
  return {
    ...withoutNestedUser(sender),
    username: sender.user?.username ?? sender.username ?? null,
    firstName: sender.user?.firstName ?? null,
    lastName: sender.user?.lastName ?? null,
    displayName: resolveParticipantDisplayName(sender),
    avatar: resolveParticipantAvatar(sender),
    isOnline: visible.showOnline ? (liveOnline ?? sender.user?.isOnline ?? sender.isOnline ?? null) : false,
    lastActiveAt: visible.showLastSeenTimestamp ? (sender.user?.lastActiveAt ?? sender.lastActiveAt ?? null) : null,
    ...authorProfileDecor(sender.user),
    ...accountIdentityVersion(sender.user),
  };
}

function projectLastMessage(row: ConversationListRow, guard: ReturnType<typeof previewGuard>, facts: ListRowFacts) {
  const [preview] = row.messages;
  if (!preview) return null;
  const message = facts.namedCallPreviews.get(preview.id) ?? preview;
  const participantId = facts.seats.participantIdIn(row.id);
  return {
    ...servePostReplyCitation(projectListLastMessageBody(message, {
      ...guard,
      viewOnceConsumed: participantId !== undefined
        && facts.viewOnceConsumed.has(viewOnceConsumptionKey({ messageId: message.id, participantId })),
    }), facts.withdrawnCitations),
    sender: projectSender(message.sender as ConversationListPreviewSender | null, facts),
  };
}

/**
 * Le Prisme de la ligne, au niveau CONVERSATION : la carte `{ langue: aperçu }` n'a pas la forme de
 * `Message.translations`. Un aperçu retenu n'en laisse rien partir.
 */
function projectPreview(row: ConversationListRow, facts: ListRowFacts) {
  const [preview] = row.messages;
  const guard = previewGuard(preview, facts);
  const withheld = isPreviewWithheld(guard.protection);
  return {
    lastMessageOriginalLanguage: withheld ? null : (preview?.originalLanguage ?? null),
    lastMessageTranslations: withheld ? null : buildLastMessagePreviewTranslations({
      translations: preview?.translations,
      originalLanguage: preview?.originalLanguage,
      viewerLanguages: facts.languages,
    }),
    lastMessage: projectLastMessage(row, guard, facts),
  };
}

/** Ce que le lecteur EST et a LU dans la conversation. Une valeur inconnue est absente, jamais fabriquée (REV-4). */
function projectReaderState(row: ConversationListRow, facts: ListRowFacts) {
  const standing = facts.standings.get(row.id);
  const activity = facts.activity.get(row.id);
  const bridge = facts.bridges.get(row.id)?.bridge;
  const engagement = facts.engagements.get(row.id);
  return {
    unreadCount: facts.unreadCounts.get(row.id) || 0,
    listRankAt: listRankFromColumns(row)?.toISOString() ?? null,
    lastReaction: activity?.lastReaction ?? null,
    activeCall: activity?.activeCall ?? null,
    ...(bridge ? { bridge } : {}),
    ...projectReadCursorBoundary(standing ? facts.cursors.get(standing.participantId) : undefined),
    currentUserRole: standing?.role || null,
    currentUserJoinedAt: standing?.joinedAt || null,
    messageRequest: standing?.request ?? null,
    viewerCapabilities: facts.capabilitiesOf(facts.reader.viewerId, row.id),
    ...(engagement ? { viewerEngagement: engagement } : {}),
  };
}

export function projectListRow(row: ConversationListRow, facts: ListRowFacts) {
  const { reader } = facts;
  // Ni l'agrégat ni la ligne BRUTE du dernier message ne quittent la composition : le sérialiseur n'a pas à les retenir.
  const { _count: activeMembers, messages: _messages, ...columns } = row;
  const members = row.participants.slice(0, 5).map((member) => projectMember(member, row.type === 'direct', facts));
  return {
    ...columns,
    ...servedListRowRestriction({
      conversationType: row.type,
      birthDate: facts.birthDate,
      now: facts.now,
      userPreferences: row.userPreferences,
    }),
    ...memberCountServedToViewer(presentMemberCount(activeMembers.participants, {
      viewerSeesExactCount: seesExactMemberCount(reader)(row.id),
    }), reader.authContext),
    participants: membersServedToViewer(members, reader.authContext),
    title: titleOf(row, members, reader.viewerId),
    ...projectPreview(row, facts),
    ...projectReaderState(row, facts),
  };
}
