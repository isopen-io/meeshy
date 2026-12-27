import Foundation

/// Un accusé, écrit par la porte unique `POST /conversations/:id/receipts`, et par l'ancien alias devant une
/// passerelle qui ne la sert pas (#26650). Le 404 de la ROUTE fait le repli ; celui de la CONVERSATION, disparue,
/// remonte à l'appelant comme avant.
///
/// La réponse porte `unreadCount` sans horloge : une ligne rejouée tard ferait reculer un compteur que la socket a
/// déjà avancé. Il n'est donc pas lu ; `conversation:unread-updated` et la liste restent les sources du badge.
public struct ConversationReceiptWriter: Sendable {

    public enum Kind: String, Encodable, Sendable {
        case read
        case received
    }

    private struct TypedReceipt<Detail: Encodable>: Encodable {
        let type: Kind
        let detail: Detail?

        private enum CodingKeys: String, CodingKey { case type }

        func encode(to encoder: any Encoder) throws {
            try detail?.encode(to: encoder)
            var container = encoder.container(keyedBy: CodingKeys.self)
            try container.encode(type, forKey: .type)
        }
    }

    private struct NoDetail: Encodable {}

    private let api: any APIClientProviding
    private let capabilities: GatewayCapabilityMemory
    private let origin: @Sendable () -> String

    public init(
        api: any APIClientProviding = APIClient.shared,
        capabilities: GatewayCapabilityMemory = .shared,
        origin: @escaping @Sendable () -> String = { GatewayCapabilityMemory.currentOrigin }
    ) {
        self.api = api
        self.capabilities = capabilities
        self.origin = origin
    }

    public func write(_ kind: Kind, conversationId: String) async throws {
        try await write(kind, conversationId: conversationId, detail: Optional<NoDetail>.none)
    }

    /// `detail` : ce qui a réellement été vu (`messageIds`, langues, `caughtUpToMessageId`). `nil` : la fenêtre, le
    /// seul sens qu'un enregistrement non informé puisse porter.
    public func write<Detail: Encodable>(_ kind: Kind, conversationId: String, detail: Detail?) async throws {
        let encoder = MeeshyCoders.encoder(.api)
        let typed = try encoder.encode(TypedReceipt(type: kind, detail: detail))
        let untyped = try detail.map { try encoder.encode($0) }
        let server = origin()
        guard capabilities.isOffered(.receipts, origin: server) else {
            return try await post(Self.alias(of: kind, conversationId: conversationId), body: untyped)
        }
        do {
            try await post(.byConversationIdReceipts(conversationId: conversationId), body: typed)
        } catch where GatewayRouteAbsence.isRouteAbsent(error) {
            capabilities.learnAbsence(of: .receipts, origin: server)
            try await post(Self.alias(of: kind, conversationId: conversationId), body: untyped)
        }
    }

    private static func alias(of kind: Kind, conversationId: String) -> ConversationsEndpoint {
        switch kind {
        case .read: return .byIdMarkRead(id: conversationId)
        case .received: return .byConversationIdMarkAsReceived(conversationId: conversationId)
        }
    }

    /// `data` change de forme d'une porte à l'autre : `SimpleAPIResponse` n'en lit aucune.
    private func post(_ endpoint: ConversationsEndpoint, body: Data?) async throws {
        let _: SimpleAPIResponse = try await api.request(endpoint, method: "POST", body: body, queryItems: nil)
    }
}
