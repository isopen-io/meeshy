import Foundation
import MeeshySDK
import os

/// Cet appareil, enrôlé, avec l'identité sous laquelle il l'a été : les stores
/// et le chiffreur se construisent depuis CETTE identité, jamais une autre.
public struct E2EEEnrolledDevice: Sendable {
    public let device: E2EELocalDevice
    public let identity: E2EELocalIdentity

    public init(device: E2EELocalDevice, identity: E2EELocalIdentity) {
        self.device = device
        self.identity = identity
    }
}

public enum E2EEEnrollmentError: Error, Equatable {
    /// Le compte a déjà `E2EE_MAX_ACTIVE_DEVICES` appareils actifs : il faut en
    /// retirer un pour chiffrer sur celui-ci.
    case deviceLimitReached
}

public enum E2EEDeviceRetirementError: Error, Equatable {
    /// La place a changé d'occupant depuis la liste lue (`E2EE_DEVICE_CHANGED`) :
    /// rien n'a été retiré, la liste se relit avant tout nouveau retrait.
    case deviceChanged
}

/// L'enrôlement de CETTE installation auprès de l'annuaire (spec § 3.1 à 3.3),
/// et son entretien : une installation déjà enrôlée pour ce compte ne se
/// réenrôle pas à chaque lancement (le stock de pré-clés déborderait), elle
/// relit son stock et le complète. Elle se réenrôle quand la passerelle dit que
/// sa session ne la porte plus (nouvelle connexion), régénère son identité
/// quand le compte l'a révoquée, et efface tout quand le compte change.
public protocol E2EEDeviceRegistering: Sendable {
    func ensureEnrolled(userId: String) async throws -> E2EEEnrolledDevice
    /// Les appareils actifs de mon compte (pour en retirer un).
    func ownDevices(userId: String) async throws -> [E2EEDeviceListing]
    /// Retire un de mes appareils, désigné par sa place ET la génération lue :
    /// son identité est révoquée sur le compte. Une place reprise depuis lève
    /// `E2EEDeviceRetirementError.deviceChanged` et n'est pas retirée.
    func retire(deviceId: UInt32, registrationId: UInt32) async throws
    /// Efface identité, sessions, pré-clés et clairs de cet appareil ; les
    /// contacts connus chiffrés restent au registre durable (#20181).
    func reset() throws
}

public final class E2EEDeviceRegistrar: E2EEDeviceRegistering {
    private let identities: any E2EEIdentityVaultProviding
    private let vault: any E2EERecordVaultProviding
    private let lock: any E2EEProcessLockProviding
    private let directory: any E2EEDirectoryClientProviding
    private let knownPeers: any E2EEKnownPeersProviding
    private let platform: E2EEPlatform
    private let label: String?
    /// Ce que cet appareil ANNONCE savoir faire (`E2EELiveLocationContract.capability`, #24660), sans doublon.
    private let capabilities: [String]
    private let now: @Sendable () -> Date
    private let logger = MeeshyLog.logger(.e2ee, subsystem: .sdk)

    public init(
        identities: any E2EEIdentityVaultProviding,
        vault: any E2EERecordVaultProviding,
        lock: any E2EEProcessLockProviding,
        directory: any E2EEDirectoryClientProviding,
        knownPeers: any E2EEKnownPeersProviding,
        platform: E2EEPlatform,
        label: String?,
        capabilities: [String] = [],
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.identities = identities
        self.vault = vault
        self.lock = lock
        self.directory = directory
        self.knownPeers = knownPeers
        self.platform = platform
        self.label = label
        self.capabilities = capabilities.reduce(into: [String]()) { distinct, capability in
            if !distinct.contains(capability) { distinct.append(capability) }
        }
        self.now = now
    }

    public func ensureEnrolled(userId: String) async throws -> E2EEEnrolledDevice {
        let recorded = try recordedEnrollment()
        // Sans enrôlement local LISIBLE, l'identité du trousseau (qui survit à la
        // désinstallation) n'a plus ses sessions ni ses pré-clés : elle est
        // tirée de nouveau, et ses pairs reçoivent un 409 `stale` (#12882, § 4.5).
        if recorded?.userId != userId { try erase(claimant: userId) }
        let identity = try currentOrCreateIdentity()
        if let recorded, recorded.userId == userId, recorded.registrationId == identity.registrationId,
           let kept = try await stillBound(recorded, identity: identity) {
            await recordEnrollmentDate(of: kept.device, justEnrolled: false)
            await announceCapabilities(of: kept.device)
            return kept
        }
        let returning = recorded?.userId == userId
        return try await enroll(userId: userId, identity: identity, returning: returning, regenerateOnRevocation: true)
    }

    public func ownDevices(userId: String) async throws -> [E2EEDeviceListing] {
        try await directory.devices(userId: userId).devices
    }

    public func retire(deviceId: UInt32, registrationId: UInt32) async throws {
        do {
            _ = try await directory.retireDevice(deviceId: deviceId, registrationId: registrationId)
        } catch let error as MeeshyError where error.e2eeCode == E2EEErrorCode.deviceChanged {
            throw E2EEDeviceRetirementError.deviceChanged
        }
    }

    public func reset() throws { try erase(claimant: nil) }

    /// Les contacts que le coffre a connus chiffrés rejoignent D'ABORD le
    /// registre durable (#20181) : un serveur qui provoque cet effacement ne fait
    /// pas oublier qu'ils chiffraient. `claimant` : le compte à qui ils
    /// reviennent quand le coffre ne dit pas (ou plus) le sien.
    private func erase(claimant: String?) throws {
        try lock.withLock {
            try vault.write { transaction in
                let owner = (try? E2EELocalEnrollmentRecord.load(in: transaction))?.userId ?? claimant
                if let owner {
                    for peer in try E2EEVaultPeers.accounts(in: transaction) where !E2EEAccountId.same(peer, owner) {
                        knownPeers.remember(peer, for: owner)
                    }
                }
                try transaction.removeAll()
            }
            try identities.erase()
        }
    }

    /// L'enrôlement enregistré — rien quand le coffre est ÉTRANGER : ses lignes
    /// ont été scellées par une clé que ce trousseau n'a pas (sauvegarde iCloud
    /// ou Finder restaurée, Démarrage rapide : la clé et l'identité sont
    /// `ThisDeviceOnly`, elles ne suivent pas). Rien de ce coffre ne se lira
    /// plus : il est vidé comme s'il était absent, et l'installation s'enrôle
    /// comme un NOUVEL appareil (spec § 4.5, IOS-03, #18945). Seul l'échec
    /// d'ouverture d'une ligne le prouve : une base occupée ou un trousseau
    /// verrouillé peuvent n'être que passagers, ils remontent sans rien effacer.
    private func recordedEnrollment() throws -> E2EELocalDevice? {
        do {
            return try vault.read { try E2EELocalEnrollmentRecord.load(in: $0) }
        } catch E2EERecordVaultError.unsealable(kind: _) {
            logger.warning("e2ee vault sealed by a key this device no longer has: enrolling as a new device")
            return nil
        }
    }

    /// L'enrôlement enregistré tient-il encore ? Le stock de pré-clés ne se lit
    /// que par l'appareil lié à la session : un refus `E2EE_DEVICE_NOT_BOUND`
    /// veut dire qu'une nouvelle connexion doit le relier.
    private func stillBound(_ recorded: E2EELocalDevice, identity: E2EELocalIdentity) async throws -> E2EEEnrolledDevice? {
        do {
            let stock = try await directory.preKeyStock()
            guard stock.deviceId == recorded.deviceId else { return nil }
            try await replenish(stock, identity: identity)
            return E2EEEnrolledDevice(device: recorded, identity: identity)
        } catch let error as MeeshyError where error.e2eeCode == E2EEErrorCode.deviceNotBound {
            return nil
        }
    }

    private func enroll(userId: String, identity: E2EELocalIdentity, returning: Bool, regenerateOnRevocation: Bool) async throws -> E2EEEnrolledDevice {
        let factory = keyFactory(for: identity)
        var request = returning
            ? try factory.reenrollment(userId: userId, platform: platform, label: label, now: now())
            : try factory.enrollment(userId: userId, platform: platform, label: label, now: now())
        if !capabilities.isEmpty { request.capabilities = capabilities }
        let enrollment: E2EEEnrollment
        do {
            enrollment = try await directory.enroll(request)
        } catch let error as MeeshyError where error.e2eeCode == E2EEErrorCode.identityRevoked && regenerateOnRevocation {
            try erase(claimant: userId)
            return try await enroll(userId: userId, identity: try currentOrCreateIdentity(), returning: false, regenerateOnRevocation: false)
        } catch let error as MeeshyError where error.e2eeCode == E2EEErrorCode.deviceLimitReached {
            throw E2EEEnrollmentError.deviceLimitReached
        }
        let device = E2EELocalDevice(userId: userId, deviceId: enrollment.deviceId, registrationId: identity.registrationId)
        let announced = capabilities
        try vault.write { transaction in
            try E2EELocalEnrollmentRecord.save(device, in: transaction)
            try E2EELocalEnrollmentRecord.saveCapabilities(announced, of: device, in: transaction)
        }
        if returning { try await replenish(try await directory.preKeyStock(), identity: identity) }
        await recordEnrollmentDate(of: device, justEnrolled: !returning)
        return E2EEEnrolledDevice(device: device, identity: identity)
    }

    /// La date d'enrôlement de CETTE génération, rangée au coffre une fois
    /// (R-3) : celle que le serveur donne à l'appareil courant, la même horloge
    /// que la date d'un message ; à défaut, pour un enrôlement qui vient
    /// d'avoir lieu, l'heure de l'appareil. Au mieux : un annuaire injoignable
    /// ne fait pas échouer l'enrôlement, la date se cherche au suivant.
    private func recordEnrollmentDate(of device: E2EELocalDevice, justEnrolled: Bool) async {
        guard (try? vault.read({ try E2EELocalEnrollmentRecord.loadDate(in: $0) })) == nil else { return }
        let listed = try? await directory.ownDevices()
        let served = listed?.first(where: { $0.current && $0.deviceId == device.deviceId })?.enrolledAt
        guard let date = served ?? (justEnrolled ? now() : nil) else { return }
        try? vault.write { try E2EELocalEnrollmentRecord.saveDate(date, of: device, in: $0) }
    }

    /// Une installation déjà enrôlée qui sait faire autre chose qu'à son enrôlement (une mise à jour) l'ANNONCE par
    /// `publishKeys`, qui remplace l'ensemble déclaré sans toucher aux clés. Au mieux : un annuaire injoignable ne
    /// fait pas échouer l'ouverture, l'annonce se refait au lancement suivant. Tant qu'elle n'est pas faite, la
    /// passerelle ne remet aucun point de position en direct à cet appareil.
    private func announceCapabilities(of device: E2EELocalDevice) async {
        let announced = (try? vault.read { try E2EELocalEnrollmentRecord.loadCapabilities(in: $0) }) ?? []
        let configured = capabilities
        guard announced != configured else { return }
        do {
            _ = try await directory.publishKeys(deviceId: device.deviceId, E2EEPublishKeysRequest(capabilities: configured))
            try vault.write { try E2EELocalEnrollmentRecord.saveCapabilities(configured, of: device, in: $0) }
        } catch {
            logger.warning("e2ee capabilities not announced: \(String(describing: type(of: error)), privacy: .public); retried at next launch")
        }
    }

    /// Au mieux (#12668) : sans bail d'exécution, le processus va être
    /// suspendu ; le stock servi tient encore, et le relevé suivant
    /// réapprovisionne. L'appareil s'ouvre quand même.
    private func replenish(_ stock: E2EEPreKeyStock, identity: E2EELocalIdentity) async throws {
        let request: E2EEPublishKeysRequest?
        do {
            request = try keyFactory(for: identity).replenishment(for: stock, now: now())
        } catch let suspension as E2EEExecutionLeaseError {
            logger.info("e2ee pre-key refill postponed: no execution lease (\(String(describing: suspension), privacy: .public))")
            return
        }
        guard let request else { return }
        _ = try await directory.publishKeys(deviceId: stock.deviceId, request)
    }

    private func keyFactory(for identity: E2EELocalIdentity) -> E2EEDeviceKeyFactory {
        E2EEDeviceKeyFactory(identity: identity, store: MeeshySignalProtocolStore(identity: identity), vault: vault, lock: lock)
    }

    /// Sous le verrou inter-processus : l'app et la NSE ne tirent jamais deux identités (#12666).
    private func currentOrCreateIdentity() throws -> E2EELocalIdentity {
        try lock.withLock {
            if let existing = try identities.current() { return existing }
            let created = E2EELocalIdentity.generate()
            try identities.store(created)
            return created
        }
    }
}
