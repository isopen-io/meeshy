import Foundation
import MeeshyCore

/// La revalidation d'une lecture qui annonce `live-receipts` (#26651).
///
/// Un 304 y dit « le même corps, aux accusés près ». Le cache d'`URLSession` le rejouerait en silence, comptes périmés
/// compris : cette lecture porte donc elle-même son `If-None-Match`, et la page rejouée dit que ses accusés sont ceux de
/// l'appareil (`APIMessage.receiptsAreLocal`).
///
/// La copie vit dans le cache HTTP du client, purgé avec lui à la déconnexion, sous une entrée à elle : les mêmes
/// paramètres dans l'ordre inverse. Celle de la lecture entière garde ainsi son ETag FORT, et un fil où rien n'a bougé lui
/// revient toujours en 304 après une coupure. L'app range cette seconde copie des messages en MÉMOIRE : rien ne justifie de
/// les écrire deux fois en clair sur le disque pour une page de plus après un redémarrage. `URLSession` peut encore garder
/// la sienne : `.reloadIgnoringLocalCacheData` ne règle que la lecture du cache.
///
/// Une passerelle qui ignore la capacité rend un ETag fort et le corps entier, ou aucun ETag : la page se lit telle quelle.
struct LiveReceiptsRevalidation {
    let request: URLRequest
    /// La demande sous laquelle la page se range et se retrouve : sans validateur ni consigne de cache, qui n'appartiennent
    /// qu'à l'envoi.
    private let entry: URLRequest
    private let held: CachedURLResponse?
    private let cache: URLCache?

    /// `nil` pour une requête qui n'annonce pas la capacité : elle part comme avant.
    init?(_ original: URLRequest, cache: URLCache?) {
        guard Self.announcesLiveReceipts(original), let url = original.url else { return nil }
        var entry = original
        entry.url = Self.ownEntry(of: url)
        let copy = cache?.cachedResponse(for: entry)
        let etag = copy.flatMap(Self.etag(of:))
        var conditional = entry
        conditional.cachePolicy = .reloadIgnoringLocalCacheData
        conditional.setValue(etag, forHTTPHeaderField: "If-None-Match")
        self.request = conditional
        self.entry = entry
        self.held = etag == nil ? nil : copy
        self.cache = cache
    }

    /// Ce que l'échange vaut pour l'appelant : la page gardée sur un 304, la page servie sinon, gardée pour la prochaine.
    func settled(_ served: APIClient.Exchange) -> APIClient.Exchange {
        if served.statusCode == 304, let held, let response = held.response as? HTTPURLResponse {
            let isWeak = Self.etag(of: held)?.hasPrefix("W/") ?? false
            return APIClient.Exchange(
                data: held.data, response: response, networkMs: served.networkMs, receiptsAreLocal: isWeak
            )
        }
        let page = CachedURLResponse(
            response: served.response, data: served.data, userInfo: nil, storagePolicy: .allowedInMemoryOnly
        )
        if Self.etag(of: page) != nil { cache?.storeCachedResponse(page, for: entry) }
        return served
    }

    private static func announcesLiveReceipts(_ request: URLRequest) -> Bool {
        guard request.httpMethod == "GET",
              let announced = request.value(forHTTPHeaderField: ClientCapabilities.headerName) else { return false }
        return announced.split(separator: ",").contains { $0 == ClientCapability.liveReceipts.rawValue }
    }

    private static func etag(of copy: CachedURLResponse) -> String? {
        guard let response = copy.response as? HTTPURLResponse, response.statusCode == 200,
              let etag = response.value(forHTTPHeaderField: "ETag"), !etag.isEmpty else { return nil }
        return etag
    }

    private static func ownEntry(of url: URL) -> URL {
        guard var components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let items = components.percentEncodedQueryItems else { return url }
        components.percentEncodedQueryItems = Array(items.reversed())
        return components.url ?? url
    }
}

extension MessagesAPIResponse {
    /// La même page, dont les compteurs d'accusé ne valent rien : ceux de l'appareil les remplacent.
    func keepingLocalReceipts() -> MessagesAPIResponse {
        replacing(data: data.map { message in
            var local = message
            local.receiptsAreLocal = true
            return local
        })
    }
}
