import Foundation

/// **Le cache pré-rempli (#23141 § 6, #23147)** : les packs que l'application embarque — les émotions et les
/// moments de Mee et de Meo, Mee & Meo (#23999) —, lus sans réseau dès le premier lancement, à la FORME COMMUNE
/// aux trois plateformes :
///
/// ```
/// index.json                    { "revisions": [ { "slug": "mee-emotions", "rev": 1 }, … ] }
/// aliases.json                  la table d'alias des stickers (#23999), celle de `GET /sticker-packs/aliases`
/// manifests/<slug>@<rev>.json   les octets du manifeste, tels que la passerelle les sert
/// assets/<sha16>.<ext>          les actifs, sous le nom de leur adresse (/api/v1/pack-assets/<sha16>.<ext>)
/// ```
///
/// L'index a la forme de `GET /sticker-packs/installed/revisions` sans son enveloppe, et seules les paires
/// qu'il cite se lisent. Rien n'y est cru sur parole : un manifeste passe le juge du format et doit nommer la
/// paire sous laquelle il est rangé, un actif se vérifie à son empreinte ENTIÈRE avant de servir, et ce qui ne
/// se vérifie pas se télécharge comme s'il manquait.
public struct StickerPrefilledCache: Sendable, Equatable {
    /// Le dossier qui le porte dans le paquet de l'application.
    public static let bundleFolder = "StickerPrefilledCache"
    static let maxIndexBytes = 64 * 1024

    public let directory: URL
    /// Les paires que l'index cite, dans son ordre ; aucune quand l'index manque ou ne se lit pas.
    public let revisions: [StickerPackRevisionKey]

    public init(directory: URL) {
        self.directory = directory
        self.revisions = Self.index(at: directory.appendingPathComponent("index.json"))
    }

    /// Le cache que porte ce paquet, s'il en porte un.
    public static func bundled(in bundle: Bundle) -> StickerPrefilledCache? {
        bundle.url(forResource: bundleFolder, withExtension: nil).map(StickerPrefilledCache.init(directory:))
    }

    /// Le cache de l'APPLICATION : son paquet principal d'abord, puis les paquets de ressources qu'il embarque.
    /// MeeshyUI porte le cache (`Sources/MeeshyUI/StickerPrefilledCache`, #23147) et SwiftPM le range dans son
    /// propre paquet, à la racine de celui de l'application : le SDK le trouve sans dépendre de MeeshyUI.
    public static func bundled() -> StickerPrefilledCache? {
        let embedded = (Bundle.main.urls(forResourcesWithExtension: "bundle", subdirectory: nil) ?? [])
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
            .compactMap(Bundle.init(url:))
        return ([Bundle.main] + embedded).lazy.compactMap { bundled(in: $0) }.first { !$0.revisions.isEmpty }
    }

    /// La table d'alias des stickers que l'application embarque (#23999) : un favori d'avant le découpage thématique
    /// se relit sans réseau. `nil` si le cache n'en porte pas, ou si elle ne se lit pas.
    public var aliases: StickerPackAliases? {
        let file = directory.appendingPathComponent("aliases.json")
        guard let data = try? Data(contentsOf: file), data.count <= Self.maxAliasesBytes,
              let value = try? JSONDecoder().decode(StickerJSONValue.self, from: data) else { return nil }
        return StickerPackAliases(json: value)
    }

    static let maxAliasesBytes = 2 * 1024 * 1024

    /// Les octets du manifeste de `key`, s'il est cité et présent : à juger.
    func manifestData(_ key: StickerPackRevisionKey) -> Data? {
        guard revisions.contains(key) else { return nil }
        return try? Data(contentsOf: manifestFile(key))
    }

    /// Le cache porte-t-il le manifeste de `key` ? Cité par l'index ET présent : un index qui cite un fichier
    /// absent ne fait pas croire à une synchronisation qu'elle n'a rien à télécharger.
    func hasManifest(_ key: StickerPackRevisionKey) -> Bool {
        revisions.contains(key) && FileManager.default.fileExists(atPath: manifestFile(key).path)
    }

    private func manifestFile(_ key: StickerPackRevisionKey) -> URL {
        directory.appendingPathComponent("manifests", isDirectory: true).appendingPathComponent(key.fileName)
    }

    /// Les octets que le cache range sous le nom de la variante, s'il en range : à vérifier. La variante doit
    /// être adressable (son empreinte, de l'hexadécimal) : son nom devient un chemin.
    func assetData(_ variant: StickerPackVariant) -> Data? {
        let file = directory.appendingPathComponent("assets", isDirectory: true).appendingPathComponent(variant.assetFile)
        return try? Data(contentsOf: file)
    }

    private static func index(at file: URL) -> [StickerPackRevisionKey] {
        guard let data = try? Data(contentsOf: file), data.count <= maxIndexBytes,
              let value = try? JSONDecoder().decode(StickerJSONValue.self, from: data) else { return [] }
        return StickerPackRevisionKey.list(in: value) ?? []
    }
}
