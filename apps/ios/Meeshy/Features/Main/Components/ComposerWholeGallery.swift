import SwiftUI

/// **Toute la galerie (G3, G4, #24358).** Au plus haut, continuer de glisser la
/// poignée fait paraître toute la galerie, de façon continue et discrète : ni
/// onglets, ni puces, ni barre — la poignée et « Galerie ». Redescendre ramène
/// le panneau sous le champ, sur la Galerie.
nonisolated enum ComposerWholeGallery {
    /// La barre ne l'offre que si elle sert la grille des médias sur la Galerie.
    static func isOffered(_ offer: ComposerAttachmentOffer) -> Bool {
        offer.recentMediaStrip && ComposerDrawerTabs.tabs(offer: offer).contains(.gallery)
    }

    /// Les onglets montrés : la Galerie seule quand elle prend toute la fenêtre.
    static func tabs(_ served: [ComposerDrawerTab], whole: Bool) -> [ComposerDrawerTab] {
        whole && served.contains(.gallery) ? [.gallery] : served
    }

    /// La barre se retire quand la galerie prend la fenêtre.
    static func hidesBar(panelOpen: Bool, detent: ComposerPanelDetent) -> Bool {
        panelOpen && detent == .gallery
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
