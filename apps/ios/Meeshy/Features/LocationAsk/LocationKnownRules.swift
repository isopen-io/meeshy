import Foundation
import MeeshySDK

/// LA DERNIÈRE POSITION CONNUE S'ESTOMPE (décision du porteur, #23175) : au-delà de 12 heures, l'épingle et
/// son avatar se dessinent en semi-transparence ; l'âge reste lisible. Le seuil vit ICI, et nulle part ailleurs.
nonisolated enum LocationKnownFade {
    /// Le seuil : strictement au-delà, la position est ancienne.
    static let threshold: TimeInterval = 12 * 3600
    /// L'opacité d'une épingle ancienne (épingle et avatar ; jamais le libellé d'âge).
    static let fadedOpacity: Double = 0.45

    static func isFaded(at: Date, now: Date) -> Bool {
        now.timeIntervalSince(at) > threshold
    }

    static func opacity(at: Date, now: Date) -> Double {
        isFaded(at: at, now: now) ? fadedOpacity : 1
    }
}

/// L'âge d'une dernière position connue, dit par le système dans la langue de l'appareil (« il y a 3 h »).
nonisolated enum LocationKnownAge {
    static func text(since at: Date, now: Date, locale: Locale) -> String {
        let formatter = RelativeDateTimeFormatter()
        formatter.locale = locale
        formatter.unitsStyle = .short
        formatter.dateTimeStyle = .numeric
        return formatter.localizedString(for: min(at, now), relativeTo: now)
    }
}

/// À qui ma position exacte est partie (avec une demande, ou par un « Oui ») : « Retirer ma position » n'est offert
/// que chez eux. Rangé par compte : un autre compte du même appareil repart d'un journal vide.
protocol LocationKnownSentLogging: AnyObject {
    func contains(_ userId: String) -> Bool
    func insert(_ userId: String)
    func remove(_ userId: String)
}

final class UserDefaultsLocationKnownSentLog: LocationKnownSentLogging {
    private let defaults: UserDefaults
    private let account: () -> String

    nonisolated deinit {}

    /// Le compte se relit à chaque geste : le centre vit toute la durée de l'app, les comptes changent.
    init(defaults: UserDefaults = .standard, account: @escaping () -> String = { AuthManager.shared.currentUser?.id ?? "" }) {
        self.defaults = defaults
        self.account = account
    }

    private var key: String { "locationAsk.knownSentTo.\(account())" }

    private var ids: Set<String> {
        get { Set(defaults.stringArray(forKey: key) ?? []) }
        set { defaults.set(newValue.sorted(), forKey: key) }
    }

    func contains(_ userId: String) -> Bool { ids.contains(userId) }
    func insert(_ userId: String) { ids.insert(userId) }
    func remove(_ userId: String) { ids.remove(userId) }
}
