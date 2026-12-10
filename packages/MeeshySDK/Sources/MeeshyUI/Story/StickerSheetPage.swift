import SwiftUI
import MeeshySDK

// MARK: - Les pages de la feuille : onglets fixes, un par pack, la Boutique (#9190)

/// **Ce que la barre d'onglets de la feuille propose** (#9190, suite iOS de
/// #9141).
///
/// La feuille web montre « Favoris · un onglet par pack installé ·
/// Personnalisés · Boutique ». iOS y ajoute ce qu'il avait déjà et que le web
/// n'a pas (Recherche, Récents, Smileys) : ce qui existe et complète la cible
/// s'agrège, ne se supprime pas.
///
/// Les onglets FIXES restent des `StickerSheetTab` — leurs sections, leur
/// atteignabilité et leurs témoins ne changent pas. Un PACK n'est pas un cas
/// d'énumération : c'est une donnée (son slug), parce que l'utilisateur en
/// installe et en retire. `StickerSheetTab.meeAndMeo` n'est plus jamais une
/// page : il ne sert plus que de titre à la section Mee de Favoris et Récents.
public enum StickerSheetPage: Hashable, Identifiable {
    case fixed(StickerSheetTab)
    /// Le catalogue Meeshy (#22810) : tous les stickers dessinés, cherchés par
    /// le sens. Sa page est une vue de l'hôte (`StickerCatalogueShelf`).
    case catalogue
    case pack(String)
    case shop

    public var id: String {
        switch self {
        case .fixed(let tab): "tab.\(tab.rawValue)"
        case .catalogue: "catalogue"
        case .pack(let slug): "pack.\(slug)"
        case .shop: "shop"
        }
    }

    public var isPack: Bool {
        if case .pack = self { return true }
        return false
    }

    /// **Les pages servies, dans l'ordre — la règle PURE.**
    ///
    /// - `hasMee` : l'hôte sait envoyer ou poser un film Mee (`meeStickerPick`).
    ///   Sans lui, aucun pack intégré n'a d'onglet (loi 4).
    /// - `installed` : les packs installés, `nil` tant qu'on ne sait pas — les
    ///   trois intégrés le sont alors par défaut (`installedByDefault` du
    ///   shared), et la feuille ne les cache pas le temps d'un aller-retour.
    /// - `hasPackPick` : l'hôte sait envoyer ou poser un sticker de tiers.
    /// - `hasShop` : l'hôte sert la Boutique.
    /// - `hasCatalogue` : l'hôte sert le catalogue Meeshy. Sa page suit les
    ///   raccourcis (Recherche, Favoris, Récents) et précède les packs.
    ///
    /// Les intégrés gardent LEUR ordre (Mee, Meo, Mee & Meo) ; les packs des
    /// tiers suivent dans l'ordre du serveur, et seulement s'ils portent un
    /// sticker qu'iOS sait poser — un onglet vide serait une porte sur rien.
    public static func offered(hasMee: Bool, installed: [StickerPack]?,
                               hasPackPick: Bool, hasShop: Bool,
                               hasCatalogue: Bool = false) -> [StickerSheetPage] {
        let installedSlugs = installed.map { Set($0.map(\.slug)) }
        let builtins: [StickerSheetPage] = hasMee
            ? BuiltinStickerPack.allCases
                .filter { installedSlugs?.contains($0.rawValue) ?? true }
                .map { .pack($0.rawValue) }
            : []
        let thirdParty: [StickerSheetPage] = hasPackPick
            ? (installed ?? [])
                .filter { BuiltinStickerPack(slug: $0.slug) == nil && !$0.sendableItems.isEmpty }
                .map { .pack($0.slug) }
            : []
        let lead: [StickerSheetPage] = [.fixed(.search), .fixed(.favorites), .fixed(.recents)]
            + (hasCatalogue ? [.catalogue] : [])
        let tail: [StickerSheetPage] = [.fixed(.custom), .fixed(.smileys)] + (hasShop ? [.shop] : [])
        return lead + builtins + thirdParty + tail
    }

    /// La page choisie si elle est encore servie, sinon la première — un pack
    /// retiré pendant que son onglet était ouvert ne laisse pas la feuille sur
    /// une page disparue.
    public static func resolved(_ chosen: StickerSheetPage,
                                among offered: [StickerSheetPage]) -> StickerSheetPage {
        offered.contains(chosen) ? chosen : (offered.first ?? .fixed(.search))
    }

    /// La page sur laquelle la feuille S'OUVRE, tant que l'auteur n'en a choisi
    /// aucune : la Recherche, ou la page où attend le complément d'une moitié
    /// de sticker à deux — le catalogue quand l'hôte l'y appelle, sinon le pack
    /// de créateur qui le propose (#22861).
    public static func opening(catalogueFirst: Bool, completingPack: String? = nil) -> StickerSheetPage {
        if catalogueFirst { return .catalogue }
        if let completingPack { return .pack(completingPack) }
        return .fixed(.search)
    }

    // MARK: Le mot et le glyphe d'une page

    /// Le mot de l'onglet. Un pack porte le nom que le serveur lui donne ; un
    /// pack intégré a le sien avant que la passerelle ait répondu.
    public func title(packs: [StickerPack]?) -> String {
        switch self {
        case .fixed(let onglet):
            return onglet.title
        case .catalogue:
            return String(localized: "sticker.sheet.tab.catalogue", defaultValue: "Meeshy", bundle: .module)
        case .pack(let slug):
            if let name = packs?.first(where: { $0.slug == slug })?.name { return name }
            return Self.builtinPackTitle(slug) ?? slug
        case .shop:
            return String(localized: "sticker.sheet.tab.shop", defaultValue: "Boutique", bundle: .module)
        }
    }

    /// Le nom d'un pack intégré avant que la passerelle ait répondu — celui
    /// de `BUILTIN_STICKER_PACKS`, que le shared ne traduit pas non plus.
    static func builtinPackTitle(_ slug: String) -> String? {
        switch BuiltinStickerPack(slug: slug) {
        case .mee: "Mee"
        case .meo: "Meo"
        case .meeEtMeo: "Mee & Meo"
        case nil: nil
        }
    }

    public var symbolName: String {
        switch self {
        case .fixed(let onglet): onglet.symbolName
        case .catalogue: "sparkles"
        case .pack(let slug): BuiltinStickerPack(slug: slug) == nil ? "square.stack.3d.up.fill" : "bird.fill"
        case .shop: "bag.fill"
        }
    }
}

// MARK: - Les packs que l'hôte sert à la feuille

/// **Ce que l'app injecte pour que la feuille montre ses packs** (#9190).
///
/// La feuille ne charge rien et ne décide de rien : la liste vient du magasin
/// de l'app (cache d'abord), la Boutique est une vue de l'app, et ce que fait
/// un sticker choisi (l'envoyer, le poser) est la destination de l'hôte.
/// Sans injection, aucun pack de tiers ni Boutique (loi 4) ; les packs
/// intégrés restent, installés par défaut.
public struct StickerPackShelf {
    public let installed: [StickerPack]?
    public let onPick: (StickerPack, StickerPackItem) -> Void
    public let shop: (() -> AnyView)?
    /// Les stickers d'un pack installé qui complètent la moitié qu'une autre
    /// personne a laissée ouverte (#22861) : la feuille s'ouvre sur ce pack, et
    /// les y présente en premier.
    public let completing: StickerPackComplements?

    public init(installed: [StickerPack]?,
                onPick: @escaping (StickerPack, StickerPackItem) -> Void,
                shop: (() -> AnyView)? = nil,
                completing: StickerPackComplements? = nil) {
        self.installed = installed
        self.onPick = onPick
        self.shop = shop
        self.completing = completing
    }

    /// Ce que le pack offre, dans l'ordre : quand ce pack propose le complément
    /// d'une moitié laissée ouverte, il vient en premier.
    public func offered(of pack: StickerPack) -> [StickerPackItem] {
        guard let completing, completing.slug == pack.slug else { return pack.sendableItems }
        return completing.leading(pack.sendableItems)
    }

    /// Ce sticker complète la moitié laissée ouverte : il est en tête de son
    /// pack pour cela, et sa case le signale (#23048).
    public func completes(_ item: StickerPackItem, of pack: StickerPack) -> Bool {
        guard let completing, completing.slug == pack.slug else { return false }
        return completing.keys.contains(item.key)
    }
}

public struct StickerPackShelfKey: EnvironmentKey {
    public static let defaultValue: StickerPackShelf? = nil
}

extension EnvironmentValues {
    public var stickerPackShelf: StickerPackShelf? {
        get { self[StickerPackShelfKey.self] }
        set { self[StickerPackShelfKey.self] = newValue }
    }
}

extension View {
    public func stickerPackShelfProvided(_ shelf: StickerPackShelf) -> some View {
        environment(\.stickerPackShelf, shelf)
    }
}

// MARK: - Le catalogue que l'hôte sert à la feuille

/// **Ce que l'app injecte pour que la feuille montre le catalogue Meeshy**
/// (#22810).
///
/// La feuille ne lit pas le catalogue, ne cherche pas et ne télécharge aucun
/// film : la page entière est une vue de l'app, qui défile dans SA pile — ses
/// rangées en sont les enfants directs, donc seules celles de l'écran existent.
/// Sans injection, la page est absente (loi 4).
public struct StickerCatalogueShelf {
    /// La feuille s'ouvre sur le catalogue plutôt que sur la Recherche.
    public let opensFirst: Bool
    public let page: () -> AnyView

    public init(opensFirst: Bool = false, page: @escaping () -> AnyView) {
        self.opensFirst = opensFirst
        self.page = page
    }
}

public struct StickerCatalogueShelfKey: EnvironmentKey {
    public static let defaultValue: StickerCatalogueShelf? = nil
}

extension EnvironmentValues {
    public var stickerCatalogueShelf: StickerCatalogueShelf? {
        get { self[StickerCatalogueShelfKey.self] }
        set { self[StickerCatalogueShelfKey.self] = newValue }
    }
}

extension View {
    public func stickerCatalogueShelfProvided(_ shelf: StickerCatalogueShelf?) -> some View {
        environment(\.stickerCatalogueShelf, shelf)
    }
}
