import Foundation

/// **La cage de lecture des médias locaux** (#10789). Un média `file://` absent d'un cache ne se lit que sous une
/// racine que l'app a déclarée — le dossier protégé où elle déchiffre les pièces chiffrées de bout en bout. Aucune
/// racine par défaut. Modèle de menace : une URL `file://` servie par la passerelle ou par un pair ne fait lire
/// aucun autre fichier de l'app, ni par `..`, ni par un lien symbolique.
public enum LocalMediaReadCage {
    private static let roots = Locked<[URL]>([])

    /// Déclare une racine de lecture. Appelé par l'app, jamais avec une adresse venue du réseau.
    public static func allowReads(under root: URL) {
        let canonical = canonicalPath(of: root)
        roots.mutate { roots in
            if !roots.contains(where: { canonicalPath(of: $0) == canonical }) { roots.append(root) }
        }
    }

    /// Les octets d'un média local, lus là où il est et jamais recopiés : le clair d'une pièce chiffrée de bout en
    /// bout ne gagne pas une copie dans un cache qui n'a pas sa protection. `nil` hors d'une racine déclarée, chemin
    /// standardisé et liens résolus : l'appel suit alors la règle http/https de `DiskCacheStore.remoteURL`.
    static func bytes(of urlString: String) -> Data? {
        guard let url = URL(string: urlString), url.isFileURL else { return nil }
        let path = canonicalPath(of: url)
        let allowed = roots.read { $0 }
        guard allowed.contains(where: { path.hasPrefix(canonicalPath(of: $0) + "/") }),
              FileManager.default.fileExists(atPath: path) else { return nil }
        return try? Data(contentsOf: URL(fileURLWithPath: path))
    }

    /// `urlString` désigne-t-il un fichier de ces racines, présent ou pas encore ? Seul le DOSSIER se compare, liens
    /// résolus : un fichier attendu n'a pas encore de chemin à résoudre.
    public static func holds(_ urlString: String) -> Bool {
        guard let url = URL(string: urlString), url.isFileURL else { return false }
        let folder = canonicalPath(of: url.standardizedFileURL.deletingLastPathComponent()) + "/"
        return roots.read { $0 }.contains { folder.hasPrefix(canonicalPath(of: $0) + "/") }
    }

    /// Ce qu'on peut lire à l'adresse d'une pièce : une adresse servie par le réseau, ou un fichier de ces racines —
    /// jamais un autre fichier de l'app qu'une réponse de la passerelle aurait désigné.
    public static func admits(_ urlString: String) -> Bool {
        URL(string: urlString)?.isFileURL != true || holds(urlString)
    }

    private static func canonicalPath(of url: URL) -> String {
        url.standardizedFileURL.resolvingSymlinksInPath().path
    }
}
