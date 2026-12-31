import Foundation

// MARK: - Les liens posés sur la scène (#25072, #26804)

/// Six façons de montrer un lien, dans l'ordre de `SceneLinkStyle` : une carte
/// (titre de la page + hôte), une pastille (l'hôte seul), un bouton, un
/// contour, une carte sombre, une note de papier. L'adresse voyage dans
/// `SceneLink.urlSlot` et ne se dessine jamais : ce qu'on lit est le titre et
/// l'hôte, ce qu'on ouvre est l'adresse, rejouée par `SceneLink.safeURL`.
extension StickerTemplateCatalog.ID {
    public static let linkCard = "link.card"
    public static let linkPill = "link.pill"
    public static let linkButton = "link.button"
    public static let linkOutline = "link.outline"
    public static let linkDark = "link.dark"
    public static let linkNote = "link.note"
}

extension StickerTemplateCatalog {

    private static let linkSlots: [StickerTemplateSlot] = [
        StickerTemplateSlot(name: SceneLink.urlSlot, nature: .value),
        StickerTemplateSlot(name: SceneLink.titleSlot, nature: .value),
        StickerTemplateSlot(name: SceneLink.hostSlot, nature: .value),
    ]

    /// Le repli 🔗 : un lecteur qui ne sait pas dessiner une forme voit un lien.
    public static let link: [StickerTemplate] = SceneLinkStyle.ordered.map { id in
        StickerTemplate(id: id,
                        family: .link,
                        slots: linkSlots,
                        fallbackEmoji: "\u{1F517}",
                        posedScale: 1.0)
    }
}
