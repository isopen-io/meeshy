import CryptoKit
import Foundation

/// **L'identité d'une SOURCE de sticker, calculée AVANT toute conversion** (#23150, décision #23141 § 5).
///
/// Deux formes, et seulement deux — celles que la passerelle admet (`readStickerSourceKey`,
/// `packages/shared/types/sticker-definition.ts`) :
///   - `genmoji:<contentIdentifier>` pour un Genmoji ou un sticker du clavier (`NSAdaptiveImageGlyph`) : le même
///     glyphe garde la même clé d'un collage à l'autre, quel que soit le rendu qu'on en tire ;
///   - `sha256:<64 hexadécimaux minuscules>` des octets REÇUS pour tout le reste — jamais des octets convertis,
///     sans quoi deux appareils qui convertissent différemment rangeraient deux fois la même image.
///
/// La clé dit « cette source, l'ai-je déjà ? » sans un octet : c'est ce qui permet à un sticker déjà rangé de
/// repartir sans téléversement.
public struct StickerSourceKey: Hashable, Sendable, Codable, CustomStringConvertible {
    /// La plus longue forme d'un identifiant de Genmoji admise par la passerelle.
    public static let maxGenmojiIDLength = 200

    private static let genmojiPrefix = "genmoji:"
    private static let bytesPrefix = "sha256:"

    public let rawValue: String

    private init(validRawValue: String) {
        rawValue = validRawValue
    }

    /// La clé lue telle quelle (disque, réponse), ou `nil` si elle n'a aucune des deux formes.
    public init?(rawValue: String) {
        guard Self.isGenmojiForm(rawValue) || Self.isBytesForm(rawValue) else { return nil }
        self.init(validRawValue: rawValue)
    }

    /// La clé d'un Genmoji, ou `nil` si son identifiant de contenu sort de l'ASCII visible ou des bornes : l'appelant
    /// retombe alors sur l'empreinte des octets reçus.
    public static func genmoji(contentIdentifier: String) -> StickerSourceKey? {
        StickerSourceKey(rawValue: genmojiPrefix + contentIdentifier)
    }

    /// La clé des octets reçus : leur SHA-256 en hexadécimal minuscule.
    public static func bytes(_ data: Data) -> StickerSourceKey {
        let hex = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        return StickerSourceKey(validRawValue: bytesPrefix + hex)
    }

    public var isGenmoji: Bool { rawValue.hasPrefix(Self.genmojiPrefix) }

    /// Un NOM DE FICHIER sûr qui désigne cette source dans un dossier local : jamais la clé elle-même, dont un
    /// identifiant de Genmoji peut porter `/` ou `.`.
    public var localFileName: String {
        "src-" + SHA256.hash(data: Data(rawValue.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    public var description: String { rawValue }

    private static func isGenmojiForm(_ value: String) -> Bool {
        guard value.hasPrefix(genmojiPrefix) else { return false }
        let id = value.utf8.dropFirst(genmojiPrefix.utf8.count)
        return (1...maxGenmojiIDLength).contains(id.count) && id.allSatisfy { (0x21...0x7E).contains($0) }
    }

    private static func isBytesForm(_ value: String) -> Bool {
        guard value.hasPrefix(bytesPrefix) else { return false }
        let hex = value.utf8.dropFirst(bytesPrefix.utf8.count)
        return hex.count == 64 && hex.allSatisfy { (0x30...0x39).contains($0) || (0x61...0x66).contains($0) }
    }

    public init(from decoder: any Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        guard let key = StickerSourceKey(rawValue: raw) else {
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Clé de source de sticker invalide"))
        }
        self = key
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }
}
