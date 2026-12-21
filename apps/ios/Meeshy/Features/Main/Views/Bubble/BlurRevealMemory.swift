// apps/ios/Meeshy/Features/Main/Views/Bubble/BlurRevealMemory.swift

import Combine
import Foundation
import MeeshySDK

/// **Les flous que chaque lecteur a déjà levés (#22947)** — la mémoire de la session.
///
/// La révélation d'un message flouté est passagère : le flou revient au bout de la durée de visibilité
/// (`BubbleBlurRevealController`). Ce qui dépend du fait d'AVOIR vu — la fusion d'un sticker à deux dont une moitié
/// est floutée (`StickerHalfOpenings`) — lit cette mémoire. Elle n'est ni gardée sur l'appareil ni envoyée :
/// relancer l'application remet chaque moitié sous son voile. Miroir de
/// `apps/web/src/lib/reading-mode/revealed-once.ts`.
///
/// Elle se tient PAR COMPTE : ce qu'un compte a levé n'ouvre rien à un autre, même quand on change de compte
/// sans relancer l'application. Sans compte connecté, rien ne se note.
@MainActor
final class BlurRevealMemory {
    static let shared = BlurRevealMemory()

    /// Les messages révélés au moins une fois, par compte, et chaque état qui le remplace.
    let revealed = CurrentValueSubject<[String: Set<String>], Never>([:])
    private let currentAccountId: @MainActor () -> String?

    init(currentAccountId: @escaping @MainActor () -> String? = { AuthManager.shared.currentUser?.id }) {
        self.currentAccountId = currentAccountId
    }

    /// Une `deinit` isolée au MainActor tue xctest au démontage (Swift #85663) : celle-ci ne l'est pas.
    nonisolated deinit {}

    /// Note qu'un flou vient d'être levé par le compte connecté. Sans effet la seconde fois : rien n'est publié.
    func note(_ messageId: String) {
        guard !messageId.isEmpty, let account = currentAccountId(), !account.isEmpty else { return }
        let known = revealed.value[account] ?? []
        guard !known.contains(messageId) else { return }
        revealed.send(revealed.value.merging([account: known.union([messageId])]) { _, new in new })
    }

    /// Ce que CE lecteur a levé.
    func lifted(by viewerId: String) -> Set<String> {
        revealed.value[viewerId] ?? []
    }
}
