import CoreGraphics
import CoreImage
import Foundation
import MeeshySDK

/// **Une source de trames pour le peintre** (#9349) : la caméra, la photo figée
/// ou la vidéo en boucle (#9352). Elle PRÉVIENT à chaque trame neuve : la vue
/// Metal ne dessine qu'alors, jamais sur une horloge libre.
protocol ComposerFrameSourcing: AnyObject, Sendable {
    nonisolated func latestImage() -> CIImage?
    nonisolated var declaredSpace: CGColorSpace? { get }
    /// Le gestionnaire reçoit l'instant de PRÉSENTATION de la trame (son PTS),
    /// pas l'heure où il s'exécute : la cadence se décide sur l'horloge de
    /// l'objectif, jamais sur la gigue du fil qui la relaie.
    nonisolated func setFrameHandler(_ handler: (@Sendable (_ presentedAt: TimeInterval) -> Void)?,
                                     for owner: ObjectIdentifier)
    /// Le quart de tour qui redresse le VISAGE dans `latestImage()` (OPUS-14) :
    /// une trame de l'objectif est debout pour l'appareil debout ; tenu couché,
    /// le visage y est couché et le suivi doit le chercher tourné.
    nonisolated var faceRotation: Int { get }
}

extension ComposerFrameSourcing {
    /// Une photo figée, une boucle enregistrée : déjà debout à l'horizon.
    nonisolated var faceRotation: Int { 0 }
}

/// **La cadence permise, sur une échéance glissante** (#9349).
///
/// Mesurer l'écart depuis le DERNIER dessin quantifie la cadence sur celle de
/// l'objectif : à 30 i/s offerts, 24 permis ne laissaient passer qu'une trame
/// sur deux (15 i/s), et une gigue de quelques ms jetait une image au palier
/// nominal. L'échéance, elle, avance d'une période par dessin : une trame
/// passe dès qu'elle tombe dans la fenêtre de la prochaine échéance, et le
/// compte sur une seconde est celui du budget.
nonisolated struct ComposerFramePacer: Equatable, Sendable {
    let fps: Int
    /// La prochaine échéance ; `nil` avant la première trame.
    private(set) var deadline: TimeInterval?

    /// La part de période qu'une trame peut avoir d'avance sur l'échéance.
    /// Sous la demi-période : un objectif deux fois plus rapide que le budget
    /// ne fait jamais passer deux trames de suite.
    static let tolerance = 0.45

    init(fps: Int) {
        self.fps = fps
    }

    mutating func admit(presentedAt time: TimeInterval) -> Bool {
        guard fps > 0 else { return false }
        let period = 1 / Double(fps)
        guard let due = deadline, time - due <= period, due - time <= 2 * period else {
            deadline = time + period
            return true
        }
        guard time >= due - Self.tolerance * period else { return false }
        deadline = due + period
        return true
    }
}

/// **La cadence, décidée sur la file de l'objectif** (#9349) : une trame jetée
/// ne coûte aucun saut vers le fil principal. Le palier peut changer depuis le
/// fil principal pendant que les trames arrivent : l'échéance vit sous verrou,
/// et ne repart de zéro que si la cadence change.
nonisolated final class ComposerFrameGate: @unchecked Sendable {
    private let pacer: Locked<ComposerFramePacer>

    init(fps: Int) {
        pacer = Locked(ComposerFramePacer(fps: fps))
    }

    var fps: Int {
        pacer.read { $0.fps }
    }

    func setFPS(_ fps: Int) {
        pacer.mutate { current in
            guard fps != current.fps else { return }
            current = ComposerFramePacer(fps: fps)
        }
    }

    func admit(presentedAt time: TimeInterval) -> Bool {
        pacer.mutate { $0.admit(presentedAt: time) }
    }
}

/// **Une image par trame, jamais deux** (spec § 5) : sans effet, la couche
/// système seule ; avec effet, la vue Metal seule.
nonisolated enum ComposerCaptureSurfaceRule {

    /// Le viseur se peint-il ? Armé, et sans avoir cédé la scène à un outil (#17432).
    static func showsViewfinder(stage: ComposerSceneCameraStage, yieldsToScene: Bool) -> Bool {
        stage != .off && !yieldsToScene
    }
    static func paintsWithMetal(look: ComposerPhotoLook, budget: ComposerThermalBudget, fixture: Bool) -> Bool {
        guard !budget.systemLayerOnly else { return false }
        return fixture || ComposerLiveLookRule.rendersLive(look)
    }

    /// La couche système reste visible tant que la vue Metal n'a rien
    /// présenté : la bascule vers un effet ne montre jamais une image noire.
    static func mirrorsSystemLayer(paintsWithMetal: Bool, metalHasFrame: Bool) -> Bool {
        !paintsWithMetal || !metalHasFrame
    }

    /// Au palier critique, un effet choisi ne se montre plus : l'écran le dit.
    static func showsThermalNotice(look: ComposerPhotoLook, budget: ComposerThermalBudget) -> Bool {
        budget.systemLayerOnly && ComposerLiveLookRule.rendersLive(look)
    }

    /// En édition, rien ne vient de l'objectif : la photo figée et la boucle se
    /// dessinent au rythme du palier, et encore au palier critique (10 i/s).
    static func editFPS(_ budget: ComposerThermalBudget) -> Int {
        max(10, budget.previewFPS)
    }
}

/// Les mots de la capture unifiée.
enum ComposerCaptureCopy {
    static var thermalNotice: String {
        String(localized: "composer.capture.thermal.notice",
               defaultValue: "Aperçu simplifié : l'appareil chauffe. La prise garde tout l'effet.", bundle: .main)
    }

    /// Le soleil d'exposition, à côté de l'anneau de mise au point (OPUS-5).
    static var exposure: String {
        String(localized: "composer.capture.exposure", defaultValue: "Exposition", bundle: .main)
    }

    /// La vidéo se rend avec son look : le `✓` attend, et le dit.
    static var rendering: String {
        String(localized: "composer.capture.looks.rendering", defaultValue: "Application du filtre…", bundle: .main)
    }

    /// ✓ « Terminé » : le seul ajout de l'édition (spec § 3.3).
    static var done: String {
        String(localized: "common.done", defaultValue: "Terminé", bundle: .main)
    }

    /// La croix, en édition : elle abandonne la retouche et revient viser.
    static var cancelEdit: String {
        String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main)
    }

    /// Ce que VoiceOver lit de la scène en édition : le média s'y recadre.
    static var reframe: String {
        String(localized: "composer.object.editor.crop", defaultValue: "Recadrer", bundle: .main)
    }
}
