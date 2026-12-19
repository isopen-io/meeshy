import Foundation

/// Ce que la passerelle a servi À CÔTÉ d'un clair, que le clair doit confirmer : la conversation de l'événement et
/// l'appareil que libsignal a authentifié (l'enveloppe par paire), ou l'auteur LIÉ à la distribution par sa clé
/// d'époque (le canal des points) — jamais l'émetteur que la passerelle déclare.
public struct E2EELiveLocationOrigin: Hashable, Sendable {
    public let conversationId: String
    public let senderUserId: String
    public let senderDeviceId: UInt32

    public init(conversationId: String, senderUserId: String, senderDeviceId: UInt32) {
        self.conversationId = conversationId
        self.senderUserId = senderUserId
        self.senderDeviceId = senderDeviceId
    }
}

/// Le verdict de l'ouverture ORDINAIRE, quand le clair n'est pas un signal de position en direct à sa place : c'est
/// elle qui en décide (`E2EEEnvelopeOpener`), jamais ce lecteur.
public enum E2EEOrdinaryOpening: Equatable, Sendable {
    /// Un message (`v`) : le lecteur de contenu le juge.
    case message
    /// Un signal d'un autre genre, à sa place.
    case signal(E2EESignal)
    /// Un signal d'une version future : gardé pour la mise à jour.
    case futureVersion(Int)
    /// Un signal illisible : mal formé, version invalide, en-tête hors contrat.
    case unreadable
    case misattributedConversation
    case misattributedAuthor
}

public enum E2EELiveLocationOpening: Equatable, Sendable {
    case admitted(E2EELiveLocationSignal)
    /// Un point, un arrêt ou une clé hors contrat : réglé, jamais affiché ni lié.
    case invalidFields
    /// Tout le reste : l'ouverture ordinaire en décide.
    case other(E2EEOrdinaryOpening)
}

public enum E2EEPairwiseLiveLocationOpening: Equatable, Sendable {
    case stop(E2EELiveLocationStop)
    case key(E2EELiveLocationKey)
    /// Un point arrivé par une enveloppe par paire : il ne voyage que par la Sender Key. Réglé, jamais affiché.
    case wrongChannel
    case invalidFields
    case other(E2EEOrdinaryOpening)
}

public enum E2EESealedLiveLocationPointRefusal: Equatable, Sendable {
    /// Un clair qui n'a pas exactement la taille du palier : l'émetteur ne l'a pas rempli.
    case notPadded
    /// Un arrêt ou une clé arrivés par la Sender Key : ces genres voyagent par paire.
    case notAPoint
    case invalidFields
    case other(E2EEOrdinaryOpening)
}

public enum E2EESealedLiveLocationPointOpening: Equatable, Sendable {
    case admitted(E2EELiveLocationPoint)
    case refused(E2EESealedLiveLocationPointRefusal)
}

/// LE LECTEUR des signaux de position en direct (#24660), miroir de `openE2EELiveLocationSignal`,
/// `openPairwiseE2EELiveLocationSignal` et `openSealedE2EELiveLocationPoint`.
///
/// L'ouverture ordinaire juge d'abord la forme, la version, la conversation et l'auteur (`E2EEPayloadKind`,
/// `E2EESignal.decoded`, `belongs`, `isAuthored`) ; seul un signal admis d'un genre de ce module est relu, puis jugé
/// contre son contrat. Un clair qui répète une clé est refusé (`E2EEJSONDuplicateKeys`).
public enum E2EELiveLocationReader {

    /// Le contrat seul, sans canal.
    public static func open(_ plaintext: Data, from origin: E2EELiveLocationOrigin) -> E2EELiveLocationOpening {
        if let ordinary = ordinaryOpening(plaintext, from: origin) { return .other(ordinary) }
        guard !E2EEJSONDuplicateKeys.appear(in: plaintext),
              let signal = E2EELiveLocationWire.signal(from: plaintext), signal.holdsContract else {
            return .invalidFields
        }
        return .admitted(signal)
    }

    /// L'entrée du canal par paire : l'arrêt et la clé y sont admis, un point y est refusé.
    public static func openPairwise(_ plaintext: Data, from origin: E2EELiveLocationOrigin) -> E2EEPairwiseLiveLocationOpening {
        switch open(plaintext, from: origin) {
        case .admitted(.point): .wrongChannel
        case .admitted(.stop(let stop)): .stop(stop)
        case .admitted(.key(let key)): .key(key)
        case .invalidFields: .invalidFields
        case .other(let ordinary): .other(ordinary)
        }
    }

    /// L'entrée du canal des points : le clair que `groupDecrypt` a rendu. Seul un POINT, rempli au palier exact, est
    /// admis. `origin` porte la conversation de l'événement et l'auteur lié à la distribution.
    public static func openSealedPoint(_ plaintext: Data, from origin: E2EELiveLocationOrigin) -> E2EESealedLiveLocationPointOpening {
        guard plaintext.count == E2EELiveLocationContract.paddedPointBytes else { return .refused(.notPadded) }
        switch open(plaintext, from: origin) {
        case .admitted(.point(let point)): return .admitted(point)
        case .admitted(.stop), .admitted(.key): return .refused(.notAPoint)
        case .invalidFields: return .refused(.invalidFields)
        case .other(let ordinary): return .refused(.other(ordinary))
        }
    }

    /// `nil` quand le clair est un signal de position en direct, à sa place ; sinon le verdict ordinaire.
    static func ordinaryOpening(_ plaintext: Data, from origin: E2EELiveLocationOrigin) -> E2EEOrdinaryOpening? {
        guard E2EEPayloadKind.of(plaintext) == .signal else { return .message }
        let signal: E2EESignal
        do {
            signal = try E2EESignal.decoded(from: plaintext)
        } catch E2EESignalError.unsupportedVersion(let version) {
            return .futureVersion(version)
        } catch {
            return .unreadable
        }
        guard signal.belongs(to: origin.conversationId) else { return .misattributedConversation }
        guard signal.isAuthored(by: origin.senderUserId, deviceId: origin.senderDeviceId) else { return .misattributedAuthor }
        guard case .unknown(let kind) = signal.action, E2EELiveLocationContract.kinds.contains(kind) else { return .signal(signal) }
        return nil
    }
}

extension E2EELiveLocationSignal {
    /// Le JSON canonique. Lève sur un signal hors contrat : une clé inconnue n'est jamais écrite, un champ hors contrat
    /// non plus.
    public func encoded() throws -> Data {
        guard holdsContract else { throw E2EELiveLocationError.outsideContract }
        return E2EELiveLocationJSON.canonical(self)
    }
}
