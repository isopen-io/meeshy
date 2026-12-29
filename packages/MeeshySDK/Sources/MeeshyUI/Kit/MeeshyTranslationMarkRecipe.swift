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

/// Ce qui arrive à la version que le geste promet (#26426) : elle est à un geste, en route (`progress` : 0...1 quand le
/// moteur la mesure), elle attend le réseau, elle a échoué et se retente, ou elle n'aboutira pas.
public nonisolated enum MeeshyTranslationMarkStatus: Sendable, Equatable {
    case ready
    case pending(progress: Double?)
    case waiting
    case failed
    case unavailable
}

/// Le signe devant le verbe. L'anneau (K09) n'est pas un symbole du système.
public nonisolated enum MeeshyTranslationMarkGlyph: String, Sendable, Equatable {
    case translate, ring, offline, retry, blocked

    public var systemImage: String? {
        switch self {
        case .translate: return "translate"
        case .offline: return "wifi.slash"
        case .retry: return "arrow.clockwise"
        case .blocked: return "nosign"
        case .ring: return nil
        }
    }
}

/// L'encre d'un signe ou d'un verbe : la teinte de l'hôte, l'encre atténuée, l'encre entière du texte, celle d'un échec.
public nonisolated enum MeeshyTranslationMarkInk: String, Sendable, Equatable {
    case accent, muted, full, failure
}

/// **La recette de K51 en VALEURS** : mesures, graisses, bascule, fondu. Aucune
/// couleur, aucun état : l'hôte remet `isShowingOriginal`, la marque annonce ce que
/// l'hôte rend et ne résout rien.
public nonisolated struct MeeshyTranslationMarkRecipe: Sendable, Equatable {

    /// En deçà de cette largeur, le point s'en va et la bascule passe sous la mention.
    public static let narrowWidth: Double = 320
    /// Ce que la cible de l'action déborde, en haut et en bas, sur une ligne de texte.
    public static let actionOverflow: Double = 14
    /// Le drapeau qui tient lieu de verbe (#26779) et le petit signe posé contre lui.
    public static let flagSize: Double = 16
    public static let flagSignSize: Double = 12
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
    public let glyph: MeeshyTranslationMarkGlyph
    /// Le petit signe posé contre un drapeau, où aucun verbe ne l'explique ; `nil` : le drapeau suffit.
    public let flagSign: MeeshyTranslationMarkGlyph?
    public let glyphInk: MeeshyTranslationMarkInk
    public let toggleInk: MeeshyTranslationMarkInk
    /// Ce que l'anneau montre : la part mesurée ; `nil`, il tourne. Sous mouvement réduit, sans mesure, un arc fixe.
    public let ringFraction: Double?
    public let toggleScale: Double
    public let toggleInkOpacity: Double
    public let acceptsToggle: Bool
    public let crossfadeMilliseconds: Int
    /// Le temps que le doigt tient la marque avant que la feuille s'ouvre : le seuil de l'hôte.
    public let exploreHoldDuration: Double

    public var glyphIsMuted: Bool { glyphInk == .muted }

    public static func resolve(density: MeeshyTranslationMarkDensity,
                               mode: MeeshyTranslationMarkMode,
                               hasToggle: Bool,
                               isPressed: Bool,
                               status: MeeshyTranslationMarkStatus = .ready,
                               width: Double,
                               reduceMotion: Bool,
                               exploreHold: Double = MeeshyTranslationMarkRecipe.defaultExploreHoldDuration) -> MeeshyTranslationMarkRecipe {
        let showsToggle = hasToggle && mode != .announce && density != .icon
        let wraps = showsToggle && density != .action && width < narrowWidth
        let appearance = Self.look(of: status, mutesRestingGlyph: mode == .original && density != .action)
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
            glyph: appearance.glyph,
            flagSign: Self.flagSign(of: status),
            glyphInk: appearance.glyphInk,
            toggleInk: appearance.toggleInk,
            ringFraction: Self.ringFraction(of: status, reduceMotion: reduceMotion),
            toggleScale: showsToggle && isPressed ? pressedScale : 1,
            toggleInkOpacity: showsToggle && isPressed ? pressedInkOpacity : 1,
            acceptsToggle: showsToggle && appearance.acceptsTap,
            crossfadeMilliseconds: reduceMotion ? 0 : 200,
            exploreHoldDuration: exploreHold
        )
    }

    private struct Look {
        let glyph: MeeshyTranslationMarkGlyph
        let glyphInk: MeeshyTranslationMarkInk
        let toggleInk: MeeshyTranslationMarkInk
        let acceptsTap: Bool
    }

    /// Un état change de signe et d'encre ; il ne s'efface jamais à demi, ce qui se lirait « indisponible ».
    private static func look(of status: MeeshyTranslationMarkStatus, mutesRestingGlyph: Bool) -> Look {
        switch status {
        case .ready: return Look(glyph: .translate, glyphInk: mutesRestingGlyph ? .muted : .accent, toggleInk: .accent, acceptsTap: true)
        case .pending: return Look(glyph: .ring, glyphInk: .accent, toggleInk: .full, acceptsTap: false)
        case .waiting: return Look(glyph: .offline, glyphInk: .full, toggleInk: .full, acceptsTap: false)
        case .failed: return Look(glyph: .retry, glyphInk: .failure, toggleInk: .failure, acceptsTap: true)
        case .unavailable: return Look(glyph: .translate, glyphInk: .muted, toggleInk: .full, acceptsTap: true)
        }
    }

    /// Sans verbe, une langue indisponible ne peut pas garder le glyphe du repos : elle a son signe.
    private static func flagSign(of status: MeeshyTranslationMarkStatus) -> MeeshyTranslationMarkGlyph? {
        switch status {
        case .ready: return nil
        case .pending: return .ring
        case .waiting: return .offline
        case .failed: return .retry
        case .unavailable: return .blocked
        }
    }

    private static func ringFraction(of status: MeeshyTranslationMarkStatus, reduceMotion: Bool) -> Double? {
        guard case .pending(let progress) = status else { return nil }
        return progress ?? (reduceMotion ? MeeshyProgressRingRecipe.sweepFraction : nil)
    }

    /// Le mode se déduit du booléen de l'hôte ; `announce` se passe explicitement.
    public static func resolveMode(_ explicit: MeeshyTranslationMarkMode?, isShowingOriginal: Bool) -> MeeshyTranslationMarkMode {
        explicit ?? (isShowingOriginal ? .original : .translated)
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

    /// « Écouter en français » : le verbe sous un vocal, quand la voix traduite existe ou se demande (#26429).
    public static func listen(in code: String, bundle: Bundle? = nil, locale: Locale = .current) -> String {
        let name = locale.localizedString(forLanguageCode: code) ?? code
        return String(localized: "kit.translation_mark.listen_in", defaultValue: "Écouter en \(name)", bundle: bundle ?? .module, locale: locale)
    }

    /// « Écouter l'original » : la bascule quand la voix traduite est servie (#26429).
    public static func listenOriginal(bundle: Bundle? = nil, locale: Locale = .current) -> String {
        String(localized: "kit.translation_mark.listen_original", defaultValue: "Écouter l'original", bundle: bundle ?? .module, locale: locale)
    }

    public static func pending(bundle: Bundle? = nil, locale: Locale = .current) -> String {
        String(localized: "kit.translation_mark.pending", defaultValue: "Traduction en cours…", bundle: bundle ?? .module, locale: locale)
    }

    /// Un vocal : ce qui se dit s'écrit d'abord.
    public static func transcribing(bundle: Bundle? = nil, locale: Locale = .current) -> String {
        String(localized: "kit.translation_mark.transcribing", defaultValue: "Transcription…", bundle: bundle ?? .module, locale: locale)
    }

    /// Un vocal : la voix traduite se fabrique en dernier.
    public static func voicing(bundle: Bundle? = nil, locale: Locale = .current) -> String {
        String(localized: "kit.translation_mark.voicing", defaultValue: "Traduction de la voix…", bundle: bundle ?? .module, locale: locale)
    }

    public static func waiting(bundle: Bundle? = nil, locale: Locale = .current) -> String {
        String(localized: "kit.translation_mark.waiting", defaultValue: "En attente du réseau", bundle: bundle ?? .module, locale: locale)
    }

    public static func retry(bundle: Bundle? = nil, locale: Locale = .current) -> String {
        String(localized: "kit.translation_mark.retry", defaultValue: "Réessayer", bundle: bundle ?? .module, locale: locale)
    }

    /// « Indisponible en français ». Le nom vient du système.
    public static func unavailable(in code: String, bundle: Bundle? = nil, locale: Locale = .current) -> String {
        let name = locale.localizedString(forLanguageCode: code) ?? code
        return String(localized: "kit.translation_mark.unavailable_in", defaultValue: "Indisponible en \(name)", bundle: bundle ?? .module, locale: locale)
    }

    /// L'action nommée qui ouvre la feuille des langues : la marque et l'hôte qui l'absorbe disent le même mot.
    public static func explore(bundle: Bundle? = nil, locale: Locale = .current) -> String {
        String(localized: "kit.translation_mark.explore", defaultValue: "Explorer les langues", bundle: bundle ?? .module, locale: locale)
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
