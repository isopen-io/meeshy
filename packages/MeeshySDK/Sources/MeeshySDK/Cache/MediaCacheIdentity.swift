import Foundation

/// **L'identité d'un média dans les caches de l'appareil** (#25229).
///
/// La passerelle sert un fichier protégé par une adresse signée
/// (`…/attachments/signed/<jeton>/<clé>`) dont le jeton change à chaque pas
/// d'heure. Le fichier, lui, reste le même : son identité est l'adresse de sa
/// clé de stockage, celle qu'il aurait sans signature. L'adresse signée ne sert
/// qu'à parler au réseau.
///
/// Seul site de cette règle : `DiskCacheStore.fileKey(for:)` l'applique, donc
/// présence, lecture, purge et épinglage la suivent sans la connaître.
public enum MediaCacheIdentity {

    /// L'adresse stable du fichier que `address` désigne. Toute adresse qui
    /// n'est pas signée revient inchangée, préfixe de clé (`thumb:`) compris.
    public static func stableAddress(of address: String) -> String {
        SignedMediaAddress(address)?.stable ?? address
    }

    /// Deux adresses désignent-elles le même fichier, une fois résolues ?
    public static func sameFile(_ first: String, _ second: String) -> Bool {
        resolvedStableAddress(of: first) == resolvedStableAddress(of: second)
    }

    /// L'adresse stable d'une valeur telle que le serveur la rend : clé de
    /// stockage nue, chemin relatif ou adresse complète.
    public static func resolvedStableAddress(of served: String) -> String {
        stableAddress(of: MeeshyConfig.resolveMediaURL(served)?.absoluteString ?? served)
    }
}
