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
    /// Rien encore, et une liste de l'onglet se lit toujours : on ne conclut pas.
    case reading

    static func of(isSearching: Bool, inFilter: Int, isReading: Bool = false,
                   inTab: @autoclosure () -> Int) -> ComposerPanelSearchOutcome {
        guard isSearching, inFilter == 0 else { return .list }
        if inTab() > 0 { return .elsewhere }
        return isReading ? .reading : .nothing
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
        if outcome == .reading {
            ProgressView()
                .tint(tint)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .padding(.top, MeeshySpacing.xl)
        } else {
            found
        }
    }

    /// Clavier ouvert, la place manque : l'image cède la sienne au bouton, qui reste entier au-dessus des onglets.
    private var found: some View {
        ViewThatFits(in: .vertical) {
            block(showsImage: true)
            block(showsImage: false)
        }
    }

    private func block(showsImage: Bool) -> some View {
        let room = showsImage ? MeeshySpacing.lg : MeeshySpacing.sm
        return ScrollView(.vertical, showsIndicators: false) {
            MeeshyStateBlock(kind: .empty, title: title, primary: action, art: .none, tint: tint, isOverContent: !showsImage,
                             announces: false, systemImage: "magnifyingglass")
                .padding(.vertical, room)
        }
        // La lueur de l'image déborde de la marge : elle s'y éteint, au lieu d'être coupée net sous les puces.
        .mask {
            VStack(spacing: 0) {
                LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom).frame(height: room)
                Color.black
            }
        }
    }

    var title: String {
        guard outcome == .elsewhere else {
            return String(localized: "common.no-results", defaultValue: "Aucun résultat", bundle: .main)
        }
        return String(format: String(localized: "composer.panel.search.emptyInFilter", defaultValue: "Rien dans « %@ »", bundle: .main),
                      filterName)
    }

    var action: MeeshyStateBlockAction {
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

/// **La recherche du panneau, remise à la page de l'onglet** (#26246) : le panneau tient le champ et son texte, la page
/// filtre ce qu'elle montre. `nil` hors du panneau (feuille Sources, « Choisir un lieu ») : la page garde son champ.
struct ComposerPanelQuery {
    let text: String
    let everywhere: Bool
    let write: (String) -> Void
    /// Chercher partout, ou revenir au filtre.
    let onEverywhere: (Bool) -> Void
    /// Une page qui n'a rien à chercher le dit : le panneau ne montre pas de champ.
    let onSearchable: (Bool) -> Void

    var words: ComposerContactQuery { ComposerContactQuery(text) }
    var isSearching: Bool { !words.isEmpty }
}

private struct ComposerPanelQueryKey: EnvironmentKey {
    static let defaultValue: ComposerPanelQuery? = nil
}

extension EnvironmentValues {
    var composerPanelQuery: ComposerPanelQuery? {
        get { self[ComposerPanelQueryKey.self] }
        set { self[ComposerPanelQueryKey.self] = newValue }
    }
}

extension ComposerDrawerSelection {
    /// Un onglet se cherche tant que sa page ne dit pas le contraire ; le Kernel, seulement une fois ouvert et rempli.
    func isSearchable(_ tab: ComposerDrawerTab) -> Bool { searchable[tab] ?? (tab != .kernel) }

    /// Le texte d'un onglet et ses gestes. L'onglet Meeshy a une puce qui montre tous ses fichiers : y chercher
    /// partout, c'est aller sur elle.
    static func query(_ tab: ComposerDrawerTab, in selection: Binding<ComposerDrawerSelection>?) -> ComposerPanelQuery? {
        guard let selection else { return nil }
        return ComposerPanelQuery(
            text: selection.wrappedValue.searches[tab] ?? "",
            everywhere: selection.wrappedValue.searchesEverywhere.contains(tab),
            write: { text in
                if text.isEmpty { selection.wrappedValue.clearSearch(tab) } else { selection.wrappedValue.searches[tab] = text }
            },
            onEverywhere: { everywhere in
                if tab == .meeshy {
                    guard everywhere else { return }
                    selection.wrappedValue.meeshyChip = .file(.recents)
                } else if everywhere {
                    selection.wrappedValue.searchesEverywhere.insert(tab)
                } else if selection.wrappedValue.searchesEverywhere.contains(tab) {
                    selection.wrappedValue.searchesEverywhere.remove(tab)
                }
            },
            onSearchable: { now in
                if selection.wrappedValue.isSearchable(tab) != now { selection.wrappedValue.searchable[tab] = now }
            })
    }
}

extension MeeshyAddPanelFilters {
    /// « Chercher partout » : aucune puce n'est choisie, en toucher une y revient. Le geste est le MÊME dans les deux
    /// cas : une puce dont l'aspect ne change pas garde celui de son premier rendu.
    func searched(_ query: ComposerPanelQuery) -> MeeshyAddPanelFilters {
        MeeshyAddPanelFilters(chips: chips, selection: query.everywhere ? [] : selection, label: label, mode: mode) {
            [onChange] chosen, tapped in
            query.onEverywhere(false)
            onChange(chosen, tapped)
        }
    }
}

extension ComposerPanelNothingFound {
    init(outcome: ComposerPanelSearchOutcome, filterName: String, tint: Color, query: ComposerPanelQuery) {
        self.init(outcome: outcome, filterName: filterName, tint: tint, onEverywhere: { query.onEverywhere(true) },
                  onClear: { query.write("") })
    }
}

/// Une page qui a son propre champ hors du panneau suit, dedans, le texte du panneau.
struct ComposerPanelQueryFollowing: ViewModifier {
    @Binding var query: String
    var isSearchable = true
    @Environment(\.composerPanelQuery) private var panel

    func body(content: Content) -> some View {
        content
            .onAppear {
                follow(panel?.text)
                panel?.onSearchable(isSearchable)
            }
            .adaptiveOnChange(of: panel?.text) { _, text in follow(text) }
            .adaptiveOnChange(of: isSearchable) { _, now in panel?.onSearchable(now) }
    }

    private func follow(_ text: String?) {
        if let text, text != query { query = text }
    }
}
