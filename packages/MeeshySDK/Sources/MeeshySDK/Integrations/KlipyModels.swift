import Foundation

// MARK: - Ce que KLIPY sert (#22998)

/// GIF ou sticker : KLIPY range les deux sous des chemins jumeaux.
public enum KlipyKind: String, CaseIterable, Hashable, Sendable {
    case gifs
    case stickers
}

/// Un rendu servi par le CDN de KLIPY, chargé tel quel : l'URL n'est jamais réécrite.
public struct KlipyRendition: Equatable, Hashable, Sendable {
    public let url: URL
    public let width: Int
    public let height: Int

    public init(url: URL, width: Int, height: Int) {
        self.url = url
        self.width = width
        self.height = height
    }
}

/// Un GIF ou un sticker de KLIPY : l'aperçu animé pour la grille, le rendu GIF pour l'envoi.
public struct KlipyMedia: Equatable, Hashable, Identifiable, Sendable {
    /// Le `slug` de KLIPY, qui sert aussi au signalement d'envoi.
    public let id: String
    public let kind: KlipyKind
    public let title: String
    public let preview: KlipyRendition
    public let full: KlipyRendition

    public init(id: String, kind: KlipyKind, title: String, preview: KlipyRendition, full: KlipyRendition) {
        self.id = id
        self.kind = kind
        self.title = title
        self.preview = preview
        self.full = full
    }
}

public struct KlipyPage: Equatable, Sendable {
    public let items: [KlipyMedia]
    public let page: Int
    public let hasNext: Bool

    public init(items: [KlipyMedia], page: Int, hasNext: Bool) {
        self.items = items
        self.page = page
        self.hasNext = hasNext
    }
}

public enum KlipyError: Error, Equatable, Sendable {
    case status(Int)
    case shape
}

/// **La lecture d'une page KLIPY**, la même règle que le relais de la passerelle
/// (`services/gateway/src/services/gifs/klipyGifs.ts`) : un élément sans rendu
/// https du CDN de KLIPY, une publicité ou un élément malformé est écarté ; les
/// autres gardent l'ordre du fournisseur.
public enum KlipyDecoding {
    static let previewOrder: [(String, String)] = [("sm", "webp"), ("sm", "gif"), ("xs", "webp"), ("xs", "gif"), ("md", "webp"), ("md", "gif")]
    static let fullOrder: [(String, String)] = [("md", "gif"), ("hd", "gif"), ("sm", "gif")]

    private struct Rendition: Decodable {
        let url: String
        let width: Double
        let height: Double
    }

    private typealias Sizes = [String: Lenient<[String: Lenient<Rendition>]>]

    private struct Item: Decodable {
        let slug: String
        let title: String?
        let type: String?
        let file: Sizes?
        let files: Sizes?

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            slug = try c.decode(String.self, forKey: .slug)
            title = try? c.decodeIfPresent(String.self, forKey: .title)
            type = try? c.decodeIfPresent(String.self, forKey: .type)
            file = try? c.decodeIfPresent(Sizes.self, forKey: .file)
            files = try? c.decodeIfPresent(Sizes.self, forKey: .files)
        }

        private enum CodingKeys: String, CodingKey { case slug, title, type, file, files }
    }

    private struct Lenient<T: Decodable>: Decodable {
        let value: T?
        init(from decoder: Decoder) throws { value = try? T(from: decoder) }
    }

    public static func page(_ data: Data, kind: KlipyKind, requested: Int) throws -> KlipyPage {
        guard let envelope = try? JSONDecoder().decode(LenientEnvelope.self, from: data) else { throw KlipyError.shape }
        let items = envelope.data.data.compactMap { $0.value.flatMap { media(from: $0, kind: kind) } }
        return KlipyPage(items: items, page: envelope.data.current_page ?? requested, hasNext: envelope.data.has_next ?? false)
    }

    /// La réponse de `items?slugs=` : la même lecture élément par élément que les pages, que KLIPY range la liste
    /// sous `data.data` (forme des pages) ou directement sous `data`.
    public static func items(_ data: Data, kind: KlipyKind) throws -> [KlipyMedia] {
        if let envelope = try? JSONDecoder().decode(LenientEnvelope.self, from: data) {
            return envelope.data.data.compactMap { $0.value.flatMap { media(from: $0, kind: kind) } }
        }
        guard let flat = try? JSONDecoder().decode(FlatEnvelope.self, from: data) else { throw KlipyError.shape }
        return flat.data.compactMap { $0.value.flatMap { media(from: $0, kind: kind) } }
    }

    private struct FlatEnvelope: Decodable {
        let data: [Lenient<Item>]
    }

    private struct LenientEnvelope: Decodable {
        struct Body: Decodable {
            let data: [Lenient<Item>]
            let current_page: Int?
            let has_next: Bool?
        }
        let data: Body
    }

    private static func media(from item: Item, kind: KlipyKind) -> KlipyMedia? {
        guard item.type != "ad", isServableSlug(item.slug), (item.title?.count ?? 0) <= 300,
              let sizes = item.file ?? item.files,
              let preview = first(in: sizes, order: previewOrder),
              let full = first(in: sizes, order: fullOrder) else { return nil }
        return KlipyMedia(id: item.slug, kind: kind, title: (item.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines),
                          preview: preview, full: full)
    }

    private static func first(in sizes: Sizes, order: [(String, String)]) -> KlipyRendition? {
        for (size, format) in order {
            guard let raw = sizes[size]?.value?[format]?.value, let url = URL(string: raw.url), isKlipyMedia(url),
                  raw.width >= 1, raw.height >= 1 else { continue }
            return KlipyRendition(url: url, width: Int(raw.width), height: Int(raw.height))
        }
        return nil
    }

    /// Le slug s'écrit dans le CHEMIN du signalement d'envoi et voyage dans la référence d'un message : seul un
    /// slug de la grammaire des références (`^[A-Za-z0-9._~-]+$`, 200 au plus, jamais que des points) est servi,
    /// pour que le panneau ne propose aucun média qui ne pourrait pas partir (#23146).
    static func isServableSlug(_ slug: String) -> Bool {
        StickerRefPattern.isProviderSlug(slug)
    }

    /// Seul le CDN de KLIPY, en https, est chargé par l'appareil.
    static func isKlipyMedia(_ url: URL) -> Bool {
        guard url.scheme == "https", let host = url.host?.lowercased() else { return false }
        return host == "klipy.com" || host.hasSuffix(".klipy.com")
    }
}
