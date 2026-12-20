import Foundation

public enum E2EELiveLocationSenderRegistryError: Error, Equatable {
    /// Ce partage a déjà un émetteur dans ce registre, sous une autre fenêtre ou vers un autre destinataire.
    case conflictingShare
}

/// LE REGISTRE DES ÉMETTEURS de la position en direct chiffrée (#25003, constat R4 de l'audit de #24992 et F2 de
/// l'audit de #24997) : UN SEUL émetteur par (appareil, partage). Deux instances vivantes sur un même partage se
/// rendraient muettes l'une l'autre : la première clé de la seconde, qui ne scelle encore sous rien, efface au coffre
/// la clé sous laquelle la première scelle.
///
/// `E2EELiveLocationShareSender` ne se construit pas hors du SDK : l'app le demande ici. Deux demandes du même partage
/// rendent la même instance ; un partage arrêté reste arrêté jusqu'à la fin de sa fenêtre (tolérance comprise), puis
/// son entrée s'oublie. Au-delà d'une relance, c'est la pierre tombale du coffre qui le garde arrêté (#25066).
///
/// Le registre tient une table EN MÉMOIRE, et hors du SDK seul `shared` se construit : l'unicité vaut par processus.
/// Seul le processus de l'app émet : la NSE et toute autre extension n'appellent jamais ce registre. Une relance de
/// l'app est une nouvelle instance, que la numérotation des époques (#24992) et la `seq` (#25002) supportent.
public actor E2EELiveLocationSenderRegistry {
    public static let shared = E2EELiveLocationSenderRegistry()

    private struct Slot: Hashable, Sendable {
        let author: LiveLocationAuthor
        let shareId: String
    }

    private struct Entry: Sendable {
        let share: E2EELiveLocationShare
        let sender: E2EELiveLocationShareSender
    }

    private var entries: [Slot: Entry] = [:]
    private let now: @Sendable () -> Date

    /// Interne : hors du SDK, seul `shared` existe, donc un seul registre par processus.
    init(now: @escaping @Sendable () -> Date = { Date() }) {
        self.now = now
    }

    /// L'émetteur de `share` pour cet appareil : celui déjà en vie, ou un neuf sur ces dépendances. Lève
    /// `conflictingShare` si le même partage est demandé sous une autre fenêtre ou vers un autre destinataire.
    public func sender(
        for share: E2EELiveLocationShare,
        local: E2EELocalDevice,
        senderKeys: any E2EELiveLocationSenderKeysProviding,
        courier: any E2EELiveLocationCourier,
        points: any E2EELiveLocationPointTransporting
    ) throws -> E2EELiveLocationShareSender {
        forgetEnded()
        let author = LiveLocationAuthor(conversationId: share.conversationId, userId: local.userId, deviceId: local.deviceId)
        let slot = Slot(author: author, shareId: share.shareId)
        if let entry = entries[slot] {
            guard entry.share == share else { throw E2EELiveLocationSenderRegistryError.conflictingShare }
            return entry.sender
        }
        let sender = E2EELiveLocationShareSender(
            share: share, local: local, senderKeys: senderKeys, courier: courier, points: points, now: now
        )
        entries[slot] = Entry(share: share, sender: sender)
        return sender
    }

    /// Le nombre de partages tenus, pour l'observation et les tests.
    public var count: Int { entries.count }

    private func forgetEnded() {
        let at = Int64((now().timeIntervalSince1970 * 1000).rounded())
        entries = entries.filter { at <= $0.value.share.window.expiresAt + E2EELiveLocationContract.clockToleranceMs }
    }
}
