import UIKit
import MeeshySDK

// MARK: - La dérive d'une tuile droite (#24363)
//
// Un building block AGNOSTIQUE de profondeur : une source reçoit, hors de
// SwiftUI, la COURSE que la couche doit parcourir ; la couche UIKit qui l'écoute
// (`AppearanceDriftingTileLayer`) se déplace par une transformée que le
// compositeur applique — ni la tuile ni aucun body SwiftUI ne se redessinent.
// Quand une couche dérive, à quelle vitesse et sous quelle préférence
// d'accessibilité : décisions de l'app, jamais d'ici.

nonisolated public enum AppearanceTileDrift {

    /// La période verticale d'une tuile DROITE, en points (sa hauteur à l'échelle du modèle) ;
    /// `nil` pour un motif tourné, une illustration, un dégradé ou une tuile dégénérée : rien ne boucle.
    public static func period(of design: AppearanceDesign) -> CGFloat? {
        guard let tile = design.tile, tile.rotation == 0, tile.width > 0, tile.height > 0, tile.scale > 0 else { return nil }
        return CGFloat(tile.height * tile.scale)
    }

    /// La translation verticale de la couche pour une course : `-(course mod période)`, toujours dans
    /// `(-période, 0]`. La tuile se répétant d'une période, le retour au début de la boucle est invisible.
    public static func translation(travel: CGFloat, period: CGFloat) -> CGFloat {
        guard period > 0, period.isFinite, travel.isFinite else { return 0 }
        let wrapped = travel.truncatingRemainder(dividingBy: period)
        let positive = wrapped < 0 ? wrapped + period : wrapped
        guard positive > 0, positive < period else { return 0 }
        return -positive
    }

    /// Combien de tuiles couvrent un cadre, une rangée de PLUS en bas : la couche remonte d'une
    /// période au plus, et le cadre ne doit jamais voir son bord.
    public static func replication(tile: CGSize, covering size: CGSize) -> (across: Int, down: Int) {
        guard tile.width > 0, tile.height > 0, size.width.isFinite, size.height.isFinite else { return (0, 0) }
        let across = Int((max(size.width, 0) / tile.width).rounded(.up))
        let down = Int((max(size.height, 0) / tile.height).rounded(.up)) + 1
        return (max(across, 1), down)
    }
}

/// La source de course d'une couche qui dérive. Écrite par celui qui observe le défilement (à chaque
/// image), lue par la couche UIKit qui s'y abonne. Elle n'est PAS observable par SwiftUI, et c'est
/// voulu : l'écrire ne réévalue aucun body.
@MainActor
public final class AppearanceTileDriftSource {
    public private(set) var travel: CGFloat = 0
    private var listeners: [ObjectIdentifier: (CGFloat) -> Void] = [:]

    // iOS 26.1 : deinit synthétisée ISOLÉE → double-free au démontage xctest (Swift #85663).
    nonisolated deinit {}

    public init() {}

    public func move(to travel: CGFloat) {
        guard travel != self.travel else { return }
        self.travel = travel
        for listener in listeners.values {
            listener(travel)
        }
    }

    /// Un abonné par propriétaire ; il reçoit tout de suite la course courante.
    func attach(_ owner: AnyObject, listener: @escaping (CGFloat) -> Void) {
        listeners[ObjectIdentifier(owner)] = listener
        listener(travel)
    }

    func detach(_ owner: AnyObject) {
        listeners[ObjectIdentifier(owner)] = nil
    }

    var listenerCount: Int { listeners.count }
}
