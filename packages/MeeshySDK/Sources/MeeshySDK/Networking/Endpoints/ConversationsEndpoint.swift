// GÉNÉRÉ — ne pas éditer à la main.
//
// Source : services/gateway/route-manifest.json, via la MÊME dérivation que le
// catalogue TypeScript (packages/shared/api/build-catalog.ts). Régénérer après
// tout changement de route :
//
//   cd packages/shared && npm run ios-endpoints:generate
//
// Les politiques d'authentification et de réessai ne sont PAS ici : ce sont des
// décisions client, écrites à la main en redéfinition de `MeeshyEndpoint`.

import Foundation

public enum ConversationsEndpoint: MeeshyEndpoint, Sendable {
    case byConversationIdActiveCall(conversationId: String)
    case byConversationIdAttachments(conversationId: String)
    case byConversationIdClearHistory(conversationId: String)
    case byConversationIdEncryption(conversationId: String)
    case byConversationIdEncryptionStatus(conversationId: String)
    case byConversationIdLinks(conversationId: String)
    case byConversationIdMarkAsRead(conversationId: String)
    case byConversationIdMarkAsReceived(conversationId: String)
    case byConversationIdMessagesByMessageIdDeliveryReceipt(conversationId: String, messageId: String)
    case byConversationIdReadStatuses(conversationId: String)
    case byConversationIdReceipts(conversationId: String)
    case byConversationIdRestoreForMe(conversationId: String)
    case byId(id: String)
    case byIdAnalysis(id: String)
    case byIdCard(id: String)
    case byIdDeleteForMe(id: String)
    case byIdEngagement(id: String)
    case byIdExternalReport(id: String)
    case byIdInvite(id: String)
    case byIdLeave(id: String)
    case byIdMarkRead(id: String)
    case byIdMarkUnread(id: String)
    case byIdMessageRequestAccept(id: String)
    case byIdMessages(id: String)
    case byIdMessagesAfterReadConsume(id: String)
    case byIdMessagesByMessageId(id: String, messageId: String)
    case byIdMessagesByMessageIdConsume(id: String, messageId: String)
    case byIdMessagesByMessageIdPin(id: String, messageId: String)
    case byIdMessagesByMessageIdPoll(id: String, messageId: String)
    case byIdMessagesByMessageIdPollClose(id: String, messageId: String)
    case byIdMessagesByMessageIdPollVote(id: String, messageId: String)
    case byIdMessagesCapture(id: String)
    case byIdMessagesSearch(id: String)
    case byIdNewLink(id: String)
    case byIdObsolete(id: String)
    case byIdParticipants(id: String)
    case byIdParticipantsBanned(id: String)
    case byIdParticipantsByParticipantIdProfile(id: String, participantId: String)
    case byIdParticipantsByParticipantIdRights(id: String, participantId: String)
    case byIdParticipantsByParticipantKey(id: String, participantKey: String)
    case byIdParticipantsByUserId(id: String, userId: String)
    case byIdParticipantsByUserIdBan(id: String, userId: String)
    case byIdParticipantsByUserIdRole(id: String, userId: String)
    case byIdParticipantsByUserIdUnban(id: String, userId: String)
    case byIdPinnedMessages(id: String)
    case byIdPolls(id: String)
    case byIdReactions(id: String)
    case byIdSharedTranslations(id: String)
    case byIdStats(id: String)
    case byIdStatus(id: String)
    case byIdThreadsByMessageId(id: String, messageId: String)
    case checkIdentifierByIdentifier(identifier: String)
    case external
    case externalConsent
    case joinByLinkId(linkId: String)
    case root
    case search

    public var path: String {
        switch self {
        case .byConversationIdActiveCall(let conversationId): return "/api/v1/conversations/\(conversationId)/active-call"
        case .byConversationIdAttachments(let conversationId): return "/api/v1/conversations/\(conversationId)/attachments"
        case .byConversationIdClearHistory(let conversationId): return "/api/v1/conversations/\(conversationId)/clear-history"
        case .byConversationIdEncryption(let conversationId): return "/api/v1/conversations/\(conversationId)/encryption"
        case .byConversationIdEncryptionStatus(let conversationId): return "/api/v1/conversations/\(conversationId)/encryption-status"
        case .byConversationIdLinks(let conversationId): return "/api/v1/conversations/\(conversationId)/links"
        case .byConversationIdMarkAsRead(let conversationId): return "/api/v1/conversations/\(conversationId)/mark-as-read"
        case .byConversationIdMarkAsReceived(let conversationId): return "/api/v1/conversations/\(conversationId)/mark-as-received"
        case .byConversationIdMessagesByMessageIdDeliveryReceipt(let conversationId, let messageId): return "/api/v1/conversations/\(conversationId)/messages/\(messageId)/delivery-receipt"
        case .byConversationIdReadStatuses(let conversationId): return "/api/v1/conversations/\(conversationId)/read-statuses"
        case .byConversationIdReceipts(let conversationId): return "/api/v1/conversations/\(conversationId)/receipts"
        case .byConversationIdRestoreForMe(let conversationId): return "/api/v1/conversations/\(conversationId)/restore-for-me"
        case .byId(let id): return "/api/v1/conversations/\(id)"
        case .byIdAnalysis(let id): return "/api/v1/conversations/\(id)/analysis"
        case .byIdCard(let id): return "/api/v1/conversations/\(id)/card"
        case .byIdDeleteForMe(let id): return "/api/v1/conversations/\(id)/delete-for-me"
        case .byIdEngagement(let id): return "/api/v1/conversations/\(id)/engagement"
        case .byIdExternalReport(let id): return "/api/v1/conversations/\(id)/external/report"
        case .byIdInvite(let id): return "/api/v1/conversations/\(id)/invite"
        case .byIdLeave(let id): return "/api/v1/conversations/\(id)/leave"
        case .byIdMarkRead(let id): return "/api/v1/conversations/\(id)/mark-read"
        case .byIdMarkUnread(let id): return "/api/v1/conversations/\(id)/mark-unread"
        case .byIdMessageRequestAccept(let id): return "/api/v1/conversations/\(id)/message-request/accept"
        case .byIdMessages(let id): return "/api/v1/conversations/\(id)/messages"
        case .byIdMessagesAfterReadConsume(let id): return "/api/v1/conversations/\(id)/messages/after-read/consume"
        case .byIdMessagesByMessageId(let id, let messageId): return "/api/v1/conversations/\(id)/messages/\(messageId)"
        case .byIdMessagesByMessageIdConsume(let id, let messageId): return "/api/v1/conversations/\(id)/messages/\(messageId)/consume"
        case .byIdMessagesByMessageIdPin(let id, let messageId): return "/api/v1/conversations/\(id)/messages/\(messageId)/pin"
        case .byIdMessagesByMessageIdPoll(let id, let messageId): return "/api/v1/conversations/\(id)/messages/\(messageId)/poll"
        case .byIdMessagesByMessageIdPollClose(let id, let messageId): return "/api/v1/conversations/\(id)/messages/\(messageId)/poll/close"
        case .byIdMessagesByMessageIdPollVote(let id, let messageId): return "/api/v1/conversations/\(id)/messages/\(messageId)/poll/vote"
        case .byIdMessagesCapture(let id): return "/api/v1/conversations/\(id)/messages/capture"
        case .byIdMessagesSearch(let id): return "/api/v1/conversations/\(id)/messages/search"
        case .byIdNewLink(let id): return "/api/v1/conversations/\(id)/new-link"
        case .byIdObsolete(let id): return "/api/v1/conversations/\(id)/obsolete"
        case .byIdParticipants(let id): return "/api/v1/conversations/\(id)/participants"
        case .byIdParticipantsBanned(let id): return "/api/v1/conversations/\(id)/participants/banned"
        case .byIdParticipantsByParticipantIdProfile(let id, let participantId): return "/api/v1/conversations/\(id)/participants/\(participantId)/profile"
        case .byIdParticipantsByParticipantIdRights(let id, let participantId): return "/api/v1/conversations/\(id)/participants/\(participantId)/rights"
        case .byIdParticipantsByParticipantKey(let id, let participantKey): return "/api/v1/conversations/\(id)/participants/\(participantKey)"
        case .byIdParticipantsByUserId(let id, let userId): return "/api/v1/conversations/\(id)/participants/\(userId)"
        case .byIdParticipantsByUserIdBan(let id, let userId): return "/api/v1/conversations/\(id)/participants/\(userId)/ban"
        case .byIdParticipantsByUserIdRole(let id, let userId): return "/api/v1/conversations/\(id)/participants/\(userId)/role"
        case .byIdParticipantsByUserIdUnban(let id, let userId): return "/api/v1/conversations/\(id)/participants/\(userId)/unban"
        case .byIdPinnedMessages(let id): return "/api/v1/conversations/\(id)/pinned-messages"
        case .byIdPolls(let id): return "/api/v1/conversations/\(id)/polls"
        case .byIdReactions(let id): return "/api/v1/conversations/\(id)/reactions"
        case .byIdSharedTranslations(let id): return "/api/v1/conversations/\(id)/shared-translations"
        case .byIdStats(let id): return "/api/v1/conversations/\(id)/stats"
        case .byIdStatus(let id): return "/api/v1/conversations/\(id)/status"
        case .byIdThreadsByMessageId(let id, let messageId): return "/api/v1/conversations/\(id)/threads/\(messageId)"
        case .checkIdentifierByIdentifier(let identifier): return "/api/v1/conversations/check-identifier/\(identifier)"
        case .external: return "/api/v1/conversations/external"
        case .externalConsent: return "/api/v1/conversations/external/consent"
        case .joinByLinkId(let linkId): return "/api/v1/conversations/join/\(linkId)"
        case .root: return "/api/v1/conversations"
        case .search: return "/api/v1/conversations/search"
        }
    }
}
