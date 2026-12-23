import SwiftUI

/// **L'onglet ouvert en entier (G3, G4, #24358, #26142).** Au plus haut, continuer de glisser la poignée fait
/// grandir l'onglet COURANT, de façon continue : ni rangée d'onglets, ni barre — la poignée et le nom de l'onglet.
/// La poignée ne change JAMAIS d'onglet : le Kernel reste le Kernel, à la montée comme à la descente.
nonisolated enum ComposerWholeGallery {
    /// La barre ne l'offre que si elle sert la grille des médias sur la Galerie.
    static func isOffered(_ offer: ComposerAttachmentOffer) -> Bool {
        offer.recentMediaStrip && ComposerDrawerTabs.tabs(offer: offer).contains(.gallery)
    }

    /// Les filtres d'un panneau entier : la Galerie perd les siens (G3), les autres onglets gardent les leurs.
    static func filters<Served>(_ served: [ComposerDrawerTab: Served], whole: Bool) -> [ComposerDrawerTab: Served] {
        whole ? served.filter { $0.key != .gallery } : served
    }

    /// La barre se retire quand l'onglet prend la fenêtre.
    static func hidesBar(panelOpen: Bool, detent: ComposerPanelDetent) -> Bool {
        panelOpen && detent == .whole
    }
}

/// **L'onglet que la poignée agrandit** : celui qu'on regarde, sinon celui où le panneau s'est ouvert. Tout en haut,
/// la Galerie passe le relais à la photothèque d'Apple (#26142) ; les autres grandissent.
struct ComposerGrownTab {
    /// Le temps que la feuille d'Apple couvre le panneau : il ne redescend que caché, jamais sous les yeux.
    static let coveredDelay: TimeInterval = ComposerLibraryHandoff.expandDelay + 0.6

    let title: String
    /// `nil` : l'onglet reste celui de Meeshy, en entier.
    let openLibrary: (() -> Void)?

    static func of(chosen: ComposerDrawerTab?, seed: ComposerAddPanelSeed, offer: ComposerAttachmentOffer,
                   library: @escaping () -> Void) -> Self {
        let tab = chosen ?? seed.openingTab(among: ComposerDrawerTabs.tabs(offer: offer))
        return Self(title: tab?.label ?? "", openLibrary: tab == .gallery && offer.photoLibrary ? library : nil)
    }

    /// Seule la montée ouvre la photothèque : un panneau déjà entier, ou qui redescend, ne la rouvre pas.
    static func reachesTop(from detent: ComposerPanelDetent, to next: ComposerPanelDetent) -> Bool {
        detent != .whole && next == .whole
    }
}

/// La barre retirée, sans la démonter : sa hauteur mesurée reste celle que les
/// détentes lisent, et elle revient dans le même ressort que le panneau.
struct ComposerWholeGalleryChrome: ViewModifier {
    let hidden: Bool

    func body(content: Content) -> some View {
        content
            .frame(height: hidden ? 0 : nil, alignment: .top)
            .clipped()
            .opacity(hidden ? 0 : 1)
            .accessibilityHidden(hidden)
            .allowsHitTesting(!hidden)
    }
}
