import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le toucher du média passe APRÈS les gestes de la bulle** (#21175, correction du porteur) :
/// un balayage commencé sur l'image va à la bulle — le toucher échoue dès que le doigt bouge —, et une pression
/// tenue jusqu'au délai de l'appui long ouvre le menu du message sans rien ouvrir au relâché. Seul un toucher
/// franc ouvre le contenu.
nonisolated struct ContentLinkCardTapGate: Equatable {
    /// Le délai de l'appui long d'une pièce (`MessagePressClaim.pieceMinimumDuration`), le plus court du fil.
    static let holdDuration: TimeInterval = 0.3
    /// Une pression tenue dont le toucher n'est jamais arrivé ne doit pas avaler un toucher bien plus tard.
    static let staleAfter: TimeInterval = 30

    private(set) var heldAt: Date?

    mutating func held(at now: Date) {
        heldAt = now
    }

    /// Le toucher relâché ouvre-t-il le contenu ? La pression tenue est consommée dans tous les cas.
    mutating func tapOpens(at now: Date) -> Bool {
        defer { heldAt = nil }
        guard let heldAt else { return true }
        return now.timeIntervalSince(heldAt) > Self.staleAfter
    }
}

/// Le toucher franc du média, simultané : il ne retient ni le balayage ni l'appui long de la bulle.
struct ContentLinkCardOpenTap: ViewModifier {
    let onOpen: () -> Void
    @State private var gate = ContentLinkCardTapGate()

    func body(content: Content) -> some View {
        content
            .contentShape(Rectangle())
            .simultaneousGesture(
                LongPressGesture(minimumDuration: ContentLinkCardTapGate.holdDuration).onEnded { _ in
                    gate.held(at: Date())
                }
            )
            .onTapGesture {
                if gate.tapOpens(at: Date()) { onOpen() }
            }
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { onOpen() }
    }
}
