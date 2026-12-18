import Foundation

/// L'appareil peut-il exécuter seul le modèle de traduction ? En bout en bout le
/// serveur ne voit pas le clair : sans cette capacité, « Traduire » n'est pas
/// offert (#24612). Miroir de `DeviceTranslationCapability`
/// (`packages/shared/utils/message-action-policy.ts`).
public enum DeviceTranslationCapability: String, Equatable, Sendable {
    case available
    case unavailable
}
