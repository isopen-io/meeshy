import Foundation

/// Les mesures d'une carte, en pixels de la carte.
enum MessageCardMetrics {
    static let padX: Double = 96
    static let padY: Double = 136
    static let quoteIndent: Double = 40
    static let barWidth: Double = 6
    static let authorSize: Double = 30
    static let authorLine: Double = 44
    static let authorGap: Double = 14
    static let timeSize: Double = 26
    static let titleSize: Double = 34
    static let titleLine: Double = 46
    static let dateSize: Double = 26
    static let dateLine: Double = 38
    static let headerGap: Double = 56
    static let replyStart: Double = 68
    static let replyFloor: Double = 36
    static let quoteStart: Double = 40
    static let quoteFloor: Double = 26
    static let replyLeading: Double = 1.3
    static let quoteLeading: Double = 1.38
    static let shrink: Double = 0.92
    static let bubbleOffset: Double = 72
    static let bubblePadX: Double = 40
    static let bubblePadY: Double = 34
    static let bubbleRadius: Double = 36
    /// La colonne d'un en-tête VERTICAL (#8692).
    static let gutter: Double = 84
    static let gutterGap: Double = 28
    static let mediaGap: Double = 40
    static let mediaRadius: Double = 28
    /// La place MINIMALE du texte, à son plancher : deux lignes de citation, trois de réponse (revue #8979).
    static let minimumQuoteLines = 2
    static let minimumReplyLines = 3
    /// Un pas de réduction qui met toute police à son plancher.
    static let floorStep = 64
}

/// La TOILE : sa largeur, sa hauteur fixe éventuelle, ses marges et la colonne d'en-tête.
struct MessageCardCanvas {
    let width: Double
    let fixedHeight: Double?
    let padX: Double
    let padY: Double
    let gutter: Double
    /// Une carte SANS PLAFOND (#18671) : le texte garde sa taille, la vidéo le fait défiler.
    var unbounded = false

    var left: Double { padX + gutter }
    var right: Double { width - padX }
    var textWidth: Double { right - left }
    /// La hauteur du FORMAT — celle que montre l'image, ou la fenêtre d'une vidéo qui défile.
    var viewportHeight: Double { fixedHeight ?? MessageCardLayout.maxHeight }
    var maxHeight: Double { unbounded ? MessageCardLayout.scrollMaxHeight : viewportHeight }
    var budget: Double { maxHeight - 2 * padY }
    /// La place des MÉDIAS : celle du format, même quand le texte, lui, défile.
    var mediaBudget: Double { viewportHeight - 2 * padY }

    /// La hauteur de la carte pour un contenu de `content` pixels.
    func height(content: Double, truncated: Bool) -> Double {
        let natural = 2 * padY + content
        if unbounded { return truncated ? maxHeight : min(maxHeight, max(viewportHeight, natural)) }
        if let fixedHeight { return fixedHeight }
        return truncated ? MessageCardLayout.maxHeight : min(MessageCardLayout.maxHeight, max(MessageCardLayout.minHeight, natural))
    }

    static func of(_ aspect: MessageCardAspect, verticalHeader: Bool, unbounded: Bool = false) -> MessageCardCanvas {
        let padY: Double
        switch aspect {
        case .auto, .story: padY = MessageCardMetrics.padY
        case .portrait: padY = 120
        case .square: padY = 104
        case .landscape: padY = 88
        }
        return MessageCardCanvas(
            width: aspect.width,
            fixedHeight: aspect.fixedHeight,
            padX: aspect == .landscape ? 140 : MessageCardMetrics.padX,
            padY: padY,
            gutter: verticalHeader ? MessageCardMetrics.gutter + MessageCardMetrics.gutterGap : 0,
            unbounded: unbounded
        )
    }
}

/// La géométrie de chaque liaison : la hauteur du bloc qui sépare la citation
/// de la réponse, et ce que la citation porte — son filet vertical, ou une bulle.
struct MessageCardLinkGeometry {
    let block: Double
    let quoteBar: Bool
    let bubbles: Bool

    static func of(_ link: MessageCardLinkID) -> MessageCardLinkGeometry {
        switch link {
        case .orbite: return MessageCardLinkGeometry(block: 132, quoteBar: true, bubbles: false)
        case .filet: return MessageCardLinkGeometry(block: 104, quoteBar: true, bubbles: false)
        case .guillemets: return MessageCardLinkGeometry(block: 150, quoteBar: false, bubbles: false)
        case .fleche: return MessageCardLinkGeometry(block: 112, quoteBar: true, bubbles: false)
        case .bulles: return MessageCardLinkGeometry(block: 44, quoteBar: false, bubbles: true)
        case .fil: return MessageCardLinkGeometry(block: 120, quoteBar: true, bubbles: false)
        case .silence: return MessageCardLinkGeometry(block: 88, quoteBar: false, bubbles: false)
        case .points: return MessageCardLinkGeometry(block: 96, quoteBar: false, bubbles: false)
        case .losange: return MessageCardLinkGeometry(block: 112, quoteBar: false, bubbles: false)
        case .asterisme: return MessageCardLinkGeometry(block: 130, quoteBar: false, bubbles: false)
        case .double: return MessageCardLinkGeometry(block: 104, quoteBar: false, bubbles: false)
        }
    }
}
