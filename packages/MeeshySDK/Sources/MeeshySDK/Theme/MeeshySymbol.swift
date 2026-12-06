import Foundation

/// Les glyphes dessinés pour Meeshy, servis par le catalogue de MeeshyUI à côté
/// des SF Symbols. Un nom de cet espace passe partout où un `systemImage`
/// circule ; `Image(meeshySymbol:)` et `UIImage(meeshySymbol:)` le résolvent.
public enum MeeshySymbol {
    /// Le pin de la carte : une goutte inversée percée, celle que dessinent
    /// aussi le web (`MapPin`) et Android (`LocationOn`). Jamais l'aiguille
    /// `mappin` de SF Symbols.
    public static let pin = "meeshy.pin"

    public static func isCustom(_ name: String) -> Bool {
        name.hasPrefix(namespace)
    }

    private static let namespace = "meeshy."
}
