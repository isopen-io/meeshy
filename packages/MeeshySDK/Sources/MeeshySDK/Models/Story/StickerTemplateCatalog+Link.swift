import Foundation

// MARK: - Les liens posés sur la scène (#25072)

/// Deux façons de montrer un lien : une carte (titre de la page + hôte) et une
/// pastille (l'hôte seul). L'adresse voyage dans `SceneLink.urlSlot` et ne se
/// dessine jamais : ce qu'on lit est le titre et l'hôte, ce qu'on ouvre est
/// l'adresse, rejouée par `SceneLink.safeURL`.
extension StickerTemplateCatalog.ID {
    public static let linkCard = "link.card"
    public static let linkPill = "link.pill"
}

extension StickerTemplateCatalog {

    private static let linkSlots: [StickerTemplateSlot] = [
        StickerTemplateSlot(name: SceneLink.urlSlot, nature: .value),
        StickerTemplateSlot(name: SceneLink.titleSlot, nature: .value),
        StickerTemplateSlot(name: SceneLink.hostSlot, nature: .value),
    ]

    /// Le repli 🔗 : un lecteur qui ne sait pas dessiner un lien voit un lien.
    public static let link: [StickerTemplate] = [
        StickerTemplate(id: ID.linkCard,
                        family: .link,
                        slots: linkSlots,
                        fallbackEmoji: "\u{1F517}",
                        posedScale: 1.0),
        StickerTemplate(id: ID.linkPill,
                        family: .link,
                        slots: linkSlots,
                        fallbackEmoji: "\u{1F517}",
                        posedScale: 1.0),
    ]
}
