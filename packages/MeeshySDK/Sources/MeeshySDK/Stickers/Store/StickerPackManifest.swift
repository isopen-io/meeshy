import Foundation

/// **Un manifeste de version et l'empreinte de SES octets (#23431).** Un sticker scellé dans une conversation
/// chiffrée cite cette empreinte (`stickerRevision`) : c'est contre elle que le destinataire juge le manifeste
/// que la passerelle lui sert sous la même paire `(pack, rev)`. L'empreinte est le SHA-256, en hexadécimal
/// minuscule, des octets tels que la passerelle les sert et que l'appareil les garde — l'`ETag` fort de la route.
public struct StickerPackManifest: Hashable, Sendable {
    public let revision: StickerPackRevision
    public let digest: String

    public init(revision: StickerPackRevision, digest: String) {
        self.revision = revision
        self.digest = digest
    }
}

/// Ce qui sert un manifeste AVEC l'empreinte de ses octets.
public protocol StickerPackManifestProviding: Sendable {
    /// Le manifeste de `key` s'il est déjà sur l'appareil (mémoire, disque, cache pré-rempli) ; jamais de réseau.
    func storedManifest(_ key: StickerPackRevisionKey) async -> StickerPackManifest?

    /// Le même, téléchargé s'il manque (trois essais, comme `revision(_:)`). Jette `StickerStoreError`.
    func manifest(_ key: StickerPackRevisionKey) async throws -> StickerPackManifest
}
