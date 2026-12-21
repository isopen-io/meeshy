import Foundation

// MARK: - Les boutiques d'un créateur (#24017, contrat #24020)
//
// MIROIR de `packages/shared/types/publisher-shops.ts` et de `GET /publishers/:slug/shops`.
// Trois boutiques qu'on n'ouvre que depuis la fiche du créateur ; chacune n'existe que s'il y a
// des créations — absente, jamais vide ni grisée.

/// Une boutique de créateur.
public enum PublisherShopKind: String, Codable, Sendable, Hashable, CaseIterable, Identifiable {
    case stickers
    /// Les décorations de bannière (bannières, cadres de bannière) et d'avatar (contours).
    case decorations
    /// Les décorations d'achievement : les cadres que le jeu Meeshy récompense.
    case achievements

    public var id: String { rawValue }

    /// Les domaines qu'elle range, dans l'ordre où elle les montre.
    public var domains: [PackDomain] {
        switch self {
        case .stickers: [.sticker]
        case .decorations: [.banner, .bannerFrame, .avatarRing]
        case .achievements: [.gloryFrame]
        }
    }

    /// La boutique d'un domaine ; `nil` pour un domaine sans boutique de créateur (les fonds).
    public static func of(_ domain: PackDomain) -> PublisherShopKind? {
        allCases.first { $0.domains.contains(domain) }
    }
}

/// Un exemple d'un pack : la clé de son item et, quand il a sa propre image, son adresse servie
/// (`/api/v1/pack-assets/…`, une image fixe ou un film). `image` nul : le client dessine l'item
/// par sa clé depuis le contrat du pack.
public struct PackShopExample: Codable, Hashable, Sendable, Identifiable {
    /// De 3 à 7 exemples par pack : assez pour juger, assez peu pour ne pas tout télécharger.
    public static let maximum = 7

    public let key: String
    public let image: String?

    public var id: String { key }

    public init(key: String, image: String?) {
        self.key = key
        self.image = image
    }
}

/// Un pack d'une boutique de créateur : le résumé de la vitrine (exemples compris) et son domaine.
public struct PublisherShopEntry: Decodable, Hashable, Sendable {
    public let domain: PackDomain
    public let pack: ShopPack

    public init(domain: PackDomain, pack: ShopPack) {
        self.domain = domain
        self.pack = pack
    }

    enum CodingKeys: String, CodingKey { case domain }

    public init(from decoder: Decoder) throws {
        domain = try decoder.container(keyedBy: CodingKeys.self).decode(PackDomain.self, forKey: .domain)
        pack = try ShopPack(from: decoder)
    }
}

public struct PublisherShopSection: Decodable, Hashable, Sendable {
    public let shop: PublisherShopKind
    public let packs: [PublisherShopEntry]

    public init(shop: PublisherShopKind, packs: [PublisherShopEntry]) {
        self.shop = shop
        self.packs = packs
    }

    enum CodingKeys: String, CodingKey { case shop, packs }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        shop = try c.decode(PublisherShopKind.self, forKey: .shop)
        packs = (try? c.decodeIfPresent(LossyDecodableArray<PublisherShopEntry>.self, forKey: .packs))?.elements
            .filter { PublisherShopKind.of($0.domain) != nil } ?? []
    }
}

/// `GET /publishers/:slug/shops` : le créateur et ses boutiques. Une boutique que ce client ne
/// connaît pas, ou sans pack lisible, est absente.
public struct PublisherShops: Decodable, Hashable, Sendable {
    public let publisher: PackPublisherRef
    public let shops: [PublisherShopSection]

    public init(publisher: PackPublisherRef, shops: [PublisherShopSection]) {
        self.publisher = publisher
        self.shops = shops.filter { !$0.packs.isEmpty }
    }

    enum CodingKeys: String, CodingKey { case publisher, shops }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let served = (try? c.decodeIfPresent(LossyDecodableArray<PublisherShopSection>.self, forKey: .shops))?.elements ?? []
        self.init(publisher: try c.decode(PackPublisherRef.self, forKey: .publisher), shops: served)
    }

    /// Range des packs par boutique, dans l'ordre des boutiques puis de la vitrine.
    public static func grouped(publisher: PackPublisherRef, entries: [PublisherShopEntry]) -> PublisherShops {
        PublisherShops(publisher: publisher, shops: PublisherShopKind.allCases.map { kind in
            PublisherShopSection(shop: kind, packs: entries.filter { PublisherShopKind.of($0.domain) == kind })
        })
    }

    /// La même chose en vitrine par domaine : ce que le magasin commun sait acheter, installer et cacher.
    public var shopResponse: PackShopResponse {
        let entries = shops.flatMap(\.packs)
        let domains = entries.map(\.domain).reduce(into: [PackDomain]()) { if !$0.contains($1) { $0.append($1) } }
        return PackShopResponse(sections: domains.map { domain in
            PackShopSection(domain: domain, packs: entries.filter { $0.domain == domain }.map(\.pack))
        })
    }
}

// MARK: - Le service

public protocol PublisherShopsProviding: Sendable {
    func shops(slug: String) async throws -> PublisherShops
}

/// **Les boutiques d'un créateur**, avec repli : un ancien serveur répond 404 et la vitrine unique,
/// filtrée par `publisher.slug`, les recompose (sans exemples : la couverture les remplace).
public final class PublisherShopsService: PublisherShopsProviding, Sendable {
    public static let shared = PublisherShopsService()

    private let api: APIClientProviding

    public init(api: APIClientProviding = APIClient.shared) {
        self.api = api
    }

    public func shops(slug: String) async throws -> PublisherShops {
        do {
            let response: APIResponse<PublisherShops> = try await api.request(
                PublishersEndpoint.bySlugShops(slug: slug), method: "GET", body: nil, queryItems: nil
            )
            return response.data
        } catch {
            guard PackHTTPStatus.code(of: error) == 404 else { throw error }
            return try await composedFromSingleShop(slug: slug)
        }
    }

    private func composedFromSingleShop(slug: String) async throws -> PublisherShops {
        let domains = PublisherShopKind.allCases.flatMap(\.domains)
        let shop = try await PackShopService(api: api).shop(domains: domains)
        let entries = shop.sections.flatMap { section in
            section.packs.filter { $0.publisher?.slug == slug }.map { PublisherShopEntry(domain: section.domain, pack: $0) }
        }
        guard let publisher = entries.first?.pack.publisher else { throw APIError.serverError(404, "publisher") }
        return PublisherShops.grouped(publisher: publisher, entries: entries)
    }
}

/// **La vitrine restreinte à un créateur**, vue par le magasin commun (`PackShopStore`) : lire passe
/// par ses boutiques, installer et acheter par les routes de domaine habituelles.
public final class PublisherScopedShopService: PackShopProviding, Sendable {
    private let slug: String
    private let publishers: any PublisherShopsProviding
    private let base: any PackShopProviding

    public init(slug: String, publishers: any PublisherShopsProviding, base: any PackShopProviding) {
        self.slug = slug
        self.publishers = publishers
        self.base = base
    }

    public convenience init(slug: String, api: APIClientProviding = APIClient.shared) {
        self.init(slug: slug, publishers: PublisherShopsService(api: api), base: PackShopService(api: api))
    }

    public func shop(domains: [PackDomain]?) async throws -> PackShopResponse {
        try await publishers.shops(slug: slug).shopResponse
    }

    public func setInstalled(_ installed: Bool, domain: PackDomain, slug: String) async throws -> ShopPack {
        try await base.setInstalled(installed, domain: domain, slug: slug)
    }

    public func purchase(domain: PackDomain, slug: String, requestId: String) async throws -> PackPurchaseResponse {
        try await base.purchase(domain: domain, slug: slug, requestId: requestId)
    }
}

// MARK: - Les créateurs de la vitrine

/// Un créateur, tel que la Boutique le liste : les boutiques qu'il remplit, rien d'autre.
public struct PublisherDirectoryEntry: Hashable, Sendable, Identifiable {
    public let publisher: PackPublisherRef
    public let shops: [PublisherShopKind]
    public let packCount: Int
    public var id: String { publisher.slug }
}

/// **Les créateurs**, lus dans la vitrine unique : chaque pack y porte `publisher`. Le créateur
/// officiel d'abord, puis les vérifiés, puis par nom ; un créateur sans boutique n'apparaît pas.
public enum PublisherDirectory {
    public static func entries(in state: PackShopState) -> [PublisherDirectoryEntry] {
        let packs = (state.sections ?? []).flatMap { section in
            section.packs.compactMap { pack in
                pack.publisher.flatMap { publisher in
                    PublisherShopKind.of(section.domain).map { (publisher: publisher, kind: $0) }
                }
            }
        }
        let slugs = packs.map(\.publisher.slug).reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }
        let entries = slugs.compactMap { slug -> PublisherDirectoryEntry? in
            let own = packs.filter { $0.publisher.slug == slug }
            guard let publisher = own.first?.publisher else { return nil }
            let kinds = Set(own.map(\.kind))
            return PublisherDirectoryEntry(publisher: publisher, shops: PublisherShopKind.allCases.filter(kinds.contains),
                                           packCount: own.count)
        }
        return entries.sorted(by: precedes)
    }

    private static func precedes(_ lhs: PublisherDirectoryEntry, _ rhs: PublisherDirectoryEntry) -> Bool {
        if lhs.publisher.official != rhs.publisher.official { return lhs.publisher.official }
        if lhs.publisher.verified != rhs.publisher.verified { return lhs.publisher.verified }
        return lhs.publisher.name.localizedCaseInsensitiveCompare(rhs.publisher.name) == .orderedAscending
    }
}
