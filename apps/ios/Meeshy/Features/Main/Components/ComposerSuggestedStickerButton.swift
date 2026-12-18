import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le sticker suggéré, à droite du champ** (loi 11, écrans 1, 2 et 9 de la
/// planche de la barre, #22767) : POSÉ sur la barre, sans case, sans fond ni
/// bordure (retour porteur 13). Il suit le texte en cours et
/// change en tourbillon. Le toucher ouvre le panneau d'ajout sous la barre,
/// sur Stickers ; l'appui long ouvre la feuille des stickers vivants (#24574),
/// les Instants rangés par donnée. VoiceOver a la même porte en action nommée.
struct ComposerSuggestedStickerButton: View {
    let pick: ComposerStickerSuggestion.Pick
    let onOpen: () -> Void
    /// `nil` : la barre ne sert pas l'onglet Stickers, et l'appui long ne se pose pas (loi 4).
    let onLiveStickers: (() -> Void)?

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
                .onEnded { _ in openLiveStickers() },
            including: onLiveStickers == nil ? .subviews : .all
        )
        .modifier(ComposerNamedHoldAction(name: Self.liveStickersActionName, perform: onLiveStickers))
        .id(pick.sticker.id)
        .transition(.composerTourbillon)
        .accessibilityLabel(Self.accessibilityLabel(for: pick.sticker))
        .accessibilityShowsLargeContentViewer()
    }

    /// Le relâcher de l'appui long qui a ouvert la feuille n'ouvre pas AUSSI le panneau.
    private func tap() {
        guard !hold.consumesTap() else { return }
        onOpen()
    }

    private func openLiveStickers() {
        guard let onLiveStickers else { return }
        hold.fire()
        HapticFeedback.medium()
        onLiveStickers()
    }

    static var liveStickersActionName: String {
        String(localized: "composer.liveStickers.open", defaultValue: "Ouvrir les stickers vivants", bundle: .main)
    }

    /// L'emoji du sticker, que VoiceOver lit dans la langue de l'appareil : le
    /// titre du catalogue n'existe qu'en français.
    static func accessibilityLabel(for sticker: MeeSticker) -> String {
        String(format: String(localized: "composer.suggestedSticker.open",
                              defaultValue: "Sticker suggéré, %@. Ouvrir les stickers", bundle: .main),
               sticker.emoji)
    }
}
