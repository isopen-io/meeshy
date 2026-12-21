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

/// L'étagère où un film est publié. Le catalogue a la sienne ; les Instants du
/// catalogue (#23590) ont une étagère À CÔTÉ, avec son propre index : leurs
/// films sont tournés SANS la donnée, que le client réécrit dans le style du
/// dessin. Les films d'origine restent intacts pour les anciens clients.
public struct StickerFilmShelf: Hashable, Sendable {
    /// Le dossier des films sous `/stickers/catalogue/`.
    public let folder: String
    /// Le nom de l'index, à côté du dossier.
    public let indexName: String

    public static let catalogue = StickerFilmShelf(folder: "films", indexName: "films.json")
    public static let instants = StickerFilmShelf(folder: "films-instants", indexName: "films-instants.json")

    public var indexPath: String { "/stickers/catalogue/\(indexName)" }
}

/// Le film d'un sticker, tel que l'index l'annonce.
public struct StickerFilmRef: Hashable, Sendable {
    public let template: StickerCatalogueTemplate
    /// L'image où la boucle commence. `0` : le film boucle en entier. Au-delà :
    /// ce qui précède est une ENTRÉE, jouée une seule fois.
    public let loopFrom: Int
    /// Les seize premiers caractères du SHA-256 des octets du film.
    public let digest: String
    /// La langue de la VARIANTE d'un sticker écrit (#22995) ; `nil` pour l'original.
    public let language: String?
    /// L'étagère qui publie ce film.
    public let shelf: StickerFilmShelf

    public init(
        template: StickerCatalogueTemplate,
        loopFrom: Int,
        digest: String,
        language: String? = nil,
        shelf: StickerFilmShelf = .catalogue
    ) {
        self.template = template
        self.loopFrom = loopFrom
        self.digest = digest
        self.language = language
        self.shelf = shelf
    }

    /// Le nom du film sur l'appareil : son empreinte. Un film retourné change
    /// de nom, donc une copie périmée ne se lit jamais à sa place.
    public var fileName: String { "\(digest).lottie" }

    /// Le chemin du film sous l'origine web. L'empreinte en paramètre évite
    /// qu'un intermédiaire serve l'ancien film sous la même adresse.
    public var path: String {
        let folder = language.map { $0 + "/" } ?? ""
        return "/stickers/catalogue/\(shelf.folder)/\(template.directory)/\(folder)\(template.name).lottie?v=\(digest)"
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
    /// L'étagère que cet index décrit.
    public let shelf: StickerFilmShelf
    private let entries: [String: [String: Entry]]
    /// Les packs ÉCRITS et leurs langues, celle d'écriture en tête (#22995).
    private let written: [String: [String]]

    public init?(data: Data, shelf: StickerFilmShelf = .catalogue) {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              object["version"] as? Int == Self.supportedVersion,
              let framesPerSecond = object["fps"] as? Double, framesPerSecond > 0,
              let films = object["films"] as? [String: Any] else { return nil }
        self.framesPerSecond = framesPerSecond
        self.shelf = shelf
        self.entries = films.compactMapValues { names in
            (names as? [String: Any])?.compactMapValues { Self.entry($0) }
        }
        self.written = ((object["written"] as? [String: Any]) ?? [:]).compactMapValues { languages in
            let codes = (languages as? [String])?.filter { StickerCatalogueTemplate.isSegment(Substring($0)) } ?? []
            return codes.isEmpty ? nil : codes
        }
    }

    /// La langue dans laquelle ce lecteur VOIT un sticker écrit (#22995) —
    /// `nil` pour un pack dessiné dans une seule langue. Le prisme se descend
    /// dans l'ordre : la première de ses langues où le sticker est dessiné
    /// gagne, la langue d'écriture concourant à son rang ; aucune ⇒ la langue
    /// d'écriture. Miroir de `stickerCatalogueDrawnLanguage()` (`packages/shared`).
    public func drawnLanguage(for template: StickerCatalogueTemplate, readerLanguages: [String]) -> String? {
        guard let languages = written[template.directory], let original = languages.first else { return nil }
        let served = readerLanguages
            .map { Self.primaryLanguage($0) }
            .first { languages.contains($0) }
        return served ?? original
    }

    /// Le film de ce sticker tel que CE lecteur le voit : la variante de sa
    /// langue pour un sticker écrit, l'original sinon. Une variante que le
    /// tournage n'a pas su filmer n'a pas de film : la bulle garde l'image.
    public func film(for template: StickerCatalogueTemplate, readerLanguages: [String]) -> StickerFilmRef? {
        guard let drawn = drawnLanguage(for: template, readerLanguages: readerLanguages),
              drawn != written[template.directory]?.first else { return film(for: template) }
        return entries["\(template.directory)/\(drawn)"]?[template.name].map {
            StickerFilmRef(template: template, loopFrom: $0.loopFrom, digest: $0.digest, language: drawn, shelf: shelf)
        }
    }

    static func primaryLanguage(_ code: String) -> String {
        String(code.lowercased().split(whereSeparator: { $0 == "-" || $0 == "_" }).first ?? "")
    }

    /// Le film de ce sticker, ou `nil` s'il n'en a pas.
    public func film(for template: StickerCatalogueTemplate) -> StickerFilmRef? {
        entries[template.directory]?[template.name].map {
            StickerFilmRef(template: template, loopFrom: $0.loopFrom, digest: $0.digest, shelf: shelf)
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

    /// Les noms de fichier de tous les films de CE sticker : l'original, et
    /// ses variantes dans chaque langue où il est écrit.
    public func fileNames(for template: StickerCatalogueTemplate) -> Set<String> {
        let folders = [template.directory]
            + (written[template.directory] ?? []).map { "\(template.directory)/\($0)" }
        return Set(folders.compactMap { entries[$0]?[template.name] }.map { "\($0.digest).lottie" })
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
