import Foundation

// MARK: - Le film d'un sticker du catalogue (#22856)
//
// Un sticker du catalogue Meeshy est un SVG animé sur le web. Ailleurs, il est
// un FILM : un `.lottie` vectoriel mesuré image par image dans un navigateur,
// publié sous `/stickers/catalogue/films/<dossier>/<nom>.lottie` avec un index
// `films.json` qui dit, pour chaque sticker, où son film boucle et l'empreinte
// de ses octets. Un sticker absent de l'index n'a pas de film : le client garde
// le PNG joint au message.

/// Un sticker du catalogue, lu dans le `templateId` d'un message : `cat.<dossier>.<nom>`.
///
/// Les deux segments ne portent que `a-z`, `0-9` et `-` : ils deviennent des
/// segments de chemin d'une adresse, et rien d'autre n'y entre.
public struct StickerCatalogueTemplate: Hashable, Sendable {
    public static let prefix = "cat."

    public let directory: String
    public let name: String

    public init?(templateId: String?) {
        guard let templateId, templateId.hasPrefix(Self.prefix) else { return nil }
        let segments = templateId.dropFirst(Self.prefix.count)
            .split(separator: ".", omittingEmptySubsequences: false)
        guard segments.count == 2, segments.allSatisfy({ Self.isSegment($0) }) else { return nil }
        self.directory = String(segments[0])
        self.name = String(segments[1])
    }

    public var templateId: String { "\(Self.prefix)\(directory).\(name)" }

    static func isSegment(_ segment: Substring) -> Bool {
        !segment.isEmpty && segment.utf8.allSatisfy { byte in
            (0x61...0x7a).contains(byte) || (0x30...0x39).contains(byte) || byte == 0x2d
        }
    }
}

/// Le film d'un sticker, tel que l'index l'annonce.
public struct StickerFilmRef: Hashable, Sendable {
    public let template: StickerCatalogueTemplate
    /// L'image où la boucle commence. `0` : le film boucle en entier. Au-delà :
    /// ce qui précède est une ENTRÉE, jouée une seule fois.
    public let loopFrom: Int
    /// Les seize premiers caractères du SHA-256 des octets du film.
    public let digest: String

    public init(template: StickerCatalogueTemplate, loopFrom: Int, digest: String) {
        self.template = template
        self.loopFrom = loopFrom
        self.digest = digest
    }

    /// Le nom du film sur l'appareil : son empreinte. Un film retourné change
    /// de nom, donc une copie périmée ne se lit jamais à sa place.
    public var fileName: String { "\(digest).lottie" }

    /// Le chemin du film sous l'origine web. L'empreinte en paramètre évite
    /// qu'un intermédiaire serve l'ancien film sous la même adresse.
    public var path: String {
        "/stickers/catalogue/films/\(template.directory)/\(template.name).lottie?v=\(digest)"
    }
}

/// L'index des films du catalogue : `films.json`.
///
/// `{ "version": 1, "fps": 30, "films": { "<dossier>": { "<nom>": ["<source>", <loopFrom>, "<empreinte>"] } } }`
///
/// La lecture est tolérante ENTRÉE PAR ENTRÉE : une ligne illisible retire un
/// film, jamais l'index. Une version inconnue, elle, retire tout — un client
/// ne devine pas un format qu'il ne connaît pas.
public struct StickerFilmIndex: Sendable, Equatable {
    public static let supportedVersion = 1
    public static let path = "/stickers/catalogue/films.json"

    struct Entry: Sendable, Equatable {
        let loopFrom: Int
        let digest: String
    }

    public let framesPerSecond: Double
    private let entries: [String: [String: Entry]]

    public init?(data: Data) {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              object["version"] as? Int == Self.supportedVersion,
              let framesPerSecond = object["fps"] as? Double, framesPerSecond > 0,
              let films = object["films"] as? [String: Any] else { return nil }
        self.framesPerSecond = framesPerSecond
        self.entries = films.compactMapValues { names in
            (names as? [String: Any])?.compactMapValues { Self.entry($0) }
        }
    }

    /// Le film de ce sticker, ou `nil` s'il n'en a pas.
    public func film(for template: StickerCatalogueTemplate) -> StickerFilmRef? {
        entries[template.directory]?[template.name].map {
            StickerFilmRef(template: template, loopFrom: $0.loopFrom, digest: $0.digest)
        }
    }

    /// Ce `templateId` désigne-t-il un sticker du catalogue qui a un film ?
    public func hasFilm(templateId: String?) -> Bool {
        StickerCatalogueTemplate(templateId: templateId).flatMap { film(for: $0) } != nil
    }

    /// Le nombre de stickers qui ont un film.
    public var count: Int {
        entries.values.reduce(0) { $0 + $1.count }
    }

    /// Les noms de fichier de tous les films annoncés.
    public var fileNames: Set<String> {
        Set(entries.values.flatMap { $0.values.map { "\($0.digest).lottie" } })
    }

    private static func entry(_ json: Any) -> Entry? {
        guard let row = json as? [Any], row.count >= 3,
              let loopFrom = row[1] as? Int, loopFrom >= 0,
              let digest = row[2] as? String, isDigest(digest) else { return nil }
        return Entry(loopFrom: loopFrom, digest: digest)
    }

    static func isDigest(_ text: String) -> Bool {
        text.utf8.count == 16 && text.utf8.allSatisfy { byte in
            (0x30...0x39).contains(byte) || (0x61...0x66).contains(byte)
        }
    }
}
