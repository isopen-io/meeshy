import Foundation
import MeeshySDK

/// L'app annonce `identity-ref` (#23276) : `GET /conversations` lui sert alors chaque personne qu'elle connaît déjà
/// réduite à `{ id, identityVersion }`, et `ConversationIdentityHydrator` la complète depuis `KnownPeopleCache` avant
/// toute conversion ou écriture en cache. Seule l'app lève la capacité ; l'extension de notification ne lance pas ce
/// code, donc ne l'annonce pas.
///
/// Un drapeau qu'on peut couper : `MEESHY_FLAG_IDENTITY_REF` (`0`/`1`) prime sur `UserDefaults`
/// (`meeshy.flag.identity_ref`). L'annonce est ACTIVE par défaut : la passerelle sert la liste entière à un lecteur
/// dont le budget d'identités est bas ou indisponible (#23289, #23290, #23292), et le client relit la page sans
/// l'en-tête quand une identité ne se résout pas (#23296). La couper rend la charge entière d'avant.
nonisolated enum IdentityRefAnnouncement {
    static let userDefaultsKey = "meeshy.flag.identity_ref"
    static let environmentKey = "MEESHY_FLAG_IDENTITY_REF"

    static let isEnabledByDefault = true

    static func isEnabled(defaults: UserDefaults, environment: [String: String]) -> Bool {
        switch environment[environmentKey] {
        case "1": return true
        case "0": return false
        default: return defaults.object(forKey: userDefaultsKey) as? Bool ?? isEnabledByDefault
        }
    }

    /// Les capacités que le drapeau lève : la liste, puis les messages, le fil et les commentaires (#23301), chacune
    /// complétée par son hydratation — `ConversationIdentityHydrator` pour la liste, `SurfaceIdentityHydrator` pour
    /// les trois autres, qui ne l'annoncent que dans les lectures qu'il complète.
    static let capabilities: [ClientCapability] = [.identityRef, .identityRefMessages, .identityRefFeed, .identityRefComments]

    /// À appeler au lancement de l'app, avant sa première requête.
    static func apply(defaults: UserDefaults = .standard, environment: [String: String] = ProcessInfo.processInfo.environment) {
        let enabled = isEnabled(defaults: defaults, environment: environment)
        for capability in capabilities { ClientCapabilities.setEnabled(capability, enabled) }
    }
}
