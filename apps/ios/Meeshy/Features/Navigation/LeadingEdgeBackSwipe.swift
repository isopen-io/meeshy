import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le retour par le bord de début** (#21339) : un flux ouvert par-dessus une
/// conversation — le fil sur un post, une story — se referme comme un écran
/// poussé, par un glissé parti de la lisière de début vers l'intérieur.
///
/// Le geste suit le doigt image par image (l'écran glisse et découvre la
/// conversation dessous), reste annulable jusqu'à 75 % de la largeur, et un
/// mouvement vif suffit (la fin PRÉVUE compte, comme le retour du système).
/// Revenir en arrière avant de lâcher remet l'écran en place, sans effet.
enum LeadingEdgeBackSwipe {
    /// La lisière du système : un même bord pour tous les retours de l'app.
    static let stripWidth: CGFloat = 20
    static let minimumDistance: CGFloat = 10
    /// La part de la largeur que la fin prévue doit franchir pour fermer.
    static let completionShare: CGFloat = 0.75

    /// Le déplacement rendu, dans le sens de la LECTURE : l'écran ne part
    /// jamais vers l'avant.
    static func offset(translation: CGFloat, layoutDirection: LayoutDirection) -> CGFloat {
        max(0, ReadingDirection.readingDelta(translation, layoutDirection: layoutDirection))
    }

    static func completes(translation: CGFloat, predictedTranslation: CGFloat,
                          width: CGFloat, layoutDirection: LayoutDirection) -> Bool {
        guard width > 0, offset(translation: translation, layoutDirection: layoutDirection) > 0 else { return false }
        let predicted = offset(translation: predictedTranslation, layoutDirection: layoutDirection)
        return predicted >= width * completionShare
    }
}

/// Qui porte ce retour : un flux posé PAR-DESSUS un écran poussé, jamais
/// celui ouvert depuis la liste, qui garde ses propres gestes.
nonisolated enum ContentFlowReturn {
    /// Le fil iPhone est un calque au-dessus de la pile : montré sur une
    /// conversation, il la laisse vivante dessous, à sa place.
    static func feedReturnsByEdge(feedIsShown: Bool, routeIsEmpty: Bool) -> Bool {
        feedIsShown && !routeIsEmpty
    }

    static func storyReturnsByEdge(coversConversation: Bool, routeIsEmpty: Bool) -> Bool {
        coversConversation || !routeIsEmpty
    }
}

/// Referme l'écran par un glissé depuis le bord de début (#21339), quand
/// `isEnabled` : interactif, annulable, et l'écran couvert se découvre dessous.
struct EdgeBackSwipe: ViewModifier {
    let isEnabled: Bool
    let onBack: () -> Void

    @State private var offset: CGFloat = 0
    @Environment(\.layoutDirection) private var layoutDirection

    func body(content: Content) -> some View {
        content
            .offset(x: ReadingDirection.readingDelta(offset, layoutDirection: layoutDirection))
            .overlay(alignment: .leading) {
                if isEnabled {
                    GeometryReader { geometry in strip(width: geometry.size.width) }
                }
            }
            // Le même retour sans le geste : le Z à deux doigts de VoiceOver.
            // Jamais un `if` autour du contenu : basculer `isEnabled` changerait
            // son identité et jetterait l'écran retenu (le fil, #16676).
            .accessibilityAction(.escape) {
                guard isEnabled else { return }
                onBack()
            }
    }

    private func strip(width: CGFloat) -> some View {
        Color.clear
            .frame(width: LeadingEdgeBackSwipe.stripWidth)
            .frame(maxHeight: .infinity)
            .contentShape(Rectangle())
            .highPriorityGesture(
                DragGesture(minimumDistance: LeadingEdgeBackSwipe.minimumDistance, coordinateSpace: .global)
                    .onChanged { value in
                        offset = LeadingEdgeBackSwipe.offset(translation: value.translation.width,
                                                             layoutDirection: layoutDirection)
                    }
                    .onEnded { value in
                        conclude(value, width: width)
                    }
            )
            .accessibilityHidden(true)
    }

    private func conclude(_ value: DragGesture.Value, width: CGFloat) {
        guard LeadingEdgeBackSwipe.completes(translation: value.translation.width,
                                             predictedTranslation: value.predictedEndTranslation.width,
                                             width: width, layoutDirection: layoutDirection) else {
            withAnimation(MeeshyAnimation.springFast) { offset = 0 }
            return
        }
        HapticFeedback.light()
        withAnimation(.easeOut(duration: Self.exitDuration)) { offset = width }
        Task { @MainActor in
            guard await cancellableSleep(for: .seconds(Self.exitDuration)) else { return }
            var instant = Transaction()
            instant.disablesAnimations = true
            withTransaction(instant) {
                onBack()
                offset = 0
            }
        }
    }

    private static let exitDuration: Double = 0.22
}

/// Un plein écran (`fullScreenCover`) n'a ni le geste ni l'écran d'en dessous :
/// son fond devient transparent (iOS 16.4+) pour que le glissé découvre la
/// conversation, que le contenu opaque du lecteur cachait déjà. Avant 16.4, le
/// geste ferme pareil sur le fond du système.
struct StoryEdgeReturn: ViewModifier {
    let isEnabled: Bool
    let onBack: () -> Void

    /// Une seule branche par version d'OS, jamais selon `isEnabled` : le
    /// basculer ne doit pas recréer le lecteur en cours.
    func body(content: Content) -> some View {
        if #available(iOS 16.4, *) {
            content
                .modifier(EdgeBackSwipe(isEnabled: isEnabled, onBack: onBack))
                .presentationBackground(isEnabled ? Color.clear : Color.black)
        } else {
            content.modifier(EdgeBackSwipe(isEnabled: isEnabled, onBack: onBack))
        }
    }
}


/// Le fil iPhone montré sur une conversation (la carte d'un post, #21306) : il
/// la laisse vivante dessous, s'y referme par le bord, et la déclare couverte
/// tant qu'il est là.
struct FeedEdgeReturn: ViewModifier {
    let isEnabled: Bool
    let onBack: () -> Void

    func body(content: Content) -> some View {
        content
            .modifier(EdgeBackSwipe(isEnabled: isEnabled, onBack: onBack))
            .modifier(FeedCoversConversation(isCovering: isEnabled))
    }
}
