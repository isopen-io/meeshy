import Foundation

/// La copie DEMANDÉE d'un média que le serveur fait relire à chaque usage (#26356) : voir `MediaKeepLedger`.
extension DiskCacheStore {
    public func keepCopy(of key: String) {
        keeping.ask(for: Self.fileKey(for: key))
    }

    /// La dernière réponse interdisait de garder ce média : le redemander pour en faire un fichier le téléchargerait pour rien.
    public func refusesStorage(of key: String) -> Bool {
        keeping.refuses(Self.fileKey(for: key))
    }
}
