import SwiftUI
import MeeshySDK

// MARK: - Les boutiques du seul créateur, dans la page (#26352)

/// **Quelle boutique la page montre** — le calcul, pur.
public enum PublisherShopBrowsing {
    /// Les boutiques offertes : celles que la lecture du créateur donne ; avant elle, celles que la
    /// vitrine lui connaît déjà — les puces ne surgissent pas après coup.
    public static func shops(read: [PublisherShopKind]?, listed: [PublisherShopKind]) -> [PublisherShopKind] {
        read ?? listed
    }

    /// La boutique montrée : celle qu'on a choisie, sinon celle que la porte ouvre, sinon la première
    /// offerte ; `nil` quand le créateur n'en remplit aucune.
    public static func shown(chosen: PublisherShopKind?, opening: PublisherShopKind,
                             among shops: [PublisherShopKind]) -> PublisherShopKind? {
        let wanted: [PublisherShopKind?] = [chosen, opening]
        return wanted.compactMap { $0 }.first { shops.contains($0) } ?? shops.first
    }
}

extension PackShowcaseContext {
    /// Le contexte d'un domaine lu dans UN magasin : ses rangées, ses gestes en vol, son geste.
    static func reading(_ store: PackShopStore, domain: PackDomain, language: String,
                        usageText: ((FrameUsage) -> String)?, rankName: ((GloryRank) -> String)?,
                        onEarnMeeshes: (() -> Void)?) -> PackShowcaseContext {
        let balance = store.state.balance
        let rows = (store.state.packs(in: domain) ?? []).map {
            UnifiedShopView.row($0, language: language, usageText: usageText, rankName: rankName, balance: balance)
        }
        let prefix = "\(domain.rawValue)."
        let pending = Set(store.state.pending.filter { $0.hasPrefix(prefix) }.map { String($0.dropFirst(prefix.count)) })
        return PackShowcaseContext(rows: rows, pending: pending, wearer: .current,
                                   onToggle: { slug in Task { await store.tap(domain: domain, slug: slug) } },
                                   catalogue: store.state, language: language, onEarnMeeshes: onEarnMeeshes)
    }
}

/// **Les boutiques d'un créateur, posées dans la page de la Boutique** : quand il est le seul, on
/// arrive chez lui sans passer par la liste des créateurs ni par sa fiche. Ses cartes et la fiche
/// d'un pack lisent UN magasin — le sien —, donc un pack téléchargé ici l'est aussi dans sa fiche.
struct PublisherShopsBrowser: View {
    @StateObject private var showcase: PackShowcaseModel
    private let creator: PublisherDirectoryEntry
    private let opening: PublisherShopKind
    private let language: String
    private let usageText: ((FrameUsage) -> String)?
    private let rankName: ((GloryRank) -> String)?
    private let onEarnMeeshes: (() -> Void)?

    init(creator: PublisherDirectoryEntry, opening: PublisherShopKind, language: String = "fr",
         usageText: ((FrameUsage) -> String)? = nil, rankName: ((GloryRank) -> String)? = nil,
         designs: (any PackElementDesignProviding)? = nil, onEarnMeeshes: (() -> Void)? = nil) {
        self.creator = creator
        self.opening = opening
        self.language = language
        self.usageText = usageText
        self.rankName = rankName
        self.onEarnMeeshes = onEarnMeeshes
        _showcase = StateObject(wrappedValue: PackShowcaseModel(designs: designs, language: language))
    }

    var body: some View {
        PublisherShopsBoard(creator: creator, opening: opening, model: showcase,
                            store: showcase.publisherShopStore(for: creator.publisher.slug),
                            language: language, usageText: usageText, rankName: rankName,
                            onEarnMeeshes: onEarnMeeshes)
    }
}

/// Les puces des boutiques que le créateur remplit — absentes quand il n'en a qu'une —, puis les
/// packs de la boutique choisie. Stickers d'abord, sauf si la porte en nomme une autre.
struct PublisherShopsBoard: View {
    let creator: PublisherDirectoryEntry
    let opening: PublisherShopKind
    @ObservedObject var model: PackShowcaseModel
    @ObservedObject var store: PackShopStore
    var language: String = "fr"
    var usageText: ((FrameUsage) -> String)?
    var rankName: ((GloryRank) -> String)?
    var onEarnMeeshes: (() -> Void)?

    @State private var chosen: PublisherShopKind?
    @State private var query = ""

    var body: some View {
        let shops = PublisherShopBrowsing.shops(read: PublisherShopCatalog.kinds(in: store.state), listed: creator.shops)
        let shown = PublisherShopBrowsing.shown(chosen: chosen, opening: opening, among: shops)
        LazyVStack(alignment: .leading, spacing: MeeshySpacing.md) {
            if shops.count > 1 {
                chips(shops, shown: shown)
            }
            if let shown {
                PublisherShopPackList(kind: shown, query: $query, model: model, store: store,
                                      language: language, onRoute: { open($0) })
            } else {
                Text(String(localized: "shop.empty", defaultValue: "Rien à découvrir ici pour l’instant.", bundle: .module))
                    .font(MeeshyFont.relative(13))
                    .foregroundStyle(.secondary)
            }
        }
        .task(id: creator.publisher.slug) { await store.load() }
        .onDisappear { store.dismissFailure() }
        .packShowcase(model) { context(for: $0) }
    }

    private func chips(_ shops: [PublisherShopKind], shown: PublisherShopKind?) -> some View {
        MeeshyChipRow(shops.map { MeeshyChip(id: $0, title: $0.title) },
                      selection: shown.map { Set([$0]) } ?? [],
                      label: String(localized: "shop.domain.label", defaultValue: "Type de pack", bundle: .module),
                      surface: .theme,
                      onChange: { _, tapped in
                          chosen = tapped
                          query = ""
                          store.dismissFailure()
                      })
            .accessibilityIdentifier("shop.creator.kinds")
    }

    private func open(_ route: PackShowcaseRoute) {
        guard case .pack(let target) = route else { return }
        model.openDetail(domain: target.domain, slug: target.slug)
    }

    private func context(for domain: PackDomain) -> PackShowcaseContext {
        PackShowcaseContext.reading(store, domain: domain, language: language, usageText: usageText,
                                    rankName: rankName, onEarnMeeshes: onEarnMeeshes)
    }
}

/// **Les packs d'une boutique de créateur** : le champ de recherche quand la liste est longue, puis
/// une carte par pack, dans l'ordre servi. La page d'une boutique et la Boutique à un seul créateur
/// montent la même liste ; chacune tient la requête, et la vide quand elle change de boutique.
struct PublisherShopPackList: View {
    let kind: PublisherShopKind
    @Binding var query: String
    @ObservedObject var model: PackShowcaseModel
    @ObservedObject var store: PackShopStore
    var language: String = "fr"
    let onRoute: (PackShowcaseRoute) -> Void

    static var searchPrompt: String {
        String(localized: "shop.search.prompt", defaultValue: "Chercher un pack", bundle: .module)
    }

    var body: some View {
        if store.state.failure != nil {
            Text(String(localized: "sticker.shop.failed", defaultValue: "Le pack n’a pas pu changer d’état. Réessaie.",
                        bundle: .module))
                .font(MeeshyFont.relative(13, weight: .medium))
                .foregroundStyle(MeeshyColors.error)
        }
        content
    }

    @ViewBuilder
    private var content: some View {
        if store.state.sections == nil, store.loadFailed {
            PublisherShopRetry { Task { await store.load() } }
        } else if store.state.sections == nil {
            ForEach(0..<3, id: \.self) { _ in
                RoundedRectangle(cornerRadius: MeeshyRadius.md)
                    .fill(Color.primary.opacity(0.05))
                    .frame(height: 140)
            }
            .accessibilityHidden(true)
        } else {
            packs(PublisherShopCatalog.items(of: kind, in: store.state))
        }
    }

    @ViewBuilder
    private func packs(_ items: [PublisherShopItem]) -> some View {
        let found = PackShopSearch.shown(items, query: query, language: language) { $0.pack }
        if PackShopSearch.isOffered(packCount: items.count) {
            MeeshyField(Self.searchPrompt, text: query, input: .search, prompt: Self.searchPrompt,
                        onChange: { query = $0 })
                .accessibilityIdentifier("shop.search")
        }
        if found.isEmpty {
            Text(String(localized: "shop.empty", defaultValue: "Rien à découvrir ici pour l’instant.", bundle: .module))
                .font(MeeshyFont.relative(13))
                .foregroundStyle(.secondary)
        }
        ForEach(found) { item in
            PublisherShopPackCard(item: item, row: UnifiedShopView.row(item.pack, language: language,
                                                                       balance: store.state.balance),
                                  busy: store.state.pending.contains(PackShopState.key(item.domain, item.pack.slug)),
                                  model: model,
                                  onOpen: { onRoute(.pack(PackDetailTarget(domain: item.domain, slug: item.pack.slug))) },
                                  onToggle: { Task { await store.tap(domain: item.domain, slug: item.pack.slug) } })
        }
    }
}
