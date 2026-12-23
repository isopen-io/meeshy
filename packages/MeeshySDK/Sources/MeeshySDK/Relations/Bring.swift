import Foundation

// LE BRING (#13936, décision porteur D-3, #13945) — un son FORCÉ sur le téléphone de l'autre, pour
// l'urgence extrême. Le contrat est `packages/shared/types/bring.ts` ; ce fichier en est la lecture Swift. Le client
// ne recalcule AUCUNE règle (niveau, quota, blocage, service coupé) : il lit ce que la passerelle sert.

/// La fenêtre pendant laquelle un Bring sonne au plus (`BRING_RING_WINDOW_MS`). Aucun événement n'annonce
/// l'expiration : chaque client cesse de sonner à `expiresAt`.
public enum BringContract {
    public static let ringWindow: TimeInterval = 120
    /// `data.type` des pushes du Bring (`BRING_PUSH_TYPES`).
    public static let ringPushType = "bring"
    public static let stoppedPushType = "bring_stopped"
}

/// `GET /bring/:userId` — le bouton existe-t-il, et combien en reste-t-il aujourd'hui ? `available == false` ⇒ le
/// bouton DISPARAÎT, sans raison. `perDay` / `remainingToday` `nil` = illimité.
public struct BringAvailability: Decodable, Sendable, Equatable {
    public let userId: String
    public let available: Bool
    public let perDay: Int?
    public let remainingToday: Int?
    public let resetsAt: String?

    public init(userId: String, available: Bool, perDay: Int?, remainingToday: Int?, resetsAt: String? = nil) {
        self.userId = userId
        self.available = available
        self.perDay = perDay
        self.remainingToday = remainingToday
        self.resetsAt = resetsAt
    }

    /// La même disponibilité, recomptée par la réponse d'un envoi (sans relire).
    public func counted(perDay: Int?, remainingToday: Int?) -> BringAvailability {
        BringAvailability(userId: userId, available: available, perDay: perDay, remainingToday: remainingToday, resetsAt: resetsAt)
    }

    /// Le bouton n'est plus offert : refus servi après coup (blocage, service coupé, lien baissé).
    public var withdrawn: BringAvailability {
        BringAvailability(userId: userId, available: false, perDay: perDay, remainingToday: 0, resetsAt: resetsAt)
    }

    public var isExhausted: Bool { remainingToday == 0 }
}

/// `POST /bring/:userId` (201, ou 200 + le MÊME Bring s'il sonne déjà).
public struct BringSent: Decodable, Sendable, Equatable {
    public let bringId: String
    public let toUserId: String
    public let sentAt: String
    public let expiresAt: String
    public let perDay: Int?
    public let remainingToday: Int?

    public init(bringId: String, toUserId: String, sentAt: String, expiresAt: String, perDay: Int?, remainingToday: Int?) {
        self.bringId = bringId
        self.toUserId = toUserId
        self.sentAt = sentAt
        self.expiresAt = expiresAt
        self.perDay = perDay
        self.remainingToday = remainingToday
    }
}

/// Le message prêt qu'un Bring porte, facultatif (#26042). Seul l'identifiant voyage : la phrase s'écrit dans la langue
/// de celui qui la lit. Un identifiant qu'un serveur plus récent ajouterait se lit `nil`, et le Bring sonne.
public enum BringMessage: String, Sendable, Equatable, CaseIterable {
    case callMe = "call_me"
    case needHelp = "need_help"
    case whereAreYou = "where_are_you"
}

/// `bring:ring` (socket, chez le destinataire seulement) — ou le push `bring`, ramené à la même forme. Aucun nom ne
/// voyage sur le socket : l'écran l'hydrate par ses caches.
public struct BringRing: Decodable, Sendable, Equatable {
    public let bringId: String
    public let fromUserId: String
    public let toUserId: String
    public let sentAt: String
    public let expiresAt: String
    public let message: BringMessage?

    public init(bringId: String, fromUserId: String, toUserId: String, sentAt: String, expiresAt: String, message: BringMessage? = nil) {
        self.bringId = bringId
        self.fromUserId = fromUserId
        self.toUserId = toUserId
        self.sentAt = sentAt
        self.expiresAt = expiresAt
        self.message = message
    }

    private enum CodingKeys: String, CodingKey { case bringId, fromUserId, toUserId, sentAt, expiresAt, message }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        bringId = try c.decode(String.self, forKey: .bringId)
        fromUserId = try c.decode(String.self, forKey: .fromUserId)
        toUserId = try c.decode(String.self, forKey: .toUserId)
        sentAt = try c.decode(String.self, forKey: .sentAt)
        expiresAt = try c.decode(String.self, forKey: .expiresAt)
        let rawMessage = (try? c.decodeIfPresent(String.self, forKey: .message)) ?? nil
        message = rawMessage.flatMap(BringMessage.init(rawValue:))
    }

    /// Le push `bring` (`BringPushData`) : `data.type == "bring"` et les cinq champs du Bring. Un autre push ⇒ `nil`.
    public init?(push userInfo: [AnyHashable: Any]) {
        guard userInfo["type"] as? String == BringContract.ringPushType,
              let bringId = userInfo["bringId"] as? String,
              let fromUserId = userInfo["fromUserId"] as? String,
              let sentAt = userInfo["sentAt"] as? String,
              let expiresAt = userInfo["expiresAt"] as? String else { return nil }
        self.init(
            bringId: bringId, fromUserId: fromUserId, toUserId: "", sentAt: sentAt, expiresAt: expiresAt,
            message: (userInfo["message"] as? String).flatMap(BringMessage.init(rawValue:))
        )
    }

    /// L'échéance servie ; illisible ⇒ la fenêtre du contrat depuis `now`, jamais une sonnerie sans fin.
    public func deadline(now: Date) -> Date {
        BringInstant.parse(expiresAt) ?? now.addingTimeInterval(BringContract.ringWindow)
    }
}

/// Qui a arrêté. Aucune raison ne dit « bloqué » : un blocage ne s'annonce jamais au bloqué. Une raison qu'un serveur
/// plus récent ajouterait se lit `nil`.
public enum BringStopReason: String, Sendable, Equatable {
    case recipient
    case sender
}

/// Ce que le destinataire répond en arrêtant (#26023, #26042, #26050), dans l'ordre où l'écran le propose. Une réponse qu'un
/// serveur plus récent ajouterait se lit `nil`, comme son absence.
public enum BringStopReply: String, Sendable, Equatable, CaseIterable {
    case ok
    case available
    case coming
    case operational
    case yoBro = "yo_bro"
    case yoSis = "yo_sis"
    case yep
    case callYouBack = "call_you_back"
    case fiveMinutes = "five_minutes"
    case notNow = "not_now"
    case callMe = "call_me"
    case whereAreYou = "where_are_you"
}

/// `bring:stopped` (socket, chez les DEUX) — ou le push `bring_stopped`.
public struct BringStopped: Decodable, Sendable, Equatable {
    public let bringId: String
    public let fromUserId: String?
    public let toUserId: String?
    public let reason: BringStopReason?
    public let reply: BringStopReply?

    public init(bringId: String, fromUserId: String?, toUserId: String?, reason: BringStopReason?, reply: BringStopReply? = nil) {
        self.bringId = bringId
        self.fromUserId = fromUserId
        self.toUserId = toUserId
        self.reason = reason
        self.reply = reply
    }

    private enum CodingKeys: String, CodingKey { case bringId, fromUserId, toUserId, reason, reply }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        bringId = try c.decode(String.self, forKey: .bringId)
        fromUserId = (try? c.decodeIfPresent(String.self, forKey: .fromUserId)) ?? nil
        toUserId = (try? c.decodeIfPresent(String.self, forKey: .toUserId)) ?? nil
        let raw = (try? c.decodeIfPresent(String.self, forKey: .reason)) ?? nil
        reason = raw.flatMap(BringStopReason.init(rawValue:))
        let rawReply = (try? c.decodeIfPresent(String.self, forKey: .reply)) ?? nil
        reply = rawReply.flatMap(BringStopReply.init(rawValue:))
    }

    /// Le push `bring_stopped`. Un autre push ⇒ `nil`.
    public init?(push userInfo: [AnyHashable: Any]) {
        guard userInfo["type"] as? String == BringContract.stoppedPushType,
              let bringId = userInfo["bringId"] as? String else { return nil }
        self.init(
            bringId: bringId,
            fromUserId: nil,
            toUserId: nil,
            reason: (userInfo["reason"] as? String).flatMap(BringStopReason.init(rawValue:)),
            reply: (userInfo["reply"] as? String).flatMap(BringStopReply.init(rawValue:))
        )
    }
}

/// Ce que l'envoi d'un Bring a donné, rangé par ce que l'écran en DIT. Le client ne distingue pas un blocage d'un
/// lien trop bas : `gone` fait disparaître le bouton, sans raison.
public enum BringSendOutcome: Sendable, Equatable {
    case sent(BringSent)
    /// 403 — sous Ami, blocage, service coupé : le bouton disparaît.
    case gone
    /// 429 — « Plus de Bring aujourd'hui vers X ».
    case quota
    /// Pas de réseau.
    case offline
    /// 404 `BRING_CANCELLED` (#23953) — un arrêt a devancé la sonnerie : l'expéditeur vient d'annuler, rien à dire.
    case cancelled
    /// Tout le reste (503, panne) : réessayer.
    case failed

    /// Le code servi quand un arrêt devance la sonnerie (`BRING_ERROR_CODES.CANCELLED`).
    public static let cancelledCode = "BRING_CANCELLED"

    public static func from(_ error: Error) -> BringSendOutcome {
        if let urlError = error as? URLError {
            return urlError.code == .notConnectedToInternet ? .offline : .failed
        }
        guard let meeshyError = error as? MeeshyError else { return .failed }
        switch meeshyError {
        case .forbidden: return .gone
        case .rejected(let rejection) where rejection.code == cancelledCode: return .cancelled
        case .server(let statusCode, _) where statusCode == 429: return .quota
        case .network: return .offline
        default: return .failed
        }
    }
}

/// `GET|PUT /relations/:userId/settings` — les réglages que JE pose pour l'autre. Deux familles sont lues : les
/// préférences de RÉCEPTION (`bringBlocked`, #13936 ; `talkieBlocked`, #13935 ; `togetherBlocked`, #17023), ouvertes par défaut, et les partages
/// de MON écoute (`listeningCategoryShared`, accordé dès Proche ; `listeningTitleShared`, accordé au rituel du Sang),
/// REFUSÉS par défaut (#16803). Un champ absent (serveur plus ancien) vaut sa valeur par défaut.
///
/// Les ABONNEMENTS (#19433, serveur #19434) n'ont pas de défaut côté client : `nil` = le serveur ne les sert pas
/// encore, et l'écran ne montre pas l'interrupteur — jamais un état inventé. Il en va de même de
/// `bloodLocationMuted` (#19479, serveur #19454) : ne plus recevoir la position continue d'un Sang.
public struct RelationPersonSettings: Decodable, Sendable, Equatable {
    public let userId: String
    public let bringBlocked: Bool
    public let talkieBlocked: Bool
    /// Couper les invitations « regarder ou écouter ensemble » de CETTE personne (#17023, #17988).
    public let togetherBlocked: Bool
    public let listeningCategoryShared: Bool
    public let listeningTitleShared: Bool
    /// Être prévenu des nouveautés de CETTE personne, en exception au cran par cercle (#14062) ; `nil` = non servi.
    public let newsNotify: Bool?
    /// Ne plus recevoir la position continue de CE Sang ; `nil` = non servi, et la sortie n'existe pas.
    public let bloodLocationMuted: Bool?
    /// Ce que le serveur dit du verrou du Sang (#20361) : `lockedByLevel`, `bloodBundleAccepted`, `ritualSharesLocked`
    /// — tous `nil` d'un serveur d'avant, et le verrou n'existe pas.
    public let bloodLock: RelationBloodLock
    public let bloodBundleAccepted: Bool?

    public init(userId: String, bringBlocked: Bool, talkieBlocked: Bool = false, togetherBlocked: Bool = false,
                listeningCategoryShared: Bool = false, listeningTitleShared: Bool = false, newsNotify: Bool? = nil,
                bloodLocationMuted: Bool? = nil, bloodLock: RelationBloodLock = .open, bloodBundleAccepted: Bool? = nil) {
        self.userId = userId
        self.bringBlocked = bringBlocked
        self.talkieBlocked = talkieBlocked
        self.togetherBlocked = togetherBlocked
        self.listeningCategoryShared = listeningCategoryShared
        self.listeningTitleShared = listeningTitleShared
        self.newsNotify = newsNotify
        self.bloodLocationMuted = bloodLocationMuted
        self.bloodLock = bloodLock
        self.bloodBundleAccepted = bloodBundleAccepted
    }

    private enum CodingKeys: String, CodingKey {
        case userId, bringBlocked, talkieBlocked, togetherBlocked, listeningCategoryShared, listeningTitleShared, newsNotify, bloodLocationMuted
        case lockedByLevel, bloodBundleAccepted, ritualSharesLocked
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        userId = try c.decode(String.self, forKey: .userId)
        bringBlocked = (try? c.decodeIfPresent(Bool.self, forKey: .bringBlocked)) ?? false
        talkieBlocked = (try? c.decodeIfPresent(Bool.self, forKey: .talkieBlocked)) ?? false
        togetherBlocked = (try? c.decodeIfPresent(Bool.self, forKey: .togetherBlocked)) ?? false
        listeningCategoryShared = (try? c.decodeIfPresent(Bool.self, forKey: .listeningCategoryShared)) ?? false
        listeningTitleShared = (try? c.decodeIfPresent(Bool.self, forKey: .listeningTitleShared)) ?? false
        newsNotify = try? c.decodeIfPresent(Bool.self, forKey: .newsNotify)
        bloodLocationMuted = try? c.decodeIfPresent(Bool.self, forKey: .bloodLocationMuted)
        bloodLock = RelationBloodLock(lockedByLevel: try? c.decodeIfPresent(Bool.self, forKey: .lockedByLevel),
                                      ritualSharesLocked: try? c.decodeIfPresent(Bool.self, forKey: .ritualSharesLocked))
        bloodBundleAccepted = try? c.decodeIfPresent(Bool.self, forKey: .bloodBundleAccepted)
    }

    /// L'abonnement servi, ou `nil` quand le serveur ne le sert pas.
    public func isSubscribed(_ subscription: RelationSubscription) -> Bool? {
        switch subscription {
        case .news: return newsNotify
        }
    }

    public func isBlocked(_ setting: RelationReceptionSetting) -> Bool {
        switch setting {
        case .bring: return bringBlocked
        case .talkie: return talkieBlocked
        case .together: return togetherBlocked
        case .bloodLocation: return bloodLocationMuted ?? false
        }
    }

    /// Le serveur sert-il cette préférence ? Bring, talkie et « ensemble », toujours ; la position d'un Sang, depuis #19454.
    public func isServed(_ setting: RelationReceptionSetting) -> Bool {
        switch setting {
        case .bring, .talkie, .together: return true
        case .bloodLocation: return bloodLocationMuted != nil
        }
    }

    public func isGranted(_ grant: RelationShareGrant) -> Bool {
        switch grant {
        case .listeningCategory: return listeningCategoryShared
        }
    }
}

/// Un partage de MON activité que J'ACCORDE à une personne, hors rituel : refusé par défaut, accordé et retiré ici, un
/// geste, sans que l'autre en soit prévenu (#16803). `rawValue` est le champ du corps de
/// `PUT /relations/:userId/settings`, écrit seul (corps strict). Le titre de l'écoute n'y figure pas : il ne s'accorde
/// qu'au rituel du Sang.
public enum RelationShareGrant: String, Sendable, Equatable, CaseIterable {
    case listeningCategory = "listeningCategoryShared"
}

/// Un ABONNEMENT que je pose pour une personne (#19433) : être prévenu de ce qu'elle fait, en exception au cran par
/// cercle. `rawValue` est le champ du corps de `PUT /relations/:userId/settings`, écrit seul (corps strict) ; il ne
/// s'écrit que si le serveur l'a servi.
public enum RelationSubscription: String, Sendable, Equatable, CaseIterable {
    case news = "newsNotify"
}

/// Une préférence de RÉCEPTION posée pour une personne : ouverte par défaut, coupée par un blocage que l'autre ne
/// voit pas. `rawValue` est le champ du corps de `PUT /relations/:userId/settings`, écrit seul (corps strict).
public enum RelationReceptionSetting: String, Sendable, Equatable, CaseIterable {
    case bring = "bringBlocked"
    case talkie = "talkieBlocked"
    /// Couper les invitations « regarder ou écouter ensemble » (#17023, #17988).
    case together = "togetherBlocked"
    /// Ne plus recevoir la position continue d'un Sang (#19479, serveur #19454) ; écrit seulement si servi.
    case bloodLocation = "bloodLocationMuted"
}

/// Les instants ISO 8601 du contrat, avec ou sans millisecondes.
public enum BringInstant {
    public static func parse(_ value: String) -> Date? {
        WireDate.date(from: value)
    }
}
