import Foundation

public struct MessagesAPIResponse: Decodable, Sendable {
    public let success: Bool
    public let data: [APIMessage]
    public let pagination: OffsetPagination?
    public let cursorPagination: CursorPagination?
    public let hasNewer: Bool?
    public let meta: MessagesAPIMeta?
    /// L'`ETag` de la page, lu dans ses en-têtes : ce que `HeldMessageWindows` présente à la lecture suivante.
    var validator: String?

    private enum CodingKeys: String, CodingKey {
        case success, data, pagination, cursorPagination, hasNewer, meta
    }
}

extension MessagesAPIResponse: ServedHeaderReading {
    func reading(header: (String) -> String?) -> MessagesAPIResponse {
        var page = self
        page.validator = header("ETag")
        return page
    }
}
