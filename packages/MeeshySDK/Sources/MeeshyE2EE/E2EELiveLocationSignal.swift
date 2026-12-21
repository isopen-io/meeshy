import Foundation

/// LA POSITION EN DIRECT CHIFFRÉE (#24660) : les trois SIGNAUX d'un partage dans une conversation `e2ee`.
///
/// Un point (`live-location-point`) est scellé par la Sender Key de son époque, rempli au palier unique de 512
/// octets, et relayé sans être rangé ; l'arrêt (`live-location-stop`) et la clé d'époque (`live-location-key`)
/// partent par la session par paire. Un point SE DÉCRIT LUI-MÊME (`shareId`, fenêtre, `seq`) : un appareil ajouté en
/// cours de partage l'affiche sans la carte, dès qu'il a reçu la clé d'époque.
///
/// Ces genres restent HORS de `E2EESignalAction` : l'ouverture ordinaire les rend `.unknown(kind:)`, comme un client
/// antérieur, et seul `E2EELiveLocationReader` les lit. Contrat : `packages/shared/types/e2ee-live-location.ts`,
/// vecteurs `packages/shared/fixtures/e2ee-signal/live-location.vectors.json`.
public enum E2EELiveLocationContract {
    public static let pointKind = "live-location-point"
    public static let stopKind = "live-location-stop"
    public static let keyKind = "live-location-key"
    public static let kinds = [pointKind, stopKind, keyKind]
    /// La capacité qu'un appareil déclare à l'annuaire pour recevoir des points (`E2EE_LIVE_LOCATION_CAPABILITY`).
    public static let capability = "live-location-v1"

    /// La plus longue fenêtre d'un partage : 480 minutes, celle de la position en direct en clair.
    public static let maxWindowMs: Int64 = 480 * 60_000
    /// L'écart toléré entre deux instants de la même horloge qui ne sont pas lus au même moment.
    public static let clockToleranceMs: Int64 = 60_000
    /// Une clé d'époque se garde jusqu'à la fin du partage plus ce délai, ou jusqu'à l'arrêt.
    public static let keyRetentionMs: Int64 = 2 * clockToleranceMs
    /// Le palier de la batterie publiée : jamais au pourcent.
    public static let batteryStep = 5
    /// Le clair d'un point fait EXACTEMENT ce nombre d'octets avant `groupEncrypt`.
    public static let paddedPointBytes = 512
    /// La taille décodée d'un `SenderKeyDistributionMessage` admise.
    public static let distributionBytes = 92...160
    /// L'octet de tête d'un message Sender Key libsignal (version 3 dans les deux quartets).
    public static let senderKeyVersionByte: UInt8 = 0x33
    /// La plus longue distribution en caractères base64, bornée avant tout examen de sa forme.
    static let distributionBase64MaxCharacters = (distributionBytes.upperBound + 2) / 3 * 4
    /// `Number.MAX_SAFE_INTEGER` : la borne d'un entier que les trois clients lisent pareil.
    public static let maxSafeInteger: Int64 = 9_007_199_254_740_991

    public static let shareIdPattern = "^[A-Za-z0-9_-]{21}[AQgw]$"
    public static let distributionIdPattern = "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"

    /// Seize octets aléatoires en base64url CANONIQUE sans remplissage : le 22e caractère ne porte que deux bits utiles.
    public static func isShareId(_ value: String) -> Bool {
        let bytes = Array(value.utf8)
        guard bytes.count == 22, let last = bytes.last else { return false }
        return bytes.dropLast().allSatisfy(E2EEBase64Form.isURLCharacter) && Array("AQgw".utf8).contains(last)
    }

    /// Un UUID version 4 sous sa forme canonique MINUSCULE, celle que rend `distributionId()` de libsignal une fois
    /// mise en minuscules (`UUID().uuidString` est en majuscules).
    public static func isDistributionId(_ value: String) -> Bool {
        let bytes = Array(value.utf8)
        guard bytes.count == 36 else { return false }
        let dashes: Set<Int> = [8, 13, 18, 23]
        let hex = Set("0123456789abcdef".utf8)
        let shaped = bytes.indices.allSatisfy { index in
            dashes.contains(index) ? bytes[index] == UInt8(ascii: "-") : hex.contains(bytes[index])
        }
        return shaped && bytes[14] == UInt8(ascii: "4") && Set("89ab".utf8).contains(bytes[19])
    }

    /// La forme d'une distribution : base64 standard CANONIQUE, taille décodée bornée, octet de tête 0x33. La
    /// validité, la signature et la chaîne restent à libsignal.
    public static func isDistributionForm(_ value: String) -> Bool {
        value.utf8.count <= distributionBase64MaxCharacters
            && E2EEBase64Form.isCanonical(value)
            && E2EEBase64Form.isSenderKeyWire(value, bytes: distributionBytes)
    }

    static func isSafeInteger(_ value: Int64) -> Bool {
        (-maxSafeInteger...maxSafeInteger).contains(value)
    }

    static func isEpochMs(_ value: Int64) -> Bool {
        (0...maxSafeInteger).contains(value)
    }
}

/// Ce que tout signal du partage porte : la conversation, l'instant d'émission (horloge de l'expéditeur) et
/// l'auteur, tous DANS le chiffré. Un signal sans auteur n'est celui de personne : l'auteur est requis.
public struct E2EELiveLocationHeader: Hashable, Sendable {
    public let conversationId: String
    /// L'instant de l'émission, en millisecondes depuis 1970.
    public let sentAt: Int64
    public let authorUserId: String
    public let authorDeviceId: UInt32

    public init(conversationId: String, sentAt: Int64, authorUserId: String, authorDeviceId: UInt32) {
        self.conversationId = conversationId
        self.sentAt = sentAt
        self.authorUserId = authorUserId
        self.authorDeviceId = authorDeviceId
    }

    var holdsContract: Bool {
        E2EELiveLocationContract.isSafeInteger(sentAt)
    }
}

/// La fenêtre d'un partage, horloge de l'expéditeur, en millisecondes depuis 1970.
public struct E2EELiveLocationWindow: Hashable, Sendable {
    public let startedAt: Int64
    public let expiresAt: Int64

    public init(startedAt: Int64, expiresAt: Int64) {
        self.startedAt = startedAt
        self.expiresAt = expiresAt
    }

    /// Bornes du contrat : (0, 480 min], et le signal part PENDANT sa fenêtre, à la tolérance près.
    func holds(sentAt: Int64) -> Bool {
        let tolerance = E2EELiveLocationContract.clockToleranceMs
        guard E2EELiveLocationContract.isEpochMs(startedAt), E2EELiveLocationContract.isEpochMs(expiresAt) else { return false }
        let length = expiresAt - startedAt
        return length > 0 && length <= E2EELiveLocationContract.maxWindowMs
            && sentAt >= startedAt - tolerance && sentAt <= expiresAt + tolerance
    }
}

public enum E2EELiveLocationNetwork: String, CaseIterable, Sendable {
    case wifi, cellular, offline
}

/// L'état du téléphone de l'expéditeur. À la lecture, un champ hors contrat tombe SEUL ; à l'écriture, il est refusé.
public struct E2EELiveLocationDevice: Hashable, Sendable {
    public let battery: Int?
    public let charging: Bool?
    public let network: E2EELiveLocationNetwork?

    public init(battery: Int? = nil, charging: Bool? = nil, network: E2EELiveLocationNetwork? = nil) {
        self.battery = battery
        self.charging = charging
        self.network = network
    }

    var isEmpty: Bool {
        battery == nil && charging == nil && network == nil
    }

    var holdsContract: Bool {
        battery.map(Self.isBattery) ?? true
    }

    static func isBattery(_ value: Int) -> Bool {
        (0...100).contains(value) && value % E2EELiveLocationContract.batteryStep == 0
    }
}

/// Un point du partage. Les mesures facultatives sont absentes plutôt qu'inventées.
public struct E2EELiveLocationPoint: Equatable, Sendable {
    public let header: E2EELiveLocationHeader
    public let shareId: String
    /// Croissant dans un partage : un point plus ancien que le dernier vu ne s'affiche pas.
    public let seq: Int64
    public let window: E2EELiveLocationWindow
    public let latitude: Double
    public let longitude: Double
    public let accuracy: Double?
    public let altitude: Double?
    public let speed: Double?
    public let heading: Double?
    /// `nil` plutôt qu'un état vide : un état sans aucun champ ne s'écrit pas.
    public let device: E2EELiveLocationDevice?

    public init(
        header: E2EELiveLocationHeader, shareId: String, seq: Int64, window: E2EELiveLocationWindow,
        latitude: Double, longitude: Double, accuracy: Double? = nil, altitude: Double? = nil,
        speed: Double? = nil, heading: Double? = nil, device: E2EELiveLocationDevice? = nil
    ) {
        self.header = header
        self.shareId = shareId
        self.seq = seq
        self.window = window
        self.latitude = latitude
        self.longitude = longitude
        self.accuracy = accuracy
        self.altitude = altitude
        self.speed = speed
        self.heading = heading
        self.device = device.flatMap { $0.isEmpty ? nil : $0 }
    }

    /// Le point hors contrat est refusé ENTIER : position, fenêtre, séquence, mesures, état du téléphone.
    var holdsContract: Bool {
        header.holdsContract
            && E2EELiveLocationContract.isShareId(shareId)
            && (0...E2EELiveLocationContract.maxSafeInteger).contains(seq)
            && window.holds(sentAt: header.sentAt)
            && Self.isWithin(latitude, -90...90)
            && Self.isWithin(longitude, -180...180)
            && measuresHoldContract
            && (device?.holdsContract ?? true)
    }

    private var measuresHoldContract: Bool {
        (accuracy.map { $0.isFinite && $0 >= 0 } ?? true)
            && (altitude.map(\.isFinite) ?? true)
            && (speed.map { $0.isFinite && $0 >= 0 } ?? true)
            && (heading.map { $0.isFinite && $0 >= 0 && $0 < 360 } ?? true)
    }

    private static func isWithin(_ value: Double, _ range: ClosedRange<Double>) -> Bool {
        value.isFinite && range.contains(value)
    }
}

/// L'arrêt d'un partage : son identifiant, rien d'autre. Il ne vaut que pour le partage de SON auteur.
public struct E2EELiveLocationStop: Equatable, Sendable {
    public let header: E2EELiveLocationHeader
    public let shareId: String

    public init(header: E2EELiveLocationHeader, shareId: String) {
        self.header = header
        self.shareId = shareId
    }

    var holdsContract: Bool {
        header.holdsContract && E2EELiveLocationContract.isShareId(shareId)
    }
}

/// La clé d'une époque : le `SenderKeyDistributionMessage` qui permet de lire les points de cette époque, adressé par
/// la session par paire à chaque appareil destinataire. `distributionId` répète en clair celui que porte
/// `distribution`, pour que le destinataire les confronte (`E2EELiveLocationDistribution.carries`).
public struct E2EELiveLocationKey: Equatable, Sendable {
    public let header: E2EELiveLocationHeader
    public let shareId: String
    public let distributionId: String
    /// L'ordre des distributions d'un partage, strictement croissant.
    public let epoch: UInt32
    /// Le message libsignal en base64 standard canonique.
    public let distribution: String
    public let window: E2EELiveLocationWindow

    public init(
        header: E2EELiveLocationHeader, shareId: String, distributionId: String, epoch: UInt32,
        distribution: String, window: E2EELiveLocationWindow
    ) {
        self.header = header
        self.shareId = shareId
        self.distributionId = distributionId
        self.epoch = epoch
        self.distribution = distribution
        self.window = window
    }

    /// Aucun champ facultatif : une clé dont un champ sort du contrat est refusée ENTIÈRE.
    var holdsContract: Bool {
        header.holdsContract
            && E2EELiveLocationContract.isShareId(shareId)
            && E2EELiveLocationContract.isDistributionId(distributionId)
            && E2EELiveLocationContract.isDistributionForm(distribution)
            && window.holds(sentAt: header.sentAt)
    }
}

public enum E2EELiveLocationSignal: Equatable, Sendable {
    case point(E2EELiveLocationPoint)
    case stop(E2EELiveLocationStop)
    case key(E2EELiveLocationKey)

    public var header: E2EELiveLocationHeader {
        switch self {
        case .point(let point): point.header
        case .stop(let stop): stop.header
        case .key(let key): key.header
        }
    }

    public var shareId: String {
        switch self {
        case .point(let point): point.shareId
        case .stop(let stop): stop.shareId
        case .key(let key): key.shareId
        }
    }

    public var kind: String {
        switch self {
        case .point: E2EELiveLocationContract.pointKind
        case .stop: E2EELiveLocationContract.stopKind
        case .key: E2EELiveLocationContract.keyKind
        }
    }

    var holdsContract: Bool {
        switch self {
        case .point(let point): point.holdsContract
        case .stop(let stop): stop.holdsContract
        case .key(let key): key.holdsContract
        }
    }
}

public enum E2EELiveLocationError: Error, Equatable {
    /// Un signal hors contrat : l'encodeur ne l'écrit jamais.
    case outsideContract
    /// Le JSON canonique d'un point dépasse le palier : jamais un point tronqué, jamais un point plus long.
    case overTheTier(bytes: Int)
}

/// La forme d'un corps base64, lue sans le décoder (`packages/shared/types/e2ee-sender-key-wire.ts`).
enum E2EEBase64Form {
    private static let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".utf8)

    static func isURLCharacter(_ byte: UInt8) -> Bool {
        isAlphanumeric(byte) || byte == UInt8(ascii: "-") || byte == UInt8(ascii: "_")
    }

    private static func isAlphanumeric(_ byte: UInt8) -> Bool {
        (UInt8(ascii: "A")...UInt8(ascii: "Z")).contains(byte)
            || (UInt8(ascii: "a")...UInt8(ascii: "z")).contains(byte)
            || (UInt8(ascii: "0")...UInt8(ascii: "9")).contains(byte)
    }

    private static func sextet(_ byte: UInt8) -> Int? {
        alphabet.firstIndex(of: byte)
    }

    private static func padding(_ bytes: [UInt8]) -> Int {
        bytes.reversed().prefix(while: { $0 == UInt8(ascii: "=") }).count
    }

    /// Base64 STANDARD bien formé : `[A-Za-z0-9+/]+={0,2}`, longueur multiple de 4.
    static func isWellFormed(_ value: String) -> Bool {
        let bytes = Array(value.utf8)
        let pad = padding(bytes)
        guard !bytes.isEmpty, bytes.count % 4 == 0, pad <= 2, bytes.count > pad else { return false }
        return bytes.dropLast(pad).allSatisfy { sextet($0) != nil }
    }

    /// Bien formé, et le dernier caractère utile ne porte aucun bit de remplissage.
    static func isCanonical(_ value: String) -> Bool {
        guard isWellFormed(value) else { return false }
        let bytes = Array(value.utf8)
        let pad = padding(bytes)
        guard pad > 0, let last = sextet(bytes[bytes.count - 1 - pad]) else { return true }
        return last & (pad == 1 ? 0b11 : 0b1111) == 0
    }

    /// Bien formé, de `bytes` octets décodés, et dont le premier octet est 0x33.
    static func isSenderKeyWire(_ value: String, bytes range: ClosedRange<Int>) -> Bool {
        guard isWellFormed(value) else { return false }
        let bytes = Array(value.utf8)
        let length = bytes.count / 4 * 3 - padding(bytes)
        guard range.contains(length), let high = sextet(bytes[0]), let low = sextet(bytes[1]) else { return false }
        return UInt8(truncatingIfNeeded: high << 2 | low >> 4) == E2EELiveLocationContract.senderKeyVersionByte
    }
}
