import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le sticker suggéré, à droite du champ** (loi 11, écrans 1, 2 et 9 de la
/// planche de la barre, #22767) : une case crème pleine que le sticker
/// remplit ; tiré du texte, elle porte la bordure d'accent, le plus récent
/// n'en a pas. Le toucher ouvre le panneau d'ajout sous la barre, sur Stickers.
struct ComposerSuggestedStickerButton: View {
    let pick: ComposerStickerSuggestion.Pick
    let accent: Color
    let isDark: Bool
    let onOpen: () -> Void

    static let side: CGFloat = 44

    var body: some View {
        Button {
            HapticFeedback.light()
            onOpen()
        } label: {
            ComposerStickerCell(sticker: pick.sticker, highlighted: pick.fromText, accent: accent, isDark: isDark,
                                fill: 1.1)
                .frame(width: Self.side, height: Self.side)
                .shadow(color: .black.opacity(isDark ? 0 : 0.12), radius: 2, y: 1)
        }
        .buttonStyle(MeeshyGlassPressStyle())
        .id(pick.sticker.id)
        .accessibilityLabel(Self.accessibilityLabel(for: pick.sticker))
        .accessibilityShowsLargeContentViewer()
    }

    /// L'emoji du sticker, que VoiceOver lit dans la langue de l'appareil : le
    /// titre du catalogue n'existe qu'en français.
    static func accessibilityLabel(for sticker: MeeSticker) -> String {
        String(format: String(localized: "composer.suggestedSticker.open",
                              defaultValue: "Sticker suggéré, %@. Ouvrir les stickers", bundle: .main),
               sticker.emoji)
    }
}
