import Foundation

// MARK: - Le catalogue des stickers Meeshy (#22810)
//
// Miroir de `packages/shared/types/sticker-catalogue.ts`. L'application web
// publie le catalogue sous `/stickers/catalogue/` : `core.json` (chaque
// sticker, son pack, son humeur, sa catégorie et ses mots-clés FRANÇAIS, qui
// sont aussi les clés du lexique) et un document par langue (titres, mots-clés
// traduits, libellés et mots déclencheurs des humeurs).

/// Une entrée de `core.json`. Ses clés sont courtes dans le fichier : `f` pack,
/// `t` titre français, `m` humeur, `c` catégorie, `k` mots-clés, `d` donnée
/// d'un Instant, `q` moment où il est juste (#23125), `e` emoji de repli, `s`
/// style, `w` personnage, `u` moitié d'un sticker à deux, `r` moteur de rendu.
public struct StickerCatalogueEntry: Decodable, Hashable, Sendable, Identifiable {
    public enum Render: String, Decodable, Sendable {
        /// Un dessin servi par le web, qu'iOS joue par son FILM.
        case svg
        /// Un Mee ou un Meo, que chaque client redessine.
        case mee
    }

    /// `<dossier du pack>.<nom>`.
    public let id: String
    public let pack: String
    /// Le titre français : celui des autres langues est dans leur document.
    public let title: String
    public let mood: String
    public let category: String
    public let keywords: [String]
    public let instantData: String?
    public let emoji: String?
    public let style: String?
    public let character: String?
    public let duo: StickerCatalogueDuo?
    /// Le moment où ce sticker est juste (« Mardi » le mardi) : la feuille le propose alors de lui-même.
    public let moment: StickerMomentFace?
    public let render: Render

    private enum CodingKeys: String, CodingKey {
        case id
        case pack = "f"
        case title = "t"
        case mood = "m"
        case category = "c"
        case keywords = "k"
        case instantData = "d"
        case emoji = "e"
        case style = "s"
        case character = "w"
        case duo = "u"
        case moment = "q"
        case render = "r"
    }

    public init(
        id: String, pack: String, title: String, mood: String, category: String,
        keywords: [String] = [], instantData: String? = nil, emoji: String? = nil,
        style: String? = nil, character: String? = nil, duo: StickerCatalogueDuo? = nil,
        moment: StickerMomentFace? = nil, render: Render = .svg
    ) {
        self.id = id
        self.pack = pack
        self.title = title
        self.mood = mood
        self.category = category
        self.keywords = keywords
        self.instantData = instantData
        self.emoji = emoji
        self.style = style
        self.character = character
        self.duo = duo
        self.moment = moment
        self.render = render
    }

    /// Une moitié dont le rôle est inconnu de ce binaire n'emporte pas le
    /// sticker : il reste dans le catalogue, seul. Une face de moment illisible
    /// non plus : il reste, sans moment.
    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        id = try values.decode(String.self, forKey: .id)
        pack = try values.decode(String.self, forKey: .pack)
        title = try values.decode(String.self, forKey: .title)
        mood = try values.decode(String.self, forKey: .mood)
        category = try values.decode(String.self, forKey: .category)
        keywords = try values.decodeIfPresent([String].self, forKey: .keywords) ?? []
        instantData = try values.decodeIfPresent(String.self, forKey: .instantData)
        emoji = try values.decodeIfPresent(String.self, forKey: .emoji)
        style = try values.decodeIfPresent(String.self, forKey: .style)
        character = try values.decodeIfPresent(String.self, forKey: .character)
        duo = try? values.decodeIfPresent(StickerCatalogueDuo.self, forKey: .duo)
        moment = try? values.decodeIfPresent(StickerMomentFace.self, forKey: .moment)
        render = try values.decode(Render.self, forKey: .render)
    }

    /// Le `templateId` que ce sticker porte dans un message : `cat.<id>`, ou
    /// `mee.<nom>` pour un Mee — le gabarit que tous les clients redessinent
    /// déjà.
    public var templateId: String {
        switch render {
        case .svg:
            return StickerCatalogueTemplate.prefix + id
        case .mee:
            let name = id.firstIndex(of: ".").map { String(id[id.index(after: $0)...]) } ?? id
            return "mee." + name
        }
    }
}

/// `core.json` : chaque sticker du catalogue, dans l'ordre du fichier.
///
/// La lecture est tolérante ENTRÉE PAR ENTRÉE : une ligne illisible retire un
/// sticker, jamais le catalogue. Une version inconnue, elle, retire tout.
public struct StickerCatalogueCore: Decodable, Equatable, Sendable {
    public static let supportedVersion = 1
    public static let documentName = "core"

    public let version: Int
    /// Les humeurs, dans l'ordre où la feuille les présente.
    public let moods: [String]
    public let stickers: [StickerCatalogueEntry]

    private enum CodingKeys: String, CodingKey {
        case version, moods, stickers
    }

    private struct Lossy<Value: Decodable>: Decodable {
        let value: Value?

        init(from decoder: Decoder) throws {
            value = try? Value(from: decoder)
        }
    }

    public init(version: Int = StickerCatalogueCore.supportedVersion, moods: [String], stickers: [StickerCatalogueEntry]) {
        self.version = version
        self.moods = moods
        self.stickers = stickers
    }

    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        version = try values.decode(Int.self, forKey: .version)
        moods = try values.decode([String].self, forKey: .moods)
        stickers = try values.decode([Lossy<StickerCatalogueEntry>].self, forKey: .stickers).compactMap(\.value)
    }

    /// `nil` pour un fichier illisible ou d'une version que ce binaire ne
    /// connaît pas.
    public init?(data: Data) {
        guard let core = try? JSONDecoder().decode(StickerCatalogueCore.self, from: data),
              core.version == Self.supportedVersion else { return nil }
        self = core
    }
}

/// Le document d'une langue : `<langue>.json`.
public struct StickerCatalogueLanguageDocument: Decodable, Equatable, Sendable {
    public struct Mood: Decodable, Equatable, Sendable {
        public let label: String
        /// Les mots qui trahissent cette humeur dans un message.
        public let words: [String]

        public init(label: String, words: [String]) {
            self.label = label
            self.words = words
        }
    }

    public struct Pack: Decodable, Equatable, Sendable {
        public let name: String
        public let description: String

        public init(name: String, description: String) {
            self.name = name
            self.description = description
        }
    }

    /// La langue des CLÉS du lexique : son document ne traduit rien, le
    /// catalogue lui-même en tient lieu.
    public static let keyLanguage = "fr"

    public let lang: String
    public let moods: [String: Mood]
    public let categories: [String: String]
    public let packs: [String: Pack]
    public let titles: [String: String]
    public let keywords: [String: [String]]

    private enum CodingKeys: String, CodingKey {
        case lang, moods, categories, packs, titles, keywords
    }

    public init(
        lang: String, moods: [String: Mood] = [:], categories: [String: String] = [:],
        packs: [String: Pack] = [:], titles: [String: String] = [:], keywords: [String: [String]] = [:]
    ) {
        self.lang = lang
        self.moods = moods
        self.categories = categories
        self.packs = packs
        self.titles = titles
        self.keywords = keywords
    }

    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        lang = try values.decode(String.self, forKey: .lang)
        moods = try values.decodeIfPresent([String: Mood].self, forKey: .moods) ?? [:]
        categories = try values.decodeIfPresent([String: String].self, forKey: .categories) ?? [:]
        packs = try values.decodeIfPresent([String: Pack].self, forKey: .packs) ?? [:]
        titles = try values.decodeIfPresent([String: String].self, forKey: .titles) ?? [:]
        keywords = try values.decodeIfPresent([String: [String]].self, forKey: .keywords) ?? [:]
    }

    public init?(data: Data) {
        guard let document = try? JSONDecoder().decode(StickerCatalogueLanguageDocument.self, from: data) else { return nil }
        self = document
    }

    /// Le titre d'un sticker dans cette langue ; le titre français à défaut.
    public func title(of entry: StickerCatalogueEntry) -> String {
        lang == Self.keyLanguage ? entry.title : (titles[entry.id] ?? entry.title)
    }

    /// Les mots-clés d'un sticker dans cette langue : la clé française, ou ses
    /// traductions.
    public func keywords(of entry: StickerCatalogueEntry) -> [String] {
        lang == Self.keyLanguage ? entry.keywords : entry.keywords.flatMap { keywords[$0] ?? [] }
    }
}

/// Le catalogue lu pour un lecteur : le noyau et les documents de ses langues,
/// dans leur ordre.
public struct StickerCatalogue: Equatable, Sendable {
    public let core: StickerCatalogueCore
    public let documents: [StickerCatalogueLanguageDocument]

    public init(core: StickerCatalogueCore, documents: [StickerCatalogueLanguageDocument]) {
        self.core = core
        self.documents = documents
    }
}

/// Les langues du catalogue, et celles qu'un lecteur indexe.
public enum StickerCatalogueLanguages {
    public static let supported = ["fr", "en", "es", "pt", "it", "de", "ar"]
    public static let fallback = "en"

    /// La langue du catalogue qui sert une langue d'interface : elle-même si
    /// le catalogue la parle, l'anglais sinon.
    public static func language(for interfaceLanguage: String) -> String {
        let code = interfaceLanguage.split(whereSeparator: { $0 == "-" || $0 == "_" }).first.map { $0.lowercased() } ?? ""
        return supported.contains(code) ? code : fallback
    }

    /// Les langues indexées pour un lecteur : la sienne en tête, puis le
    /// français (la langue des clés) et l'anglais, que tout le monde tape
    /// (« OMG », « love »).
    public static func indexed(for interfaceLanguage: String) -> [String] {
        [language(for: interfaceLanguage), StickerCatalogueLanguageDocument.keyLanguage, fallback]
            .reduce(into: [String]()) { languages, language in
                if !languages.contains(language) { languages.append(language) }
            }
    }
}

/// Un pack du catalogue, dans l'ordre où la feuille les présente : ce que le
/// porteur a validé d'abord, les aperçus et les archives ensuite.
public struct StickerCataloguePack: Equatable, Sendable, Identifiable {
    public enum Stage: String, Sendable {
        case stable
        /// Un travail dont le dessin attend encore sa décision.
        case preview
        /// Les premiers tours, gardés.
        case archive
    }

    public let slug: String
    public let stage: Stage

    public var id: String { slug }

    public init(slug: String, stage: Stage) {
        self.slug = slug
        self.stage = stage
    }

    /// Les packs dessinés que ce binaire connaît. Les trois packs Mee n'y sont
    /// pas : la feuille a déjà leurs pages.
    public static let drawn: [StickerCataloguePack] = [
        StickerCataloguePack(slug: "meeshy-animes", stage: .stable),
        StickerCataloguePack(slug: "meeshy-fait-main", stage: .stable),
        StickerCataloguePack(slug: "meeshy-instants-heure", stage: .stable),
        StickerCataloguePack(slug: "meeshy-instants-jours", stage: .stable),
        StickerCataloguePack(slug: "meeshy-instants-meteo", stage: .stable),
        StickerCataloguePack(slug: "meeshy-instants-route", stage: .stable),
        StickerCataloguePack(slug: "meeshy-instants-voyage", stage: .stable),
        StickerCataloguePack(slug: "meeshy-instants-mouvement", stage: .stable),
        StickerCataloguePack(slug: "meeshy-instants-routines", stage: .stable),
        StickerCataloguePack(slug: "meeshy-instants-telephone", stage: .stable),
        StickerCataloguePack(slug: "meeshy-instants-ecrans", stage: .stable),
        StickerCataloguePack(slug: "meeshy-instants-lien", stage: .stable),
        StickerCataloguePack(slug: "meeshy-instants-quotidien", stage: .stable),
        StickerCataloguePack(slug: "meeshy-instants-fetes", stage: .stable),
        StickerCataloguePack(slug: "meeshy-instants-jeux", stage: .stable),
        StickerCataloguePack(slug: "meeshy-monde-reel", stage: .stable),
        StickerCataloguePack(slug: "mee-meo-nouveau-trait", stage: .stable),
        StickerCataloguePack(slug: "meeshy-v1", stage: .archive),
    ]

    /// Les packs à présenter pour ces stickers : les connus dans leur ordre,
    /// puis ceux que le catalogue a gagnés depuis ce binaire, dans l'ordre où
    /// ils y paraissent. Un pack sans sticker n'a pas de puce.
    public static func offered(for stickers: [StickerCatalogueEntry]) -> [StickerCataloguePack] {
        let present = stickers.reduce(into: [String]()) { slugs, entry in
            if !slugs.contains(entry.pack) { slugs.append(entry.pack) }
        }
        let known = drawn.filter { present.contains($0.slug) }
        let knownSlugs = Set(drawn.map(\.slug))
        let gained = present.filter { !knownSlugs.contains($0) }.map { StickerCataloguePack(slug: $0, stage: .stable) }
        return known + gained
    }
}
