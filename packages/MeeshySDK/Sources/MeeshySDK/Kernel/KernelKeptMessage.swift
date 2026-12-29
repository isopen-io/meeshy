import Foundation

/// Le corps d'un message gardé, miroir de `KernelKeptMessageBody` (`packages/shared/types/kernel-kept.ts`). Il n'existe
/// en clair que dans la mémoire de l'appareil. `role`, `messageType` et `quote.kind` sont des textes BRUTS : une valeur
/// d'une version plus récente ne rend rien illisible. Les dates sont en ISO 8601 UTC, à la milliseconde. Une
/// description ne dit jamais un contenu, un nom ni un identifiant.
public struct KernelKeptMessage: Equatable, Sendable, Encodable, KernelKeptPrivate {
    public var keptAt: String
    public var sentAt: String
    public var editedAt: String?
    public var messageType: String
    public var text: KernelKeptText?
    public var author: KernelKeptAuthor
    public var pieces: [KernelKeptPiece]
    public var sticker: KernelKeptSticker?
    public var place: KernelKeptPlace?
    public var poll: KernelKeptPoll?
    public var quote: KernelKeptQuote?
    public var forward: KernelKeptForward?
    public var ref: KernelKeptOrigin

    public init(keptAt: String, sentAt: String, editedAt: String? = nil, messageType: String, text: KernelKeptText? = nil,
                author: KernelKeptAuthor, pieces: [KernelKeptPiece] = [], sticker: KernelKeptSticker? = nil,
                place: KernelKeptPlace? = nil, poll: KernelKeptPoll? = nil, quote: KernelKeptQuote? = nil,
                forward: KernelKeptForward? = nil, ref: KernelKeptOrigin) {
        self.keptAt = keptAt
        self.sentAt = sentAt
        self.editedAt = editedAt
        self.messageType = messageType
        self.text = text
        self.author = author
        self.pieces = pieces
        self.sticker = sticker
        self.place = place
        self.poll = poll
        self.quote = quote
        self.forward = forward
        self.ref = ref
    }
}

extension KernelKeptMessage {
    /// Le texte entier, les fichiers par leur nom, leur légende et leur transcription, le lieu, le sondage et le sticker, tels que
    /// le lecteur les lit.
    func searchText(preferredLanguages: [String]) -> String {
        let names: [String?] = pieces.flatMap { piece -> [String?] in [piece.name, piece.title] }
        let spoken: [KernelKeptCaption?] = pieces.flatMap { piece -> [KernelKeptCaption?] in [piece.caption, piece.transcript, piece.alt] }
        let captions: [String?] = spoken.map { caption -> String? in caption?.served(preferredLanguages: preferredLanguages) }
        let options: [String?] = (poll?.options ?? []).map { option -> String? in option.text }
        let groups: [[String?]] = [
            [text?.served(preferredLanguages: preferredLanguages)],
            names,
            captions,
            [place?.name, place?.address, poll?.question],
            options,
            [sticker?.emoji, sticker?.alt],
        ]
        let texts: [String] = groups.joined().compactMap { $0 }
        return texts.filter { !$0.isEmpty }.joined(separator: "\n")
    }
}

/// Un type dont la description ne dit que son nom : ni un journal ni un rapport de panne ne porte un message gardé.
public protocol KernelKeptPrivate: CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {}

extension KernelKeptPrivate {
    public var description: String { String(describing: Self.self) }
    public var debugDescription: String { description }
    public var customMirror: Mirror { Mirror(self, children: [:]) }
}

public struct KernelKeptTranslation: Equatable, Sendable, Encodable, KernelKeptPrivate {
    public let language: String
    public let text: String

    public init(language: String, text: String) {
        self.language = language
        self.text = text
    }
}

public struct KernelKeptText: Equatable, Sendable, Encodable, KernelKeptPrivate {
    public let content: String
    public let language: String
    public let translations: [KernelKeptTranslation]

    public init(content: String, language: String, translations: [KernelKeptTranslation] = []) {
        self.content = content
        self.language = language
        self.translations = translations
    }

    /// Le texte dans la langue du lecteur, par la descente ordonnée du Prisme ; l'original si aucune ne convient.
    public func served(preferredLanguages: [String]) -> String {
        KernelKeptTranslation.served(content, language, translations, preferredLanguages)
    }
}

/// Une légende, un texte alternatif ou une transcription, avec ses traductions.
public struct KernelKeptCaption: Equatable, Sendable, Encodable, KernelKeptPrivate {
    public let text: String
    public let language: String?
    public let translations: [KernelKeptTranslation]?

    public init(text: String, language: String? = nil, translations: [KernelKeptTranslation]? = nil) {
        self.text = text
        self.language = language
        self.translations = translations
    }

    public func served(preferredLanguages: [String]) -> String {
        KernelKeptTranslation.served(text, language, translations ?? [], preferredLanguages)
    }
}

extension KernelKeptTranslation {
    fileprivate static func served(_ original: String, _ language: String?, _ translations: [KernelKeptTranslation],
                                   _ preferredLanguages: [String]) -> String {
        PrismTranslationResolver.resolve(
            originalLanguage: language,
            candidates: translations.map { PrismCandidate(language: $0.language, value: $0.text) },
            preferredLanguages: preferredLanguages
        )?.text ?? original
    }
}

/// L'auteur tel qu'il s'affichait ce jour-là. `userId` et `username` manquent pour un invité ou un compte supprimé.
public struct KernelKeptAuthor: Equatable, Sendable, Encodable, KernelKeptPrivate {
    public let displayName: String
    public let userId: String?
    public let username: String?
    public let isGuest: Bool?
    /// Une image JPEG, 96 px au plus.
    public let avatar: Data?

    public init(displayName: String, userId: String? = nil, username: String? = nil, isGuest: Bool? = nil, avatar: Data? = nil) {
        self.displayName = displayName
        self.userId = userId
        self.username = username
        self.isGuest = isGuest
        self.avatar = avatar
    }
}

/// Un fichier du message : `size` octets à partir de `offset`, dans le contenu scellé de l'élément.
public struct KernelKeptPiece: Equatable, Sendable, Encodable, KernelKeptPrivate {
    public static let original = "original"
    public static let translatedAudio = "translatedAudio"

    public var role: String
    public internal(set) var offset: Int
    public internal(set) var size: Int
    /// Rang, dans `pieces`, du vocal que cette piste traduit.
    public var of: Int?
    public var mimeType: String
    /// Le nom d'origine, pour l'affichage et le partage : jamais un chemin sur le disque.
    public var name: String?
    public var language: String?
    public var width: Int?
    public var height: Int?
    public var durationMs: Int?
    /// Une image JPEG, 256 px au plus.
    public var preview: Data?
    public var title: String?
    public var alt: KernelKeptCaption?
    public var caption: KernelKeptCaption?
    public var transcript: KernelKeptCaption?

    /// `offset` et `size` se calculent à la composition, d'après les fichiers.
    public init(role: String = Self.original, of: Int? = nil, mimeType: String, name: String? = nil, language: String? = nil,
                width: Int? = nil, height: Int? = nil, durationMs: Int? = nil, preview: Data? = nil, title: String? = nil,
                alt: KernelKeptCaption? = nil, caption: KernelKeptCaption? = nil, transcript: KernelKeptCaption? = nil) {
        self.role = role
        self.offset = 0
        self.size = 0
        self.of = of
        self.mimeType = mimeType
        self.name = name
        self.language = language
        self.width = width
        self.height = height
        self.durationMs = durationMs
        self.preview = preview
        self.title = title
        self.alt = alt
        self.caption = caption
        self.transcript = transcript
    }
}

/// `ref` absente : la référence n'était pas lisible, l'emoji ou le texte reste.
public struct KernelKeptSticker: Equatable, Sendable, Encodable, KernelKeptPrivate {
    public let ref: StickerReference?
    public let emoji: String?
    public let alt: String?

    public init(ref: StickerReference? = nil, emoji: String? = nil, alt: String? = nil) {
        self.ref = ref
        self.emoji = emoji
        self.alt = alt
    }
}

public struct KernelKeptPlace: Equatable, Sendable, Encodable, KernelKeptPrivate {
    public let latitude: Double
    public let longitude: Double
    public let name: String?
    public let address: String?
    public let category: String?

    public init(latitude: Double, longitude: Double, name: String? = nil, address: String? = nil, category: String? = nil) {
        self.latitude = latitude
        self.longitude = longitude
        self.name = name
        self.address = address
        self.category = category
    }
}

/// Le sondage tel que la personne le voyait : `votes` absent, le compte lui était caché.
public struct KernelKeptPoll: Equatable, Sendable, Encodable, KernelKeptPrivate {
    public struct Option: Equatable, Sendable, Encodable, KernelKeptPrivate {
        public let text: String
        public let votes: Int?
        public let mine: Bool

        public init(text: String, votes: Int? = nil, mine: Bool) {
            self.text = text
            self.votes = votes
            self.mine = mine
        }
    }

    public let question: String
    public let options: [Option]
    public let closedAt: String?

    public init(question: String, options: [Option], closedAt: String? = nil) {
        self.question = question
        self.options = options
        self.closedAt = closedAt
    }
}

/// Le message, la story ou l'humeur à quoi celui-ci répondait. `withheld` : la citation n'avait pas le droit de sortir.
public struct KernelKeptQuote: Equatable, Sendable, Encodable, KernelKeptPrivate {
    public static let message = "message"
    public static let story = "story"
    public static let mood = "mood"

    public let kind: String
    public let author: String?
    public let sentAt: String?
    public let text: String?
    public let withheld: Bool?
    public let emoji: String?

    public init(kind: String, author: String? = nil, sentAt: String? = nil, text: String? = nil, withheld: Bool? = nil, emoji: String? = nil) {
        self.kind = kind
        self.author = author
        self.sentAt = sentAt
        self.text = text
        self.withheld = withheld
        self.emoji = emoji
    }
}

public struct KernelKeptForward: Equatable, Sendable, Encodable, KernelKeptPrivate {
    public let author: String?

    public init(author: String? = nil) { self.author = author }
}

/// D'où vient le message. `wasE2EE` : la conversation était chiffrée de bout en bout quand il a été gardé.
public struct KernelKeptOrigin: Equatable, Sendable, Encodable, KernelKeptPrivate {
    public let conversationId: String
    public let messageId: String
    public let conversationTitle: String?
    public let conversationType: String?
    public let wasE2EE: Bool

    public init(conversationId: String, messageId: String, conversationTitle: String? = nil, conversationType: String? = nil, wasE2EE: Bool) {
        self.conversationId = conversationId
        self.messageId = messageId
        self.conversationTitle = conversationTitle
        self.conversationType = conversationType
        self.wasE2EE = wasE2EE
    }
}
