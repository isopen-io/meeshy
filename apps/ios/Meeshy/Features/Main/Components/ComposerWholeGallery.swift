import SwiftUI

/// **L'onglet ouvert en entier (G3, G4, #24358, #26142).** Au plus haut, continuer de glisser la poignée fait
/// grandir l'onglet COURANT : ni rangée d'onglets, ni barre — la poignée, puis ses filtres en guise de titre (#26178).
/// La poignée ne change JAMAIS d'onglet : le Kernel reste le Kernel, à la montée comme à la descente.
nonisolated enum ComposerWholeGallery {
    /// La barre ne l'offre que si elle sert la grille des médias sur la Galerie.
    static func isOffered(_ offer: ComposerAttachmentOffer) -> Bool {
        offer.recentMediaStrip && ComposerDrawerTabs.tabs(offer: offer).contains(.gallery)
    }

    /// Les filtres d'un panneau entier : sous la photothèque d'Apple, la Galerie perd les siens ; les autres les gardent.
    static func filters<Served>(_ served: [ComposerDrawerTab: Served], underLibrary: Bool) -> [ComposerDrawerTab: Served] {
        underLibrary ? served.filter { $0.key != .gallery } : served
    }

    /// Le nom de l'onglet en plein écran, quand rien ne tient lieu de titre : ses filtres, les puces du Kernel ou le
    /// choix Photos / Collections d'Apple (#26178).
    static func title(of tab: ComposerDrawerTab?, whole: Bool, underLibrary: Bool, hasFilters: Bool) -> String? {
        guard whole, let tab, !underLibrary, !hasFilters, tab != .kernel else { return nil }
        return tab.label
    }
}

/// **L'onglet que la poignée agrandit** : celui qu'on regarde, sinon celui où le panneau s'est ouvert. La Galerie
/// devient la photothèque d'Apple (`ComposerLibraryMorphLaw`, #26142) ; les autres grandissent.
struct ComposerGrownTab {
    let title: String
    let becomesLibrary: Bool

    static func of(chosen: ComposerDrawerTab?, seed: ComposerAddPanelSeed, offer: ComposerAttachmentOffer,
                   servesLibrary: Bool) -> Self {
        let tab = chosen ?? seed.openingTab(among: ComposerDrawerTabs.tabs(offer: offer))
        return Self(title: tab?.label ?? "", becomesLibrary: tab == .gallery && offer.photoLibrary && servesLibrary)
    }
}

/// La barre poussée hors de la fenêtre par le panneau qui monte, sans la démonter : sa hauteur mesurée reste celle que
/// les détentes lisent. Seul ce cadre observe le doigt, la barre ne se réévalue pas.
struct ComposerWholeGalleryChrome: ViewModifier {
    @ObservedObject private var drag: ComposerPanelDrag
    private let stage: ComposerPanelStage
    private let panelOpen: Bool
    private let measured: CGFloat

    init(stage: ComposerPanelStage, panelOpen: Bool, measured: CGFloat) {
        drag = stage.drag
        self.stage = stage
        self.panelOpen = panelOpen
        self.measured = measured
    }

    func body(content: Content) -> some View {
        let yield = panelOpen ? stage.detents.barYield(height: drag.track.height(from: stage.detent, in: stage.detents)) : 0
        content
            .fixedSize(horizontal: false, vertical: yield > 0)
            .frame(height: yield > 0 ? measured * (1 - yield) : nil, alignment: .top)
            .clipped(antialiased: false)
            .opacity(1 - yield)
            .accessibilityHidden(yield >= 1)
            .allowsHitTesting(yield < 0.5)
    }
}
