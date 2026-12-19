import Foundation
import LibSignalClient
import MeeshySDK
import os

/// Un message ouvert sur cet appareil.
public struct E2EEOpenedMessage: Equatable, Sendable {
    public let messageId: String
    public let conversationId: String
    public let senderUserId: String
    public let senderDeviceId: UInt32
    public let content: E2EEContent

    public init(messageId: String, conversationId: String, senderUserId: String, senderDeviceId: UInt32, content: E2EEContent) {
        self.messageId = messageId
        self.conversationId = conversationId
        self.senderUserId = senderUserId
        self.senderDeviceId = senderDeviceId
        self.content = content
    }
}

public enum E2EEOpenError: Error, Equatable {
    /// L'enveloppe se dit envoyée par un de mes appareils que je n'ai pas (ou
    /// plus, ou pas sous cette clé) approuvé : elle attend, elle ne se juge pas.
    case unapprovedOwnDevice
}

/// Ce que devient une enveloppe reçue.
public enum E2EEOpenOutcome: Equatable, Sendable {
    case opened(E2EEOpenedMessage)
    /// Chiffrée pour une autre génération de ma place (#12592) : écartée, jamais ouverte.
    case notForThisDevice(envelopeId: String)
    /// La base ou le verrou ont refusé (suspension, base occupée) : rien n'a
    /// été décidé, l'enveloppe reste sur le serveur et se rouvrira au rattrapage.
    case deferred(envelopeId: String)
    /// libsignal l'a refusée (rejeu, session inconnue), ou son clair n'est pas
    /// à sa place : la ligne locale le dit, rien ne repart en clair, aucun
    /// renvoi n'est demandé.
    case undecryptable(messageId: String, conversationId: String)
    /// Ouverte et authentifiée, mais écrite dans une version (ou une forme) que
    /// cet appareil ne lit pas encore (IOS-04, #18947) : ses octets clairs sont
    /// gardés, scellés, et se relisent après la mise à jour.
    case awaitingUpgrade(messageId: String, conversationId: String)
    /// Un SIGNAL authentifié (#13142), rangé dans la boîte des signaux : l'app
    /// l'applique selon `E2EESignalAuthority`, puis le règle. Réglé, il revient
    /// tel quel (une copie croisée de la même enveloppe) et ne se rejoue pas.
    case signal(E2EEReceivedSignal)

    public var messageId: String? {
        switch self {
        case .opened(let message): message.messageId
        case .undecryptable(let messageId, _), .awaitingUpgrade(let messageId, _): messageId
        case .notForThisDevice, .deferred, .signal: nil
        }
    }

    public var conversationId: String? {
        switch self {
        case .opened(let message): message.conversationId
        case .undecryptable(_, let conversationId), .awaitingUpgrade(_, let conversationId): conversationId
        case .signal(let received): received.conversationId
        case .notForThisDevice, .deferred: nil
        }
    }
}

/// L'ouverture des enveloppes de CET appareil (spec § 4.1 et § 4.3), par la
/// socket ou par le rattrapage `GET /e2ee/envelopes`. Le clair est rangé dans
/// la base scellée DANS la transaction du déchiffrement, puis l'enveloppe est
/// acquittée — effacée du serveur. Une enveloppe déjà ouverte (la socket et le
/// rattrapage se croisent) n'est pas redéchiffrée : un second déchiffrement
/// échouerait (clé de message consommée) et effacerait le clair.
public protocol E2EEEnvelopeOpening: Sendable {
    func open(_ envelope: E2EEServedEnvelope) -> E2EEOpenOutcome
    /// Ouvre puis acquitte une enveloppe reçue en temps réel.
    func receive(_ envelope: E2EEServedEnvelope) async -> E2EEOpenOutcome
    /// Relit toutes les enveloppes en attente, les ouvre et les acquitte.
    func catchUp() async throws -> [E2EEOpenOutcome]
}

public final class E2EEEnvelopeOpener: E2EEEnvelopeOpening {
    public static let pageSize = 100
    /// Le plus de pages qu'un rattrapage relit (IOSX-05, #18948) : 5 000
    /// enveloppes, bien au-delà de 30 jours d'absence ordinaire ; le reste
    /// attend le rattrapage suivant.
    public static let maxCatchUpPages = 50

    private let local: E2EELocalDevice
    private let cipher: any E2EESessionCipherProviding
    private let plaintexts: any E2EEPlaintextStoring
    private let directory: any E2EEDirectoryClientProviding
    private let approvals: any E2EEOwnDeviceApprovalProviding
    private let signals: (any E2EESignalInboxProviding)?
    private let liveLocation: (any E2EELiveLocationPairwiseReceiving)?
    private let now: @Sendable () -> Date
    private let logger = MeeshyLog.logger(.e2ee, subsystem: .sdk)

    /// `signals` : la boîte des signaux, que l'ouvreur relit avant de
    /// déchiffrer une enveloppe déjà ouverte (#13142). Sans elle, un signal
    /// s'ouvre et se range quand même ; seule sa copie croisée se juge illisible.
    /// `liveLocation` : le récepteur des clés et des arrêts de position en direct
    /// (#24660), qui les intercepte AVANT la boîte des signaux. Sans lui, ils se
    /// rangent comme des signaux d'un genre inconnu, sans leur distribution.
    /// `now` : l'heure LOCALE qui date la réception d'un signal.
    public init(
        local: E2EELocalDevice,
        cipher: any E2EESessionCipherProviding,
        plaintexts: any E2EEPlaintextStoring,
        directory: any E2EEDirectoryClientProviding,
        approvals: any E2EEOwnDeviceApprovalProviding,
        signals: (any E2EESignalInboxProviding)? = nil,
        liveLocation: (any E2EELiveLocationPairwiseReceiving)? = nil,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.local = local
        self.cipher = cipher
        self.plaintexts = plaintexts
        self.directory = directory
        self.approvals = approvals
        self.signals = signals
        self.liveLocation = liveLocation
        self.now = now
    }

    /// Ce que l'appareil sait déjà de cette enveloppe : un message rangé, ou un signal reçu.
    private func known(_ envelope: E2EEServedEnvelope) -> E2EEOpenOutcome? {
        if let entry = try? plaintexts.entry(for: envelope.messageId) { return outcome(of: entry, envelope) }
        if let received = try? signals?.entry(for: envelope.messageId) { return .signal(received) }
        return nil
    }

    public func open(_ envelope: E2EEServedEnvelope) -> E2EEOpenOutcome {
        switch attempt(envelope) {
        case .decided(let outcome): outcome
        case .suspended: .deferred(envelopeId: envelope.id)
        }
    }

    /// Une ouverture tranchée, ou suspendue faute de bail d'exécution (#12668) :
    /// le processus va être suspendu, et le lot s'arrête là.
    private enum Attempt {
        case decided(E2EEOpenOutcome)
        case suspended
    }

    private func attempt(_ envelope: E2EEServedEnvelope) -> Attempt {
        do {
            return .decided(try decide(envelope))
        } catch {
            return .suspended
        }
    }

    private func decide(_ envelope: E2EEServedEnvelope) throws(E2EEExecutionLeaseError) -> E2EEOpenOutcome {
        guard envelope.isAddressed(to: local.registrationId) else { return .notForThisDevice(envelopeId: envelope.id) }
        if let known = known(envelope) { return known }
        let sender = E2EEDeviceAddress(userId: envelope.senderUserId, deviceId: envelope.senderDeviceId)
        // Un de mes appareils que je n'ai pas (encore) approuvé : l'enveloppe
        // reste au serveur, NON déchiffrée (le ratchet n'avance pas), et
        // s'ouvrira au rattrapage qui suit l'approbation (spec § 3.5). Sans
        // cela, ce que mon iPhone écrit entre les deux sens de l'appairage se
        // perdait sur le Mac. Le serveur la balaie au bout de 30 jours.
        let fromMyAccount = E2EEAccountId.same(sender.userId, local.userId)
        if fromMyAccount, (try? approvals.approvedIdentity(of: sender.deviceId)) == .some(nil) {
            return .deferred(envelopeId: envelope.id)
        }
        let receivedAt = now()
        let liveLocation = liveLocation
        do {
            guard let body = Data(base64Encoded: envelope.body) else { throw E2EESessionCipherError.unknownMessageType(envelope.type) }
            let opened = try cipher.decrypt(E2EECiphertext(type: envelope.type, body: body), from: sender) { plaintext, transaction -> Opened in
                // L'épingle se relit DANS la transaction : une révocation ou une
                // réapprobation concurrente ne s'intercale pas. Une clé qui n'est
                // pas l'épinglée annule la transaction (le ratchet n'avance pas) et
                // l'enveloppe attend : c'est le cas d'une place reprise par une
                // réinstallation que je n'ai pas encore réapprouvée.
                if fromMyAccount {
                    let pinned = try E2EEOwnDeviceApprovals.pinned(sender.deviceId, in: transaction)
                    guard let pinned, try transaction.load(.remoteIdentity, "\(sender.userId).\(sender.deviceId)") == pinned else {
                        throw E2EEOpenError.unapprovedOwnDevice
                    }
                }
                return try Self.read(plaintext, in: envelope, receivedAt: receivedAt, liveLocation: liveLocation, transaction: transaction)
            }
            switch opened {
            case .message(let content): return outcome(of: .readable(content, senderUserId: envelope.senderUserId), envelope)
            case .signal(let received): return .signal(received)
            case .kept(let kept): return outcome(of: .awaitsUpgrade(kept), envelope)
            }
        } catch {
            // La socket et le rattrapage peuvent ouvrir la même enveloppe en même
            // temps : le verrou les sérialise, et le second échoue (clé de message
            // consommée) APRÈS que le premier a rangé le clair. Il le relit.
            if let known = known(envelope) { return known }
            if error as? E2EEOpenError == .unapprovedOwnDevice { return .deferred(envelopeId: envelope.id) }
            if let suspension = error as? E2EEExecutionLeaseError { throw suspension }
            guard Self.isVerdict(error) else {
                logger.warning("e2ee envelope deferred id=\(envelope.id, privacy: .public): storage refused")
                return .deferred(envelopeId: envelope.id)
            }
            logger.warning("e2ee envelope undecryptable id=\(envelope.id, privacy: .public) type=\(envelope.type, privacy: .public)")
            try? plaintexts.save(.undecryptable, for: envelope.messageId)
            return outcome(of: .undecryptable, envelope)
        }
    }

    private enum Opened {
        case message(E2EEContent)
        case signal(E2EEReceivedSignal)
        /// Authentifié, illisible par CETTE version : gardé pour la suivante.
        case kept(E2EEKeptPlaintext)
    }

    /// Ce que devient le clair, DANS la transaction de son déchiffrement. Un
    /// message que cette version ne lit pas (version future, forme inconnue) et
    /// un signal d'une version future sont GARDÉS, et la transaction se valide :
    /// le ratchet avance, le message suivant s'ouvre, et ce clair-ci se relit
    /// après la mise à jour (IOS-04, #18947 ; contrat #18940). Un clair mal
    /// placé reste un verdict : garder ce qu'un serveur a déplacé n'a pas de sens.
    private static func read(
        _ plaintext: Data, in envelope: E2EEServedEnvelope, receivedAt: Date,
        liveLocation: (any E2EELiveLocationPairwiseReceiving)?, transaction: any E2EERecordTransaction
    ) throws -> Opened {
        if E2EEPayloadKind.of(plaintext) == .signal {
            if let liveLocation,
               let intercepted = try interceptedLiveLocation(plaintext, in: envelope, receivedAt: receivedAt, by: liveLocation, transaction: transaction) {
                return .signal(intercepted)
            }
            do {
                return .signal(try receivedSignal(plaintext, in: envelope, receivedAt: receivedAt, transaction: transaction))
            } catch E2EESignalError.unsupportedVersion(let version) {
                return .kept(try keep(plaintext, version: version, isSignal: true, of: envelope, in: transaction))
            }
        }
        let content: E2EEContent
        do {
            content = try E2EEContent.decoded(from: plaintext)
        } catch {
            let version = (error as? E2EEContentError)?.futureVersion
            return .kept(try keep(plaintext, version: version, isSignal: false, of: envelope, in: transaction))
        }
        guard content.belongs(to: envelope.conversationId) else { throw E2EEContentError.misattributed }
        guard content.isAuthored(by: envelope.senderUserId, deviceId: envelope.senderDeviceId) else {
            throw E2EEContentError.misattributedAuthor
        }
        try E2EEPlaintextRecords.save(.readable(content, senderUserId: envelope.senderUserId), for: envelope.messageId, in: transaction)
        return .message(content)
    }

    private static func keep(
        _ plaintext: Data, version: Int?, isSignal: Bool, of envelope: E2EEServedEnvelope, in transaction: any E2EERecordTransaction
    ) throws -> E2EEKeptPlaintext {
        let kept = E2EEKeptPlaintext(
            bytes: E2EEPadding.unpadded(plaintext), version: version, isSignal: isSignal,
            conversationId: envelope.conversationId, senderUserId: envelope.senderUserId, senderDeviceId: envelope.senderDeviceId
        )
        try E2EEPlaintextRecords.save(.awaitsUpgrade(kept), for: envelope.messageId, in: transaction)
        return kept
    }

    /// Un signal ne se range que s'il est à SA place : la conversation de
    /// l'enveloppe, et l'appareil que libsignal vient d'authentifier comme auteur.
    /// Il se range avec l'heure LOCALE de sa réception : celle qu'il porte est
    /// écrite par son expéditeur.
    private static func receivedSignal(
        _ plaintext: Data, in envelope: E2EEServedEnvelope, receivedAt: Date, transaction: any E2EERecordTransaction
    ) throws -> E2EEReceivedSignal {
        let signal = try E2EESignal.decoded(from: plaintext)
        guard signal.belongs(to: envelope.conversationId) else { throw E2EEContentError.misattributed }
        guard signal.isAuthored(by: envelope.senderUserId, deviceId: envelope.senderDeviceId) else {
            throw E2EEContentError.misattributedAuthor
        }
        let received = E2EEReceivedSignal(
            signalId: envelope.messageId, conversationId: envelope.conversationId,
            senderUserId: envelope.senderUserId, senderDeviceId: envelope.senderDeviceId, signal: signal
        ).received(at: receivedAt)
        try E2EESignalRecords.save(received, in: transaction)
        return received
    }

    /// Un signal de position en direct à SA place, intercepté avant la boîte
    /// des signaux (#24660) : le récepteur l'applique dans cette transaction, et
    /// la boîte n'en garde qu'une marque DÉJÀ RÉGLÉE — le genre seul, jamais la
    /// distribution —, qui dédoublonne la copie croisée de la même enveloppe.
    private static func interceptedLiveLocation(
        _ plaintext: Data, in envelope: E2EEServedEnvelope, receivedAt: Date,
        by receiver: any E2EELiveLocationPairwiseReceiving, transaction: any E2EERecordTransaction
    ) throws -> E2EEReceivedSignal? {
        let origin = E2EELiveLocationOrigin(
            conversationId: envelope.conversationId, senderUserId: envelope.senderUserId, senderDeviceId: envelope.senderDeviceId
        )
        guard try receiver.receive(plaintext, from: origin, in: transaction) != nil else { return nil }
        let signal = try E2EESignal.decoded(from: plaintext)
        let marker = E2EEReceivedSignal(
            signalId: envelope.messageId, conversationId: envelope.conversationId,
            senderUserId: envelope.senderUserId, senderDeviceId: envelope.senderDeviceId, signal: signal
        ).received(at: receivedAt).settled(at: receivedAt)
        try E2EESignalRecords.save(marker, in: transaction)
        return marker
    }

    /// Une erreur qui JUGE l'enveloppe (libsignal la refuse, son contenu est
    /// illisible ou mal placé) — par opposition à la base ou au verrou qui
    /// refusent « pas maintenant ». Seul un verdict efface l'enveloppe : un
    /// refus de stockage acquitté perdrait le message à jamais.
    static func isVerdict(_ error: any Error) -> Bool {
        switch error {
        case is SignalError, is E2EEContentError, is E2EESignalError, is E2EEOpenError, is E2EESessionCipherError, is DecodingError: true
        default: false
        }
    }

    public func receive(_ envelope: E2EEServedEnvelope) async -> E2EEOpenOutcome {
        let outcome = open(envelope)
        await acknowledge([(envelope, outcome)])
        return outcome
    }

    /// Le rattrapage se termine TOUJOURS (IOSX-05, #18948) : il s'arrête sur
    /// un curseur déjà servi (une passerelle fautive qui rend la même page
    /// sans fin), au-delà de `maxCatchUpPages`, et à l'annulation de sa tâche
    /// — la fermeture de la session ne l'attend jamais.
    public func catchUp() async throws -> [E2EEOpenOutcome] {
        var cursor: String?
        var served: Set<String> = []
        var outcomes: [E2EEOpenOutcome] = []
        for _ in 0..<Self.maxCatchUpPages {
            try Task.checkCancellation()
            let page = try await directory.envelopes(after: cursor, limit: Self.pageSize)
            let (opened, suspended) = openUntilSuspended(page.envelopes)
            await acknowledge(opened)
            outcomes += opened.map(\.1)
            guard !suspended else {
                logger.info("e2ee catch-up suspended: no execution lease; the rest waits for the next one")
                return outcomes
            }
            guard !page.envelopes.isEmpty, let next = page.nextCursor, served.insert(next).inserted else { return outcomes }
            cursor = next
        }
        logger.warning("e2ee catch-up stopped at its page budget pages=\(Self.maxCatchUpPages, privacy: .public); the rest waits for the next one")
        return outcomes
    }

    /// Les enveloppes d'une page, dans l'ordre, jusqu'à la première dont la
    /// prise du verrou est refusée faute de bail : elle et les suivantes ne
    /// démarrent pas, restent sur le serveur, et se disent reportées.
    private func openUntilSuspended(_ envelopes: [E2EEServedEnvelope]) -> ([(E2EEServedEnvelope, E2EEOpenOutcome)], suspended: Bool) {
        var opened: [(E2EEServedEnvelope, E2EEOpenOutcome)] = []
        for (index, envelope) in envelopes.enumerated() {
            guard case .decided(let outcome) = attempt(envelope) else {
                return (opened + envelopes[index...].map { ($0, .deferred(envelopeId: $0.id)) }, true)
            }
            opened.append((envelope, outcome))
        }
        return (opened, false)
    }

    /// Une enveloppe ouverte, gardée pour une version future, ou définitivement
    /// illisible, s'efface du serveur ; celle d'une autre génération reste,
    /// pour le balayage de 30 jours.
    private func acknowledge(_ opened: [(E2EEServedEnvelope, E2EEOpenOutcome)]) async {
        let ids = opened.compactMap { envelope, outcome -> String? in
            switch outcome {
            case .notForThisDevice, .deferred: nil
            case .opened, .undecryptable, .awaitingUpgrade, .signal: envelope.id
            }
        }
        guard !ids.isEmpty else { return }
        do {
            _ = try await directory.acknowledge(envelopeIds: ids)
        } catch {
            logger.warning("e2ee envelope ack failed count=\(ids.count, privacy: .public); retried at the next catch-up")
        }
    }

    private func outcome(of entry: E2EEPlaintextEntry, _ envelope: E2EEServedEnvelope) -> E2EEOpenOutcome {
        switch entry {
        case .readable(let content, let senderUserId):
            return .opened(E2EEOpenedMessage(
                messageId: envelope.messageId, conversationId: envelope.conversationId,
                senderUserId: senderUserId, senderDeviceId: envelope.senderDeviceId, content: content
            ))
        case .awaitsUpgrade:
            return .awaitingUpgrade(messageId: envelope.messageId, conversationId: envelope.conversationId)
        case .undecryptable:
            return .undecryptable(messageId: envelope.messageId, conversationId: envelope.conversationId)
        }
    }
}
