import SwiftUI
import MeeshySDK

/// **La case d'un item de pack installé (#23147)** : `StickerRefView`, la seule vue d'un sticker par référence. Le
/// toucher remet la référence à l'hôte et la note aux récents ; l'appui long l'épingle par son identité.
///
/// Un item à ZONES ne part pas d'un seul toucher : il ouvre sa saisie (`StickerZoneEntryView`), et c'est « Poser »
/// qui remet la référence bornée à l'hôte. Le choix porte l'échelle de pose, lue sur l'item (`StickerReferencePick`).
struct StickerPackRefCell: View {
    let item: StickerInstalledShelfItem
    let shelf: StickerRevisionShelf
    @ObservedObject var usage: StickerUsageStore

    @State private var editsZones = false

    var body: some View {
        let reference = StickerReference.pack(item.ref)
        Button {
            guard item.hasZones else { return pick(reference) }
            HapticFeedback.light()
            editsZones = true
        } label: {
            StickerRefView(ref: reference, prism: shelf.prism, labels: shelf.labels)
                .equatable()
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .stickerFavoriteMenu(.ref(reference), usage: usage)
        .accessibilityLabel(item.title)
        .accessibilityIdentifier("sticker.ref.\(item.id)")
        .sheet(isPresented: $editsZones) {
            StickerZoneEntryView(item: item, prism: shelf.prism, labels: shelf.labels,
                                 onPose: { filled in
                                     editsZones = false
                                     pick(.pack(filled))
                                 },
                                 onCancel: { editsZones = false })
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
    }

    /// Le seul retour haptique d'un choix, qu'il parte d'un toucher ou de « Poser ».
    private func pick(_ reference: StickerReference) {
        usage.noteUse(.ref(reference))
        shelf.onPick(StickerReferencePick(item: item, reference: reference))
        HapticFeedback.medium()
    }
}
