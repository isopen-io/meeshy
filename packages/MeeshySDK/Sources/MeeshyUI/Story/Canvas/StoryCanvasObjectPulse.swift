import UIKit
import QuartzCore

/// **Le rebond d'un objet actionnable d'une scène LUE** (#25176) : la carte de lieu, le lien navigable, la carte de
/// post, le sticker de position en direct, l'adresse. Le canvas de lecture est fait de couches, sans vue par objet ;
/// la cible de toucher posée par l'app (au-dessus de l'overlay gestuel) demande le rebond par l'identifiant de
/// l'objet, puis ouvre ce qu'il vise APRÈS le rebond. Atome opaque : le canvas ne sait pas ce que l'objet ouvre.
public nonisolated enum StoryCanvasObjectPulse {
    public static let notification = Notification.Name("storyCanvasObjectPulse")
    public static let objectIdKey = "objectId"
    public static let animationKey = "meeshy.objectPulse"
    /// Écarts d'échelle AJOUTÉS à celle de l'objet : il s'enfonce, dépasse, puis se pose.
    public static let scaleOffsets: [Double] = [0, -0.06, 0.03, 0]
    public static let keyTimes: [Double] = [0, 0.3, 0.65, 1]
    public static let duration: CFTimeInterval = 0.3
    /// Le sommet du dépassement : ce qu'ouvre l'objet part là, jamais avant.
    public static var openDelay: Double { duration * keyTimes[2] }

    /// Demande le rebond de l'objet `objectId` à tout canvas qui le porte.
    @MainActor
    public static func request(objectId: String, center: NotificationCenter = .default) {
        center.post(name: notification, object: nil, userInfo: [objectIdKey: objectId])
    }

    static func bounce() -> CAKeyframeAnimation {
        let anim = CAKeyframeAnimation(keyPath: "transform.scale")
        anim.values = scaleOffsets
        anim.keyTimes = keyTimes.map { NSNumber(value: $0) }
        anim.duration = duration
        anim.isAdditive = true
        anim.timingFunctions = Array(repeating: CAMediaTimingFunction(name: .easeInEaseOut), count: scaleOffsets.count - 1)
        return anim
    }
}

/// **La couche qui porte les objets du canvas**, et le seul site du rebond : elle écoute la demande et rebondit la
/// sous-couche qui porte le nom de l'objet. Un objet absent de ce canvas n'en reçoit aucun.
final class StoryCanvasItemsLayer: CALayer {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466) → double-free au démontage hors d'une tâche.
    nonisolated deinit {}

    override nonisolated init() {
        super.init()
        NotificationCenter.default.addObserver(self, selector: #selector(handlePulse(_:)),
                                               name: StoryCanvasObjectPulse.notification, object: nil)
    }

    override nonisolated init(layer: Any) { super.init(layer: layer) }

    @available(*, unavailable)
    required nonisolated init?(coder: NSCoder) {
        fatalError("StoryCanvasItemsLayer does not support NSCoder")
    }

    @objc private func handlePulse(_ note: Notification) {
        guard let id = note.userInfo?[StoryCanvasObjectPulse.objectIdKey] as? String else { return }
        pulse(objectId: id)
    }

    @discardableResult
    func pulse(objectId id: String) -> Bool {
        guard let couche = sublayers?.first(where: { $0.name == id }) else { return false }
        couche.add(StoryCanvasObjectPulse.bounce(), forKey: StoryCanvasObjectPulse.animationKey)
        return true
    }
}
