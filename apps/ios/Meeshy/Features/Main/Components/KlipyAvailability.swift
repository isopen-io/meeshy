import SwiftUI
import Combine
import UIKit
import MeeshySDK
import MeeshyUI

// MARK: - KLIPY, servi ou absent (#22998, #22991, décision #22989)

/// **La puce GIF existe si la passerelle a servi une clé KLIPY à iOS.** La clé
/// se lit par `GET /api/v1/integrations` une fois par lancement (mémoire
/// seulement, `ClientIntegrationsService`) ; sans clé, le client est `nil` et la
/// puce n'est pas rendue — jamais grisée. La recherche part de l'appareil, chez
/// KLIPY : la passerelle ne relaie rien.
@MainActor
final class KlipyAvailability: ObservableObject {
    static let shared = KlipyAvailability()

    @Published private(set) var client: (any KlipySearching)?

    private let integrations: any ClientIntegrationsProviding

    init(integrations: any ClientIntegrationsProviding = ClientIntegrationsService.shared) {
        self.integrations = integrations
    }

    nonisolated deinit {}

    func refresh() async {
        let served = Self.client(for: await integrations.integrations())
        if (served == nil) != (client == nil) { client = served }
    }

    /// La règle PURE : une clé servie fait un client, son absence n'en fait aucun.
    static func client(for integrations: ClientIntegrations) -> (any KlipySearching)? {
        integrations.klipy.map { KlipyClient(key: $0.key) }
    }

    /// Ce que la vue à plat reçoit : le client et le choix. Aucun avertissement, chiffrée ou non : ce que
    /// KLIPY reçoit est dit dans les conditions d'utilisation (décision porteur, #23190).
    static func shelf(client: any KlipySearching, onPick: @escaping (KlipyMedia) -> Void) -> StickerGifShelf {
        StickerGifShelf(search: client, onPick: onPick)
    }
}
