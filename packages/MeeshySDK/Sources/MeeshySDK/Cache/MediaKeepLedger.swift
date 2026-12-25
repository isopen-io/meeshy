import Foundation

/// Ce que le cache disque garde d'un média venu du réseau, clé de fichier par clé de fichier.
///
/// `private, no-cache` ne se garde pas (#9478) : le droit de le lire se rejoue à chaque lecture. Le fichier déposé pour
/// le seul fond d'une conversation est servi ainsi, et le fil le peint pourtant hors ligne, une vidéo depuis un fichier
/// (#26356). L'hôte demande donc sa copie, clé par clé. `no-store` (vue unique) ne se garde jamais, demandé ou non.
struct MediaKeepLedger: Sendable {
    /// La dernière réponse interdisait la copie : ces octets ne vont ni sur le disque, ni dans le L1, ni dans le cache
    /// d'images décodées.
    private var refused: Set<String> = []
    private var asked: Set<String> = []

    /// Le refus d'avant la demande ne vaut plus : le prochain téléchargement dira si cette copie-là se garde.
    mutating func ask(for fileKey: String) {
        asked.insert(fileKey)
        refused.remove(fileKey)
    }

    mutating func refuse(_ fileKey: String) {
        refused.insert(fileKey)
    }

    mutating func admit(_ fileKey: String) {
        refused.remove(fileKey)
    }

    func refuses(_ fileKey: String) -> Bool {
        refused.contains(fileKey)
    }

    func mayPersist(_ response: URLResponse?, as fileKey: String) -> Bool {
        let directive = MediaCacheDirective(response: response)
        return directive.mayPersist || (directive == .revalidateEachUse && asked.contains(fileKey))
    }
}
