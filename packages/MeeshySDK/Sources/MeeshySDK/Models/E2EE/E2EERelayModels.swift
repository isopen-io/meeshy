import Combine
import Foundation

// Le contrat FIL du relais d'enveloppes libsignal (#3706, spec E2EE libsignal
// § 3.4 et § 4.3), miroir Swift de `packages/shared/types/e2ee-directory.ts`.
// Ces types vivent dans le cœur du SDK, et non dans `MeeshyE2EE`, parce que le
// transport les porte : la socket décode `e2ee:envelope`, le POST de message
// encode ses enveloppes, et le refus Sesame (409) se lit dans l'enveloppe
// d'erreur. Aucun ne porte de clé ni de clair : des identifiants d'appareil et
// des chiffrés opaques.

/// Les constantes du protocole sur le fil.
public enum E2EEWire {
    /// `encryptionProtocol` d'un envoi libsignal.
    public static let libsignalProtocol = "libsignal-v1"
    /// Le marqueur non vide posé dans `encryptedContent` : les gardes de la
    /// passerelle lisent la PRÉSENCE d'un chiffré, le chiffré voyage dans les enveloppes.
    public static let encryptedContentMarker = "libsignal-v1"
    /// Le littéral que la passerelle persiste dans `content` d'un message `e2ee`.
    public static let contentPlaceholder = "[Encrypted]"
    /// Le mode d'une conversation chiffrée de bout en bout, tel que la passerelle le normalise.
    public static let mode = "e2ee"
}

/// Les codes stables que la passerelle pose en `code` (`E2EE_ERROR_CODES`).
public enum E2EEErrorCode {
    public static let devicesMismatch = "E2EE_DEVICES_MISMATCH"
    public static let clientOutdated = "E2EE_CLIENT_OUTDATED"
    public static let deviceNotBound = "E2EE_DEVICE_NOT_BOUND"
    public static let deviceLimitReached = "E2EE_DEVICE_LIMIT_REACHED"
    public static let envelopesInvalid = "E2EE_ENVELOPES_INVALID"
    /// Un blob joint n'est pas (ou plus) à l'expéditeur, ou n'est pas opaque (#10789).
    public static let attachmentInvalid = "E2EE_ATTACHMENT_INVALID"
    public static let regimeChanged = "E2EE_REGIME_CHANGED"
    /// Le bout en bout ne se désactive pas (#12949).
    public static let irreversible = "E2EE_IRREVERSIBLE"
    /// La paire a déjà un tête-à-tête chiffré de bout en bout (#12966).
    public static let directAlreadyEndToEnd = "E2EE_DIRECT_ALREADY_END_TO_END"
    /// Le tête-à-tête n'a pas exactement deux membres inscrits (#12966).
    public static let directNotAPair = "E2EE_DIRECT_NOT_A_PAIR"
    /// Un membre n'a aucun appareil chiffrant actif (409, #20073) : la bascule
    /// ou la création d'un direct en bout en bout est refusée, rien n'est activé.
    /// La bascule nomme les membres (`withoutDeviceUserIds`), la création non.
    public static let participantWithoutDevice = "E2EE_PARTICIPANT_WITHOUT_DEVICE"
    /// Seul un membre actif de la conversation y envoie un signal chiffré (#13142).
    public static let signalForbidden = "E2EE_SIGNAL_FORBIDDEN"
    /// Une route de signal en clair (réaction, frappe, accusé, modification,
    /// suppression, vue unique, épinglage) refusée dans une conversation e2ee :
    /// le signal part chiffré par la route unique (#13142).
    public static let signalChannelRequired = "E2EE_SIGNAL_CHANNEL_REQUIRED"
    public static let identityRevoked = "E2EE_IDENTITY_REVOKED"
    public static let prekeyStockFull = "E2EE_PREKEY_STOCK_FULL"
    /// La place a changé d'occupant depuis la liste lue (409, #13033) : rien
    /// n'a été retiré, la liste se relit.
    public static let deviceChanged = "E2EE_DEVICE_CHANGED"
    /// La session de l'appareil à retirer n'a pas pu être fermée (503, #13013) :
    /// rien n'a été retiré, réessayer.
    public static let deviceSessionNotClosed = "E2EE_DEVICE_SESSION_NOT_CLOSED"
    /// Cette session a vu son appareil retiré par le propriétaire (403, #13013) :
    /// elle n'enrôle plus rien, il faut une nouvelle connexion.
    public static let sessionRetired = "E2EE_SESSION_RETIRED"

    /// Les codes que la passerelle sert sur l'ENVOI d'un message : ils se
    /// lisent sur toute adresse, comme le refus d'un clair (#11379).
    public static let relayRefusals: Set<String> = [devicesMismatch, clientOutdated, deviceNotBound, envelopesInvalid, regimeChanged]

    /// Les codes que la passerelle sert sur la bascule de régime et la
    /// création d'un tête-à-tête : ils se lisent sur toute adresse, faute de
    /// quoi l'écran ne voit qu'un 409 opaque (#20073).
    public static let regimeRefusals: Set<String> = [participantWithoutDevice, directAlreadyEndToEnd, directNotAPair]
}

/// Un appareil désigné par la passerelle (Sesame).
public struct E2EEDeviceRef: Codable, Hashable, Sendable {
    public let userId: String
    public let deviceId: UInt32

    public init(userId: String, deviceId: UInt32) {
        self.userId = userId
        self.deviceId = deviceId
    }
}

/// L'écart d'un 409 `E2EE_DEVICES_MISMATCH` (Sesame § 3) : des appareils
/// manquants, en trop, ou dont la génération (`registrationId`) a changé.
public struct E2EEDevicesMismatch: Codable, Equatable, Sendable, Error {
    public let missing: [E2EEDeviceRef]
    public let extra: [E2EEDeviceRef]
    public let stale: [E2EEDeviceRef]

    public init(missing: [E2EEDeviceRef] = [], extra: [E2EEDeviceRef] = [], stale: [E2EEDeviceRef] = []) {
        self.missing = missing
        self.extra = extra
        self.stale = stale
    }
}

/// Une enveloppe émise : le chiffré libsignal d'UN appareil destinataire.
public struct E2EEOutgoingEnvelope: Codable, Equatable, Sendable {
    public let userId: String
    public let deviceId: UInt32
    public let registrationId: UInt32
    /// 3 = `PreKeySignalMessage`, 2 = `SignalMessage`.
    public let type: Int
    /// Le chiffré, en base64.
    public let body: String

    public init(userId: String, deviceId: UInt32, registrationId: UInt32, type: Int, body: String) {
        self.userId = userId
        self.deviceId = deviceId
        self.registrationId = registrationId
        self.type = type
        self.body = body
    }
}

/// `encryptionMetadata` d'un envoi libsignal : le protocole, l'appareil émetteur
/// et l'époque du régime sous laquelle le message a été scellé (#12522) — une
/// époque périmée fait refuser l'envoi `E2EE_REGIME_CHANGED`. Absente, la
/// passerelle ne juge pas l'envoi sur elle.
public struct E2EEWireMetadata: Codable, Equatable, Sendable {
    public let `protocol`: String
    public let senderDeviceId: UInt32
    public let regimeEpoch: Int?

    public init(senderDeviceId: UInt32, regimeEpoch: Int? = nil) {
        self.protocol = E2EEWire.libsignalProtocol
        self.senderDeviceId = senderDeviceId
        self.regimeEpoch = regimeEpoch
    }
}

/// Une enveloppe servie à SON appareil. `recipientRegistrationId` dit pour quelle
/// génération de la place elle a été chiffrée (#12592) : une enveloppe qui n'est
/// pas pour la mienne ne s'ouvre pas, elle s'écarte.
public struct E2EEServedEnvelope: Codable, Equatable, Sendable {
    public let id: String
    public let messageId: String
    public let conversationId: String
    public let recipientRegistrationId: UInt32?
    public let senderUserId: String
    public let senderDeviceId: UInt32
    public let type: Int
    public let body: String
    public let createdAt: String

    public init(
        id: String, messageId: String, conversationId: String, recipientRegistrationId: UInt32?,
        senderUserId: String, senderDeviceId: UInt32, type: Int, body: String, createdAt: String
    ) {
        self.id = id
        self.messageId = messageId
        self.conversationId = conversationId
        self.recipientRegistrationId = recipientRegistrationId
        self.senderUserId = senderUserId
        self.senderDeviceId = senderDeviceId
        self.type = type
        self.body = body
        self.createdAt = createdAt
    }

    public func isAddressed(to registrationId: UInt32) -> Bool {
        recipientRegistrationId.map { $0 == registrationId } ?? true
    }
}

/// Le canal des enveloppes `e2ee:envelope` (#3707) que la socket de messages
/// reçoit pour CET appareil — la room de sa génération. Un canal à part plutôt
/// qu'un éditeur de plus sur le gestionnaire de socket : seul `MeeshyE2EE`, côté
/// app, l'écoute.
/// unchecked: `received` et `liveLocationPoints` sont des `PassthroughSubject` (sérialisent leurs propres envois) ;
/// aucune autre propriété mutable.
public final class E2EEEnvelopeChannel: @unchecked Sendable {
    public static let shared = E2EEEnvelopeChannel()
    public let received = PassthroughSubject<E2EEServedEnvelope, Never>()
    /// Les points de position en direct chiffrés (`e2ee:live-location-point`, #24660) : rien de rangé, rien d'acquitté.
    public let liveLocationPoints = PassthroughSubject<E2EELiveLocationPointServed, Never>()

    public init() {}
}

public extension MeeshyError {
    /// Le code E2EE stable d'un refus de la passerelle, quelle que soit la
    /// forme que le transport lui a donnée (refus typé, ou 403 dont le corps
    /// porte le code).
    var e2eeCode: String? {
        switch self {
        case .rejected(let rejection):
            return rejection.code.flatMap { $0.hasPrefix("E2EE_") ? $0 : nil }
        case .forbidden(_, let body):
            guard let body, let envelope = try? JSONDecoder().decode(E2EECodeEnvelope.self, from: body) else { return nil }
            return envelope.code.flatMap { $0.hasPrefix("E2EE_") ? $0 : nil }
        default:
            return nil
        }
    }
}

private struct E2EECodeEnvelope: Decodable {
    let code: String?
}
