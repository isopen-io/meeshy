import SwiftUI
import MeeshyUI

/// Ce que dit une page du panneau quand la recherche n'a rien trouvé dans le filtre choisi (#26246), la même règle sur
/// chaque onglet : jamais de résultats voisins passés sous silence, jamais de filtre changé sans toucher.
nonisolated enum ComposerPanelSearchOutcome: Equatable, Sendable {
    /// Des résultats, ou rien de cherché : la liste.
    case list
    /// Rien dans ce filtre, mais ailleurs dans l'onglet : « Chercher partout », le texte gardé.
    case elsewhere
    /// Rien nulle part : effacer la recherche.
    case nothing

    static func of(isSearching: Bool, inFilter: Int, inTab: @autoclosure () -> Int) -> ComposerPanelSearchOutcome {
        guard isSearching, inFilter == 0 else { return .list }
        return inTab() > 0 ? .elsewhere : .nothing
    }
}

/// Le bloc commun aux onglets : « Rien dans « Récents » » et « Chercher partout », ou « Aucun résultat » et effacer.
struct ComposerPanelNothingFound: View {
    let outcome: ComposerPanelSearchOutcome
    let filterName: String
    let tint: Color
    let onEverywhere: () -> Void
    let onClear: () -> Void

    var body: some View {
        ScrollView(.vertical, showsIndicators: false) {
            MeeshyStateBlock(kind: .empty, title: title, primary: action, art: .none, tint: tint, announces: false,
                             systemImage: "magnifyingglass")
                .padding(.vertical, MeeshySpacing.lg)
        }
    }

    private var title: String {
        guard outcome == .elsewhere else {
            return String(localized: "common.no-results", defaultValue: "Aucun résultat", bundle: .main)
        }
        return String(format: String(localized: "composer.panel.search.emptyInFilter", defaultValue: "Rien dans « %@ »", bundle: .main),
                      filterName)
    }

    private var action: MeeshyStateBlockAction {
        guard outcome == .elsewhere else {
            return MeeshyStateBlockAction(title: String(localized: "common.clear-search", defaultValue: "Effacer la recherche", bundle: .main),
                                          systemImage: "xmark.circle", perform: onClear)
        }
        return MeeshyStateBlockAction(title: String(localized: "search.everywhere", defaultValue: "Chercher partout", bundle: .main),
                                      systemImage: "magnifyingglass", perform: onEverywhere)
    }
}

extension ComposerDrawerSelection {
    /// La recherche d'un onglet, dont le panneau garde le texte.
    static func search(_ tab: ComposerDrawerTab, prompt: String, in selection: Binding<ComposerDrawerSelection>,
                       onFocusChange: ((Bool) -> Void)?) -> MeeshyAddPanelSearch {
        MeeshyAddPanelSearch(label: prompt, prompt: prompt, text: Binding(
            get: { selection.wrappedValue.searches[tab] ?? "" },
            set: { text in
                if text.isEmpty { selection.wrappedValue.clearSearch(tab) } else { selection.wrappedValue.searches[tab] = text }
            }), onFocusChange: onFocusChange)
    }
}
