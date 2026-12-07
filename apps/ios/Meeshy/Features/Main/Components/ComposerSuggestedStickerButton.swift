import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le sticker suggéré, à droite du champ** (loi 11, écrans 1, 2 et 9 de la
/// planche de la barre, #22767) : une case de verre, le sticker immobile
/// dedans. Le toucher ouvre le panneau d'ajout sous la barre, sur Stickers.
struct ComposerSuggestedStickerButton: View {
    let sticker: MeeSticker
    let onOpen: () -> Void

    static let side: CGFloat = 44
    private static let shape = RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous)

    var body: some View {
        Button {
            HapticFeedback.light()
            onOpen()
        } label: {
            MeeStickerFilmView(sticker: sticker, side: Self.side - MeeshySpacing.sm, animates: false,
                               pixelCap: MeeStickerFilmView.gridPixelCap)
                .frame(width: Self.side, height: Self.side)
                .meeshyGlass(in: Self.shape, tone: .theme, isInteractive: true)
                .contentShape(Self.shape)
        }
        .buttonStyle(MeeshyGlassPressStyle())
        .id(sticker.id)
        .accessibilityLabel(String(format: String(localized: "composer.suggestedSticker.open",
                                                  defaultValue: "Sticker suggéré, %@. Ouvrir les stickers", bundle: .main),
                                   sticker.title))
        .accessibilityShowsLargeContentViewer()
    }
}
