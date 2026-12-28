import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Ce que le doigt fait du panneau** (#26155, #26178), d'où qu'il le tire : la poignée, les filtres ou une page
/// qui défile. Le panneau ne fait que grandir ou rétrécir (#26511). Sous 10 % de course il porte la hauteur ; passé, l'animation va au bout et il n'agit plus.
@MainActor
struct ComposerPanelMotion {
    let stage: ComposerPanelStage
    /// L'en-tête de l'hôte, qui s'efface quand le panneau prend tout l'écran (#24592).
    let cover: ComposerPanelHostCover?
    let onClose: () -> Void

    private var drag: ComposerPanelDrag { stage.drag }
    private var resting: CGFloat { drag.track.restingHeight(for: stage.detent, in: stage.detents) }
    private var height: CGFloat { drag.track.height(from: stage.detent, in: stage.detents) }

    var handle: MeeshyPanelHandle { MeeshyPanelHandle(move: { follow($0) }, release: release, cancel: cancel) }

    /// Faire défiler une page (#26178) : vers le haut, le panneau posé s'étend ; vers le bas, liste en haut, il revient.
    var scrollPull: MeeshyPanelScrollPull {
        let isWhole = stage.detent == .whole
        return MeeshyPanelScrollPull(grows: !isWhole && stage.detents.offered.contains(.whole), shrinks: isWhole,
                                     move: { follow($0, scrolling: true) }, end: cancel)
    }

    // MARK: - Le doigt

    func follow(_ translation: CGFloat, scrolling: Bool = false) {
        guard !drag.isLaunched else { return }
        drag.track.drag(translation)
        headerFollows()
        guard let form = ComposerPanelFormLaw.launch(height: height, from: stage.detent, resting: resting,
                                                     scrolling: scrolling, in: stage.detents)
        else { return }
        drag.isLaunched = true
        take(form)
    }

    /// Relâché avant le seuil : le plein écran se referme sur lui-même, ailleurs le panneau reste où est le doigt.
    func release(_ translation: CGFloat) {
        guard !drag.isLaunched else { return }
        guard stage.detent != .whole else { return settle() }
        var track = drag.track
        guard let band = track.release(from: stage.detent, translation: translation, in: stage.detents) else {
            animated { cover?.follow(0) }
            return onClose()
        }
        animated {
            drag.track = track
            stage.detent = band
        }
        headerFollows()
    }

    /// La fin du toucher : un geste repris par le système rend sa hauteur, et le prochain toucher retrouve la main.
    func cancel() {
        if drag.track.isDragging { settle() }
        guard drag.isLaunched else { return }
        Task { drag.isLaunched = false }
    }

    private func settle() {
        animated {
            drag.track.interrupt()
            headerFollows()
        }
    }

    // MARK: - Les formes

    func take(_ form: ComposerPanelForm) {
        animated {
            switch form {
            case .whole:
                drag.remember(leaving: stage.detent)
                drag.track.forget()
                stage.detent = .whole
            case .attachment:
                drag.track = drag.originTrack
                stage.detent = drag.origin
            }
            headerFollows()
        }
    }

    /// Une pièce a rejoint la barre, que le plein écran cache : le panneau reprend sa forme d'avant.
    func revealBar() {
        guard stage.detent == .whole else { return }
        take(.attachment)
    }

    /// Une hauteur posée sans doigt (VoiceOver) : la détente, dans le ressort du kit.
    func step(up: Bool) {
        let next = ComposerPanelFormLaw.step(from: stage.detent, origin: drag.origin, up: up, in: stage.detents)
        guard next != stage.detent else { return }
        guard next != .whole else { return take(.whole) }
        guard stage.detent != .whole else { return take(.attachment) }
        animated {
            drag.track.forget()
            stage.detent = next
            headerFollows()
        }
    }

    /// Le clavier ou une page a posé le panneau plus bas : l'en-tête de l'hôte revient.
    func detentChanged() {
        animated { headerFollows() }
    }

    /// Au-delà de la grande hauteur, l'en-tête de l'hôte s'efface avec la hauteur, 1 pour 1 (#24592).
    func headerFollows() {
        cover?.follow(ComposerPanelHostReach.headerYield(height: height, in: stage.detents))
    }

    func leave() {
        drag.isLaunched = false
        animated { cover?.follow(0) }
    }

    private func animated(_ change: () -> Void) {
        meeshyWithMotion(.rise, reduceMotion: stage.reduceMotion, change)
    }
}
