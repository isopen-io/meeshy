import Foundation

// MARK: - Protocol

public protocol ReportServiceProviding: Sendable {
    func reportMessage(messageId: String, reportType: String, reason: String?) async throws
    func reportUser(userId: String, reportType: String, reason: String?) async throws
    /// #19609 — le signalement d'un profil avec les messages joints (10 au plus, identifiants serveur). Une liste vide
    /// envoie exactement le corps d'avant : une passerelle qui ignore le champ ne voit aucune différence.
    func reportUser(userId: String, reportType: String, reason: String?, attachedMessageIds: [String]) async throws
    func reportPost(postId: String, reportType: String, reason: String?) async throws
    func reportStory(storyId: String, reportType: String, reason: String?) async throws
    func reportComment(commentId: String, reportType: String, reason: String?) async throws
    func reportConversation(conversationId: String, reportType: String, reason: String?) async throws
    /// #21974 — une communauté, signalée depuis son détail. La passerelle ne l'accepte que de qui a pu l'atteindre
    /// (#21973) : un refus de lecture rend 404, sans dire si elle existe.
    func reportCommunity(communityId: String, reportType: String, reason: String?) async throws
}

public extension ReportServiceProviding {
    func reportUser(userId: String, reportType: String, reason: String?, attachedMessageIds: [String]) async throws {
        try await reportUser(userId: userId, reportType: reportType, reason: reason)
    }
}

/// Signaler un contenu est un geste ORDINAIRE (S2), pas un geste
/// d'administration (#4155).
///
/// Ces cinq appels visaient `/admin/reports` — la seule route d'administration
/// que l'app appelait. Toute règle d'infrastructure posée un jour sur le
/// préfixe `/admin` (liste blanche d'IP, WAF, journalisation renforcée) aurait
/// cassé le signalement sur les trois plateformes, sans que personne ne fasse
/// le lien. L'adresse dit désormais ce que le geste est.
///
/// `/admin/reports` reste servie en adaptateur mince le temps que les versions
/// déjà installées disparaissent.
public final class ReportService: ReportServiceProviding, Sendable {
    public static let shared = ReportService()
    private let api: APIClientProviding
    /// #10503 — un signalement ABOUTI d'un contenu social devient un signal
    /// négatif (`report_submit`, code du motif seul, jamais le texte libre).
    /// Un message ou une conversation : rien ne part.
    private let socialEvents: SocialEventsV2Hub

    init(api: APIClientProviding = APIClient.shared, socialEvents: SocialEventsV2Hub = .shared) {
        self.api = api
        self.socialEvents = socialEvents
    }

    private func emitReported(_ kind: SocialTargetKind, id: String, reportType: String) {
        socialEvents.emit(SocialInteractionEvents.negative(.reportSubmit, on: SocialTarget(kind: kind, id: id), reasonCode: reportType))
    }

    public func reportMessage(messageId: String, reportType: String, reason: String? = nil) async throws {
        let body = CreateReportBody(
            reportedType: "message",
            reportedEntityId: messageId,
            reportType: reportType,
            reason: reason
        )
        let _: APIResponse<ReportResponseData> = try await api.post(ReportsEndpoint.root, body: body)
    }

    public func reportUser(userId: String, reportType: String, reason: String? = nil) async throws {
        try await reportUser(userId: userId, reportType: reportType, reason: reason, attachedMessageIds: [])
    }

    public func reportUser(userId: String, reportType: String, reason: String?, attachedMessageIds: [String]) async throws {
        let attached = Array(attachedMessageIds.prefix(CreateReportBody.attachedMessagesLimit))
        let body = CreateReportBody(
            reportedType: "user",
            reportedEntityId: userId,
            reportType: reportType,
            reason: reason,
            attachedMessageIds: attached.isEmpty ? nil : attached
        )
        let _: APIResponse<ReportResponseData> = try await api.post(ReportsEndpoint.root, body: body)
        emitReported(.profile, id: userId, reportType: reportType)
    }

    public func reportPost(postId: String, reportType: String, reason: String? = nil) async throws {
        let body = CreateReportBody(
            reportedType: "post",
            reportedEntityId: postId,
            reportType: reportType,
            reason: reason
        )
        let _: APIResponse<ReportResponseData> = try await api.post(ReportsEndpoint.root, body: body)
        emitReported(.post, id: postId, reportType: reportType)
    }

    public func reportStory(storyId: String, reportType: String, reason: String? = nil) async throws {
        let body = CreateReportBody(
            reportedType: "story",
            reportedEntityId: storyId,
            reportType: reportType,
            reason: reason
        )
        let _: APIResponse<ReportResponseData> = try await api.post(ReportsEndpoint.root, body: body)
        emitReported(.story, id: storyId, reportType: reportType)
    }

    /// Un commentaire de post, de réel ou de story (#8709) — la passerelle le
    /// tient atteignable quand sa publication l'est.
    public func reportComment(commentId: String, reportType: String, reason: String? = nil) async throws {
        let body = CreateReportBody(
            reportedType: "comment",
            reportedEntityId: commentId,
            reportType: reportType,
            reason: reason
        )
        let _: APIResponse<ReportResponseData> = try await api.post(ReportsEndpoint.root, body: body)
        emitReported(.comment, id: commentId, reportType: reportType)
    }

    public func reportConversation(conversationId: String, reportType: String, reason: String? = nil) async throws {
        let body = CreateReportBody(
            reportedType: "conversation",
            reportedEntityId: conversationId,
            reportType: reportType,
            reason: reason
        )
        let _: APIResponse<ReportResponseData> = try await api.post(ReportsEndpoint.root, body: body)
    }

    /// Aucun signal social : une communauté n'est pas un contenu du fil.
    public func reportCommunity(communityId: String, reportType: String, reason: String? = nil) async throws {
        let body = CreateReportBody(
            reportedType: "community",
            reportedEntityId: communityId,
            reportType: reportType,
            reason: reason
        )
        let _: APIResponse<ReportResponseData> = try await api.post(ReportsEndpoint.root, body: body)
    }
}

struct CreateReportBody: Encodable {
    let reportedType: String
    let reportedEntityId: String
    let reportType: String
    let reason: String?
    /// #19609 — absent du corps quand rien n'est joint (`encodeIfPresent`).
    var attachedMessageIds: [String]? = nil

    static let attachedMessagesLimit = 10
}

public struct ReportResponseData: Decodable {
    public let id: String?
}
