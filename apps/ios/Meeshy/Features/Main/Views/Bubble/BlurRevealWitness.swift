// apps/ios/Meeshy/Features/Main/Views/Bubble/BlurRevealWitness.swift

import Combine
import Foundation

/// **Les flous levés EN CE MOMENT, à l'écran (#22908).**
///
/// `BlurRevealMemory` dit qu'un flou a été levé une fois dans la session, et ne l'oublie jamais : c'est ce que
/// la fusion d'un sticker à deux demande. Ce témoin-ci dit qu'il l'est ENCORE : il retient le message quand le
/// lecteur lève le voile et l'oublie dès que le voile revient ou que la bulle quitte l'écran. Les réponses
/// suggérées le lisent, pour qu'un flou re-voilé sorte du contexte que le modèle reçoit.
///
/// Il ne tient que des identifiants, en mémoire : rien n'est gardé sur l'appareil ni envoyé.
@MainActor
final class BlurRevealWitness {
    static let shared = BlurRevealWitness()

    /// Les messages dont le flou est levé à l'instant.
    let revealed = CurrentValueSubject<Set<String>, Never>([])

    /// Une `deinit` isolée au MainActor tue xctest au démontage (Swift #85663) : celle-ci ne l'est pas.
    nonisolated deinit {}

    /// Le lecteur vient de lever le flou de ce message. Sans effet la seconde fois : rien n'est publié.
    func noteRevealed(_ messageId: String) {
        guard !messageId.isEmpty, !revealed.value.contains(messageId) else { return }
        revealed.send(revealed.value.union([messageId]))
    }

    /// Le voile est revenu sur ce message, ou sa bulle a quitté l'écran.
    func noteVeiled(_ messageId: String) {
        guard revealed.value.contains(messageId) else { return }
        revealed.send(revealed.value.subtracting([messageId]))
    }
}
