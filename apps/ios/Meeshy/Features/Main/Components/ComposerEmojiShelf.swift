import SwiftUI
import MeeshyUI

/// **L'onglet Emoji du panneau d'ajout** (écran P5 de
/// `panneau-d-ajout-vue-finale`, bandeau du bas, #22112) : « Récents ·
/// catégories » en puces EN HAUT du panneau (K04), la grille de la puce servie
/// dessous, la poignée de défilement rapide qui nomme la catégorie. « Récents »
/// n'existe que s'il y a un historique : absent, jamais grisé.
enum ComposerEmojiShelf {
    enum Filter: Hashable, Sendable {
        case recents
        case category(Int)

        var key: String {
            switch self {
            case .recents: "recents"
            case .category(let index): "category.\(index)"
            }
        }

        init?(key: String) {
            if key == "recents" {
                self = .recents
                return
            }
            guard key.hasPrefix("category."), let index = Int(key.dropFirst(9)) else { return nil }
            self = .category(index)
        }
    }

    static func filters(recents: [String], categories: [EmojiCategory]) -> [Filter] {
        (recents.isEmpty ? [] : [.recents]) + categories.indices.map { .category($0) }
    }

    /// La puce touchée tant qu'elle est offerte ; sinon Récents s'il y en a, puis la première catégorie.
    static func served(chosen: Filter?, recents: [String], categories: [EmojiCategory]) -> Filter {
        let offered = filters(recents: recents, categories: categories)
        if let chosen, offered.contains(chosen) { return chosen }
        return offered.first ?? .category(0)
    }

    static func emojis(_ filter: Filter, recents: [String], categories: [EmojiCategory]) -> [String] {
        switch filter {
        case .recents: recents
        case .category(let index): categories.indices.contains(index) ? categories[index].emojis : []
        }
    }

    static func title(_ filter: Filter, categories: [EmojiCategory]) -> String {
        switch filter {
        case .recents:
            String(localized: "composer.emojiShelf.recents", defaultValue: "Récents", bundle: .main)
        case .category(let index):
            categories.indices.contains(index) ? categories[index].name : ""
        }
    }
}

/// **Ce que la barre remet à l'onglet Emoji** : l'historique et la puce
/// touchée en entrée ; la puce servie, sa grille, les puces et les repères du
/// panneau en sortie — le même contrat que `ComposerStickerDrawerState`.
struct ComposerEmojiDrawerState {
    let recents: [String]
    let filter: ComposerEmojiShelf.Filter
    let choose: (ComposerEmojiShelf.Filter?) -> Void
    private let categories: [EmojiCategory]

    init(recents: [String], chosen: ComposerEmojiShelf.Filter?, categories: [EmojiCategory] = EmojiCategory.all,
         choose: @escaping (ComposerEmojiShelf.Filter?) -> Void) {
        self.recents = recents
        self.categories = categories
        self.choose = choose
        filter = ComposerEmojiShelf.served(chosen: chosen, recents: recents, categories: categories)
    }

    var emojis: [String] { ComposerEmojiShelf.emojis(filter, recents: recents, categories: categories) }
    var title: String { ComposerEmojiShelf.title(filter, categories: categories) }

    /// Les emojis de la puce (ou de toutes) que la recherche garde, chacun une fois.
    func found(_ text: String, everywhere: Bool) -> [String] {
        var seen: Set<String> = []
        let pool = everywhere ? recents + categories.flatMap(\.emojis) : emojis
        return EmojiDataManager.shared.matching(text, among: pool).filter { seen.insert($0).inserted }
    }

    private var offered: [ComposerEmojiShelf.Filter] {
        ComposerEmojiShelf.filters(recents: recents, categories: categories)
    }

    var filters: MeeshyAddPanelFilters {
        MeeshyAddPanelFilters(
            chips: offered.map { MeeshyChip(id: $0.key, title: ComposerEmojiShelf.title($0, categories: categories)) },
            selection: [filter.key],
            label: String(localized: "composer.emojiShelf.filters", defaultValue: "Catégories d’emojis", bundle: .main)
        ) { [choose] _, tapped in choose(ComposerEmojiShelf.Filter(key: tapped)) }
    }

    var marks: MeeshyAddPanelMarks? {
        MeeshyAddPanelMarks(
            marks: offered.map { MeeshyAddPanelMark(id: $0.key, label: ComposerEmojiShelf.title($0, categories: categories)) },
            current: filter.key,
            label: String(localized: "composer.emojiShelf.marks", defaultValue: "Défiler par catégorie", bundle: .main)
        ) { [choose] mark in choose(ComposerEmojiShelf.Filter(key: mark.id)) }
    }
}

extension ComposerEmojiDrawerState {
    /// Ce que la barre remet : les récents lus à l'ouverture du panneau, la puce qu'elle garde.
    static func bar(selection: Binding<ComposerDrawerSelection>) -> ComposerEmojiDrawerState {
        ComposerEmojiDrawerState(recents: selection.wrappedValue.recents.emojis,
                                 chosen: selection.wrappedValue.emojiFilter) { selection.wrappedValue.emojiFilter = $0 }
    }
}

/// Les emojis récents d'une feuille du panneau, lus une fois à son ouverture.
final class ComposerEmojiRecentsSnapshot: ObservableObject {
    let emojis: [String]

    init(store: UserDefaults = .standard) {
        emojis = RecentEmojiStore.load(from: store)
    }

    nonisolated deinit {}
}
