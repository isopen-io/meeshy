import Foundation

// « TU ES OÙ ? » (#23175) — la lecture Swift du contrat de la spécification « Tu es où ? » (issues #23174 à #23178),
// modelé sur « Tu as la charge ? ».
//
// Le demandeur est NOMMÉ et peut joindre sa propre position (`own`) ; le sollicité répond OUI (sa position exacte
// part, une fois) ou NON (rien ne part). Fermer ou laisser expirer n'envoie rien. Les charges DESCENDANTES tolèrent
// un champ inconnu ou illisible ; les charges MONTANTES sont bornées ici, parce que le schéma serveur est strict.

/// Les constantes du contrat.
public enum LocationAskContract {
    /// Le type de la notification qui sollicite (`location_ask`).
    public static let notificationType = "location_ask"
    /// Le type de la notification qui rend la réponse au demandeur.
    public static let answeredNotificationType = "location_ask_answered"
    /// La catégorie APNs aux actions Oui / Non.
    public static let notificationCategory = "MEESHY_LOCATION_ASK"
    /// Une demande scellée 15 min : passé ce délai, répondre rend `ASK_GONE`.
    public static let askTtl: TimeInterval = 15 * 60
    /// Une demande par paire toutes les 30 minutes (`SHARED_LOCATION_REQUEST_WINDOW_MINUTES`).
    public static let requestWindow: TimeInterval = 30 * 60
}

/// Les codes de refus lus par l'écran. La passerelle réutilise ceux de la demande de #19204 pour la garde de paire.
public enum LocationAskErrorCode {
    public static let tooSoon = "SHARED_LOCATION_REQUEST_TOO_SOON"
    public static let forbidden = "SHARED_LOCATION_REQUEST_FORBIDDEN"
    public static let rateLimited = "SHARED_LOCATION_RATE_LIMITED"
    public static let unavailable = "SHARED_LOCATION_UNAVAILABLE"
    public static let invalid = "SHARED_LOCATION_INVALID"
    public static let askGone = "LOCATION_ASK_GONE"

    /// `ASK_GONE`, sous quelque préfixe que la passerelle le pose.
    static func isGone(_ code: String?) -> Bool {
        code?.hasSuffix("ASK_GONE") ?? false
    }
}

/// `yes` exige une position ; `no` n'en porte jamais.
public enum LocationAskAnswer: String, Sendable, Equatable, CaseIterable, Codable {
    case yes
    case no
}

/// Qui demande : de quoi le nommer et le montrer. La même forme que le demandeur de « Tu as la charge ? ».
public typealias LocationAsker = BatteryAsker

/// Une position jointe à une demande ou à une réponse : exacte, datée, jamais hors du globe.
public struct LocationAskPosition: Sendable, Equatable {
    public let latitude: Double
    public let longitude: Double
    /// En mètres ; retirée quand elle sort des bornes du schéma (0…100 km).
    public let accuracy: Double?
    public let measuredAt: Date

    public static let maxAccuracyMeters: Double = 100_000

    public init?(latitude: Double, longitude: Double, accuracy: Double?, measuredAt: Date) {
        guard (-90...90).contains(latitude), (-180...180).contains(longitude),
              latitude.isFinite, longitude.isFinite else { return nil }
        self.latitude = latitude
        self.longitude = longitude
        self.accuracy = accuracy.flatMap { value in
            value.isFinite && (0...Self.maxAccuracyMeters).contains(value) ? value : nil
        }
        self.measuredAt = measuredAt
    }

    /// La charge de socket, aux clés du corps REST.
    public var wirePayload: [String: Any] {
        var payload: [String: Any] = [
            "latitude": latitude, "longitude": longitude, "measuredAt": WireDate.string(from: measuredAt)
        ]
        if let accuracy { payload["accuracy"] = accuracy }
        return payload
    }
}

extension LocationAskPosition: Codable {
    private enum CodingKeys: String, CodingKey { case latitude, longitude, accuracy, measuredAt }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let raw = (try? c.decodeIfPresent(String.self, forKey: .measuredAt)) ?? nil
        guard let position = LocationAskPosition(
            latitude: try c.decode(Double.self, forKey: .latitude),
            longitude: try c.decode(Double.self, forKey: .longitude),
            accuracy: (try? c.decodeIfPresent(Double.self, forKey: .accuracy)) ?? nil,
            measuredAt: raw.flatMap(WireDate.date(from:)) ?? Date()
        ) else {
            throw DecodingError.dataCorruptedError(forKey: .latitude, in: c, debugDescription: "position hors du globe")
        }
        self = position
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(latitude, forKey: .latitude)
        try c.encode(longitude, forKey: .longitude)
        try c.encodeIfPresent(accuracy, forKey: .accuracy)
        try c.encode(WireDate.string(from: measuredAt), forKey: .measuredAt)
    }
}

/// `location:asked` — À MOI : X demande où je suis. `askerPosition` est nul quand X n'a rien joint (ou illisible).
public struct LocationAsked: Sendable, Equatable, Identifiable {
    public let askId: String
    public let askedAt: Date
    public let asker: LocationAsker
    public let askerPosition: LocationAskPosition?

    public var id: String { askId }

    public init(askId: String, askedAt: Date, asker: LocationAsker, askerPosition: LocationAskPosition? = nil) {
        self.askId = askId
        self.askedAt = askedAt
        self.asker = asker
        self.askerPosition = askerPosition
    }

    public func isExpired(at now: Date) -> Bool {
        now.timeIntervalSince(askedAt) > LocationAskContract.askTtl
    }
}

extension LocationAsked: Decodable {
    private enum CodingKeys: String, CodingKey { case askId, askedAt, asker, askerPosition }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let askId = try c.decode(String.self, forKey: .askId).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !askId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .askId, in: c, debugDescription: "demande sans id")
        }
        let raw = (try? c.decodeIfPresent(String.self, forKey: .askedAt)) ?? nil
        self.init(askId: askId,
                  askedAt: raw.flatMap(WireDate.date(from:)) ?? Date(),
                  asker: try c.decode(LocationAsker.self, forKey: .asker),
                  askerPosition: (try? c.decodeIfPresent(LocationAskPosition.self, forKey: .askerPosition)) ?? nil)
    }
}

extension LocationAsked {

    /// La notification `location_ask` lue comme l'événement. Ses clés (`askId`, `userId` — le demandeur) voyagent en
    /// chaînes, l'identité dans `senderDisplayName` / `senderUsername` / `senderAvatar`. Aucune coordonnée ne voyage
    /// dans une notification : la feuille ouverte depuis elle n'a pas de mini-carte. `nil` sans `askId` ni demandeur.
    public init?(pushUserInfo userInfo: [AnyHashable: Any], fallbackName: String? = nil, now: Date = Date()) {
        guard userInfo["type"] as? String == LocationAskContract.notificationType,
              let askId = BatteryAsker.nonEmpty(userInfo["askId"] as? String),
              let askerId = BatteryAsker.nonEmpty(userInfo["userId"] as? String) else { return nil }
        let displayName = BatteryAsker.nonEmpty(userInfo["senderDisplayName"] as? String) ?? BatteryAsker.nonEmpty(fallbackName)
        self.init(askId: askId, askedAt: now,
                  asker: LocationAsker(id: askerId, username: BatteryAsker.nonEmpty(userInfo["senderUsername"] as? String) ?? "",
                                       displayName: displayName,
                                       avatar: userInfo["senderAvatar"] as? String))
    }
}

/// `location:ask-answered` — AU DEMANDEUR : la réponse, et la position du sollicité s'il a dit Oui.
public struct LocationAskAnswered: Sendable, Equatable {
    public let askId: String
    public let userId: String
    public let answer: LocationAskAnswer
    public let position: LocationAskPosition?
    public let answeredAt: Date

    public init(askId: String, userId: String, answer: LocationAskAnswer, position: LocationAskPosition?,
                answeredAt: Date) {
        self.askId = askId
        self.userId = userId
        self.answer = answer
        self.position = answer == .yes ? position : nil
        self.answeredAt = answeredAt
    }
}

extension LocationAskAnswered: Decodable {
    private enum CodingKeys: String, CodingKey { case askId, userId, answer, position, answeredAt }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let userId = try c.decode(String.self, forKey: .userId).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "réponse sans auteur")
        }
        guard let answer = LocationAskAnswer(rawValue: try c.decode(String.self, forKey: .answer)) else {
            throw DecodingError.dataCorruptedError(forKey: .answer, in: c, debugDescription: "réponse inconnue")
        }
        let raw = (try? c.decodeIfPresent(String.self, forKey: .answeredAt)) ?? nil
        self.init(askId: ((try? c.decodeIfPresent(String.self, forKey: .askId)) ?? nil) ?? "",
                  userId: userId,
                  answer: answer,
                  position: (try? c.decodeIfPresent(LocationAskPosition.self, forKey: .position)) ?? nil,
                  answeredAt: raw.flatMap(WireDate.date(from:)) ?? Date())
    }
}

/// L'accusé de « Tu es où ? ». La même réponse part quand le sollicité a retiré sa position : pas d'oracle.
public enum LocationAskOutcome: Sendable, Equatable {
    case asked(askId: String, at: Date)
    /// Déjà demandé à cette personne il y a moins de 30 minutes.
    case tooSoon
    /// Sous Ami, bloqué, ou soi : l'action n'a pas lieu d'être.
    case forbidden
    case rateLimited
    /// La passerelle ne peut pas sceller la demande, ou ne sert pas encore la route.
    case unavailable
    case offline
    case failed

    static func refused(code: String?, statusCode: Int) -> LocationAskOutcome {
        switch code {
        case LocationAskErrorCode.tooSoon: return .tooSoon
        case LocationAskErrorCode.forbidden: return .forbidden
        case LocationAskErrorCode.rateLimited: return .rateLimited
        case LocationAskErrorCode.unavailable: return .unavailable
        default:
            switch statusCode {
            case 429: return .tooSoon
            case 403: return .forbidden
            case 404, 503: return .unavailable
            default: return .failed
            }
        }
    }
}

/// L'accusé d'une réponse Oui / Non.
public enum LocationAskAnswerOutcome: Sendable, Equatable {
    case answered(at: Date)
    /// Expirée, déjà répondue, ou pas la mienne — rien à rejouer.
    case gone
    /// La position jointe ne passe pas le schéma.
    case invalid
    case rateLimited
    case failed

    static func refused(code: String?, statusCode: Int) -> LocationAskAnswerOutcome {
        if LocationAskErrorCode.isGone(code) { return .gone }
        switch code {
        case LocationAskErrorCode.invalid: return .invalid
        case LocationAskErrorCode.rateLimited: return .rateLimited
        default: return statusCode == 410 ? .gone : .failed
        }
    }
}

/// Le corps de `location:ask` et de `POST /relations/:userId/location/ask` — `own` omis quand rien ne part.
struct LocationAskBody: Encodable, Sendable {
    let own: LocationAskPosition?

    private enum CodingKeys: String, CodingKey { case own }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(own, forKey: .own)
    }

    func socketPayload(userId: String) -> [String: Any] {
        var payload: [String: Any] = ["userId": userId]
        if let own { payload["own"] = own.wirePayload }
        return payload
    }
}

/// Le corps de `location:ask-answer` et de `POST /relations/location/asks/:askId/answer`. « Non » n'emporte rien.
struct LocationAskAnswerBody: Encodable, Sendable {
    let answer: LocationAskAnswer
    let position: LocationAskPosition?

    init(answer: LocationAskAnswer, position: LocationAskPosition?) {
        self.answer = answer
        self.position = answer == .yes ? position : nil
    }

    private enum CodingKeys: String, CodingKey { case answer, position }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(answer, forKey: .answer)
        try c.encodeIfPresent(position, forKey: .position)
    }

    func socketPayload(askId: String) -> [String: Any] {
        var payload: [String: Any] = ["askId": askId, "answer": answer.rawValue]
        if let position { payload["position"] = position.wirePayload }
        return payload
    }
}

// MARK: - La dernière position connue

/// `known[]` de `GET /relations/locations?include=known` : une position figée, datée, sans TTL — jusqu'à la
/// prochaine réponse. Distincte d'un partage en direct, qui l'emporte toujours.
public struct LocationKnownPosition: Sendable, Equatable, Identifiable {
    public let userId: String
    public let latitude: Double
    public let longitude: Double
    public let accuracy: Double?
    public let at: Date

    public var id: String { userId }

    public init(userId: String, latitude: Double, longitude: Double, accuracy: Double? = nil, at: Date) {
        self.userId = userId
        self.latitude = latitude
        self.longitude = longitude
        self.accuracy = accuracy
        self.at = at
    }

    /// La position qu'une réponse « Oui » vient d'apporter, à son instant de mesure.
    public init(userId: String, position: LocationAskPosition) {
        self.init(userId: userId, latitude: position.latitude, longitude: position.longitude,
                  accuracy: position.accuracy, at: position.measuredAt)
    }

    /// Les positions connues à montrer : jamais celle d'une personne déjà présente en direct (ou en fantôme).
    public static func shown(_ known: [LocationKnownPosition], excluding liveIds: Set<String>) -> [LocationKnownPosition] {
        known.filter { !liveIds.contains($0.userId) }
    }
}

extension LocationKnownPosition: Decodable {
    private enum CodingKeys: String, CodingKey { case userId, latitude, longitude, accuracy, at }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let userId = try c.decode(String.self, forKey: .userId).trimmingCharacters(in: .whitespacesAndNewlines)
        let latitude = try c.decode(Double.self, forKey: .latitude)
        let longitude = try c.decode(Double.self, forKey: .longitude)
        guard !userId.isEmpty, (-90...90).contains(latitude), (-180...180).contains(longitude),
              let at = WireDate.date(from: try c.decode(String.self, forKey: .at)) else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "position connue illisible")
        }
        self.init(userId: userId, latitude: latitude, longitude: longitude,
                  accuracy: (try? c.decodeIfPresent(Double.self, forKey: .accuracy)) ?? nil, at: at)
    }
}
