import Foundation

/// Pourquoi un message ne se garde pas ; l'écran le dit dans la langue de la personne.
public enum KernelKeptRefusal: Equatable, Sendable, CaseIterable {
    /// Supprimé, expiré, ou conversation devenue inaccessible : « Ce message n'est plus disponible ».
    case gone
    /// Éphémère, à vue unique ou flouté, lui ou une de ses pièces.
    case protected
    /// Position en direct, même terminée.
    case livePlace
    /// Avis système, appel, arrivée, capture, annonce ou publicité : personne ne l'a écrit.
    case notAPerson
    /// Pas encore envoyé.
    case notSent
    /// Jamais déchiffré sur cet appareil.
    case undecrypted
    /// Type inconnu de cette version : « Mets Meeshy à jour pour garder ce message ».
    case unknownType
}

/// Ce que l'app sait du message, lu dans son état LOCAL : demander ce message au serveur dirait lequel on garde.
/// `messageType` et `messageSource` sont les textes SERVIS, jamais une énumération déjà repliée sur « texte ».
public struct KernelKeptFacts: Equatable, Sendable {
    public var messageType: String
    public var messageSource: String
    public var isDeleted = false
    public var hasExpired = false
    public var hasAccess = true
    public var isEphemeral = false
    public var isViewOnce = false
    public var isBlurred = false
    /// Une des pièces est à vue unique, floutée ou éphémère.
    public var hasProtectedPiece = false
    public var hasLivePlace = false
    public var isSent = true
    public var isDecrypted = true

    public init(messageType: String, messageSource: String) {
        self.messageType = messageType
        self.messageSource = messageSource
    }
}

/// Le portillon d'une garde, lu DEUX fois : au geste, puis juste avant la validation. Fermé dans le doute.
public enum KernelKeptGate {
    private static let people: Set<String> = ["user", "agent"]
    private static let types: Set<String> = ["text", "image", "file", "audio", "video", "location", "poll", "sticker"]

    /// `nil` : le message peut se garder.
    public static func refusal(_ facts: KernelKeptFacts) -> KernelKeptRefusal? {
        let type = facts.messageType.lowercased()
        if facts.isDeleted || facts.hasExpired || !facts.hasAccess { return .gone }
        if facts.isEphemeral || facts.isViewOnce || facts.isBlurred || facts.hasProtectedPiece { return .protected }
        if facts.hasLivePlace { return .livePlace }
        if type == "system" || !people.contains(facts.messageSource.lowercased()) { return .notAPerson }
        if !facts.isSent { return .notSent }
        if !facts.isDecrypted { return .undecrypted }
        return types.contains(type) ? nil : .unknownType
    }
}
