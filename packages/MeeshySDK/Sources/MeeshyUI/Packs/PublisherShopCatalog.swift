import Foundation
import MeeshySDK

// MARK: - Ce que montrent les boutiques d'un créateur (#24017) — le calcul, pur

/// Un échantillon de la fiche d'un créateur : ses stickers, ses décorations de BANNIÈRE et
/// d'AVATAR (deux rangées d'une même boutique), ses décorations d'achievement.
public enum PublisherShopSampleGroup: String, CaseIterable, Sendable, Identifiable {
    case stickers
    case banner
    case avatar
    case achievement

    public var id: String { rawValue }

    public var domains: [PackDomain] {
        switch self {
        case .stickers: [.sticker]
        case .banner: [.banner, .bannerFrame]
        case .avatar: [.avatarRing]
        case .achievement: [.gloryFrame]
        }
    }

    public static func groups(of kind: PublisherShopKind) -> [PublisherShopSampleGroup] {
        allCases.filter { group in group.domains.allSatisfy(kind.domains.contains) }
    }
}

/// Un exemple d'un pack de la vitrine, désigné par son domaine et son pack. `example` nul : le
/// serveur n'en sert pas (ancien serveur), la couverture du pack en tient lieu.
public struct PublisherShopSample: Hashable, Sendable, Identifiable {
    public let domain: PackDomain
    public let pack: ShopPack
    public let example: PackShopExample?

    public var id: String { domain.rawValue + "/" + pack.slug + "/" + (example?.key ?? "cover") }
}

/// Un pack d'une boutique de créateur, avec son domaine.
public struct PublisherShopItem: Hashable, Sendable, Identifiable {
    public let domain: PackDomain
    public let pack: ShopPack

    public var id: String { domain.rawValue + "/" + pack.slug }
}

public enum PublisherShopCatalog {
    /// Les boutiques que le créateur remplit, dans l'ordre stickers, décorations, achievements ;
    /// `nil` tant que rien n'a été lu. Une boutique vide n'existe pas : son bouton est absent.
    public static func kinds(in state: PackShopState) -> [PublisherShopKind]? {
        guard state.sections != nil else { return nil }
        return PublisherShopKind.allCases.filter { !items(of: $0, in: state).isEmpty }
    }

    /// Les packs d'une boutique, rangés par domaine dans l'ordre de la boutique, puis de la vitrine.
    public static func items(of kind: PublisherShopKind, in state: PackShopState) -> [PublisherShopItem] {
        items(in: kind.domains, of: state)
    }

    /// **L'échantillon d'un groupe** : un exemple de chaque pack à tour de rôle, jusqu'à sept —
    /// on voit la variété du créateur avant la profondeur d'un pack.
    public static func samples(of group: PublisherShopSampleGroup, in state: PackShopState,
                               limit: Int = PackShopExample.maximum) -> [PublisherShopSample] {
        let lanes = items(in: group.domains, of: state).map { item -> [PublisherShopSample] in
            let examples = item.pack.shownExamples
            guard !examples.isEmpty else { return [PublisherShopSample(domain: item.domain, pack: item.pack, example: nil)] }
            return examples.map { PublisherShopSample(domain: item.domain, pack: item.pack, example: $0) }
        }
        let depth = lanes.map(\.count).max() ?? 0
        let interleaved = (0..<depth).flatMap { rank in lanes.compactMap { rank < $0.count ? $0[rank] : nil } }
        return Array(interleaved.prefix(limit))
    }

    /// Le Mee qu'un exemple désigne dans un pack intégré de Mee et Meo : la clé du pack (`coucou`)
    /// porte, dans le catalogue embarqué, le préfixe de son personnage (`mee-coucou`) ; un duo la
    /// porte telle quelle. `nil` hors de ces packs : le film se lit alors au magasin des packs.
    public static func meeSticker(packSlug: String, key: String) -> MeeSticker? {
        guard let cast = MeeStickerCatalog.cast(forPackSlug: packSlug) else { return nil }
        let candidates = [key, cast.rawValue + "-" + key]
        return candidates.lazy.compactMap { MeeStickerCatalog.sticker(forTemplateID: MeeStickerCatalog.templatePrefix + $0) }
            .first { $0.tab == cast }
    }

    /// Un exemple servi en film (`.lottie`) — un pack qui n'a pas d'image fixe — se lit par le lecteur
    /// de films, jamais comme une image.
    public static func isFilm(_ file: PackAssetFile) -> Bool {
        file.name.hasSuffix("." + MeeStickerCatalog.filmExtension)
    }

    private static func items(in domains: [PackDomain], of state: PackShopState) -> [PublisherShopItem] {
        domains.flatMap { domain in
            (state.packs(in: domain) ?? []).map { PublisherShopItem(domain: domain, pack: $0) }
        }
    }
}
