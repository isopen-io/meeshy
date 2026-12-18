import Foundation

// « TU AS LA CHARGE ? » — la lecture Swift de la demande VISIBLE de `packages/shared/types/battery.ts` (bas du fichier,
// `batteryAsk*`) et de `battery-constants.ts` (`BATTERY_ASK_*`). Spec : « ville des publications et Tu as la charge ? », § 2.
//
// Le demandeur est NOMMÉ et joint son propre niveau (`own`) ; le destinataire répond OUI ou NON, et les deux réponses
// envoient son niveau UNE fois. Fermer la notification ou la modale n'envoie rien. Les charges DESCENDANTES tolèrent un
// champ inconnu ou illisible (un client plus ancien que le serveur ne casse pas) ; les charges MONTANTES sont bornées
// ici, parce que le schéma serveur est strict.

public extension BatteryContract {
    /// `BATTERY_ASK_NOTIFICATION_TYPE`.
    static let askNotificationType = "device_battery_ask"
    /// `BATTERY_ASK_NOTIFICATION_CATEGORY` — la catégorie APNs aux actions Oui / Non.
    static let askNotificationCategory = "MEESHY_BATTERY_ASK"
    /// `BATTERY_ASK_TTL_SECONDS` : passé ce délai, la demande n'existe plus côté serveur.
    static let askTtl: TimeInterval = 15 * 60
}

public extension BatteryErrorCode {
    /// `BATTERY_ASK_GONE` (410) : la demande a expiré, a déjà été répondue, ou n'est pas la mienne.
    static let askGone = "BATTERY_ASK_GONE"
}

/// `BATTERY_ASK_ANSWERS`.
public enum BatteryAskAnswer: String, Sendable, Equatable, CaseIterable, Codable {
    case yes
    case no
}

/// `BatteryAskBattery` — un niveau joint à une demande ou à une réponse : ni phase, ni épisode.
public struct BatteryAskBattery: Sendable, Equatable {
    public let level: Int
    public let charging: Bool
    public let measuredAt: Date

    public init(level: Int, charging: Bool, measuredAt: Date) {
        self.level = BatteryPercent.clamped(level)
        self.charging = charging
        self.measuredAt = measuredAt
    }

    /// Le niveau joint, rangé comme un état servi : c'est ce que les avatars savent peindre. La phase est déduite du
    /// niveau joint — jamais un épisode inventé : `low` ne dit ici que « ni en charge, ni critique ».
    public func readerState(of userId: String) -> BatteryReaderState {
        let phase: BatteryServedPhase
        if charging {
            phase = .charging
        } else if level <= BatteryContract.criticalThreshold {
            phase = .critical
        } else {
            phase = .low
        }
        return BatteryReaderState(userId: userId, phase: phase, level: level, charging: charging, lowPower: false,
                                  measuredAt: measuredAt)
    }
}

extension BatteryAskBattery: Decodable {
    private enum CodingKeys: String, CodingKey { case level, charging, measuredAt }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let raw = (try? c.decodeIfPresent(String.self, forKey: .measuredAt)) ?? nil
        self.init(level: try c.decode(Int.self, forKey: .level),
                  charging: (try? c.decodeIfPresent(Bool.self, forKey: .charging)) ?? false,
                  measuredAt: raw.flatMap(WireDate.date(from:)) ?? Date())
    }
}

/// `BatteryAsker` — qui demande : de quoi le nommer et le montrer, rien d'autre.
public struct BatteryAsker: Sendable, Equatable {
    public let id: String
    public let username: String
    public let displayName: String?
    public let avatar: String?
    /// Le contour équipé quand la charge le sert (« Tu es où ? », #23237) ; `nil` sinon, et l'écran le prend alors
    /// dans le cache des personnes.
    public let profileDecor: ServedProfileDecor?

    public init(id: String, username: String, displayName: String? = nil, avatar: String? = nil, profileDecor: ServedProfileDecor? = nil) {
        self.id = id
        self.username = username
        self.displayName = BatteryAsker.nonEmpty(displayName)
        self.avatar = BatteryAsker.nonEmpty(avatar)
        self.profileDecor = profileDecor
    }

    /// Le nom à dire : le nom affiché, sinon le pseudonyme.
    public var name: String { displayName ?? username }

    static func nonEmpty(_ value: String?) -> String? {
        guard let text = value?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
        return text
    }
}

extension BatteryAsker: ProfileDecorWearer {}

extension BatteryAsker: Decodable {
    private enum CodingKeys: String, CodingKey { case id, username, displayName, avatar, profileDecor }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let id = try c.decode(String.self, forKey: .id).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !id.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .id, in: c, debugDescription: "demandeur sans id")
        }
        let username = ((try? c.decodeIfPresent(String.self, forKey: .username)) ?? nil)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let displayName = (try? c.decodeIfPresent(String.self, forKey: .displayName)) ?? nil
        guard !username.isEmpty || BatteryAsker.nonEmpty(displayName) != nil else {
            throw DecodingError.dataCorruptedError(forKey: .username, in: c, debugDescription: "demandeur sans nom")
        }
        self.init(id: id, username: username, displayName: displayName,
                  avatar: (try? c.decodeIfPresent(String.self, forKey: .avatar)) ?? nil,
                  profileDecor: (try? c.decodeIfPresent(ServedProfileDecor.self, forKey: .profileDecor)) ?? nil)
    }
}

/// `battery:asked` — À MOI : X demande si j'ai la charge. `askerBattery` est nul quand X n'a rien joint ; illisible,
/// il vaut nul aussi (la demande reste lisible).
public struct BatteryAsked: Sendable, Equatable, Identifiable {
    public let askId: String
    public let askedAt: Date
    public let asker: BatteryAsker
    public let askerBattery: BatteryAskBattery?

    public var id: String { askId }

    public init(askId: String, askedAt: Date, asker: BatteryAsker, askerBattery: BatteryAskBattery? = nil) {
        self.askId = askId
        self.askedAt = askedAt
        self.asker = asker
        self.askerBattery = askerBattery
    }

    /// Au-delà du TTL du contrat, la demande n'existe plus : répondre rendrait `BATTERY_ASK_GONE`.
    public func isExpired(at now: Date) -> Bool {
        now.timeIntervalSince(askedAt) > BatteryContract.askTtl
    }
}

extension BatteryAsked: Decodable {
    private enum CodingKeys: String, CodingKey { case askId, askedAt, asker, askerBattery }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let askId = try c.decode(String.self, forKey: .askId).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !askId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .askId, in: c, debugDescription: "demande sans id")
        }
        let raw = (try? c.decodeIfPresent(String.self, forKey: .askedAt)) ?? nil
        self.init(askId: askId,
                  askedAt: raw.flatMap(WireDate.date(from:)) ?? Date(),
                  asker: try c.decode(BatteryAsker.self, forKey: .asker),
                  askerBattery: (try? c.decodeIfPresent(BatteryAskBattery.self, forKey: .askerBattery)) ?? nil)
    }
}

extension BatteryAsked {

    /// La notification `device_battery_ask` lue comme l'événement de socket. Ses clés (`askId`, `userId` — le
    /// demandeur —, `askerLevel`, `askerCharging`) voyagent en chaînes (`batteryAskPushFields`), l'identité du
    /// demandeur dans `senderDisplayName` / `senderUsername` / `senderAvatar` (vides en mode privé : le titre de la
    /// notification nomme alors à leur place). `nil` sans `askId` ni demandeur : rien à quoi répondre.
    public init?(pushUserInfo userInfo: [AnyHashable: Any], fallbackName: String? = nil, now: Date = Date()) {
        guard userInfo["type"] as? String == BatteryContract.askNotificationType,
              let askId = Self.text(userInfo["askId"]), let askerId = Self.text(userInfo["userId"]) else { return nil }
        let displayName = Self.text(userInfo["senderDisplayName"]) ?? Self.text(fallbackName)
        let username = Self.text(userInfo["senderUsername"]) ?? ""
        let battery = Self.integer(userInfo["askerLevel"]).map { level in
            BatteryAskBattery(level: level, charging: Self.boolean(userInfo["askerCharging"]), measuredAt: now)
        }
        self.init(askId: askId, askedAt: now,
                  asker: BatteryAsker(id: askerId, username: username, displayName: displayName,
                                      avatar: Self.text(userInfo["senderAvatar"])),
                  askerBattery: battery)
    }

    private static func text(_ raw: Any?) -> String? {
        BatteryAsker.nonEmpty(raw as? String)
    }

    private static func integer(_ raw: Any?) -> Int? {
        if let number = raw as? NSNumber { return number.intValue }
        guard let text = text(raw) else { return nil }
        return Int(text)
    }

    private static func boolean(_ raw: Any?) -> Bool {
        if let flag = raw as? Bool { return flag }
        return text(raw)?.lowercased() == "true"
    }
}

extension BatteryAsked {

    /// La ligne `device_battery_ask` de la liste des notifications (ou sa forme socket) lue comme une demande :
    /// `metadata.askId`, `metadata.userId` (le demandeur, sinon l'acteur), `metadata.level` / `metadata.charging` (son
    /// niveau joint), l'acteur pour le nommer, `createdAt` pour l'heure de la demande. `nil` sans `askId` ni
    /// demandeur : la ligne retombe alors sur la fiche du demandeur.
    public init?(notification: APINotification, now: Date = Date()) {
        guard notification.type == BatteryContract.askNotificationType,
              let askId = BatteryAsker.nonEmpty(notification.metadata?.askId),
              let askerId = BatteryAsker.nonEmpty(notification.metadata?.userId) ?? BatteryAsker.nonEmpty(notification.actor?.id)
        else { return nil }
        let actor = notification.actor?.id == askerId ? notification.actor : nil
        let askedAt = WireDate.date(from: notification.createdAt) ?? now
        let battery = notification.metadata?.level.map { level in
            BatteryAskBattery(level: level, charging: notification.metadata?.charging ?? false, measuredAt: askedAt)
        }
        self.init(askId: askId, askedAt: askedAt,
                  asker: BatteryAsker(id: askerId, username: actor?.username ?? "", displayName: actor?.displayName,
                                      avatar: actor?.avatar),
                  askerBattery: battery)
    }
}

/// `battery:ask-answered` — AU DEMANDEUR : la réponse, et le niveau du destinataire — une seule fois.
public struct BatteryAskAnswered: Sendable, Equatable {
    public let askId: String
    public let userId: String
    public let answer: BatteryAskAnswer
    public let battery: BatteryAskBattery
    public let answeredAt: Date

    public init(askId: String, userId: String, answer: BatteryAskAnswer, battery: BatteryAskBattery, answeredAt: Date) {
        self.askId = askId
        self.userId = userId
        self.answer = answer
        self.battery = battery
        self.answeredAt = answeredAt
    }
}

extension BatteryAskAnswered: Decodable {
    private enum CodingKeys: String, CodingKey { case askId, userId, answer, battery, answeredAt }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let userId = try c.decode(String.self, forKey: .userId).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "réponse sans auteur")
        }
        guard let answer = BatteryAskAnswer(rawValue: try c.decode(String.self, forKey: .answer)) else {
            throw DecodingError.dataCorruptedError(forKey: .answer, in: c, debugDescription: "réponse inconnue")
        }
        let raw = (try? c.decodeIfPresent(String.self, forKey: .answeredAt)) ?? nil
        self.init(askId: ((try? c.decodeIfPresent(String.self, forKey: .askId)) ?? nil) ?? "",
                  userId: userId,
                  answer: answer,
                  battery: try c.decode(BatteryAskBattery.self, forKey: .battery),
                  answeredAt: raw.flatMap(WireDate.date(from:)) ?? Date())
    }
}

/// L'accusé de « Tu as la charge ? ». La même réponse part quand le destinataire a exclu le demandeur : pas d'oracle.
public enum BatteryAskOutcome: Sendable, Equatable {
    case asked(askId: String, at: Date)
    /// `BATTERY_PULL_TOO_SOON` : déjà demandé il y a moins de 5 minutes pour cette paire.
    case tooSoon
    /// `BATTERY_PULL_FORBIDDEN` : sous Sang, bloqué, ou soi.
    case forbidden
    case rateLimited
    case failed
}

/// L'accusé d'une réponse Oui / Non.
public enum BatteryAskAnswerOutcome: Sendable, Equatable {
    case answered(at: Date)
    /// `BATTERY_ASK_GONE` : expirée, déjà répondue, ou pas la mienne — rien à rejouer.
    case gone
    /// `BATTERY_INVALID` : le relevé joint ne passe pas le schéma.
    case invalid
    case rateLimited
    case failed
}

extension BatteryAskOutcome {
    /// Le refus de la demande, lu par son code ; un 403 sans code reste un refus de droit.
    static func refused(code: String?, statusCode: Int) -> BatteryAskOutcome {
        switch code {
        case BatteryErrorCode.pullTooSoon: return .tooSoon
        case BatteryErrorCode.pullForbidden: return .forbidden
        case BatteryErrorCode.rateLimited: return .rateLimited
        default: return statusCode == 403 ? .forbidden : .failed
        }
    }
}

extension BatteryAskAnswerOutcome {
    /// Le refus d'une réponse, lu par son code ; un 410 sans code reste une demande disparue.
    static func refused(code: String?, statusCode: Int) -> BatteryAskAnswerOutcome {
        switch code {
        case BatteryErrorCode.askGone: return .gone
        case BatteryErrorCode.invalid: return .invalid
        case BatteryErrorCode.rateLimited: return .rateLimited
        default: return statusCode == 410 ? .gone : .failed
        }
    }
}

/// Le corps de `battery:ask` et de `POST /relations/:userId/battery/ask` — `own` omis quand rien n'est lisible.
struct BatteryAskBody: Encodable, Sendable {
    let own: BatteryReport?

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

/// Le corps de `battery:ask-answer` et de `POST /relations/battery/asks/:askId/answer`.
struct BatteryAskAnswerBody: Encodable, Sendable {
    let answer: BatteryAskAnswer
    let report: BatteryReport

    func socketPayload(askId: String) -> [String: Any] {
        ["askId": askId, "answer": answer.rawValue, "report": report.wirePayload]
    }
}
