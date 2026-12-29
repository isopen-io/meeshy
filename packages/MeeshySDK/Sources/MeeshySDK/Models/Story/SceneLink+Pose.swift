import Foundation

// MARK: - La taille d'un lien posé (#26804)

/// **Un lien se pose à une taille qui tient dans la scène.** La carte de lien se
/// mesure sur son texte : au titre d'une page ordinaire, elle ferait deux fois la
/// largeur de la scène. L'échelle de pose voyage dans le sticker, donc tous les
/// lecteurs montrent la même taille.
///
/// Miroir de `packages/shared/utils/scene-link-pose.ts`, mêmes vecteurs. Une
/// ESTIMATION du texte suffit : l'auteur pince ensuite comme il veut.
extension SceneLink {

    /// Ce que le DESSIN montre d'un titre ; l'emplacement le garde entier.
    public static let titleLimit = 28

    private static let sceneWidth = 1080.0
    private static let widestShare = 0.86
    private static let stickerSide = 140.0
    /// La carte, la plus large des six formes, comptée en corps : marges, tuile
    /// et espace, puis ses lettres.
    private static let cardFixedBodies = 2.79
    private static let titleBodiesPerCharacter = 0.42
    private static let hostBodiesPerCharacter = 0.28

    /// Le titre montré, coupé à la borne ; `nil` : la page n'en a pas, ou il
    /// répète l'hôte.
    public static func shownTitle(_ slots: [String: String]) -> String? {
        let title = (slots[titleSlot] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty, title != writtenHost(slots) else { return nil }
        guard title.count > titleLimit else { return title }
        return String(title.prefix(titleLimit - 1)) + "\u{2026}"
    }

    /// L'échelle de pose : 1 tant que la carte tient dans la scène ; une
    /// publication a sa taille à elle.
    public static func posedScale(_ slots: [String: String]) -> Double {
        guard SceneContentRef(slots: slots) == nil else { return 1 }
        let host = writtenHost(slots)
        let heading = Double((shownTitle(slots) ?? host).count) * titleBodiesPerCharacter
        let bodies = cardFixedBodies + max(heading, Double(host.count) * hostBodiesPerCharacter)
        return min(1, widestShare * sceneWidth / (stickerSide * bodies))
    }

    private static func writtenHost(_ slots: [String: String]) -> String {
        (slots[hostSlot] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
