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
    /// KLIPY reçoit est dit dans les conditions d'utilisation (décision porteur 2026-12-10, #23190).
    static func shelf(client: any KlipySearching, onPick: @escaping (KlipyMedia) -> Void) -> StickerGifShelf {
        StickerGifShelf(search: client, onPick: onPick)
    }
}

// MARK: - Le GIF choisi, prêt à partir

/// **Le GIF de KLIPY part comme le web l'envoie** : son fichier, en pièce jointe
/// (`apps/web/src/lib/api/gifs.ts` → `gifFileOf`). La passerelle n'a pas encore de
/// forme de message qui porte une référence KLIPY (reste du lot #22998).
enum KlipyGifPayload {
    static let gifMimeType = "image/gif"
    /// Le plafond d'un GIF choisi : un média tiers téléchargé en mémoire reste borné.
    static let maxBytes = 15 * 1024 * 1024

    /// Les octets téléchargés deviennent un sticker en attente ; des octets qui ne sont pas un GIF ne partent pas
    /// étiquetés `image/gif`.
    static func pending(from data: Data) -> PendingSticker? {
        guard data.count <= maxBytes, isGif(data), let image = UIImage(data: data) else { return nil }
        return PendingSticker(image: image, sticker: nil,
                              original: StickerSendPipeline.OriginalFile(data: data, mimeType: gifMimeType))
    }

    /// La signature d'un GIF (`GIF87a` / `GIF89a`).
    static func isGif(_ data: Data) -> Bool {
        data.prefix(6).elementsEqual(Data("GIF87a".utf8)) || data.prefix(6).elementsEqual(Data("GIF89a".utf8))
    }

    /// Le fichier GIF du média, chargé depuis le CDN de KLIPY.
    static func data(of media: KlipyMedia) async -> Data? {
        guard let (data, response) = try? await URLSession.shared.data(from: media.full.url),
              (response as? HTTPURLResponse).map({ (200..<300).contains($0.statusCode) }) ?? false,
              data.count <= maxBytes else { return nil }
        return data
    }

    static func pending(for media: KlipyMedia) async -> PendingSticker? {
        guard let data = await data(of: media) else { return nil }
        return pending(from: data)
    }
}
