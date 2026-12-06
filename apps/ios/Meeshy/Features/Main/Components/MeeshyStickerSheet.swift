import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - La feuille de stickers du produit (#9189, #9190)

/// **Ce que l'auteur a choisi dans la feuille** — une famille par cas. La
/// destination décide de ce qu'elle en fait : l'ENVOYER (conversation) ou le
/// POSER (scène d'un post, d'un réel ou d'une story).
enum StickerSheetChoice {
    case emoji(String)
    case library(StoryStickerLibraryItem)
    case template(StickerTemplate, slots: [String: String])
    case locationTemplate(SharedPlace, StickerTemplate)
    case mee(MeeSticker)
    case instant(MeeInstant, slots: [MeeSlot: String])
    case packItem(StickerPack, StickerPackItem)
}

/// **La seule chose qui distingue une feuille d'une autre** : ce que devient
/// un choix, et l'apparence des gabarits (contournés de blanc là où ils
/// partent contournés — la conversation, #9060 ; nus sur une scène).
struct StickerSheetDestination {
    let diesCut: Bool
    /// La Boutique de la feuille mène à la vitrine unique (« Plus dans la boutique », #10712).
    /// La conversation l'offre ; la scène d'un composer non — partir vers Réglages y
    /// laisserait la composition derrière une couverture.
    var leadsToVitrine = false
    let onChoice: (StickerSheetChoice) -> Void
}

/// **Où la feuille est montée.** Présentée, elle pose ses crans et sa poignée ;
/// posée dans le tiroir d'une barre (#22112), elle n'en pose aucun — sinon elle
/// les imposerait à la feuille qui héberge la barre (les commentaires).
enum StickerSheetPresentation {
    case sheet
    case embedded

    var detents: Set<PresentationDetent>? {
        switch self {
        case .sheet: return [.medium, .large]
        case .embedded: return nil
        }
    }
}

/// **UNE feuille de stickers pour toutes les portes** (#9189, porteur
/// 2026-10-02 : « afficher la même feuille de sticker lors de l'appel des
/// stickers de composition de scène réel, story, post etc. ! On doit avoir un
/// seul composant ! »).
///
/// La conversation la montait avec tous ses injecteurs ; la scène du composer
/// la montait nue (ni Mee, ni Instants, ni « Mes stickers », détente moyenne
/// seule) ; l'atelier du SDK en montait une troisième. Les injecteurs vivent
/// désormais ICI, une fois : chaque destination reçoit les mêmes onglets, les
/// mêmes détentes, et un onglet par pack installé avec la Boutique (#9190).
///
/// Garde : `StickerSheetHasOneMountSiteTests` — `StickerPickerView(` ne se
/// monte nulle part ailleurs, app et SDK confondus.
struct MeeshyStickerSheet: View {
    let destination: StickerSheetDestination
    var accentColor: String
    var presentation: StickerSheetPresentation
    @ObservedObject var packs: StickerPackStore

    init(destination: StickerSheetDestination, accentColor: String = MeeshyColors.brandPrimaryHex,
         presentation: StickerSheetPresentation = .sheet, packs: StickerPackStore = .shared) {
        self.destination = destination
        self.accentColor = accentColor
        self.presentation = presentation
        self.packs = packs
    }

    var body: some View {
        let choose = destination.onChoice
        StickerPickerView(onStickerSelected: { choose(.emoji($0)) },
                          onLibraryStickerSelected: { choose(.library($0)) },
                          onTemplateSelected: { choose(.template($0, slots: $1)) },
                          onLocationTemplateSelected: { choose(.locationTemplate($0, $1)) })
            .storyPasteProvided()
            .storyStickerLibraryProvided()
            .stickerNearbyPlacesProvided()
            .stickerSheetDieCut(destination.diesCut)
            .meeStickersProvided { choose(.mee($0)) }
            .meeInstantsProvided { choose(.instant($0, slots: $1)) }
            .stickerPackShelfProvided(StickerPackShelf(
                installed: packs.installed,
                onPick: { choose(.packItem($0, $1)) },
                shop: { [packs, leadsToVitrine = destination.leadsToVitrine] in
                    AnyView(StickerPackShopScreen(store: packs, leadsToVitrine: leadsToVitrine))
                }
            ))
            // « Ma position… » ouvre la carte (#7922) ; sans ce fournisseur, la
            // puce n'est pas rendue.
            .storyLocationPickerProvided(accentColor: accentColor)
            .modifier(StickerSheetDetents(detents: presentation.detents))
            .task { await packs.loadInstalled() }
    }
}

private struct StickerSheetDetents: ViewModifier {
    let detents: Set<PresentationDetent>?

    @ViewBuilder
    func body(content: Content) -> some View {
        if let detents {
            content.presentationDetents(detents).presentationDragIndicator(.visible)
        } else {
            content
        }
    }
}

/// La Boutique, branchée sur le magasin : la vue du SDK ne parle à aucun
/// service, celle-ci lui remet l'état optimiste et le geste.
struct StickerPackShopScreen: View {
    @ObservedObject var store: StickerPackStore
    var leadsToVitrine = false

    @Environment(\.dismiss) private var dismiss

    /// UNE SEULE BOUTIQUE (#10712, spec § 9) : ce qu'on possède est dans les onglets
    /// de la feuille, le reste dans la vitrine unique, filtrée sur les stickers.
    static let vitrine: DeepLink = .packShop(domain: .sticker)

    var body: some View {
        VStack(spacing: 0) {
            StickerPackShopView(packs: store.state.catalogue,
                                pending: store.state.pending,
                                showsFailure: store.state.failed) { pack in
                Task { await store.toggle(pack) }
            }
            if leadsToVitrine {
                vitrineLink
            }
        }
        .task { await store.loadCatalogue() }
    }

    private var vitrineLink: some View {
        Button {
            HapticFeedback.light()
            dismiss()
            DeepLinkRouter.shared.pendingDeepLink = Self.vitrine
        } label: {
            Label(String(localized: "sticker.sheet.shopMore", defaultValue: "Plus dans la boutique", bundle: .main), systemImage: "bag")
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                .foregroundStyle(MeeshyColors.indigo500)
                .frame(maxWidth: .infinity, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.sm)
    }
}
