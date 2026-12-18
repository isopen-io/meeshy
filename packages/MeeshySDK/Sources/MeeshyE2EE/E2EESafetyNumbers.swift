import Foundation
import LibSignalClient

// Le numéro de sécurité d'un appareil de contact, v1 (#12520).
//
// Référence : X3DH § 4.1 et PQXDH § 4.2 (« Authentication ») : deux personnes
// comparent leurs clés d'identité par un autre canal que le serveur. Le calcul
// est `NumericFingerprintGenerator` de libsignal, sans rien recomposer ; ses
// paramètres et ses vecteurs communs aux trois clients sont dans
// `packages/shared/fixtures/e2ee-safety-number/`.
//
// Modèle de menace : serveur compromis ACTIF qui présente sa propre clé sous
// l'adresse d'un appareil du contact. Le numéro se calcule sur la clé que CET
// appareil utilise (celle de son coffre), jamais sur une clé relue à
// l'annuaire : le serveur ne choisit pas ce qui se compare.
//
// Portée : une identité par appareil (spec § 3.1) donne un numéro par PAIRE
// d'appareils (spec § 7.3). Le numéro unique par compte demande la liste
// d'appareils signée de #19057 et sa revue externe (#3710).

public extension E2EEFingerprint {
    /// L'identifiant stable d'un appareil dans un numéro de sécurité :
    /// `meeshy-safety-number:v1:<userId en minuscules>.<deviceId décimal>`, en
    /// UTF-8. Le préfixe sépare ce domaine de l'appairage de mes propres
    /// appareils (`ownDeviceIdentifier`).
    static func safetyNumberIdentifier(userId: String, deviceId: UInt32) -> Data {
        Data("meeshy-safety-number:v1:\(userId.lowercased()).\(deviceId)".utf8)
    }
}

/// Ce que dit un code lu, comparé au numéro attendu. Seul `match` vérifie.
public enum E2EESafetyNumberVerdict: String, Equatable, Sendable {
    /// Le code est celui que l'appareil du contact montre pour cet appareil-ci.
    case match
    /// Un numéro de sécurité lisible, mais pas celui-là.
    case mismatch
    /// Un numéro de sécurité d'une version que cette app ne sait pas comparer.
    case unsupportedVersion = "unsupported-version"
    /// Pas un numéro de sécurité.
    case unreadable

    /// Le verdict d'un code devant PLUSIEURS appareils du contact : il suffit
    /// qu'un seul corresponde. Sans aucun appareil, rien n'est identique.
    static func strongest(of verdicts: [E2EESafetyNumberVerdict]) -> E2EESafetyNumberVerdict {
        let order: [E2EESafetyNumberVerdict] = [.match, .mismatch, .unsupportedVersion, .unreadable]
        return order.first { verdicts.contains($0) } ?? .mismatch
    }
}

/// Ce que porte le QR : du TEXTE —
/// `meeshy-safety-number:v1:<base64url sans remplissage de l'encodage scannable>`.
public enum E2EESafetyNumberPayload {
    static let family = "meeshy-safety-number:"
    static let prefix = family + "v1:"

    public enum Reading: Equatable, Sendable {
        case scannable(Data)
        case unsupportedVersion
        case unreadable
    }

    public static func encode(_ scannable: Data) -> String {
        prefix + scannable.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    /// Lu à l'octet près : la famille, puis la version, puis un corps écrit
    /// dans le seul alphabet base64url, sans remplissage.
    public static func read(_ text: String) -> Reading {
        let bytes = Array(text.utf8)
        guard bytes.starts(with: Array(family.utf8)) else { return .unreadable }
        guard bytes.starts(with: Array(prefix.utf8)) else { return .unsupportedVersion }
        let body = bytes.dropFirst(prefix.utf8.count)
        guard !body.isEmpty, body.allSatisfy(isBase64URL) else { return .unreadable }
        let standard = String(decoding: body, as: UTF8.self)
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        let padded = standard + String(repeating: "=", count: (4 - standard.count % 4) % 4)
        guard let decoded = Data(base64Encoded: padded), !decoded.isEmpty else { return .unreadable }
        return .scannable(decoded)
    }

    private static func isBase64URL(_ byte: UInt8) -> Bool {
        switch byte {
        case UInt8(ascii: "A")...UInt8(ascii: "Z"), UInt8(ascii: "a")...UInt8(ascii: "z"),
             UInt8(ascii: "0")...UInt8(ascii: "9"), UInt8(ascii: "-"), UInt8(ascii: "_"):
            return true
        default:
            return false
        }
    }
}

/// Le calcul, sans état : une empreinte entre deux appareils, et le verdict
/// d'un code lu devant elle.
public enum E2EESafetyNumberComputation {
    public struct Device: Equatable, Sendable {
        public let userId: String
        public let deviceId: UInt32
        /// La clé publique d'identité, telle que libsignal la sérialise.
        public let identityKey: Data

        public init(userId: String, deviceId: UInt32, identityKey: Data) {
            self.userId = userId
            self.deviceId = deviceId
            self.identityKey = identityKey
        }
    }

    public static func fingerprint(local: Device, remote: Device) throws -> Fingerprint {
        try E2EEFingerprint.between(
            local: (E2EEFingerprint.safetyNumberIdentifier(userId: local.userId, deviceId: local.deviceId), try PublicKey(local.identityKey)),
            remote: (E2EEFingerprint.safetyNumberIdentifier(userId: remote.userId, deviceId: remote.deviceId), try PublicKey(remote.identityKey))
        )
    }

    /// `ScannableFingerprint.compare` croise les deux moitiés : mon propre code,
    /// ou celui d'un autre contact, ne rend jamais `match`.
    public static func verdict(of qrPayload: String, against fingerprint: Fingerprint) -> E2EESafetyNumberVerdict {
        switch E2EESafetyNumberPayload.read(qrPayload) {
        case .unreadable: return .unreadable
        case .unsupportedVersion: return .unsupportedVersion
        case .scannable(let scanned): return verdict(of: scanned, against: fingerprint)
        }
    }

    static func verdict(of scanned: Data, against fingerprint: Fingerprint) -> E2EESafetyNumberVerdict {
        do {
            return try fingerprint.scannable.compare(againstEncoding: scanned) ? .match : .mismatch
        } catch SignalError.fingerprintVersionMismatch {
            return .unsupportedVersion
        } catch {
            return .unreadable
        }
    }
}

/// Le numéro de sécurité entre cet appareil et UN appareil du contact.
public struct E2EESafetyNumber: Equatable, Sendable, Identifiable {
    public let deviceId: UInt32
    /// La clé d'identité sur laquelle le numéro est calculé : celle du coffre.
    public let identityKey: Data
    /// Les 60 chiffres, les mêmes sur l'écran du contact.
    public let displayable: String
    /// Le texte du QR que CET appareil montre (`E2EESafetyNumberPayload`).
    public let qrPayload: String
    /// Quand ce numéro a été comparé par QR sur cet appareil ; `nil` s'il ne
    /// l'a pas été, ou si la clé a changé depuis.
    public let verifiedAt: Date?

    public init(deviceId: UInt32, identityKey: Data, displayable: String, qrPayload: String, verifiedAt: Date?) {
        self.deviceId = deviceId
        self.identityKey = identityKey
        self.displayable = displayable
        self.qrPayload = qrPayload
        self.verifiedAt = verifiedAt
    }

    public var id: String { "\(deviceId):\(identityKey.base64EncodedString())" }
    public var isVerified: Bool { verifiedAt != nil }

    /// Les 60 chiffres en 12 groupes de 5, comme Signal les montre.
    public var groups: [String] {
        let digits = Array(displayable.filter(\.isNumber))
        return stride(from: 0, to: digits.count, by: 5).map { String(digits[$0..<min($0 + 5, digits.count)]) }
    }
}

/// Où en est la vérification d'un CONTACT, tous ses appareils confondus.
public enum E2EEPeerVerificationStanding: Equatable, Sendable {
    /// Aucun appareil de ce contact n'a encore de session ici : rien à comparer.
    case unavailable
    case unverified
    /// Au moins un appareil vérifié, au moins un qui ne l'est pas : un appareil
    /// ajouté depuis, ou une clé remplacée.
    case partiallyVerified
    case verified

    public static func of(_ numbers: [E2EESafetyNumber]) -> E2EEPeerVerificationStanding {
        guard !numbers.isEmpty else { return .unavailable }
        let verified = numbers.filter(\.isVerified).count
        if verified == numbers.count { return .verified }
        return verified == 0 ? .unverified : .partiallyVerified
    }
}

/// Le résultat d'un code lu : le verdict et, s'il correspond, l'appareil du
/// contact qu'il vient de vérifier.
public struct E2EESafetyNumberScan: Equatable, Sendable {
    public let verdict: E2EESafetyNumberVerdict
    public let deviceId: UInt32?

    public init(verdict: E2EESafetyNumberVerdict, deviceId: UInt32?) {
        self.verdict = verdict
        self.deviceId = deviceId
    }
}

/// La marque « vérifié », lue et écrite DANS une transaction du coffre.
enum E2EEPeerVerificationRecords {
    struct Verification: Codable, Equatable {
        let identityKey: Data
        let verifiedAt: Date
    }

    struct KnownDevice: Equatable {
        let deviceId: UInt32
        let identityKey: Data
    }

    private static func key(_ userId: String, _ deviceId: UInt32) -> String {
        "\(E2EEAccountId.normalized(userId)).\(deviceId)"
    }

    /// Les appareils du contact avec lesquels cet appareil a une session, et la
    /// clé d'identité que le coffre leur connaît. Un appareil que la passerelle
    /// a dit périmé ou en trop n'a plus de session (`E2EEMessageSealer.forget`) :
    /// il sort de la liste. Triés par numéro.
    static func devices(of userId: String, in transaction: any E2EERecordTransaction) throws -> [KnownDevice] {
        let known = try transaction.keys(of: .remoteIdentity).compactMap { key -> KnownDevice? in
            guard let parts = E2EEPeerIdentityRecords.parts(of: key), E2EEAccountId.same(parts.userId, userId),
                  let deviceId = UInt32(String(parts.device)),
                  try transaction.load(.session, key) != nil,
                  let identityKey = try transaction.load(.remoteIdentity, key)
            else { return nil }
            return KnownDevice(deviceId: deviceId, identityKey: identityKey)
        }
        let unique = known.enumerated().filter { index, device in !known[..<index].contains(device) }.map(\.element)
        return unique.sorted {
            ($0.deviceId, $0.identityKey.base64EncodedString()) < ($1.deviceId, $1.identityKey.base64EncodedString())
        }
    }

    /// La marque de cet appareil ; une marque illisible ne vérifie rien.
    static func verification(of userId: String, deviceId: UInt32, in transaction: any E2EERecordTransaction) throws -> Verification? {
        guard let raw = try transaction.load(.verifiedPeerIdentity, key(userId, deviceId)) else { return nil }
        return try? JSONDecoder().decode(Verification.self, from: raw)
    }

    static func mark(
        _ identityKey: Data, of userId: String, deviceId: UInt32, at date: Date, in transaction: any E2EERecordTransaction
    ) throws {
        let verification = Verification(identityKey: identityKey, verifiedAt: date)
        try transaction.save(try JSONEncoder().encode(verification), as: .verifiedPeerIdentity, key(userId, deviceId))
    }

    static func clear(of userId: String, deviceId: UInt32, in transaction: any E2EERecordTransaction) throws {
        try transaction.remove(.verifiedPeerIdentity, key(userId, deviceId))
    }
}

/// Les numéros de sécurité d'un contact, et leur vérification par QR. Tout se
/// lit et s'écrit dans le coffre de CET appareil : rien ne part au serveur.
public protocol E2EESafetyNumberProviding: Sendable {
    /// Un numéro par appareil du contact avec lequel cet appareil a une session ;
    /// rien pour moi-même, ni pour le coffre d'un autre compte.
    func numbers(of peerUserId: String) throws -> [E2EESafetyNumber]
    /// Compare le texte d'un QR lu aux numéros du contact. Un `match` marque
    /// l'appareil correspondant vérifié, pour la clé comparée, dans la même
    /// transaction que la comparaison.
    func verify(scanned qrPayload: String, of peerUserId: String) throws -> E2EESafetyNumberScan
    /// Retire la marque « vérifié » d'un appareil du contact.
    func clearVerification(of peerUserId: String, deviceId: UInt32) throws
}

public final class E2EESafetyNumbers: E2EESafetyNumberProviding {
    private let local: E2EEEnrolledDevice
    private let vault: any E2EERecordVaultProviding
    private let now: @Sendable () -> Date

    /// `now` : l'heure LOCALE qui date une vérification.
    public init(local: E2EEEnrolledDevice, vault: any E2EERecordVaultProviding, now: @escaping @Sendable () -> Date = { Date() }) {
        self.local = local
        self.vault = vault
        self.now = now
    }

    public func numbers(of peerUserId: String) throws -> [E2EESafetyNumber] {
        try vault.read { transaction -> [E2EESafetyNumber] in
            guard try serves(peerUserId, in: transaction) else { return [] }
            return try E2EEPeerVerificationRecords.devices(of: peerUserId, in: transaction).map { device in
                let fingerprint = try fingerprint(towards: device, of: peerUserId)
                let verification = try E2EEPeerVerificationRecords.verification(of: peerUserId, deviceId: device.deviceId, in: transaction)
                return E2EESafetyNumber(
                    deviceId: device.deviceId,
                    identityKey: device.identityKey,
                    displayable: fingerprint.displayable.formatted,
                    qrPayload: E2EESafetyNumberPayload.encode(fingerprint.scannable.encoding),
                    verifiedAt: verification?.identityKey == device.identityKey ? verification?.verifiedAt : nil
                )
            }
        }
    }

    public func verify(scanned qrPayload: String, of peerUserId: String) throws -> E2EESafetyNumberScan {
        let scanned: Data
        switch E2EESafetyNumberPayload.read(qrPayload) {
        case .unreadable: return E2EESafetyNumberScan(verdict: .unreadable, deviceId: nil)
        case .unsupportedVersion: return E2EESafetyNumberScan(verdict: .unsupportedVersion, deviceId: nil)
        case .scannable(let decoded): scanned = decoded
        }
        let date = now()
        return try vault.write { transaction -> E2EESafetyNumberScan in
            guard try serves(peerUserId, in: transaction) else { throw E2EEPlaintextVaultError.foreignAccount }
            let devices = try E2EEPeerVerificationRecords.devices(of: peerUserId, in: transaction)
            let verdicts = try devices.map { device -> E2EESafetyNumberVerdict in
                let expected = try fingerprint(towards: device, of: peerUserId)
                return E2EESafetyNumberComputation.verdict(of: scanned, against: expected)
            }
            guard let index = verdicts.firstIndex(of: .match) else {
                return E2EESafetyNumberScan(verdict: E2EESafetyNumberVerdict.strongest(of: verdicts), deviceId: nil)
            }
            let matched = devices[index]
            try E2EEPeerVerificationRecords.mark(matched.identityKey, of: peerUserId, deviceId: matched.deviceId, at: date, in: transaction)
            return E2EESafetyNumberScan(verdict: .match, deviceId: matched.deviceId)
        }
    }

    public func clearVerification(of peerUserId: String, deviceId: UInt32) throws {
        try vault.write { transaction in
            guard try serves(peerUserId, in: transaction) else { throw E2EEPlaintextVaultError.foreignAccount }
            try E2EEPeerVerificationRecords.clear(of: peerUserId, deviceId: deviceId, in: transaction)
        }
    }

    /// Le coffre est celui de CET enrôlement, et le contact n'est pas moi : mes
    /// propres appareils passent par l'approbation (spec § 3.5).
    private func serves(_ peerUserId: String, in transaction: any E2EERecordTransaction) throws -> Bool {
        guard !E2EEAccountId.same(peerUserId, local.device.userId) else { return false }
        return try E2EELocalEnrollmentRecord.load(in: transaction) == local.device
    }

    private func fingerprint(towards device: E2EEPeerVerificationRecords.KnownDevice, of peerUserId: String) throws -> Fingerprint {
        try E2EESafetyNumberComputation.fingerprint(
            local: E2EESafetyNumberComputation.Device(
                userId: local.device.userId, deviceId: local.device.deviceId,
                identityKey: local.identity.keyPair.publicKey.serialize()
            ),
            remote: E2EESafetyNumberComputation.Device(userId: peerUserId, deviceId: device.deviceId, identityKey: device.identityKey)
        )
    }
}
