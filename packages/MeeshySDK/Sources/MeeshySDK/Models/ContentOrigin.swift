import Foundation

/// Miroir de `packages/shared/types/content-origin.ts`. `suggested` (D8, #22890) : un texte né d'une réponse
/// suggérée locale, sans marqueur (D14, #22896) ; en conversation chiffrée de bout en bout, il voyage DANS le
/// contenu scellé (`E2EEContent.origin`), et l'envoi libsignal ne porte aucune origine en clair.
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

/// **La nature d'un son, lue sans jamais jeter son porteur** (#21810) : une valeur inconnue (un serveur plus récent)
/// ou mal formée se lit comme absente, au lieu de faire disparaître la publication ou le commentaire entier.
/// Même contrat que `LossyImageVariants`, clé absente et clé omise comprises.
@propertyWrapper
public struct LossyAudioKind: Codable, Sendable, Hashable {
    public var wrappedValue: AudioKind?

    public init(wrappedValue: AudioKind?) {
        self.wrappedValue = wrappedValue
    }

    public init(from decoder: Decoder) throws {
        wrappedValue = AudioKind(wire: try? decoder.singleValueContainer().decode(String.self))
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(wrappedValue)
    }
}

public extension KeyedDecodingContainer {
    func decode(_ type: LossyAudioKind.Type, forKey key: Key) throws -> LossyAudioKind {
        try decodeIfPresent(type, forKey: key) ?? LossyAudioKind(wrappedValue: nil)
    }
}

public extension KeyedEncodingContainer {
    mutating func encode(_ value: LossyAudioKind, forKey key: Key) throws {
        guard let kind = value.wrappedValue else { return }
        try encode(kind, forKey: key)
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

    /// **La nature d'un son PUBLIÉ** (#21810) : un fichier choisi garde son nom — dans sa copie temporaire
    /// (`ImportedCopyName`) ou à côté de son chemin en file (`chosenName`) — et se déclare `file`. Un son sans nom
    /// choisi, une prise du micro par exemple, ne déclare rien : le lecteur garde son onde.
    public static func published(fileURL: URL, mimeType: String, chosenName: String? = nil) -> UploadProvenance {
        guard (chosenName ?? ImportedCopyName.chosenName(in: fileURL.lastPathComponent)) != nil else { return .none }
        return UploadProvenance(audioKind: AudioKind.declared(forPickedMimeType: mimeType))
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
