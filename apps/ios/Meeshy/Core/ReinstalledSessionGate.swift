import Foundation
import MeeshySDK

/// **L'app réinstallée ne rouvre pas seule une session quand l'iPhone portait des codes de chats** (#26891).
///
/// Le trousseau survit à la désinstallation : jetons et codes y sont toujours. Sans cette garde, désinstaller puis
/// réinstaller rendait le compte ouvert. Chaque compte gardé redemande donc sa connexion ; les codes, eux, restent.
/// Sans aucun code, la session revient seule, comme avant.
///
/// Une mise à jour ne ferme jamais rien : le fichier des préférences de l'app, écrit dès son premier lancement et effacé
/// avec elle, dit que cette installation a déjà servi. Il se constate avant toute écriture du processus
/// (`noteLaunch`), et sa seule présence suffit, même quand son contenu ne se lit pas encore.
@MainActor
struct ReinstalledSessionGate {
    /// Posée au premier lancement d'une installation, retirée une fois la question tranchée : un lancement interrompu la rejoue.
    nonisolated static let unsettledKey = "meeshy.installation.sessionsUnsettled"

    var defaults: UserDefaults = .standard
    /// `nil` : le coffre des codes ne se lit pas encore.
    var holdsCodes: @MainActor () -> Bool? = { KeychainConversationLockVault().holdsCodes() }
    var closeSessions: @MainActor () -> Void = { StoredSessions.close() }

    static var preferencesFile: URL {
        URL.libraryDirectory
            .appending(path: "Preferences", directoryHint: .isDirectory)
            .appending(path: "\(Bundle.main.bundleIdentifier ?? "me.meeshy.app").plist", directoryHint: .notDirectory)
    }

    /// À l'entrée du processus, avant que quoi que ce soit n'écrive une préférence.
    static func noteLaunch(
        preferences: URL = ReinstalledSessionGate.preferencesFile,
        defaults: UserDefaults = .standard,
        environment: [String: String] = ProcessInfo.processInfo.environment
    ) {
        guard !AppDatabase.runsUnderTestHarness(environment: environment),
              !FileManager.default.fileExists(atPath: preferences.path) else { return }
        defaults.set(true, forKey: unsettledKey)
    }

    /// Avant qu'un jeton ne soit lu, écran ou réveil en arrière-plan. Un coffre illisible laisse la question ouverte, et rien ne se rouvre
    /// d'ici là : sur une installation neuve, redemander la connexion ne perd rien.
    func settle() {
        guard defaults.bool(forKey: Self.unsettledKey) else { return }
        let held = holdsCodes()
        if held != false { closeSessions() }
        if held != nil { defaults.removeObject(forKey: Self.unsettledKey) }
    }

    /// Une connexion vient d'aboutir : la session ouverte n'est plus celle d'avant la réinstallation, et la question
    /// restée ouverte ne la referme pas au lancement suivant.
    func noteSessionOpened() {
        guard defaults.bool(forKey: Self.unsettledKey) else { return }
        defaults.removeObject(forKey: Self.unsettledKey)
    }
}
