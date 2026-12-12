import SwiftUI
import MeeshySDK

// MARK: - Les aiguilles d'un cadran du catalogue, tournées à l'heure de l'emplacement (#23606)

/// **Les aiguilles composées d'un cadran**, prêtes à peindre dans le repère du
/// dessin : chacune tournée autour du pivot de l'écart entre l'heure visée et
/// l'angle où le dessin la pose, puis le cache du pivot. Une fonction des
/// valeurs reçues : rien ne se compose dans la boucle de dessin.
struct StickerCatalogueInstantHands {
    struct Hand {
        let path: Path
        let layers: [StickerCatalogueInstantLayer]
    }

    let hands: [Hand]
    let cap: (path: Path, fill: String)?

    static func of(_ instant: StickerCatalogueInstant, slots: [String: String]) -> StickerCatalogueInstantHands? {
        guard let clock = instant.clock else { return nil }
        let rotations = clock.rotations(for: slots[clock.slot])
        let pivot = CGPoint(x: clock.cx, y: clock.cy)
        let hands = zip(clock.hands, rotations).compactMap { hand, degrees -> Hand? in
            let points = hand.points.compactMap { $0.count == 2 ? CGPoint(x: $0[0], y: $0[1]) : nil }
            guard points.count >= 3 else { return nil }
            let turn = CGAffineTransform(translationX: pivot.x, y: pivot.y)
                .rotated(by: degrees * .pi / 180)
                .translatedBy(x: -pivot.x, y: -pivot.y)
            var path = Path()
            path.addLines(points)
            path.closeSubpath()
            return Hand(path: path.applying(turn), layers: hand.layers)
        }
        let cap: (path: Path, fill: String)? = clock.cap.map { cap in
            (path: Path(ellipseIn: CGRect(x: pivot.x - cap.r, y: pivot.y - cap.r, width: cap.r * 2, height: cap.r * 2)), fill: cap.fill)
        }
        return StickerCatalogueInstantHands(hands: hands, cap: cap)
    }
}
