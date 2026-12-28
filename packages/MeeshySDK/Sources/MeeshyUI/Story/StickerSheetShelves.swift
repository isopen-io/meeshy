import SwiftUI
import MeeshySDK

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

// MARK: - Le catalogue que l'hôte sert à la vue

/// **Ce que l'app injecte pour que la vue montre le catalogue Meeshy** (#22810,
/// #23116) : ses stickers offerts, l'ordre de ses humeurs, et la case de l'hôte.
///
/// La vue range les stickers sous leur puce (normal, instant, duo) et leur
/// humeur, dans SA pile paresseuse — une rangée par enfant, seules celles de
/// l'écran existent. Elle ne lit ni ne télécharge aucun film : la case est une
/// vue de l'app, qui prépare l'image et l'envoie. Sans injection, aucun
/// sticker du catalogue (loi 4).
public struct StickerCatalogueShelf {
    public let entries: [StickerCatalogueEntry]
    public let moodOrder: [String]
    /// Les `templateId` qui complètent la moitié qu'une autre personne a laissée ouverte.
    public let completing: [String]
    public let moodTitle: (String) -> String
    /// Les identifiants de cases (`StickerShelfItem.id`) que le SENS de la requête appelle, Mee compris (#22958).
    public let search: (String) -> Set<String>
    /// La case d'une entrée, à la taille de la grille. Un dessin du catalogue ne porte plus de plaque (#23432).
    public let cell: (StickerCatalogueEntry, CGFloat) -> AnyView
    /// Les dessins qui ÉCRIVENT leur donnée dans leur style, par `templateId` (#23591) : rangés sous la puce
    /// Instant, et sous la puce Vivant quand ils écrivent l'heure.
    public let instants: [String: StickerCatalogueInstant]
    /// La case d'un tel dessin, avec ce qu'il écrira.
    public let instantCell: ((StickerCatalogueInstantCell) -> AnyView)?
    /// Ce que la requête trouve dans des packs que le lecteur n'a pas encore, pack par pack (#23737) : la
    /// recherche les montre après les siens, et l'hôte installe le pack d'un sticker qu'on envoie.
    public let elsewhere: (String) -> [StickerCatalogueElsewhere]

    public init(entries: [StickerCatalogueEntry], moodOrder: [String], completing: [String] = [],
                moodTitle: @escaping (String) -> String, search: @escaping (String) -> Set<String>,
                cell: @escaping (StickerCatalogueEntry, CGFloat) -> AnyView,
                instants: [String: StickerCatalogueInstant] = [:],
                instantCell: ((StickerCatalogueInstantCell) -> AnyView)? = nil,
                elsewhere: @escaping (String) -> [StickerCatalogueElsewhere] = { _ in [] }) {
        self.entries = entries
        self.moodOrder = moodOrder
        self.completing = completing
        self.moodTitle = moodTitle
        self.search = search
        self.elsewhere = elsewhere
        self.cell = cell
        self.instants = instants
        self.instantCell = instantCell
    }

    /// L'élément d'une entrée : un Instant quand l'hôte sait l'écrire, un sticker du catalogue sinon.
    public func item(_ entry: StickerCatalogueEntry) -> StickerShelfItem {
        guard instantCell != nil else { return .catalogue(entry) }
        return Self.item(entry, instants: instants)
    }

    /// L'élément d'une entrée pour un hôte qui sait écrire les Instants : un Instant quand le relevé a lu ses
    /// lignes, un sticker du catalogue sinon. Le panneau du composer range ainsi les mêmes éléments que la vue (#23669).
    nonisolated public static func item(_ entry: StickerCatalogueEntry,
                                        instants: [String: StickerCatalogueInstant]) -> StickerShelfItem {
        guard let instant = instants[entry.templateId] else { return .catalogue(entry) }
        return .catalogueInstant(entry, instant)
    }

    /// La case d'un élément du catalogue, à la taille de la grille ; `nil` pour un élément d'une autre source.
    /// Un dessin qui écrit sa donnée montre ce que l'auteur a SAISI dans la bande, chaque donnée dans le premier
    /// emplacement qui la porte ; EN DIRECT, l'horloge de l'instant (heure, date, saison, #23810), qui part avec le
    /// marqueur et le fuseau. Sans saisie, le dessin écrit sa propre valeur.
    public func view(of item: StickerShelfItem, side: CGFloat, typed: [StickerInstantData: String],
                     now: Date = Date(), timeZone: TimeZone = .current) -> AnyView? {
        switch item {
        case .catalogue(let entry):
            return cell(entry, side)
        case .catalogueInstant(let entry, let instant):
            return instantCell?(StickerCatalogueInstantCell(entry: entry, instant: instant, side: side,
                                                            slots: instant.sentSlots(typed: typed, live: nil), live: nil))
        case .live(.catalogueInstant(let entry, let instant)):
            guard let datum = instant.livable else { return nil }
            let direct = StickerLive(datum: datum, timeZoneID: timeZone.identifier)
            let clock = StickerVivantTick.texts(instant.refreshed, at: now, timeZoneID: timeZone.identifier)
            let shown = typed.merging(clock) { _, fresh in fresh }
            return instantCell?(StickerCatalogueInstantCell(entry: entry, instant: instant, side: side,
                                                            slots: instant.sentSlots(typed: shown, live: direct), live: direct))
        default:
            return nil
        }
    }

    /// Les stickers qui complètent la moitié qui attend, dans l'ordre de la table.
    public var complements: [StickerCatalogueEntry] {
        completing.compactMap { templateId in entries.first { $0.templateId == templateId } }
    }
}

/// **Ce qu'une case d'Instant du catalogue écrit** : l'entrée, ce que le relevé a lu, le côté de la case, les
/// emplacements qui partiront et le direct choisi.
public struct StickerCatalogueInstantCell {
    public let entry: StickerCatalogueEntry
    public let instant: StickerCatalogueInstant
    public let side: CGFloat
    public let slots: [String: String]
    public let live: StickerLive?
}

/// **Un pack que le lecteur n'a pas, et ce que la recherche y a trouvé** (#23737) : son nom clair, et ses
/// stickers dans l'ordre de la recherche.
public struct StickerCatalogueElsewhere: Equatable, Sendable {
    public let slug: String
    public let name: String
    public let entries: [StickerCatalogueEntry]

    public init(slug: String, name: String, entries: [StickerCatalogueEntry]) {
        self.slug = slug
        self.name = name
        self.entries = entries
    }

    /// L'en-tête de sa section dans la recherche : envoyer l'un de ses stickers installe le pack.
    public var title: String {
        String(format: String(localized: "sticker.flat.search.inPack", defaultValue: "Dans le pack « %@ »",
                              bundle: .module), name)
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

// MARK: - Ce que l'hôte dit à la vue

/// **Ce que l'endroit où la vue s'ouvre lui dit** (#23116, #23097) : la puce que
/// l'hôte tient lui-même (le panneau d'ajout porte ses puces EN HAUT, la vue
/// n'en dessine alors aucune), les stickers que le texte appelle et celui qu'il
/// a mis en avant, et l'accent de l'hôte.
/// **La recherche que l'hôte tient** (#26246) : son texte s'ajoute à la puce montrée, ou porte partout. `nothing` dit
/// ce qu'il montre quand rien ne répond (`true` : une autre puce, elle, répond).
public struct StickerFlatHostSearch {
    public let text: String
    public let everywhere: Bool
    public let nothing: (Bool) -> (title: String, action: MeeshyStateBlockAction)

    public init(text: String, everywhere: Bool, nothing: @escaping (Bool) -> (title: String, action: MeeshyStateBlockAction)) {
        self.text = text
        self.everywhere = everywhere
        self.nothing = nothing
    }

    /// L'invite du champ : celle que KLIPY impose sous sa puce, sinon celle des stickers.
    public static func prompt(for chip: StickerFlatChip) -> String {
        chip == .gif ? StickerGifShelf.searchPrompt : StickerFlatSearchField.stickersPrompt
    }
}

public struct StickerFlatHost {
    /// La puce montrée, quand l'hôte dessine la rangée ; `nil` : la vue a la sienne.
    public let chip: StickerFlatChip?
    public let suggested: [StickerShelfItem]
    /// Le mot du texte qui a appelé « Suggérés », tel qu'écrit.
    public let suggestedWord: String?
    /// « Suggérés » vient du texte en cours : la vue s'ouvre sur lui. Le moment (#23125) le remplit aussi
    /// quand le texte n'appelle rien, sans prendre la place de Récents.
    public let suggestedFromText: Bool
    /// L'identifiant (`StickerShelfItem.id`) du sticker que la barre a mis en avant.
    public let highlighted: String?
    /// Le sticker de la barre est le plus récent : la vue s'ouvre sur Récents.
    public let fromRecent: Bool
    /// Le message de la zone de saisie : le champ Message des Instants le montre et le suit (#23188).
    public let draft: String
    /// L'onglet des Instants que la rangée de l'hôte montre ; `nil` : la vue dessine la sienne (#23220).
    public let instantTab: StickerInstantTab?
    /// Le champ de recherche de l'hôte ; `nil` : la vue garde le sien.
    public let search: StickerFlatHostSearch?
    public let accent: Color

    public init(chip: StickerFlatChip? = nil, suggested: [StickerShelfItem] = [], suggestedWord: String? = nil,
                suggestedFromText: Bool = false, highlighted: String? = nil, fromRecent: Bool = false,
                draft: String = "", instantTab: StickerInstantTab? = nil, search: StickerFlatHostSearch? = nil,
                accent: Color) {
        self.instantTab = instantTab
        self.search = search
        self.chip = chip
        self.suggested = suggested
        self.suggestedWord = suggestedWord
        self.suggestedFromText = suggestedFromText
        self.highlighted = highlighted
        self.fromRecent = fromRecent
        self.draft = draft
        self.accent = accent
    }
}

public struct StickerFlatHostKey: EnvironmentKey {
    public static let defaultValue: StickerFlatHost? = nil
}

extension EnvironmentValues {
    public var stickerFlatHost: StickerFlatHost? {
        get { self[StickerFlatHostKey.self] }
        set { self[StickerFlatHostKey.self] = newValue }
    }
}

extension View {
    public func stickerFlatHostProvided(_ host: StickerFlatHost?) -> some View {
        environment(\.stickerFlatHost, host)
    }
}
