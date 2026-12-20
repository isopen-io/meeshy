import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le toucher du média passe APRÈS les gestes de la bulle** (#21175, correction du porteur) :
/// un balayage commencé sur l'image va à la bulle — le toucher échoue dès que le doigt bouge —, et une pression
/// tenue jusqu'au délai de l'appui long ouvre le menu du message sans rien ouvrir au relâché. Seul un toucher
/// franc ouvre le contenu. La porte est celle de toutes les cartes (`CardTapGate`, #25071).
struct ContentLinkCardOpenTap: ViewModifier {
    let onOpen: () -> Void

    func body(content: Content) -> some View {
        content
            .contentShape(Rectangle())
            .modifier(CardFrankTap(onOpen: onOpen))
    }
}
