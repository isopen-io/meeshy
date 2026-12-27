import Foundation

/// Les champs d'un objet lu : une valeur du mauvais type lève une erreur, sans jamais la citer. Un nul vaut absent.
struct KernelKeptFields {
    struct Mismatch: Error {}

    private let fields: [String: StickerJSONValue]

    init(_ value: StickerJSONValue) throws {
        guard case .object(let fields) = value else { throw Mismatch() }
        self.fields = fields
    }

    func present(_ key: String) -> StickerJSONValue? {
        guard let value = fields[key], value != .null else { return nil }
        return value
    }

    /// Aucun champ hors de `known` ; un nul vaut absent.
    func hasOnly(_ known: Set<String>) -> Bool { fields.allSatisfy { $0.value == .null || known.contains($0.key) } }

    private func required<T>(_ value: T?) throws -> T {
        guard let value else { throw Mismatch() }
        return value
    }

    func childOrNil(_ key: String) throws -> KernelKeptFields? { try present(key).map(KernelKeptFields.init) }
    func child(_ key: String) throws -> KernelKeptFields { try required(try childOrNil(key)) }

    func listOrNil(_ key: String) throws -> [KernelKeptFields]? {
        guard let value = present(key) else { return nil }
        guard case .array(let rows) = value else { throw Mismatch() }
        return try rows.map(KernelKeptFields.init)
    }
    func list(_ key: String) throws -> [KernelKeptFields] { try required(try listOrNil(key)) }

    func stringOrNil(_ key: String) throws -> String? {
        guard let value = present(key) else { return nil }
        guard case .string(let text) = value else { throw Mismatch() }
        return text
    }
    func string(_ key: String) throws -> String { try required(try stringOrNil(key)) }

    func boolOrNil(_ key: String) throws -> Bool? {
        guard let value = present(key) else { return nil }
        guard case .bool(let flag) = value else { throw Mismatch() }
        return flag
    }
    func bool(_ key: String) throws -> Bool { try required(try boolOrNil(key)) }

    func double(_ key: String) throws -> Double {
        guard case .number(let number)? = present(key), number.isFinite else { throw Mismatch() }
        return number
    }

    /// Un entier qu'un double porte sans perte, comme `z.int()`.
    func intOrNil(_ key: String) throws -> Int? {
        guard let value = present(key) else { return nil }
        return try required(value.integer(in: Int.min...Int.max))
    }
    func int(_ key: String) throws -> Int { try required(try intOrNil(key)) }

    func countOrNil(_ key: String) throws -> Int? {
        guard let value = present(key) else { return nil }
        return try required(value.integer(in: 0...Int.max))
    }

    /// Une date ISO 8601 UTC à la milliseconde, gardée telle quelle.
    func instantOrNil(_ key: String) throws -> String? {
        guard let text = try stringOrNil(key) else { return nil }
        guard Self.isInstant(text) else { throw Mismatch() }
        return text
    }
    func instant(_ key: String) throws -> String { try required(try instantOrNil(key)) }

    /// Base64 STANDARD strict (RFC 4648 § 4) : ni base64url, ni caractère ignoré.
    func imageOrNil(_ key: String) throws -> Data? {
        guard let text = try stringOrNil(key) else { return nil }
        return try required(Data(base64Encoded: text))
    }

    /// `YYYY-MM-DDTHH:MM:SS.mmmZ`, sur les octets : aucun chiffre d'une autre écriture n'y passe.
    private static func isInstant(_ text: String) -> Bool {
        let bytes = Array(text.utf8), shape = Array("0000-00-00T00:00:00.000Z".utf8)
        let digits = UInt8(ascii: "0")...UInt8(ascii: "9")
        guard bytes.count == shape.count,
              zip(bytes, shape).allSatisfy({ $1 == digits.lowerBound ? digits.contains($0) : $0 == $1 }) else { return false }
        func two(_ at: Int) -> Int { Int(bytes[at] - digits.lowerBound) * 10 + Int(bytes[at + 1] - digits.lowerBound) }
        return (1...12).contains(two(5)) && (1...31).contains(two(8)) && two(11) < 24 && two(14) < 60 && two(17) < 60
    }
}

extension StickerJSONValue {
    /// Les textes d'un sticker se lisent clé par clé : un nul y vaudrait un texte refusé.
    fileprivate var withoutNulls: StickerJSONValue {
        guard case .object(let fields) = self else { return self }
        return .object(fields.filter { $0.value != .null }.mapValues(\.withoutNulls))
    }
}

extension KernelKeptMessage {
    init(reading body: KernelKeptFields) throws {
        self.init(
            keptAt: try body.instant("keptAt"),
            sentAt: try body.instant("sentAt"),
            editedAt: try body.instantOrNil("editedAt"),
            messageType: try body.string("messageType"),
            text: try body.childOrNil("text").map(KernelKeptText.init(reading:)),
            author: try KernelKeptAuthor(reading: try body.child("author")),
            pieces: try body.list("pieces").map(KernelKeptPiece.init(reading:)),
            sticker: try body.childOrNil("sticker").map(KernelKeptSticker.init(reading:)),
            place: try body.childOrNil("place").map(KernelKeptPlace.init(reading:)),
            poll: try body.childOrNil("poll").map(KernelKeptPoll.init(reading:)),
            quote: try body.childOrNil("quote").map(KernelKeptQuote.init(reading:)),
            forward: try body.childOrNil("forward").map { KernelKeptForward(author: try $0.stringOrNil("author")) },
            ref: try KernelKeptOrigin(reading: try body.child("ref"))
        )
    }
}

extension KernelKeptTranslation {
    fileprivate init(reading json: KernelKeptFields) throws {
        self.init(language: try json.string("language"), text: try json.string("text"))
    }
}

extension KernelKeptText {
    fileprivate init(reading json: KernelKeptFields) throws {
        self.init(content: try json.string("content"), language: try json.string("language"),
                  translations: try json.list("translations").map(KernelKeptTranslation.init(reading:)))
    }
}

extension KernelKeptCaption {
    fileprivate init(reading json: KernelKeptFields) throws {
        self.init(text: try json.string("text"), language: try json.stringOrNil("language"),
                  translations: try json.listOrNil("translations")?.map(KernelKeptTranslation.init(reading:)))
    }
}

extension KernelKeptAuthor {
    fileprivate init(reading json: KernelKeptFields) throws {
        self.init(displayName: try json.string("displayName"), userId: try json.stringOrNil("userId"),
                  username: try json.stringOrNil("username"), isGuest: try json.boolOrNil("isGuest"),
                  avatar: try json.imageOrNil("avatar"))
    }
}

extension KernelKeptPiece {
    fileprivate init(reading json: KernelKeptFields) throws {
        self.init(
            role: try json.string("role"), of: try json.intOrNil("of"), mimeType: try json.string("mimeType"),
            name: try json.stringOrNil("name"), language: try json.stringOrNil("language"),
            width: try json.countOrNil("width"), height: try json.countOrNil("height"),
            durationMs: try json.countOrNil("durationMs"), preview: try json.imageOrNil("preview"),
            title: try json.stringOrNil("title"),
            alt: try json.childOrNil("alt").map(KernelKeptCaption.init(reading:)),
            caption: try json.childOrNil("caption").map(KernelKeptCaption.init(reading:)),
            transcript: try json.childOrNil("transcript").map(KernelKeptCaption.init(reading:))
        )
        offset = try json.int("offset")
        size = try json.int("size")
    }
}

extension KernelKeptSticker {
    fileprivate init(reading json: KernelKeptFields) throws {
        self.init(ref: json.present("ref").flatMap { StickerReference.read($0.withoutNulls) }, emoji: try json.stringOrNil("emoji"),
                  alt: try json.stringOrNil("alt"))
    }
}

extension KernelKeptPlace {
    fileprivate init(reading json: KernelKeptFields) throws {
        self.init(latitude: try json.double("latitude"), longitude: try json.double("longitude"),
                  name: try json.stringOrNil("name"), address: try json.stringOrNil("address"),
                  category: try json.stringOrNil("category"))
    }
}

extension KernelKeptPoll {
    fileprivate init(reading json: KernelKeptFields) throws {
        self.init(
            question: try json.string("question"),
            options: try json.list("options").map {
                Option(text: try $0.string("text"), votes: try $0.countOrNil("votes"), mine: try $0.bool("mine"))
            },
            closedAt: try json.instantOrNil("closedAt")
        )
    }
}

extension KernelKeptQuote {
    fileprivate init(reading json: KernelKeptFields) throws {
        self.init(kind: try json.string("kind"), author: try json.stringOrNil("author"),
                  sentAt: try json.instantOrNil("sentAt"), text: try json.stringOrNil("text"),
                  withheld: try json.boolOrNil("withheld"), emoji: try json.stringOrNil("emoji"))
    }
}

extension KernelKeptOrigin {
    fileprivate init(reading json: KernelKeptFields) throws {
        self.init(conversationId: try json.string("conversationId"), messageId: try json.string("messageId"),
                  conversationTitle: try json.stringOrNil("conversationTitle"),
                  conversationType: try json.stringOrNil("conversationType"), wasE2EE: try json.bool("wasE2EE"))
    }
}
