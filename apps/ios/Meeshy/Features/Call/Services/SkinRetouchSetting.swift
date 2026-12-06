import Foundation

// OPUS-15 — **Un seul réglage de peau** (décision de Jacques) : la
// force du lissage et le Teint naturel, lus par l'appel ET par le viseur du
// composer, gardés d'une session à l'autre. Le curseur de l'appel et celui du
// réglage de la bande écrivent le même réglage.

/// Le réglage de peau partagé. Valeurs bornées comme le curseur de l'appel.
nonisolated struct SkinRetouchSetting: Equatable, Sendable {
    var smoothingIntensity: Float
    /// Teint naturel (#9196 : permanent, imperceptible).
    var naturalComplexionEnabled: Bool

    static let standard = SkinRetouchSetting(config: .default)

    init(smoothingIntensity: Float, naturalComplexionEnabled: Bool) {
        let range = VideoFilterConfig.smoothingIntensityRange
        self.smoothingIntensity = min(max(smoothingIntensity, range.lowerBound), range.upperBound)
        self.naturalComplexionEnabled = naturalComplexionEnabled
    }

    init(config: VideoFilterConfig) {
        self.init(smoothingIntensity: config.skinSmoothingIntensity,
                  naturalComplexionEnabled: config.naturalComplexionEnabled)
    }

    /// Le réglage posé sur une configuration de l'appel, le reste intact.
    func applied(to config: VideoFilterConfig) -> VideoFilterConfig {
        var next = config.withSmoothingIntensity(smoothingIntensity)
        next.naturalComplexionEnabled = naturalComplexionEnabled
        return next
    }
}

/// Où vit le réglage : `UserDefaults`, une clé par valeur. Une valeur absente
/// ou illisible rend celle de l'appel par défaut.
nonisolated enum SkinRetouchSettingStore {
    static let intensityKey = "me.meeshy.skin.smoothingIntensity"
    static let naturalComplexionKey = "me.meeshy.skin.naturalComplexion"
    /// Posée à chaque écriture : une photo figée en retouche se repeint.
    static let didChange = Notification.Name("me.meeshy.skin.settingDidChange")

    static func load(from defaults: UserDefaults = .standard) -> SkinRetouchSetting {
        let standard = SkinRetouchSetting.standard
        let intensity = (defaults.object(forKey: Self.intensityKey) as? NSNumber)?.floatValue
        let natural = defaults.object(forKey: Self.naturalComplexionKey) as? Bool
        return SkinRetouchSetting(
            smoothingIntensity: intensity.flatMap { $0.isFinite ? $0 : nil } ?? standard.smoothingIntensity,
            naturalComplexionEnabled: natural ?? standard.naturalComplexionEnabled
        )
    }

    /// N'écrit et ne prévient que si le réglage change.
    static func save(_ setting: SkinRetouchSetting, to defaults: UserDefaults = .standard) {
        guard setting != load(from: defaults) else { return }
        defaults.set(setting.smoothingIntensity, forKey: Self.intensityKey)
        defaults.set(setting.naturalComplexionEnabled, forKey: Self.naturalComplexionKey)
        NotificationCenter.default.post(name: Self.didChange, object: nil)
    }

    /// Le pipeline de l'appel naît avec le réglage gardé.
    static func seeded(_ pipeline: VideoFilterPipeline) -> VideoFilterPipeline {
        pipeline.config = load().applied(to: pipeline.config)
        return pipeline
    }
}

/// **La retouche de peau du viseur** : la même décision que l'appel
/// (`CallSkinRetouchPlan.make`), depuis le réglage partagé. Un effet stylisé n'en
/// reçoit aucune ; sans effet, le Teint naturel seul.
nonisolated enum SkinRetouchRule {
    static func plan(effect: CallFaceEffect, setting: SkinRetouchSetting, isConstrained: Bool) -> CallSkinRetouchPlan? {
        let config = setting.applied(to: VideoFilterConfig.default.selectingFaceEffect(effect))
        return CallSkinRetouchPlan.make(config: config, ladder: CallVideoDegradation(), isConstrained: isConstrained)
    }
}
