import Foundation

/// Une réponse dont une partie peut voyager en EN-TÊTE (#26655).
///
/// Une page inchangée est servie en 304 : `URLSession` rejoue alors le corps gardé, et avec lui l'identifiant de page
/// d'AVANT. Celui de la page demandée ne peut plus venir que de l'en-tête, qui l'emporte sur le corps.
protocol ServedHeaderReading {
    func reading(header: (String) -> String?) -> Self
}

extension PaginatedAPIResponse: ServedHeaderReading {
    static var feedRequestIdHeader: String { "X-Feed-Request-Id" }

    /// Sans en-tête — une passerelle antérieure —, la page garde l'identifiant de son corps.
    func reading(header: (String) -> String?) -> PaginatedAPIResponse<T> {
        guard let served = header(Self.feedRequestIdHeader), !served.isEmpty, served != meta?.feedRequestId else { return self }
        return PaginatedAPIResponse(
            success: success, data: data, pagination: pagination, error: error,
            meta: (meta ?? APIResponseMeta()).identified(feedRequestId: served)
        )
    }
}

extension APIResponseMeta {
    func identified(feedRequestId: String) -> APIResponseMeta {
        APIResponseMeta(
            deletedStoryIds: deletedStoryIds, deletedStoryIdsTruncated: deletedStoryIdsTruncated,
            deletedConversationIds: deletedConversationIds,
            deletedConversationIdsTruncated: deletedConversationIdsTruncated,
            feedRequestId: feedRequestId, searchId: searchId, deletedIds: deletedIds, deletedIdsTruncated: deletedIdsTruncated
        )
    }

    func namingStoryTombstones() -> APIResponseMeta {
        APIResponseMeta(
            deletedStoryIds: deletedIds, deletedStoryIdsTruncated: deletedIdsTruncated,
            deletedConversationIds: deletedConversationIds,
            deletedConversationIdsTruncated: deletedConversationIdsTruncated,
            feedRequestId: feedRequestId, searchId: searchId
        )
    }
}

extension APIClient {
    /// La réponse décodée, complétée de ce que ses en-têtes en disent.
    static func completed<Served>(_ decoded: Served, header: (String) -> String?) -> Served {
        guard let page = decoded as? any ServedHeaderReading else { return decoded }
        return page.reading(header: header) as? Served ?? decoded
    }
}
