import Foundation
import MeeshyE2EE
import MeeshySDK
import os

/// Ce que l'application d'un signal écrit dans la base des messages.
nonisolated protocol EndToEndSignalPersisting: Sendable {
    func markDeleted(localId: String, deletedAt: Date, sparingOpenedViewOnce: Bool, expired: Bool, origin: PlaintextErasureOrigin) async throws
    func markViewOnceOpened(localId: String, at date: Date, origin: PlaintextErasureOrigin) async throws
    func appendReaction(
        localId: String, reactionId: String, messageId: String, participantId: String?,
        emoji: String, maxCount: Int?, ownerUserId: String?
    ) async throws
    func removeReaction(
        localId: String, emoji: String, participantId: String?, ownerUserId: String?,
        aggregateCount: Int?, aggregateParticipantIds: [String]?
    ) async throws
    func updatePinned(localId: String, pinnedAt: Date?, pinnedBy: String?) async throws
    /// La conversation de la ligne locale de ces messages (`E2EESignalAuthority`).
    func conversationIds(of messageIds: [String]) async throws -> [String: String]
}

extension MessagePersistenceActor: EndToEndSignalPersisting {
    func conversationIds(of messageIds: [String]) async throws -> [String: String] {
        try await reader.read { db in try MessageRecord.conversationIds(of: messageIds, in: db) }
    }
}

/// Une frappe reçue d'un pair, à afficher (ou à retirer) dans le fil et la liste.
nonisolated struct EndToEndTypingSignal: Equatable, Sendable {
    let conversationId: String
    let userId: String
    let active: Bool
}

/// **Appliquer un signal chiffré reçu** (#13142, #13060). Chaque signal de la
/// boîte est jugé par `E2EESignalAuthority` contre l'auteur AUTHENTIFIÉ du
/// message visé, lu au coffre — jamais contre ce que la passerelle annonce —,
/// puis appliqué à la base des messages et RÉGLÉ. Une suppression pour tous de
/// l'auteur et une vue unique ouverte sur un de MES appareils sont des
/// effacements AUTHENTIFIÉS : elles vident le coffre (la file de #13001). Un
/// signal qui devance son message attend, au plus `awaitLimit`, compté depuis
/// sa réception LOCALE (#24493) : `sentAt` est écrit par l'expéditeur.
///
/// **Une suppression pour tous d'un contact ne vide le coffre que si elle vient
/// de l'APPAREIL qui a écrit ce clair, ou d'un appareil VÉRIFIÉ par numéro de
/// sécurité, et qu'aucun changement chez lui n'attend d'être lu** (#13196,
/// #24342, #24493). libsignal authentifie la clé de l'appareil, et le TOFU avec
/// alerte accepte une clé remplacée ou un appareil ajouté ; un appareil appris
/// à l'ENVOI avant la première remise acceptée entre même sans alerte. Un
/// serveur qui se fait passer pour le contact signerait donc une suppression
/// « de l'auteur » depuis un appareil à lui. Sinon la ligne se MASQUE et le
/// clair reste au coffre, comme pour une annonce de la passerelle (#13060) ; un
/// coffre qui ne répond pas ne vaut rien d'acquis. Le signal RETENU reste dans
/// la boîte et se rejuge à chaque passage (alerte lue, appareil vérifié) ;
/// au-delà de `awaitLimit`, il s'oublie.
///
/// Ce lot applique la suppression pour tous, la vue unique, la réaction,
/// l'épinglage et la frappe. La modification, les accusés et la progression de
/// lecture sont reconnus et réglés sans effet : leur application suit (#13142).
actor EndToEndSignalApplier {
    static let shared = EndToEndSignalApplier(
        signaling: EndToEndMessagingRuntime.shared,
        plaintexts: EndToEndMessagingRuntime.shared,
        persistence: { DependencyContainer.shared.messagePersistence },
        typing: { MessageSocketManager.shared.deliverEndToEndTyping($0) },
        peerSecurity: EndToEndMessagingRuntime.shared
    )

    /// La rétention des enveloppes de la passerelle : au-delà, le message visé ne viendra plus.
    static let awaitLimit: TimeInterval = 30 * 86_400
    /// Une frappe plus vieille ne dit plus rien de ce qui se passe maintenant.
    static let typingFreshness: TimeInterval = 30

    private let signaling: any EndToEndSignalingProviding
    private let plaintexts: any EndToEndMessagingProviding
    private let persistence: @MainActor @Sendable () async -> any EndToEndSignalPersisting
    private let typing: @MainActor @Sendable (EndToEndTypingSignal) -> Void
    private let peerSecurity: any EndToEndPeerSecurityProviding
    private let now: @Sendable () -> Date
    /// Les suppressions retenues déjà MASQUÉES par ce processus : la ligne ne
    /// se remasque pas à chaque passage tant que le signal attend.
    private var masked: Set<String> = []

    init(
        signaling: any EndToEndSignalingProviding,
        plaintexts: any EndToEndMessagingProviding,
        persistence: @escaping @MainActor @Sendable () async -> any EndToEndSignalPersisting,
        typing: @escaping @MainActor @Sendable (EndToEndTypingSignal) -> Void,
        peerSecurity: any EndToEndPeerSecurityProviding,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.signaling = signaling
        self.plaintexts = plaintexts
        self.persistence = persistence
        self.typing = typing
        self.peerSecurity = peerSecurity
        self.now = now
    }

    /// Juge, applique et règle chaque signal en attente de `account`.
    func drain(as account: String) async {
        let pending = await signaling.pendingSignals(as: account)
        guard !pending.isEmpty else { return }
        let targetIds = Array(Set(pending.flatMap(Self.targets(of:))))
        let entries = await plaintexts.plaintexts(for: targetIds, as: account)
        let store = await persistence()
        // Une base illisible ne situe aucun message : chaque signal visé attend ou se rejette, rien ne s'applique ailleurs.
        let rows = (try? await store.conversationIds(of: targetIds)) ?? [:]
        let standings = await standings(of: pending, as: account)
        var settled: [String] = []
        for received in pending {
            let target = received.signal.action.target.flatMap { entries[$0] }
            switch E2EESignalAuthority.verdict(for: received, localUserId: account, target: target, conversationOf: { rows[$0] }) {
            case .apply:
                let erasure = EndToEndSignalErasure.origin(
                    of: received, target: target, sender: standings[received.senderUserId], localUserId: account
                )
                guard erasure == .announced else {
                    if await apply(received, to: store, erasure: erasure) { settled.append(received.signalId) }
                    continue
                }
                if await retain(received, in: store) { settled.append(received.signalId) }
            case .reject(let reason):
                Logger.e2ee.warning("e2ee signal refused id=\(received.signalId, privacy: .public) reason=\(reason.rawValue, privacy: .public)")
                settled.append(received.signalId)
            case .awaitTarget:
                if wait(of: received) > Self.awaitLimit { settled.append(received.signalId) }
            }
        }
        await signaling.settleSignals(settled, as: account)
    }

    /// Ce que le coffre sait des expéditeurs d'une suppression pour tous. Mes
    /// propres appareils n'y sont jamais : ils passent par l'épingle, pas par l'alerte.
    private func standings(of pending: [E2EEReceivedSignal], as account: String) async -> [String: EndToEndPeerStanding] {
        let senders = Set(pending.filter { EndToEndSignalErasure.isGuarded($0, localUserId: account) }.map(\.senderUserId))
        var standings: [String: EndToEndPeerStanding] = [:]
        for sender in senders {
            standings[sender] = await peerSecurity.securityStanding(of: sender, as: account)
        }
        return standings
    }

    /// Une suppression RETENUE : la ligne se masque une fois, le clair reste au
    /// coffre et le signal attend dans la boîte que son expéditeur soit réglé.
    /// `true` quand il a trop attendu : il s'oublie, la ligne reste masquée.
    private func retain(_ received: E2EEReceivedSignal, in store: any EndToEndSignalPersisting) async -> Bool {
        if !masked.contains(received.signalId), await apply(received, to: store, erasure: .announced) {
            masked.insert(received.signalId)
        }
        return wait(of: received) > Self.awaitLimit
    }

    /// Les messages qu'un signal nomme : sa cible, ou les messages d'un accusé.
    private static func targets(of received: E2EEReceivedSignal) -> [String] {
        if case .receipt(_, let targets) = received.signal.action { return targets }
        return received.signal.action.target.map { [$0] } ?? []
    }

    /// Depuis quand CET appareil garde le signal, à son horloge. Un signal que
    /// la boîte n'a pas encore daté n'a pas attendu.
    private func wait(of received: E2EEReceivedSignal) -> TimeInterval {
        guard let receivedAt = received.receivedAt else { return 0 }
        return now().timeIntervalSince(Self.date(receivedAt))
    }

    /// L'âge que l'expéditeur DÉCLARE : il ne sert qu'à taire une frappe ancienne.
    private func declaredAge(of received: E2EEReceivedSignal) -> TimeInterval {
        now().timeIntervalSince(Self.date(received.signal.sentAt))
    }

    private static func date(_ milliseconds: Int64) -> Date {
        Date(timeIntervalSince1970: TimeInterval(milliseconds) / 1000)
    }

    /// `false` quand la base a refusé « pas maintenant » : le signal reste en attente.
    private func apply(
        _ received: E2EEReceivedSignal, to store: any EndToEndSignalPersisting, erasure: PlaintextErasureOrigin
    ) async -> Bool {
        let sentAt = Self.date(received.signal.sentAt)
        do {
            switch received.signal.action {
            case .deleteForEveryone(let target):
                try await store.markDeleted(localId: target, deletedAt: sentAt, sparingOpenedViewOnce: false, expired: false, origin: erasure)
            case .viewOnceOpened(let target):
                try await store.markViewOnceOpened(localId: target, at: sentAt, origin: .authenticated)
            case .reaction(let target, let emoji, let removed):
                if removed {
                    try await store.removeReaction(
                        localId: target, emoji: emoji, participantId: nil, ownerUserId: received.senderUserId,
                        aggregateCount: nil, aggregateParticipantIds: nil
                    )
                } else {
                    try await store.appendReaction(
                        localId: target, reactionId: received.signalId, messageId: target, participantId: nil,
                        emoji: emoji, maxCount: nil, ownerUserId: received.senderUserId
                    )
                }
            case .pin(let target, let pinned):
                try await store.updatePinned(localId: target, pinnedAt: pinned ? sentAt : nil, pinnedBy: pinned ? received.senderUserId : nil)
            case .typing(let active):
                guard declaredAge(of: received) <= Self.typingFreshness else { return true }
                await typing(EndToEndTypingSignal(conversationId: received.conversationId, userId: received.senderUserId, active: active))
            case .edit, .receipt, .readProgress, .unknown:
                return true
            }
            return true
        } catch {
            Logger.e2ee.warning("e2ee signal not applied id=\(received.signalId, privacy: .public): \(String(describing: type(of: error)), privacy: .public)")
            return false
        }
    }
}

/// Ce qu'une suppression pour tous fait du CLAIR (#13196, #24342, #24493) :
/// authentifiée, elle vide le coffre. Celle d'un contact ne l'est que si rien
/// chez lui n'attend d'être lu ET qu'elle vient de l'appareil qui a écrit ce
/// clair ou d'un appareil vérifié ; sinon elle masque la ligne et laisse le
/// clair où il est. Un clair sans appareil auteur (client plus ancien) ne
/// s'efface que sur la foi d'un appareil vérifié.
nonisolated enum EndToEndSignalErasure {
    static func origin(
        of received: E2EEReceivedSignal, target: E2EEPlaintextEntry?, sender: EndToEndPeerStanding?, localUserId: String
    ) -> PlaintextErasureOrigin {
        guard isGuarded(received, localUserId: localUserId) else { return .authenticated }
        guard let sender, sender.isSettled else { return .announced }
        if sender.verifiedDevices.contains(received.senderDeviceId) { return .authenticated }
        return authorDevice(of: target) == received.senderDeviceId ? .authenticated : .announced
    }

    /// L'appareil que libsignal a authentifié à l'ouverture de ce clair.
    static func authorDevice(of target: E2EEPlaintextEntry?) -> UInt32? {
        switch target {
        case .readable(let content, _): content.authorDeviceId
        case .awaitsUpgrade(let kept): kept.senderDeviceId
        case .undecryptable, nil: nil
        }
    }

    /// Seule la suppression pour tous d'un CONTACT est gardée : la vue unique ne
    /// se consomme que depuis mes appareils, dont la clé est épinglée.
    static func isGuarded(_ received: E2EEReceivedSignal, localUserId: String) -> Bool {
        guard case .deleteForEveryone = received.signal.action else { return false }
        return received.senderUserId.lowercased() != localUserId.lowercased()
    }
}

extension MessageSocketManager {
    /// Une frappe chiffrée reçue passe par les MÊMES sujets que `typing:start`
    /// et `typing:stop` : le fil et la liste l'affichent sans savoir d'où elle vient.
    func deliverEndToEndTyping(_ signal: EndToEndTypingSignal) {
        let event = TypingEvent(userId: signal.userId, username: "", conversationId: signal.conversationId)
        if signal.active { typingStarted.send(event) } else { typingStopped.send(event) }
    }
}
