import MeeshySDK
import MeeshyUI
import SwiftUI

private struct ComposerMeeshyFilterKey: EnvironmentKey {
    static let defaultValue: MeeshySpaceFilter? = nil
}

/// **Les médias Meeshy que la zone tient déjà** (#22448) : leurs clés (`SourcePieceKey`) dans l'ordre de la zone,
/// et le retrait d'une pièce par sa clé. Posé par l'hôte qui sait relier une pièce à son média ; absent, une tuile
/// se joint sans se numéroter.
struct ComposerSourcePieces {
    let attached: [String]
    let remove: (String) -> Void
    /// Une scène prise dit à l'hôte le lien que le Kernel en garderait (#22820, #26059).
    var onTake: ((String, KernelPublicationMark) -> Void)? = nil
    /// Un média de conversation pris dit de qui il vient, et de quand (#22950).
    var onTakeFile: ((String, KernelProvenance) -> Void)? = nil
}

private struct ComposerSourcePiecesKey: EnvironmentKey {
    static let defaultValue: ComposerSourcePieces? = nil
}

private struct ComposerPanelFieldFocusKey: EnvironmentKey {
    static let defaultValue: ((Bool) -> Void)? = nil
}

private struct ComposerPanelNeedsKey: EnvironmentKey {
    static let defaultValue: ((ComposerPanelDetent) -> Void)? = nil
}

private struct ComposerPanelSelectionCapKey: EnvironmentKey {
    static let defaultValue: Int? = nil
}

private struct ComposerPanelTintKey: EnvironmentKey {
    static let defaultValue: Color? = nil
}

private struct ComposerPanelReturnKey: EnvironmentKey {
    static let defaultValue: (() -> Void)? = nil
}

private struct ComposerPanelCloseKey: EnvironmentKey {
    static let defaultValue: (() -> Void)? = nil
}

private struct ComposerPanelRevealBarKey: EnvironmentKey {
    static let defaultValue: (() -> Void)? = nil
}

private struct ComposerPanelPageSendsKey: EnvironmentKey {
    static let defaultValue: ((Bool) -> Void)? = nil
}

private struct ComposerPanelDoorKey: EnvironmentKey {
    static let defaultValue: ((ComposerDrawerTab) -> Void)? = nil
}

extension EnvironmentValues {
    /// La puce de l'onglet Meeshy que le panneau a posée ; `nil` hors du panneau (la feuille Sources garde ses segments).
    var composerMeeshyFilter: MeeshySpaceFilter? {
        get { self[ComposerMeeshyFilterKey.self] }
        set { self[ComposerMeeshyFilterKey.self] = newValue }
    }

    var composerSourcePieces: ComposerSourcePieces? {
        get { self[ComposerSourcePiecesKey.self] }
        set { self[ComposerSourcePiecesKey.self] = newValue }
    }

    /// Un champ DANS le panneau prend ou rend le clavier : le panneau rapetisse pour que la barre, la zone et les
    /// onglets restent à l'écran (`ComposerPanelDetents.height(_:besideKeyboard:)`).
    var composerPanelFieldFocus: ((Bool) -> Void)? {
        get { self[ComposerPanelFieldFocusKey.self] }
        set { self[ComposerPanelFieldFocusKey.self] = newValue }
    }

    /// Une page du panneau a besoin d'une hauteur (le pavé du Kernel, K1) : le panneau y monte, jamais ne descend.
    /// `nil` hors du panneau (feuille Sources, Réglages).
    var composerPanelNeeds: ((ComposerPanelDetent) -> Void)? {
        get { self[ComposerPanelNeedsKey.self] }
        set { self[ComposerPanelNeedsKey.self] = newValue }
    }

    /// Rendre l'onglet d'où l'on venait (« Sortir » de My Kernel, #23117) ; `nil` hors du panneau (Réglages, G6).
    var composerPanelReturn: (() -> Void)? {
        get { self[ComposerPanelReturnKey.self] }
        set { self[ComposerPanelReturnKey.self] = newValue }
    }

    /// Fermer le panneau entier (« Voir dans la conversation » d'un message gardé, #26056) ; `nil` hors du panneau.
    var composerPanelClose: (() -> Void)? {
        get { self[ComposerPanelCloseKey.self] }
        set { self[ComposerPanelCloseKey.self] = newValue }
    }

    /// Une pièce vient de rejoindre la zone de saisie : en plein écran, le panneau reprend sa forme d'avant pour la montrer.
    /// `nil` hors d'une barre (feuille d'une scène, Réglages).
    var composerPanelRevealBar: (() -> Void)? {
        get { self[ComposerPanelRevealBarKey.self] }
        set { self[ComposerPanelRevealBarKey.self] = newValue }
    }

    /// La page montre, ou ne montre plus, son propre « Envoyer (n) » (éléments cochés du Kernel, #26577) : le panneau
    /// efface le sien, qui enverrait le message. `nil` hors du panneau.
    var composerPanelPageSends: ((Bool) -> Void)? {
        get { self[ComposerPanelPageSendsKey.self] }
        set { self[ComposerPanelPageSendsKey.self] = newValue }
    }

    /// La porte d'un onglet chez l'hôte (`ComposerAddPanelWiring.door`, #23118) : une page en ligne ouvre le
    /// sélecteur de l'hôte, jamais un second. `nil` hors du panneau.
    var composerPanelDoor: ((ComposerDrawerTab) -> Void)? {
        get { self[ComposerPanelDoorKey.self] }
        set { self[ComposerPanelDoorKey.self] = newValue }
    }

    /// Combien l'hôte du panneau prend ENCORE d'éléments, ce qu'il tient déjà déduit ; `nil` hors du panneau.
    var composerPanelSelectionCap: Int? {
        get { self[ComposerPanelSelectionCapKey.self] }
        set { self[ComposerPanelSelectionCapKey.self] = newValue }
    }

    /// La couleur de l'hôte (la conversation, la publication qui se compose) pour ce qu'une page dessine elle-même.
    var composerPanelTint: Color? {
        get { self[ComposerPanelTintKey.self] }
        set { self[ComposerPanelTintKey.self] = newValue }
    }
}

/// Un champ d'une page du panneau dit au panneau qu'il prend le clavier, puis qu'il le rend — y compris quand la
/// page disparaît champ actif (le panneau retrouverait sinon une détente rapetissée pour rien).
struct ComposerPanelFieldFocusReport: ViewModifier {
    let focused: Bool
    @Environment(\.composerPanelFieldFocus) private var panelFieldFocus

    func body(content: Content) -> some View {
        content
            .adaptiveOnChange(of: focused) { _, now in panelFieldFocus?(now) }
            .onDisappear { if focused { panelFieldFocus?(false) } }
    }
}

/// **Ce que le panneau répond à ses pages** (#22448, #22450) : un champ qui prend le clavier
/// le rapetisse, une page qui a besoin de place (le pavé du Kernel, K1) le monte — jamais ne le baisse.
/// Un seul site pour les deux clés, hors du type de la barre.
struct ComposerPanelPageRequests: ViewModifier {
    @Binding var fieldFocused: Bool
    @Binding var detent: ComposerPanelDetent
    let reduceMotion: Bool

    func body(content: Content) -> some View {
        content
            .environment(\.composerPanelFieldFocus) { focused in
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) { fieldFocused = focused }
            }
            .environment(\.composerPanelNeeds) { needed in
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) { detent = detent.raised(to: needed) }
            }
    }
}

/// **Où revient le panneau quand une page le rend** (#23117, « Sortir » de My Kernel) : l'onglet d'où l'on venait
/// s'il est encore servi, sinon celui qui précède la page (le suivant pour la première) ; `nil` seule dans le panneau.
nonisolated enum ComposerPanelReturn {
    static func target(leaving current: ComposerDrawerTab, previous: ComposerDrawerTab?,
                       tabs: [ComposerDrawerTab]) -> ComposerDrawerTab? {
        if let previous, previous != current, tabs.contains(previous) { return previous }
        let others = tabs.filter { $0 != current }
        guard let index = tabs.firstIndex(of: current), index > 0 else { return others.first }
        return tabs[index - 1]
    }
}

/// **Une puce de l'onglet Meeshy** (#23087) : un type des fichiers passés par Meeshy, ou une puce de l'espace.
/// « documents » existe des deux côtés : l'identifiant porte son côté, les deux ne se confondent jamais.
nonisolated enum ComposerMeeshyChip: Hashable, Sendable {
    case file(ComposerFilesFilter)
    case space(MeeshySpaceFilter)

    private static let filePrefix = "file."
    private static let spacePrefix = "space."

    var id: String {
        switch self {
        case .file(let filter): return Self.filePrefix + filter.rawValue
        case .space(let filter): return Self.spacePrefix + filter.rawValue
        }
    }

    init?(id: String) {
        if id.hasPrefix(Self.filePrefix), let filter = ComposerFilesFilter(rawValue: String(id.dropFirst(Self.filePrefix.count))) {
            self = .file(filter)
        } else if id.hasPrefix(Self.spacePrefix),
                  let filter = MeeshySpaceFilter(rawValue: String(id.dropFirst(Self.spacePrefix.count))) {
            self = .space(filter)
        } else {
            return nil
        }
    }

    var label: String {
        switch self {
        case .file(let filter): return filter.label
        case .space(let filter): return filter.label
        }
    }
}

/// **La rangée de l'onglet Meeshy** (#23087) : Récents (les fichiers passés par Meeshy, lus sans réseau) en tête,
/// puis l'espace, puis les types de fichier que l'espace ne dit pas déjà — aucun mot deux fois.
nonisolated enum ComposerMeeshyChips {
    /// Le type de fichier qui cède à une puce de l'espace du même sens (« Sons » à « Audios »).
    private static let coveredBySpace: [ComposerFilesFilter: MeeshySpaceFilter] = [.sounds: .audios, .documents: .documents]

    static func served(files: Bool, space: [MeeshySpaceFilter]) -> [ComposerMeeshyChip] {
        guard files else { return space.map(ComposerMeeshyChip.space) }
        let types = ComposerFilesFilter.allCases.filter { $0 != .recents && coveredBySpace[$0].map(space.contains) != true }
        return [.file(.recents)] + space.map(ComposerMeeshyChip.space) + types.map(ComposerMeeshyChip.file)
    }

    /// La puce montrée : celle qu'on a touchée tant qu'elle est servie, sinon la première.
    static func shown(chosen: ComposerMeeshyChip?, among chips: [ComposerMeeshyChip]) -> ComposerMeeshyChip? {
        guard let chosen, chips.contains(chosen) else { return chips.first }
        return chosen
    }
}

/// **Ce que l'hôte sert de l'onglet Meeshy** (#22448, #23087) : la puce touchée et les puces de l'espace servies
/// (vides sans espace) ; les fichiers viennent de `ComposerFilesWiring`.
struct ComposerMeeshyWiring {
    var chosen: ComposerMeeshyChip?
    var onChip: (ComposerMeeshyChip) -> Void
    var space: [MeeshySpaceFilter]

    func chips(files: Bool) -> [ComposerMeeshyChip] { ComposerMeeshyChips.served(files: files, space: space) }

    func shown(files: Bool) -> ComposerMeeshyChip? { ComposerMeeshyChips.shown(chosen: chosen, among: chips(files: files)) }

    /// Les puces servies, puis « Parcourir… » quand les fichiers sont servis : il ouvre l'app Fichiers sans changer
    /// la puce (écran P3).
    func filters(files: Bool, browse: @escaping () -> Void) -> MeeshyAddPanelFilters {
        let served = chips(files: files)
        let browseChip = files ? [MeeshyChip(id: ComposerFilesFilter.browseChipId, title: ComposerFilesFilter.browseLabel)] : []
        return MeeshyAddPanelFilters(
            chips: served.map { MeeshyChip(id: $0.id, title: $0.label) } + browseChip,
            selection: Set([shown(files: files)?.id].compactMap { $0 }),
            label: MeeshySpaceFilter.rowLabel
        ) { _, tapped in
            guard let chip = ComposerMeeshyChip(id: tapped) else { return browse() }
            onChip(chip)
        }
    }

    /// **Ce que la barre sert** : la puce tenue par le panneau, dès que l'onglet Meeshy est offert ; les puces de
    /// l'espace lues de ce que la passerelle sert, seulement quand l'espace est offert.
    @MainActor
    static func bar(offer: ComposerAttachmentOffer, selection: Binding<ComposerDrawerSelection>) -> ComposerMeeshyWiring? {
        guard offer.file || offer.sources else { return nil }
        return ComposerMeeshyWiring(
            chosen: selection.wrappedValue.meeshyChip,
            onChip: { selection.wrappedValue.meeshyChip = $0 },
            space: offer.sources ? MeeshySpaceFilter.available(mediaLibrary: selection.wrappedValue.mediaLibraryVerdict) : [])
    }
}

extension ComposerMeeshyChip {
    /// L'invite de recherche de la puce montrée (#26246) : le panneau tient le champ, la puce dit ce qu'on y cherche.
    var searchPrompt: String {
        switch self {
        case .file: return String(localized: "composer.files.search", defaultValue: "Rechercher un fichier", bundle: .main)
        case .space(.links): return ComposerLinksCopy.search
        case .space(let filter) where filter.searchesConversations:
            return String(localized: "meeshySpace.search", defaultValue: "Chercher dans mes médias", bundle: .main)
        case .space:
            return String(localized: "meeshySpace.search.publications", defaultValue: "Chercher dans mes publications", bundle: .main)
        }
    }
}
