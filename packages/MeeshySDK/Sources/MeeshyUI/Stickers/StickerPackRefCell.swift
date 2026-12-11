import SwiftUI
import MeeshySDK

/// **La case d'un item de pack installé (#23147)** : `StickerRefView`, la seule vue d'un sticker par référence. Le
/// toucher remet la référence à l'hôte et la note aux récents ; l'appui long l'épingle par son identité.
struct StickerPackRefCell: View {
    let item: StickerInstalledShelfItem
    let shelf: StickerRevisionShelf
    @ObservedObject var usage: StickerUsageStore

    var body: some View {
        let reference = StickerReference.pack(item.ref)
        Button {
            usage.noteUse(.ref(reference))
            shelf.onPick(reference)
            HapticFeedback.medium()
        } label: {
            StickerRefView(ref: reference, prism: shelf.prism, labels: shelf.labels)
                .equatable()
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .stickerFavoriteMenu(.ref(reference), usage: usage)
        .accessibilityLabel(item.title)
        .accessibilityIdentifier("sticker.ref.\(item.id)")
    }
}
