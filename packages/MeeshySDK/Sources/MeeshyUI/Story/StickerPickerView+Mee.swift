import SwiftUI
import MeeshySDK

// MARK: - Les cases Mee & Meo (#9053, #9058, #9068)

extension StickerPickerView {

    func meeCell(_ sticker: MeeSticker) -> some View {
        Button {
            HapticFeedback.medium()
            usage.noteUse(.mee(sticker))
            meeStickerPick?(sticker)
        } label: {
            MeeStickerFilmView(sticker: sticker, side: grid.cellSide, pixelCap: grid.stillPixelCap)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .stickerFavoriteMenu(.mee(sticker), usage: usage)
        .accessibilityLabel(sticker.title)
        .accessibilityIdentifier(StickerAccessibilityID.mee(sticker.id))
    }
}
