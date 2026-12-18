import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le sticker suggéré, à droite du champ** (loi 11, écrans 1, 2 et 9 de la
/// planche de la barre, #22767) : POSÉ sur la barre, sans case, sans fond ni
/// bordure (retour porteur 13). Il suit le texte en cours et
/// change en tourbillon. Le toucher ouvre le panneau d'ajout sous la barre,
/// sur Stickers ; l'appui long l'ouvre sur la vue des Instants, rangée par
/// donnée (#23220). VoiceOver a la même porte en action nommée.
struct ComposerSuggestedStickerButton: View {
    let pick: ComposerStickerSuggestion.Pick
    let onOpen: () -> Void
    let onInstants: () -> Void

    static let side: CGFloat = ComposerBarMetrics.controlSide

    @State private var hold = ComposerHoldLatch()

    var body: some View {
        Button(action: tap) {
            MeeStickerFilmView(sticker: pick.sticker, side: Self.side, animates: false,
                               pixelCap: MeeStickerFilmView.gridPixelCap)
                .frame(width: Self.side, height: Self.side)
                .contentShape(Rectangle())
        }
        .buttonStyle(MeeshyGlassPressStyle())
        .simultaneousGesture(
            LongPressGesture(minimumDuration: 0.45)
                .onChanged { _ in hold.pressBegan() }
                .onEnded { _ in
                    hold.fire()
                    HapticFeedback.medium()
                    onInstants()
                }
        )
        .accessibilityAction(named: Text(Self.instantsActionName), onInstants)
        .id(pick.sticker.id)
        .transition(.composerTourbillon)
        .accessibilityLabel(Self.accessibilityLabel(for: pick.sticker))
        .accessibilityShowsLargeContentViewer()
    }

    /// Le relâcher de l'appui long qui a ouvert les Instants n'ouvre pas AUSSI les stickers.
    private func tap() {
        guard !hold.consumesTap() else { return }
        onOpen()
    }

    static var instantsActionName: String {
        String(localized: "composer.suggestedSticker.instants", defaultValue: "Ouvrir les Instants", bundle: .main)
    }

    /// L'emoji du sticker, que VoiceOver lit dans la langue de l'appareil : le
    /// titre du catalogue n'existe qu'en français.
    static func accessibilityLabel(for sticker: MeeSticker) -> String {
        String(format: String(localized: "composer.suggestedSticker.open",
                              defaultValue: "Sticker suggéré, %@. Ouvrir les stickers", bundle: .main),
               sticker.emoji)
    }
}

/// L'action VoiceOver des cadres à mots n'existe que si l'hôte sait les envoyer.
struct ComposerTextStickersAction: ViewModifier {
    let perform: (() -> Void)?

    func body(content: Content) -> some View {
        if let perform {
            content.accessibilityAction(named: Text(String(localized: "composer.textSticker.browse",
                                                           defaultValue: "Choisir un autre cadre", bundle: .main)), perform)
        } else {
            content
        }
    }
}
