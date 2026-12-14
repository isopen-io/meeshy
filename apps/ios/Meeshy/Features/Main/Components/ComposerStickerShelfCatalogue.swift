import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Le catalogue Meeshy dans l'onglet Stickers du panneau (#22939)

/// **Ce que « Suggérés » propose** : un Mee, ou un sticker du catalogue Meeshy que le sens du texte appelle.
nonisolated extension ComposerStickerShelf {

    nonisolated enum Item: Hashable, Identifiable, Sendable {
        case mee(MeeSticker)
        /// `title` : le titre du sticker dans la langue de l'interface, celui que le lecteur d'écran dit.
        case catalogue(StickerCatalogueEntry, title: String)

        var id: String {
            switch self {
            case .mee(let sticker): sticker.id
            case .catalogue(let entry, _): entry.templateId
            }
        }

        var meeSticker: MeeSticker? {
            guard case .mee(let sticker) = self else { return nil }
            return sticker
        }

        /// La même case dans la vue à plat du SDK (#23116).
        var shelfItem: StickerShelfItem {
            switch self {
            case .mee(let sticker): .mee(sticker)
            case .catalogue(let entry, _): .catalogue(entry)
            }
        }

        /// Ce que la palette retient de cette case : la même entrée à l'envoi et à l'épinglage.
        var usage: StickerUsageEntry {
            switch self {
            case .mee(let sticker): .mee(sticker)
            case .catalogue(let entry, _): .catalogue(templateId: entry.templateId)
            }
        }
    }

    /// Au plus deux rangées de stickers du catalogue dans « Suggérés » : les Mee que le texte appelle gardent
    /// la tête, leurs voisins d'intention la fin.
    static let catalogueSuggestionLimit = 8
    /// Le sens appelle aussi des stickers que ce binaire n'offre pas : on en demande assez pour remplir.
    static let catalogueSuggestionReach = 32

    /// Les stickers du catalogue que le SENS du texte appelle, par mot, dernier mot et humeur. Tout se lit
    /// sur l'appareil : aucun texte ne part au serveur.
    static func suggestions(for reading: ComposerTextReading, in catalogue: StickerCatalogueSource) -> [Item] {
        guard !reading.isBlank else { return [] }
        let matches = catalogue.index.suggestions(
            for: reading.text,
            options: StickerQueryOptions(limit: catalogueSuggestionReach)
        )
        let offered = matches.map(\.entry).filter { catalogue.offeredIds.contains($0.id) }
        return offered.prefix(catalogueSuggestionLimit).map { .catalogue($0, title: catalogue.title(of: $0)) }
    }

    /// **Les semblables d'un sticker** : les stickers du catalogue que ses mots-clés et son titre appellent, puis
    /// les Mee de la même intention. Tout se lit sur l'appareil.
    static func similar(to sticker: MeeSticker, catalog: [MeeSticker], in catalogue: StickerCatalogueSource?) -> [Item] {
        let neighbours = catalog.filter { $0.intent == sticker.intent && $0.id != sticker.id }.map(Item.mee)
        guard let catalogue, let entry = catalogue.index.entry(templateId: sticker.templateId) else { return neighbours }
        let meaning = (entry.keywords + [entry.title]).joined(separator: " ")
        let matches = catalogue.index.suggestions(for: meaning, options: StickerQueryOptions(limit: catalogueSuggestionReach))
        let offered = matches.map(\.entry).filter { catalogue.offeredIds.contains($0.id) }
        return offered.prefix(catalogueSuggestionLimit).map { Item.catalogue($0, title: catalogue.title(of: $0)) } + neighbours
    }

    /// Ce que le MOMENT appelle quand le texte n'appelle rien (#23125) : un mardi matin de décembre, Mardi, Le
    /// matin, Décembre, Hiver — la fête du jour en tête, l'heure pile à moins d'une demi-heure. Tout se lit sur
    /// l'appareil.
    static func momentary(_ moment: StickerMomentReading?, in catalogue: StickerCatalogueSource?) -> Suggested? {
        guard let moment, let catalogue else { return nil }
        let items = StickerMoment.now(catalogue.faced, reading: moment)
            .prefix(suggestedLimit)
            .map { Item.catalogue($0, title: catalogue.title(of: $0)) }
        return items.isEmpty ? nil : Suggested(items: Array(items), word: nil, fromText: false)
    }

    /// Le moment de l'appareil maintenant : son heure, son fuseau. Aucun service de l'app ne donne la météo.
    static func momentNow(at date: Date = Date(), in timeZone: TimeZone = .current) -> StickerMomentReading {
        StickerMoment.reading(at: date, in: timeZone)
    }

    /// Le catalogue tel que ce binaire l'offre, la copie de l'appareil d'abord. `nil` tant qu'il n'a jamais
    /// répondu : les sections ne portent alors que des Mee.
    static func loadCatalogue(
        store: any StickerCatalogueStoreProviding = StickerCatalogueStore.shared,
        films: any StickerFilmIndexProviding = StickerFilmStore.shared,
        language: String = StickerCatalogueInterface.language
    ) async -> StickerCatalogueSource? {
        await StickerCatalogueSource.load(catalogue: store, films: films, language: language)
    }
}

/// **Le catalogue Meeshy que l'onglet Stickers du panneau sert** (#22939), gardé pour la session.
///
/// Le panneau le relit à chaque ouverture, la copie de l'appareil d'abord ; ce qu'il a déjà lu reste servi
/// pendant la relecture, et une relecture qui échoue ne le retire pas. Le panneau s'ouvre donc avec ses
/// sections complètes dès sa deuxième ouverture, sans attendre.
///
/// Il n'offre que les packs que la vitrine dit INSTALLÉS (#23737) : aucun pack ne se télécharge sans un geste.
/// La recherche montre ensuite le contenu des packs à ajouter, et envoyer un de leurs stickers installe le pack.
@MainActor
final class ComposerStickerCatalogue: ObservableObject {
    static let shared = ComposerStickerCatalogue()

    @Published private(set) var source: StickerCatalogueSource?
    /// Le catalogue tel qu'il a été lu, avant que la vitrine le réduise.
    private var read: StickerCatalogueSource?
    private var reach: StickerPackReach
    private var isReading = false
    private let readCatalogue: @MainActor () async -> StickerCatalogueSource?
    private let readInstants: @MainActor () async -> (StickerCatalogueInstantIndex, StickerFilmIndex)?
    private let shop: PackShopStore
    private let installedShelf: any InstalledStickerShelfProviding
    private let language: @MainActor () -> String
    private var shopWatch: AnyCancellable?

    init(read: @escaping @MainActor () async -> StickerCatalogueSource? = { await ComposerStickerShelf.loadCatalogue() },
         readInstants: @escaping @MainActor () async -> (StickerCatalogueInstantIndex, StickerFilmIndex)? = {
             await StickerCatalogueSource.loadInstants()
         },
         shop: PackShopStore = PackShopStore(),
         installedShelf: any InstalledStickerShelfProviding = InstalledStickerShelfStore.shared,
         language: @escaping @MainActor () -> String = { StickerCatalogueInterface.language }) {
        self.readCatalogue = read
        self.readInstants = readInstants
        self.shop = shop
        self.installedShelf = installedShelf
        self.language = language
        self.reach = .of(shop.state.sections, language: language())
        shopWatch = shop.$state
            .map(\.sections)
            .removeDuplicates()
            .sink { [weak self] sections in self?.serve(sections: sections) }
    }

    /// Relit le catalogue et la vitrine, ensemble. Un appel pendant une lecture en cours ne relit pas le
    /// catalogue. Le catalogue se sert dès qu'il est lu ; ses Instants (#23591) s'y ajoutent ensuite.
    func refresh() async {
        let shop = shop
        async let shopRead: Void = shop.load(domains: [.sticker])
        await refreshCatalogue()
        await shopRead
    }

    /// Envoyer un sticker d'un pack à AJOUTER installe ce pack, à l'instant, sans retenir l'envoi (#23737). Un
    /// sticker d'un pack déjà installé, ou que la vitrine ne sert pas, n'installe rien.
    func adopt(_ entry: StickerCatalogueEntry) async {
        guard let slug = source?.packToAdopt(for: entry) else { return }
        await shop.tap(domain: .sticker, slug: slug)
        guard reach.installed.contains(slug) else { return }
        await installedShelf.refresh()
    }

    private func refreshCatalogue() async {
        guard !isReading else { return }
        isReading = true
        let fresh = await readCatalogue()
        guard let fresh else {
            isReading = false
            return
        }
        serve(fresh.servingInstants(read?.instants ?? [:]))
        let instants = await readInstants()
        isReading = false
        guard let (index, blankFilms) = instants else { return }
        serve(fresh.servingInstants(index, blankFilms: blankFilms))
    }

    private func serve(_ read: StickerCatalogueSource) {
        self.read = read
        source = read.reaching(reach)
    }

    /// `$state` publie AVANT d'écrire : la vitrine se lit dans ce qu'il publie, jamais dans `shop.state`.
    private func serve(sections: [PackShopSection]?) {
        let reach = StickerPackReach.of(sections, language: language())
        guard reach != self.reach || source == nil else { return }
        self.reach = reach
        source = read?.reaching(reach)
    }

    /// Une classe de l'app est isolée au MainActor par défaut : sans ceci, sa libération passerait par
    /// l'exécuteur principal.
    nonisolated deinit {}
}

/// **Ce qui remet au panneau l'état de son onglet Stickers** (#22939) : le même état, relu avec le catalogue
/// Meeshy et la palette tels qu'ils sont maintenant. Épingler un sticker, ou la fin de la lecture du
/// catalogue, refait les puces et les suggérés aussitôt ; le catalogue se relit à l'ouverture du panneau.
struct ComposerStickerShelfServing<Content: View>: View {
    let state: ComposerStickerDrawerState?
    @ObservedObject var catalogue: ComposerStickerCatalogue
    @ObservedObject var usage: StickerUsageStore
    let content: (ComposerStickerDrawerState?) -> Content

    init(state: ComposerStickerDrawerState?, catalogue: ComposerStickerCatalogue = .shared,
         usage: StickerUsageStore = .shared,
         @ViewBuilder content: @escaping (ComposerStickerDrawerState?) -> Content) {
        self.state = state
        self.catalogue = catalogue
        self.usage = usage
        self.content = content
    }

    var body: some View {
        let servesShelf = state != nil
        let served = state?.serving(catalogue.source)
        content(served)
            .task(id: servesShelf) {
                guard servesShelf else { return }
                await catalogue.refresh()
            }
            .adaptiveOnChange(of: served?.chips ?? []) { before, _ in served?.forgetsChoice(leaving: before) }
    }
}
