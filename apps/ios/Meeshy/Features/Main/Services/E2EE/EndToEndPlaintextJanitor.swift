import Foundation
import MeeshyE2EE
import MeeshySDK
import os

/// La file des messages effacés sur cet appareil, que la base des messages
/// tient dans la transaction de l'effacement (#13001), et le compte à qui
/// cette base appartient.
nonisolated protocol EndToEndPlaintextErasureQueue: Sendable {
    var account: String? { get }
    func pending(limit: Int) async throws -> [String]
    func acknowledge(_ keys: [String], now: Date) async throws
    func reopen(_ keys: [String]) async throws
    func isErased(_ messageKey: String) async throws -> Bool
}

extension MessagePlaintextErasureQueue: EndToEndPlaintextErasureQueue {}

/// **Un clair E2EE effacé quitte aussi le coffre local** (#13001) : suppression
/// pour tous, retrait pour moi, éphémère échu, vue unique ouverte. Modèle de
/// menace : un appareil volé qui garderait le texte d'un message que tout le
/// monde croit parti, et un serveur compromis qui repointerait une ligne dessus.
///
/// Une suppression lancée sur cet appareil n'entre dans la file qu'une fois
/// confirmée (réponse du serveur, écho `message:deleted`, page REST) : refusée,
/// elle se rétablit avec son clair. Le coffre n'est vidé que pour le compte de
/// la base qui porte la file, et seulement s'il est le sien.
///
/// Un message effacé ne laisse aucun fichier : ses pièces partent AVANT son
/// texte, qui seul les désigne. Un arrêt ou un échec à n'importe quel point se
/// rejoue : un clair encore au coffre garde son effacement dans la file.
actor EndToEndPlaintextJanitor {
    static let shared = EndToEndPlaintextJanitor(
        endToEnd: EndToEndMessagingRuntime.shared,
        media: EndToEndAttachmentVault.shared,
        queue: { await DependencyContainer.shared.messagePersistence.plaintextErasures }
    )

    private static let batch = 500

    private let endToEnd: any EndToEndMessagingProviding
    private let media: any EndToEndAttachmentMaterializing
    private let queue: @MainActor @Sendable () async -> any EndToEndPlaintextErasureQueue

    init(
        endToEnd: any EndToEndMessagingProviding,
        media: any EndToEndAttachmentMaterializing,
        queue: @escaping @MainActor @Sendable () async -> any EndToEndPlaintextErasureQueue
    ) {
        self.endToEnd = endToEnd
        self.media = media
        self.queue = queue
    }

    /// À l'ouverture de la session : un clair arrivé après l'effacement de son
    /// message, que l'app n'a pas eu le temps de reprendre avant de s'arrêter,
    /// rentre dans la file, puis la file se vide.
    func resume() async {
        let erasures = await queue()
        if let account = erasures.account, !account.isEmpty, let stored = await endToEnd.storedMessageIds(as: account) {
            try? await erasures.reopen(stored)
        }
        await drain()
    }

    /// Retire du coffre tout effacement confirmé de la file.
    func drain() async {
        let erasures = await queue()
        guard let account = erasures.account, !account.isEmpty else { return }
        do {
            while true {
                let keys = try await erasures.pending(limit: Self.batch)
                let erased = await erase(keys, as: account)
                try await erasures.acknowledge(erased, now: Date())
                guard keys.count == Self.batch, !erased.isEmpty else { return }
            }
        } catch {
            Logger.e2ee.warning("e2ee plaintext erasures deferred: \(String(describing: type(of: error)), privacy: .public)")
        }
    }

    /// Une enveloppe s'ouvre APRÈS l'effacement de son message (appareil hors
    /// ligne pendant la suppression, enveloppe encore en file) : son clair,
    /// tout juste rangé, repart aussitôt. Il rentre d'abord dans la file :
    /// `drain` reprend ce qui n'aboutirait pas ici.
    func reconsider(_ messageId: String) async {
        let erasures = await queue()
        guard let account = erasures.account, !account.isEmpty,
              (try? await erasures.isErased(messageId)) == true else { return }
        try? await erasures.reopen([messageId])
        try? await erasures.acknowledge(await erase([messageId], as: account), now: Date())
    }

    /// Rend les messages effacés. Tant que ses pièces ne se lisent pas, ou qu'un
    /// de leurs fichiers reste, un message garde son texte : lui seul les désigne.
    private func erase(_ messageIds: [String], as account: String) async -> [String] {
        guard !messageIds.isEmpty else { return [] }
        do {
            let cleared = try await withoutFiles(messageIds, as: account)
            guard !cleared.isEmpty, await endToEnd.erase(cleared, as: account) else { return [] }
            return cleared
        } catch {
            Logger.e2ee.warning("e2ee erasure deferred, pieces unreadable: \(String(describing: type(of: error)), privacy: .public)")
            return []
        }
    }

    /// Un fichier qui refuse de partir ne retient que son message : le lot se
    /// reprend alors message par message.
    private func withoutFiles(_ messageIds: [String], as account: String) async throws -> [String] {
        if try await filesLeave(messageIds, as: account) { return messageIds }
        var cleared: [String] = []
        for messageId in messageIds {
            if try await filesLeave([messageId], as: account) { cleared.append(messageId) }
        }
        return cleared
    }

    private func filesLeave(_ messageIds: [String], as account: String) async throws -> Bool {
        let pieces = try await endToEnd.pieces(of: messageIds, as: account)
        guard !pieces.isEmpty else { return true }
        return await media.discard(pieces)
    }
}

extension E2EEPlaintextEntry {
    nonisolated var pieces: [E2EEAttachmentPointer] {
        guard case .readable(let content, _) = self else { return [] }
        return content.attachments ?? []
    }
}
