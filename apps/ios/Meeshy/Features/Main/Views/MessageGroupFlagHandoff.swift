import CoreGraphics
import Foundation

/// #25179 — quand un message rejoint un groupe en Script ou en Focal, les
/// drapeaux de langue du groupe passent de l'ancien porteur au nouveau. Ils ne
/// GLISSENT jamais : ils s'effacent là où ils étaient et paraissent là où ils
/// seront, pendant que les rangées que ce passage décale glissent à leur place,
/// sur la durée et la courbe de l'arrivée (`MessageArrivalMotion`).
///
/// Loi pure. Le fil est renversé et ancré en bas : une rangée qui change de
/// hauteur déplace sa propre tête et toutes les rangées plus anciennes.
nonisolated enum MessageGroupFlagHandoff {

    nonisolated struct Row: Equatable {
        let key: String
        let carriesFlags: Bool
        let height: CGFloat
    }

    nonisolated struct Plan: Equatable {
        /// Les anciens porteurs, dont l'image d'avant s'efface sur place.
        let departing: [String]
        /// Par rangée, le décalage de DÉPART dans le repère renversé du fil ; chacune revient à zéro.
        let slides: [String: CGFloat]
    }

    /// La part de la durée où les drapeaux s'effacent en haut ; ils paraissent
    /// en bas sur la même part, à la fin.
    static let fadeShare: Double = MessageSendLanding.fadeShare

    /// Les rangées les plus récentes où un passage se cherche avant la pose :
    /// un groupe ne change de porteur qu'à sa queue.
    static let watchedDepth = 3

    /// En deçà, une hauteur n'a pas changé.
    static let tolerance: CGFloat = 0.5

    static func departing(watching rows: [Row], stillCarries: (String) -> Bool) -> [String] {
        rows.prefix(watchedDepth).filter { $0.carriesFlags && !stillCarries($0.key) }.map(\.key)
    }

    /// `before` et `after` : les rangées visibles, la plus récente d'abord.
    /// `nil` quand aucun porteur n'a cédé ses drapeaux à un autre.
    static func plan(before: [Row], after: [Row], reduceMotion: Bool) -> Plan? {
        let former = Dictionary(before.map { ($0.key, $0) }, uniquingKeysWith: { first, _ in first })
        let departing = after.filter { row in
            guard let was = former[row.key] else { return false }
            return was.carriesFlags && !row.carriesFlags
        }.map(\.key)
        let receives = after.contains { $0.carriesFlags && former[$0.key]?.carriesFlags != true }
        guard !departing.isEmpty, receives else { return nil }
        guard !reduceMotion else { return Plan(departing: departing, slides: [:]) }
        var growth: CGFloat = 0
        var slides: [String: CGFloat] = [:]
        for row in after {
            guard let was = former[row.key] else { continue }
            growth += row.height - was.height
            guard growth.isFinite, abs(growth) > tolerance else { continue }
            slides[row.key] = -growth
        }
        return Plan(departing: departing, slides: slides)
    }
}
