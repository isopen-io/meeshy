import Foundation
import MeeshySDK

/// Un partage de position en direct émis par CET appareil, dans une conversation directe chiffrée.
public struct E2EELiveLocationShare: Equatable, Sendable {
    public let conversationId: String
    public let peerUserId: String
    public let shareId: String
    public let window: E2EELiveLocationWindow

    public init(conversationId: String, peerUserId: String, shareId: String, window: E2EELiveLocationWindow) {
        self.conversationId = conversationId
        self.peerUserId = peerUserId
        self.shareId = shareId
        self.window = window
    }
}

public enum E2EELiveLocationSkip: Equatable, Sendable {
    /// Le point n'est pas de ce partage (conversation, auteur, `shareId` ou fenêtre).
    case notThisShare
    /// Le point ne peut pas partir (hors contrat, ou au-delà du palier) : le suivant le remplace.
    case unpreparable
    /// Le partage est arrêté, ou sa fenêtre est passée.
    case ended
    /// Un autre point est en cours de remise : celui-ci est sauté, le suivant le remplace.
    case busy
    /// La liste d'appareils a encore changé après une rotation : le point est sauté, le suivant réessaie.
    case audienceUnresolved
}

public enum E2EELiveLocationSendOutcome: Equatable, Sendable {
    case sent(recipients: Int)
    case skipped(E2EELiveLocationSkip)
}

/// L'ÉMETTEUR d'un partage de position en direct chiffré (#24660, lot 3b-2). Avant chaque point, la politique
/// d'époques (`E2EELiveLocationEpochPolicy`) dit sous quelle Sender Key le sceller ; une clé neuve part par paire
/// (`E2EELiveLocationCourier`) avant tout point qu'elle scelle ; le point part par le relais (`E2EELiveLocationPointTransporting`)
/// vers les appareils qui ont reçu la clé. Un 409 Sesame du relais dit qu'un appareil est apparu ou parti : la clé
/// tourne aussitôt et le point repart une fois sous la nouvelle.
///
/// À l'arrêt, les Sender Keys de cet appareil pour le partage s'effacent AVANT que l'arrêt ne parte : un arrêt perdu
/// laisse des destinataires qui attendent, jamais une clé qui scelle encore.
public actor E2EELiveLocationShareSender {
    private struct Epoch {
        let key: E2EELiveLocationEpochKey
        var usage: E2EELiveLocationEpochUsage
        let audience: E2EELiveLocationAudience
    }

    private let share: E2EELiveLocationShare
    private let local: E2EELocalDevice
    private let senderKeys: any E2EELiveLocationSenderKeysProviding
    private let courier: any E2EELiveLocationCourier
    private let points: any E2EELiveLocationPointTransporting
    private let now: @Sendable () -> Date

    private var current: Epoch?
    private var next: Epoch?
    private var membersChanged = false
    private var isStopped = false
    private var isSending = false

    public init(
        share: E2EELiveLocationShare,
        local: E2EELocalDevice,
        senderKeys: any E2EELiveLocationSenderKeysProviding,
        courier: any E2EELiveLocationCourier,
        points: any E2EELiveLocationPointTransporting,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.share = share
        self.local = local
        self.senderKeys = senderKeys
        self.courier = courier
        self.points = points
        self.now = now
    }

    private var author: LiveLocationAuthor {
        LiveLocationAuthor(conversationId: share.conversationId, userId: local.userId, deviceId: local.deviceId)
    }

    private func milliseconds() -> Int64 {
        Int64((now().timeIntervalSince1970 * 1000).rounded())
    }

    /// Un membre ou un appareil de la conversation a changé : le point suivant part sous une clé neuve.
    public func noteMembersChanged() {
        membersChanged = true
    }

    /// L'époque courante, pour l'observation et les tests : jamais la clé.
    public var currentEpoch: E2EELiveLocationEpochUsage? { current?.usage }

    public func send(_ point: E2EELiveLocationPoint) async throws -> E2EELiveLocationSendOutcome {
        guard !isStopped, milliseconds() <= share.window.expiresAt else { return .skipped(.ended) }
        guard isOfThisShare(point) else { return .skipped(.notThisShare) }
        guard let padded = E2EELiveLocationEmitter.prepared(point) else { return .skipped(.unpreparable) }
        guard !isSending else { return .skipped(.busy) }
        isSending = true
        defer { isSending = false }
        for _ in 0..<2 {
            try await settleEpoch()
            guard !isStopped else { return try ended() }
            guard var epoch = current else { return .skipped(.ended) }
            let sealed = try senderKeys.seal(padded, under: epoch.key.distributionId)
            epoch.usage = E2EELiveLocationEpochUsage(
                epoch: epoch.usage.epoch, distributedAt: epoch.usage.distributedAt, sealedPoints: epoch.usage.sealedPoints + 1
            )
            current = epoch
            let request = E2EELiveLocationPointRequestBody(senderDeviceId: local.deviceId, sealed: sealed, audience: epoch.audience)
            do {
                let receipt = try await points.relay(request, conversationId: share.conversationId)
                return .sent(recipients: receipt.recipients)
            } catch is E2EEDevicesMismatch {
                membersChanged = true
            }
        }
        return .skipped(.audienceUnresolved)
    }

    /// Arrête le partage : efface les clés de cet appareil, puis remet l'arrêt à chaque appareil. Rejouable : un arrêt
    /// dont la remise a échoué se redemande. Hors de sa fenêtre (tolérance comprise), l'arrêt ne part plus : les
    /// destinataires oublient le partage à son échéance.
    public func stop() async throws {
        isStopped = true
        current = nil
        next = nil
        try senderKeys.forget(shareId: share.shareId, of: author)
        let at = milliseconds()
        guard at <= share.window.expiresAt + E2EELiveLocationContract.clockToleranceMs else { return }
        let stop = E2EELiveLocationStop(header: header(at: at), shareId: share.shareId)
        _ = try await courier.deliver(.stop(stop), conversationId: share.conversationId, to: share.peerUserId)
    }

    // MARK: - Les époques

    private func settleEpoch() async throws {
        let at = milliseconds()
        switch E2EELiveLocationEpochPolicy.decide(current: current?.usage, next: next?.usage, membersChanged: membersChanged, now: at) {
        case .seal:
            return
        case .promoteNext:
            current = next
            next = nil
        case .distributeNext:
            guard let number = nextEpochNumber() else { return }
            do {
                next = try await distribute(epoch: number)
            } catch {
                return
            }
        case .rotate:
            guard let number = nextEpochNumber() else {
                current = nil
                return
            }
            current = try await distribute(epoch: number)
            next = nil
            membersChanged = false
        }
    }

    /// Les numéros d'époque croissent strictement ; au-delà de `UInt32.max`, le partage ne scelle plus rien.
    private func nextEpochNumber() -> UInt32? {
        guard let last = [current?.usage.epoch, next?.usage.epoch].compactMap({ $0 }).max() else { return 0 }
        return last == UInt32.max ? nil : last + 1
    }

    private func distribute(epoch number: UInt32) async throws -> Epoch {
        let at = milliseconds()
        let key = E2EELiveLocationEpochKey(
            conversationId: share.conversationId, shareId: share.shareId,
            distributionId: UUID().uuidString.lowercased(), epoch: number, window: share.window
        )
        let distribution = try senderKeys.distribution(for: key)
        let signal = E2EELiveLocationSignal.key(E2EELiveLocationKey(
            header: header(at: at), shareId: share.shareId, distributionId: key.distributionId, epoch: number,
            distribution: distribution.base64EncodedString(), window: share.window
        ))
        let audience = try await courier.deliver(signal, conversationId: share.conversationId, to: share.peerUserId)
        return Epoch(key: key, usage: E2EELiveLocationEpochUsage(epoch: number, distributedAt: at, sealedPoints: 0), audience: audience)
    }

    /// Un arrêt survenu pendant une remise : la clé qu'elle a pu créer s'efface aussi.
    private func ended() throws -> E2EELiveLocationSendOutcome {
        current = nil
        next = nil
        try senderKeys.forget(shareId: share.shareId, of: author)
        return .skipped(.ended)
    }

    private func header(at sentAt: Int64) -> E2EELiveLocationHeader {
        E2EELiveLocationHeader(conversationId: share.conversationId, sentAt: sentAt, authorUserId: local.userId, authorDeviceId: local.deviceId)
    }

    private func isOfThisShare(_ point: E2EELiveLocationPoint) -> Bool {
        point.header.conversationId == share.conversationId
            && point.header.authorUserId == local.userId
            && point.header.authorDeviceId == local.deviceId
            && point.shareId == share.shareId
            && point.window == share.window
    }
}
