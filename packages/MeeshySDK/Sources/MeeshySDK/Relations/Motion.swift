import Foundation

// LE MODE DE DÉPLACEMENT (#18742, TEL-06) — la lecture Swift du contrat `packages/shared/types/motion.ts`.
//
// « Awa : en voiture depuis 12 min » chez ses Sangs qui en ont reçu l'accord, un par un. C'est l'APPAREIL qui lit le mode
// (`CMMotionActivity`) et décide qu'il a changé ; il rapporte `POST /me/device/motion { mode, since }` — jamais une
// position. Chaque lecteur autorisé lit `GET /relations/motion` et reçoit `motion:updated` / `motion:cleared` dans sa room.
// Aucun push, aucune annonce : changer de mode n'est pas un événement. Un état porte `expiresAt` : passé ce délai, il ne
// s'affiche plus. Les modes sont un ensemble FERMÉ : à la descente, un état dont on ne connaît pas le mode est ignoré.

public enum MotionContract {
    /// `MOTION_CONFIG.movingTtlMinutes` : sans rappel depuis ce délai, un état EN MOUVEMENT n'est plus servi.
    public static let movingTtl: TimeInterval = 30 * 60
    /// `MOTION_CONFIG.stationaryTtlMinutes` : idem pour `stationary`.
    public static let stationaryTtl: TimeInterval = 360 * 60
    /// `MOTION_CONFIG.maxReportAgeMinutes` : un début plus ancien est refusé par la passerelle.
    public static let maxReportAge: TimeInterval = 1_440 * 60
    /// `MOTION_CONFIG.maxFutureSkewMinutes` : la dérive d'horloge tolérée vers le futur.
    public static let maxFutureSkew: TimeInterval = 5 * 60

    public static func ttl(of mode: MotionMode) -> TimeInterval {
        mode == .stationary ? stationaryTtl : movingTtl
    }
}

/// `MOTION_MODES`. `transit` vient d'Android : iOS ne sait pas le lire (`CMMotionActivity` ne distingue pas un train
/// d'une voiture), il ne fait que l'afficher.
public enum MotionMode: String, Sendable, Equatable, CaseIterable, Codable {
    case walking
    case cycling
    case automotive
    case transit
    case stationary
}

/// `MotionState` — `userId` se déplace selon `mode` depuis `since` (arrondi à la minute par le serveur) ; l'état cesse
/// d'être servi à `expiresAt`. Quatre champs, et rien d'autre : c'est aussi tout ce qui se range au repos.
public struct MotionState: Sendable, Equatable, Codable {
    public let userId: String
    public let mode: MotionMode
    public let since: Date
    public let expiresAt: Date

    public init(userId: String, mode: MotionMode, since: Date, expiresAt: Date) {
        self.userId = userId
        self.mode = mode
        self.since = since
        self.expiresAt = expiresAt
    }

    /// Passé `expiresAt`, l'état ne s'affiche plus, même sans `motion:cleared`.
    public func isExpired(at now: Date) -> Bool {
        now >= expiresAt
    }

    private enum CodingKeys: String, CodingKey { case userId, mode, since, expiresAt }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let userId = try c.decode(String.self, forKey: .userId).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "userId vide")
        }
        guard let mode = MotionMode(rawValue: try c.decode(String.self, forKey: .mode)) else {
            throw DecodingError.dataCorruptedError(forKey: .mode, in: c, debugDescription: "mode inconnu")
        }
        self.init(userId: userId, mode: mode,
                  since: try MotionWire.instant(c, .since),
                  expiresAt: try MotionWire.instant(c, .expiresAt))
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(userId, forKey: .userId)
        try c.encode(mode, forKey: .mode)
        try c.encode(WireDate.string(from: since), forKey: .since)
        try c.encode(WireDate.string(from: expiresAt), forKey: .expiresAt)
    }
}

/// ACT-02 (#18754) — « peut-être au volant » n'est PAS une donnée : c'est la PRÉSENTATION d'un état `automotive` servi
/// et non expiré. Ni iOS ni Android ne distinguent le conducteur du passager : on avertit, on ne bloque jamais.
public enum MotionDrivingWarning {
    public static func shouldWarn(_ state: MotionState?, now: Date) -> Bool {
        guard let state, !state.isExpired(at: now) else { return false }
        return state.mode == .automotive
    }
}

/// `motion:updated` — l'état servi au lecteur, qui REMPLACE le précédent. `state` vaut `nil` quand il est illisible — mode inconnu
/// de ce client (un serveur plus récent), instant illisible, état absent : l'état tenu s'efface plutôt que de rester faux.
public struct MotionUpdated: Decodable, Sendable, Equatable {
    public let userId: String
    public let state: MotionState?

    public init(userId: String, state: MotionState?) {
        self.userId = userId
        self.state = state
    }

    private enum CodingKeys: String, CodingKey { case userId, state }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let userId = try c.decode(String.self, forKey: .userId).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "userId vide")
        }
        let state = (try? c.decodeIfPresent(MotionState.self, forKey: .state)) ?? nil
        if let state, state.userId != userId {
            throw DecodingError.dataCorruptedError(forKey: .state, in: c, debugDescription: "état d'une autre personne")
        }
        self.init(userId: userId, state: state)
    }
}

/// `motion:cleared` — le mode ne m'est plus servi : l'état disparaît.
public struct MotionCleared: Decodable, Sendable, Equatable {
    public let userId: String

    public init(userId: String) {
        self.userId = userId
    }

    private enum CodingKeys: String, CodingKey { case userId }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let userId = try c.decode(String.self, forKey: .userId).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "userId vide")
        }
        self.init(userId: userId)
    }
}

/// `GET /relations/motion` — les états servis à moi. Un élément illisible (mode inconnu compris) est écarté.
public struct MotionSnapshot: Decodable, Sendable, Equatable {
    public let items: [MotionState]

    public init(items: [MotionState]) {
        self.items = items
    }

    private enum CodingKeys: String, CodingKey { case items }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let lenient = (try? c.decodeIfPresent([Lenient].self, forKey: .items)) ?? nil
        items = (lenient ?? []).compactMap(\.value)
    }

    private struct Lenient: Decodable {
        let value: MotionState?

        init(from decoder: Decoder) throws {
            value = try? MotionState(from: decoder)
        }
    }
}

/// `motionReportSchema` — strict : `{mode, since}`, ni confiance, ni vitesse, ni position.
public struct MotionReport: Encodable, Sendable, Equatable {
    public let mode: MotionMode
    public let since: Date

    public init(mode: MotionMode, since: Date) {
        self.mode = mode
        self.since = since
    }

    private enum CodingKeys: String, CodingKey { case mode, since }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(mode, forKey: .mode)
        try c.encode(WireDate.string(from: since), forKey: .since)
    }
}

/// Ce que la passerelle a répondu au rapport (`MotionReportAck` et ses refus).
public enum MotionReportOutcome: Sendable, Equatable {
    /// `recorded: true` — l'état est rangé.
    case recorded
    /// `recorded: false` — rien n'a été rangé (autre appareil, partage coupé) : inutile de renvoyer.
    case ignored
    /// 400 (`MOTION_REPORT_TOO_OLD`, `MOTION_REPORT_IN_FUTURE`) : ce rapport ne sera jamais accepté.
    case rejected
    /// Hors ligne, 503 `MOTION_BUSY` ou erreur serveur : le rapport est à refaire plus tard.
    case failed
}

/// `MotionEmitterSettings` — la coupure GLOBALE : « Partager mon mode de déplacement », pour tout le monde à la fois.
public struct MotionEmitterSettings: Codable, Sendable, Equatable {
    public let sharingEnabled: Bool

    public init(sharingEnabled: Bool) {
        self.sharingEnabled = sharingEnabled
    }
}

/// `MotionPersonSettings` — `isShared` (clé `shared`) : ce Sang voit-il comment je me déplace ? Fermé tant que je ne
/// l'ouvre pas, au Sang compris ; jamais verrouillé (`lockedByLevel` toujours faux pour ce réglage).
public struct MotionPersonSettings: Codable, Sendable, Equatable {
    public let userId: String
    public let isShared: Bool
    public let lockedByLevel: Bool?

    public init(userId: String, isShared: Bool, lockedByLevel: Bool? = nil) {
        self.userId = userId
        self.isShared = isShared
        self.lockedByLevel = lockedByLevel
    }

    private enum CodingKeys: String, CodingKey {
        case userId, lockedByLevel
        case isShared = "shared"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        userId = try c.decode(String.self, forKey: .userId)
        isShared = (try? c.decodeIfPresent(Bool.self, forKey: .isShared)) ?? false
        lockedByLevel = (try? c.decodeIfPresent(Bool.self, forKey: .lockedByLevel)) ?? nil
    }
}

/// `motionPersonSettingsUpdateSchema` — strict : `{shared}` et rien d'autre.
public struct MotionPersonSettingsUpdate: Encodable, Sendable, Equatable {
    public let isShared: Bool

    public init(isShared: Bool) {
        self.isShared = isShared
    }

    private enum CodingKeys: String, CodingKey {
        case isShared = "shared"
    }
}

/// Un instant du fil, illisible ⇒ refusé.
enum MotionWire {
    static func instant<Key: CodingKey>(_ c: KeyedDecodingContainer<Key>, _ key: Key) throws -> Date {
        guard let date = WireDate.date(from: try c.decode(String.self, forKey: key)) else {
            throw DecodingError.dataCorruptedError(forKey: key, in: c, debugDescription: "instant illisible")
        }
        return date
    }
}
