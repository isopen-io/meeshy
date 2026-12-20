import Foundation

/// **Les nouveaux gestes des messages, en bêta** (#25116, décision D5).
/// Allumé, tenir une bulle y répond (citation, clavier, barre
/// d'emojis au-dessus) et deux touchers ouvrent le menu Meeshy entier ;
/// éteint, les gestes d'avant restent intacts.
///
/// Résolution : surcharge process (`"1"`/`"0"`, tests UI et TestFlight) → la
/// clé propre si elle a été écrite, dans les deux sens → le défaut du BUILD :
/// allumé en Debug, éteint en Release. L'interrupteur vit dans Réglages ›
/// Bêta, visible dans tous les builds.
nonisolated enum MessageGestureBetaFlag {
    static let userDefaultsKey = "meeshy.flag.message_gestures"
    static let environmentKey = "MEESHY_FLAG_MESSAGE_GESTURES"

    static var isDebugBuild: Bool {
        #if DEBUG
        return true
        #else
        return false
        #endif
    }

    /// Injectable : les tests passent leur `UserDefaults`, leur environnement
    /// et leur type de build, jamais `.standard` ni le vrai `ProcessInfo`.
    /// `bool(forKey:)` et non un cast : une clé posée en argument de lancement
    /// est une chaîne, que seul `bool(forKey:)` sait lire.
    static func isEnabled(
        defaults: UserDefaults = .standard,
        environment: [String: String] = ProcessEnvironmentSnapshot.current,
        isDebugBuild: Bool = MessageGestureBetaFlag.isDebugBuild
    ) -> Bool {
        switch environment[environmentKey] {
        case "1": return true
        case "0": return false
        default: break
        }
        guard defaults.object(forKey: userDefaultsKey) != nil else { return isDebugBuild }
        return defaults.bool(forKey: userDefaultsKey)
    }

    /// L'écrivain de l'interrupteur des Réglages. Il ÉCRIT la valeur dans les
    /// deux sens : un choix fait en Debug survit au changement de défaut.
    static func setEnabled(_ enabled: Bool, defaults: UserDefaults = .standard) {
        defaults.set(enabled, forKey: userDefaultsKey)
    }

    static var isOn: Bool { isEnabled() }
}
