import CryptoKit
import Foundation

/// L'objet qu'un élément du Kernel contient (#26485) : un message, une publication (story, réel et humeur compris), une communauté, ou
/// un média par l'empreinte de son contenu, jamais par son nom. Miroir de `packages/shared/types/kernel-object.ts`, dont la décision
/// explique chaque règle. Deux objets s'égalent à l'octet près : `==` de `String` tient « é » composé et décomposé pour égaux.
///
/// Il ne sort jamais du manifeste scellé : ni requête, ni journal, ni fichier.
public struct KernelObject: Hashable, Sendable, KernelKeptPrivate {
    /// Au-delà, garder coûte moins que relire pour comparer.
    public static let comparedUpTo = 64 * 1_048_576

    private static let mediaPrefix = "media:"
    private static let digestLength = 43

    /// La marque écrite au premier niveau du manifeste scellé.
    let mark: String

    /// `nil` pour un message sans identifiant.
    public init?(_ message: KernelKeptMessage) { self.init("message:", message.ref.messageId) }

    public init?(_ link: KernelKeptLink) {
        switch link.target {
        case .post(let id, _): self.init("post:", id)
        case .community(let id): self.init("community:", id)
        }
    }

    private init?(_ kind: String, _ id: String) {
        guard !id.isEmpty else { return nil }
        mark = kind + id
    }

    /// Le média dont `contentDigest(_:)` rend cette empreinte ; `nil` si elle est mal formée.
    public static func media(contentDigest digest: String) -> KernelObject? {
        guard digest.utf8.count == digestLength, digest.utf8.allSatisfy(KernelCrypto.isBase64URL) else { return nil }
        return KernelObject(mediaPrefix, digest)
    }

    /// L'empreinte que porte une marque de média.
    fileprivate static func mediaDigest(in mark: StickerJSONValue?) -> String? {
        guard case .string(let text)? = mark, text.utf8.starts(with: mediaPrefix.utf8) else { return nil }
        return String(decoding: text.utf8.dropFirst(mediaPrefix.utf8.count), as: UTF8.self)
    }

    public static func == (one: KernelObject, other: KernelObject) -> Bool { one.mark.isWritten(as: other.mark) }
    public func hash(into hasher: inout Hasher) { hasher.combine(Data(mark.utf8)) }
}

extension String {
    /// La même suite d'octets UTF-8.
    fileprivate func isWritten(as other: String) -> Bool { utf8.elementsEqual(other.utf8) }
}

// MARK: - Empreinte d'un média

extension KernelObject {
    private static let partBytes = KernelCrypto.segmentsPerPart * KernelCrypto.segmentSize

    /// Le SHA-256 d'une part EN CLAIR. Toutes font 7 Mio juste, sauf la dernière ; un fichier vide a une part vide.
    public static func partDigest(_ part: Data) throws -> Data {
        guard part.count <= partBytes else { throw KernelCrypto.Failure.malformed }
        return Data(SHA256.hash(data: part))
    }

    /// Le SHA-256 des empreintes de parts, bout à bout dans l'ordre, en base64url sans remplissage.
    public static func contentDigest(_ partDigests: [Data]) throws -> String {
        guard !partDigests.isEmpty, partDigests.allSatisfy({ $0.count == SHA256.byteCount }) else { throw KernelCrypto.Failure.malformed }
        var hash = SHA256()
        partDigests.forEach { hash.update(data: $0) }
        return Data(hash.finalize()).base64URLEncodedKernel()
    }

    /// L'empreinte d'un contenu lu par fenêtres d'1 Mio, quelle que soit sa taille. S'arrête si la tâche est annulée ; à appeler hors du
    /// fil principal.
    public static func contentDigest(of source: any KernelPlainSource) throws -> String {
        try contentDigest((0..<KernelCrypto.partCount(plainSize: source.size)).map { part in
            var hash = SHA256()
            for start in stride(from: part * partBytes, to: min((part + 1) * partBytes, source.size), by: KernelCrypto.segmentSize) {
                try Task.checkCancellation()
                let length = min(KernelCrypto.segmentSize, source.size - start)
                let window = try source.read(offset: start, length: length)
                guard window.count == length else { throw KernelCrypto.Failure.malformed }
                hash.update(data: window)
            }
            return Data(hash.finalize())
        })
    }
}

// MARK: - Lecture d'une ligne

/// Ce que dit la marque d'une ligne.
public enum KernelObjectMark: String, Equatable, Sendable {
    /// Le champ `object` manque ou est nul.
    case absent
    /// Égale à l'objet retenu. Seule une telle ligne peut céder.
    case held
    /// Présente, mais mal typée, mal formée, de genre inconnu ou contredite.
    case doubtful
}

/// L'objet d'une ligne DÉJÀ ouverte. La marque ne donne jamais l'identité d'un élément gardé : elle se lit dans son corps.
public struct KernelObjectReading: Equatable, Sendable, KernelKeptPrivate {
    public let object: KernelObject
    public let mark: KernelObjectMark
    /// Ce lecteur a tout compris. Sinon la ligne porte un champ plus récent, que la retirer perdrait : elle ne cède jamais.
    public let whole: Bool
    public let version: KernelObjectVersion

    init(object: KernelObject, mark: KernelObjectMark, whole: Bool, version: KernelObjectVersion) {
        self.object = object
        self.mark = mark
        self.whole = whole
        self.version = version
    }

    private init(_ object: KernelObject, marked raw: StickerJSONValue?, whole: Bool, version: KernelObjectVersion) {
        let isHeld = if case .string(let text)? = raw { text.isWritten(as: object.mark) } else { false }
        self.init(object: object, mark: raw == nil ? .absent : isHeld ? .held : .doubtful, whole: whole, version: version)
    }

    /// `json` : les octets du manifeste, tels que déchiffrés. `folder` : une `KernelCategory` ou `KernelKept.folder`. `contentDigest` :
    /// l'empreinte RECALCULÉE d'un média, quand l'appelant l'a ; elle l'emporte sur la marque.
    ///
    /// `nil` : rien ne dit l'objet. Contenu illisible ou plus récent, écriture que deux lecteurs lisent autrement, identifiant vide,
    /// média sans marque ni empreinte.
    public init?(of json: Data, folder: String, partCount: Int, contentDigest: String? = nil) {
        if folder == KernelKept.folder {
            guard let reading = KernelKept.open(json, partCount: partCount).object else { return nil }
            self = reading
            return
        }
        guard KernelManifestScan.readsAlike(json, isMedia: true), let value = StickerJSONValue.whole(json),
              let manifest = try? KernelKeptFields(value), (try? Self.isReadable(manifest, partCount: partCount)) == true else { return nil }
        let raw = manifest.present("object")
        guard let digest = contentDigest ?? KernelObject.mediaDigest(in: raw), let object = KernelObject.media(contentDigest: digest) else { return nil }
        self.init(object, marked: raw, whole: manifest.hasOnly(Self.mediaFields), version: .single)
    }

    private static let sharedFields: Set = ["name", "mimeType", "plainSize", "addedAt", "object"]
    private static let mediaFields = sharedFields.union(["width", "height", "durationMs", "thumbnail", "source"])
    private static let keptManifestFields = sharedFields.union(["kept", "pad"])
    private static let keptFields: Set = ["v", "kind", "body"]

    /// Ce que les apps exigent pour ouvrir un média : une bonne copie ne cède pas à une ligne que personne ne sait lire.
    private static func isReadable(_ manifest: KernelKeptFields, partCount: Int) throws -> Bool {
        _ = try (manifest.string("name"), manifest.string("mimeType"), manifest.double("addedAt"), manifest.stringOrNil("source"))
        let plainSize = try manifest.int("plainSize")
        let measures = try ["width", "height", "durationMs"].compactMap(manifest.countOrNil)
        let thumbnail = try manifest.stringOrNil("thumbnail") ?? ""
        return (0...KernelCrypto.maxPlainSize).contains(plainSize) && partCount == KernelCrypto.partCount(plainSize: plainSize)
            && measures.allSatisfy { $0 <= Int(Int32.max) } && isBase64(thumbnail)
    }

    fileprivate static func isBase64(_ text: String) -> Bool {
        let body = text.utf8.reversed().drop { $0 == UInt8(ascii: "=") }
        return text.utf8.count.isMultiple(of: 4) && text.utf8.count - body.count <= 2
            && body.allSatisfy { $0 == UInt8(ascii: "+") || $0 == UInt8(ascii: "/") || (KernelCrypto.isBase64URL($0) && $0 != UInt8(ascii: "-") && $0 != UInt8(ascii: "_")) }
    }

    /// `value` : le même manifeste que `reading`, dont l'écriture a été vérifiée.
    fileprivate init?(kept value: StickerJSONValue, _ reading: KernelKeptReading) {
        guard let manifest = try? KernelKeptFields(value), let kept = try? manifest.child("kept"),
              // Mal typé, `pad` rendrait le manifeste illisible ailleurs.
              (try? manifest.stringOrNil("pad")) != nil || manifest.present("pad") == nil else { return nil }
        let body: (KernelObject, StickerJSONValue, KernelObjectVersion)?
        switch reading {
        case .message(let message, _):
            body = KernelObject(message).flatMap { object in StickerJSONValue(written: message).map { (object, $0, KernelObjectVersion(written: $0)) } }
        case .link(let link):
            body = KernelObject(link).flatMap { object in StickerJSONValue(written: link).map { (object, $0, .single) } }
        case .newer, .unreadable:
            body = nil
        }
        guard let (object, written, version) = body, kept.present("body")?.hasStrictImages == true else { return nil }
        // Le lecteur jette ce qu'il ne connaît pas : un corps qui en ressort différent en portait.
        let whole = manifest.hasOnly(Self.keptManifestFields) && kept.hasOnly(Self.keptFields)
            && (kept.present("body")?.withoutImages.isSame(as: written.withoutImages) ?? false)
        self.init(object, marked: manifest.present("object"), whole: whole, version: version)
    }
}

extension KernelKept {
    /// Un manifeste gardé et son objet, d'une seule lecture. Une écriture douteuse ôte l'objet, jamais l'élément.
    static func open(_ json: Data, partCount: Int) -> (reading: KernelKeptReading, object: KernelObjectReading?) {
        guard let value = try? JSONDecoder().decode(StickerJSONValue.self, from: json) else { return (.unreadable, nil) }
        let reading = read(value, partCount: partCount)
        guard value.isWhole, KernelManifestScan.readsAlike(json, isMedia: false) else { return (reading, nil) }
        return (reading, KernelObjectReading(kept: value, reading))
    }
}

// MARK: - Version d'un message

/// Ce que l'auteur a envoyé, réduit à une empreinte qui ne vit qu'en mémoire : la liste ouverte ne retient pas le corps de chaque message.
public struct KernelObjectVersion: Equatable, Sendable, KernelKeptPrivate {
    private enum Original: Equatable, Sendable {
        case single
        case message(Data)
        case unjudged
    }

    private let original: Original

    /// Celle d'un lien ou d'un média, qui n'en ont qu'une.
    public static let single = KernelObjectVersion(original: .single)

    private init(original: Original) { self.original = original }

    /// Un texte absent vaut un texte vide. Ne comptent pas, car ils changent sans que le message change : traductions, pistes traduites,
    /// transcriptions, votes, langues, date de garde, nom affiché d'un compte, titre et genre de la conversation, nom et mesures d'une pièce.
    public init(of message: KernelKeptMessage) {
        self = StickerJSONValue(written: message).map(Self.init(written:)) ?? KernelObjectVersion(original: .unjudged)
    }

    fileprivate init(written body: StickerJSONValue) {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        original = Self.originalOf(body).flatMap { try? encoder.encode($0) }.map { .message(Data(SHA256.hash(data: $0))) } ?? .unjudged
    }

    /// Deux gardes du même objet portent-elles le même original ? C'est la loi, `==` n'en est pas une : une pièce de rôle inconnu ne se
    /// juge pas, pas même contre elle.
    public func isSame(as other: KernelObjectVersion) -> Bool { original != .unjudged && original == other.original }

    private static func originalOf(_ body: StickerJSONValue) -> StickerJSONValue? {
        guard case .array(let pieces)? = body["pieces"],
              pieces.allSatisfy({ [.string(KernelKeptPiece.original), .string(KernelKeptPiece.translatedAudio)].contains($0["role"]) }) else { return nil }
        let empty = StickerJSONValue.string("")
        let author = body["author"], userId = author?["userId"]
        return .fields([
            "sentAt": body["sentAt"], "editedAt": body["editedAt"], "messageType": body["messageType"],
            "conversationId": body["ref"]?["conversationId"],
            "text": body["text"]?["content"] ?? empty,
            // Sans compte, seul le nom distingue deux personnes.
            "author": .fields(["userId": userId, "isGuest": author?["isGuest"] ?? .bool(false), "name": userId == nil ? author?["displayName"] : nil]),
            "pieces": .array(pieces.filter { $0["role"] == .string(KernelKeptPiece.original) }.map { piece in
                .fields(["mimeType": piece["mimeType"], "size": piece["size"], "title": piece["title"] ?? empty,
                         "alt": piece["alt"]?["text"] ?? empty, "caption": piece["caption"]?["text"] ?? empty])
            }),
            "sticker": body["sticker"]?.filling(["emoji": empty, "alt": empty]),
            "place": body["place"]?.filling(["name": empty, "address": empty, "category": empty]).withPlainZeros,
            "poll": body["poll"].map { .fields(["question": $0["question"], "options": $0["options"]?.keeping("text")]) },
            "quote": body["quote"]?.filling(["author": empty, "text": empty, "emoji": empty, "withheld": .bool(false)]),
            "forward": body["forward"]?.filling(["author": empty]),
        ])
    }
}

// MARK: - Quelle ligne cède

/// Une ligne ouverte. `withCode` n'est vrai que si sa clé s'est ouverte sous l'AAD `dek:` ; `nil`, inconnu : elle peut rester, au rang d'un
/// ajout sans code, mais ne cède jamais.
public struct KernelObjectLine: Equatable, Identifiable, Sendable, KernelKeptPrivate {
    /// L'`_id` servi par la passerelle.
    public let id: String
    public let clientItemId: String
    public let folder: String
    public let withCode: Bool?
    public let reading: KernelObjectReading?

    public init(id: String, clientItemId: String, folder: String, withCode: Bool?, reading: KernelObjectReading?) {
        self.id = id
        self.clientItemId = clientItemId
        self.folder = folder
        self.withCode = withCode
        self.reading = reading
    }

    /// La ligne devant laquelle celle-ci cède : la PREMIÈRE du même objet, du même dossier et de la même version. `nil` : elle reste.
    ///
    /// ELLE DÉSIGNE, ELLE N'AUTORISE PAS : un retrait relit d'abord les deux lignes en entier (#26487). Elle parcourt toute la liste : pour
    /// un Kernel entier, grouper d'abord par `reading?.object`, sinon le coût est quadratique.
    public func supersededBy(among lines: [KernelObjectLine]) -> KernelObjectLine? {
        guard withCode != nil, let reading, reading.mark == .held, reading.whole, let id = itemId else { return nil }
        return lines.filter { $0.survives(self, id, reading) }.min { $0.isBefore($1) }
    }

    /// Vingt-quatre chiffres hexadécimaux, en minuscules ; `nil` : cette ligne ne cède ni ne reste.
    private var itemId: String? {
        let id = id.lowercased()
        let isHex: (UInt8) -> Bool = { (48...57).contains($0) || (97...102).contains($0) }
        return id.utf8.count == 24 && id.utf8.allSatisfy(isHex) ? id : nil
    }

    /// Avec code, puis sans marque, puis le plus petit `_id`. Rien n'y dépend de ce que ce lecteur comprend d'une marque.
    private func isBefore(_ other: KernelObjectLine) -> Bool {
        func rank(_ line: KernelObjectLine) -> (Int, Int, String) {
            (line.withCode == true ? 0 : 1, line.reading?.mark == .absent ? 0 : 1, line.id.lowercased())
        }
        return rank(self) < rank(other)
    }

    private func survives(_ line: KernelObjectLine, _ lineId: String, _ lineReading: KernelObjectReading) -> Bool {
        guard let reading, reading.object == lineReading.object, folder.isWritten(as: line.folder), let id = itemId, id != lineId,
              !clientItemId.isWritten(as: line.clientItemId) else { return false }
        // Une marque douteuse ne fait céder personne, sauf un ajout sans code devant un ajout avec code.
        if reading.mark == .doubtful, withCode != true || line.withCode == true { return false }
        return isBefore(line) && reading.version.isSame(as: lineReading.version)
    }
}

// MARK: - Valeurs JSON

extension KernelKept {
    /// Deux manifestes disent-ils la même chose, mot pour mot, date de garde, bourrage et marque mis à part ? Une taille mensongère à la
    /// racine rendrait les pièces illisibles : elle compte aussi.
    static func isSame(_ one: Data, as other: Data) -> Bool {
        guard let one = StickerJSONValue.whole(one)?.withoutKeeping, let other = StickerJSONValue.whole(other)?.withoutKeeping else { return false }
        return one.isSame(as: other)
    }
}

extension KernelObjectReading {
    /// `one` ne dit-il rien que `other` ne dise à l'identique, date de garde, bourrage et marque mis à part ? Il peut seulement dire moins,
    /// sauf d'un sondage : sans sa clôture ou ses votes, il dirait autre chose.
    static func addsNothing(_ one: Data, to other: Data) -> Bool {
        guard let one = StickerJSONValue.whole(one)?.withoutDates, let other = StickerJSONValue.whole(other)?.withoutDates else { return false }
        return one.poll.isSame(as: other.poll) && one.isWithin(other)
    }
}

extension StickerJSONValue {
    /// `nil` dès qu'une valeur, à quelque niveau que ce soit, ne se lit pas : une demi-paire Unicode, un nombre hors de portée.
    fileprivate static func whole(_ json: Data) -> StickerJSONValue? {
        (try? JSONDecoder().decode(StickerJSONValue.self, from: json)).flatMap { $0.isWhole ? $0 : nil }
    }

    fileprivate init?(written body: some Encodable) {
        guard let json = try? JSONEncoder().encode(body), let value = Self.whole(json) else { return nil }
        self = value
    }

    fileprivate static func fields(_ fields: [String: StickerJSONValue?]) -> StickerJSONValue { .object(fields.compactMapValues { $0 }) }

    fileprivate var isWhole: Bool {
        switch self {
        case .unreadable: false
        case .array(let items): items.allSatisfy(\.isWhole)
        case .object(let fields): fields.values.allSatisfy(\.isWhole)
        case .null, .bool, .number, .string: true
        }
    }

    /// Égalité exacte : ni l'ordre des clés ni un nul ne comptent.
    fileprivate func isSame(as other: StickerJSONValue) -> Bool {
        switch (self, other) {
        case (.string(let one), .string(let two)): one.isWritten(as: two)
        case (.array(let one), .array(let two)): one.count == two.count && zip(one, two).allSatisfy { $0.isSame(as: $1) }
        case (.object(let one), .object(let two)):
            Set(one.keys).union(two.keys).allSatisfy { (one[$0] ?? .null).isSame(as: two[$0] ?? .null) }
        default: self == other
        }
    }

    /// Tout ce que dit cette valeur, `other` le dit aussi. Un nul vaut une absence ; une liste peut sauter des places, jamais les permuter.
    fileprivate func isWithin(_ other: StickerJSONValue) -> Bool {
        switch (self, other) {
        case (.object(let mine), .object(let theirs)): mine.allSatisfy { $1 == .null || $1.isWithin(theirs[$0] ?? .null) }
        case (.array(let mine), .array(let theirs)):
            theirs.reduce(mine[...]) { rest, item in rest.first?.isWithin(item) == true ? rest.dropFirst() : rest }.isEmpty
        default: isSame(as: other)
        }
    }

    /// `defaults` pour ce qui manque.
    fileprivate func filling(_ defaults: [String: StickerJSONValue]) -> StickerJSONValue {
        guard case .object(let fields) = self else { return self }
        return .object(fields.merging(defaults) { mine, _ in mine })
    }

    /// `-0` et `0` sont le même nombre, mais s'écrivent autrement.
    fileprivate var withPlainZeros: StickerJSONValue {
        guard case .object(let fields) = self else { return self }
        return .object(fields.mapValues { $0 == .number(0) ? .number(0) : $0 })
    }

    /// Le champ `key` de chaque élément d'une liste.
    fileprivate func keeping(_ key: String) -> StickerJSONValue {
        guard case .array(let items) = self else { return self }
        return .array(items.map { $0[key] ?? .null })
    }

    /// Un corps sans ses images : le lecteur les a acceptées, et un même contenu s'écrit de plusieurs façons en base64.
    fileprivate var withoutImages: StickerJSONValue {
        guard case .object(var body) = self else { return self }
        body["author"] = body["author"]?.without("avatar")
        if case .array(let pieces)? = body["pieces"] { body["pieces"] = .array(pieces.map { $0.without("preview") }) }
        return .object(body)
    }

    /// `Data(base64Encoded:)` accepte un remplissage de trop, que les autres lecteurs refusent : la ligne qu'eux ne lisent pas n'a pas d'objet.
    fileprivate var hasStrictImages: Bool {
        let pieces: [StickerJSONValue] = if case .array(let items)? = self["pieces"] { items } else { [] }
        return ([self["author"]?["avatar"]] + pieces.map { $0["preview"] }).allSatisfy { image in
            if case .string(let text)? = image { KernelObjectReading.isBase64(text) } else { true }
        }
    }

    /// Un manifeste sans ce qui change d'une garde à l'autre ; `nil` si ce n'est pas celui d'un élément gardé.
    fileprivate var withoutKeeping: StickerJSONValue? { self["kept"]?["body"] == nil ? nil : withoutDates }

    fileprivate var poll: StickerJSONValue { self["kept"]?["body"]?["poll"] ?? .null }

    /// Un manifeste, de média ou d'élément gardé, sans ce qui change d'une garde à l'autre.
    fileprivate var withoutDates: StickerJSONValue {
        guard case .object(var manifest) = without("addedAt").without("pad").without("object") else { return self }
        if case .object(var kept)? = manifest["kept"], let body = kept["body"] {
            kept["body"] = body.without("keptAt")
            manifest["kept"] = .object(kept)
        }
        return .object(manifest)
    }

    private func without(_ key: String) -> StickerJSONValue {
        guard case .object(var fields) = self else { return self }
        fields[key] = nil
        return .object(fields)
    }
}
