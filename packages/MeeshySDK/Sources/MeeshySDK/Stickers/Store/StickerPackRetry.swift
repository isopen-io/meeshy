import Foundation

/// **Trois essais, puis une erreur (#23141 § 6, #23147)** : un pack injoignable le dit au troisième essai, et
/// pas avant. Une panne de transport, ou un statut que réessayer peut changer (5xx, 408, 429), appelle un autre
/// essai après une pause ; tout autre statut est une réponse, rendue dès qu'elle arrive.
public struct StickerPackRetry: Sendable, Equatable {
    public let attempts: Int
    /// La pause avant le deuxième essai, puis avant chacun des suivants : la dernière se répète.
    public let pauses: [Duration]

    public init(attempts: Int, pauses: [Duration]) {
        self.attempts = max(1, attempts)
        self.pauses = pauses
    }

    public static let standard = StickerPackRetry(attempts: 3, pauses: [.milliseconds(500), .milliseconds(1_500)])

    /// Les mêmes trois essais, sans pause.
    public static let immediate = StickerPackRetry(attempts: 3, pauses: [])

    /// La première réponse qui n'appelle pas d'autre essai ; `unreachable` quand le dernier n'en rend pas. Toute
    /// panne du transport appelle un autre essai, le refus de l'épinglage TLS compris (il se lit comme une
    /// requête annulée) ; seule l'annulation de la tâche qui demande arrête, en `CancellationError`.
    func response(from transport: any StickerPackTransporting, url: URL,
                  headers: [String: String]) async throws -> StickerPackResponse {
        for attempt in 0..<attempts {
            if attempt > 0, let pause = pauses.last {
                try await Task.sleep(for: pauses.indices.contains(attempt - 1) ? pauses[attempt - 1] : pause)
            }
            try Task.checkCancellation()
            do {
                let response = try await transport.get(url, headers: headers)
                guard Self.callsForAnotherAttempt(response.status) else { return response }
            } catch {
                try Task.checkCancellation()
            }
        }
        throw StickerStoreError.unreachable
    }

    static func callsForAnotherAttempt(_ status: Int) -> Bool {
        status >= 500 || status == 408 || status == 429
    }
}
