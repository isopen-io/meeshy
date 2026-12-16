import Foundation

/// **L'avis d'une action faite pendant un appel** (#24124) — « Karim a fait une
/// capture d'écran de l'appel », « Karim a partagé son écran ».
///
/// Même contrat que `CaptureNoticeMetadata` : le sens voyage dans
/// `Message.metadata` (`kind == "call-action"`), la phrase se compose CHEZ LE
/// LECTEUR (`CallActionNoticeText.compose`) dans sa langue, et le `content`
/// stocké n'est qu'un repli français, rendu tel quel quand la métadonnée ne se
/// lit pas (action inconnue, appel sans identifiant, acteur illisible).
///
/// L'avis ne porte AUCUN contenu de l'appel : l'acteur, l'action,
/// l'identifiant de l'appel. La capture d'écran (une image) et l'enregistrement
/// d'écran (une vidéo) sont deux actions DISTINCTES (#24123).
///
/// Jumeau TypeScript : `parseCallActionNotice` / `callActionNoticeText`
/// (`packages/shared/utils/call-action-notice.ts`) — toute évolution touche les deux.
public struct CallActionNoticeMetadata: Codable, Sendable, Equatable {

    public static let kind = "call-action"

    /// Celui qui a fait l'action — l'auteur de l'avis.
    public struct Actor: Codable, Sendable, Equatable {
        public let participantId: String
        public let displayName: String

        public init(participantId: String, displayName: String) {
            self.participantId = participantId
            self.displayName = displayName
        }

        private enum CodingKeys: String, CodingKey {
            case participantId, displayName
        }

        /// Comme `parseNoticeActor` : un identifiant et un nom non vides, sinon pas d'acteur.
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            participantId = try c.decode(String.self, forKey: .participantId)
            displayName = try c.decode(String.self, forKey: .displayName)
            guard !participantId.isEmpty, !displayName.isEmpty else {
                throw DecodingError.dataCorruptedError(forKey: .displayName, in: c, debugDescription: "actor incomplet")
            }
        }
    }

    /// Les actions d'un appel qui laissent une trace dans la conversation.
    public enum Action: String, Codable, Sendable, Equatable, CaseIterable {
        case screenshot
        case screenRecording = "screen-recording"
        case screenShare = "screen-share"
        case screenShareStopped = "screen-share-stopped"
        case screenRecordingStopped = "screen-recording-stopped"
        case callRecordingStarted = "call-recording-started"
        case callRecordingStopped = "call-recording-stopped"
    }

    public let actor: Actor
    public let action: Action
    public let callId: String

    public init(actor: Actor, action: Action, callId: String) {
        self.actor = actor
        self.action = action
        self.callId = callId
    }

    private enum CodingKeys: String, CodingKey {
        case kind, actor, action, callId
    }

    /// VALIDE plutôt que caste, comme `parseCallActionNotice` : `metadata` est
    /// partagé par toutes les familles d'avis.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let kind = try c.decodeIfPresent(String.self, forKey: .kind)
        guard kind == Self.kind else {
            throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "metadata.kind is not '\(Self.kind)'")
        }
        actor = try c.decode(Actor.self, forKey: .actor)
        action = try c.decode(Action.self, forKey: .action)
        callId = try c.decode(String.self, forKey: .callId)
        guard !callId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .callId, in: c, debugDescription: "appel sans identifiant")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(Self.kind, forKey: .kind)
        try c.encode(actor, forKey: .actor)
        try c.encode(action, forKey: .action)
        try c.encode(callId, forKey: .callId)
    }
}
