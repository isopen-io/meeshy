import Foundation
import MeeshySDK
import os

private let liveLocationLog = MeeshyLog.logger(.e2ee, subsystem: .sdk)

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

/// Une mesure de position que l'app remet à l'émetteur (#25002). Le SDK y ajoute tout le reste du point : l'en-tête
/// (conversation, auteur, instant d'émission), le partage, la fenêtre et la `seq`. L'app ne fournit donc ni la `seq`
/// ni l'identité du partage, et ne peut pas les faire reculer.
public struct E2EELiveLocationFix: Equatable, Sendable {
    public let latitude: Double
    public let longitude: Double
    public let accuracy: Double?
    public let altitude: Double?
    public let speed: Double?
    public let heading: Double?
    public let device: E2EELiveLocationDevice?

    public init(
        latitude: Double, longitude: Double, accuracy: Double? = nil, altitude: Double? = nil,
        speed: Double? = nil, heading: Double? = nil, device: E2EELiveLocationDevice? = nil
    ) {
        self.latitude = latitude
        self.longitude = longitude
        self.accuracy = accuracy
        self.altitude = altitude
        self.speed = speed
        self.heading = heading
        self.device = device
    }
}

public enum E2EELiveLocationSkip: Equatable, Sendable {
    /// Le point ne peut pas partir (hors contrat, ou au-delà du palier) : le suivant le remplace.
    case unpreparable
    /// Le partage est arrêté, sa fenêtre est passée, ou il a tiré tous ses numéros d'époque
    /// (`E2EELiveLocationEpochPolicy.maxEpochsPerShare`) : aucun point ne partira plus.
    case ended
    /// Un autre point est en cours de remise : celui-ci est sauté, le suivant le remplace.
    case busy
    /// La liste d'appareils a encore changé après une rotation : le point est sauté, le suivant réessaie.
    case audienceUnresolved
    /// Aucune clé ne peut sceller ce point : la dernière distribution a échoué (remise ratée, ou 409 sous une clé
    /// qu'aucun point n'avait traversée, #25065) et la suivante attend son délai, ou un autre émetteur a pris le numéro
    /// tiré (`epochAlreadyUsed`). Un point suivant réessaie (#25003).
    case awaitingKey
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
/// laisse des destinataires qui attendent, jamais une clé qui scelle encore. L'arrêt est relu en tête de chaque tour de
/// `send` (#25041) : un arrêt survenu pendant un relais refusé ne laisse partir aucune clé. Il est DURABLE (#25066) : le
/// coffre pose une pierre tombale à la place de la marque d'époque, et un émetteur neuf sur le même partage, après une
/// relance, ne tire plus aucun numéro (`shareStopped`) et rend `.skipped(.ended)`.
///
/// Un numéro d'époque ne sert qu'une fois (#24992) : il est tiré du coffre à CHAQUE tentative (`nextEpoch`), donc au-dessus
/// de tout ce qu'une instance précédente ou une remise échouée a consommé. Une clé dont la remise a échoué s'efface, et
/// une clé suivante jetée par une rotation aussi. Une remise réputée échouée qui avait en fait abouti ne fait donc jamais
/// refuser la suivante (`staleEpoch`).
///
/// La `seq` de chaque point est celle du SDK (#25002) : `E2EELiveLocationEpochPolicy.sequence`, dérivée de l'époque qui
/// le scelle et de son rang sous elle. Une instance relancée tire une époque au-dessus de toutes celles déjà consommées,
/// donc sa première `seq` dépasse la dernière de l'instance précédente.
///
/// Chaque distribution DÉCLARE l'époque sous laquelle l'émetteur scelle encore (#25001) : le coffre ne l'évince jamais,
/// même si l'effacement d'une clé ratée a échoué avant.
///
/// Deux tentatives de distribution sont séparées par un délai exponentiel (`E2EELiveLocationDistributionBackoff`,
/// #25003) : pendant ce délai, un préavis scelle encore sous l'époque courante, et une rotation saute le point
/// (`awaitingKey`) sans jamais le sceller sous une clé à remplacer. Une distribution n'a abouti, pour le délai, qu'une
/// fois un point relayé sous sa clé (#25065) : un relais qui rend 409 à chaque point ne force donc plus une clé par
/// point. Un partage ne tire jamais plus de `E2EELiveLocationEpochPolicy.maxEpochsPerShare` numéros, relances comprises.
///
/// Un changement de membres se relève et se remet à zéro AVANT la remise de la clé neuve (#24997) : un changement noté
/// pendant cette remise fait tourner de nouveau avant qu'aucun point ne soit scellé sous une clé dont l'audience le
/// précède. Une rotation dont la remise échoue garde le changement pour le point suivant.
public actor E2EELiveLocationShareSender {
    private struct Epoch {
        let key: E2EELiveLocationEpochKey
        var usage: E2EELiveLocationEpochUsage
        let audience: E2EELiveLocationAudience
        /// Un point relayé sous cette clé : sa distribution a abouti, au sens du délai (#25065).
        var proven = false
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
    private var backoff = E2EELiveLocationDistributionBackoff()
    /// La `seq` du dernier point scellé, pour l'observation et les tests.
    private(set) var lastSequence: Int64?

    /// Interne : l'app demande l'émetteur à `E2EELiveLocationSenderRegistry`, qui n'en tient qu'un par partage (#25003).
    init(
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

    public func send(_ fix: E2EELiveLocationFix) async throws -> E2EELiveLocationSendOutcome {
        guard !isStopped, milliseconds() <= share.window.expiresAt else { return .skipped(.ended) }
        guard clear(fix, sequence: 0) != nil else { return .skipped(.unpreparable) }
        guard !isSending else { return .skipped(.busy) }
        isSending = true
        defer { isSending = false }
        for _ in 0..<2 {
            guard !isStopped else { return try ended() }
            let settled = try await settleEpoch()
            guard !isStopped else { return try ended() }
            guard settled else { return .skipped(.awaitingKey) }
            guard !membersChanged else { continue }
            guard let epoch = current else { return .skipped(.ended) }
            if let outcome = try await sealAndRelay(fix, under: epoch) { return outcome }
        }
        return .skipped(.audienceUnresolved)
    }

    /// Scelle le point sous `sealing` et le relaie ; `nil` sur un 409 Sesame, et le tour suivant fait tourner la clé. Un
    /// 409 sous une clé qu'aucun point n'a encore traversée compte comme une distribution ratée (#25065) : la passerelle
    /// vient d'accepter la clé pour cette audience, puis la refuse.
    private func sealAndRelay(_ fix: E2EELiveLocationFix, under sealing: Epoch) async throws -> E2EELiveLocationSendOutcome? {
        var epoch = sealing
        guard let sequence = E2EELiveLocationEpochPolicy.sequence(epoch: epoch.usage.epoch, sealedPoints: epoch.usage.sealedPoints),
              let padded = clear(fix, sequence: sequence) else { return .skipped(.unpreparable) }
        let sealed = try senderKeys.seal(padded, under: epoch.key.distributionId)
        lastSequence = sequence
        epoch.usage = E2EELiveLocationEpochUsage(
            epoch: epoch.usage.epoch, distributedAt: epoch.usage.distributedAt, sealedPoints: epoch.usage.sealedPoints + 1
        )
        current = epoch
        let request = E2EELiveLocationPointRequestBody(senderDeviceId: local.deviceId, sealed: sealed, audience: epoch.audience)
        do {
            let receipt = try await points.relay(request, conversationId: share.conversationId)
            prove(epoch.key)
            return .sent(recipients: receipt.recipients)
        } catch is E2EEDevicesMismatch {
            if !epoch.proven { backoff.failed(at: milliseconds()) }
            membersChanged = true
            return nil
        }
    }

    /// Le premier point relayé sous une clé la prouve : le délai entre deux distributions repart de zéro.
    private func prove(_ key: E2EELiveLocationEpochKey) {
        guard var epoch = current, epoch.key == key, !epoch.proven else { return }
        epoch.proven = true
        current = epoch
        backoff.succeeded()
    }

    /// Arrête le partage : efface les clés de cet appareil, puis remet l'arrêt à chaque appareil. Rejouable : un arrêt
    /// dont la remise a échoué se redemande. Hors de sa fenêtre (tolérance comprise), l'arrêt ne part plus : les
    /// destinataires oublient le partage à son échéance.
    public func stop() async throws {
        isStopped = true
        current = nil
        next = nil
        try senderKeys.stop(shareId: share.shareId, of: author, window: share.window)
        let at = milliseconds()
        guard at <= share.window.expiresAt + E2EELiveLocationContract.clockToleranceMs else { return }
        let stop = E2EELiveLocationStop(header: header(at: at), shareId: share.shareId)
        _ = try await courier.deliver(.stop(stop), conversationId: share.conversationId, to: share.peerUserId)
    }

    // MARK: - Les époques

    /// `false` quand aucune clé ne peut sceller le point : la rotation attend son délai, ou son numéro a été pris.
    private func settleEpoch() async throws -> Bool {
        let at = milliseconds()
        switch E2EELiveLocationEpochPolicy.decide(current: current?.usage, next: next?.usage, membersChanged: membersChanged, now: at) {
        case .seal:
            return true
        case .promoteNext:
            current = next
            next = nil
            return true
        case .distributeNext:
            guard backoff.allowsAttempt(at: at) else { return true }
            do {
                next = try await attemptDistribution(keeping: current?.key)
            } catch {
                let failure = String(reflecting: type(of: error))
                liveLocationLog.error("live-location: next epoch key not delivered (\(failure, privacy: .public)); the current epoch keeps sealing")
            }
            return true
        case .rotate:
            guard backoff.allowsAttempt(at: at) else { return false }
            return try await rotate()
        }
    }

    /// Un numéro pris par un autre émetteur entre `nextEpoch` et la distribution (`epochAlreadyUsed`) est transitoire :
    /// le point est sauté et le suivant tire un numéro neuf, après le délai. Un partage arrêté au coffre (`shareStopped`,
    /// #25066) arrête cet émetteur. Tout autre échec remonte.
    private func rotate() async throws -> Bool {
        let changed = membersChanged
        membersChanged = false
        if let dropped = next { retire(dropped.key) }
        next = nil
        do {
            current = try await attemptDistribution(keeping: current?.key)
            return true
        } catch E2EELiveLocationSenderKeyError.epochAlreadyUsed, E2EELiveLocationSenderKeyError.shareStopped {
            membersChanged = membersChanged || changed
            return false
        } catch {
            membersChanged = membersChanged || changed
            throw error
        }
    }

    /// Une distribution, comptée par le délai entre deux tentatives : un échec de remise l'allonge. Une remise réussie
    /// ne le remet pas à zéro : seul un point relayé sous la clé le fait (`prove`, #25065).
    private func attemptDistribution(keeping sealing: E2EELiveLocationEpochKey?) async throws -> Epoch? {
        do {
            return try await distribute(keeping: sealing)
        } catch E2EELiveLocationSenderKeyError.shareStopped {
            isStopped = true
            throw E2EELiveLocationSenderKeyError.shareStopped
        } catch {
            backoff.failed(at: milliseconds())
            throw error
        }
    }

    /// Une époque neuve, sous un numéro jamais servi ; `nil` au-delà du plafond du partage
    /// (`E2EELiveLocationEpochPolicy.maxEpochsPerShare`), et le partage ne scelle plus rien.
    /// Une clé dont la remise a échoué s'efface avant que l'erreur ne remonte ; son numéro reste consommé.
    private func distribute(keeping sealing: E2EELiveLocationEpochKey?) async throws -> Epoch? {
        guard let number = try senderKeys.nextEpoch(of: share.shareId, by: author) else { return nil }
        let at = milliseconds()
        let key = E2EELiveLocationEpochKey(
            conversationId: share.conversationId, shareId: share.shareId,
            distributionId: UUID().uuidString.lowercased(), epoch: number, window: share.window
        )
        let distribution = try senderKeys.distribution(for: key, keeping: sealing)
        let signal = E2EELiveLocationSignal.key(E2EELiveLocationKey(
            header: header(at: at), shareId: share.shareId, distributionId: key.distributionId, epoch: number,
            distribution: distribution.base64EncodedString(), window: share.window
        ))
        let audience: E2EELiveLocationAudience
        do {
            audience = try await courier.deliver(signal, conversationId: share.conversationId, to: share.peerUserId)
        } catch {
            retire(key)
            throw error
        }
        return Epoch(key: key, usage: E2EELiveLocationEpochUsage(epoch: number, distributedAt: at, sealedPoints: 0), audience: audience)
    }

    /// Efface une clé qui ne scellera plus rien. Un échec du coffre n'arrête pas le partage : la clé s'effacera à la
    /// distribution suivante, qui ne garde que l'époque scellée (#25001), ou avec son partage (arrêt, échéance).
    private func retire(_ key: E2EELiveLocationEpochKey) {
        do {
            try senderKeys.forget(distributionId: key.distributionId, of: author)
        } catch {
            let failure = String(reflecting: type(of: error))
            liveLocationLog.error("live-location: unused epoch key not erased (\(failure, privacy: .public))")
        }
    }

    /// Un arrêt survenu pendant une remise ou un relais : la clé qu'une remise a pu créer s'efface aussi.
    private func ended() throws -> E2EELiveLocationSendOutcome {
        current = nil
        next = nil
        try senderKeys.stop(shareId: share.shareId, of: author, window: share.window)
        return .skipped(.ended)
    }

    private func header(at sentAt: Int64) -> E2EELiveLocationHeader {
        E2EELiveLocationHeader(conversationId: share.conversationId, sentAt: sentAt, authorUserId: local.userId, authorDeviceId: local.deviceId)
    }

    /// Le clair d'un point de ce partage, daté maintenant : l'en-tête, le partage, la fenêtre et la `seq` sont ceux du SDK.
    private func clear(_ fix: E2EELiveLocationFix, sequence: Int64) -> Data? {
        E2EELiveLocationEmitter.prepared(E2EELiveLocationPoint(
            header: header(at: milliseconds()), shareId: share.shareId, seq: sequence, window: share.window,
            latitude: fix.latitude, longitude: fix.longitude, accuracy: fix.accuracy, altitude: fix.altitude,
            speed: fix.speed, heading: fix.heading, device: fix.device
        ))
    }
}
