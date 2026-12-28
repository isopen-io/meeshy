import Foundation

/// Miroir de `packages/shared/types/content-origin.ts`. `suggested` (D8, #22890) : un texte né d'une réponse
/// suggérée locale, sans marqueur (D14, #22896) ; en conversation chiffrée de bout en bout, il voyage DANS le
/// contenu scellé (`E2EEContent.origin`), jamais en clair à côté (`inClear(endToEnd:)`).
public enum ContentOrigin: String, Codable, Sendable, CaseIterable {
    case captured, typed, pasted, imported, forwarded, suggested

    public init?(wire raw: String?) {
        guard let raw, let origin = ContentOrigin(rawValue: raw) else { return nil }
        self = origin
    }

    public var isExternal: Bool {
        switch self {
        case .pasted, .imported, .forwarded: return true
        case .captured, .typed, .suggested: return false
        }
    }

    /// Ce que l'auteur peut déclarer : tout, sauf `forwarded`, que seule la passerelle écrit.
    public var declarable: ContentOrigin? { self == .forwarded ? nil : self }

    /// Ce qu'une PIÈCE JOINTE peut déclarer (`parseDeclaredAttachmentOrigin`) : une suggestion n'est que du texte.
    public var declarableForAttachment: ContentOrigin? { self == .suggested ? nil : declarable }

    /// L'origine qu'un message porte EN CLAIR (`originInClear`) : `suggested` ne part jamais à côté d'un chiffré
    /// de bout en bout.
    public func inClear(endToEnd: Bool) -> ContentOrigin? { endToEnd && self == .suggested ? nil : self }

    public static func marksExternal(message: ContentOrigin?, attachments: [ContentOrigin?]) -> Bool {
        ([message] + attachments).contains { $0?.isExternal == true }
    }
}

public enum AudioKind: String, Codable, Sendable, CaseIterable {
    case voice, file, talkie, voicemail

    public init?(wire raw: String?) {
        guard let raw, let kind = AudioKind(rawValue: raw) else { return nil }
        self = kind
    }

    public static func callId(wire raw: String?) -> String? {
        guard let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else { return nil }
        return trimmed
    }

    public static func declared(forPickedMimeType mimeType: String) -> AudioKind? {
        mimeType.lowercased().hasPrefix("audio/") ? .file : nil
    }
}

public struct UploadProvenance: Sendable, Hashable {
    public let origin: ContentOrigin?
    public let audioKind: AudioKind?
    public let voicemailCallId: String?

    public init(origin: ContentOrigin? = nil, audioKind: AudioKind? = nil, voicemailCallId: String? = nil) {
        self.origin = origin?.declarableForAttachment
        self.audioKind = audioKind
        self.voicemailCallId = audioKind == .voicemail ? voicemailCallId : nil
    }

    public static let none = UploadProvenance()

    public var isEmpty: Bool { origin == nil && audioKind == nil }

    func tusMetadataPairs(encode: (String) -> String) -> [String] {
        [
            origin.map { "origin \(encode($0.rawValue))" },
            audioKind.map { "audiokind \(encode($0.rawValue))" },
            voicemailCallId.map { "voicemailcallid \(encode($0))" },
        ].compactMap { $0 }
    }

    var fingerprint: String {
        ([origin?.rawValue ?? "", audioKind?.rawValue ?? ""] + [voicemailCallId].compactMap { $0 }).joined(separator: "/")
    }

    public static func imported(mimeType: String) -> UploadProvenance {
        UploadProvenance(origin: .imported, audioKind: AudioKind.declared(forPickedMimeType: mimeType))
    }

    public static let talkieCopy = UploadProvenance(origin: .captured, audioKind: .talkie)
}

extension UploadProvenance: Codable {
    private enum CodingKeys: String, CodingKey { case origin, audioKind, voicemailCallId }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            origin: ContentOrigin(wire: (try? c.decodeIfPresent(String.self, forKey: .origin)) ?? nil),
            audioKind: AudioKind(wire: (try? c.decodeIfPresent(String.self, forKey: .audioKind)) ?? nil),
            voicemailCallId: (try? c.decodeIfPresent(String.self, forKey: .voicemailCallId)) ?? nil
        )
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(origin?.rawValue, forKey: .origin)
        try c.encodeIfPresent(audioKind?.rawValue, forKey: .audioKind)
        try c.encodeIfPresent(voicemailCallId, forKey: .voicemailCallId)
    }
}
