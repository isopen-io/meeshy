import Foundation

// MARK: - Le client KLIPY, appelé depuis l'appareil (#22998, décision #22989)

/// Ce dont le panneau a besoin : chercher, parcourir les tendances, et signaler un envoi.
public protocol KlipySearching: Sendable {
    func trending(_ kind: KlipyKind, page: Int) async throws -> KlipyPage
    func search(_ kind: KlipyKind, query: String, page: Int) async throws -> KlipyPage
    /// Le signalement d'envoi que KLIPY exige (`POST …/share/{slug}`). Il ne bloque rien et n'échoue pas.
    func reportShare(_ media: KlipyMedia, query: String?) async
}

/// **Ce dont un LECTEUR a besoin** (#23146) : retrouver par leurs slugs les médias qu'une référence cite, par
/// lots, avec la clé de SA plateforme. La route `items?slugs=` de KLIPY est faite pour « loading shared links ».
public protocol KlipyItemsReading: Sendable {
    /// Les médias servis pour ces slugs, dans l'ordre du fournisseur ; un slug que KLIPY ne sert plus est absent.
    func items(_ kind: KlipyKind, slugs: [String]) async throws -> [KlipyMedia]
}

/// Le fil, injectable pour les tests.
public protocol KlipyTransport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, Int)
}

/// **Rien de ce qui part chez KLIPY ne s'écrit sur l'appareil** : l'URL porte la
/// clé et la recherche tapée, que le cache disque partagé (`Cache.db`) garderait.
public struct URLSessionKlipyTransport: KlipyTransport {
    public let session: URLSession

    public init() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        session = URLSession(configuration: configuration)
    }

    public func send(_ request: URLRequest) async throws -> (Data, Int) {
        let (data, response) = try await session.data(for: request)
        return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
    }
}

/// **Le client KLIPY d'iOS.** La clé vient de `GET /api/v1/integrations`
/// (`ClientIntegrationsService`), jamais du binaire ; la recherche et les médias
/// partent de l'appareil, comme les conditions de KLIPY le demandent — la
/// passerelle ne relaie rien (le relais `/gifs` est déprécié, #23011).
/// `customer_id` est un identifiant d'installation tiré au hasard, qui ne dit
/// rien du compte.
public struct KlipyClient: KlipySearching, KlipyItemsReading {
    public static let baseURL = URL(string: "https://api.klipy.com/api/v1")!
    public static let pageSize = 24
    /// Le nombre de slugs demandés par requête `items` : au-delà, `items(_:slugs:)` découpe en lots.
    public static let itemsBatchSize = 50
    public static let contentRating = "pg"

    private let key: String
    private let customerId: String
    private let locale: String?
    private let transport: KlipyTransport

    public init(key: String, customerId: String = KlipyCustomerId.stable(),
                locale: String? = Locale.current.language.languageCode?.identifier,
                transport: KlipyTransport = URLSessionKlipyTransport()) {
        self.key = key
        self.customerId = customerId
        self.locale = locale
        self.transport = transport
    }

    public func trending(_ kind: KlipyKind, page: Int) async throws -> KlipyPage {
        try await load(kind, path: "trending", query: nil, page: page)
    }

    public func search(_ kind: KlipyKind, query: String, page: Int) async throws -> KlipyPage {
        let wanted = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !wanted.isEmpty else { return try await trending(kind, page: page) }
        return try await load(kind, path: "search", query: wanted, page: page)
    }

    public func reportShare(_ media: KlipyMedia, query: String?) async {
        await share(media.kind, slug: media.id, query: query)
    }

    /// Le signalement d'envoi d'un slug (`POST …/share/{slug}`). Un slug qui sortirait du chemin n'est pas envoyé.
    public func share(_ kind: KlipyKind, slug: String, query: String?) async {
        guard StickerRefPattern.isProviderSlug(slug) else { return }
        var request = URLRequest(url: endpoint(kind, slug, prefix: "share"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        var body = ["customer_id": customerId]
        if let query = query?.trimmingCharacters(in: .whitespacesAndNewlines), !query.isEmpty { body["q"] = query }
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        _ = try? await transport.send(request)
    }

    /// Les médias de ces slugs, par lots de `itemsBatchSize`, sans doublon ; seul un slug de la grammaire des
    /// références (`^[A-Za-z0-9._~-]+$`) est demandé. Le classement de contenu est celui de la recherche. Un lot
    /// qui échoue ne fait pas perdre les autres ; l'erreur ne remonte que si AUCUN lot n'a répondu.
    public func items(_ kind: KlipyKind, slugs: [String]) async throws -> [KlipyMedia] {
        let wanted = slugs.reduce(into: [String]()) { kept, slug in
            if StickerRefPattern.isProviderSlug(slug), !kept.contains(slug) { kept.append(slug) }
        }
        let batches = stride(from: 0, to: wanted.count, by: Self.itemsBatchSize).map {
            Array(wanted[$0..<min($0 + Self.itemsBatchSize, wanted.count)])
        }
        var served: [KlipyMedia] = []
        var failure: Error?
        for batch in batches {
            do { served += try await loadItems(kind, slugs: batch) } catch { failure = error }
        }
        if let failure, served.isEmpty { throw failure }
        return served
    }

    private func loadItems(_ kind: KlipyKind, slugs: [String]) async throws -> [KlipyMedia] {
        var parts = URLComponents(url: endpoint(kind, "items"), resolvingAgainstBaseURL: false)
        parts?.queryItems = [
            URLQueryItem(name: "slugs", value: slugs.joined(separator: ",")),
            URLQueryItem(name: "customer_id", value: customerId),
            URLQueryItem(name: "rating", value: Self.contentRating),
        ]
        guard let url = parts?.url else { throw KlipyError.shape }
        let (data, status) = try await transport.send(URLRequest(url: url))
        guard (200..<300).contains(status) else { throw KlipyError.status(status) }
        return try KlipyDecoding.items(data, kind: kind)
    }

    private func load(_ kind: KlipyKind, path: String, query: String?, page: Int) async throws -> KlipyPage {
        var parts = URLComponents(url: endpoint(kind, path), resolvingAgainstBaseURL: false)
        parts?.queryItems = [
            URLQueryItem(name: "page", value: String(max(1, page))),
            URLQueryItem(name: "per_page", value: String(Self.pageSize)),
            URLQueryItem(name: "customer_id", value: customerId),
            URLQueryItem(name: "rating", value: Self.contentRating),
        ] + (query.map { [URLQueryItem(name: "q", value: $0)] } ?? [])
          + (locale.map { [URLQueryItem(name: "locale", value: $0)] } ?? [])
        guard let url = parts?.url else { throw KlipyError.shape }
        let (data, status) = try await transport.send(URLRequest(url: url))
        guard (200..<300).contains(status) else { throw KlipyError.status(status) }
        return try KlipyDecoding.page(data, kind: kind, requested: page)
    }

    private func endpoint(_ kind: KlipyKind, _ last: String, prefix: String? = nil) -> URL {
        let components = [key, kind.rawValue] + (prefix.map { [$0] } ?? []) + [last]
        return components.reduce(Self.baseURL) { $0.appendingPathComponent($1) }
    }
}

/// **Le `customer_id` que KLIPY demande** : stable sur l'appareil, tiré au
/// hasard, sans lien avec le compte, le téléphone ou l'e-mail.
public enum KlipyCustomerId {
    static let defaultsKey = "me.meeshy.klipy.customerId"

    public static func stable(in defaults: UserDefaults = .standard) -> String {
        if let known = defaults.string(forKey: defaultsKey), UUID(uuidString: known) != nil { return known }
        let drawn = UUID().uuidString
        defaults.set(drawn, forKey: defaultsKey)
        return drawn
    }
}
