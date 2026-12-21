import Foundation

/// **Qui prend le doigt posé sur la rangée** (#21961) : un appui parti du
/// micro, hors prise, est un maintien ; tout autre doigt est laissé au champ
/// et aux boutons. Le maître est élu au premier contact et le reste jusqu'au
/// relâcher.
///
/// Aucun glissé ne réduit la barre ni ne cache le clavier (décision 15 de
/// `barre-de-saisie-vue-finale.md`) : on cache par le ⌄, ou par le défilement franc du fil
/// (`KeyboardFirstScrollGate`), qui ferme aussi le panneau d'ajout.
nonisolated struct ComposerRowDragRoute: Equatable, Sendable {
    enum Step: Equatable, Sendable {
        case none
        case hold
    }

    private var holds: Bool?

    mutating func change(startsOnMic: Bool, isRecording: Bool) -> Step {
        let current = holds ?? (startsOnMic && !isRecording)
        holds = current
        return current ? .hold : .none
    }

    mutating func end() -> Step {
        defer { self = ComposerRowDragRoute() }
        return holds == true ? .hold : .none
    }
}
