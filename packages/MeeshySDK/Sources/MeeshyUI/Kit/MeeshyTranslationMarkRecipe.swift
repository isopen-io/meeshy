import SwiftUI

/// Les densités : le glyphe seul devant un aperçu, la ligne sous un texte, la légende
/// de verre sur un média, et l'action, réduite au glyphe et à son verbe, là où la
/// place manque (le pied d'une bulle, d'un commentaire).
public nonisolated enum MeeshyTranslationMarkDensity: String, Sendable, Equatable, CaseIterable {
    case icon
    case line
    case legend
    case action
}

/// Les trois modes : la traduction est servie, l'original est servi, ou l'annonce d'avant l'envoi.
public nonisolated enum MeeshyTranslationMarkMode: String, Sendable, Equatable, CaseIterable {
    case translated
    case original
    case announce
}

/// **La recette de K51 en VALEURS** : mesures, graisses, bascule, fondu. Aucune
/// couleur, aucun état : l'hôte remet `isShowingOriginal`, la marque annonce ce que
/// l'hôte rend et ne résout rien.
public nonisolated struct MeeshyTranslationMarkRecipe: Sendable, Equatable {

    /// En deçà de cette largeur, le point s'en va et la bascule passe sous la mention.
    public static let narrowWidth: Double = 320
    /// Ce que la cible de l'action déborde, en haut et en bas, sur une ligne de texte.
    public static let actionOverflow: Double = 14
    public static let pressedScale: Double = 0.94
    public static let pressedInkOpacity: Double = 0.62
    /// L'appui long qui ouvre la feuille quand l'hôte ne donne pas son seuil : celui du système, comme le bouton de verre.
    public static let defaultExploreHoldDuration: Double = MeeshyGlassButtonRecipe.longPressDuration
    /// Au-delà de ce déplacement, le doigt ne tient plus la marque.
    public static let exploreHoldSlop: Double = MeeshyGlassButtonRecipe.longPressMaxMovement

    public let glyphSize: Double
    public let textSize: Double
    public let mentionWeight: Int
    public let toggleWeight: Int
    public let separatorSpacing: Double
    public let tapTarget: Double
    public let showsMention: Bool
    public let showsToggle: Bool
    public let showsSeparator: Bool
    public let wrapsToggle: Bool
    public let glyphIsMuted: Bool
    public let toggleScale: Double
    public let toggleInkOpacity: Double
    public let toggleOpacity: Double
    public let acceptsToggle: Bool
    public let crossfadeMilliseconds: Int
    /// Le temps que le doigt tient la marque avant que la feuille s'ouvre : le seuil de l'hôte.
    public let exploreHoldDuration: Double

    public static func resolve(density: MeeshyTranslationMarkDensity,
                               mode: MeeshyTranslationMarkMode,
                               hasToggle: Bool,
                               isPressed: Bool,
                               isPending: Bool,
                               width: Double,
                               reduceMotion: Bool,
                               exploreHold: Double = MeeshyTranslationMarkRecipe.defaultExploreHoldDuration) -> MeeshyTranslationMarkRecipe {
        let showsToggle = hasToggle && mode != .announce && density != .icon
        let wraps = showsToggle && density != .action && width < narrowWidth
        return MeeshyTranslationMarkRecipe(
            glyphSize: 16,
            textSize: mode == .announce ? 13 : 12.5,
            mentionWeight: 400,
            toggleWeight: 700,
            separatorSpacing: 7,
            tapTarget: 44,
            showsMention: density == .line || density == .legend,
            showsToggle: showsToggle,
            showsSeparator: showsToggle && density != .action && !wraps,
            wrapsToggle: wraps,
            glyphIsMuted: mode == .original,
            toggleScale: showsToggle && isPressed ? pressedScale : 1,
            toggleInkOpacity: showsToggle && isPressed ? pressedInkOpacity : 1,
            toggleOpacity: isPending ? 0.5 : 1,
            acceptsToggle: showsToggle && !isPending,
            crossfadeMilliseconds: reduceMotion ? 0 : 200,
            exploreHoldDuration: exploreHold
        )
    }

    /// Le mode se déduit du booléen de l'hôte ; `announce` se passe explicitement.
    public static func resolveMode(_ explicit: MeeshyTranslationMarkMode?, isShowingOriginal: Bool) -> MeeshyTranslationMarkMode {
        explicit ?? (isShowingOriginal ? .original : .translated)
    }
}

/// **La loi du doigt posé sur la marque** : relâché avant le seuil, il bascule la version ; tenu jusqu'au seuil, il
/// ouvre la feuille et son relâcher ne bascule plus. Un nouvel appui réarme la bascule, que le relâcher du précédent
/// soit arrivé ou non (doigt sorti de la marque, feuille montée par-dessus).
public nonisolated struct MeeshyTranslationMarkHoldLaw: Sendable, Equatable {
    public private(set) var hasExplored = false

    public init() {}

    /// Le doigt se pose.
    public mutating func press() {
        hasExplored = false
    }

    /// Le doigt a tenu jusqu'au seuil : la feuille s'ouvre.
    public mutating func hold() {
        hasExplored = true
    }

    /// Le doigt se lève sur la marque : `true` s'il faut basculer la version.
    public mutating func release() -> Bool {
        defer { hasExplored = false }
        return !hasExplored
    }
}

/// Les mots dits : le nom de langue est donné, déjà accordé, par l'hôte ; la marque ne
/// le recompose jamais.
public enum MeeshyTranslationMarkWords {

    /// « Traduit de l'italien » / « Original en italien » ; sans langue : « Traduit » / « Original ».
    public static func mention(mode: MeeshyTranslationMarkMode, languageName: String?,
                               bundle: Bundle? = nil, locale: Locale = .current) -> String {
        let name = languageName ?? ""
        if mode == .original {
            guard !name.isEmpty else {
                return String(localized: "kit.translation_mark.original", defaultValue: "Original", bundle: bundle ?? .module, locale: locale)
            }
            return String(localized: "kit.translation_mark.original_from", defaultValue: "Original \(name)", bundle: bundle ?? .module, locale: locale)
        }
        guard !name.isEmpty else {
            return String(localized: "kit.translation_mark.translated", defaultValue: "Traduit", bundle: bundle ?? .module, locale: locale)
        }
        return String(localized: "kit.translation_mark.translated_from", defaultValue: "Traduit \(name)", bundle: bundle ?? .module, locale: locale)
    }

    /// Le verbe de la bascule : l'original quand la traduction est servie, et inversement.
    public static func toggle(mode: MeeshyTranslationMarkMode, bundle: Bundle? = nil, locale: Locale = .current) -> String {
        mode == .original
            ? String(localized: "kit.translation_mark.show_translation", defaultValue: "Voir la traduction",
                     bundle: bundle ?? .module, locale: locale)
            : String(localized: "kit.translation_mark.show_original", defaultValue: "Voir l'original",
                     bundle: bundle ?? .module, locale: locale)
    }

    /// « Voir en français » : le verbe quand la langue proposée est connue. Le nom vient du système.
    public static func see(in code: String, bundle: Bundle? = nil, locale: Locale = .current) -> String {
        let name = locale.localizedString(forLanguageCode: code) ?? code
        return String(localized: "kit.translation_mark.see_in", defaultValue: "Voir en \(name)", bundle: bundle ?? .module, locale: locale)
    }

    public static func pending(bundle: Bundle? = nil, locale: Locale = .current) -> String {
        String(localized: "kit.translation_mark.pending", defaultValue: "Traduction en cours…", bundle: bundle ?? .module, locale: locale)
    }

    /// La valeur du bouton : ce qui est affiché en ce moment.
    public static func toggleValue(mode: MeeshyTranslationMarkMode, bundle: Bundle? = nil, locale: Locale = .current) -> String {
        mode == .original
            ? String(localized: "kit.translation_mark.value_original", defaultValue: "original affiché",
                     bundle: bundle ?? .module, locale: locale)
            : String(localized: "kit.translation_mark.value_translated", defaultValue: "traduction affichée",
                     bundle: bundle ?? .module, locale: locale)
    }
}
