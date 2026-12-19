import Foundation
import MeeshySDK

/// Ce que la carte unifiée retient d'une ouverture à l'autre : le fond et l'affichage des publications.
protocol UnifiedMapPreferenceStoring: AnyObject {
    var style: UnifiedMapStyle { get set }
    var publicationMode: UnifiedMapPublicationMode { get set }
}

/// Les préférences de la carte dans `UserDefaults` : rien de sensible. Une valeur qu'on ne reconnaît pas revient au
/// plan et à la densité.
final class UnifiedMapDefaultsPreferences: UnifiedMapPreferenceStoring {
    static let styleKey = "unifiedMap.style"
    static let publicationModeKey = "unifiedMap.publicationMode"

    private let defaults: UserDefaults

    nonisolated deinit {}

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    var style: UnifiedMapStyle {
        get { UnifiedMapStyle(stored: defaults.string(forKey: Self.styleKey)) }
        set { defaults.set(newValue.rawValue, forKey: Self.styleKey) }
    }

    var publicationMode: UnifiedMapPublicationMode {
        get {
            defaults.string(forKey: Self.publicationModeKey)
                .flatMap(UnifiedMapPublicationMode.init(rawValue:)) ?? .density
        }
        set { defaults.set(newValue.rawValue, forKey: Self.publicationModeKey) }
    }
}
