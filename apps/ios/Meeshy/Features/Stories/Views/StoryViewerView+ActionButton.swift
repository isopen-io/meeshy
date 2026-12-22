import SwiftUI
import MeeshyUI

// =============================================================================
// Le BOUTON du rail d'actions du lecteur de story — sorti de
// `StoryViewerView+Content.swift` (#6704), puis ramené sur l'atome du plein écran
// (`FullscreenActionButton`, #8878) : la cellule, son halo, son libellé, son état
// actif et ses traits VoiceOver sont ceux de tous les rails. Ne reste ici que ce
// que la story ajoute : le schéma que la luminance de la slide commande
// (`mediaChromeGlyph`, #6704).
// =============================================================================

/// **Le verbe et le compteur sont deux choses** (#25565). `label` est le VERBE
/// localisé, que VoiceOver lit comme nom ; `count` est le compteur, écrit sous le
/// glyphe à la place du verbe quand il y en a un, et lu par VoiceOver comme
/// VALEUR. Le bouton annonçait « 3, bouton » : le verbe se perdait.
///
/// Aucune indication VoiceOver : « actif » se dit par le trait `.isSelected`
/// que l'atome pose déjà, et « toucher pour » redisait le bouton.
struct StoryActionButton: View {
    let icon: String
    let label: String
    var count: Int = 0
    var isActive: Bool = false
    var activeTint: Color? = nil
    /// Le CONTOUR et le HALO du glyphe — l'effet que ce
    /// bouton portait avant #8878 : le son ouvert, un fil ouvert, un geste déjà fait.
    var outlineTint: Color? = nil
    /// Sites porteurs d'un geste séquencé longpress→drag (scrub) : le tap
    /// interne d'un `Button` consomme le touch et la séquence posée en
    /// `.highPriorityGesture` ne s'active JAMAIS. `true` = l'atome sert le tap
    /// court par un `TapGesture` et VoiceOver par une `accessibilityAction`.
    var handlesTapViaGesture: Bool = false
    let action: () -> Void

    var body: some View {
        let face = StoryActionButtonFace.resolve(label: label, count: count)
        FullscreenActionButton(
            systemImage: icon,
            label: label,
            style: .floating,
            caption: face.caption,
            accessibilityValue: face.accessibilityValue,
            isActive: isActive,
            activeTint: activeTint,
            outlineTint: outlineTint,
            handlesTapViaGesture: handlesTapViaGesture,
            action: action
        )
        .mediaChromeGlyph()
    }
}

/// Ce que la cellule écrit et ce que VoiceOver lit à côté du verbe — loi pure.
nonisolated struct StoryActionButtonFace: Equatable {
    let caption: String
    let accessibilityValue: String?

    static func resolve(label: String, count: Int, locale: Locale = .current) -> StoryActionButtonFace {
        guard count > 0 else { return StoryActionButtonFace(caption: label, accessibilityValue: nil) }
        return StoryActionButtonFace(caption: CompactCountLabel.text(count, locale: locale),
                                     accessibilityValue: LocalizedNumber.exact(count, locale: locale))
    }
}
