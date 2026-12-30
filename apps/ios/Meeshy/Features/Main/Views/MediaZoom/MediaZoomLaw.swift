import CoreGraphics
import Foundation

/// **Un contenu grandit depuis ce qu'on a touché, et s'y referme** (#25934,
/// décision #21875 : toutes les ouvertures). La règle, sans vue : l'identité de
/// chaque source, celle vers laquelle on se referme, et ce qu'on fait quand
/// elle n'est plus à l'écran.
nonisolated enum MediaZoomLaw {

    /// D'où l'on ouvre. Préfixe de l'identité : la même photo peut être montrée
    /// par une carte du fil et par le détail du post posé au-dessus.
    nonisolated enum Surface: String, CaseIterable {
        case conversation = "conversation-media"
        case hub = "hub-media"
        case post = "post-media"
        case detail = "detail-media"
        case comment = "comment-media"
        case audio = "audio"
        case place = "place"
        case publication = "publication-card"
        case kernel = "kernel-media"
    }

    static func id(_ surface: Surface, _ piece: String) -> String {
        "\(surface.rawValue):\(piece)"
    }

    /// L'identité d'un lieu : celle des porteurs de plein écran (`BubbleFullscreenPlace`).
    static func placeID(latitude: Double, longitude: Double) -> String {
        id(.place, "\(latitude),\(longitude)")
    }

    /// Une identité que personne ne porte : le système joue alors son repli.
    static let nowhere = "zoom:nowhere"

    /// La transition ne part d'une source que si elle est à l'écran et que le
    /// mouvement est permis ; `nil` rend la présentation habituelle.
    static func opening(from source: String?, isOnScreen: (String) -> Bool, reduceMotion: Bool) -> String? {
        guard !reduceMotion, let source, isOnScreen(source) else { return nil }
        return source
    }

    /// **Où l'on se referme.** La pièce montrée si sa vignette est à l'écran.
    /// Sinon la vignette d'ouverture, tant qu'elle appartient au même lot — la
    /// case « +N », la carte d'un carrousel. Sinon nulle part : se refermer sur
    /// la photo d'un AUTRE message désignerait la mauvaise.
    static func closing(opening: String, displayed: String?, sharesLot: Bool, isOnScreen: (String) -> Bool) -> String {
        guard let displayed, displayed != opening else { return opening }
        if isOnScreen(displayed) { return displayed }
        return sharesLot ? opening : nowhere
    }

    /// Une source est utilisable si une part lisible en est visible : un liseré
    /// sous la barre du fil ferait partir le plein écran d'un trait.
    static func isUsable(frame: CGRect, in viewport: CGRect) -> Bool {
        guard frame.width > 1, frame.height > 1 else { return false }
        let visible = frame.intersection(viewport)
        guard !visible.isNull else { return false }
        return visible.width * visible.height >= frame.width * frame.height * 0.15
            || visible.height >= 80 && visible.width >= 80
    }
}

/// **La croissance d'un réel depuis sa carte** — la géométrie, sans vue.
///
/// Le lecteur garde sa taille d'écran : une fenêtre arrondie s'ouvre sur lui et
/// l'ensemble est mis à l'échelle. Rien n'est remis en page pendant le vol.
nonisolated enum ReelGrowth {
    nonisolated struct Pose: Equatable {
        /// La fenêtre, dans l'espace du lecteur (avant échelle).
        let window: CGSize
        let cornerRadius: CGFloat
        let scale: CGFloat
        let center: CGPoint
        let opacity: Double
    }

    /// La part du trajet où le lecteur et la carte se fondent l'un dans l'autre.
    static let handover: Double = 0.2
    /// L'échelle du repli quand la carte n'est plus à l'écran.
    static let recededScale: CGFloat = 0.9

    static func pose(progress: Double, card: CGRect?, cardRadius: CGFloat, screen: CGSize, reduceMotion: Bool) -> Pose {
        let t = min(max(progress, 0), 1)
        let middle = CGPoint(x: screen.width / 2, y: screen.height / 2)
        guard !reduceMotion, screen.width > 0, screen.height > 0 else {
            return Pose(window: screen, cornerRadius: 0, scale: 1, center: middle, opacity: t)
        }
        guard let card, card.width > 0, card.height > 0 else {
            return Pose(window: screen, cornerRadius: 0,
                        scale: recededScale + (1 - recededScale) * CGFloat(t), center: middle, opacity: t)
        }
        let k = CGFloat(t)
        let width = card.width + (screen.width - card.width) * k
        let height = card.height + (screen.height - card.height) * k
        let scale = max(width / screen.width, height / screen.height)
        return Pose(
            window: CGSize(width: width / scale, height: height / scale),
            cornerRadius: cardRadius * (1 - k) / scale,
            scale: scale,
            center: CGPoint(x: card.midX + (middle.x - card.midX) * k, y: card.midY + (middle.y - card.midY) * k),
            opacity: min(1, t / handover)
        )
    }
}
