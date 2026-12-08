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

private struct ComposerPanelTintKey: EnvironmentKey {
    static let defaultValue: Color? = nil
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
    /// onglets restent à l'écran (`ComposerPanelDetents.height(_:besideKeyboard:safeAreaBottom:)`).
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

    /// La teinte du panneau (l'accent de la conversation) pour ce qu'une page dessine elle-même.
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

/// **Ce que l'hôte sert de l'onglet Meeshy** (#22448) : les puces servies et celle qu'on a touchée.
struct ComposerMeeshyWiring {
    var filter: MeeshySpaceFilter
    var onFilter: (MeeshySpaceFilter) -> Void
    var available: [MeeshySpaceFilter]

    var shown: MeeshySpaceFilter { MeeshySpaceFilter.shown(chosen: filter, among: available) }

    var filters: MeeshyAddPanelFilters {
        MeeshyAddPanelFilters(
            chips: available.map { MeeshyChip(id: $0.rawValue, title: $0.label) },
            selection: [shown.rawValue],
            label: MeeshySpaceFilter.rowLabel
        ) { _, tapped in
            if let filter = MeeshySpaceFilter(rawValue: tapped) { onFilter(filter) }
        }
    }

    /// **Ce que la barre sert** : les puces seulement quand l'onglet Meeshy est offert, lues de ce que la passerelle sert.
    @MainActor
    static func bar(offer: ComposerAttachmentOffer, selection: Binding<ComposerDrawerSelection>,
                    memory: GatewayCapabilityMemory = .shared) -> ComposerMeeshyWiring? {
        guard offer.sources else { return nil }
        return ComposerMeeshyWiring(
            filter: selection.wrappedValue.meeshyFilter,
            onFilter: { selection.wrappedValue.meeshyFilter = $0 },
            available: MeeshySpaceFilter.available(mediaLibrary: memory.verdict(.mediaLibrary),
                                                   kernelShown: KernelEntryAvailability.isAvailable(memory: memory)))
    }
}
