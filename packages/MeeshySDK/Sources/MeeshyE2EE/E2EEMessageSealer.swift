import Foundation
import LibSignalClient
import MeeshySDK
import os

/// Ce qu'un envoi libsignal porte sur le fil (spec § 4.3) : une enveloppe par
/// appareil destinataire, l'appareil émetteur, et ceux de MES appareils que je
/// n'ai pas approuvés (§ 3.5) — que la passerelle exclut de la comparaison
/// Sesame sans jamais leur remettre de copie.
public struct E2EESealedMessage: Equatable, Sendable {
    public let senderDeviceId: UInt32
    public let envelopes: [E2EEOutgoingEnvelope]
    public let unapprovedOwnDevices: [UInt32]

    public init(senderDeviceId: UInt32, envelopes: [E2EEOutgoingEnvelope], unapprovedOwnDevices: [UInt32]) {
        self.senderDeviceId = senderDeviceId
        self.envelopes = envelopes
        self.unapprovedOwnDevices = unapprovedOwnDevices
    }
}

public enum E2EESealError: Error, Equatable {
    /// Le correspondant n'a JAMAIS chiffré pour ce compte : l'annuaire ne liste
    /// aucun appareil, et ni ce coffre ni le registre durable n'en ont connu un.
    /// Rien ne part d'ici ; l'app peut ouvrir le tête-à-tête lisible.
    case recipientHasNoDevice(userId: String)
    /// Le correspondant a, ou a eu, un appareil chiffré, et aucune session ne
    /// s'ouvre (#20181) : un serveur qui cache ses appareils (`listed` faux) ou
    /// ne sert pas leurs bundles (`listed` vrai) n'obtient jamais le clair.
    case recipientDevicesUnreachable(userId: String, listed: Bool)
    /// L'annuaire a refusé la liste d'appareils plus de fois que Sesame ne le
    /// justifie : la liste change sous nos pieds, ou le serveur ment.
    case devicesMismatchUnresolved
    /// Le correspondant servi est MOI, dans n'importe quelle casse (IOS-18) :
    /// un tête-à-tête avec moi-même n'existe pas, rien ne part.
    case peerIsSelf
}

/// Le chiffrement d'un message pour CHAQUE appareil de la conversation
/// directe (Sesame, M. Marlinspike et T. Perrin, rév. 2, § 3) : les appareils
/// actifs du correspondant, plus mes autres appareils approuvés. Une session
/// manquante ou périmée s'ouvre depuis le bundle de l'appareil (PQXDH) ; un 409
/// `E2EE_DEVICES_MISMATCH` efface les sessions périmées et rechiffre.
///
/// Modèle de menace : serveur compromis. Il ne reçoit que des chiffrés ; il
/// peut annoncer un appareil de trop sur le compte du CORRESPONDANT (TOFU,
/// jusqu'à la vérification du numéro de sécurité, #12520), jamais sur le mien.
/// Après la première remise, cet appareil de trop ne passe plus en silence :
/// il laisse une trace que le fil dit (#24342).
public protocol E2EEMessageSealing: Sendable {
    func seal(_ content: E2EEContent, to peerUserId: String) async throws -> E2EESealedMessage
    /// Scelle, remet par `deliver`, et résout jusqu'à `maxAttempts` refus Sesame.
    func sealAndDeliver<T: Sendable>(
        _ content: E2EEContent,
        to peerUserId: String,
        deliver: @concurrent @Sendable (E2EESealedMessage) async throws -> T
    ) async throws -> T
}

/// Le scellement d'un SIGNAL (#13142) : mêmes appareils, même remplissage,
/// même résolution Sesame qu'un message ; seul le contenu chiffré diffère.
public protocol E2EESignalSealing: Sendable {
    func seal(_ signal: E2EESignal, to peerUserId: String) async throws -> E2EESealedMessage
    func sealAndDeliver<T: Sendable>(
        _ signal: E2EESignal,
        to peerUserId: String,
        deliver: @concurrent @Sendable (E2EESealedMessage) async throws -> T
    ) async throws -> T
}

public final class E2EEMessageSealer: E2EEMessageSealing, E2EESignalSealing {
    public static let maxAttempts = 3

    private let local: E2EELocalDevice
    private let cipher: any E2EESessionCipherProviding
    private let directory: any E2EEDirectoryClientProviding
    private let approvals: any E2EEOwnDeviceApprovalProviding
    /// UN scellement à la fois pour cet appareil, messages et signaux, frappe
    /// comprise, mes appareils compris (IOS-08, #18946).
    private let queue: E2EESealingQueue
    private let logger = MeeshyLog.logger(.e2ee, subsystem: .sdk)

    public init(
        local: E2EELocalDevice,
        cipher: any E2EESessionCipherProviding,
        directory: any E2EEDirectoryClientProviding,
        approvals: any E2EEOwnDeviceApprovalProviding
    ) {
        self.local = local
        self.cipher = cipher
        self.directory = directory
        self.approvals = approvals
        self.queue = E2EESealingQueue.shared(for: local)
    }

    public func seal(_ content: E2EEContent, to peerUserId: String) async throws -> E2EESealedMessage {
        try await seal(plaintext: content.authored(by: local.userId, deviceId: local.deviceId).encoded(), to: peerUserId)
    }

    /// Le clair, rempli au palier (#13142), chiffré pour chaque appareil de la
    /// directe et de mes appareils approuvés : un message et un signal partent
    /// par le même chemin, à la même taille, et par la même file. Une frappe y
    /// est éphémère : elle ne retient jamais un message (`E2EESealingQueue`).
    func seal(plaintext unpadded: Data, to peerUserId: String, isTyping: Bool = false) async throws -> E2EESealedMessage {
        guard isTyping else { return try await queue.run { try await sealInTurn(plaintext: unpadded, to: peerUserId) } }
        return try await queue.runTyping { try await self.sealInTurn(plaintext: unpadded, to: peerUserId) }
    }

    private func sealInTurn(plaintext unpadded: Data, to peerUserId: String) async throws -> E2EESealedMessage {
        guard !E2EEAccountId.same(peerUserId, local.userId) else { throw E2EESealError.peerIsSelf }
        let (peerTargets, listed) = try await targets(of: peerUserId)
        // Un appareil LISTÉ suffit à connaître ce contact : caché ensuite, il ne vaut plus aucune redirection (#20181).
        if listed { cipher.rememberKnown(peerUserId) }
        guard !peerTargets.isEmpty else { throw try unreachable(peerUserId, listed: listed) }
        let own = try await ownTargets()
        let recipients = peerTargets + own.approved
        let plaintext = E2EEPadding.padded(unpadded, recipients: recipients.count)
        let envelopes = try recipients.map { target in
            let ciphertext = try cipher.encrypt(plaintext, for: target.address)
            return E2EEOutgoingEnvelope(
                userId: target.address.userId, deviceId: target.address.deviceId,
                registrationId: target.registrationId, type: ciphertext.type, body: ciphertext.body.base64EncodedString()
            )
        }
        return E2EESealedMessage(senderDeviceId: local.deviceId, envelopes: envelopes, unapprovedOwnDevices: own.unapproved)
    }

    private func unreachable(_ peerUserId: String, listed: Bool) throws -> E2EESealError {
        guard try listed || cipher.hasKnown(peerUserId) else { return .recipientHasNoDevice(userId: peerUserId) }
        return .recipientDevicesUnreachable(userId: peerUserId, listed: listed)
    }

    public func sealAndDeliver<T: Sendable>(
        _ content: E2EEContent,
        to peerUserId: String,
        deliver: @concurrent @Sendable (E2EESealedMessage) async throws -> T
    ) async throws -> T {
        let plaintext = try content.authored(by: local.userId, deviceId: local.deviceId).encoded()
        return try await sealAndDeliver(plaintext: plaintext, to: peerUserId, deliver: deliver)
    }

    func sealAndDeliver<T: Sendable>(
        plaintext: Data,
        to peerUserId: String,
        isTyping: Bool = false,
        deliver: @concurrent @Sendable (E2EESealedMessage) async throws -> T
    ) async throws -> T {
        for _ in 1...Self.maxAttempts {
            let sealed = try await seal(plaintext: plaintext, to: peerUserId, isTyping: isTyping)
            do {
                let delivered = try await deliver(sealed)
                // La passerelle a accepté cette liste d'appareils (Sesame) : ce
                // sont ceux qu'on connaît au contact, un numéro jamais vu ensuite
                // se dira (#24342). Un coffre qui refuse ne fait pas échouer l'envoi.
                do {
                    try cipher.rememberDevicesAsKnown(of: peerUserId)
                } catch {
                    logger.warning("e2ee peer devices not remembered: \(String(describing: type(of: error)), privacy: .public)")
                }
                return delivered
            } catch let mismatch as E2EEDevicesMismatch {
                // Dans la file (R-2) : un scellement qui a déjà retenu cet
                // appareil ne voit pas sa session effacée sous lui.
                try await queue.run { try forget(mismatch.stale + mismatch.extra) }
            }
        }
        throw E2EESealError.devicesMismatchUnresolved
    }

    /// Le même chemin qu'un message pour un SIGNAL (#13142), signé de cet appareil.
    public func seal(_ signal: E2EESignal, to peerUserId: String) async throws -> E2EESealedMessage {
        let plaintext = try signal.authored(by: local.userId, deviceId: local.deviceId).encoded()
        return try await seal(plaintext: plaintext, to: peerUserId, isTyping: Self.isTyping(signal))
    }

    public func sealAndDeliver<T: Sendable>(
        _ signal: E2EESignal,
        to peerUserId: String,
        deliver: @concurrent @Sendable (E2EESealedMessage) async throws -> T
    ) async throws -> T {
        let plaintext = try signal.authored(by: local.userId, deviceId: local.deviceId).encoded()
        return try await sealAndDeliver(plaintext: plaintext, to: peerUserId, isTyping: Self.isTyping(signal), deliver: deliver)
    }

    /// Une frappe est éphémère : seule la dernière vaut, un message passe devant (R-1).
    private static func isTyping(_ signal: E2EESignal) -> Bool {
        if case .typing = signal.action { return true }
        return false
    }

    /// Un appareil périmé ou en trop perd sa session : la prochaine passe la
    /// rouvrira depuis un bundle frais si l'annuaire l'annonce encore.
    private func forget(_ refs: [E2EEDeviceRef]) throws {
        try refs.forEach { try cipher.deleteSession(with: E2EEDeviceAddress(userId: $0.userId, deviceId: $0.deviceId)) }
    }

    private struct Target {
        let address: E2EEDeviceAddress
        let registrationId: UInt32
    }

    /// Les appareils actifs d'un utilisateur, chacun avec une session à jour.
    /// Un appareil listé que son bundle n'a pas ouvert — il s'est réenrôlé
    /// entre la liste et les bundles, l'annuaire sert une autre génération
    /// que celle listée — relance la liste UNE fois (R-4) : sans cela, un
    /// premier envoi disait au correspondant de mettre Meeshy à jour.
    /// `listed` : l'une des deux listes montrait au moins un appareil.
    private func targets(of userId: String) async throws -> (targets: [Target], listed: Bool) {
        let first = try await listedWithSessions(of: userId)
        guard first.targets.count < first.listed else { return (first.targets, first.listed > 0) }
        return (try await listedWithSessions(of: userId).targets, true)
    }

    private func listedWithSessions(of userId: String) async throws -> (targets: [Target], listed: Int) {
        let listed = try await directory.devices(userId: userId).devices
            .filter { !(E2EEAccountId.same(userId, local.userId) && $0.deviceId == local.deviceId) }
        let targets = try await withSessions(userId: userId, listed)
        return (targets, listed.count)
    }

    /// Mes autres appareils : approuvés (ils reçoivent leur enveloppe) ou non.
    private func ownTargets() async throws -> (approved: [Target], unapproved: [UInt32]) {
        let others = try await directory.devices(userId: local.userId).devices.filter { $0.deviceId != local.deviceId }
        let pinned = try others.filter { device in
            try approvals.approval(of: device.deviceId)?.covers(registrationId: device.registrationId) == true
        }
        var opened: [Target] = []
        for device in pinned {
            do {
                if let target = try await withSessions(userId: local.userId, [device]).first { opened.append(target) }
            } catch SignalError.untrustedIdentity {
                // Son bundle ne porte pas la clé épinglée : le store le refuse
                // (isTrustedIdentity), il ne reçoit rien et l'envoi continue.
                // Toute autre erreur remonte : une copie ne se perd pas en silence.
                continue
            }
        }
        let approved = try opened.filter { target in
            try cipher.remoteIdentity(of: target.address) == approvals.approvedIdentity(of: target.address.deviceId)
        }
        let approvedIds = Set(approved.map(\.address.deviceId))
        return (approved, others.map(\.deviceId).filter { !approvedIds.contains($0) })
    }

    /// Ouvre (PQXDH) la session de chaque appareil qui n'en a pas, ou dont la
    /// session vise une autre génération que celle de l'annuaire.
    ///
    /// Rien n'est effacé avant l'ouverture (IOS-08) : libsignal ARCHIVE
    /// lui-même l'état courant (`process_prekey_bundle` → `replace_active_session`,
    /// trois archives en 0.106), et ce sont ces archives qui ouvrent les
    /// messages encore en vol. Seul un 409 `stale`/`extra` efface (`forget`).
    /// Un bundle n'ouvre une session que s'il a été DEMANDÉ, pour la génération
    /// LISTÉE (IOSX-06) : un bundle servi pour un autre appareil, ou pour une
    /// autre génération, ne touche à rien — sans quoi une réponse fautive
    /// remplaçait la session saine d'un autre appareil, ou rouvrait une session
    /// (une pré-clé consommée) à chaque envoi.
    private func withSessions(userId: String, _ listed: [E2EEDeviceListing]) async throws -> [Target] {
        let toOpen = try listed.filter { device in
            try cipher.remoteRegistrationId(of: E2EEDeviceAddress(userId: userId, deviceId: device.deviceId)) != device.registrationId
        }
        if !toOpen.isEmpty {
            let requested = Dictionary(toOpen.map { ($0.deviceId, $0.registrationId) }, uniquingKeysWith: { first, _ in first })
            let bundles = try await directory.bundles(userId: userId, deviceIds: toOpen.map(\.deviceId)).devices
            try bundles.filter { requested[$0.deviceId] == $0.registrationId }.forEach { bundle in
                // Revérifiée APRÈS l'attente : une session de cette génération
                // ouverte entre-temps (un message reçu de cet appareil) reste.
                let address = E2EEDeviceAddress(userId: userId, deviceId: bundle.deviceId)
                guard try cipher.remoteRegistrationId(of: address) != bundle.registrationId else { return }
                try cipher.startSession(with: bundle, of: userId)
            }
        }
        return try listed.compactMap { device in
            let address = E2EEDeviceAddress(userId: userId, deviceId: device.deviceId)
            guard let registrationId = try cipher.remoteRegistrationId(of: address) else { return nil }
            return Target(address: address, registrationId: registrationId)
        }
    }
}
