// apps/ios/Meeshy/Features/Main/Views/Bubble/BlurRevealMemory.swift

import Combine
import Foundation

/// **Les flous que ce lecteur a déjà levés (#22947)** — la mémoire de la session.
///
/// La révélation d'un message flouté est passagère : le flou revient au bout de la durée de visibilité
/// (`BubbleBlurRevealController`). Ce qui dépend du fait d'AVOIR vu — la fusion d'un sticker à deux dont une moitié
/// est floutée (`StickerHalfOpenings`) — lit cette mémoire. Elle n'est ni gardée sur l'appareil ni envoyée :
/// relancer l'application remet chaque moitié sous son voile. Miroir de
/// `apps/web/src/lib/reading-mode/revealed-once.ts`.
@MainActor
final class BlurRevealMemory {
    static let shared = BlurRevealMemory()

    /// Les messages révélés au moins une fois, et chaque ensemble qui le remplace.
    let revealed = CurrentValueSubject<Set<String>, Never>([])

    /// Une `deinit` isolée au MainActor tue xctest au démontage (Swift #85663) : celle-ci ne l'est pas.
    nonisolated deinit {}

    /// Note qu'un flou vient d'être levé. Sans effet la seconde fois : rien n'est publié.
    func note(_ messageId: String) {
        guard !messageId.isEmpty, !revealed.value.contains(messageId) else { return }
        revealed.send(revealed.value.union([messageId]))
    }
}
