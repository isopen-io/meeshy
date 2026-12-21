import Foundation

// MARK: - La carte de lieu posée sur la scène (#25072)

/// **La carte d'un lieu, comme celle qu'on partage en conversation** : un fond
/// de plan, l'épingle, le nom et le détail. Elle reste un `StoryLocationObject`
/// (la plateforme lit ses coordonnées) décoré par son `styleId` : un lecteur
/// qui ne connaît pas ce style retombe sur la pastille (`location.pill`), et
/// le toucher ouvre le même lieu.
extension StickerTemplateCatalog.ID {
    public static let locationCard = "location.card"
}

extension StickerTemplateCatalog {

    private static let locationCardSlots: [StickerTemplateSlot] = [
        StickerTemplateSlot(name: StickerSlotFiller.placeNameSlot, nature: .value),
        StickerTemplateSlot(name: StickerSlotFiller.placeDetailSlot, nature: .value),
    ]

    public static let locationCard: [StickerTemplate] = [
        StickerTemplate(id: ID.locationCard,
                        family: .location,
                        slots: locationCardSlots,
                        fallbackEmoji: "\u{1F4CD}",
                        posedScale: 1.0),
    ]
}
